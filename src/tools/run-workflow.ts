import { z } from 'zod';
import { TimeoutError, type StudioQuote, type StudioRun } from '2dai-cloud-sdk';
import type { RegisterTool } from './types.js';
import type { RequestContext } from '../context.js';
import { guard, ok } from '../result.js';
import { ID32, inputsFor, inputsSchema, runDetail, stopNote } from './studio-shared.js';

const usd = (n: number | null | undefined): string => (typeof n === 'number' ? `$${n.toFixed(2)}` : '—');

function quoteSummary(q: StudioQuote): string {
  const price = `${q.upTo ? 'up to ' : ''}${usd(q.totalUsd)}${q.minUsd !== q.totalUsd ? ` (at least ${usd(q.minUsd)})` : ''}`;
  const paid = q.steps.filter((s) => !s.reused && s.costUsd > 0).length;
  const credit = q.enoughCredit ? `credit ${usd(q.creditUsd)}` : `NOT enough credit (${usd(q.creditUsd)})`;
  const key = q.keyHeadroomUsd === null ? '' : `; this key may still spend ${usd(q.keyHeadroomUsd)}`;
  const errors = q.errors.length ? ` It would be refused: ${q.errors.map((e) => e.message).join(' ')}` : '';
  const warnings = q.warnings.length ? ` Warnings: ${q.warnings.map((e) => e.message).join(' ')}` : '';
  const reused = q.reusedCount ? `, ${q.reusedCount} reused at $0` : '';
  return `Quote: ${price} for ${paid} paid step(s)${reused}; ${credit}${key}.${errors}${warnings} ` +
    (q.ok ? `Tell the user the price; to run, call run_workflow again with maxCostUsd ≥ ${q.totalUsd}.` : 'Fix the problem before running.');
}

function runSummary(r: StudioRun): string {
  const outs = r.outputs?.length ? ` ${r.outputs.length} output(s): ${r.outputs.map((o) => o.creationId).join(', ')} (get_creation / download_creation).` : '';
  const err = r.error ? ` ${r.error.message}` : '';
  if (r.active) return `Run ${r.runId} is ${r.status} (${r.done}/${r.total} steps, ${usd(r.netCostUsd)} so far). Call check_run with this runId to follow it — do not start it again.`;
  return `Run ${r.runId} ${r.status} — ${usd(r.netCostUsd)} charged (${r.done}/${r.total} steps).${err}${stopNote(r)}${outs}${r.resumable ? ' It can be resumed (run_workflow resumeRunId).' : ''}`;
}

/** Waits like the generate_* tools (TWODAI_WAIT_BUDGET_MS), then hands back the running run. */
async function settle(ctx: RequestContext, started: StudioRun, wait: boolean): Promise<StudioRun> {
  if (!wait || !started.active || ctx.config.waitBudgetMs <= 0) return started;
  try {
    return await ctx.client.studio.runs.waitFor(started.runId, { timeoutMs: ctx.config.waitBudgetMs, intervalMs: 3000, signal: ctx.signal });
  } catch (err) {
    if (err instanceof TimeoutError) return (await ctx.client.studio.runs.get(started.runId, ctx.signal)).run;
    throw err;
  }
}

