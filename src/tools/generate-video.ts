import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { compact } from './args.js';
import { allowNsfwArg, PROMPT_CAP_HINT, QUALITY_IDS, runGeneration } from './generation.js';
import { acceptedDuration, creationOf, handler, lengthNote, previewBlock } from '../result.js';

const VIDEO_ASPECT_RATIOS = ['auto', '1:1', '3:2', '4:3', '16:9', '21:9', '2:3', '3:4', '9:16', '9:19.5'] as const;

export const registerGenerateVideo: RegisterTool = (server, ctx) => {
  server.registerTool(
    'generate_video',
    {
      title: 'Generate a video from a still',
      description:
        'Animate an existing still creation into a short clip. This SPENDS the account\'s credit — video ' +
        'costs several times an image. A clip renders for minutes, so this usually returns a queueId to collect ' +
        'with check_generation rather than the finished clip; never submit again to retry, it would be charged twice. ' +
        'Call get_account first: it names the engine behind each video channel and what it takes (platform.engines), ' +
        'the lengths this account may submit (videoDurations, exact seconds), the quality presets (qualities.video) and ' +
        'the best pick open to the account (recommendation.video) — never guess them; a locked preset or length is refused ' +
        'before any charge. On an engine with sound the clip comes with sound, and the call can add up to 6 refCreationIds ' +
        'after the first frame (characters, props, places), an aspectRatio and an AUDIO REFERENCE (an MP3 from upload_audio ' +
        'as audioCreationId, used as music or as a voice sample); each reference adds a surcharge. The price follows the ' +
        'engine and grows faster than the length; "auto" draws the preset, so pin it for a predictable cost. The response ' +
        'carries the resolved quality and costUsd. Leave videoModel unset unless get_account shows a distinct engine on "next".',
      inputSchema: {
        prompt: z.string().min(1).max(20000)
          .describe(`How the scene should move (camera, motion, mood). ${PROMPT_CAP_HINT}`),
        inputCreationId: z.string().length(32)
          .describe('The still creation to animate (the first frame) — from an earlier generation, upload_image or list_creations.'),
        videoModel: z.enum(['default', 'next']).optional()
          .describe('"default" (default) or "next", the channel kept for the next video engine. Each channel runs the engine get_account names (platform.engines); "next" answers VIDEO_MODEL_UNAVAILABLE, uncharged, while it is closed. Omit it unless get_account shows a distinct engine on "next".'),
        refCreationIds: z.array(z.string().length(32)).max(6).optional()
          .describe('Up to 6 more reference creations after the first frame (characters, props, places), within the cap of the engine behind the channel (get_account → platform.engines.video.<channel>.maxRefCreationIds); each adds a surcharge.'),
        aspectRatio: z.enum(VIDEO_ASPECT_RATIOS).optional()
          .describe('Output shape. "auto" (default) keeps the first frame\'s ratio. Vertical phone video (stories, Reels, TikTok) = "9:16"; a clip that fills a phone screen edge to edge (live wallpaper) = "9:19.5"; landscape / widescreen = "16:9"; "4:3" and "3:2" are landscape, "3:4" and "2:3" portrait.'),
        audioCreationId: z.string().length(32).optional()
          .describe('An audio creation from upload_audio (an MP3 of the account) used as the clip\'s audio reference, on an engine with sound; counts as one more reference for the price. Rejected when the creation is not an audio file (INVALID_AUDIO_REF).'),
        audioUse: z.enum(['music', 'voice']).optional()
          .describe('How the audio reference is used: "music" = soundtrack / sound design (default), "voice" = a voice sample the speaking character follows.'),
        duration: z.number().optional().describe('Clip length in exact seconds: a value of get_account → videoDurations that is not locked. Omit it for the account default (defaultVideoDuration). Any other length is refused with INVALID_DURATION, uncharged.'),
        quality: z.enum(QUALITY_IDS).optional().describe('Quality preset id — "fast", "normal", "high", "max", "ultra", "ultimate" — or "auto" (default, picked by tier). Pick an allowed id of get_account → qualities.video; recommendation.video names the best pick open to this account. Higher presets are tier-gated.'),
        style: z.string().optional().describe('Motion style id from get_account → styles.video (for example "cinematic", "action", "wallpaper"), or "auto" (default). Every style except "raw" runs TIXI on the prompt (the style guidance only exists through that rewrite); "raw" sends the prompt verbatim unless enhance is true.'),
        enhance: z.boolean().optional().describe('Run TIXI on the prompt with style "raw": TIXI writes the clip\'s brief (shots, pictures and, on an engine with sound, the sound) from your idea; a prompt starting with "tixi " adds a thinking pass. Every other style already runs TIXI and cannot switch it off. No extra credit.'),
        allowNSFW: allowNsfwArg(),
        wait: z.boolean().optional().describe('Block up to the wait budget (default true). Set false to get the queueId immediately.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    handler(ctx, (args, rc) => {
      const asked = args.duration !== undefined ? { seconds: args.duration, of: 'asked' as const } : undefined;
      return runGeneration(rc, {
        tool: 'generate_video',
        params: compact({
          prompt: args.prompt,
          inputCreationId: args.inputCreationId,
          videoModel: args.videoModel,
          refCreationIds: args.refCreationIds,
          aspectRatio: args.aspectRatio,
          audioCreationId: args.audioCreationId,
          // The audio use only travels with an audio reference.
          audioUse: args.audioCreationId ? args.audioUse ?? 'music' : undefined,
          duration: args.duration,
          quality: args.quality,
          style: args.style,
          enhanced: args.enhance === true ? true : undefined,
          allowNSFW: args.allowNSFW,
        }),
        wait: args.wait !== false,
        submit: (body, opts) => rc.client.generate.video(body, opts),
        length: async (ticket) => {
          const duration = acceptedDuration(ticket);
          return { duration, note: lengthNote(duration, asked) };
        },
        // The output is the mp4 (no preview): the inline image is the clip's first frame, read from its row.
        hydrate: async (hrc, state) => {
          const creation = await creationOf(hrc, state);
          const frame = creation?.raw?.framePreviewCdnIds;
          return { creation, preview: await previewBlock(hrc, Array.isArray(frame) ? frame[0] as string | undefined : undefined) };
        },
        ready: (state, _creation, note) => `Video ready. creationId ${state.creationId}.${note}`,
        tail: ' Share the viewUrl with the user; first-frame preview attached inline, download_creation saves the mp4 locally.',
      });
    }),
  );
};
