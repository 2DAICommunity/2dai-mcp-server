import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { guard, ok } from '../result.js';
import { chatRow, folderArg } from './studio-shared.js';

const ACTIONS = ['rename', 'favorite', 'unfavorite', 'move', 'trash', 'restore', 'delete'] as const;

export const registerManageChat: RegisterTool = (server, ctx) => {
  server.registerTool(
    'manage_chat',
    {
      title: 'Organise a TIXI chat: rename, favourite, file, trash or restore (reversible), delete (permanent)',
      description:
        'Organise one TIXI chat (needs the "chats" scope with "manage"). "rename" takes a title (80 characters max). ' +
        '"favorite" / "unfavorite" set the star. "move" files it in a chat folder (chatFolderId, or "none" to take it ' +
        'out; a trashed chat must be restored first). "trash" sends it to the conversations trash, where "restore" ' +
        'brings it back — refused while TIXI is writing a reply. "delete" is the ONLY permanent action: it erases a ' +
        'chat that is already in the trash, one chat per call — use it only when the user explicitly asked. This ' +
        'server never writes a message, creates a chat or changes its mode or NSFW setting.',
      inputSchema: {
        action: z.enum(ACTIONS).describe('What to do. Reversible: rename, favorite, unfavorite, move, trash, restore. Permanent: delete.'),
        chatId: z.string().regex(/^[0-9a-f]{32}$/i).describe('The chat (from list_chats).'),
        title: z.string().min(1).max(80).optional().describe('rename only — the new title.'),
        chatFolderId: z.string().optional().describe('move only — the chat folder (manage_item_folders kind "chats"), or "none" to take the chat out of its folder.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      const chats = ctx.client.chats;
      const id = args.chatId;
      if (args.action === 'rename') {
        if (!args.title?.trim()) throw new Error('rename needs a "title".');
        const chat = await chats.update(id, { title: args.title }, extra.signal);
        return ok(`Renamed to "${chat.title}".`, chatRow(chat));
      }
      if (args.action === 'favorite' || args.action === 'unfavorite') {
        const chat = await chats.update(id, { favorite: args.action === 'favorite' }, extra.signal);
        return ok(chat.favorite ? 'Starred.' : 'Unstarred.', chatRow(chat));
      }
      if (args.action === 'move') {
        const target = folderArg(args.chatFolderId);
        if (target === undefined) throw new Error('move needs "chatFolderId" (a chat folder id, or "none").');
        const res = await chats.move(id, target, extra.signal);
        return ok(target === null ? 'Taken out of its folder.' : `Filed in chat folder ${target}.`, {
          ...chatRow(res.chat), previousChatFolderId: res.previousChatFolderId,
        });
      }
      if (args.action === 'trash') {
        const chat = await chats.trash(id, extra.signal);
        return ok('Sent to the conversations trash (reversible with action "restore").', chatRow(chat));
      }
      if (args.action === 'restore') {
        const chat = await chats.restore(id, extra.signal);
        return ok(chat.trashed ? 'The chat is still in the trash.' : 'The chat is active (back from the trash if it was there; nothing changed otherwise).', chatRow(chat));
      }
      const res = await chats.delete(id, extra.signal);
      return ok('Permanently deleted.', res as unknown as Record<string, unknown>);
    }, { action: args.action }),
  );
};
