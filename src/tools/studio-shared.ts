import { z } from 'zod';
import type {
  Chat,
  StudioInputBox,
  StudioInputs,
  StudioRun,
  StudioRunSummary,
  StudioTask,
  StudioTaskTrigger,
  StudioWorkflow,
} from '2dai-cloud-sdk';
import type { RequestContext } from '../context.js';

/** Hex ids of the platform (chat, workflow, run, task, folders). */
export const ID32 = /^[0-9a-f]{32}$/i;

export const FOLDER_COLORS = ['violet', 'indigo', 'blue', 'sky', 'teal', 'green', 'amber', 'orange', 'pink', 'red'] as const;

/** Run / quote / task inputs as a flat list of strings: no union in the schema, and the server's setting types decide
 *  the JSON type (`coerceInputs`). */
export const inputsSchema = z.array(z.object({
  boxId: z.string().min(1).max(24).describe('An input box of the workflow (get_workflow → inputs[].boxId).'),
  key: z.string().min(1).max(64).describe('The setting key in that box (inputs[].settings[].key).'),
  value: z.string().max(20000).describe('The value, as text: numbers as digits, booleans as "true"/"false", a randomSource as its JSON object.'),
})).max(50);

export type InputArg = { boxId: string; key: string; value: string };

/** Turns the flat list into `{ [boxId]: { [key]: value } }`, typed by the workflow's own settings. An unknown box or key
 *  stays a string: the server refuses it with INVALID_INPUTS, uncharged. */
export function coerceInputs(list: InputArg[], boxes: StudioInputBox[]): StudioInputs {
  const out: StudioInputs = {};
  for (const { boxId, key, value } of list) {
    const setting = boxes.find((b) => b.boxId === boxId)?.settings.find((s) => s.key === key);
    let v: unknown = value;
    if (setting) {
      if (setting.type === 'number' || setting.type === 'seconds') {
        const n = Number(value.trim());
        if (value.trim() !== '' && Number.isFinite(n)) v = n;
      } else if (setting.type === 'boolean') {
        const t = value.trim().toLowerCase();
        if (['true', '1', 'yes', 'on'].includes(t)) v = true;
        else if (['false', '0', 'no', 'off'].includes(t)) v = false;
      } else if (setting.type === 'randomSource') {
        try { v = JSON.parse(value); } catch { /* the server explains the bad value */ }
      } else if (setting.type === 'choice') {
        // A choice keeps the option's own type (durations are numbers).
        const option = setting.options?.find((o) => String(o.value) === value.trim());
        if (option) v = option.value;
      }
    }
    (out[boxId] ??= {})[key] = v;
  }
  return out;
}

/** Reads the workflow's input boxes once, then types the list. */
export async function inputsFor(ctx: RequestContext, workflowId: string, list: InputArg[] | undefined): Promise<StudioInputs | undefined> {
  if (!list?.length) return undefined;
  const detail = await ctx.client.studio.workflows.get(workflowId, ctx.signal);
  return coerceInputs(list, detail.inputs ?? []);
}

/** `"none"` (or empty) = no folder. */
export function folderArg(v: string | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  const t = v.trim();
  return t === '' || t.toLowerCase() === 'none' ? null : t;
}

export function chatRow(c: Chat): Record<string, unknown> {
  return {
    chatId: c.chatId,
    title: c.title,
    ...(c.summary ? { summary: c.summary.length > 240 ? `${c.summary.slice(0, 239)}…` : c.summary } : {}),
    mode: c.mode,
    ...(c.favorite ? { favorite: true } : {}),
    ...(c.nsfw ? { nsfw: true } : {}),
    chatFolderId: c.chatFolderId,
    messageCount: c.messageCount,
    lastMessageAt: c.lastMessageAt,
    ...(c.trashed ? { trashed: true, trashedAt: c.trashedAt } : {}),
    ...(c.busy ? { busy: true } : {}),
    ...(c.generating ? { generating: c.generating } : {}),
  };
}

export function workflowRow(w: StudioWorkflow): Record<string, unknown> {
  return {
    workflowId: w.workflowId,
    title: w.title,
    ...(w.favorite ? { favorite: true } : {}),
    ...(w.locked ? { locked: true } : {}),
    workflowFolderId: w.workflowFolderId,
    boxes: w.nodeCount,
    editedAt: w.editedAt,
    lastRunAt: w.lastRunAt,
    lastRunStatus: w.lastRunStatus,
    ...(w.live ? { live: true } : {}),
    ...(w.trashed ? { trashed: true, trashedAt: w.trashedAt } : {}),
    task: w.task ? { taskId: w.task.taskId, enabled: w.task.enabled, nextRunAt: w.task.nextRunAt, pausedReason: w.task.pausedReason } : null,
  };
}

