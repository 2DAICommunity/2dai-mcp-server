/** Hosted transport for mcp.2dai.io.
 *
 *  Stateless Streamable HTTP: each POST to `/` (the main address, https://mcp.2dai.io) or `/mcp` (kept for every
 *  existing setup) is one full MCP session end-to-end.
 *  Every request builds its own SDK client from the header key, its own McpServer,
 *  and its own transport — nothing survives the response. That is what makes a
 *  single process safe to share across users: no session table, no per-user
 *  client cache, no cross-request state to leak.
 *
 *  The standalone SSE stream (GET) is answered 405, as the spec allows for a server that offers none (no session here,
 *  so nothing could ever be sent on it); TWODAI_HTTP_GET_STREAM=1 restores the open stream of 2.6.0.
 *
 *  Auth is `Authorization: Bearer <2DAI api key>`, or `x-api-key: <key>` (for apps that can only set a named header);
 *  the value is passed straight through to the SDK, and the SDK is the one authority on whether the key is
 *  valid, scoped and unrevoked. This server never inspects the key, never logs
 *  it, and never persists it. */

import { createHash } from 'node:crypto';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { AuthError } from '2dai-cloud-sdk';
import type { Config, HostedConfig } from './config.js';
import { createClient, VERSION } from './context.js';
import { createServer } from './server.js';

/** The largest request body read: a 100 MB upload sent as base64 (about 134 MiB) plus its JSON-RPC envelope. A bigger
 *  one is refused before it is buffered. */
export const MAX_BODY_BYTES = 140 * 1024 * 1024;

/** What is read before the key is checked: every JSON-RPC message but an upload fits. Past it the reading waits until
 *  the API accepts the key, so a made-up key never gets a large body buffered. */
export const PREAUTH_BODY_BYTES = 1024 * 1024;

/** Large bodies held at once, across every caller, until their response ends: one upload of the largest size, as a
 *  body costs about four times its size in memory while it is parsed and sent on (the container has 1 GiB). */
export const LARGE_BODY_BUDGET_BYTES = 160 * 1024 * 1024;

/** Bodies read before any key check (every body up to PREAUTH_BODY_BYTES), held at once across every caller until
 *  their response ends. Past it a request is answered 503 at once: made-up keys can fill this budget, never the
 *  container's memory (before, 900 bodies of 1 MiB that never ended were enough to end the process). */
export const PREAUTH_BUDGET_BYTES = 64 * 1024 * 1024;

/** Time a body has, once its headers are in, to arrive in full without a key check. A body still arriving then waits
 *  for the API to check its key, as a large one does: a made-up key is answered 401 and its bytes are dropped, a valid
 *  one (a slow link) carries on within REQUEST_TIMEOUT_MS. */
export const PREAUTH_BODY_TIMEOUT_MS = 10_000;

/** Node's limits for one request: its headers, then the whole request (an upload on a slow link). Node applies the
 *  headers limit only while headers arrive, never to an idle keep-alive socket, so it need not outlive the
 *  keep-alive timeout (which stays above the balancer's idle timeout). */
export const HEADERS_TIMEOUT_MS = 30_000;
export const REQUEST_TIMEOUT_MS = 300_000;

const KEY_CHECK_TTL_MS = 5 * 60 * 1000;
const KEY_CHECK_MAX = 1000;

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

class BodyTooLarge extends Error {}

/** The caller hung up before its request body ended: nobody is left to answer, and nothing is logged. */
class CallerGone extends Error {
  constructor() {
    super('The caller closed the connection before the request body ended.');
  }
}

/** A body refused before it was read in full: the status, error code, message and headers of the answer. */
class BodyRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

const verifiedKeys = new Map<string, number>();
let largeBytesHeld = 0;
let preauthBytesHeld = 0;

/** Resolves once the API accepts the key (a positive answer is kept 5 min, by hash). A refused key → 401; an API that
 *  cannot answer → 503, so a large body is never read on an unchecked key. */
async function verifyKey(apiKey: string, hosted: HostedConfig): Promise<void> {
  const id = createHash('sha256').update(apiKey).digest('hex');
  if ((verifiedKeys.get(id) ?? 0) > Date.now()) return;
  try {
    await createClient({ ...hosted, apiKey }).me();
  } catch (err) {
    if (err instanceof AuthError) {
      throw new BodyRefused(401, 'unauthorized', 'This API key was refused. Send a valid 2DAI API key.', { 'www-authenticate': 'Bearer realm="2dai-mcp"' });
    }
    throw new BodyRefused(503, 'key_check_unavailable', 'The API key could not be checked; retry in a moment.', { 'retry-after': '5' });
  }
  verifiedKeys.delete(id);
  if (verifiedKeys.size >= KEY_CHECK_MAX) verifiedKeys.delete(verifiedKeys.keys().next().value!);
  verifiedKeys.set(id, Date.now() + KEY_CHECK_TTL_MS);
}

