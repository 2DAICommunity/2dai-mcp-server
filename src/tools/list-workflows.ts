import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { guard, ok } from '../result.js';
import { workflowRow } from './studio-shared.js';

const SORTS = ['az', 'edited', 'last-run'] as const;

export const registerListWorkflows: RegisterTool = (server, ctx) => {
  server.registerTool(
    'list_workflows',
    {
      title: 'List Studio workflows',
      description:
        'Page through the user\'s AI Pro Studio workflows (A → Z by default), with their last run and their task. ' +
        'Needs the opt-in "studio" scope with "read". Open one with get_workflow. Costs nothing and changes nothing.',
      inputSchema: {
        search: z.string().max(64).optional().describe('Text matched in the title.'),
        workflowFolderId: z.string().optional().describe('Only the workflows of this Studio folder (manage_item_folders kind "studio"), or "none" for the workflows in no folder.'),
        favorite: z.boolean().optional().describe('true = favourites only, false = the others.'),
        sort: z.enum(SORTS).optional().describe('az (default), edited (last edit first) or last-run.'),
        trashed: z.boolean().optional().describe('The Studio trash instead.'),
        limit: z.number().int().min(1).max(100).optional().describe('Rows per page (default 25).'),
        page: z.number().int().min(1).optional().describe('Page number, from 1.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      const page = await ctx.client.studio.workflows.list({ ...args, signal: extra.signal });
      const rows = page.workflows.map(workflowRow);
      return ok(
        `${rows.length} of ${page.total} workflow(s), page ${page.page}${page.hasMore ? ' — more available, ask for the next page' : ''}. ` +
        `Account: ${page.counts.active} active (max ${page.limits.maxWorkflows}), ${page.counts.trashed} in the trash.`,
        { workflows: rows, total: page.total, page: page.page, hasMore: page.hasMore, counts: page.counts, limits: page.limits },
      );
    }),
  );
};
