import { z } from 'zod';
import { join } from 'node:path';
import { ApiError, RateLimitError, type DownloadLink } from '2dai-cloud-sdk';
import type { RegisterTool } from './types.js';
import type { RequestContext } from '../context.js';
import { DOWNLOAD_AUTH_NOTE, downloadUrlFor, handler, ok, previewBlock, withBlock } from '../result.js';
import { resolveWritePath } from '../paths.js';

/** The CDN asset to fetch: a creationId is resolved through the API first (it is not a cdnId). */
async function assetOf(rc: RequestContext, args: { creationId?: string; cdnId?: string }): Promise<{ cdnId: string; isAudio: boolean; creationId?: string }> {
  if (!args.creationId) {
    if (!args.cdnId) throw new Error('Provide either "creationId" or "cdnId".');
    return { cdnId: args.cdnId, isAudio: false };
  }
  const creation = await rc.client.creations.get(args.creationId, rc.signal);
  if (!creation.cdnId) throw new Error(`Creation ${args.creationId} has no media to download.`);
  return { cdnId: creation.cdnId, isAudio: creation.mediaKind === 'audio', creationId: args.creationId };
}

/** The temporary link (API ≥ 2.18.6). `'old-server'` when the server predates the route (a bare 404 with no code,
 *  remembered 10 minutes): the caller falls back to the authenticated URL. `'rate-limited'` past the hourly cap.
 *  Any other refusal (not yours, tier) is thrown. */
async function linkOf(rc: RequestContext, asset: { cdnId: string; creationId?: string }, watermark: boolean): Promise<DownloadLink | 'old-server' | 'rate-limited'> {
  const opts = { watermark, ...(rc.signal ? { signal: rc.signal } : {}) };
  const serverKey = rc.config.baseUrl ?? rc.config.publicApiBase;
  if ((oldServerUntil.get(serverKey) ?? 0) > Date.now()) return 'old-server';
  try {
    return asset.creationId
      ? await rc.client.creations.downloadLink(asset.creationId, opts)
      : await rc.client.cdn.downloadLink(asset.cdnId, opts);
  } catch (err) {
    if (err instanceof ApiError && err.httpStatus === 404 && !/NOT_FOUND$/.test(err.code)) {
      oldServerUntil.set(serverKey, Date.now() + OLD_SERVER_MEMORY_MS);
      return 'old-server';
    }
    if (err instanceof RateLimitError) return 'rate-limited';
    throw err;
  }
}

const hhmm = (iso: string) => (iso ? `${iso.slice(11, 16)} UTC` : 'about 10 minutes');

/** An API without the link route answers each attempt with a 404 that costs the caller's IP points: remember it. */
const OLD_SERVER_MEMORY_MS = 10 * 60 * 1000;
const oldServerUntil = new Map<string, number>();

