import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiError, type Creation, type QueueState, type QueueTicket } from '2dai-cloud-sdk';
import type { RequestContext } from '../context.js';
import { idempotencyToken } from '../idempotency.js';
import { submitAndWait } from '../wait.js';
import {
  endedResult, generationSummary, hydrateForResponse, nsfwProseFragment, ok, pendingResult, withBlock,
} from '../result.js';

export const QUALITY_IDS = ['auto', 'fast', 'normal', 'high', 'max', 'ultra', 'ultimate'] as const;

export const ALLOW_NSFW_HINT = 'Permit adult content, if the account allows it.';
export const PROMPT_CAP_HINT = 'Lower below Founder: see get_account → recommendation.promptMaxChars.';
export const WAIT_HINT = 'Block until ready (default true). Set false to get a queueId immediately.';

/** The schema field shared by every generate tool. */
export const allowNsfwArg = () => z.boolean().optional().describe(ALLOW_NSFW_HINT);

type Hydrated = { creation: Creation | undefined; preview: CallToolResult['content'][number] | undefined };

/** What differs between the generate tools; the flow (idempotency, submit, adaptive wait, reply) is `runGeneration`. */
export interface GenerationSpec<P extends object> {
  /** The tool name: idempotency tokens are scoped to it. */
  tool: string;
  /** The submit body, without the clientToken (built with `compact`, so an unset argument is absent). */
  params: P;

  /** false = return the queueId at once. */
  wait: boolean;
  submit: (body: P & { clientToken?: string }, opts: { wait: false; signal: AbortSignal }) => Promise<QueueTicket>;
  /** Video tools: the clip length the server accepted, and the sentence that reports it. */
  length?: (ticket: QueueTicket) => Promise<{ duration?: number; note: string }>;
  /** The finished job's row and inline preview; default = the row and a preview of the output, in parallel. */
  hydrate?: (rc: RequestContext, state: QueueState) => Promise<Hydrated>;
  /** The opening of the ready reply ("Image ready. creationId …."), before the content-rating fragment. */
  ready: (state: QueueState, creation: Creation | undefined, lengthNote: string) => string;
  /** The advice that closes the ready reply. */
  tail: string;
}

const DUPLICATE_NOTE = ' This exact request was already submitted moments ago: this is that job, charged once, not a second time.';

/** The sentence of a duplicate whose first job already ended: nothing new was started, the same call stays refused. */
const duplicateEndedNote = (windowMs: number) =>
  ` This exact request was already submitted moments ago and that job has ended: no new job was started and nothing was charged again. The same call is refused for up to ${Math.max(1, Math.round(windowMs / 1000))} s; change an argument, or wait, to start a new one.`;

/** The first job of a duplicate submit: 409 IDEMPOTENT_RETRY carries its queueId (servers 2.15.7+, SDK 3.7). */
function firstJobOf(err: unknown): string | undefined {
  return err instanceof ApiError && err.code === 'IDEMPOTENT_RETRY' && err.queueId ? err.queueId : undefined;
}

/** Submit a generation and answer with the finished creation, or its queueId when it outlives the wait budget (or
 *  following it fails). The token is stable within the idempotency window, so a host retry of the same call is refused
 *  by the API (409 IDEMPOTENT_RETRY) instead of charged twice — see idempotency.ts — and that refusal names the first
 *  job, which this call then follows as if it had started it: the agent gets the job, never a bare error. Only a call
 *  that sent its own token follows: without one (window 0) the server's own 5 s match could be another request. */
export async function runGeneration<P extends object>(rc: RequestContext, spec: GenerationSpec<P>): Promise<CallToolResult> {
  const token = idempotencyToken(spec.tool, spec.params, rc.config.idempotencyWindowMs);
  let duplicate = false;
  const submit = async (): Promise<QueueTicket> => {
    try {
      return await spec.submit({ ...spec.params, ...(token ? { clientToken: token } : {}) }, { wait: false, signal: rc.signal });
    } catch (err) {
      const first = token ? firstJobOf(err) : undefined;
      if (!first) throw err;
      duplicate = true;
      return { queueId: first, status: 'pending' };
    }
  };
  const lengthOf = (ticket: QueueTicket) => (spec.length ? spec.length(ticket) : Promise.resolve({ duration: undefined, note: '' }));
  const dup = () => (duplicate ? { duplicate: true } : {});

  if (!spec.wait) {
    const ticket = await submit();
    const { duration, note } = await lengthOf(ticket);
    return ok(
      `${duplicate ? 'Already submitted moments ago by this exact request: this is that job, charged once, not a second time.' : 'Queued.'}${note} ` +
      `Call check_generation with queueId "${ticket.queueId}" to collect it.`,
      { queueId: ticket.queueId, ...(duplicate ? {} : { status: ticket.status }), quality: ticket.quality, costUsd: ticket.costUsd, ...(duration !== undefined ? { duration } : {}), ...dup() },
    );
  }

  const outcome = await submitAndWait(rc, submit);
  if (outcome.kind === 'failed') {
    return duplicate
      ? endedResult(outcome.state, { note: duplicateEndedNote(rc.config.idempotencyWindowMs), data: { duplicate: true } })
      : endedResult(outcome.state);
  }
  const { duration, note } = await lengthOf(outcome.ticket);
  if (outcome.kind === 'pending') {
    return pendingResult(outcome.ticket, outcome.lastStatus, note + (duplicate ? DUPLICATE_NOTE : ''), outcome.stopReason, dup());
  }

  const { state } = outcome;
  const { creation, preview } = await (spec.hydrate ?? hydrateForResponse)(rc, state);
  return withBlock(
    ok(
      spec.ready(state, creation, note) + (duplicate ? DUPLICATE_NOTE : '') + nsfwProseFragment(creation) + spec.tail,
      { ...generationSummary(state, creation), ...(duration !== undefined ? { duration } : {}), ...dup() },
    ),
    preview,
  );
}
