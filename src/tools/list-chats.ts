import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { guard, ok } from '../result.js';
import { chatRow } from './studio-shared.js';

const MODES = ['free', 'image', 'video'] as const;
const SORTS = ['last-message', 'updated', 'created', 'az', 'trashed-at'] as const;

export const registerListChats: RegisterTool = (server, ctx) => {
  server.registerTool(
    'list_chats',
    {
      title: 'List TIXI chats',
      description:
        'Page through the user\'s TIXI chats (private conversations with the 2DAI assistant), newest activity first. ' +
        'Needs the opt-in "chats" scope with "read". Search looks in titles and summaries only, not in message texts. ' +
        'NSFW chats are listed with nsfw: true unless excludeNsfw is set. Read a chat with get_chat. Costs nothing and ' +
        'changes nothing.',
      inputSchema: {
        search: z.string().max(64).optional().describe('Text matched in the title or the summary (case-insensitive).'),
        chatFolderId: z.string().optional().describe('Only the chats of this chat folder (manage_item_folders kind "chats"), or "none" for the chats in no folder.'),
        favorite: z.boolean().optional().describe('true = favourites only, false = the others.'),
        mode: z.enum(MODES).optional().describe('Only this kind of chat.'),
        excludeNsfw: z.boolean().optional().describe('Leave out the NSFW chats.'),
        trashed: z.boolean().optional().describe('The conversations trash instead of the active chats.'),
        sort: z.enum(SORTS).optional().describe('Order (default last-message; trashed-at in the trash).'),
        limit: z.number().int().min(1).max(100).optional().describe('Rows per page (default 20).'),
        page: z.number().int().min(1).optional().describe('Page number, from 1.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      const page = await ctx.client.chats.list({ ...args, signal: extra.signal });
      const rows = page.chats.map(chatRow);
      return ok(
        `${rows.length} of ${page.total} chat(s), page ${page.page}${page.hasMore ? ' — more available, ask for the next page' : ''}. ` +
        `Account: ${page.counts.active} active, ${page.counts.trashed} in the trash.`,
        { chats: rows, total: page.total, page: page.page, hasMore: page.hasMore, counts: page.counts },
      );
    }),
  );
};
