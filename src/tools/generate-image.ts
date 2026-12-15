import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { ASPECT_RATIO_HINT, IMAGE_ASPECT_RATIOS, aspectArgs } from './aspect-ratio.js';
import { compact } from './args.js';
import { allowNsfwArg, PROMPT_CAP_HINT, QUALITY_IDS, runGeneration } from './generation.js';
import { handler } from '../result.js';

export const registerGenerateImage: RegisterTool = (server, ctx) => {
  server.registerTool(
    'generate_image',
    {
      title: 'Generate an image',
      description:
        'Generate an image on the 2DAI account from a text prompt. This SPENDS the account\'s credit. ' +
        'Returns the finished creation when it lands within the wait budget, otherwise a queueId to poll ' +
        'with check_generation. Style and quality default to "auto" (the server picks the style from the prompt and the quality by tier). ' +
        'get_account lists the presets this account may use (qualities.image) with the best pick open to it ' +
        '(recommendation.image), and names the engine behind each image channel with what it takes (platform.engines: ' +
        'reference cap, legible text, negativePrompt). Price = tool base × preset; "auto" draws the preset within your ' +
        'tier, so pin the preset for a predictable cost; every reference adds a surcharge. The response carries the ' +
        'resolved quality and costUsd. Leave imageModel unset unless get_account shows a distinct engine on "next" ' +
        'that is open to the account (canUseImageNext); never probe by submitting.',
      inputSchema: {
        prompt: z.string().min(1).max(20000).describe(`What to generate. Be specific; this drives the whole image. ${PROMPT_CAP_HINT}`),
        imageModel: z.enum(['default', 'next']).optional()
          .describe('"default" (default) or "next", the channel kept for the next image engine (tier-gated: get_account → canUseImageNext). Each channel runs the engine get_account names (platform.engines); "next" answers IMAGE_MODEL_UNAVAILABLE, uncharged, while it is closed.'),
        refCreationIds: z.array(z.string().length(32)).max(6).optional()
          .describe('Reference creations the image should follow (characters, products, places): up to 6, within the cap of the engine behind the channel (get_account → platform.engines.image.<channel>.maxRefCreationIds). Strict cap (TOO_MANY_REFS before any charge); each reference adds a surcharge.'),
        aspectRatio: z.enum(IMAGE_ASPECT_RATIOS).optional().describe(ASPECT_RATIO_HINT),
        quality: z.enum(QUALITY_IDS).optional().describe('Quality preset id — "fast", "normal", "high", "max", "ultra", "ultimate" — or "auto" (default, picked by tier). Pick an allowed id of get_account → qualities.image; recommendation.image names the best pick open to this account. Higher presets are tier-gated.'),
        style: z.string().optional().describe('Style id from get_account → styles.image (for example "realistic", "anime", "watercolor"), or "auto" (default): the server picks one from the prompt. An unknown id is refused, uncharged.'),
        negativePrompt: z.string().max(20000).optional().describe(`Things to avoid in the image. Optional — applied at every preset. ${PROMPT_CAP_HINT}`),
        allowNSFW: allowNsfwArg(),
        enhance: z.boolean().optional().describe(
          'Run TIXI, the 2DAI prompt enhancer, before generating (default false). TIXI rewrites a short brief into a full ' +
          'image prompt in a fixed order — subject and action, positions relative to objects and enclosures, secondary elements, ' +
          'setting, style — which removes most scene-logic errors (hands through glass, characters inside the machine they operate). ' +
          'Turn it on for scenes with several elements or interactions; leave it off when your prompt is already precise and must be honoured verbatim. No extra credit, ~2 s of latency.',
        ),
        wait: z.boolean().optional().describe('Block until the image is ready (default true). Set false to get a queueId immediately.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, (args, rc) => runGeneration(rc, {
      tool: 'generate_image',
      params: compact({
        prompt: args.prompt,
        imageModel: args.imageModel,
        refCreationIds: args.refCreationIds,
        ...aspectArgs(args.aspectRatio),
        quality: args.quality,
        style: args.style,
        negativePrompt: args.negativePrompt,
        allowNSFW: args.allowNSFW,
        enhanced: args.enhance === true ? true : undefined,
      }),
      wait: args.wait !== false,
      submit: (body, opts) => rc.client.generate.image(body, opts),
      ready: (state) => `Image ready. creationId ${state.creationId}.`,
      tail: ' Share the viewUrl with the user to see it on 2DAI (login); the inline preview is already attached, use ' +
        'download_creation to save the full-resolution file locally, or pass the creationId as a reference to another generation.',
    })),
  );
};
