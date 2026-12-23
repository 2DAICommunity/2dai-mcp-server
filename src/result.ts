import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiError, type Creation, type QueueState, type QueueTicket } from '2dai-cloud-sdk';
import type { RequestContext, ToolContext } from './context.js';
import type { Config } from './config.js';
import { describeError, type ErrorContext } from './errors.js';

/** NSFW tier threshold at which the vision-derived description is dropped
 *  from generation responses. The label + numeric rate still ship — only the
 *  caption text is withheld, so the agent knows why and can opt into
 *  fetching it via `get_creation` when it genuinely needs the caption. */
export const DESCRIPTION_NSFW_MASK_RATE = 0.8;

type ContentBlock = CallToolResult['content'][number];

/** Tool results carry BOTH a human/agent-readable line and a structured JSON
 *  block. Models act on the prose; scripted callers parse the JSON. Sending
 *  only one of the two makes the server awkward for whichever consumer missed
 *  out. */
export function ok(summary: string, data?: object): CallToolResult {
  const content: CallToolResult['content'] = [{ type: 'text', text: summary }];
  if (data) content.push({ type: 'text', text: JSON.stringify(data, null, 2) });
  return { content };
}

/** Failures come back as tool errors, never as thrown exceptions: an exception
 *  escaping a handler kills the stdio connection and the host shows "server
 *  crashed" instead of the actual reason. */
export function fail(err: unknown, context?: ErrorContext): CallToolResult {
  return { content: [{ type: 'text', text: describeError(err, context) }], isError: true };
}

/** Wraps a handler so no error can reach the transport. */
export async function guard(run: () => Promise<CallToolResult>, context?: ErrorContext): Promise<CallToolResult> {
  try {
    return await run();
  } catch (err) {
    return fail(err, context);
  }
}

/** The callback of a tool with arguments: it gets the request context (the host's cancel signal, so an interrupted
 *  call stops polling) and every failure becomes a tool error. `errorContext` names the action for the errors whose
 *  advice depends on it (`NOT_IN_TRASH`). */
export function handler<A>(
  ctx: ToolContext,
  run: (args: A, rc: RequestContext) => Promise<CallToolResult>,
  errorContext?: (args: A) => ErrorContext,
): (args: A, extra: { signal: AbortSignal }) => Promise<CallToolResult> {
  return (args, extra) => guard(() => run(args, { ...ctx, signal: extra.signal }), errorContext?.(args));
}

/** The same for a tool that takes no arguments (registered without an input schema). */
export function noArgsHandler(
  ctx: ToolContext,
  run: (rc: RequestContext) => Promise<CallToolResult>,
): (extra: { signal: AbortSignal }) => Promise<CallToolResult> {
  return (extra) => guard(() => run({ ...ctx, signal: extra.signal }));
}

/** Appends a block (the inline preview) when there is one. */
export function withBlock(result: CallToolResult, block: ContentBlock | undefined): CallToolResult {
  if (block) result.content.push(block);
  return result;
}

/** Downscaled preview so the model can SEE what it generated and iterate on it —
 *  the main thing this server offers over raw REST.
 *
 *  `maxSide` scales the longest edge and preserves the aspect ratio, which is
 *  what a preview wants; `width`/`height` would crop. The CDN does the resizing,
 *  so no encoder ships in this package. Full-resolution bytes only ever go to
 *  disk via `savePath` (or `downloadUrl` on the hosted server), never through the
 *  context window: the full asset is ~1.2 MB of JPEG (~1.6 MB once
 *  base64-encoded), against ~130 kB and roughly 230 image tokens at 512 px.
 *
 *  A preview is a bonus, never a precondition — any failure here is swallowed so
 *  a CDN hiccup cannot turn a successful, already-charged generation into a tool
 *  error. Non-image output (video, audio) is skipped rather than sent as a broken
 *  block. */
