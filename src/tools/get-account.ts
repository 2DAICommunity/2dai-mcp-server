import type { Account, PlatformLinks, StudioAccount, VideoDurationOption } from '2dai-cloud-sdk';
import type { RegisterTool } from './types.js';
import { noArgsHandler, ok } from '../result.js';
import { TERMS_URL } from '../errors.js';
import {
  channelEngine, channelFacts, describeEngine, engineFacts, engineFamilies, type ChannelFacts, type QualityPreset,
} from './engine-labels.js';

type Kind = 'video' | 'image';
/** `/v1/me → styles` (server 2.16.1+): the style ids a generation accepts, with their names. */
export type StyleRow = { id: string; name: string; description?: string };
export type AccountStyles = { image?: StyleRow[]; video?: StyleRow[] };
const stylesOf = (me: Account): AccountStyles | undefined => {
  const s = (me as Account & { styles?: unknown }).styles;
  return s && typeof s === 'object' ? (s as AccountStyles) : undefined;
};

/** "Styles: images raw (Raw), realistic (Realistic)…; video …. Pass the id as style, or "auto"." — '' on an older server. */
export function stylesLine(styles: AccountStyles | undefined): string {
  const list = (rows: StyleRow[] | undefined) => (Array.isArray(rows) ? rows : []).filter(r => r && typeof r.id === 'string').map(r => `${r.id} (${r.name})`).join(', ');
  const image = list(styles?.image), video = list(styles?.video);
  if (!image && !video) return '';
  return `Styles — images: ${image || 'none'}; video: ${video || 'none'}. Pass the id as style, or "auto" to let the server pick one from the prompt. `;
}
type Ch = 'default' | 'next';
type Engine = { id: string; label: string };
const PARAM: Record<Kind, string> = { video: 'videoModel', image: 'imageModel' };

/** The best preset open to the account, at most the platform's recommended one, and the highest one open. */
export function pickPreset(list: QualityPreset[] | undefined): { pick?: string; recommended?: string; top?: string } {
  if (!list?.length) return {};
  const rec = list.find(q => q.recommended);
  const allowed = list.filter(q => q.allowed);
  const top = allowed[allowed.length - 1]?.id;
  if (!top) return { recommended: rec?.id };
  if (!rec || rec.allowed) return { pick: rec?.id ?? top, recommended: rec?.id, top };
  const recAt = list.indexOf(rec);
  const below = allowed.filter(q => list.indexOf(q) < recAt);
  return { pick: (below[below.length - 1] ?? allowed[0])?.id, recommended: rec.id, top };
}

function presetAdvice(list: QualityPreset[] | undefined, lengthSuffix = '', keyCapped = false): string | undefined {
  const { pick, recommended, top } = pickPreset(list);
  if (!pick) return undefined;
  const scope = keyCapped ? 'this tier and key' : 'this tier';
  const why = pick === recommended ? 'the platform\'s everyday pick' : recommended
    ? `the best preset open to ${scope} (the platform pick, ${recommended}, is locked)` : `the highest preset open to ${scope}`;
  return `${pick}${lengthSuffix} — ${why}` + (top && top !== pick ? `; ${top} — the highest preset open to this account` : '');
}

/** The links sentence of get_account: the Terms of Use always, then the privacy policy, the website and every
 *  community network when the server sends `links`. */
export function linksLine(links: PlatformLinks | undefined): string {
  const terms = links?.terms || TERMS_URL;
  if (!links) return `Terms of Use: ${terms}.`;
  const socials = (links.socials ?? []).filter(s => s && s.url).map(s => `${s.name} ${s.url}`);
  return `Terms of Use: ${terms}; privacy policy: ${links.privacy}; website: ${links.website}.` +
    (socials.length ? ` 2DAI community: ${socials.join(' · ')}.` : '');
}

/** What /v1/me says about each channel, resolved once. Servers ≥ 2.9.0 describe each channel in `channels` (same
 *  arrays as the flat keys); older ones only send the flat keys, read as the fallback. */
interface View {
  me: Account;
  engine: (kind: Kind, ch: Ch) => Engine | undefined;
  facts: (kind: Kind, ch: Ch) => ChannelFacts | undefined;
  presets: { image?: QualityPreset[]; imageNext?: QualityPreset[]; video?: QualityPreset[]; videoNext?: QualityPreset[] };
  durations: { default?: VideoDurationOption[]; defaultValue?: number; next?: VideoDurationOption[]; nextValue?: number };
  videoAllowed?: boolean;
  imageNextAllowed?: boolean;
  /** The key's policy lets it submit on the `next` channel. */
  keyReachesNext: boolean;
  /** A key policy caps the image / video preset (a preset above it is locked by the key, not the tier). */
  imageCapped: boolean;
  videoCapped: boolean;
}

