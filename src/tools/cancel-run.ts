import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { handler, ok } from '../result.js';
import { ID32 } from './args.js';
import { runDetail } from './studio-shared.js';

export const registerCancelRun: RegisterTool = (server, ctx) => {
  server.registerTool(
    'cancel_run',
    {
      title: 'Stop a Studio run',
      description:
        'Stop a live Studio run after its current step; steps still in the queue are refunded, finished steps are kept ' +
        '(and their cost). Needs the "studio" scope with "generate". An ended run answers NOT_ACTIVE. A stopped run can ' +
        'be resumed later with run_workflow resumeRunId.',
      inputSchema: {
        runId: z.string().regex(ID32).describe('The live run (from run_workflow or check_run).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      const r = await rc.client.studio.runs.cancel(args.runId, rc.signal);
      return ok(
        `Stop requested for run ${r.runId}: it ends after the current step (status ${r.status}); queued steps are refunded. $${r.netCostUsd.toFixed(2)} charged so far.`,
        runDetail(r),
      );
    }),
  );
};