export function runRow(r: StudioRunSummary): Record<string, unknown> {
  return {
    runId: r.runId,
    workflowId: r.workflowId,
    workflowTitle: r.workflowTitle,
    status: r.status,
    active: r.active,
    steps: `${r.done}/${r.total}`,
    netCostUsd: r.netCostUsd,
    startedBy: r.startedBy,
    ...(r.apiKeyLabel ? { apiKeyLabel: r.apiKeyLabel } : {}),
    createdAt: r.createdAt,
    endedAt: r.endedAt,
    ...(r.resumable ? { resumable: true } : {}),
    ...(r.waitingForSlot ? { waitingForSlot: r.waitingForSlot } : {}),
    ...(r.error ? { error: r.error } : {}),
    ...(r.stoppedBy ? { stoppedBy: r.stoppedBy } : {}),
  };
}

/** One run: the row, each step in one line of data, and every creation it made (for get_creation / download_creation). */
export function runDetail(r: StudioRun): Record<string, unknown> {
  return {
    ...runRow(r),
    costEstimateUsd: r.costEstimateUsd,
    steps: (r.steps ?? []).map((s) => ({
      boxId: s.boxId,
      title: s.boxIndex ? `${s.title} #${s.boxIndex}` : s.title,
      status: s.status,
      ...(s.costUsd !== null ? { costUsd: s.costUsd } : {}),
      ...(s.refunded ? { refunded: true } : {}),
      ...(s.reused ? { reused: true } : {}),
      ...(s.creationIds?.length ? { creationIds: s.creationIds } : {}),
      ...(s.text ? { text: s.text, ...(s.textTruncated ? { textTruncated: true } : {}) } : {}),
      ...(s.error ? { error: s.error } : {}),
      ...(s.note ? { note: s.note } : {}),
    })),
    outputs: r.outputs ?? [],
    viewUrl: r.viewUrl,
  };
}

/** Why an ended run stopped early, when a money or key guard stopped it (the run or one of its steps carries the code). */
export function stopNote(r: StudioRun): string {
  const codes = new Set([r.error?.code, ...(r.steps ?? []).map((s) => s.error?.code)].filter((c): c is string => !!c));
  if (codes.has('COST_ABOVE_MAX')) {
    return ' Stopped by maxCostUsd (COST_ABOVE_MAX): the next paid step would have gone above the limit, so nothing more was ' +
      'charged. Resume (run_workflow resumeRunId) with a maxCostUsd that covers the remaining steps (it counts from the resume) only if the user agrees.';
  }
  if (codes.has('KEY_SPEND_LIMIT_REACHED')) {
    return ' Stopped: this API key reached its spend cap (KEY_SPEND_LIMIT_REACHED). Raise the cap in Dashboard → Integrations → ' +
      'API keys, then resume.';
  }
  if (codes.has('KEY_REVOKED')) return ' Stopped: the API key that ran it was revoked (KEY_REVOKED).';
  return '';
}

export function triggerText(t: StudioTaskTrigger): string {
  if (t.kind === 'interval') return t.everyMinutes % 60 === 0 ? `every ${t.everyMinutes / 60} h` : `every ${t.everyMinutes} min`;
  if (t.kind === 'daily') return `every day at ${t.time} (${t.timeZone})`;
  return `on each new file in collection ${t.folderId}`;
}

export function taskRow(t: StudioTask): Record<string, unknown> {
  return {
    taskId: t.taskId,
    workflowId: t.workflowId,
    workflowTitle: t.workflowTitle,
    title: t.title,
    enabled: t.enabled,
    trigger: t.trigger,
    when: triggerText(t.trigger),
    ...(t.inputBoxId ? { inputBoxId: t.inputBoxId } : {}),
    ...(t.inputs ? { inputs: t.inputs } : {}),
    dailySpendCapUsd: t.dailySpendCapUsd,
    spentTodayUsd: t.spentTodayUsd,
    nextRunAt: t.nextRunAt,
    ...(t.workflowTrashed ? { workflowTrashed: true } : {}),
    ...(t.waitingOnRunId ? { waitingOnRunId: t.waitingOnRunId } : {}),
    ...(t.pausedReason ? { pausedReason: t.pausedReason, pausedCode: t.pausedCode, pausedMessage: t.pausedMessage } : {}),
    ...(t.lastSkip ? { lastSkip: t.lastSkip } : {}),
    ...(t.lastRun ? { lastRun: t.lastRun } : {}),
  };
}

/** One sentence for a task's state, for the summaries. */
export function taskSentence(t: StudioTask): string {
  const state = !t.enabled ? 'off'
    : t.pausedReason ? `paused (${t.pausedReason}${t.pausedMessage ? `: ${t.pausedMessage}` : ''})`
    : t.nextRunAt ? `on, next run ${t.nextRunAt}` : 'on';
  const skip = t.lastSkip?.reason === 'account' ? ' It skips its slots until the account accepts the current Terms of Use on 2dai.io.' : '';
  return `Task "${t.title}" (${triggerText(t.trigger)}, daily cap $${t.dailySpendCapUsd}) is ${state}.${skip}`;
}