function viewOf(me: Account): View {
  const engine = (kind: Kind, ch: Ch) => channelEngine(kind, ch, me.modelLabels, me.modelChannels, me.channels);
  const facts = (kind: Kind, ch: Ch) => channelFacts(kind, ch, me.channels);
  const fv = { default: facts('video', 'default'), next: facts('video', 'next') };
  const fi = { default: facts('image', 'default'), next: facts('image', 'next') };
  return {
    me,
    engine,
    facts,
    presets: {
      image: fi.default?.qualities ?? me.qualities?.image,
      imageNext: fi.next?.qualities ?? me.qualities?.imageNext,
      video: fv.default?.qualities ?? me.qualities?.video,
      videoNext: fv.next?.qualities ?? me.qualities?.videoNext,
    },
    durations: {
      default: fv.default?.durations ?? me.videoDurations,
      defaultValue: fv.default?.defaultDuration ?? me.defaultVideoDuration,
      next: fv.next?.durations ?? me.videoDurationsNext,
      nextValue: fv.next?.defaultDuration ?? me.defaultVideoDurationNext,
    },
    videoAllowed: fv.default && typeof fv.default.allowed === 'boolean' ? fv.default.allowed : me.canUseVideo,
    imageNextAllowed: fi.next && typeof fi.next.allowed === 'boolean' ? fi.next.allowed : me.canUseImageNext,
    keyReachesNext: !Array.isArray(me.key.modelChannels) || me.key.modelChannels.includes('next'),
    imageCapped: typeof me.key.maxQuality === 'string' && !!me.key.maxQuality,
    videoCapped: typeof me.key.maxVideoQuality === 'string' && !!me.key.maxVideoQuality,
  };
}

/** The `next` channel of a kind: closed, an alias of the default engine (switch window), or a distinct engine. */
function nextState(v: View, kind: Kind): 'closed' | 'same' | 'distinct' {
  const n = v.engine(kind, 'next');
  if (!n) return 'closed';
  return v.engine(kind, 'default')?.id === n.id ? 'same' : 'distinct';
}

function presetList(list: QualityPreset[] | undefined, keyCapped: boolean, baseFps?: number): string {
  if (!list?.length) return '';
  const fps = (q: QualityPreset & { outputFps?: number }) => (typeof q.outputFps === 'number' && q.outputFps > 0 && q.outputFps !== baseFps ? ` (${q.outputFps} fps)` : '');
  const allowed = list.filter(q => q.allowed).map(q => q.id + (q.recommended ? ' (recommended)' : '') + fps(q));
  const locked = list.filter(q => !q.allowed).map(q => q.id);
  return `presets ${allowed.length ? allowed.join(', ') : 'none'}` +
    (locked.length ? ` — locked on this tier${keyCapped ? ' or by this key\'s policy' : ''}: ${locked.join(', ')}` : '');
}

function durationList(list: VideoDurationOption[] | undefined, fallback: number | undefined): string {
  if (!list?.length) return '';
  return 'lengths ' + list.map(d => `${d.label}${d.recommended ? ' (recommended)' : ''}${d.locked ? ' (locked)' : ''}`).join(', ') +
    (fallback ? `; default ${fallback}s` : '');
}

/** "Key "x" has scopes [..]; $1.25 of $20.00 spent on this key. This key's policy caps …" */
function keyLines(me: Account): string {
  const cap = me.key.spendLimitUsd;
  const capLine = cap === null ? 'no cap on this key' : `$${me.key.spentUsd.toFixed(2)} of $${cap.toFixed(2)} spent on this key`;
  const k = me.key;
  const ceilings = [
    typeof k.maxQuality === 'string' && k.maxQuality ? `quality at ${k.maxQuality}` : '',
    typeof k.maxVideoQuality === 'string' && k.maxVideoQuality ? `video quality at ${k.maxVideoQuality}` : '',
    typeof k.maxVideoDurationSec === 'number' && Number.isFinite(k.maxVideoDurationSec) ? `clips at ${k.maxVideoDurationSec} s` : '',
  ].filter(Boolean);
  return `Key "${k.label}" has scopes [${k.scopes.join(', ')}]; ${capLine}. ` + (ceilings.length
    ? `This key's policy caps ${ceilings.join(', ')} — above that a submit answers 403 KEY_POLICY_QUALITY / KEY_POLICY_DURATION, uncharged. `
    : '');
}

/** "Images (generate_image, default channel — Gen8.2 — …)" */
function head(v: View, kind: Kind, tool: string): string {
  const e = v.engine(kind, 'default');
  return `${kind === 'video' ? 'Video' : 'Images'} (${tool}, default channel${e ? ` — ${describeEngine(kind, e, v.facts(kind, 'default'))}` : ''})`;
}

