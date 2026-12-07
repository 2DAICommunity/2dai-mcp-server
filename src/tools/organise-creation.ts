import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { handler, ok } from '../result.js';

const ACTIONS = ['move', 'trash', 'restore', 'delete', 'like', 'unlike', 'batch-trash', 'batch-restore'] as const;

export const registerOrganiseCreation: RegisterTool = (server, ctx) => {
  server.registerTool(
    'organise_creation',
    {
      title: 'Organise creations: move, like, trash or restore (all reversible), delete (permanent)',
      description:
        'Organise creations on the cloud drive (needs the "manage" scope). Every action is reversible ' +
        'except "delete". "trash" deletes nothing: like the Trash of a desktop, it moves the creation to ' +
        'the drive\'s trash, where "restore" brings it back (until the trash retention empties it). ' +
        '"batch-trash"/"batch-restore" do the same for up to 100 ids in one call. "move" needs a folderId ' +
        '(or "root" to ungroup). "like"/"unlike" SET the like state — idempotent, a repeat is harmless, ' +
        'and any public creation can be liked too. "delete" is the ONLY permanent action: it erases a ' +
        'creation that is already in trash, stored media included, one creation per call by design — ' +
        'use it only when the user explicitly asked for permanent removal.',
      inputSchema: {
        action: z.enum(ACTIONS).describe('What to do. Reversible: move, like, unlike, trash, restore, batch-trash, batch-restore. Permanent: delete only.'),
        creationId: z.string().length(32).optional().describe('The creation to act on (every action except batch-*).'),
        folderId: z.string().optional().describe('move only — target folder id, or "root" to detach.'),
        ids: z.array(z.string().length(32)).min(1).max(100).optional()
          .describe('batch-trash / batch-restore only — up to 100 creation ids.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      const creations = rc.client.creations;
      if (args.action === 'batch-trash' || args.action === 'batch-restore') {
        if (!args.ids?.length) throw new Error(`${args.action} needs "ids" (1-100 creation ids).`);
        const trash = args.action === 'batch-trash';
        const res = await creations.batch(trash ? 'trash' : 'untrash', args.ids, rc.signal);
        const skipped = res.skipped ? ` (${res.skipped} skipped — already in the requested state or not eligible)` : '';
        return ok(
          trash
            ? `Sent ${res.processed} of ${res.requested} to trash${skipped}. Reversible with batch-restore.`
            : `Restored ${res.processed} of ${res.requested} from trash${skipped}.`,
          res,
        );
      }

      const id = args.creationId;
      if (!id) throw new Error(`${args.action} needs a "creationId".`);
      switch (args.action) {
        case 'like':
        case 'unlike': {
          const res = await creations.like(id, args.action === 'like', rc.signal);
          const state = res.liked ? 'Liked' : 'Unliked';
          return ok(
            res.changed
              ? `${state} — ${res.likeCount} like(s) now.`
              : (res.liked ? 'Already liked — nothing changed.' : 'Was not liked — nothing changed.'),
            res,
          );
        }
        case 'move': {
          if (!args.folderId) throw new Error('move needs a "folderId" ("root" detaches to the drive root).');
          const res = await creations.move(id, args.folderId, rc.signal);
          return ok(args.folderId === 'root' ? 'Moved to the drive root.' : `Moved to folder ${args.folderId}.`, res);
        }
        case 'trash':
          return ok('Sent to trash (reversible with action "restore").', await creations.trash(id, rc.signal));
        case 'restore':
          return ok('Restored from trash.', await creations.restore(id, rc.signal));
        case 'delete':
          return ok('Permanently deleted, including the stored media.', await creations.delete(id, rc.signal));
      }
    }, (args) => ({ action: args.action })),
  );
};