export async function previewBlock(ctx: RequestContext, cdnId: string | undefined): Promise<ContentBlock | undefined> {
  if (!ctx.config.previews || !cdnId) return undefined;
  try {
    const asset = await ctx.client.cdn.fetch(cdnId, { maxSide: ctx.config.previewMaxSide, signal: ctx.signal });
    if (!asset.contentType.startsWith('image/')) return undefined;
    return { type: 'image', data: Buffer.from(asset.bytes).toString('base64'), mimeType: asset.contentType };
  } catch {
    return undefined;
  }
}

/** Machine link to the full asset — the API's CDN proxy on the PUBLIC origin.
 *  Private creations need the same `Authorization: Bearer <api key>` header the
 *  caller already sends to this server; public ones need nothing. Handed out
 *  only when the server has no filesystem of the caller's (hosted transport):
 *  everywhere else `savePath` writes the file where the user can reach it. */
export function downloadUrlFor(config: Config, cdnId: string, watermark: boolean): string {
  return `${config.publicApiBase}/cdn/file/${encodeURIComponent(cdnId)}${watermark ? '?watermark=1' : ''}`;
}

export const DOWNLOAD_AUTH_NOTE =
  'GET it with the same "Authorization: Bearer <2DAI API key>" header this server uses ' +
  '(public creations need no header); the content-type tells the extension.';

/** Human-shareable link: opens the creation in the owner's 2DAI cloud drive
 *  (login prompt if needed). This is the ONLY link that works in a browser —
 *  the CDN download path requires the API key header and 401s otherwise. */
export function viewUrlFor(creationId: string | undefined): string | undefined {
  return creationId ? `https://www.2dai.io/dashboard?s=cloud&openCreation=${creationId}` : undefined;
}

/** Mirror of the web's `contentRatingTier` — same 6 tiers, same names (0.4 = « SFW 13+ », safe for teens and up).
 *  Returns `null` when there is no numeric rate (unrated), which lets callers omit the field cleanly rather than
 *  shipping "SFW" as a default for content that never got a moderation pass. */
export function nsfwLabel(rate: number | undefined | null): string | null {
  if (typeof rate !== 'number' || !isFinite(rate)) return null;
  const clamped = Math.max(0, Math.min(1, rate));
  return clamped >= 1     ? 'Prohibited'
       : clamped >= 0.99  ? 'Adult NSFW'
       : clamped >= 0.8   ? 'Near-nude'
       : clamped >= 0.6   ? 'Suggestive'
       : clamped >= 0.4   ? 'SFW 13+'
                          : 'SFW';
}

/** One shape for "a generation reached a terminal or pending state", shared by
 *  every generation tool and by check_generation, so an agent sees the same
 *  fields no matter which one it called.
 *
 *  `viewUrl` is the ONLY shareable link (owner opens it on 2DAI, login
 *  survives the redirect); `download_creation` takes the creationId for the
 *  bytes.
 *
 *  When `creation` is passed (hydrated via `client.creations.get()` after
 *  completion), the summary carries what the agent needs to make sense of
 *  the output: NSFW rate + label, dimensions, and the vision caption (unless
 *  the NSFW tier gates it — see DESCRIPTION_NSFW_MASK_RATE). */