export const registerRunWorkflow: RegisterTool = (server, ctx) => {
  server.registerTool(
    'run_workflow',
    {
      title: 'Quote or run a Studio workflow (spends credit)',
      description:
        'Run an existing Studio workflow as saved, or quote it. ALWAYS quote first (quoteOnly: true — free, needs the ' +
        '"studio" scope with "read") and tell the user the price; then run with maxCostUsd (REQUIRED, needs "studio" ' +
        'with "generate"): the run is refused uncharged when the quote is above it. Every paid step is charged ' +
        'through this API key (its spend cap, its Usage). "inputs" change input boxes for this run only (never saved; ' +
        'boxIds and keys from get_workflow; they also need "studio" with "read"). forceAll / forceBoxIds re-run boxes instead of reusing results. The tool ' +
        'waits like generate_* (about 45 s), then returns the runId: follow it with check_run, never start it again ' +
        '(a second run while one is live is refused with its runId, uncharged). maxCostUsd also holds during the run: a paid ' +
        'step that would pass it is not charged, and the run stops (COST_ABOVE_MAX), resumable. resumeRunId re-runs what ' +
        'failed in an ended run, charged to this key, with its own maxCostUsd counted from the resume. A FOLDER_GONE ' +
        'refusal is fixed by the user in the Studio editor.',
      inputSchema: {
        workflowId: z.string().regex(ID32).optional().describe('The workflow (from list_workflows). Not with resumeRunId.'),
        quoteOnly: z.boolean().optional().describe('true = only the free quote, nothing runs or is charged.'),
        maxCostUsd: z.number().min(0).max(10000).optional().describe('Required to run or resume: the most the user agreed to spend, in USD (≥ the quote\'s totalUsd). It also stops the run mid-way; on a resume it counts from the resume.'),
        inputs: inputsSchema.optional().describe('Values for input boxes, this run only: [{ boxId, key, value }].'),
        forceAll: z.boolean().optional().describe('Run every box again (no reuse of earlier results).'),
        forceBoxIds: z.array(z.string().min(1).max(24)).max(50).optional().describe('Regenerate only these boxes.'),
        revision: z.number().int().min(1).optional().describe('The revision read in get_workflow; refused when the saved workflow is newer.'),
        resumeRunId: z.string().regex(ID32).optional().describe('Resume this ended run instead (re-runs what failed, was skipped or cancelled).'),
        wait: z.boolean().optional().describe('Wait for the end up to the wait budget (default true).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      const rctx: RequestContext = { ...ctx, signal: extra.signal };
      const runs = ctx.client.studio.runs;
      if (args.forceAll && args.forceBoxIds?.length) throw new Error('Pass forceAll or forceBoxIds, not both.');
      const force = args.forceAll ? 'all' as const : args.forceBoxIds?.length ? args.forceBoxIds : undefined;

      if (args.resumeRunId) {
        if (args.workflowId || args.inputs?.length || force || args.quoteOnly) {
          throw new Error('resumeRunId takes only maxCostUsd (and wait): a resume re-runs the run\'s own failed steps.');
        }
        if (args.maxCostUsd === undefined) throw new Error('maxCostUsd is required to resume: the most the user agreed to spend, in USD.');
        const started = await runs.resume(args.resumeRunId, { maxCostUsd: args.maxCostUsd, signal: extra.signal });
        const r = await settle(rctx, started, args.wait !== false);
        return ok(runSummary(r), runDetail(r));
      }

      if (!args.workflowId) throw new Error('workflowId is required (or resumeRunId to resume a run).');
      const inputs = await inputsFor(rctx, args.workflowId, args.inputs);
      if (args.quoteOnly) {
        const q = await runs.quote(args.workflowId, { ...(inputs ? { inputs } : {}), ...(force ? { force } : {}), signal: extra.signal });
        return ok(quoteSummary(q), {
          ok: q.ok, totalUsd: q.totalUsd, minUsd: q.minUsd, upTo: q.upTo, fullUsd: q.fullUsd, reusedCount: q.reusedCount,
          nothingChanged: q.nothingChanged, creditUsd: q.creditUsd, enoughCredit: q.enoughCredit,
          keySpendLimitUsd: q.keySpendLimitUsd, keyHeadroomUsd: q.keyHeadroomUsd,
          tools: q.tools, maxTools: q.maxTools, mediaLeftToday: q.mediaLeftToday, tixiLeftToday: q.tixiLeftToday,
          steps: q.steps.map((s) => ({ boxId: s.boxId, title: s.boxIndex ? `${s.title} #${s.boxIndex}` : s.title, costUsd: s.costUsd, ...(s.reused ? { reused: true } : {}), ...(s.conditional ? { conditional: true } : {}) })),
          errors: q.errors, warnings: q.warnings,
        });
      }
      if (args.maxCostUsd === undefined) {
        throw new Error('maxCostUsd is required to run: quote first (quoteOnly: true), tell the user the price, then run with maxCostUsd ≥ the quote\'s totalUsd.');
      }
      const started = await runs.run(args.workflowId, {
        ...(inputs ? { inputs } : {}),
        ...(force ? { force } : {}),
        ...(args.revision !== undefined ? { revision: args.revision } : {}),
        maxCostUsd: args.maxCostUsd,
        signal: extra.signal,
      });
      const r = await settle(rctx, started, args.wait !== false);
      return ok(runSummary(r), runDetail(r));
    }),
  );
};
