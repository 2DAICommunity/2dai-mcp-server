import {
  ApiError, AuthError, ScopeError, InsufficientCreditError, SpendLimitError,
  TierError, NsfwRejectedError, QueueLimitError, NotFoundError, RateLimitError,
  ValidationError, GenerationFailedError, TimeoutError,
} from '2dai-cloud-sdk';

/** The 2DAI Terms of Use: every moderation refusal points at it (the server sends it as `termsUrl`). */
export const TERMS_URL = 'https://www.2dai.io/terms';

const MINT = '2dai.io → Dashboard → Integrations → API keys';

/** What the tool was doing when it failed, for the codes whose advice depends on it (`NOT_IN_TRASH`). */
export interface ErrorContext {
  action?: string;
}

type Details = Record<string, any>;

/** The server's own sentence for a code (it says what to send instead), or undefined when the SDK only had its fallback. */
function serverSentence(err: ApiError): string | undefined {
  const m = (err.details as { message?: unknown } | undefined)?.message;
  return typeof m === 'string' && m.trim() ? m.trim() : undefined;
}

const money = (v: unknown): string | undefined => (typeof v === 'number' ? `$${v.toFixed(2)}` : undefined);

/** `prefix: message.` without doubling a final period the message already has. */
function sentence(prefix: string, message: string | undefined): string {
  if (!message) return `${prefix}.`;
  return /[.!?]$/.test(message) ? `${prefix}: ${message}` : `${prefix}: ${message}.`;
}

/** Codes with a fixed meaning whatever their HTTP status (Studio, chats, generation pauses, key policies): the sentence
 *  an agent can act on. `said` is the server's own sentence when it sent one. */
const CODE_MESSAGES: Record<string, (d: Details, said: string | undefined, err: ApiError) => string> = {
  KEY_POLICY_FORBIDDEN: () =>
    'KEY_POLICY_FORBIDDEN: this API key belongs to a bot, community or partner integration (it has a key policy), ' +
    `and such keys cannot reach TIXI chats, Studio or wallet data. Use a personal API key from ${MINT}.`,
  RUN_IN_PROGRESS: (d) =>
    `RUN_IN_PROGRESS: this workflow already has a live run${d.runId ? ` (runId ${d.runId})` : ''}. Nothing was charged — ` +
    'follow it with check_run instead of starting another.',
  COST_ABOVE_MAX: (d) =>
    `COST_ABOVE_MAX: the quote ceiling${money(d.costUsd) ? ` (${money(d.costUsd)})` : ''} is above maxCostUsd` +
    `${money(d.maxCostUsd) ? ` (${money(d.maxCostUsd)})` : ''}. Nothing was charged — ask the user before raising maxCostUsd.`,
  FOLDER_GONE: (_d, said) =>
    `FOLDER_GONE: ${said ?? 'a box of this workflow uses a deleted collection (or the task watches one).'} Nothing was charged. The user picks ` +
    'another collection in the Studio editor (get_workflow → viewUrl); this server never edits a workflow. A Collection box ' +
    'can also take another collection through inputs.',
  TURN_IN_PROGRESS: () => 'TURN_IN_PROGRESS: TIXI is writing a reply in this chat. Nothing changed — try again when the reply is done.',
  STUDIO_PAUSED: (_d, said) => `STUDIO_PAUSED: ${said ?? 'Studio is paused for a short while.'} Nothing was charged — try again later, do not loop.`,
  ASSISTANT_DISABLED: () => 'ASSISTANT_DISABLED: TIXI is switched off on the server right now. Try again later.',
  GRAPH_EDIT_NOT_ALLOWED: (d) =>
    `GRAPH_EDIT_NOT_ALLOWED: workflows are edited only in the Studio editor${typeof d.field === 'string' ? ` (refused: ${d.field})` : ''}. Nothing was written.`,
  DB_UNAVAILABLE: (_d, said) => `DB_UNAVAILABLE: ${said ?? 'the server could not read this right now.'} Nothing changed — retry in a moment.`,
  UNSUPPORTED_FIELD: (d) =>
    `UNSUPPORTED_FIELD: the API never changes ${Array.isArray(d.fields) && d.fields.length ? d.fields.join(', ') : 'this field'}. Nothing was written.`,
  TASK_EXISTS: (d) => `TASK_EXISTS: this workflow already has a task${d.taskId ? ` (taskId ${d.taskId})` : ''} — change it with manage_task "update".`,
  NOT_ACTIVE: (d) => `NOT_ACTIVE: this run already ended${d.status ? ` (${d.status})` : ''}; nothing to stop.`,
  NOT_RESUMABLE: (_d, said) => `NOT_RESUMABLE: ${said ?? 'this run cannot be resumed.'} Nothing was charged.`,
  CHAT_TRASHED: () => 'CHAT_TRASHED: the chat is in the trash — restore it (manage_chat "restore") before filing it.',
  WORKFLOW_TRASHED: () => 'WORKFLOW_TRASHED: the workflow is in the trash — restore it (manage_workflow "restore") first. Nothing was charged.',
  STALE_REVISION: () => 'STALE_REVISION: the workflow was saved again since you read it. Nothing was charged — read it with get_workflow and retry.',
  CHAT_NOT_FOUND: () => 'CHAT_NOT_FOUND: no such chat on this account (or it was deleted).',
  WORKFLOW_NOT_FOUND: () => 'WORKFLOW_NOT_FOUND: no such workflow on this account (or it was deleted).',
  RUN_NOT_FOUND: () => 'RUN_NOT_FOUND: no such Studio run on this account.',
  SCHEDULE_NOT_FOUND: () => 'SCHEDULE_NOT_FOUND: no such Studio task on this account.',
  GENERATION_PAUSED: (_d, said) =>
    `GENERATION_PAUSED: ${said ?? 'generation is paused for a short maintenance.'} Nothing was charged or queued — try again in a few minutes, do not loop.`,
  KEY_POLICY_QUALITY: (d) =>
    `KEY_POLICY_QUALITY: this API key's policy caps the quality preset${typeof d.maxQuality === 'string' ? ` at ${d.maxQuality}` : ''} (see get_account → key). ` +
    'Nothing was charged — submit at or under the cap, or use a key without that policy.',
  KEY_POLICY_DURATION: (d) =>
    `KEY_POLICY_DURATION: this API key's policy caps the clip length${typeof d.maxVideoDurationSec === 'number' ? ` at ${d.maxVideoDurationSec} s` : ''} (see get_account → key). ` +
    'Nothing was charged — submit at or under the cap, or use a key without that policy.',
  KEY_POLICY_CHANNEL: (d) =>
    `KEY_POLICY_CHANNEL: this API key's policy does not reach the "${d.channel ?? 'next'}" model channel (see get_account → key.modelChannels). ` +
    'Nothing was charged — submit on the default model, or use a key without a channel policy.',
};

