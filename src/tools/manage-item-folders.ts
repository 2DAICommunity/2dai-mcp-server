import { z } from 'zod';
import type {
  ChatFolder, ChatFolderDeleteResult, ItemFolderPatch, ItemFoldersNamespace, WorkflowFolder, WorkflowFolderDeleteResult,
} from '2dai-cloud-sdk';
import type { RequestContext } from '../context.js';
import type { RegisterTool } from './types.js';
import { handler, ok } from '../result.js';
import { compact, FOLDER_COLORS } from './args.js';

const KINDS = ['chats', 'studio'] as const;
const ACTIONS = ['list', 'create', 'update', 'reorder', 'delete'] as const;
const ITEMS = ['keep', 'trash'] as const;

type AnyFolder = ChatFolder | WorkflowFolder;
type Kind = {
  ns: ItemFoldersNamespace<AnyFolder, ChatFolderDeleteResult | WorkflowFolderDeleteResult>;
  idKey: 'chatFolderId' | 'workflowFolderId';
  idsKey: 'chatFolderIds' | 'workflowFolderIds';
  label: string;
};

/** What differs between the two kinds: the SDK namespace, the id fields and the wording. */
function kindOf(kind: typeof KINDS[number], rc: RequestContext): Kind {
  return kind === 'chats'
    ? { ns: rc.client.chats.folders, idKey: 'chatFolderId', idsKey: 'chatFolderIds', label: 'chat folder' }
    : { ns: rc.client.studio.folders, idKey: 'workflowFolderId', idsKey: 'workflowFolderIds', label: 'Studio folder' };
}

/** The folder's id, whichever kind it is. */
const folderId = (f: object, idKey: Kind['idKey']): unknown => (f as Record<string, unknown>)[idKey];

export const registerManageItemFolders: RegisterTool = (server, ctx) => {
  server.registerTool(
    'manage_item_folders',
    {
      title: 'Chat folders and Studio folders: list, create, rename, reorder, delete',
      description:
        'The folders that organise TIXI chats (kind "chats", ids chatFolderId) or Studio workflows (kind "studio", ids ' +
        'workflowFolderId) — not the Cloud collections of list_folders. "list" needs the kind\'s scope ("chats" or ' +
        '"studio") with "read"; every other action needs it with "manage". "create" takes a title (40 characters max) ' +
        'and an optional color. "update" renames, recolours or moves one folder (sortIndex). "reorder" puts the listed ' +
        'folders first, in that order. "delete" removes the folder: its items go back to « no folder » (items "keep", ' +
        'the default) or to their trash, restorable (items "trash": a workflow\'s run stops and its task pauses). To ' +
        'file one item, use manage_chat / manage_workflow "move".',
      inputSchema: {
        kind: z.enum(KINDS).describe('"chats" = TIXI chat folders, "studio" = Studio workflow folders.'),
        action: z.enum(ACTIONS).describe('What to do.'),
        chatFolderId: z.string().optional().describe('kind "chats", update / delete — the folder.'),
        workflowFolderId: z.string().optional().describe('kind "studio", update / delete — the folder.'),
        title: z.string().min(1).max(40).optional().describe('create (required) / update — the folder title.'),
        color: z.enum(FOLDER_COLORS).optional().describe('create / update — the folder colour (default: the next one in turn).'),
        sortIndex: z.number().int().min(0).max(100000).optional().describe('update — the position in the manual order.'),
        chatFolderIds: z.array(z.string()).max(100).optional().describe('kind "chats", reorder — the folders to put first, in order.'),
        workflowFolderIds: z.array(z.string()).max(100).optional().describe('kind "studio", reorder — the folders to put first, in order.'),
        items: z.enum(ITEMS).optional().describe('delete — "keep" (default): items go back to no folder; "trash": items go to their trash first.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      const chats = args.kind === 'chats';
      const { ns, idKey, idsKey, label } = kindOf(args.kind, rc);
      const wrongKey = chats ? args.workflowFolderId !== undefined || args.workflowFolderIds !== undefined
        : args.chatFolderId !== undefined || args.chatFolderIds !== undefined;
      if (wrongKey) throw new Error(`kind "${args.kind}" uses ${idKey} / ${idsKey}.`);
      const id = chats ? args.chatFolderId : args.workflowFolderId;
      const row = (f: AnyFolder) => ({ [idKey]: folderId(f, idKey), title: f.title, color: f.color, sortIndex: f.sortIndex });

      switch (args.action) {
        case 'list': {
          const { folders, max } = await ns.list(rc.signal);
          return ok(`${folders.length} ${label}(s) (max ${max}), in the manual order.`, { folders: folders.map(row), max });
        }
        case 'create': {
          if (!args.title?.trim()) throw new Error('create needs a "title".');
          const f = await ns.create(compact({ title: args.title, color: args.color }), rc.signal);
          return ok(`${label[0]!.toUpperCase()}${label.slice(1)} created. ${idKey} ${folderId(f, idKey)}.`, row(f));
        }
        case 'reorder': {
          const ids = chats ? args.chatFolderIds : args.workflowFolderIds;
          if (!ids?.length) throw new Error(`reorder needs ${idsKey}.`);
          return ok('Folders reordered.', { folders: (await ns.reorder(ids, rc.signal)).map(row) });
        }
      }
      if (!id) throw new Error(`${args.action} needs "${idKey}" (action "list").`);
      if (args.action === 'update') {
        const patch: ItemFolderPatch = compact({ title: args.title, color: args.color, sortIndex: args.sortIndex });
        if (!Object.keys(patch).length) throw new Error('update needs title, color and/or sortIndex.');
        return ok('Folder updated.', row(await ns.update(id, patch, rc.signal)));
      }
      const res = await ns.delete(id, { ...compact({ items: args.items }), signal: rc.signal });
      const trashedIds = 'trashedChatIds' in res ? res.trashedChatIds : res.trashedWorkflowIds;
      return ok(
        `Folder deleted. ${res.cleared} item(s) left it${res.trashed ? `, ${res.trashed} sent to the trash (restorable)` : ' (back to no folder)'}` +
        `${res.skipped ? `, ${res.skipped} skipped (TIXI was replying; back to no folder)` : ''}.`,
        { [idKey]: folderId(res, idKey), deleted: true, cleared: res.cleared, trashed: res.trashed, skipped: res.skipped, ...(trashedIds?.length ? { trashedIds } : {}) },
      );
    }, (args) => ({ action: args.action })),
  );
};
