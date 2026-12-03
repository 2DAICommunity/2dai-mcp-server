import {
  ApiError, AuthError, ScopeError, InsufficientCreditError, SpendLimitError,
  TierError, NsfwRejectedError, QueueLimitError, NotFoundError, RateLimitError,
  ValidationError, GenerationFailedError, TimeoutError,
} from '2dai-cloud-sdk';

const MINT = '2dai.io → Dashboard → Integrations → API keys';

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

/** Codes the Studio / chats routes send, with the sentence an agent can act on. */
function studioOrChatsMessage(err: ApiError): string | undefined {
  const d = (err.details ?? {}) as Record<string, any>;
  const said = typeof d.message === 'string' && d.message.trim() ? d.message.trim() : undefined;
  switch (err.code) {
    case 'KEY_POLICY_FORBIDDEN':
      return 'KEY_POLICY_FORBIDDEN: this API key belongs to a bot, community or partner integration (it has a key policy), ' +
        `and such keys cannot reach TIXI chats, Studio or wallet data. Use a personal API key from ${MINT}.`;
    case 'RUN_IN_PROGRESS':
      return `RUN_IN_PROGRESS: this workflow already has a live run${d.runId ? ` (runId ${d.runId})` : ''}. Nothing was charged — ` +
        'follow it with check_run instead of starting another.';
    case 'COST_ABOVE_MAX':
      return `COST_ABOVE_MAX: the quote ceiling${typeof d.costUsd === 'number' ? ` ($${d.costUsd.toFixed(2)})` : ''} is above maxCostUsd` +
        `${typeof d.maxCostUsd === 'number' ? ` ($${d.maxCostUsd.toFixed(2)})` : ''}. Nothing was charged — ask the user before raising maxCostUsd.`;
    case 'FOLDER_GONE':
      return `FOLDER_GONE: ${said ?? 'a box of this workflow files into a deleted collection.'} Nothing was charged. The user picks ` +
        'another collection in the Studio editor (get_workflow → viewUrl); this server never edits a workflow. A Folder input box ' +
        'can also take another collection through inputs.';
    case 'TURN_IN_PROGRESS':
      return 'TURN_IN_PROGRESS: TIXI is writing a reply in this chat. Nothing changed — try again when the reply is done.';
    case 'STUDIO_PAUSED':
      return `STUDIO_PAUSED: ${said ?? 'Studio is paused for a short while.'} Nothing was charged — try again later, do not loop.`;
    case 'ASSISTANT_DISABLED':
      return 'ASSISTANT_DISABLED: TIXI is switched off on the server right now. Try again later.';
    case 'GRAPH_EDIT_NOT_ALLOWED':
      return `GRAPH_EDIT_NOT_ALLOWED: workflows are edited only in the Studio editor${typeof d.field === 'string' ? ` (refused: ${d.field})` : ''}. Nothing was written.`;
    case 'DB_UNAVAILABLE':
      return `DB_UNAVAILABLE: ${said ?? 'the server could not read this right now.'} Nothing changed — retry in a moment.`;
    case 'UNSUPPORTED_FIELD':
      return `UNSUPPORTED_FIELD: the API never changes ${Array.isArray(d.fields) && d.fields.length ? d.fields.join(', ') : 'this field'}. Nothing was written.`;
    case 'TASK_EXISTS':
      return `TASK_EXISTS: this workflow already has a task${d.taskId ? ` (taskId ${d.taskId})` : ''} — change it with manage_task "update".`;
    case 'NOT_ACTIVE':
      return `NOT_ACTIVE: this run already ended${d.status ? ` (${d.status})` : ''}; nothing to stop.`;
    case 'NOT_RESUMABLE':
      return `NOT_RESUMABLE: ${said ?? 'this run cannot be resumed.'} Nothing was charged.`;
    case 'CHAT_TRASHED':
      return 'CHAT_TRASHED: the chat is in the trash — restore it (manage_chat "restore") before filing it.';
    case 'WORKFLOW_TRASHED':
      return 'WORKFLOW_TRASHED: the workflow is in the trash — restore it (manage_workflow "restore") first. Nothing was charged.';
    case 'STALE_REVISION':
      return 'STALE_REVISION: the workflow was saved again since you read it. Nothing was charged — read it with get_workflow and retry.';
    case 'CHAT_NOT_FOUND':
      return 'CHAT_NOT_FOUND: no such chat on this account (or it was deleted).';
    case 'WORKFLOW_NOT_FOUND':
      return 'WORKFLOW_NOT_FOUND: no such workflow on this account (or it was deleted).';
    case 'RUN_NOT_FOUND':
      return 'RUN_NOT_FOUND: no such Studio run on this account.';
    case 'SCHEDULE_NOT_FOUND':
      return 'SCHEDULE_NOT_FOUND: no such Studio task on this account.';
  }
  return undefined;
}

