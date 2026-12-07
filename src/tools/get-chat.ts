import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { handler, ok } from '../result.js';
import { compact, ID32 } from './args.js';
import { chatDetail, messageRow } from './chat-rows.js';

export const registerGetChat: RegisterTool = (server, ctx) => {
  server.registerTool(
    'get_chat',
    {
      title: 'Read a TIXI chat',
      description:
        'Read one TIXI chat: a page of its messages (the latest by default, oldest first within the page), its ' +
        'references and its current draft. Needs the "chats" scope with "read". Texts are cut at maxChars (1000 by ' +
        'default, 0 = full); to read one message in full, pass from=<index>, limit=1, maxChars=0. Prompt cards list ' +
        'the creationIds they produced: use get_creation / download_creation for them (no image is sent here). ' +
        'Reading changes nothing: the chat stays unread on the web. This server never writes in a chat.',
      inputSchema: {
        chatId: z.string().regex(ID32).describe('The chat (from list_chats).'),
        before: z.number().int().min(0).optional().describe('The page of messages just older than this index (nextBefore of the previous page).'),
        from: z.number().int().min(0).optional().describe('The page of messages from this index on (reading forward). Not with "before".'),
        limit: z.number().int().min(1).max(100).optional().describe('Messages per page (default 20).'),
        maxChars: z.number().int().min(0).max(20000).optional().describe('Cut each text at this many characters (default 1000; 0 = full; otherwise at least 100).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      if (args.before !== undefined && args.from !== undefined) throw new Error('Pass "before" or "from", not both.');
      const maxChars = args.maxChars ?? 1000;
      const t = await rc.client.chats.get(args.chatId, {
        ...compact({ before: args.before, from: args.from }),
        limit: args.limit ?? 20,
        // The API reads 1–99 as 100; say so in the request rather than rely on it.
        maxChars: maxChars > 0 && maxChars < 100 ? 100 : maxChars,
        signal: rc.signal,
      });
      const c = t.chat;
      const first = t.messages[0];
      const last = t.messages[t.messages.length - 1];
      const span = first && last ? ` (index ${first.index}–${last.index})` : '';
      const more = !t.hasMore ? ''
        : t.nextBefore !== null ? ` Older messages: pass before=${t.nextBefore}.`
        : t.nextFrom !== null ? ` Newer messages: pass from=${t.nextFrom}.` : '';
      return ok(
        `Chat "${c.title}" (${c.mode}${c.nsfw ? ', NSFW' : ''}${c.trashed ? ', in the trash' : ''}${c.busy ? ', TIXI is replying' : ''}) — ` +
        `${t.messages.length} of ${c.messageCount} message(s)${span}.${more}`,
        { chat: chatDetail(c), messages: t.messages.map(messageRow), hasMore: t.hasMore, nextBefore: t.nextBefore, nextFrom: t.nextFrom },
      );
    }),
  );
};