function nextSummary(v: View, kind: Kind): string {
  const state = nextState(v, kind);
  const n = v.engine(kind, 'next');
  if (state === 'closed') return `${PARAM[kind]} "next" is closed (kept for the next engine): omit ${PARAM[kind]}.`;
  if (state === 'same') return `${PARAM[kind]} "next" serves the same engine (${n!.label}) as the default channel until it closes: omit ${PARAM[kind]}.`;
  return `${PARAM[kind]} "next" — ${describeEngine(kind, n!, v.facts(kind, 'next'))}.`;
}

const POLICY_STOPS_AT_DEFAULT = 'It is closed to this API key: its policy stops at the default channel (403 KEY_POLICY_CHANNEL at submit). ';

function imageLines(v: View): string {
  const main = `${head(v, 'image', 'generate_image')}: ${presetList(v.presets.image, v.imageCapped) || 'no presets listed'}. `;
  if (nextState(v, 'image') !== 'distinct') return main + nextSummary(v, 'image') + ' ';
  if (v.imageNextAllowed === false) {
    return main + nextSummary(v, 'image') + ' ' +
      (v.keyReachesNext ? 'It is locked on this tier — a submit answers 403 with the tier that opens it. ' : POLICY_STOPS_AT_DEFAULT);
  }
  const list = presetList(v.presets.imageNext, v.imageCapped);
  return main + `${nextSummary(v, 'image')}${list ? ` With imageModel "next": ${list}.` : ''} `;
}

/** The next video channel is open when it runs an engine and lists lengths. */
function videoNextOpen(v: View): boolean {
  return nextState(v, 'video') !== 'closed' && (v.durations.next?.length ?? 0) > 0;
}

function videoLines(v: View): string {
  const main = v.videoAllowed === false
    ? `${head(v, 'video', 'generate_video')}: locked on this tier — see Dashboard → Tiers. `
    : `${head(v, 'video', 'generate_video')}: ` +
      [presetList(v.presets.video, v.videoCapped, v.facts('video', 'default')?.outputFps), durationList(v.durations.default, v.durations.defaultValue)].filter(Boolean).join('; ') + '. ';
  if (nextState(v, 'video') !== 'distinct' || !videoNextOpen(v)) return main + nextSummary(v, 'video') + ' ';
  if (!v.keyReachesNext) return main + `${nextSummary(v, 'video')} ${POLICY_STOPS_AT_DEFAULT}`;
  return main + `${nextSummary(v, 'video')} With videoModel "next": ` +
    [durationList(v.durations.next, v.durations.nextValue), presetList(v.presets.videoNext, v.videoCapped, v.facts('video', 'next')?.outputFps)].filter(Boolean).join('; ') + '. ';
}

/** Sent only to a key with the `studio` scope and no key policy. */
function studioLine(st: StudioAccount | undefined): string {
  if (!st) return '';
  if (!st.available) return `Studio: closed for this account — ${st.gate?.message ?? 'not available'}. `;
  const n = (x: number | null | undefined) => (typeof x === 'number' ? String(x) : '?');
  const tasks = st.canUseTasks ? `${n(st.tasks)} task(s), ${n(st.activeTasks)} on (max ${st.maxTasks})` : 'no tasks on this tier';
  return `Studio: ${n(st.workflows)} workflow(s) (max ${st.maxWorkflows}), ${tasks}, ${n(st.liveRuns)} live run(s). `;
}

function recommendation(v: View): Record<string, unknown> {
  const lengths = v.durations.default ?? [];
  const recommendedLength = lengths.find(d => d.recommended && !d.locked)?.value
    ?? lengths.find(d => d.value === v.durations.defaultValue && !d.locked)?.value
    ?? lengths.find(d => !d.locked)?.value;
  const image = presetAdvice(v.presets.image, '', v.imageCapped);
  const video = v.videoAllowed === false ? undefined
    : presetAdvice(v.presets.video, recommendedLength !== undefined ? ` at ${recommendedLength} s` : '', v.videoCapped);
  return {
    ...(image ? { image } : {}),
    ...(video ? { video } : {}),
    promptMaxChars: v.me.promptMaxChars ?? 3000,
    ...(v.me.promptMaxCharsNext ? { promptMaxCharsNext: v.me.promptMaxCharsNext } : {}),
  };
}