/** A missing opt-in area scope (`chats`, `studio`): scopes are fixed at mint, so the fix is a new key. */
function areaScopeMessage(err: ScopeError): string | undefined {
  const needed = (err.details.requiredScopes as unknown) ?? [err.requiredScope];
  const list = Array.isArray(needed) ? needed.filter((v): v is string => typeof v === 'string') : [];
  const has = Array.isArray(err.scopes) ? err.scopes : [];
  const area = list.includes('chats') ? 'chats' : list.includes('studio') ? 'studio' : undefined;
  if (!area) return undefined;
  const name = area === 'chats' ? 'TIXI chats' : 'Studio';
  const verbs = list.filter((s) => s !== area);
  const missing = list.filter((s) => !has.includes(s));
  return `${name} needs the opt-in "${area}" scope${verbs.length ? ` with "${verbs.join('" and "')}"` : ''}; this API key lacks ` +
    `"${missing.join('", "') || err.requiredScope}". Scopes are fixed when a key is minted: mint a new key with the ${name} ` +
    `scope${verbs.length ? ` and "${verbs.join('" / "')}"` : ''} at ${MINT}, put it in your MCP app, then retry.`;
}

function scopeMessage(err: ScopeError): string {
  const area = areaScopeMessage(err);
  if (area) return area;
  if (err.requiredScope === 'finance') {
    return 'Wallet data needs the opt-in "finance" scope, which this API key does not carry. Scopes are fixed when a ' +
      'key is minted: mint a key with the "finance" scope at 2dai.io → Dashboard → Integrations → API keys, put it in ' +
      'your MCP app, then retry.';
  }
  return `This API key lacks the scope this action needs${err.message ? ` (${err.message})` : ''}. Issue a key with the right scopes in Dashboard → Integrations.`;
}

