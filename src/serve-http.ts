/** Hosted transport for mcp.2dai.io.
 *
 *  Stateless Streamable HTTP: each POST to `/` (the main address, https://mcp.2dai.io) or `/mcp` (kept for every
 *  existing setup) is one full MCP session end-to-end.
 *  Every request builds its own SDK client from the header key, its own McpServer,
 *  and its own transport — nothing survives the response. That is what makes a
 *  single process safe to share across users: no session table, no per-user
 *  client cache, no cross-request state to leak.
 *
 *  Auth is `Authorization: Bearer <2DAI api key>`, or `x-api-key: <key>` (for apps that can only set a named header);
 *  the value is passed straight through to the SDK, and the SDK is the one authority on whether the key is
 *  valid, scoped and unrevoked. This server never inspects the key, never logs
 *  it, and never persists it. */

import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Config, HostedConfig } from './config.js';
import { createClient, VERSION } from './context.js';
import { createServer } from './server.js';

const BEARER_RE = /^Bearer\s+(\S+)$/i;
const BARE_2DAI_KEY_RE = /^2dai_sk_\S+$/i;
const MCP_PATHS = new Set(['/', '/mcp']);
const DOCS_URL = 'https://github.com/2DAICommunity/2dai-mcp-server/wiki';

/** One header value → the key: `Bearer <key>`, or a bare key (in `Authorization`, only a `2dai_sk_…` key, so another
 *  scheme such as `Basic …` is never read as one). A lone `Bearer` carries no key. */
function keyFrom(value: unknown, bareMustBe2daiKey: boolean): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  const bearer = BEARER_RE.exec(v);
  if (bearer) return bearer[1]!;
  if (!v || /\s/.test(v) || /^bearer$/i.test(v)) return null;
  return !bareMustBe2daiKey || BARE_2DAI_KEY_RE.test(v) ? v : null;
}

/** The API key from `Authorization` (`Bearer <key>` or a bare `2dai_sk_…` key), else from `x-api-key` (a bare key or
 *  `Bearer <key>`); null when neither carries one. */
export function apiKeyFromHeaders(headers: IncomingMessage['headers']): string | null {
  return keyFrom(headers['authorization'], true) ?? keyFrom(headers['x-api-key'], false);
}

/** A browser (or a curl) opening the address: GET without asking for an event stream. */
function wantsInfo(req: IncomingMessage): boolean {
  const accept = String(req.headers['accept'] ?? '');
  return !accept.includes('text/event-stream');
}

function writeJson(res: ServerResponse, status: number, body: Record<string, unknown>, extra?: Record<string, string>): void {
  res.writeHead(status, { 'content-type': 'application/json', ...(extra ?? {}) });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse, hosted: HostedConfig): Promise<void> {
  const method = req.method ?? 'GET';
  const path = (req.url ?? '/').split('?')[0] ?? '/';

  // Health probe for compose healthcheck and any front-facing load balancer.
  // Deliberately unauthenticated: the endpoint is a liveness ping, nothing more.
  if (method === 'GET' && (path === '/health' || path === '/healthz')) {
    writeJson(res, 200, { ok: true, name: '2dai-mcp-server', version: VERSION, fileAccess: hosted.fileAccess });
    return;
  }

  if (!MCP_PATHS.has(path)) {
    writeJson(res, 404, { error: { code: 'not_found', message: 'MCP is served at https://mcp.2dai.io (POST)' } });
    return;
  }

  // Someone opening the address in a browser gets a short pointer instead of an MCP error.
  if (method === 'GET' && path === '/' && wantsInfo(req)) {
    writeJson(res, 200, {
      name: '2dai-mcp-server',
      version: VERSION,
      mcp: 'Add https://mcp.2dai.io to your AI app as a remote MCP server (Streamable HTTP).',
      auth: 'Send your 2DAI API key as Authorization: Bearer <key>, or as x-api-key: <key>.',
      docs: DOCS_URL,
    });
    return;
  }

  const apiKey = apiKeyFromHeaders(req.headers);
  if (!apiKey) {
    writeJson(
      res,
      401,
      { error: { code: 'unauthorized', message: 'Send your 2DAI API key: Authorization: Bearer <key>, or x-api-key: <key>' } },
      { 'www-authenticate': 'Bearer realm="2dai-mcp"' },
    );
    return;
  }

  const config: Config = { ...hosted, apiKey };
  const client = createClient(config);
  const server = createServer(config, client);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

  // If the client disconnects mid-stream, drop both halves so we don't leak
  // an open server or a half-alive SDK poll for a request no one is reading.
  const cleanup = (): void => {
    void transport.close().catch(() => { /* already closed */ });
    void server.close().catch(() => { /* already closed */ });
  };
  res.on('close', cleanup);

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (err) {
    process.stderr.write(
      `[2dai-mcp-server] handler failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`,
    );
    if (!res.headersSent) {
      writeJson(res, 500, { error: { code: 'internal', message: 'Request handling failed' } });
    } else {
      res.end();
    }
    cleanup();
  }
}

export function startHttpServer(hosted: HostedConfig): void {
  const httpServer = createHttpServer((req, res) => {
    void handle(req, res, hosted);
  });

  // Malformed HTTP frames must not take the whole process down.
  httpServer.on('clientError', (err, socket) => {
    process.stderr.write(`[2dai-mcp-server] client error: ${err.message}\n`);
    try {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    } catch {
      /* socket already closed */
    }
  });

  // Behind a load balancer with a long idle timeout (the hosted 2DAI ALB keeps
  // sockets 4000 s) Node's default 5 s keep-alive makes the balancer reuse
  // sockets we already closed → 502s after a burst. Outlive the balancer.
  const keepAliveMs = Number(process.env.TWODAI_KEEP_ALIVE_TIMEOUT_MS ?? 4_010_000);
  httpServer.keepAliveTimeout = keepAliveMs;
  httpServer.headersTimeout = keepAliveMs + 5_000;
  httpServer.listen(hosted.port, hosted.bindHost, () => {
    process.stderr.write(
      `[2dai-mcp-server] http ready on ${hosted.bindHost}:${hosted.port} (version ${VERSION})\n`,
    );
  });

  // Graceful shutdown so container orchestrators (compose stop, k8s SIGTERM)
  // stop accepting new work and let in-flight generations finish returning
  // their queueId before the process dies — otherwise the caller pays for
  // work whose ticket it never received.
  const shutdown = (sig: string) => (): void => {
    process.stderr.write(`[2dai-mcp-server] ${sig} — shutting down\n`);
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown('SIGTERM'));
  process.on('SIGINT', shutdown('SIGINT'));
}