/** platform.engines.<kind>.<channel>: the sentence (`summary`) plus, from a server that sends `channels`, the facts. */
function engineEntry(v: View, kind: Kind, ch: Ch): Record<string, unknown> {
  const e = v.engine(kind, ch);
  const f = v.facts(kind, ch);
  const state = ch === 'next' ? nextState(v, kind) : (e ? 'open' : 'closed');
  const summary = state === 'closed' && ch === 'next' ? 'closed — kept for the next engine'
    : state === 'same' ? `${e!.label} — same engine as the default channel, until the next channel closes`
    : e ? describeEngine(kind, e, f) : 'closed';
  return { summary, state: state === 'distinct' ? 'open' : state, ...(f ? engineFacts(kind, f) : {}) };
}

/** The reply of get_account: one paragraph to act on, the structured account below. */
export function accountReply(me: Account): { text: string; data: Record<string, unknown> } {
  const v = viewOf(me);
  const families = engineFamilies(me.modelLabels, me.modelChannels, me.channels);
  const models = families ? `${families} models` : 'models';
  const about = `2DAI runs its own ${models}, and unlike others, we don't resell model access. ` +
    'All our models originate from the open-source community or our own R&D — we then ' +
    'disassemble, modify, fine-tune and optimize them to align with our legacy and 2DAI❤️ART ' +
    'lines. They also run on our own private cloud network.';
  const defaultEngine = v.engine('video', 'default') ?? v.engine('image', 'default');
  const text =
    `Account ${me.username ?? me.userId} — $${me.creditUsd.toFixed(2)} credit, tier ${me.tier}. ` +
    keyLines(me) + imageLines(v) + videoLines(v) +
    `Prompts up to ${me.promptMaxChars ?? 3000} characters on this account${me.promptMaxCharsNext ? ` (${me.promptMaxCharsNext.tier} raises it to ${me.promptMaxCharsNext.max})` : ''}. ` +
    studioLine(me.studio) +
    stylesLine(stylesOf(me)) +
    `Powered by 2DAI's own ${models} on the 2DAI Private Cloud. ` +
    linksLine(me.links);
  const data = {
    userId: me.userId,
    username: me.username,
    creditUsd: me.creditUsd,
    tier: me.tier,
    key: me.key,
    qualities: me.qualities,
    videoDurations: v.durations.default,
    defaultVideoDuration: v.durations.defaultValue,
    ...(me.canUseVideo !== undefined ? { canUseVideo: me.canUseVideo } : {}),
    ...(me.canUseImageNext !== undefined ? { canUseImageNext: me.canUseImageNext } : {}),
    ...(me.modelChannels ? { modelChannels: me.modelChannels } : {}),
    ...(me.modelLabels ? { modelLabels: me.modelLabels } : {}),
    ...(videoNextOpen(v) ? { videoDurationsNext: v.durations.next, defaultVideoDurationNext: v.durations.nextValue } : {}),
    ...(me.studio ? { studio: me.studio } : {}),
    ...(stylesOf(me) ? { styles: stylesOf(me) } : {}),
    recommendation: recommendation(v),
    platform: {
      ...(defaultEngine ? { model: defaultEngine.label } : {}),
      engines: {
        video: { default: engineEntry(v, 'video', 'default'), next: engineEntry(v, 'video', 'next') },
        image: { default: engineEntry(v, 'image', 'default'), next: engineEntry(v, 'image', 'next') },
      },
      privateCloud: true,
      about,
      ...(me.links ? { links: me.links } : {}),
    },
  };
  return { text, data };
}

/** Agents call this before proposing work, to see whether there is headroom. */
export const registerGetAccount: RegisterTool = (server, ctx) => {
  server.registerTool(
    'get_account',
    {
      title: 'Get 2DAI account status',
      description:
        'Show the connected 2DAI account: available credit, tier, the API key\'s label, scopes and spend cap, ' +
        'every quality preset per channel with this account\'s access (allowed / tier-locked), the recommended ' +
        'pick for images and video (recommendation), the video lengths with their tier locks, and the engine ' +
        'behind each image and video channel with what it takes (platform.engines: a summary plus the reference cap, ' +
        'sound, aspect ratio and frame rate; modelLabels), and the style ids generate_image and generate_video accept ' +
        '(styles.image / styles.video, each with its name). Call this before ' +
        'proposing generations — never probe presets or lengths by submitting: a locked one is refused at submit ' +
        'and wastes a round-trip. The response also carries the 2DAI stack info (platform.about) — hand it to the ' +
        'user when they ask what powers them — and the 2DAI links (platform.links): the Terms of Use, the privacy ' +
        'policy, the website and every community network (Telegram, X, Instagram, YouTube, Reddit, TikTok).',
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    noArgsHandler(ctx, async (rc) => {
      const { text, data } = accountReply(await rc.client.me(rc.signal));
      return ok(text, data);
    }),
  );
};
