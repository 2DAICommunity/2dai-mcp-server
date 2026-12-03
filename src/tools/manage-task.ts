import { z } from 'zod';
import type { StudioTaskPatch, StudioTaskTrigger } from '2dai-cloud-sdk';
import type { RegisterTool } from './types.js';
import type { RequestContext } from '../context.js';
import { guard, ok } from '../result.js';
import { ID32, folderArg, inputsFor, inputsSchema, taskRow, taskSentence } from './studio-shared.js';

const ACTIONS = ['create', 'update', 'turn-on', 'turn-off', 'delete'] as const;
const TRIGGERS = ['interval', 'daily', 'folder-new-file'] as const;

type TriggerArgs = { triggerKind?: typeof TRIGGERS[number]; everyMinutes?: number; time?: string; timeZone?: string; folderId?: string };

function triggerOf(a: TriggerArgs): StudioTaskTrigger | undefined {
  if (!a.triggerKind) return undefined;
  if (a.triggerKind === 'interval') {
    if (a.everyMinutes === undefined) throw new Error('An "interval" trigger needs everyMinutes (a multiple of 10).');
    return { kind: 'interval', everyMinutes: a.everyMinutes };
  }
  if (a.triggerKind === 'daily') {
    if (!a.time || !a.timeZone) throw new Error('A "daily" trigger needs time ("HH:MM") and timeZone (an IANA zone, e.g. "Europe/Paris").');
    return { kind: 'daily', time: a.time, timeZone: a.timeZone };
  }
  if (!a.folderId) throw new Error('A "folder-new-file" trigger needs folderId (the Cloud collection to watch) and inputBoxId (the image / video input box).');
  return { kind: 'folder-new-file', folderId: a.folderId };
}

export const registerManageTask: RegisterTool = (server, ctx) => {
  server.registerTool(
    'manage_task',
    {
      title: 'Create, change, turn on / off or delete a Studio task (a task spends credit)',
      description:
        'Manage the task of a Studio workflow (one task per workflow): it runs the saved workflow on a schedule ' +
        '("interval" every N minutes, "daily" at a time) or on each new file in a Cloud collection ' +
        '("folder-new-file" + inputBoxId), in the account\'s name, bounded by its own daily cap — never by this ' +
        'key\'s cap. Needs the "studio" scope: "create", "turn-on" and changes to the trigger, inputs, input box or ' +
        'daily cap need "generate" (they lead to spending); "turn-off", a rename (update with title only) and "delete" ' +
        'need "manage". "create" turns the task ON by default (enabled: false to create it off) — say so to the user. ' +
        'inputs use the boxIds and keys of get_workflow (they also need "studio" with "read"); clearInputs drops them. The workflow itself is never edited: ' +
        'a FOLDER_GONE refusal is fixed by the user in the Studio editor. While the account\'s Terms of Use are behind, ' +
        'a task skips its slots (lastSkip reason "account").',
      inputSchema: {
        action: z.enum(ACTIONS).describe('What to do.'),
        taskId: z.string().regex(ID32).optional().describe('The task (from list_tasks or get_workflow) — every action except create.'),
        workflowId: z.string().regex(ID32).optional().describe('create only — the workflow the task runs.'),
        title: z.string().min(1).max(80).optional().describe('create / update — the task name (default from the trigger).'),
        triggerKind: z.enum(TRIGGERS).optional().describe('create (required) / update — the trigger.'),
        everyMinutes: z.number().int().min(10).max(10080).optional().describe('interval — every N minutes, a multiple of 10 (list_tasks → limits).'),
        time: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('daily — the time, "HH:MM".'),
        timeZone: z.string().min(1).max(64).optional().describe('daily — an IANA time zone, e.g. "Europe/Paris".'),
        folderId: z.string().optional().describe('folder-new-file — the Cloud collection to watch (list_folders).'),
        inputBoxId: z.string().max(24).optional().describe('folder-new-file — the image / video input box the new file goes into; "none" clears it (update).'),
        inputs: inputsSchema.optional().describe('Values for input boxes used by every run of the task: [{ boxId, key, value }].'),
        clearInputs: z.boolean().optional().describe('update only — drop the task\'s inputs.'),
        dailySpendCapUsd: z.number().min(0).max(1000).optional().describe('The most the task may spend per day, in USD (list_tasks → limits).'),
        enabled: z.boolean().optional().describe('create only — false to create the task off (default on).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      const rctx: RequestContext = { ...ctx, signal: extra.signal };
      const tasks = ctx.client.studio.tasks;
      const trigger = triggerOf(args);

      if (args.action === 'create') {
        if (!args.workflowId) throw new Error('create needs "workflowId".');
        if (!trigger) throw new Error('create needs "triggerKind" (interval, daily or folder-new-file) and its fields.');
        const inputBoxId = folderArg(args.inputBoxId);
        const inputs = await inputsFor(rctx, args.workflowId, args.inputs);
        const t = await tasks.create({
          workflowId: args.workflowId,
          trigger,
          ...(args.title ? { title: args.title } : {}),
          ...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
          ...(inputBoxId ? { inputBoxId } : {}),
          ...(inputs ? { inputs } : {}),
          ...(args.dailySpendCapUsd !== undefined ? { dailySpendCapUsd: args.dailySpendCapUsd } : {}),
        }, extra.signal);
        return ok(`Task created. ${taskSentence(t)} taskId ${t.taskId}.`, taskRow(t));
      }

      if (!args.taskId) throw new Error(`${args.action} needs "taskId" (list_tasks).`);
      if (args.action === 'delete') {
        const res = await tasks.delete(args.taskId, extra.signal);
        return ok('Task deleted; the workflow stays.', res as unknown as Record<string, unknown>);
      }
      if (args.action === 'turn-on' || args.action === 'turn-off') {
        const t = await tasks.update(args.taskId, { enabled: args.action === 'turn-on' }, extra.signal);
        return ok(taskSentence(t), taskRow(t));
      }

      if (args.enabled !== undefined) throw new Error('Use action "turn-on" or "turn-off" to switch a task.');
      if (args.clearInputs && args.inputs?.length) throw new Error('Pass inputs or clearInputs, not both.');
      const patch: StudioTaskPatch = {};
      if (args.title) patch.title = args.title;
      if (trigger) patch.trigger = trigger;
      const inputBoxId = folderArg(args.inputBoxId);
      if (inputBoxId !== undefined) patch.inputBoxId = inputBoxId;
      if (args.dailySpendCapUsd !== undefined) patch.dailySpendCapUsd = args.dailySpendCapUsd;
      if (args.clearInputs) patch.inputs = null;
      if (args.inputs?.length) {
        const current = await tasks.get(args.taskId, extra.signal);
        patch.inputs = (await inputsFor(rctx, current.workflowId, args.inputs)) ?? null;
      }
      if (!Object.keys(patch).length) throw new Error('update needs at least one of title, triggerKind (and its fields), inputBoxId, inputs, clearInputs, dailySpendCapUsd.');
      const t = await tasks.update(args.taskId, patch, extra.signal);
      return ok(`Task updated. ${taskSentence(t)}`, taskRow(t));
    }),
  );
};
