import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { guard, ok } from '../result.js';
import { folderArg, workflowRow } from './studio-shared.js';

const ACTIONS = ['rename', 'favorite', 'unfavorite', 'lock', 'unlock', 'move', 'trash', 'restore', 'delete'] as const;

export const registerManageWorkflow: RegisterTool = (server, ctx) => {
  server.registerTool(
    'manage_workflow',
    {
      title: 'Organise a Studio workflow: rename, favourite, lock, file, trash or restore (reversible), delete (permanent)',
      description:
        'Organise one Studio workflow (needs the "studio" scope with "manage"). "rename" takes a title (80 ' +
        'characters max). "favorite" / "unfavorite" set the star. "lock" / "unlock" set the lock (a locked graph ' +
        'cannot be edited in the editor; runs and tasks still work). "move" files it in a Studio folder ' +
        '(workflowFolderId, or "none"). "trash" sends it to the Studio trash — its live run stops after the current ' +
        'step and its task pauses; "restore" brings it back (turn the task on again with manage_task). "delete" is ' +
        'the ONLY permanent action: it erases a workflow already in the trash, with its task, one per call — only ' +
        'when the user explicitly asked. This server never creates, duplicates or edits a workflow graph.',
      inputSchema: {
        action: z.enum(ACTIONS).describe('What to do. Reversible: rename, favorite, unfavorite, lock, unlock, move, trash, restore. Permanent: delete.'),
        workflowId: z.string().regex(/^[0-9a-f]{32}$/i).describe('The workflow (from list_workflows).'),
        title: z.string().min(1).max(80).optional().describe('rename only — the new title.'),
        workflowFolderId: z.string().optional().describe('move only — the Studio folder (manage_item_folders kind "studio"), or "none" to take it out of its folder.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      const wfs = ctx.client.studio.workflows;
      const id = args.workflowId;
      if (args.action === 'rename') {
        if (!args.title?.trim()) throw new Error('rename needs a "title".');
        const w = await wfs.update(id, { title: args.title }, extra.signal);
        return ok(`Renamed to "${w.title}".`, workflowRow(w));
      }
      if (args.action === 'favorite' || args.action === 'unfavorite') {
        const w = await wfs.update(id, { favorite: args.action === 'favorite' }, extra.signal);
        return ok(w.favorite ? 'Starred.' : 'Unstarred.', workflowRow(w));
      }
      if (args.action === 'lock' || args.action === 'unlock') {
        const w = await wfs.update(id, { locked: args.action === 'lock' }, extra.signal);
        return ok(w.locked ? 'Locked: the graph cannot be edited until unlocked; runs and tasks still work.' : 'Unlocked.', workflowRow(w));
      }
      if (args.action === 'move') {
        const target = folderArg(args.workflowFolderId);
        if (target === undefined) throw new Error('move needs "workflowFolderId" (a Studio folder id, or "none").');
        const w = await wfs.move(id, target, extra.signal);
        return ok(target === null ? 'Taken out of its folder.' : `Filed in Studio folder ${target}.`, workflowRow(w));
      }
      if (args.action === 'trash') {
        const w = await wfs.trash(id, extra.signal);
        return ok('Sent to the Studio trash (reversible with action "restore"). A live run stops after its current step; the task is paused.', workflowRow(w));
      }
      if (args.action === 'restore') {
        const w = await wfs.restore(id, extra.signal);
        return ok(`Restored from the trash.${w.task ? ' Its task stays paused: turn it on with manage_task "turn-on".' : ''}`, workflowRow(w));
      }
      const res = await wfs.delete(id, extra.signal);
      return ok('Permanently deleted, with its task.', res as unknown as Record<string, unknown>);
    }, { action: args.action }),
  );
};
