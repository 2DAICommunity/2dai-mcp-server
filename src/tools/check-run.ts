import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { guard, ok } from '../result.js';
import { ID32, runDetail, runRow, stopNote } from './studio-shared.js';

export const registerCheckRun: RegisterTool = (server, ctx) => {
  server.registerTool(
    'check_run',
    {
      title: 'Check a Studio run, or list recent runs',
      description:
        'With runId: one Studio run — status, each step (cost, creationIds, text, error) and every creation it made ' +
        '(use get_creation / download_creation for them). Without runId: the recent runs, newest first, optionally of ' +
        'one workflow or only the live ones. Needs the "studio" scope with "read". Costs nothing and changes nothing.',
      inputSchema: {
        runId: z.string().regex(ID32).optional().describe('The run (from run_workflow, get_workflow or a previous list).'),
        workflowId: z.string().regex(ID32).optional().describe('List only: the runs of this workflow.'),
        activeOnly: z.boolean().optional().describe('List only: the live runs.'),
        limit: z.number().int().min(1).max(50).optional().describe('List only: rows (default 10).'),
        before: z.string().optional().describe('List only: runs older than this ISO date (the createdAt of the last row).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      const runs = ctx.client.studio.runs;
      if (args.runId) {
        const { run: r, gate } = await runs.get(args.runId, extra.signal);
        const outs = r.outputs?.length ? ` ${r.outputs.length} output(s).` : '';
        const state = r.active
          ? `is ${r.status} (${r.done}/${r.total} steps${r.waitingForSlot ? ', waiting for a free slot' : ''}) — check again later`
          : `${r.status} (${r.done}/${r.total} steps)${r.error ? `: ${r.error.message}` : ''}${r.resumable ? ' — resumable with run_workflow resumeRunId' : ''}`;
        return ok(`Run ${r.runId} of "${r.workflowTitle}" ${state}; $${r.netCostUsd.toFixed(2)} charged.${r.active ? '' : stopNote(r)}${outs}${gate ? ` Studio: ${gate.message}` : ''}`, runDetail(r));
      }
      const page = await runs.list({
        ...(args.workflowId ? { workflowId: args.workflowId } : {}),
        ...(args.activeOnly ? { active: true } : {}),
        limit: args.limit ?? 10,
        ...(args.before ? { before: args.before } : {}),
        signal: extra.signal,
      });
      const rows = page.runs.map(runRow);
      const live = page.runs.filter((r) => r.active).length;
      return ok(
        `${rows.length} run(s)${live ? `, ${live} live` : ''}.${page.gate ? ` Studio: ${page.gate.message}` : ''}`,
        { runs: rows, ...(page.gate ? { gate: page.gate } : {}) },
      );
    }),
  );
};
