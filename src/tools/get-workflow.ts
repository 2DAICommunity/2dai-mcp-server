import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { guard, ok } from '../result.js';
import { runRow, taskRow, taskSentence, workflowRow } from './studio-shared.js';

export const registerGetWorkflow: RegisterTool = (server, ctx) => {
  server.registerTool(
    'get_workflow',
    {
      title: 'Read a Studio workflow',
      description:
        'One Studio workflow as a readable summary (never the raw graph): its boxes in order, the input boxes a run ' +
        'may change (inputs: boxId, settings with key, type, value, options), the issues that block a run (e.g. ' +
        'FOLDER_GONE: a Save box files into a deleted collection — fixed by the user in the Studio editor), its task, ' +
        'the live run and the 5 latest runs. Needs the "studio" scope with "read". Read it before run_workflow or ' +
        'manage_task to know the boxIds and keys. Costs nothing and changes nothing.',
      inputSchema: {
        workflowId: z.string().regex(/^[0-9a-f]{32}$/i).describe('The workflow (from list_workflows).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args, extra) => guard(async () => {
      const d = await ctx.client.studio.workflows.get(args.workflowId, extra.signal);
      const w = d.workflow;
      const inputs = (d.inputs ?? []).map((b) => ({
        boxId: b.boxId,
        title: b.boxIndex ? `${b.title} #${b.boxIndex}` : b.title,
        block: b.block,
        ...(b.linked ? {} : { linked: false }),
        settings: b.settings.map((s) => ({
          key: s.key,
          label: s.label,
          type: s.type,
          value: s.value,
          ...(s.required ? { required: true } : {}),
          ...(s.options?.length ? { options: s.options.map((o) => (o.locked ? { value: o.value, label: o.label, locked: true } : { value: o.value, label: o.label })) } : {}),
          ...(s.min !== null ? { min: s.min } : {}),
          ...(s.max !== null ? { max: s.max } : {}),
          ...(s.maxLength !== null ? { maxLength: s.maxLength } : {}),
        })),
      }));
      const boxes = (d.boxes ?? []).map((b) => ({
        boxId: b.boxId,
        title: b.boxIndex ? `${b.title} #${b.boxIndex}` : b.title,
        block: b.block,
        category: b.category,
        ...(b.from.length ? { from: b.from } : {}),
        ...(b.prompt ? { prompt: b.prompt } : {}),
        ...(b.folderId ? { folderId: b.folderId } : {}),
      }));
      const issues = d.issues ?? [];
      const live = d.activeRunId ? ` A run is live: ${d.activeRunId} (check_run).` : '';
      const problem = issues.length ? ` ${issues.length} issue(s) block a run: ${issues.map((i) => i.message).join(' ')} The user fixes them in the Studio editor (${w.viewUrl}).` : '';
      return ok(
        `Workflow "${w.title}"${w.locked ? ' (locked)' : ''}${w.trashed ? ' (in the trash)' : ''} — ${boxes.length} box(es), ` +
        `${inputs.length} input box(es) a run may change.${live}${problem} ${d.task ? taskSentence(d.task) : 'No task.'}`,
        {
          workflow: { ...workflowRow(w), revision: w.revision, viewUrl: w.viewUrl },
          boxes,
          inputs,
          issues,
          task: d.task ? taskRow(d.task) : null,
          activeRunId: d.activeRunId,
          recentRuns: (d.recentRuns ?? []).map(runRow),
        },
      );
    }),
  );
};