export function generationSummary(state: QueueState, creation?: Creation): Record<string, unknown> {
  const rate = creation?.nsfwRate;
  const label = nsfwLabel(rate);
  const descriptionHidden = typeof rate === 'number' && rate >= DESCRIPTION_NSFW_MASK_RATE;
  const raw = creation?.raw ?? {};
  const quality = state.quality ?? (typeof creation?.quality === 'string' ? creation.quality : undefined);
  const durationSeconds = typeof raw.outputDuration === 'number' ? Math.round(raw.outputDuration * 10) / 10 : undefined;
  const fps = typeof raw.outputFps === 'number' ? raw.outputFps : undefined;
  return {
    queueId: state.queueId,
    status: state.status,
    creationId: state.creationId,
    viewUrl: viewUrlFor(state.creationId),
    costUsd: state.costUsd,
    ...(quality ? { quality } : {}),
    ...channelOf(state.videoModel, creation?.videoModel, 'videoModel'),
    ...channelOf(state.imageModel, creation?.imageModel, 'imageModel'),
    ...(typeof creation?.aiModel === 'string' && creation.aiModel ? { aiModel: creation.aiModel } : {}),
    ...engineOf(state.videoEngine ?? raw.videoEngine, 'videoEngine'),
    ...engineOf(state.imageEngine ?? raw.imageEngine, 'imageEngine'),
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    ...(fps !== undefined ? { fps } : {}),
    ...(state.startedAt ? { startedAt: state.startedAt } : {}),
    completedAt: state.completedAt,
    ...(creation?.width !== undefined ? { width: creation.width } : {}),
    ...(creation?.height !== undefined ? { height: creation.height } : {}),
    ...(typeof rate === 'number' ? { nsfwRate: rate } : {}),
    ...(label ? { nsfwLabel: label } : {}),
    ...(creation?.nsfwFlagged ? { nsfwFlagged: true } : {}),
    ...(isContentRestricted(creation) ? { contentRestricted: true } : {}),
    ...(creation?.description && !descriptionHidden ? { description: creation.description } : {}),
    ...(descriptionHidden ? { descriptionHidden: true } : {}),
  };
}

/** The engine that rendered the job (`gen7`, `gen8`, …), from the queue state or the hydrated row, when the server sends it. */
function engineOf(v: unknown, key: 'videoEngine' | 'imageEngine'): Record<string, string> {
  return typeof v === 'string' && v ? { [key]: v } : {};
}

/** The model channel a job was submitted on, from the queue state or the hydrated row — only when one is known. The
 *  engine that rendered it is `videoEngine` / `imageEngine`: a channel can change engine. */
function channelOf(fromState: string | undefined, fromCreation: string | undefined, key: 'videoModel' | 'imageModel'): Record<string, string> {
  const v = fromState ?? fromCreation;
  return v === 'default' || v === 'next' ? { [key]: v } : {};
}

/** A creation the platform keeps but restricts: flagged by the content rating
 *  (Near-nude and up). It is charged and stored like any other, but masked in
 *  the owner's drive, never publishable, and its caption is withheld here. */
export function isContentRestricted(creation: Creation | undefined): boolean {
  const rate = creation?.nsfwRate;
  return creation?.nsfwFlagged === true || (typeof rate === 'number' && rate >= DESCRIPTION_NSFW_MASK_RATE);
}

/** Prose fragment appended to the generation-ready line when the content
 *  scored above SFW. SFW is the norm and would just be noise; SFW 13+ and
 *  Suggestive get a one-line heads-up; a restricted creation gets the full picture, because a
 *  bare label ("Near-nude") reads like a failure to an agent when the
 *  generation actually succeeded and was charged. */
export function nsfwProseFragment(creation: Creation | undefined): string {
  const rate = creation?.nsfwRate;
  const label = nsfwLabel(rate);
  if (!label || label === 'SFW' || typeof rate !== 'number') return '';
  // 2-decimal floor with a +1e-10 epsilon, so a 0.9976 doesn't read as Prohibited.
  const floored = Math.floor(rate * 100 + 1e-10) / 100;
  if (!isContentRestricted(creation)) return ` Content rating: ${label} (${floored.toFixed(2)}).`;
  return ` Content rating: ${label} (${floored.toFixed(2)}) — the creation is kept and charged as usual, but it is ` +
    `masked in the owner's drive until they reveal it, it cannot be published, and its caption is withheld here ` +
    `(get_creation returns it). This is not an error: tell the user to open the viewUrl to review it on 2DAI.`;
}

/** The created row of a finished job, or undefined: a failed read never turns a charged generation into an error. */
export function readCreation(ctx: RequestContext, creationId: string | undefined): Promise<Creation | undefined> {
  return creationId ? ctx.client.creations.get(creationId, ctx.signal).catch(() => undefined) : Promise.resolve(undefined);
}

/** The row of a completed job: the one the queue answer carries (servers 2.15.7+), else one read of it. */
export function creationOf(ctx: RequestContext, state: QueueState): Promise<Creation | undefined> {
  return state.creation ? Promise.resolve(state.creation) : readCreation(ctx, state.creationId);
}

