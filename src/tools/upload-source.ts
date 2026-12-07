import type { Config } from '../config.js';
import { resolveReadPath } from '../paths.js';

type SourceArgs = { path?: string; base64?: string };

/** Refuses an upload with neither a path nor base64, before anything else is checked. */
export function requireSource(args: SourceArgs, config: Config): void {
  if (args.path || args.base64) return;
  throw new Error(config.fileAccess !== 'none' ? 'Provide either "path" or "base64".' : 'Provide "base64" (this server has no filesystem).');
}

/** The bytes of an upload: a file path (checked against the server's file access) or base64; a path wins over base64. */
export async function uploadSource(args: SourceArgs, config: Config): Promise<{ path: string } | { base64: string }> {
  requireSource(args, config);
  return args.path ? { path: await resolveReadPath(args.path, config) } : { base64: args.base64! };
}
