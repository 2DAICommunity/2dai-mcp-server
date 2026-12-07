import { Client } from '2dai-cloud-sdk';
import type { Config } from './config.js';

/** Everything a tool handler is allowed to reach. Handlers receive this
 *  explicitly — none of them touches `process.env`, stdio or a module-level
 *  singleton, which is what lets the hosted process serve many users at once:
 *  each request brings its own key, client and context. */
export interface ToolContext {
  client: Client;
  config: Config;
  /** Hosted process only: aborted when it shuts down, so a tool waiting on a paid generation or run stops waiting and
   *  hands back its queueId / runId before the process exits. */
  stopping?: AbortSignal;
}

/** The per-request slice: the host's cancellation signal, so a tool the user
 *  interrupted stops polling instead of burning API calls to completion. */
export interface RequestContext extends ToolContext {
  signal: AbortSignal;
}

export const VERSION = '2.7.1';

/** Builds the SDK client. `integration: 'mcp'` matters: it is how the
 *  platform attributes every creation made through this server to the MCP
 *  integration (`source: 'mcp'`), which is what files them into the
 *  dashboard's Cloud Drive → MCP collection. Drop it and every creation is
 *  silently misfiled under SDK — which is why the E2E suite asserts the
 *  stamp rather than trusting a code review. */
export function createClient(config: Config): Client {
  return new Client({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
    integration: 'mcp',
    integrationVersion: VERSION,
  });
}