function spendLimitMessage(err: SpendLimitError): string {
  const limit = typeof err.spendLimitUsd === 'number' ? err.spendLimitUsd.toFixed(2) : '?';
  if (typeof err.headroomUsd === 'number' && typeof err.costUsd === 'number') {
    return `KEY_SPEND_LIMIT_REACHED: this run's quote ($${err.costUsd.toFixed(2)}) is above what this API key may still spend ` +
      `($${err.headroomUsd.toFixed(2)} left of its $${limit} cap). Nothing was charged. Raise the cap in Dashboard → Integrations → API keys.`;
  }
  const spent = typeof err.spentUsd === 'number' ? err.spentUsd.toFixed(2) : '?';
  return `This API key's spend cap is reached ($${spent} of $${limit}). Raise it in Dashboard → Integrations → API keys.`;
}

function authMessage(err: AuthError): string {
  if (err.code === 'ACCOUNT_UNAVAILABLE') {
    return 'ACCOUNT_UNAVAILABLE: the API key is valid, but this 2DAI account cannot use the API — it is banned or deleted, ' +
      `its email is not validated, or it has never accepted the Terms of Use (${TERMS_URL}). ` +
      'Sign in at https://www.2dai.io to finish the account setup, then retry.';
  }
  return 'The API key was rejected. Check the API key your app sends (Authorization: Bearer or x-api-key on the hosted ' +
    'server, TWODAI_API_KEY for the local server) — it may be revoked or mistyped.';
}

/** The server names the first tier that opens the option and writes the sentence; nothing was charged. Servers ≥ 2.9.0
 *  also say which family / channel refused (`details.family`, `details.channel`). */
function tierMessage(err: TierError): string {
  const opens = err.requiredTierName ? ` It opens at ${err.requiredTierName}.` : '';
  const said = err.message ?? '';
  const next = /nothing was charged/i.test(said) ? ' Pick an allowed option from get_account.' : ' Nothing was charged — pick an allowed option from get_account.';
  const d = err.details as { family?: unknown; channel?: unknown };
  const param = d.family === 'video' ? 'videoModel' : d.family === 'image' ? 'imageModel' : undefined;
  const channelHint = d.channel === 'next' && param ? ` The default channel may be open to this tier: omit ${param}.` : '';
  return `Your tier does not include this option${said ? ` — ${said}` : '.'}${/\bopens? at\b/.test(said) ? '' : opens}${next}${channelHint} See Dashboard → Tiers.`;
}

/** A moderation refusal: the server's reason (never the prompt), the category, the refused references and the Terms
 *  of Use link, so the agent hands the user the why and the rules instead of a bare "blocked". */
function refusalMessage(err: NsfwRejectedError): string {
  const said = serverSentence(err);
  const reason = said ? said.replace(/\s*See the Terms of Use\.?\s*$/i, '') : 'Refused by the 2DAI content moderation.';
  const category = err.category ? ` Category: ${err.category}.` : '';
  const ids = err.blockedCreationIds ?? [];
  const refs = ids.length ? ` Refused reference${ids.length > 1 ? 's' : ''}: ${ids.join(', ')} — remove ${ids.length > 1 ? 'them' : 'it'} from the request (refCreationIds / inputCreationId).` : '';
  const softNsfw = /NSFW content is off/i.test(reason);
  const prompt = (err.details as { stage?: unknown }).stage === 'intent';
  const next = ids.length ? ''
    : !softNsfw ? ' Do not resubmit the same content; change the request.'
    : prompt ? ' Rephrase without adult content, or set allowNSFW: true if the account allows NSFW.'
    : ' Use another file, or turn NSFW on in the account settings on 2dai.io if the content is legitimate.';
  return `${err.code}: ${reason}${category}${refs} Nothing was charged.${next} ` +
    `Terms of Use: ${err.termsUrl ?? TERMS_URL} — give the user this reason and link.`;
}

function notFoundMessage(err: NotFoundError): string {
  const missing = (err.details as Details).missingCreationIds;
  if (Array.isArray(missing) && missing.length > 0) {
    return `CREATION_NOT_FOUND: reference${missing.length > 1 ? 's' : ''} ${missing.join(', ')} cannot be used — unknown, in the trash, deleted, or not visible to this account. Nothing was charged; restore the creation (organise_creation "restore") or drop it from the references.`;
  }
  return 'Not found — the creation, folder or queue id does not exist on this account (or was deleted).';
}