/** Lets a large body in: checks the key, then reserves its bytes in the shared budget. Returns the release. */
async function admitLarge(apiKey: string, hosted: HostedConfig, bytes: number): Promise<() => void> {
  await verifyKey(apiKey, hosted);
  if (largeBytesHeld > 0 && largeBytesHeld + bytes > LARGE_BODY_BUDGET_BYTES) {
    throw new BodyRefused(503, 'busy', 'The server is taking another large upload; retry in a few seconds.', { 'retry-after': '5' });
  }
  largeBytesHeld += bytes;
  let held = true;
  return () => {
    if (held) {
      held = false;
      largeBytesHeld -= bytes;
    }
  };
}

/** The request body, bounded: the declared length is checked first, then the bytes as they arrive. Past
 *  PREAUTH_BODY_BYTES, or after PREAUTH_BODY_TIMEOUT_MS, the reading waits for `admit` (key check + budget). Until
 *  then the bytes count in the shared pre-auth budget. The returned `release` frees both budgets. */
async function readBody(req: IncomingMessage, admit: (bytes: number) => Promise<() => void>): Promise<{ data: Buffer; release: () => void }> {
  const declared = Number(req.headers['content-length']);
  const known = req.headers['content-length'] !== undefined && Number.isFinite(declared) && declared >= 0;
  if (known && declared > MAX_BODY_BYTES) throw new BodyTooLarge();
  let releaseLarge = (): void => {};
  let admitted = known && declared > PREAUTH_BODY_BYTES;
  if (admitted) releaseLarge = await admit(declared);
  if (req.destroyed) {
    releaseLarge();
    throw new CallerGone();
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let unchecked = 0;
    const releaseUnchecked = (): void => {
      preauthBytesHeld -= unchecked;
      unchecked = 0;
    };
    const release = (): void => {
      releaseUnchecked();
      releaseLarge();
    };
    const checkKey = (): void => {
      admitted = true;
      clearTimeout(deadline);
      req.pause();
      admit(known ? declared : MAX_BODY_BYTES).then(
        (r) => {
          if (settled) return r();
          releaseLarge = r;
          releaseUnchecked();
          req.resume();
        },
        fail,
      );
    };
    const deadline = admitted
      ? undefined
      : setTimeout(() => {
        if (!settled && !admitted) checkKey();
      }, PREAUTH_BODY_TIMEOUT_MS);
    const fail = (err: unknown): void => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      req.off('data', onData);
      chunks.length = 0;
      release();
      reject(err);
    };
    const onData = (chunk: Buffer): void => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(new BodyTooLarge());
        return;
      }
      if (!admitted) {
        if (preauthBytesHeld + chunk.length > PREAUTH_BUDGET_BYTES) {
          fail(new BodyRefused(503, 'busy', 'The server is busy; retry in a few seconds.', { 'retry-after': '5' }));
          return;
        }
        preauthBytesHeld += chunk.length;
        unchecked += chunk.length;
      }
      chunks.push(chunk);
      if (!admitted && size > PREAUTH_BODY_BYTES) checkKey();
    };
    req.on('data', onData);
    req.once('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      const data = Buffer.concat(chunks);
      chunks.length = 0;
      resolve({ data, release });
    });
    req.once('error', () => fail(new CallerGone()));
    req.once('close', () => fail(new CallerGone()));
  });
}

/** The parsed JSON-RPC body of a POST. Text that is not JSON is passed on as is: the transport answers it with its own
 *  400 parse error, after its Accept and Content-Type checks. */
async function parsedBody(req: IncomingMessage, admit: (bytes: number) => Promise<() => void>): Promise<{ body: unknown; release: () => void }> {
  const { data, release } = await readBody(req, admit);
  const text = data.toString('utf8');
  try {
    return { body: JSON.parse(text), release };
  } catch {
    return { body: text, release };
  }
}