export const registerDownloadCreation: RegisterTool = (server, ctx) => {
  // A temporary link is the first answer everywhere (owner 2026-12-27): it needs no header, so the user can click it
  // and any agent tool can fetch it. A local server may also write the file (savePath / save) inside its sandbox.
  const hasFs = ctx.config.fileAccess !== 'none';
  server.registerTool(
    'download_creation',
    {
      title: 'Download a creation',
      description:
        'Get a creation\'s full-resolution file. The reply carries `downloadUrl`, a temporary link that needs NO ' +
        'header: 3 downloads within 10 minutes (`expiresAt`), then it answers 410 — call this tool again for a new one. ' +
        'Hand it to the user (a click downloads the original) or fetch it with your own web tool. Images also come back ' +
        'as a downscaled inline preview so you can look at them; videos and audio have no preview.' +
        (hasFs
          ? ' This server runs on the user\'s machine: `save: true` also writes the file into the 2DAI files folder ' +
            '(TWODAI_FILES_DIR, ~/Downloads/2DAI by default) and returns its path; `savePath` picks the file name ' +
            '(relative paths land in the project folder, or in the 2DAI folder when the server has no project folder).'
          : ' This server has no filesystem of yours: `save` and `savePath` are refused here.'),
      inputSchema: {
        creationId: z.string().length(32).optional()
          .describe('The creation to download (preferred).'),
        cdnId: z.string().min(8).max(64).optional()
          .describe('Direct CDN asset id — alternative when no creationId is at hand.'),
        save: z.boolean().optional()
          .describe(hasFs
            ? 'Also write the file into the 2DAI files folder (default false). The reply gives the path.'
            : 'Not available on this server (no filesystem) — use downloadUrl.'),
        savePath: z.string().optional()
          .describe(hasFs
            ? 'Write the file here instead (extension added for you); must stay inside the 2DAI files folder or the project folder.'
            : 'Not available on this server (no filesystem) — use downloadUrl.'),
        watermark: z.boolean().optional()
          .describe('Overlay the 2DAI watermark on the downloaded bytes (default true). Downloading without it is a Holder-tier-and-above option of the account. Applies to images and video frames alike; audio is never stamped.'),
      },
      annotations: { readOnlyHint: !hasFs, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      if (!hasFs && (args.save === true || args.savePath)) {
        throw new Error('This server has no filesystem of yours: omit "save" / "savePath" and use the downloadUrl of the reply.');
      }
      const asset = await assetOf(rc, args);
      // Default on, like the web; an audio file has nothing to stamp, so the flag is never sent for it.
      const watermark = args.watermark !== false && !asset.isAudio;
      const wantsFile = hasFs && (args.save === true || (typeof args.savePath === 'string' && args.savePath.trim() !== ''));
      const link = await linkOf(rc, asset, watermark);
      let savedPath: string | undefined;
      if (wantsFile) {
        const wanted = args.savePath ?? join(rc.config.filesDir, `2dai-${(asset.creationId ?? asset.cdnId).slice(0, 8)}`);
        const target = await resolveWritePath(wanted, rc.config);
        savedPath = await rc.client.cdn.download(asset.cdnId, { savePath: target, signal: rc.signal, ...(watermark ? { watermark: true } : {}) }) as string;
      }
      const preview = await previewBlock(rc, asset.cdnId);
      const previewNote = preview ? 'Preview attached (downscaled). ' : '';
      const savedNote = savedPath ? `Saved to ${savedPath}. ` : '';
      if (link === 'rate-limited') {
        return withBlock(ok(
          `${savedNote}${previewNote}No download link right now: this key asked for 60 in the last hour. ` +
          'Try again in a few minutes' + (hasFs && !savedPath ? ', or pass save: true to write the file to disk.' : '.'),
          { cdnId: asset.cdnId, ...(asset.creationId ? { creationId: asset.creationId } : {}), linkLimitReached: true, ...(savedPath ? { path: savedPath } : {}) },
        ), preview);
      }
      if (link !== 'old-server') {
        // The SDK builds `url` on the API origin this server talks to — on the hosted server a private docker address.
        // The caller gets the public origin, like every other link this server hands out.
        const publicUrl = `${rc.config.publicApiBase.replace(/\/+$/, '')}${link.path}`;
        return withBlock(ok(
          `${savedNote}${previewNote}Download link (no header needed, ${link.maxDownloads} downloads until ${hhmm(link.expiresAt)}): ` +
          `${publicUrl} — give it to the user or fetch it; once used up or expired it answers 410, call download_creation again.`,
          {
            downloadUrl: publicUrl, expiresAt: link.expiresAt, maxDownloads: link.maxDownloads, watermark: link.watermark,
            cdnId: asset.cdnId, ...(asset.creationId ? { creationId: asset.creationId } : {}), ...(savedPath ? { path: savedPath } : {}),
          },
        ), preview);
      }
      // A server before 2.18.6: the authenticated URL, as before.
      const downloadUrl = downloadUrlFor(rc.config, asset.cdnId, watermark);
      return withBlock(ok(
        `${savedNote}${previewNote}Full-resolution file: ${downloadUrl} — ${DOWNLOAD_AUTH_NOTE}`,
        { cdnId: asset.cdnId, downloadUrl, watermark, auth: 'Authorization: Bearer <2DAI API key>', ...(savedPath ? { path: savedPath } : {}) },
      ), preview);
    }),
  );
};