/** Current servers send a readable outcome ("…You weren't charged…"); older ones an internal `CODE: detail` string or nothing. */
function generationFailedMessage(err: GenerationFailedError): string {
  const outcomeMessage = (err as { errorMessage?: string }).errorMessage;
  if (outcomeMessage) return outcomeMessage;
  const msg = err.message ?? '';
  const readable = msg.length > 0 && !/^Generation \w+$/.test(msg) && !/^[A-Z][A-Z0-9_]{2,}(:|$)/.test(msg);
  if (readable) return msg;
  return `The generation failed server-side${msg && !/^Generation \w+$/.test(msg) ? `: ${msg}` : ''}. Nothing was charged; try again.`;
}

function fileTooLargeMessage(d: Details): string {
  const maxMb = typeof d.maxBytes === 'number' ? (d.maxBytes / 1024 / 1024).toFixed(0) : null;
  const actualMb = typeof d.actualBytes === 'number' ? (d.actualBytes / 1024 / 1024).toFixed(1) : null;
  if (maxMb && actualMb) return `Upload rejected — file is ${actualMb} MB but this account caps uploads at ${maxMb} MB.`;
  if (maxMb) return `Upload rejected — this account caps uploads at ${maxMb} MB.`;
  return 'Upload rejected — file exceeds this account\'s size cap.';
}

function notInTrashMessage(said: string | undefined, action: string | undefined): string {
  if (action === 'restore' || action === 'batch-restore') {
    return `NOT_IN_TRASH: ${(said ?? 'it is not in the trash').replace(/[.\s]+$/, '')} — nothing to restore; nothing changed.`;
  }
  if (action === 'delete') {
    return `NOT_IN_TRASH: ${said ?? 'permanent delete only works on an item in the trash.'} Nothing was deleted. Trash it first ` +
      '(action "trash"), then delete — only if the user asked for a permanent delete.';
  }
  return `NOT_IN_TRASH: ${said ?? 'the item is not in the trash.'} Nothing changed.`;
}

/** A 4xx refusal (ValidationError): the codes the tools can hit, else the server's message. */
function validationMessage(err: ValidationError, context: ErrorContext): string {
  const d = (err.details ?? {}) as Details;
  const said = serverSentence(err);
  switch (err.code) {
    case 'DUPLICATE_IN_FOLDER':
      return 'That image is already in the target folder.';
    case 'IDEMPOTENT_RETRY':
      return 'This exact generation was just submitted — it was not charged twice. Use list_creations or check_generation to find the original.';
    case 'PROMPT_TOO_LONG': {
      const max = typeof d.max === 'number' ? d.max : undefined;
      const next = d.next && typeof d.next.max === 'number' ? ` ${d.next.tier} raises it to ${d.next.max}.` : '';
      return `The prompt is longer than this account accepts${max ? ` (${max} characters on tier ${d.tier ?? '?'})` : ''}. Nothing was charged. Shorten the prompt (and negativePrompt) to fit.${next}`;
    }
    case 'INVALID_PROMPT':
      return 'The prompt was refused: it is empty or longer than this server accepts. Nothing was charged. Call get_account for recommendation.promptMaxChars and shorten the prompt (and negativePrompt) to fit.';
    case 'NOT_IN_TRASH':
      return notInTrashMessage(said, context.action);
    case 'NSFW_NOT_PUBLISHABLE':
      return 'This creation is content-rated (Near-nude or above) and cannot be made public. It stays in the owner\'s private drive, masked until they reveal it.';
    case 'UPLOADED_NOT_PUBLISHABLE':
      return 'Raw uploads cannot be published — only the account\'s own AI generations can go public.';
    case 'CREATION_IN_TRASH':
      return 'This creation is in the trash — restore it before publishing.';
    case 'CLONE_NOT_PUBLISHABLE':
      return `CLONE_NOT_PUBLISHABLE: ${said ?? 'A copy of a creation that is not yours cannot be made public.'} It stays in the drive, private; nothing changed.`;
    case 'INVALID_AUDIO_REF':
      return 'INVALID_AUDIO_REF: audioCreationId must be an audio creation of this account — an MP3 stored with upload_audio, not an image or a clip. Nothing was charged.';
    case 'IMAGE_MODEL_UNAVAILABLE':
    case 'VIDEO_MODEL_UNAVAILABLE': {
      const kind = err.code === 'VIDEO_MODEL_UNAVAILABLE' ? 'video' : 'image';
      return said ? `${err.code}: ${said} Nothing was charged.`
        : `${err.code}: that ${kind} channel is closed. Nothing was charged — submit again without ${kind}Model (get_account → platform.engines lists the open channels).`;
    }
    case 'INVALID_DURATION': {
      const list = Array.isArray(d.allowed) && d.allowed.length ? ` This channel renders ${d.allowed.join(', ')} s.` : '';
      return `INVALID_DURATION: that clip length is not offered on this channel.${list} Nothing was charged — pick an unlocked length from get_account → videoDurations.`;
    }
    case 'TOO_MANY_REFS':
      return `TOO_MANY_REFS: this tool takes at most ${d.max ?? '?'} references here (got ${d.got ?? '?'}). Nothing was charged — drop references to fit (get_account → platform.engines.<video|image>.<channel>.maxRefCreationIds gives the cap of each channel).`;
    case 'AUDIO_REF_NEXT_ONLY':
      return `AUDIO_REF_NEXT_ONLY: ${said ?? 'the engine behind this video channel renders no sound, so it takes no audio reference.'}` +
        ' Nothing was charged — drop audioCreationId, or use a channel whose engine renders sound (get_account → platform.engines).';
    case 'AUDIO_TOO_LONG':
      return `AUDIO_TOO_LONG: the audio file is longer than this platform accepts${typeof d.maxSeconds === 'number' ? ` (${d.maxSeconds} s max)` : ''}. Trim it and upload again.`;
    case 'FILE_TOO_LARGE':
      return fileTooLargeMessage(d);
  }
  return sentence('Invalid request', err.message);
}