async function handle(req: IncomingMessage, res: ServerResponse, hosted: HostedConfig, stopping: AbortSignal): Promise<void> {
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

  // The standalone SSE stream (GET): a stateless server has nothing to send on it, and each open one held a socket, a
  // client and a server. The MCP spec lets the server answer 405 (« does not offer an SSE stream at this endpoint »);
  // MCP clients then carry on with POST only.
  if (method === 'GET' && !hosted.getStream) {
    writeJson(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this server offers no SSE stream; send POST.' }, id: null }, { allow: 'POST, DELETE' });
    return;
  }

  let body: unknown;
  if (method === 'POST') {
    try {
      const parsed = await parsedBody(req, (bytes) => admitLarge(apiKey, hosted, bytes));
      body = parsed.body;
      res.once('close', parsed.release);
    } catch (err) {
      if (err instanceof BodyRefused) {
        req.resume();
        writeJson(res, err.status, { error: { code: err.code, message: err.message } }, { ...err.headers, connection: 'close' });
        return;
      }
      if (err instanceof CallerGone) return;
      if (!(err instanceof BodyTooLarge)) throw err;
      req.resume();
      writeJson(
        res,
        413,
        { error: { code: 'payload_too_large', message: `Request body above ${MAX_BODY_BYTES / 1024 / 1024} MiB. Uploads take files up to 100 MB.` } },
        { connection: 'close' },
      );
      return;
    }
  }

  // One client, one server, one transport per request, all built from this request's key and dropped with it.
  const config: Config = { ...hosted, apiKey };
  const client = createClient(config);
  const server = createServer(config, client, stopping);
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
    await transport.handleRequest(req, res, body);
  } catch (err) {
    cleanup();
    throw err;
  }
}

/** Logs a failed request and answers 500 when the response has not started; never throws (the process serves everyone). */
function failed(res: ServerResponse, err: unknown): void {
  process.stderr.write(`[2dai-mcp-server] handler failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  try {
    if (!res.headersSent) writeJson(res, 500, { error: { code: 'internal', message: 'Request handling failed' } });
    else res.end();
  } catch {
    /* the socket is already gone */
  }
}

export function startHttpServer(hosted: HostedConfig): void {
  // Aborted on SIGTERM / SIGINT: every tool still waiting on a paid generation or run stops waiting at once and answers
  // with its queueId / runId, so a deploy never leaves a caller with a charge and no ticket.
  const stopping = new AbortController();
  // POST requests still being answered; on shutdown the sockets close once they are all out (an open SSE GET stream
  // carries nothing on this stateless server and does not hold the exit).
  let answering = 0;
  const closeSocketsWhenAnswered = (): void => {
    if (stopping.signal.aborted && answering === 0) setTimeout(() => httpServer.closeAllConnections?.(), 200).unref();
  };
  const httpServer = createHttpServer((req, res) => {
    if (req.method === 'POST') {
      answering++;
      res.once('close', () => {
        answering--;
        closeSocketsWhenAnswered();
      });
    }
    // Any failure, including a caller that hangs up mid-upload, ends this request only.
    handle(req, res, hosted, stopping.signal).catch((err: unknown) => failed(res, err));
  });

  // Malformed HTTP frames must not take the whole process down.
  // A caller hanging up mid-request (HPE_INVALID_EOF_STATE, ECONNRESET) is not logged: one line per hang-up let
  // anyone fill the container logs.
  httpServer.on('clientError', (err: NodeJS.ErrnoException, socket) => {
    if (err.code === 'HPE_INVALID_EOF_STATE' || err.code === 'ECONNRESET') {
      socket.destroy();
      return;
    }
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
  httpServer.keepAliveTimeout = hosted.keepAliveTimeoutMs;
  httpServer.headersTimeout = HEADERS_TIMEOUT_MS;
  httpServer.requestTimeout = REQUEST_TIMEOUT_MS;
  httpServer.listen(hosted.port, hosted.bindHost, () => {
    process.stderr.write(`[2dai-mcp-server] http ready on ${hosted.bindHost}:${hosted.port} (version ${VERSION})\n`);
  });

  // Graceful shutdown (compose stop, k8s SIGTERM): stop accepting work, end the waits so in-flight calls answer with
  // their ticket right away, then exit once the responses are out — well inside the orchestrator's 10 s grace.
  const shutdown = (sig: string) => (): void => {
    process.stderr.write(`[2dai-mcp-server] ${sig} — shutting down\n`);
    stopping.abort();
    httpServer.close(() => process.exit(0));
    httpServer.closeIdleConnections?.();
    closeSocketsWhenAnswered();
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown('SIGTERM'));
  process.on('SIGINT', shutdown('SIGINT'));
}
