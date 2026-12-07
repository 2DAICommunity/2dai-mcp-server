import { TimeoutError, type QueueState, type QueueTicket, type StudioRun } from '2dai-cloud-sdk';
import type { RequestContext } from './context.js';
import { failureReason } from './result.js';

export type WaitOutcome =
  | { kind: 'done'; ticket: QueueTicket; state: QueueState }
  | { kind: 'failed'; ticket: QueueTicket; state: QueueState }
  | { kind: 'pending'; ticket: QueueTicket; lastStatus?: string; stopReason?: string };

/** The signal a wait runs under: the host's cancel, or (hosted) this process shutting down. `release` drops the
 *  listener it put on the process-wide signal. */
function waitSignal(ctx: RequestContext): { signal: AbortSignal; release: () => void } {
  const stopping = ctx.stopping;
  if (!stopping) return { signal: ctx.signal, release: () => {} };
  const ctrl = new AbortController();
  const abort = (): void => ctrl.abort();
  if (ctx.signal.aborted || stopping.aborted) abort();
  ctx.signal.addEventListener('abort', abort, { once: true });
  stopping.addEventListener('abort', abort, { once: true });
  return {
    signal: ctrl.signal,
    release: () => {
      ctx.signal.removeEventListener('abort', abort);
      stopping.removeEventListener('abort', abort);
    },
  };
}

/** Why the tool stopped following something it already submitted, when it was not the wait budget; undefined means
 *  the host cancelled the call (nobody is left to read the reply, so the error propagates). */
function stopReason(ctx: RequestContext, err: unknown): string | undefined {
  if (ctx.signal.aborted) return undefined;
  if (ctx.stopping?.aborted) return 'the MCP server is restarting';
  return `reading its status failed: ${failureReason(err)}`;
}

/** Adaptive wait — the resolution to the core tension between generation times
 *  (10 s for a fast image, ~3 min for video) and the tool-call timeouts MCP
 *  hosts impose.
 *
 *  Always submits with `wait: false` first. Blocking submits would surface a
 *  timeout as a thrown error carrying no queueId, and the caller would have
 *  paid for a generation it can no longer find. Holding the ticket first means
 *  every outcome — the budget running out, a 429, a 5xx, a network error on the
 *  status poll, the hosted server shutting down — still tells the agent what to
 *  poll. Only the host's own cancel propagates.
 *
 *  Under the budget the tool feels one-shot, which is the 90 % case. Over it,
 *  it degrades to a ticket plus an explicit next step rather than hanging until
 *  the host kills the call. */
export async function submitAndWait(ctx: RequestContext, submit: () => Promise<QueueTicket>): Promise<WaitOutcome> {
  const ticket = await submit();
  if (ctx.config.waitBudgetMs <= 0) return { kind: 'pending', ticket, lastStatus: ticket.status };
  const { signal, release } = waitSignal(ctx);
  try {
    const state = await ctx.client.queue.waitFor(ticket.queueId, { timeoutMs: ctx.config.waitBudgetMs, signal });
    // Any terminal status comes back as a value; only 'completed' is a success.
    return state.status === 'completed' ? { kind: 'done', ticket, state } : { kind: 'failed', ticket, state };
  } catch (err) {
    if (err instanceof TimeoutError && !signal.aborted) return { kind: 'pending', ticket };
    const reason = stopReason(ctx, err);
    if (reason === undefined) throw err;
    return { kind: 'pending', ticket, stopReason: reason };
  } finally {
    release();
  }
}

/** The same budget for a Studio run that was started (and is being charged): the run as last read, plus why following
 *  it stopped early. Never throws once the run exists, except on the host's own cancel. */
export async function followRun(
  ctx: RequestContext,
  started: StudioRun,
  wait: boolean,
): Promise<{ run: StudioRun; stopReason?: string }> {
  if (!wait || !started.active || ctx.config.waitBudgetMs <= 0) return { run: started };
  const runs = ctx.client.studio.runs;
  const { signal, release } = waitSignal(ctx);
  try {
    return { run: await runs.waitFor(started.runId, { timeoutMs: ctx.config.waitBudgetMs, intervalMs: 3000, signal }) };
  } catch (err) {
    if (!(err instanceof TimeoutError) || signal.aborted) {
      const reason = stopReason(ctx, err);
      if (reason === undefined) throw err;
      return { run: started, stopReason: reason };
    }
  } finally {
    release();
  }
  // The budget ran out: one last read for the progress to report.
  try {
    return { run: (await runs.get(started.runId, ctx.signal)).run };
  } catch (err) {
    const reason = stopReason(ctx, err);
    if (reason === undefined) throw err;
    return { run: started, stopReason: reason };
  }
}