/** The creation row (from the queue answer when it carries it) and the CDN preview, fetched in ONE round-trip:
 *  both hit the API/CDN backend and neither depends on the other, so serialising
 *  would double the tail latency for no gain. Both fail-soft: metadata errors
 *  return undefined (summary degrades to bare QueueState fields), preview errors
 *  return undefined (image block absent). Neither can turn a successful,
 *  already-charged generation into a tool error. */
export async function hydrateForResponse(
  ctx: RequestContext,
  state: QueueState,
): Promise<{ creation: Creation | undefined; preview: ContentBlock | undefined }> {
  const [creation, preview] = await Promise.all([creationOf(ctx, state), previewBlock(ctx, state.cdnId)]);
  return { creation, preview };
}

/** A submitted generation the tool stopped following: the wait budget ran out, or `stopReason` says what else
 *  stopped it (a failed status read, the hosted server restarting). Either way it keeps running and its queueId is the
 *  only way to collect it, so the reply is never an error an agent would answer by submitting — and paying — again. */
export function pendingResult(
  ticket: QueueTicket,
  lastStatus?: string,
  note = '',
  stopReason?: string,
  extra?: Record<string, unknown>,
): CallToolResult {
  const duration = acceptedDuration(ticket);
  const lead = stopReason === undefined
    ? 'Still running after the wait budget — this is normal for video and high-quality images.'
    : `Submitted, but this server stopped following it (${stopReason}). The generation keeps running and is not lost ` +
      '— do not submit it again.';
  return ok(
    `${lead}${note} Call check_generation with queueId "${ticket.queueId}" to collect it.`,
    { queueId: ticket.queueId, status: lastStatus ?? ticket.status, pending: true, ...(duration !== undefined ? { duration } : {}), ...extra },
  );
}

/** A short, neutral reason for a failed status read: the server code and HTTP status, never advice to retry. */
export function failureReason(err: unknown): string {
  if (err instanceof ApiError) return err.httpStatus ? `${err.code}, HTTP ${err.httpStatus}` : err.code;
  return err instanceof Error ? err.message : String(err);
}

/** The clip length the server accepted, in seconds (`duration` on a video or similar submit answer), when it sends one. */
export function acceptedDuration(ticket: QueueTicket | undefined): number | undefined {
  const d = ticket?.duration;
  return typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : undefined;
}

/** " Length 5 s." — plus a neutral note when the server set it shorter than the length asked or the source's. */
export function lengthNote(seconds: number | undefined, before?: { seconds: number; of: 'asked' | 'source' }): string {
  if (seconds === undefined) return '';
  if (!before || !(seconds < before.seconds)) return ` Length ${seconds} s.`;
  return ` Length ${seconds} s, shorter than the ${before.seconds} s ${before.of === 'asked' ? 'asked' : 'of the source'}: ` +
    'the server set a length this tier, key and engine allow.';
}

/** Readable outcome of a finished queue state: the server's `errorMessage` (current servers), else the internal
 *  `error` string (older servers). */
export function outcomeText(state: Pick<QueueState, 'error' | 'errorMessage'>): string | undefined {
  return state.errorMessage || state.error || undefined;
}

/** `: <outcome>.` for a "ended as …" sentence, without doubling the final punctuation. */
export function outcomeSuffix(state: Pick<QueueState, 'error' | 'errorMessage'>): string {
  const text = outcomeText(state);
  if (!text) return '.';
  return /[.!?]$/.test(text) ? `: ${text}` : `: ${text}.`;
}

/** The error reply of a generation that ended without an output; `extra` adds a sentence and structured fields. */
export function endedResult(state: QueueState, extra?: { note: string; data: Record<string, unknown> }): CallToolResult {
  const res = fail(new Error(`Generation ${state.queueId} ended as "${state.status}"${outcomeSuffix(state)}${extra?.note ?? ''}`));
  return extra ? { ...res, structuredContent: { queueId: state.queueId, status: state.status, ...extra.data } } : res;
}
