import { z } from 'zod';
import type { StudioTaskLimits } from '2dai-cloud-sdk';
import type { RegisterTool } from './types.js';
import { handler, ok } from '../result.js';
import { compact, ID32 } from './args.js';
import { taskRow } from './studio-shared.js';

function limitsText(l: StudioTaskLimits): string {
  return l.canUseTasks
    ? `${l.tasks} of ${l.maxTasks} tasks, every ${l.minIntervalMinutes} min at most, daily cap $${l.minDailySpendCapUsd}–$${l.maxDailySpendCapUsd} (default $${l.defaultDailySpendCapUsd})`
    : 'tasks are not open on this tier';
}

export const registerListTasks: RegisterTool = (server, ctx) => {
  server.registerTool(
    'list_tasks',
    {
      title: 'List Studio tasks',
      description:
        'The Studio tasks (a workflow run on a schedule or on each new file in a collection; one task per workflow) ' +
        'with their trigger, daily cap, next run, pause reason and last run, plus the account\'s task limits. Needs ' +
        'the "studio" scope with "read". Without workflowId, the tasks of trashed workflows are left out. Costs ' +
        'nothing and changes nothing.',
      inputSchema: {
        workflowId: z.string().regex(ID32).optional().describe('Only the task of this workflow (also when the workflow is in the trash).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      const page = await rc.client.studio.tasks.list({ ...compact({ workflowId: args.workflowId }), signal: rc.signal });
      const on = page.tasks.filter((t) => t.enabled).length;
      return ok(
        `${page.tasks.length} task(s), ${on} on. Limits: ${limitsText(page.limits)}.`,
        { tasks: page.tasks.map(taskRow), limits: page.limits },
      );
    }),
  );
};
