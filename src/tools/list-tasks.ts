import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { guard, ok } from '../result.js';
import { ID32, taskRow } from './studio-shared.js';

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
    async (args, extra) => guard(async () => {
      const page = await ctx.client.studio.tasks.list({ ...(args.workflowId ? { workflowId: args.workflowId } : {}), signal: extra.signal });
      const l = page.limits;
      const on = page.tasks.filter((t) => t.enabled).length;
      return ok(
        `${page.tasks.length} task(s), ${on} on. Limits: ${l.canUseTasks ? `${l.tasks} of ${l.maxTasks} tasks, every ${l.minIntervalMinutes} min at most, daily cap $${l.minDailySpendCapUsd}–$${l.maxDailySpendCapUsd} (default $${l.defaultDailySpendCapUsd})` : 'tasks are not open on this tier'}.`,
        { tasks: page.tasks.map(taskRow), limits: l },
      );
    }),
  );
};