/** The 2DAI Terms of Use: every moderation refusal points at it (the server sends it as `termsUrl`). */
export const TERMS_URL = 'https://www.2dai.io/terms';

/** Turns an SDK error into one sentence the model can both relay and act on.
 *  Every tool returns these as `isError: true` results rather than throwing —
 *  an exception escaping a handler tears down the stdio connection and the host
 *  reports "server crashed" instead of showing the reason. */
/** What the tool was doing when it failed, for the codes whose advice depends on it (`NOT_IN_TRASH`). */
export interface ErrorContext {
  action?: string;
}

export function describeError(err: unknown, context: ErrorContext = {}): string {
  if (err instanceof ApiError) {
    const own = studioOrChatsMessage(err);
    if (own) return own;
  }
  if (err instanceof InsufficientCreditError) {
    const short = typeof err.deficitUsd === 'number' ? ` (short $${err.deficitUsd.toFixed(2)})` : '';
    return `Out of credit${short}. Top up at https://2dai.io → Dashboard → Credit.`;
  }
  if (err instanceof SpendLimitError) {
    const spent = typeof err.spentUsd === 'number' ? err.spentUsd.toFixed(2) : '?';
    const limit = typeof err.spendLimitUsd === 'number' ? err.spendLimitUsd.toFixed(2) : '?';
    if (typeof err.headroomUsd === 'number' && typeof err.costUsd === 'number') {
      return `KEY_SPEND_LIMIT_REACHED: this run's quote ($${err.costUsd.toFixed(2)}) is above what this API key may still spend ` +
        `($${err.headroomUsd.toFixed(2)} left of its $${limit} cap). Nothing was charged. Raise the cap in Dashboard → Integrations → API keys.`;
    }
    return `This API key's spend cap is reached ($${spent} of $${limit}). Raise it in Dashboard → Integrations → API keys.`;
  }
  if (err instanceof ScopeError) {
    const area = areaScopeMessage(err);
    if (area) return area;
    if (err.requiredScope === 'finance') {
      return 'Wallet data needs the opt-in "finance" scope, which this API key does not carry. Scopes are fixed when a ' +
        'key is minted: mint a key with the "finance" scope at 2dai.io → Dashboard → Integrations → API keys, put it in ' +
        'your MCP app, then retry.';
    }
    return `This API key lacks the scope this action needs${err.message ? ` (${err.message})` : ''}. Issue a key with the right scopes in Dashboard → Integrations.`;
  }
  if (err instanceof AuthError) {
    if (err.code === 'ACCOUNT_UNAVAILABLE') {
      return 'ACCOUNT_UNAVAILABLE: the API key is valid, but this 2DAI account cannot use the API — it is banned or deleted, ' +
        `its email is not validated, or it has never accepted the Terms of Use (${TERMS_URL}). ` +
        'Sign in at https://www.2dai.io to finish the account setup, then retry.';
    }
    return 'The API key was rejected. Check the API key your app sends (Authorization: Bearer or x-api-key on the hosted ' +
      'server, TWODAI_API_KEY for the local server) — it may be revoked or mistyped.';
  }
  if (err instanceof NsfwRejectedError) return describeRefusal(err);
  if (err instanceof TierError) {
    // The server names the first tier that opens the option and writes the sentence; nothing was charged.
    const opens = err.requiredTierName ? ` It opens at ${err.requiredTierName}.` : '';
    const said = err.message ?? '';
    const next = /nothing was charged/i.test(said) ? ' Pick an allowed option from get_account.' : ' Nothing was charged — pick an allowed option from get_account.';
    // Servers ≥ 2.9.0 say which family / channel refused (`details.family`, `details.channel`).
    const d = (err as { details?: { family?: unknown; channel?: unknown } }).details ?? {};
    const param = d.family === 'video' ? 'videoModel' : d.family === 'image' ? 'imageModel' : undefined;
    const channelHint = d.channel === 'next' && param ? ` The default channel may be open to this tier: omit ${param}.` : '';
    return `Your tier does not include this option${said ? ` — ${said}` : '.'}${/\bopens? at\b/.test(said) ? '' : opens}${next}${channelHint} See Dashboard → Tiers.`;
  }
  if (err instanceof QueueLimitError) {
    return 'Too many generations already running on this account. Wait for one to finish, or poll with check_generation.';
  }
  if (err instanceof RateLimitError) {
    return 'Rate limited. Wait a few seconds before retrying.';
  }
  if (err instanceof NotFoundError) {
    const missing = (err as any).details?.missingCreationIds;
    if (Array.isArray(missing) && missing.length > 0) {
      return `CREATION_NOT_FOUND: reference${missing.length > 1 ? 's' : ''} ${missing.join(', ')} cannot be used — unknown, in the trash, deleted, or not visible to this account. Nothing was charged; restore the creation (organise_creation "restore") or drop it from the references.`;
    }
    return 'Not found — the creation, folder or queue id does not exist on this account (or was deleted).';
  }
  if (err instanceof GenerationFailedError) {
    // Current servers send a readable outcome ("…You weren't charged…"); older ones send an
    // internal `CODE: detail` string or nothing.
    const outcomeMessage = (err as { errorMessage?: string }).errorMessage;
    if (outcomeMessage) return outcomeMessage;
    const msg = err.message ?? '';
    const readable = msg.length > 0 && !/^Generation \w+$/.test(msg) && !/^[A-Z][A-Z0-9_]{2,}(:|$)/.test(msg);
    if (readable) return msg;
    return `The generation failed server-side${msg && !/^Generation \w+$/.test(msg) ? `: ${msg}` : ''}. Nothing was charged; try again.`;
  }
  if (err instanceof TimeoutError) {
    return 'Timed out waiting for the generation. It is probably still running — call check_generation with the queueId.';
  }
  if (err instanceof ValidationError) {
    if (err.code === 'DUPLICATE_IN_FOLDER') return 'That image is already in the target folder.';
    if (err.code === 'IDEMPOTENT_RETRY') {
      return 'This exact generation was just submitted — it was not charged twice. Use list_creations or check_generation to find the original.';
    }
    if (err.code === 'PROMPT_TOO_LONG') {
      const d = (err as any).details ?? {};
      const max = typeof d.max === 'number' ? d.max : undefined;
      const next = d.next && typeof d.next.max === 'number' ? ` ${d.next.tier} raises it to ${d.next.max}.` : '';
      return `The prompt is longer than this account accepts${max ? ` (${max} characters on tier ${d.tier ?? '?'})` : ''}. Nothing was charged. Shorten the prompt (and negativePrompt) to fit.${next}`;
    }
    if (err.code === 'INVALID_PROMPT') {
      return 'The prompt was refused: it is empty or longer than this server accepts. Nothing was charged. Call get_account for recommendation.promptMaxChars and shorten the prompt (and negativePrompt) to fit.';
    }
    if (err.code === 'NOT_IN_TRASH') {
      const said = serverSentence(err);
      if (context.action === 'restore' || context.action === 'batch-restore') {
        return `NOT_IN_TRASH: ${(said ?? 'it is not in the trash').replace(/[.\s]+$/, '')} — nothing to restore; nothing changed.`;
      }
      if (context.action === 'delete') {
        return `NOT_IN_TRASH: ${said ?? 'permanent delete only works on an item in the trash.'} Nothing was deleted. Trash it first ` +
          '(action "trash"), then delete — only if the user asked for a permanent delete.';
      }
      return `NOT_IN_TRASH: ${said ?? 'the item is not in the trash.'} Nothing changed.`;
    }
    if (err.code === 'NSFW_NOT_PUBLISHABLE') {
      return 'This creation is content-rated (Near-nude or above) and cannot be made public. It stays in the owner\'s private drive, masked until they reveal it.';
    }
    if (err.code === 'UPLOADED_NOT_PUBLISHABLE') {
      return 'Raw uploads cannot be published — only the account\'s own AI generations can go public.';
    }
    if (err.code === 'CREATION_IN_TRASH') {
      return 'This creation is in the trash — restore it before publishing.';
    }
    if (err.code === 'INVALID_AUDIO_REF') {
      return 'INVALID_AUDIO_REF: audioCreationId must be an audio creation of this account — an MP3 stored with upload_audio, not an image or a clip. Nothing was charged.';
    }
    if (err.code === 'IMAGE_MODEL_UNAVAILABLE' || err.code === 'VIDEO_MODEL_UNAVAILABLE') {
      const kind = err.code === 'VIDEO_MODEL_UNAVAILABLE' ? 'video' : 'image';
      const said = serverSentence(err);
      return said ? `${err.code}: ${said} Nothing was charged.`
        : `${err.code}: that ${kind} channel is closed. Nothing was charged — submit again without ${kind}Model (get_account → platform.engines lists the open channels).`;
    }
    if (err.code === 'INVALID_DURATION') {
      const allowed = (err as any).details?.allowed;
      const list = Array.isArray(allowed) && allowed.length ? ` This channel renders ${allowed.join(', ')} s.` : '';
      return `INVALID_DURATION: that clip length is not offered on this channel.${list} Nothing was charged — pick an unlocked length from get_account → videoDurations.`;
    }
    if (err.code === 'TOO_MANY_REFS') {
      const d = (err as any).details ?? {};
      return `TOO_MANY_REFS: this tool takes at most ${d.max ?? '?'} references here (got ${d.got ?? '?'}). Nothing was charged — drop references to fit (get_account → platform.engines.<video|image>.<channel>.maxRefCreationIds gives the cap of each channel).`;
    }
    if (err.code === 'AUDIO_REF_NEXT_ONLY') {
      return `AUDIO_REF_NEXT_ONLY: ${serverSentence(err) ?? 'the engine behind this video channel renders no sound, so it takes no audio reference.'}` +
        ' Nothing was charged — drop audioCreationId, or use a channel whose engine renders sound (get_account → platform.engines).';
    }
    if (err.code === 'AUDIO_TOO_LONG') {
      const max = (err as any).details?.maxSeconds;
      return `AUDIO_TOO_LONG: the audio file is longer than this platform accepts${typeof max === 'number' ? ` (${max} s max)` : ''}. Trim it and upload again.`;
    }
    if (err.code === 'FILE_TOO_LARGE') {
      // Preserve the crisp "your file was X, cap is Y" message the local
      // pre-check used to emit before the cap was bumped to 100 MB (the
      // Founder ceiling) — otherwise a lower-tier account gets a generic
      // "Invalid request" and the agent can only guess how much to shrink.
      const d = (err as any).details ?? {};
      const maxMb = typeof d.maxBytes === 'number' ? (d.maxBytes / 1024 / 1024).toFixed(0) : null;
      const actualMb = typeof d.actualBytes === 'number' ? (d.actualBytes / 1024 / 1024).toFixed(1) : null;
      if (maxMb && actualMb) {
        return `Upload rejected — file is ${actualMb} MB but this account caps uploads at ${maxMb} MB.`;
      }
      if (maxMb) {
        return `Upload rejected — this account caps uploads at ${maxMb} MB.`;
      }
      return 'Upload rejected — file exceeds this account\'s size cap.';
    }
    return `Invalid request${err.message ? `: ${err.message}` : ''}.`;
  }
  if (err instanceof ApiError && err.code === 'GENERATION_PAUSED') {
    return `GENERATION_PAUSED: ${serverSentence(err) ?? 'generation is paused for a short maintenance.'} Nothing was charged or queued — try again in a few minutes, do not loop.`;
  }
  if (err instanceof ApiError && (err.code === 'KEY_POLICY_QUALITY' || err.code === 'KEY_POLICY_DURATION')) {
    const d = (err.details ?? {}) as { maxQuality?: unknown; maxVideoDurationSec?: unknown };
    const cap = err.code === 'KEY_POLICY_QUALITY'
      ? (typeof d.maxQuality === 'string' ? ` at ${d.maxQuality}` : '')
      : (typeof d.maxVideoDurationSec === 'number' ? ` at ${d.maxVideoDurationSec} s` : '');
    const what = err.code === 'KEY_POLICY_QUALITY' ? 'quality preset' : 'clip length';
    return `${err.code}: this API key's policy caps the ${what}${cap} (see get_account → key). Nothing was charged — submit at or under the cap, or use a key without that policy.`;
  }
  if (err instanceof ApiError && err.code === 'KEY_POLICY_CHANNEL') {
    const ch = (err as any).details?.channel;
    return `KEY_POLICY_CHANNEL: this API key's policy does not reach the "${ch ?? 'next'}" model channel (see get_account → key.modelChannels). Nothing was charged — submit on the default model, or use a key without a channel policy.`;
  }
  if (err instanceof ApiError) {
    return `2DAI API error${err.code ? ` [${err.code}]` : ''}${err.message ? `: ${err.message}` : ''}.`;
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

/** A moderation refusal: the server's reason (never the prompt), the category, the refused references and the Terms
 *  of Use link, so the agent hands the user the why and the rules instead of a bare "blocked". */
function describeRefusal(err: NsfwRejectedError): string {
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

/** The server's own sentence for a code (it says what to send instead), or undefined when the SDK only had its fallback. */
function serverSentence(err: ApiError): string | undefined {
  const m = (err.details as { message?: unknown } | undefined)?.message;
  return typeof m === 'string' && m.trim() ? m.trim() : undefined;
}
