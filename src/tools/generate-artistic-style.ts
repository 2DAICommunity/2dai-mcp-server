import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { ASPECT_RATIO_HINT, IMAGE_ASPECT_RATIOS, aspectArgs } from './aspect-ratio.js';
import { compact } from './args.js';
import { allowNsfwArg, PROMPT_CAP_HINT, QUALITY_IDS, runGeneration, WAIT_HINT } from './generation.js';
import { handler } from '../result.js';

export const registerGenerateArtisticStyle: RegisterTool = (server, ctx) => {
  server.registerTool(
    'generate_in_artistic_style',
    {
      title: 'Paint in a curated artistic style',
      description:
        'Artist Painter: render the prompt as a NEW work in a curated artistic style. This SPENDS the ' +
        'account\'s credit (billed like style-transfer). The subject is painted in the chosen style — ' +
        'unsigned unless the prompt asks for a signature. artisticStyleId comes from list_artistic_styles, ' +
        'or "auto" (default) lets the server pick the best-matching style for the prompt. Up to 6 optional ' +
        'subject images can anchor what gets painted; the work renders on the Gen8 image engine. ' +
        'Needs a prompt OR at least one subject ref. Returns the finished creation within the wait budget, ' +
        'else a queueId for check_generation.',
      inputSchema: {
        prompt: z.string().max(20000).optional().describe(`Your subject. Optional when refCreationIds is given. ${PROMPT_CAP_HINT}`),
        artisticStyleId: z.string().optional().describe('An artisticStyleId from list_artistic_styles, or "auto" (default).'),
        refCreationIds: z.array(z.string().length(32)).max(6).optional()
          .describe('Up to 6 subject images (creation ids) to place into the artistic style.'),
        aspectRatio: z.enum(IMAGE_ASPECT_RATIOS).optional().describe(ASPECT_RATIO_HINT),
        quality: z.enum(QUALITY_IDS).optional().describe('Quality preset id — "fast", "normal", "high", "max", "ultra", "ultimate" — or "auto" (default, picked by tier). Recommended: "max" for the best quality/price balance, "ultimate" for the highest resolution and detail.'),
        allowNSFW: allowNsfwArg(),
        wait: z.boolean().optional().describe(WAIT_HINT),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      if (!args.prompt && !args.refCreationIds?.length) {
        throw new Error('generate_in_artistic_style needs a "prompt" or at least one subject in refCreationIds.');
      }
      return runGeneration(rc, {
        tool: 'generate_in_artistic_style',
        params: compact({
          artisticStyleId: args.artisticStyleId || 'auto',
          prompt: args.prompt,
          refCreationIds: args.refCreationIds,
          ...aspectArgs(args.aspectRatio),
          quality: args.quality,
          allowNSFW: args.allowNSFW,
        }),
        wait: args.wait !== false,
        submit: (body, opts) => rc.client.generate.artisticStyle(body, opts),
        ready: (state, creation) => `Painting ready. creationId ${state.creationId}.` +
          (creation?.artisticStyleName ? ` Painted in the ${creation.artisticStyleName} style.` : ''),
        tail: ' Share the viewUrl with the user; the inline preview is already attached, use download_creation to save ' +
          'the full-resolution file locally, or pass the creationId as a reference to another generation.',
      });
    }),
  );
};