/** A watermarked download the file store could not stamp right now (503 + Retry-After): `WATERMARK_BUSY` from SDK 3.8.3,
 *  the store's own sentence (« Video / Image watermark failed, retry shortly ») as the code with an older SDK. */
function isWatermarkBusy(err: ApiError): boolean {
  return err.code === 'WATERMARK_BUSY' || /^(video|image) watermark failed\b/i.test(err.code);
}

function watermarkBusyMessage(err: ApiError): string {
  const d = (err.details ?? {}) as Details;
  const wait = [d.retryAfterS, d.details?.retryAfterS].find((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  return `${err.code === 'WATERMARK_BUSY' ? 'WATERMARK_BUSY: the' : 'The'} watermark could not be applied to this file right now ` +
    '(HTTP 503; a watermarked file is never served without it). The creation is fine and nothing was charged — wait about ' +
    `${Math.round(wait ?? 10)} s (Retry-After) and fetch it again, without looping.`;
}

/** Turns an SDK error into one sentence the model can both relay and act on.
 *  Every tool returns these as `isError: true` results rather than throwing —
 *  an exception escaping a handler tears down the stdio connection and the host
 *  reports "server crashed" instead of showing the reason. */
export function describeError(err: unknown, context: ErrorContext = {}): string {
  if (!(err instanceof ApiError)) return err instanceof Error ? err.message : String(err);
  if (isWatermarkBusy(err)) return watermarkBusyMessage(err);
  if (Object.prototype.hasOwnProperty.call(CODE_MESSAGES, err.code)) {
    return CODE_MESSAGES[err.code]!((err.details ?? {}) as Details, serverSentence(err), err);
  }
  if (err instanceof InsufficientCreditError) {
    return `Out of credit${typeof err.deficitUsd === 'number' ? ` (short $${err.deficitUsd.toFixed(2)})` : ''}. Top up at https://2dai.io → Dashboard → Credit.`;
  }
  if (err instanceof SpendLimitError) return spendLimitMessage(err);
  if (err instanceof ScopeError) return scopeMessage(err);
  if (err instanceof AuthError) return authMessage(err);
  if (err instanceof NsfwRejectedError) return refusalMessage(err);
  if (err instanceof TierError) return tierMessage(err);
  if (err instanceof QueueLimitError) return 'Too many generations already running on this account. Wait for one to finish, or poll with check_generation.';
  if (err instanceof RateLimitError) return 'Rate limited. Wait a few seconds before retrying.';
  if (err instanceof NotFoundError) return notFoundMessage(err);
  if (err instanceof GenerationFailedError) return generationFailedMessage(err);
  if (err instanceof TimeoutError) return 'Timed out waiting for the generation. It is probably still running — call check_generation with the queueId.';
  if (err instanceof ValidationError) return validationMessage(err, context);
  return sentence(`2DAI API error${err.code ? ` [${err.code}]` : ''}`, err.message);
}
