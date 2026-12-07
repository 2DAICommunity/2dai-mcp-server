import { z } from 'zod';
import type { RegisterTool } from './types.js';
import type { RequestContext } from '../context.js';
import { runGeneration, WAIT_HINT } from './generation.js';
import { acceptedDuration, handler, lengthNote, readCreation } from '../result.js';

/** The source's own length, to say when the server stepped a video re-run down to what the tier and key allow. */
async function sourceLength(rc: RequestContext, creationId: string): Promise<number | undefined> {
  const raw = (await readCreation(rc, creationId))?.raw ?? {};
  if (typeof raw.requestedDuration === 'number' && raw.requestedDuration > 0) return raw.requestedDuration;
  return typeof raw.outputDuration === 'number' && raw.outputDuration > 0 ? Math.round(raw.outputDuration) : undefined;
}

export const registerGenerateSimilar: RegisterTool = (server, ctx) => {
  server.registerTool(
    'generate_similar',
    {
      title: 'Generate more like a creation',
      description:
        'Re-run an existing creation — the SERVER re-derives the original tool\'s parameters (prompt, ' +
        'style, quality, dimensions, references) from the stored row and submits a fresh generation. ' +
        'This SPENDS the account\'s credit at the usual price. The natural "make more like this one" ' +
        'verb: no parameters to reconstruct. Raw uploads and wallpaper-resize outputs can\'t be ' +
        're-derived and are refused. Like every generate_* tool it sends an idempotency token: the same call made again ' +
        'within the idempotency window (30 s by default) is not charged twice — it answers with the first job. Later, a ' +
        'call is a new, charged generation: never resubmit to retry — collect the queueId with check_generation.',
      inputSchema: {
        creationId: z.string().length(32)
          .describe('The creation to re-run — from an earlier generation or list_creations.'),
        wait: z.boolean().optional().describe(WAIT_HINT),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, (args, rc) => runGeneration(rc, {
      tool: 'generate_similar',
      // The server rebuilds the submit body from the stored creation; the token covers the creation re-run.
      params: { creationId: args.creationId },
      wait: args.wait !== false,
      submit: (body, opts) => rc.client.generate.similar(body.creationId, { ...opts, ...(body.clientToken ? { clientToken: body.clientToken } : {}) }),
      // A video re-run answers the length it accepted; the server may step it down to what the tier and key allow.
      length: async (ticket) => {
        const duration = acceptedDuration(ticket);
        if (duration === undefined) return { note: '' };
        const seconds = await sourceLength(rc, args.creationId);
        return { duration, note: lengthNote(duration, seconds !== undefined ? { seconds, of: 'source' } : undefined) };
      },
      ready: (state, _creation, note) => `Variation ready. creationId ${state.creationId} (parent kept in retriedFromCreationId).${note}`,
      tail: ' Share the viewUrl with the user; preview attached inline.',
    })),
  );
};
