import { z } from 'zod';
import type { RegisterTool } from './types.js';
import type { RequestContext } from '../context.js';
import { DOWNLOAD_AUTH_NOTE, downloadUrlFor, handler, ok, previewBlock, withBlock } from '../result.js';
import { resolveWritePath } from '../paths.js';

/** The CDN asset to fetch: a creationId is resolved through the API first (it is not a cdnId). */
async function assetOf(rc: RequestContext, args: { creationId?: string; cdnId?: string }): Promise<{ cdnId: string; isAudio: boolean }> {
  if (!args.creationId) {
    if (!args.cdnId) throw new Error('Provide either "creationId" or "cdnId".');
    return { cdnId: args.cdnId, isAudio: false };
  }
  const creation = await rc.client.creations.get(args.creationId, rc.signal);
  if (!creation.cdnId) throw new Error(`Creation ${args.creationId} has no media to download.`);
  return { cdnId: creation.cdnId, isAudio: creation.mediaKind === 'audio' };
}

export const registerDownloadCreation: RegisterTool = (server, ctx) => {
  // No filesystem of the caller's (hosted transport): the full asset is reachable
  // only through `downloadUrl`, and the tool says so up front rather than letting
  // an agent believe a file landed on the user's disk when it would be ours.
  const hasFs = ctx.config.fileAccess !== 'none';
  server.registerTool(
    'download_creation',
    {
      title: 'Download a creation',
      description: hasFs
        ? 'Fetch a creation\'s media. With savePath the FULL-RESOLUTION asset is written to disk (the ' +
          'right extension is appended automatically) and the path is returned. Without savePath a ' +
          'downscaled preview image is returned inline so the model can look at it — full bytes never ' +
          'go through the context window. Write paths must stay inside the working directory unless ' +
          'TWODAI_FILE_ACCESS=any.'
        : 'Fetch a creation\'s media. This server has no filesystem: the reply carries a downscaled ' +
          'preview image inline (images only) plus `downloadUrl`, the full-resolution file on the 2DAI ' +
          'API — GET it with the same Authorization: Bearer key you use for this server (public ' +
          'creations need no header). Videos have no preview: use the URL. savePath is refused here.',
      inputSchema: {
        creationId: z.string().length(32).optional()
          .describe('The creation to download (preferred).'),
        cdnId: z.string().min(8).max(64).optional()
          .describe('Direct CDN asset id — alternative when no creationId is at hand.'),
        savePath: z.string().optional()
          .describe(hasFs
            ? 'Where to write the file, relative to the working directory. Extension is added for you.'
            : 'Not available on this server (no filesystem) — omit it and use downloadUrl.'),
        watermark: z.boolean().optional()
          .describe('Overlay the 2DAI watermark on the downloaded bytes (default true). Downloading without it is a Holder-tier-and-above option of the account. Applies to images and video frames alike; an audio file is never stamped.'),
      },
      annotations: { readOnlyHint: !hasFs, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      const { cdnId, isAudio } = await assetOf(rc, args);
      // Default on, like the web; an audio file has nothing to stamp, so the flag is never sent for it.
      const watermark = args.watermark !== false && !isAudio;

      if (args.savePath) {
        const target = await resolveWritePath(args.savePath, rc.config);
        const path = await rc.client.cdn.download(cdnId, { savePath: target, signal: rc.signal, ...(watermark ? { watermark: true } : {}) });
        return ok(`Saved to ${path}.`, { path, cdnId, watermark });
      }

      const preview = await previewBlock(rc, cdnId);
      if (!hasFs) {
        const downloadUrl = downloadUrlFor(rc.config, cdnId, watermark);
        return withBlock(ok(
          (preview ? 'Preview attached (downscaled). ' : 'No inline preview for this asset (video, or previews disabled). ') +
          `Full-resolution file: ${downloadUrl} — ${DOWNLOAD_AUTH_NOTE}`,
          { cdnId, downloadUrl, watermark, auth: 'Authorization: Bearer <2DAI API key>' },
        ), preview);
      }
      if (!preview) {
        return ok('No inline preview available for this asset (video, or previews disabled) — pass savePath to write the full file to disk.', { cdnId });
      }
      return withBlock(ok('Preview attached (downscaled). Pass savePath to save the full-resolution file.', { cdnId }), preview);
    }),
  );
};
