import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { handler, ok } from '../result.js';
import type { FolderGroup } from '2dai-cloud-sdk';
import { compact, FOLDER_COLORS, FOLDER_SORTS, ID32 } from './args.js';

const ACTIONS = [
  'create', 'rename', 'delete',
  'set-favorite', 'set-poster', 'move-to-group',
  'create-group', 'rename-group', 'delete-group', 'list-groups',
] as const;

/** `"none"` clears a poster or a group: plain strings only in the schema (no nullable). */
const noneToNull = (v: string): string | null => (v === 'none' ? null : v);

/** A sidebar group as the replies show it; the colour only when it has one (servers 2.15.7+). */
const groupRow = (g: FolderGroup): Record<string, unknown> => ({ groupId: g.groupId, title: g.title, ...(g.color ? { color: g.color } : {}) });

export const registerManageFolder: RegisterTool = (server, ctx) => {
  server.registerTool(
    'manage_folder',
    {
      title: 'Manage folders and sidebar groups',
      description:
        'Folder CRUD plus sidebar organisation on the account\'s cloud drive (needs the "manage" ' +
        'scope; "list-groups" only needs "read"). "create" needs a title (40 characters max; optionally a groupId to ' +
        'create it inside a group). "rename" updates title and/or description. "delete" removes the ' +
        'folder — its creations detach to the drive root by default, or go to trash with ' +
        'trashContents=true; never a permanent delete. "set-favorite" stars/unstars a folder ' +
        '(starred folders feed the "favorites" smart collection). "set-poster" pins a creation as ' +
        'the folder cover ("none" clears it). "move-to-group" files the folder under a sidebar group ' +
        '("none" detaches). Groups are the collapsible sidebar sections: "create-group" / ' +
        '"rename-group" take a title (40 characters max) and an optional color (rename-group also recolours with a color ' +
        'alone), "delete-group" only detaches its folders, "list-groups" shows them all (sort: "index" = the sidebar ' +
        'order, the default).',
      inputSchema: {
        action: z.enum(ACTIONS).describe('What to do.'),
        folderId: z.string().optional().describe('The folder to act on (from list_folders). Not used by the *-group actions.'),
        title: z.string().min(1).max(40).optional().describe('Title, 40 characters at most — required for create / create-group, optional for rename and rename-group.'),
        description: z.string().max(300).optional().describe('Folder description (create/rename).'),
        trashContents: z.boolean().optional().describe('delete only — send the folder\'s creations to trash instead of detaching them.'),
        favorite: z.boolean().optional().describe('set-favorite only — true to star the folder, false to unstar.'),
        posterCreationId: z.string().optional()
          .describe('set-poster only — the creation to pin as the folder cover, or "none" to clear it.'),
        groupId: z.string().optional()
          .describe('The sidebar group: target for move-to-group ("none" detaches), the group to rename/delete, or where "create" files the new folder.'),
        color: z.enum(FOLDER_COLORS).optional()
          .describe('create-group / rename-group — the group colour (create-group default: the next one in turn).'),
        sort: z.enum(FOLDER_SORTS).optional()
          .describe('list-groups — the order: "index" (default, the sidebar order), "date-desc", "date-asc", "name-asc", "name-desc" or "update-desc".'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      const folders = rc.client.folders;
      switch (args.action) {
        case 'list-groups': {
          const groups = await folders.groups.list(args.sort ? { sort: args.sort, signal: rc.signal } : rc.signal);
          return ok(`${groups.length} sidebar group(s).`, {
            groups: groups.map((g) => ({
              groupId: g.groupId, title: g.title, ...(g.color ? { color: g.color } : {}), sortIndex: g.sortIndex, collapsed: g.collapsed || undefined,
            })),
          });
        }
        case 'create-group': {
          if (!args.title) throw new Error('create-group needs a "title".');
          const group = await folders.groups.create(args.color ? { title: args.title, color: args.color } : args.title, rc.signal);
          return ok(`Group created. groupId ${group.groupId}.`, groupRow(group));
        }
        case 'rename-group': {
          if (args.groupId === undefined) throw new Error('rename-group needs a "groupId" (from list-groups).');
          if (!args.title && !args.color) throw new Error('rename-group needs a "title" and/or a "color".');
          const group = args.color
            ? await folders.groups.update(args.groupId, compact({ title: args.title, color: args.color }), rc.signal)
            : await folders.groups.rename(args.groupId, args.title!, rc.signal);
          return ok(args.title ? 'Group renamed.' : 'Group recoloured.', groupRow(group));
        }
        case 'delete-group': {
          if (args.groupId === undefined) throw new Error('delete-group needs a "groupId" (from list-groups).');
          const res = await folders.groups.remove(args.groupId, rc.signal);
          return ok('Group deleted — its folders detached to the sidebar root; no folder or creation was deleted.', res);
        }
        case 'create': {
          if (!args.title) throw new Error('create needs a "title".');
          const folder = await folders.create(
            { title: args.title, ...compact({ description: args.description }), ...(args.groupId !== undefined ? { groupId: args.groupId } : {}) },
            rc.signal,
          );
          return ok(`Folder created. folderId ${folder.folderId}.`, { folderId: folder.folderId, title: folder.title });
        }
      }

      const folderId = args.folderId;
      if (!folderId) throw new Error(`${args.action} needs a "folderId" (from list_folders).`);
      switch (args.action) {
        case 'rename': {
          if (!args.title && args.description === undefined) throw new Error('rename needs "title" and/or "description".');
          const folder = await folders.update(folderId, {
            ...compact({ title: args.title }),
            ...(args.description !== undefined ? { description: args.description } : {}),
          }, rc.signal);
          return ok('Folder updated.', { folderId, title: folder.title, description: folder.description });
        }
        case 'set-favorite': {
          if (args.favorite === undefined) throw new Error('set-favorite needs "favorite": true to star, false to unstar.');
          const folder = await folders.update(folderId, { isFavorite: args.favorite }, rc.signal);
          return ok(
            args.favorite ? 'Folder starred — its creations now show in the "favorites" smart collection.' : 'Folder unstarred.',
            { folderId, isFavorite: folder.isFavorite === true },
          );
        }
        case 'set-poster': {
          if (args.posterCreationId === undefined) {
            throw new Error('set-poster needs "posterCreationId" — a creation id to pin, or "none" to clear the cover.');
          }
          const poster = noneToNull(args.posterCreationId);
          if (poster !== null && !ID32.test(poster)) {
            throw new Error('posterCreationId must be a 32-char creation id (from list_creations), or "none".');
          }
          const folder = await folders.update(folderId, { posterCreationId: poster }, rc.signal);
          return ok(poster === null ? 'Folder cover cleared.' : 'Folder cover pinned.', { folderId, posterCreationId: folder.posterCreationId ?? null });
        }
        case 'move-to-group': {
          if (args.groupId === undefined) {
            throw new Error('move-to-group needs "groupId" — a group id from list-groups, or "none" to detach.');
          }
          const target = noneToNull(args.groupId);
          const folder = await folders.update(folderId, { groupId: target }, rc.signal);
          return ok(
            target === null ? 'Folder detached from its group.' : `Folder moved into group ${target}.`,
            { folderId, groupId: folder.groupId ?? null },
          );
        }
        case 'delete': {
          const res = await folders.delete(folderId, { ...(args.trashContents ? { trashContents: true } : {}), signal: rc.signal });
          return ok(
            args.trashContents ? 'Folder deleted; its creations went to trash (restorable).' : 'Folder deleted; its creations moved to the drive root.',
            res,
          );
        }
      }
    }),
  );
};
