import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

/** Environment → validated config: `loadConfig` for the stdio server (the key
 *  comes from TWODAI_API_KEY), `loadHostedConfig` for the hosted one (the key
 *  comes with each request). Everything downstream receives a resolved config
 *  object and never reads `process.env` itself. */

/** What the file-path inputs (`upload_image`/`upload_audio` `path`, `download_creation`
 *  `savePath` / `save`) may touch. `cwd`: the 2DAI files folder (`filesDir`, ~/Downloads/2DAI by default) and the
 *  working directory when it is a real project folder (never `/` nor the home folder itself, where desktop apps often
 *  start their servers) — the default for a server running on the user's machine. `any`: no boundary.
 *  `none`: no filesystem at all — the hosted transport's default, where "disk" would be the
 *  server's own container: uploads take base64, downloads hand out the temporary `downloadUrl`. */
export type FileAccess = 'cwd' | 'any' | 'none';

/** Public API origin — what an agent can reach from outside. Same default as the SDK (3.6.0+); the old
 *  `https://dapp.2dai.io:444` keeps working. */
export const DEFAULT_PUBLIC_API_BASE = 'https://api.2dai.io';

export interface Config {
  apiKey: string;
  baseUrl?: string;
  /** Origin the `downloadUrl` of a creation is built on. The hosted process talks to the
   *  API over a private address that means nothing to the caller, so this is kept apart
   *  from `baseUrl`. */
  publicApiBase: string;
  /** Send a downscaled preview image back with finished generations. */
  previews: boolean;
  /** Longest edge of that preview in px — the aspect ratio is preserved, so
   *  this is a bound rather than a target shape. */
  previewMaxSide: number;
  /** How long a `wait: true` generation blocks before degrading to a ticket. */
  waitBudgetMs: number;
  /** Window in which an identical re-submit is treated as a retry, not a new
   *  generation. See `idempotency.ts` for why this is a window and not a
   *  content hash. */
  idempotencyWindowMs: number;
  fileAccess: FileAccess;
  /** The 2DAI files folder of a local server (`TWODAI_FILES_DIR`, default ~/Downloads/2DAI): `save: true` writes there
   *  and the path boundary always allows it. Empty on the hosted transport. */
  filesDir: string;
}

export class ConfigError extends Error {}

function intFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be a number between ${min} and ${max} (got ${JSON.stringify(raw)})`);
  }
  return Math.round(value);
}

function boolFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  return !['0', 'false', 'no', 'off'].includes(raw.trim().toLowerCase());
}

function fileAccessFromEnv(env: NodeJS.ProcessEnv, fallback: FileAccess): FileAccess {
  const raw = (env.TWODAI_FILE_ACCESS ?? '').trim().toLowerCase();
  if (raw === 'cwd' || raw === 'any' || raw === 'none') return raw;
  if (raw !== '') {
    throw new ConfigError(`TWODAI_FILE_ACCESS must be "cwd", "any" or "none" (got ${JSON.stringify(env.TWODAI_FILE_ACCESS)})`);
  }
  // Legacy switch — existing stdio configs keep working.
  const legacy = (env.TWODAI_ALLOW_ANY_PATH ?? '').trim().toLowerCase();
  if (legacy !== '' && !['0', 'false', 'no', 'off'].includes(legacy)) return 'any';
  return fallback;
}

function originFromEnv(raw: string | undefined): string | undefined {
  const value = (raw ?? '').trim().replace(/\/+$/, '');
  return value || undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = (env.TWODAI_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new ConfigError(
      'TWODAI_API_KEY is not set. Create a key at https://2dai.io → Dashboard → Integrations → API keys, ' +
      'then add it to this server\'s "env" block in your MCP client config.'
    );
  }
  const baseUrl = originFromEnv(env.TWODAI_API_BASE);
  return {
    apiKey,
    baseUrl,
    publicApiBase: originFromEnv(env.TWODAI_PUBLIC_API_BASE) ?? baseUrl ?? DEFAULT_PUBLIC_API_BASE,
    previews: boolFromEnv(env, 'TWODAI_PREVIEWS', true),
    previewMaxSide: intFromEnv(env, 'TWODAI_PREVIEW_MAX_SIDE', 512, 64, 2048),
    waitBudgetMs: intFromEnv(env, 'TWODAI_WAIT_BUDGET_MS', 45_000, 0, 600_000),
    idempotencyWindowMs: intFromEnv(env, 'TWODAI_IDEMPOTENCY_WINDOW_MS', 30_000, 0, 300_000),
    fileAccess: fileAccessFromEnv(env, 'cwd'),
    filesDir: filesDirFromEnv(env),
  };
}

/** `TWODAI_FILES_DIR` (absolute, `~` expanded) or ~/Downloads/2DAI. */
function filesDirFromEnv(env: NodeJS.ProcessEnv): string {
  const raw = (env.TWODAI_FILES_DIR ?? '').trim();
  const home = homedir();
  if (!raw) return join(home, 'Downloads', '2DAI');
  const expanded = raw === '~' ? home : raw.startsWith('~/') ? join(home, raw.slice(2)) : raw;
  if (!isAbsolute(expanded)) throw new ConfigError(`TWODAI_FILES_DIR must be an absolute path (got ${JSON.stringify(raw)})`);
  return expanded;
}

/** Hosted (mcp.2dai.io) runtime config. The apiKey is NOT read from env here —
 *  each incoming request supplies its own via `Authorization: Bearer` or `x-api-key`,
 *  and the serve-http handler folds it back into a per-request `Config` object. */
export interface HostedConfig extends Omit<Config, 'apiKey'> {
  port: number;
  bindHost: string;
  /** Idle keep-alive of client sockets: longer than the load balancer's (the 2DAI ALB keeps them 4000 s). */
  keepAliveTimeoutMs: number;
  /** Open the standalone SSE stream on GET (2.6.0 behaviour). Off by default: this stateless server can never send
   *  anything on it, so GET answers 405, as the MCP spec allows; TWODAI_HTTP_GET_STREAM=1 brings the stream back. */
  getStream: boolean;
}

export function loadHostedConfig(env: NodeJS.ProcessEnv = process.env): HostedConfig {
  // The filesystem here is the server's own container: never the caller's disk.
  // `none` is the default; `cwd` stays possible for a self-hosted single-user
  // setup; `any` is refused outright rather than left to a forgotten env line.
  const fileAccess = fileAccessFromEnv(env, 'none');
  if (fileAccess === 'any') {
    throw new ConfigError(
      'TWODAI_FILE_ACCESS=any (or TWODAI_ALLOW_ANY_PATH=1) is refused on the hosted transport: ' +
      'the filesystem here belongs to the server, not to the caller.',
    );
  }
  return {
    baseUrl: originFromEnv(env.TWODAI_API_BASE),
    // The public origin, NOT TWODAI_API_BASE: on mcp.2dai.io that one is the
    // private docker address of the API.
    publicApiBase: originFromEnv(env.TWODAI_PUBLIC_API_BASE) ?? DEFAULT_PUBLIC_API_BASE,
    previews: boolFromEnv(env, 'TWODAI_PREVIEWS', true),
    previewMaxSide: intFromEnv(env, 'TWODAI_PREVIEW_MAX_SIDE', 512, 64, 2048),
    waitBudgetMs: intFromEnv(env, 'TWODAI_WAIT_BUDGET_MS', 45_000, 0, 600_000),
    idempotencyWindowMs: intFromEnv(env, 'TWODAI_IDEMPOTENCY_WINDOW_MS', 30_000, 0, 300_000),
    fileAccess,
    filesDir: '',
    port: intFromEnv(env, 'TWODAI_HTTP_PORT', 3100, 1, 65_535),
    bindHost: (env.TWODAI_HTTP_HOST ?? '0.0.0.0').trim() || '0.0.0.0',
    keepAliveTimeoutMs: intFromEnv(env, 'TWODAI_KEEP_ALIVE_TIMEOUT_MS', 4_010_000, 1_000, 86_400_000),
    getStream: boolFromEnv(env, 'TWODAI_HTTP_GET_STREAM', false),
  };
}
