import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { ASPECT_RATIO_HINT, IMAGE_ASPECT_RATIOS, aspectArgs } from './aspect-ratio.js';
import { compact } from './args.js';
import { allowNsfwArg, PROMPT_CAP_HINT, QUALITY_IDS, runGeneration, WAIT_HINT } from './generation.js';
import { handler } from '../result.js';

const REF_TOOLS = ['character-ref', 'style-transfer', 'smart-edit'] as const;

export const registerGenerateWithRefs: RegisterTool = (server, ctx) => {
  server.registerTool(
    'generate_with_refs',
    {
      title: 'Generate an image from references',
      description:
        'Generate an image conditioned on existing creations. This SPENDS the account\'s credit. ' +
        'Three tools: "character-ref" keeps a character consistent across new scenes (1-6 refs: face shots, ' +
        'full-body shots or a character sheet; face photos lock the exact same face, the prompt drives outfit, ' +
        'pose and scene), "style-transfer" extracts the STYLE of the refs (1-6) and applies it to the prompt, ' +
        '"smart-edit" EDITS refs[0] following the prompt as the edit instruction (up to 5 extra support refs, ' +
        '6 total). All three render on the Gen8 image engine. Reference ids come from earlier ' +
        'generations, upload_image or list_creations. Returns the finished creation within the wait ' +
        'budget, else a queueId for check_generation.',
      inputSchema: {
        tool: z.enum(REF_TOOLS).describe('Which reference tool to run.'),
        refCreationIds: z.array(z.string().length(32)).min(1).max(6)
          .describe('Creation ids to condition on. character-ref: 1-6 shots of the same character (face photos lock the face). style-transfer: 1-6 style sources. smart-edit: refs[0] = the image to EDIT, plus up to 5 support refs.'),
        prompt: z.string().max(20000).optional()
          .describe(`The scene to generate. Optional for style-transfer (the refs carry the style). For smart-edit this is the edit instruction and is required. ${PROMPT_CAP_HINT}`),
        aspectRatio: z.enum(IMAGE_ASPECT_RATIOS).optional().describe(ASPECT_RATIO_HINT),
        quality: z.enum(QUALITY_IDS).optional().describe('Quality preset id — "fast", "normal", "high", "max", "ultra", "ultimate" — or "auto" (default, picked by tier). Recommended: "max" for the best quality/price balance, "ultimate" for the highest resolution and detail.'),
        allowNSFW: allowNsfwArg(),
        extractionDirective: z.string().optional()
          .describe('style-transfer only — what to extract from the refs (default "style").'),
        wait: z.boolean().optional().describe(WAIT_HINT),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      if (args.tool === 'smart-edit' && !args.prompt) {
        throw new Error('smart-edit needs a "prompt" — the edit instruction for refCreationIds[0].');
      }
      return runGeneration(rc, {
        tool: 'generate_with_refs',
        params: compact({
          tool: args.tool,
          refCreationIds: args.refCreationIds,
          prompt: args.prompt,
          ...aspectArgs(args.aspectRatio),
          quality: args.quality,
          allowNSFW: args.allowNSFW,
          extractionDirective: args.extractionDirective,
        }),
        wait: args.wait !== false,
        submit: (body, opts) => rc.client.generate.imageWithRefs(body, opts),
        ready: (state) => `Image ready. creationId ${state.creationId}.`,
        tail: ' Share the viewUrl with the user; the inline preview is already attached, use download_creation to save ' +
          'the full-resolution file locally, or pass the creationId as a reference to another generation.',
      });
    }),
  );
};
