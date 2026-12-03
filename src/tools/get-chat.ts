import { z } from 'zod';
import type { ChatMessage } from '2dai-cloud-sdk';
import type { RegisterTool } from './types.js';
import { guard, ok } from '../result.js';

/** One message in compact form: the text, the card's prompt and the creationIds of its results (never an image). */
function messageRow(m: ChatMessage): Record<string, unknown> {
  const c = m.card;
  return {
    index: m.index,
    role: m.role,
    at: m.createdAt,
    ...(m.text !== undefined ? { text: m.text } : {}),
    ...(m.reply !== undefined ? { reply: m.reply } : {}),
    ...(m.truncated ? { truncated: true } : {}),
    ...(m.edited ? { edited: true } : {}),
    ...(m.references?.length ? { references: m.references } : {}),
    ...(c ? {
      card: {
        kind: c.kind,
        ...(c.tool ? { tool: c.tool } : {}),
        ...(c.prompt ? { prompt: c.prompt } : {}),
        ...(c.negativePrompt ? { negativePrompt: c.negativePrompt } : {}),
        ...(c.settings && Object.keys(c.settings).length ? { settings: c.settings } : {}),
        ...(c.status ? { status: c.status } : {}),
        ...(typeof c.costUsd === 'number' ? { costUsd: c.costUsd } : {}),
        ...(c.results?.length ? { creationIds: c.results.map((r) => r.creationId) } : {}),
        ...(c.queueIds?.length ? { queueIds: c.queueIds } : {}),
        ...(c.failure ? { failure: c.failure } : {}),
        ...(c.searchQuery ? { searchQuery: c.searchQuery } : {}),
      },
    } : {}),
    ...(m.system ? { system: m.system } : {}),
    ...(m.blocked ? { blocked: m.blocked } : {}),
  };
}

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
        chatId: z.string().regex(/^[0-9a-f]{32}$/i).describe('The chat (from list_chats).'),
        before: z.number().int().min(0).optional().describe('The page of messages just older than this index (nextBefore of the previous page).'),
        from: z.number().int().min(0).optional().describe('The page of messages from this index on (reading forward). Not with "before".'),
        limit: z.number().int().min(1).max(100).optional().describe('Messages per page (default 20).'),
        maxChars: z.number().int().min(0).max(20000).optional().describe('Cut each text at this many characters (default 1000; 0 = full; otherwise at least 100).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      if (args.before !== undefined && args.from !== undefined) throw new Error('Pass "before" or "from", not both.');
      const maxChars = args.maxChars ?? 1000;
      const t = await ctx.client.chats.get(args.chatId, {
        ...(args.before !== undefined ? { before: args.before } : {}),
        ...(args.from !== undefined ? { from: args.from } : {}),
        limit: args.limit ?? 20,
        maxChars: maxChars > 0 && maxChars < 100 ? 100 : maxChars,
        signal: extra.signal,
      });
      const c = t.chat;
      const msgs = t.messages.map(messageRow);
      const span = t.messages.length ? ` (index ${t.messages[0]!.index}–${t.messages[t.messages.length - 1]!.index})` : '';
      const more = !t.hasMore ? '' : t.nextBefore !== null ? ` Older messages: pass before=${t.nextBefore}.` : t.nextFrom !== null ? ` Newer messages: pass from=${t.nextFrom}.` : '';
      return ok(
        `Chat "${c.title}" (${c.mode}${c.nsfw ? ', NSFW' : ''}${c.trashed ? ', in the trash' : ''}${c.busy ? ', TIXI is replying' : ''}) — ` +
        `${msgs.length} of ${c.messageCount} message(s)${span}.${more}`,
        {
          chat: {
            chatId: c.chatId,
            title: c.title,
            ...(c.summary ? { summary: c.summary } : {}),
            mode: c.mode,
            favorite: c.favorite,
            nsfw: c.nsfw,
            chatFolderId: c.chatFolderId,
            messageCount: c.messageCount,
            trashed: c.trashed,
            busy: c.busy,
            references: (c.references ?? []).map((r) => ({
              index: r.index, creationId: r.creationId, kind: r.kind, role: r.role,
              ...(r.description ? { description: r.description } : {}),
              ...(r.missing ? { missing: true } : {}),
            })),
            draft: c.draft,
          },
          messages: msgs,
          hasMore: t.hasMore,
          nextBefore: t.nextBefore,
          nextFrom: t.nextFrom,
        },
      );
    }),
  );
};
