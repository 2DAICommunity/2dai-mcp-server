import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { compact } from './args.js';
import { allowNsfwArg, PROMPT_CAP_HINT, runGeneration, WAIT_HINT } from './generation.js';
import { handler } from '../result.js';

export const registerGenerateWallpaper: RegisterTool = (server, ctx) => {
  server.registerTool(
    'generate_wallpaper',
    {
      title: 'Expand a creation into a wallpaper',
      description:
        'Expand an existing creation into a wallpaper format — the original content is preserved and ' +
        'the surroundings are painted outward to fill the new shape. This SPENDS the account\'s ' +
        'credit: the price follows the chosen dimension, and quality is fixed at Ultra (there is no ' +
        'quality knob on this tool). Dimensions — landscape: "standard" (4:3), "photo" (3:2), "widescreen" (16:9), ' +
        '"ultrawide" (21:9); square: "square" (1:1); portrait: "portraitphoto" (2:3), "portraitstandard" (3:4), ' +
        '"portraitwidescreen" (9:16), "phonefullscreen" (9:19.5, fills a modern phone) — unknown values are rejected, ' +
        'uncharged. This tool only expands an existing creation: a NEW phone wallpaper is a generate_image call with ' +
        'aspectRatio "9:19.5". Optional extra refs and a prompt steer the newly painted areas. ' +
        'Returns the finished creation within the wait budget, else a queueId for check_generation.',
      inputSchema: {
        inputCreationId: z.string().length(32)
          .describe('The creation to expand — from an earlier generation, upload_image or list_creations.'),
        dimension: z.string().min(1)
          .describe('Target size id: "standard" (4:3), "photo" (3:2), "widescreen" (16:9), "ultrawide" (21:9), "square" (1:1), "portraitphoto" (2:3), "portraitstandard" (3:4), "portraitwidescreen" (9:16) or "phonefullscreen" (9:19.5). Expands the existing creation to that shape; a brand-new phone wallpaper is generate_image with aspectRatio "9:19.5". Drives the price.'),
        refCreationIds: z.array(z.string().length(32)).max(3).optional()
          .describe('Up to 3 extra reference creations to steer the expanded areas.'),
        prompt: z.string().max(20000).optional()
          .describe(`Optional guidance for what the newly painted areas should contain. ${PROMPT_CAP_HINT}`),
        allowNSFW: allowNsfwArg(),
        wait: z.boolean().optional().describe(WAIT_HINT),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, (args, rc) => runGeneration(rc, {
      tool: 'generate_wallpaper',
      params: compact({
        inputCreationId: args.inputCreationId,
        dimension: args.dimension,
        refCreationIds: args.refCreationIds,
        prompt: args.prompt,
        allowNSFW: args.allowNSFW,
      }),
      wait: args.wait !== false,
      submit: (body, opts) => rc.client.generate.wallpaper(body, opts),
      ready: (state) => `Wallpaper ready. creationId ${state.creationId}.`,
      tail: ' Share the viewUrl with the user; preview attached inline, download_creation saves the full file locally.',
    })),
  );
};
