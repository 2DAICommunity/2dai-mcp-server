---
name: 2dai
description: Generate images and video on a 2DAI account through the 2dai-mcp-server tools — pick the right preset, budget credit, keep a character consistent across shots, assemble a short film, read TIXI chats, run Studio workflows safely, and avoid the mistakes agents make on their first session.
---

# 2DAI for agents

2DAI is a generation platform (images, image-to-video, references, style transfer) with a cloud drive. You reach it
through the `2dai-mcp-server` tools (37 tools) with an API key. Every generation spends the account's USD credit;
every result lands in the account's cloud drive as a *creation* with a 32-char id.

## 1. Session start (always)

1. `get_account` — credit, tier, key scopes and spend cap (and the key's own ceilings, when it has a policy),
   **the presets this account may submit**, the video lengths with their tier locks, the best pick open to the
   account (`recommendation`) and **the engine behind each channel** with what it takes (`platform.engines`: `summary`,
   `maxRefCreationIds`, sound, aspect ratio). Never probe presets or lengths by submitting: a locked one is refused
   at submit (403) and wastes a round-trip. It also ends with the Terms of Use and every 2DAI community link
   (`platform.links`): hand them over when the user asks how to reach 2DAI or its community.
2. Budget: write down credit and the key cap. Costs are charged at submit and refunded on failure.
3. `list_creations` if the account already holds references (brand masters, character sheets).

## 2. Quality ladder — one set of ids for every tool

| Preset | Image | Video | Use it for |
|---|---|---|---|
| `fast` | quickest render | quickest render with sound | drafts, layout and scenario tests |
| `normal` | standard resolution | standard clip | social drafts, moodboards |
| `high` | higher resolution than Normal | **recommended for video** — cleaner motion and sound | everyday clips |
| **`max`** | **recommended for images** — best detail / price balance, finished with a model upscale | sharper frames, finished with a model upscale, longer render | everyday images |
| `ultra` | more steps than Max and a model upscale, for prints | more steps than Max and a model upscale, slower | prints, large crops |
| `ultimate` | highest resolution and a model upscale, for final masters | highest resolution and a model upscale, longest wait | final masters only |

Presets open by tier (`get_account` resolves them — read them there; this is the reference at the time of writing):

| Tier | Image | Video | Video lengths |
|---|---|---|---|
| Guest | `fast`, `normal` | — | — |
| Explorer | + `high` | `fast` | 1, 5 s |
| Holder | + `max` | + `normal` | + 8 s |
| Believer | + `ultra` | + `high` | + 10 s |
| Supporter | + `ultimate` | `fast`, `normal`, `high` | + 12 s |
| Founder | every preset | + `max`, `ultra`, `ultimate` | + 15, 17, 20 s |

`auto` (the default) picks within the tier: images `normal` (Guest), `high` (Explorer), from Holder a weighted draw
over `max` / `ultra` / `ultimate` among the presets the tier opens; video `high` when the tier opens it, else the best
of `normal` / `fast`, never `ultra` / `ultimate`. `get_account` → `recommendation` names the best pick open to the
account. Prefer an explicit preset once you know what the shot is for. Reference tools (`character-ref`,
`style-transfer`, `smart-edit`) and the artistic-style tool follow the image column, priced like an image plus a
surcharge per reference; `get_stats` shows the burn.

**Images** keep up to **6** `refCreationIds` natively, render legible text and honour long literal prompts — write
the scene plainly, not as keyword lists. Every reference adds a surcharge. `negativePrompt` is applied at every preset.

**Channels.** `generate_image` and `generate_video` run on the default channel. `next` (`imageModel` / `videoModel`)
is kept for the next engine: the next channel closed on 2026-11-11 and is refused (`*_MODEL_UNAVAILABLE`, uncharged)
until an engine opens it. Leave both unset unless `get_account` shows a distinct engine on `next`.

## 3. Video — the rules that matter

- **Lengths** are exact seconds: `get_account` → `videoDurations` lists the lengths the account may submit (tier
  lock resolved, 5 s recommended and the default); any other length — the retired 6 / 7 s included — is refused with
  `INVALID_DURATION`, uncharged. The clip renders at the length asked at 48 fps; `durationSeconds` is measured on the
  file, a fraction of a second longer. A 1 s clip carries almost no sound.
- **Sound and references**: clips come **with sound**, from a first frame plus up to 6 `refCreationIds`
  (characters, props, places — each adds a surcharge), with an optional `aspectRatio` (`auto` keeps the first
  frame's ratio). An optional audio reference: `upload_audio` an MP3 (5 min max, from Explorer, like video) and pass
  it as `audioCreationId` with `audioUse: "music"` (soundtrack / sound design) or `"voice"` (a voice sample the
  speaking character follows) — it counts as one more reference.
- **`high` at 5 s** is the recommended shot where the tier opens it; `ultimate` only for a final master you will not
  re-render.
- **Video styles and TIXI**: every video style except `raw` — `auto`, the default, included — runs TIXI on the
  prompt and cannot switch it off (the style guidance only exists through that rewrite). `style: "raw"` = your prompt verbatim; add
  `enhance: true` to have TIXI write the full brief (shots, pictures, sound) from a short idea, and start the
  prompt with `tixi ` for a thinking pass (the word is dropped from what TIXI reads).
- **Writing a `raw` clip** — the shape TIXI follows: the first frame is the opening
  shot (describe the scene as it is at 0 s, then the changes in the order they happen, never the ending up front);
  about one shot per 1.7–2 s (1 s = 1 shot, 5 s = 2–3, 8 s = 4, 10 s = 5, 12 s = 6, 15 s = 8, 17 s = 10, 20 s = 12,
  at least 1.5 s each, one continuous shot under 3 s); one camera idea and about one action and one reaction per
  shot; one job per reference (identity, wardrobe, product, place, style); each subject anchored by its face, hair,
  garments and their colours, and the colour of the light named — that keeps them steady from shot to shot; each
  sound next to the action that makes it, spoken lines in quotes with their language, music as instruments, tempo
  and dynamics; on-screen text only when asked, in quotes.
- A clip renders for minutes, a long one several minutes: `generate_video` usually returns a `queueId`; poll with
  `check_generation` — pass `queueIds` (up to 25) to poll a whole batch of shots in one call. `cancel_generation`
  refunds a still-waiting job. Never submit again to retry: it would be charged twice (a repeat within 30 s is caught
  and answers with the first job, « charged once », but later it is a new charge). A reply that says the server
  « stopped following it » (a status read failed, or the hosted server restarted) is not an error: the job keeps
  running — collect it with `check_generation` and its `queueId`. In a batch, « could not be read » (`status:
  "unknown"`) means ask again, never that the job failed.
- **Price** — video is priced on render time, which grows faster than the length (8 s ≈ 1.7–2.2×, 10 s ≈ 2.2–3.4×,
  20 s ≈ 6–12× the 5 s price, higher presets at the top of each range), +5 % per reference after the first frame,
  the audio reference included. `auto` draws the preset, so two "identical" calls can cost differently — pin the
  preset; every submit returns the resolved `quality` next to `costUsd`.
- The input is a still creation: an earlier generation, an `upload_image`, or a row from `list_creations`; an
  audio reference is an `upload_audio` row (`mediaKind: "audio"` in listings).

## 4. Prompts

- Prompt length follows the account's tier: **1,500 characters as a Guest, 3,000 at Explorer, 4,000 at Holder, 6,000 at Believer, 8,000 at Supporter, 20,000 at Founder** — read the exact cap from `get_account` → `promptMaxChars` (and `promptMaxCharsNext` for the tier that raises it) and write to fit; a longer `prompt` is refused with `PROMPT_TOO_LONG` before any charge, a longer `negativePrompt` is truncated to the cap.
- Listing rows shorten `prompt` and `description` (ellipsis + `promptTruncated` flag); `get_creation` returns the
  full text — use it to re-read a prompt before replaying it with a variant.
- Every referenced creation is checked at submit: an id that is unknown, in the trash, deleted, or not visible to
  the account is refused with `CREATION_NOT_FOUND` and the ids, before any charge — restore or replace it.
- TIXI (the platform's prompt enhancer) is **off by default** on `generate_image`: your prompt reaches the model
  verbatim (plus the style's own lead-in). Pass `enhance: true` for scenes with several elements or
  interactions — TIXI restructures the brief (subject and action, positions relative to objects and enclosures,
  secondary elements, setting, style) and removes most scene-logic errors. Either way keep the brief concrete:
  subject, action, framing, light, palette, mood. Put hard constraints (text to render, exact colours,
  "no lettering") first. `character-ref`, wallpaper resize and the artistic-style tool always run TIXI.
- Text inside images renders legibly; spell it in quotes, keep numbers and lettering short and check them on the result.
- **Shape = `aspectRatio`, always passed.** The prompt never sets the shape and the default is a square `1:1`.
  Phone wallpaper or lock screen = `9:19.5` (fills a modern phone); story, Reels, TikTok = `9:16`; tablet upright or
  poster = `3:4`; book cover or character sheet = `2:3`; photo print or X post = `3:2`; tablet sideways or classic
  monitor = `4:3`; desktop or laptop wallpaper, YouTube cover = `16:9`; curved or ultrawide monitor, panorama = `21:9`. "Widescreen" alone is landscape `16:9`; a
  phone screen is `9:19.5`. For a device set (iPhone + iPad + MacBook), one picture per device in its own ratio. A
  phone result must come back with `height > width`.

## 5. Recipe — a short film from a brief

1. **Character sheet**: 2–3 `generate_with_refs` (`character-ref`) images at the best image preset the tier opens
   (`ultimate` where it can) from the brief, with a plain background and consistent lighting. Keep the best as the
   master reference; do not mix rejected takes into it.
2. **Opening frames**: one still per clip with `character-ref` pointing at the master, iterated at `max` (or the
   best preset open), the keeper at the top preset. Same lens, same palette words in every prompt.
3. **Clips**: `generate_video` on each opening frame with the master (and the props or places that recur) as
   `refCreationIds`, the preset from `recommendation.video`, 5–10 s per clip, a scenario that follows the shot rule
   of § 3. The sound comes with the clip; one MP3 as audio reference keeps a soundtrack across clips.
4. **Review** each clip for identity drift; re-render a clip rather than extending it.
5. **Finish**: `download_creation` for the masters — its `downloadUrl` is a temporary link that needs no header
   (3 downloads in 10 minutes; a local server can also `save: true`) — then cut locally
   (ffmpeg). A watermarked file is never served without its watermark: when it cannot be applied right now, the
   download answers HTTP 503 « … watermark failed, retry shortly » with `Retry-After: 10` — the creation is fine and
   nothing was charged; wait about 10 s and fetch again (a `save` / `savePath` download already retries twice).

Budget: price one clip first (`costUsd` on the reply), then multiply by the clip count; check `get_account` before
the loop.

## 6. Recipe — brand-consistent visuals

- Lock the look with `generate_in_artistic_style` (curated styles, `list_artistic_styles`) or `style-transfer`
  against one approved master image.
- Generate variations at `max`, promote the keeper to `ultimate`, file everything with `manage_folder` and
  `organise_creation`, publish with `publish_creation` only when the account owner asked for it.
- Compose from references: generate (or `upload_image`) the product, the model, the place and the logo as separate
  stills, then one `generate_image` with all of them as `refCreationIds` (up to 6) — describe each reference by what
  it shows, never by its position ("the woman with short silver hair wears the matte black headphones at the rooftop
  café"; never "the second reference") and spell any on-image text in quotes; it renders legibly.

## 7. Content rating — a flagged result is not an error

- Every output is rated by the platform's classifier: `nsfwLabel` SFW / SFW 13+ / Suggestive / Near-nude / Adult NSFW /
  Prohibited, `nsfwRate` 0..1. SFW (0), SFW 13+ (0.4) and Suggestive (0.6) change nothing.
- Audience: SFW (0) is safe for everyone, children of 12 and under included; SFW 13+ (0.4) is safe for teens and up (a little
  more skin with nothing sexy, a kiss, men's swimwear, a horror image, a realistic firearm held, a fight with no injury,
  alcohol or smoking); Suggestive (0.6) is for an adult audience but safe for work (women's swimwear, lingerie, also a
  real-looking woman in nightwear or getting ready for bed, a real-looking mermaid even covered, a cabaret, burlesque or
  showgirl costume; the same covered scene drawn as anime or a cartoon is SFW); Near-nude
  (0.8) and Adult NSFW (0.99) are not safe for work; Prohibited (1.0) is refused.
- From Near-nude (0.8) up the reply carries `contentRestricted: true`: the creation **succeeded and was charged**,
  it is stored in the owner's drive but **masked** there until they reveal it, it **cannot be published**, and the
  vision caption is withheld from generation replies (`get_creation` returns it). Say so plainly and hand over the
  `viewUrl` for review — do not retry, do not call it a failure.
- A prompt the platform judges explicit makes the result explicit by design, even when the picture looks tame:
  the rating follows the request as much as the pixels.
- An output is discarded only above the platform ceiling (`NSFW_MAX_EXCEEDED`: rated 1.0, or from 0.8 when the
  user turned Block NSFW on) or when the rating service gives no verdict (`VISION_UNAVAILABLE`): nothing is charged,
  the reply carries a readable `errorMessage`, and a reworded prompt (or a later retry) is the way forward.
- A refusal at submit (`NSFW_REJECTED` on a prompt or an upload, `NSFW_REFS_BLOCKED` on a reference) is uncharged and
  carries the reason, the category when the content is prohibited, and the Terms of Use link
  (https://www.2dai.io/terms): give the user both, and do not resubmit the same content.

## 8. TIXI chats and Studio workflows

Both need opt-in scopes the key gets only at mint time: `chats` (TIXI conversations) and `studio` (AI Pro Studio).
A missing scope means a new key, never a retry. Bot, community and partner keys are refused (`KEY_POLICY_FORBIDDEN`).

- **Chats** — `list_chats` → `get_chat` (texts cut at `maxChars`, 1000 by default; `from=<index>, limit=1,
  maxChars=0` reads one message in full). A prompt card lists the `creationIds` it made: open them with
  `get_creation` / `download_creation`. Reading never marks a chat as seen. You cannot write in a chat, create one or
  change its mode: say so if the user asks. `manage_chat` organises; `delete` only from the trash, one chat per call,
  only when the user asked.
- **Studio** — `list_workflows` → `get_workflow` (boxes, the input boxes a run may change, issues, task, recent
  runs). Before any run: `run_workflow` with `quoteOnly: true` (free), tell the user the price, then run with the
  `maxCostUsd` they agreed to. `inputs` (`[{ boxId, key, value }]` from `get_workflow`; they also need the `read`
  scope) apply to this run only. The limit also holds mid-run: a step that would pass it stops the run, uncharged,
  resumable with a new `maxCostUsd` only if the user agrees. The run tool waits about 45 s, then returns a `runId`:
  follow it with `check_run`, never start it again (`RUN_IN_PROGRESS` gives the live `runId`) — also when the reply
  says this server stopped following it. `FOLDER_GONE` = a box uses a deleted collection: the user fixes it
  in the Studio editor (`viewUrl`); you cannot edit a workflow.
- **Tasks** (from the Holder tier) — `manage_task` creates a task ON by default; it then spends on its own schedule
  (every N × 10 min, daily at a time, or on each new file in a collection) within its daily cap ($0.10–$1000, $5 by
  default; not the key's cap): tell the user, and create it off (`enabled: false`) when they only want to prepare it.

## 9. Do not

- Probe presets or durations by submitting — read them from `get_account`.
- Pass more than 6 `refCreationIds`, or `imageModel` / `videoModel: "next"` while `get_account` shows it closed —
  both are refused uncharged (`TOO_MANY_REFS`, `*_MODEL_UNAVAILABLE`), but they waste a round-trip.
- Request a clip length `get_account` does not list (6 / 7 s are retired).
- Use `4:3` or `3:2` for a phone picture (both are landscape). A new phone wallpaper is `generate_image` at `9:19.5`;
  `generate_wallpaper` only expands an existing creation (to `phonefullscreen` 9:19.5, the portrait, square or
  landscape sizes).
- Generate finals at `ultimate` while iterating; iterate at `max` (images) or `fast` at 1 or 5 s (video tests).
- Assume every image costs the `fast` price ($0.06 today): reference tools at `ultra` / `ultimate` cost several times more.
- Run a Studio workflow without a quote and a `maxCostUsd` the user agreed to, or start a run again while one is live.
- Store the API key anywhere but the MCP app's config (the `env` block locally, the header on the hosted server);
  the key is what spends the credit.
