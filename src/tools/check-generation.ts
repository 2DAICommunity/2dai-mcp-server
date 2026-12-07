import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiError, type Creation, type QueueState } from '2dai-cloud-sdk';
import type { RegisterTool } from './types.js';
import type { RequestContext } from '../context.js';
import {
  creationOf, endedResult, failureReason, generationSummary, handler, hydrateForResponse, nsfwProseFragment, ok, outcomeText, withBlock,
} from '../result.js';

/** Terminal statuses other than 'completed' (the SDK's own terminal set). */
const ENDED = new Set(['failed', 'cancelled', 'dismissed', 'timeout', 'expired']);

/** One queueId: the finished creation with its preview, the outcome of an ended job, or "still running". */
async function checkOne(rc: RequestContext, queueId: string): Promise<CallToolResult> {
  const state = await rc.client.queue.get(queueId, rc.signal);
  if (state.status === 'completed') {
    const { creation, preview } = await hydrateForResponse(rc, state);
    return withBlock(ok(
      `Done. creationId ${state.creationId}.` + nsfwProseFragment(creation) +
      ' Share the viewUrl with the user; preview attached inline (when the output is an image), and ' +
      'download_creation saves the full asset locally.',
      generationSummary(state, creation),
    ), preview);
  }
  if (ENDED.has(state.status)) return endedResult(state);
  return ok(`Still ${state.status}. Check again in a few seconds.`, generationSummary(state));
}

/** One job of a batch: its state and row, or why it could not be read. */
type Job = { queueId: string; state?: QueueState; creation?: Creation; unreadable?: string };

/** A transient failure (429, 5xx, network): reading again later may work, so it says nothing about the jobs. */
function isTransient(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return ['NETWORK_ERROR', 'TIMEOUT', 'BAD_RESPONSE'].includes(err.code) || err.httpStatus === 408 || err.httpStatus === 429 || err.httpStatus >= 500;
}

/** One read per id, each failure kept on its own job. */
async function readEach(rc: RequestContext, ids: string[]): Promise<Job[]> {
  return Promise.all(ids.map(async (queueId): Promise<Job> => {
    try {
      return { queueId, state: await rc.client.queue.get(queueId, rc.signal) };
    } catch (err) {
      if (rc.signal.aborted) throw err;
      return { queueId, unreadable: failureReason(err) };
    }
  }));
}

/** Every job in one request (`GET /v1/queue?ids=`, servers 2.15.7+). A server without that route (or refusing one of
 *  the ids) is read one id at a time instead; a transient failure leaves every job « could not be read ». */
async function readStates(rc: RequestContext, ids: string[]): Promise<Job[]> {
  try {
    const { items, missing } = await rc.client.queue.getMany(ids, rc.signal);
    const found = new Map(items.map((s) => [s.queueId, s]));
    return ids.map((queueId): Job => {
      const state = found.get(queueId);
      if (state) return { queueId, state };
      return { queueId, unreadable: missing.includes(queueId) ? 'not found on this account' : 'absent from the answer' };
    });
  } catch (err) {
    if (rc.signal.aborted) throw err;
    if (isTransient(err)) return ids.map((queueId) => ({ queueId, unreadable: failureReason(err) }));
    return readEach(rc, ids);
  }
}

/** Up to 25 queueIds, one line each, no previews. A job that cannot be read says so: it is never reported as an ended
 *  job, which an agent could answer by submitting — and paying — again. */
async function checkBatch(rc: RequestContext, queueIds: string[]): Promise<CallToolResult> {
  const jobs = await Promise.all((await readStates(rc, [...new Set(queueIds)])).map(async (job): Promise<Job> => (
    job.state?.status === 'completed' ? { ...job, creation: await creationOf(rc, job.state) } : job
  )));
  const done = jobs.filter((j) => j.state?.status === 'completed').length;
  const ended = jobs.filter((j) => j.state && ENDED.has(j.state.status)).length;
  const unreadable = jobs.filter((j) => !j.state).length;
  const pending = jobs.length - done - ended - unreadable;
  const lines = jobs.map(({ queueId, state, creation, unreadable: why }) => {
    if (!state) return `${queueId}: could not be read (${why}) — check it again; it was not reported as ended`;
    if (state.status === 'completed') return `${queueId}: done → creationId ${state.creationId}${nsfwProseFragment(creation)}`;
    const outcome = ENDED.has(state.status) ? outcomeText(state) : undefined;
    return `${queueId}: ${state.status}${outcome ? ` — ${outcome}` : ''}`;
  });
  return ok(
    `${done} done, ${pending} still running, ${unreadable ? `${unreadable} could not be read, ` : ''}${ended} ended in error.\n` +
    lines.join('\n') + (pending > 0 || unreadable > 0 ? '\nCheck again in a few seconds for the running ones.' : ''),
    {
      jobs: jobs.map(({ queueId, state, creation }) => (state ? generationSummary(state, creation) : { queueId, status: 'unknown', lookupFailed: true })),
      done,
      pending,
      ...(unreadable ? { unreadable } : {}),
    },
  );
}

/** The other half of the adaptive wait: whenever a generation outlives the
 *  wait budget, this is how the agent collects it. */
export const registerCheckGeneration: RegisterTool = (server, ctx) => {
  server.registerTool(
    'check_generation',
    {
      title: 'Check a generation',
      description:
        'Look up one generation by its queueId — the one returned when a generate_* call outlived its wait budget — ' +
        'or up to 25 at once with queueIds. Reports which are still running and returns the finished creations ' +
        'once they land (batch mode: one line per job, no inline previews). Costs nothing.',
      inputSchema: {
        queueId: z.string().min(1).optional().describe('The queueId from a previous generate_* call.'),
        queueIds: z.array(z.string().min(1)).min(1).max(25).optional()
          .describe('Several queueIds to poll in one call (max 25) — for a batch of shots.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      if (args.queueIds?.length) return checkBatch(rc, args.queueIds);
      if (!args.queueId) throw new Error('Pass a queueId, or queueIds for a batch.');
      return checkOne(rc, args.queueId);
    }),
  );
};
