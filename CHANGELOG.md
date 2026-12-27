# Changelog

## 2.9.0 (2026-12-27)

Downloads for every agent; still 37 tools. Requires `2dai-cloud-sdk` ^3.10.0 and a 2DAI API ≥ 2.18.6 (older servers
get the previous behaviour).

- **`download_creation` returns a temporary `downloadUrl` that needs no header**, on the hosted and the local server:
  3 downloads within 10 minutes for one file of the account, then 410 — call the tool again. The user clicks it, or the
  agent fetches it with its own web tool; the API key never leaves the MCP server. Before, the hosted link required
  the `Authorization` header, which agents cannot send, so they had no way to get an original. Images still come with
  the downscaled inline preview; `expiresAt`, `maxDownloads` and `watermark` are in the structured reply.
- Watermark as before (on by default; off is Holder and up — a lower tier gets the tier refusal). At most 60 links an
  hour per key: past it the tool still answers, with the preview and `linkLimitReached: true`.
- **Local server:** new `save: true` writes the file into the 2DAI files folder (`TWODAI_FILES_DIR`, default
  `~/Downloads/2DAI`) and returns the path; `savePath` keeps working. The path boundary of `TWODAI_FILE_ACCESS=cwd` is
  now the 2DAI files folder plus the working directory only when it is a project folder: desktop apps start servers in
  `/` or in the home folder, where « inside the working directory » meant almost anywhere (or nowhere writable).
  Relative paths land in the project folder, else in the 2DAI folder.
- Hosted: `save` / `savePath` are refused before any API call.
- `savePath` must name a file: an empty value, `.` or a folder are refused (they would have written next to the
  folder). Against an API without the link route the server falls back to the authenticated URL and stops asking for
  links for 10 minutes (each refused attempt would cost the caller's IP points).

## 2.8.7 (2026-12-26)

Docs only; still 37 tools, same names and arguments, same behaviour. Requires `2dai-cloud-sdk` ^3.8.3.

- **Every Gen8 video clip now comes out at 48 fps** (2DAI API 2.18.5: frame generation on every preset). The server
  already says so in `get_account` (engine sentence and frame rate); no preset differs from the engine any more, so the
  « (48 fps) » marks of 2.8.5 no longer show. The README and the built-in engine sentence (used only when a server does
  not describe its engine) say 48 fps too.

## 2.8.6 (2026-12-24)

Docs only; still 37 tools, same names and arguments, same behaviour. Requires `2dai-cloud-sdk` ^3.8.3.

- **The 2DAI engine is now called Gen8.3** (it was Gen8.2). The server already sends the engine names, so
  `get_account` and every reply show « Gen8.3 » with any MCP version; the README and the code comments say so too.

## 2.8.5 (2026-12-24)

Labels and messages; still 37 tools, same names and arguments. Requires `2dai-cloud-sdk` ^3.8.3.

- **Video frame rate per preset**: `max`, `ultra` and `ultimate` video clips come out at 48 fps (their second pass
  doubles the frames). `get_account` marks a preset whose rate differs from the engine's (« max (48 fps) »), read
  from the `outputFps` each video preset of `/v1/me` now carries.

- **Content rating: the 0.4 step is « SFW 13+ »**, the name the 2DAI site uses. `nsfwLabel` now reads `SFW` below
  0.4, `SFW 13+` from 0.4 to below 0.6 (safe for teens and up), then `Suggestive`, `Near-nude`, `Adult NSFW` and
  `Prohibited` as before. A `SFW 13+` result adds one line to the reply (« Content rating: SFW 13+ (0.40). ») like a
  `Suggestive` one; nothing else changes for the creation. The server instructions list the six labels.
- **A watermarked download the file store cannot stamp right now** (HTTP 503 « … watermark failed, retry shortly »,
  `Retry-After: 10`) gets its own message: the creation is fine, nothing was charged, wait about 10 s and fetch again,
  without looping. With 2dai-cloud-sdk 3.8.3 it starts with the stable code (« WATERMARK_BUSY: the watermark could
  not be applied… »); an older SDK, which passes the store's sentence through, gets the same advice without the code.
  Before, it read « 2DAI API error […]: Request failed (…, HTTP 503) ».
- **`FOLDER_GONE`** names the Studio's « Collection » box (the message said « Folder input box »), and the server
  instructions and `get_workflow` cover every case the API raises: a Save to collection or Move to collection box
  that files into a deleted collection, a Collection box that names one, a Made from or Creations of box that reads
  one, or a task that watches one.
- Depends on `2dai-cloud-sdk` ^3.8.3 (was ^3.7.1): `QualityPreset.outputFps`, the `WATERMARK_BUSY` code.

## 2.8.4 (2026-12-19)

Wording only; still 37 tools, same names and arguments.

- `get_workflow` describes `FOLDER_GONE` with the Studio's new box name, « Save to collection » (the 2DAI Studio
  renamed its Folder box « Collection » and its Save box « Save to collection »; box ids and `folderId` unchanged).

## 2.8.3 (2026-12-19)

Security update of the hosted server; still 37 tools, same names and arguments.

- **Hosted server: a shared budget for bodies whose key is not checked yet.** Every request reads at most 1 MiB
  before its key is known, and all those requests together now hold at most 64 MiB; past it the server answers
  503 with `Retry-After` at once. Before, about 900 requests with made-up keys, each holding 1 MiB, could end the
  process (out of memory in a 1 GiB container).
- **Hosted server: a body still arriving after 10 seconds goes to the key check.** A made-up key gets 401 and its
  bytes are freed; a real key on a slow link carries on.
- **Hosted server: shorter header timeout.** Headers must arrive within 30 s (`headersTimeout`), and a request
  must finish within 300 s (`requestTimeout`); long streamed answers are not cut. A client that hangs up frees its
  buffer at once.

## 2.8.2 (2026-12-19)

Release process only; still 37 tools, same names and arguments.

- Published by **npm trusted publishing**: GitHub Actions authenticates to npm with its OIDC identity, and no npm
  token is stored anywhere. Each version carries its npm provenance (the commit and workflow that built it).

## 2.8.1 (2026-12-19)

Security and dependency update; still 37 tools, same names and arguments.

- **Hosted server: the key is checked before a large body is read.** A request reads at most 1 MiB before its key is
  known (every message but an upload fits). Past that, the reading waits until the 2DAI API accepts the key (a positive
  answer is kept 5 minutes): a refused key gets 401 at once, an API that cannot answer gets 503 with `Retry-After`.
  Before, any made-up key could make the server buffer up to 140 MiB, and three such requests at once ended the
  process (out of memory, reproduced in a 1 GiB container).
- **Hosted server: one large upload at a time.** Large bodies share a 160 MiB budget, held until their answer ends; a
  second large upload sent meanwhile gets 503 with `Retry-After: 5` (the stdio server is unchanged). Smaller
  requests are never held.
- MCP SDK 1.32.3; no known vulnerability in the production dependencies.
- Node 22 or later (`engines`): Node 18 and 20 are past their end of life.

## 2.8.0 (2026-12-15)

Still 37 tools, same names and arguments.

- **`get_account` lists the styles.** Its text names every image and video style id with its name, and its data
  carries `styles.image` / `styles.video` (`{ id, name, description }`), read from the server (2.16.1+, `GET /v1/me →
  styles`); an older server sends none and nothing changes.
- `generate_image` and `generate_video`: the `style` argument points to that list (an unknown id is refused, uncharged;
  `"auto"` lets the server pick one from the prompt).
- **The ultrawide format.** `generate_image`, `generate_with_refs` and `generate_in_artistic_style` accept `aspectRatio: "21:9"` (the site's
  « Ultrawide »: curved monitors, panoramas, cinematic banners), sent as 1568 × 672 like the other presets;
  `generate_video` already had it.

## 2.7.3 (2026-12-15)

Documentation only; still 37 tools, same names and arguments.

- The engines are **Gen8.2**: the README says it; `get_account` already names them from the server.
- `generate_image`: `style: "auto"` lets the server pick the style from the prompt, the quality by tier.
- The content-rating scale states its audience (README, wiki and skill): under 0.6 safe for everyone, children
  included; 0.6 an adult audience but safe for work; 0.8 and above not safe for work.
- TIXI chats: `manage_chat` never changes Extra Thinking either.
- The hosted server's `TWODAI_PUBLIC_API_BASE` defaults to https://api.2dai.io.

## 2.7.2 (2026-12-13)

Security and dependency update; still 37 tools, same names and arguments.

- **Dependencies**: `@modelcontextprotocol/sdk` 1.32.2 and `zod` 4.6.7. `npm audit` reports no known vulnerability in
  the production dependencies.
- **Bounded inputs**: one tool call carries at most 2,000 array items and object members in total. The largest
  legitimate call (100 ids) stays far below; an oversized one is refused with an invalid-arguments error.
- **Schemas**: whole-number arguments (`page`, `before`, `from`, `revision`) now state their maximum. Unknown
  arguments are still dropped, not refused.

## 2.7.1 (2026-12-07)

Fixes in the duplicate-submit replies of the `generate_*` tools; still 37 tools, same names and schemas. Requires
`2dai-cloud-sdk` ^3.7.1.

- **A duplicate whose first job already ended says so.** A retry of the same call within the idempotency window,
  after the first job failed or was cancelled, used to answer only « Generation … ended as "failed" … try again
  soon ». The reply now adds that no new job was started, nothing was charged again, and that the same call stays
  refused for up to the window (30 s by default); its structured content carries `queueId`, `status` and
  `duplicate: true`.
- **A queued duplicate (`wait: false`) no longer claims `status: "pending"`**: it was never read. The reply keeps
  `queueId` and `duplicate: true`; `check_generation` gives the real state.
- **Without its own token (`TWODAI_IDEMPOTENCY_WINDOW_MS=0`) a call never follows the server's own match.** That match
  could be another request sent at the same moment; the 409 `IDEMPOTENT_RETRY` is now an error reply, as in 2.6.0.
  The default setting (a token per call) is unchanged.

## 2.7.0 (2026-12-06)

A paid generation is never lost or charged twice, one request per batch poll, colours on Cloud folder groups, a
hosted server that holds no idle streams, and a simpler code base. Still 37 tools with the same names and order;
the only schema change is in `manage_folder` (below). Requires `2dai-cloud-sdk` ^3.7.0; the features marked « server
2.15.7+ » need that API and are simply absent on an older one.

New:

- **`generate_similar` sends an idempotency token**, like the other `generate_*` tools (server 2.15.7+): the same call
  made again within the idempotency window (30 s by default) is not charged twice.
- **A duplicate submit answers with the first job.** When the server refuses a repeat with 409 `IDEMPOTENT_RETRY`
  and names the first job (server 2.15.7+), every `generate_*` tool follows that job — queued, pending or ready, with
  `duplicate: true` and « charged once, not a second time » — instead of an error. An older server still gets the
  previous refusal text.
- **One request less per finished generation**: the completed queue answer carries the creation (server 2.15.7+);
  `check_generation` and the waited `generate_*` tools use it and read the creation only when it is absent.
- **`check_generation` with `queueIds` is one request** (`GET /v1/queue?ids=`, server 2.15.7+). Ids the server does
  not know and a failed batch read (429, 5xx, `DB_UNAVAILABLE`) come back as « could not be read — check it again »,
  never as failed or lost; an older server is read one id at a time as before.
- **`manage_folder`: folder-group colours and list order** — new optional fields `color` (create-group, and
  rename-group, which now also recolours with a colour alone; violet, indigo, blue, sky, teal, green, amber, orange,
  pink, red) and `sort` (list-groups: `index`, `date-desc`, `date-asc`, `name-asc`, `name-desc`, `update-desc`);
  group rows carry `color`. `title` is now capped at 40 characters in the schema — the API refused longer titles
  anyway (`INVALID_TITLE`).
- **`generate_wallpaper` documents every size** the API takes: landscape `standard`, `photo`, `widescreen`,
  `ultrawide`; `square`; portrait `portraitphoto`, `portraitstandard`, `portraitwidescreen` and `phonefullscreen`
  (9:19.5). The server instructions say it only expands an existing creation; a new phone wallpaper stays
  `generate_image` at 9:19.5.
- **`publish_creation`** relays 409 `CLONE_NOT_PUBLISHABLE` (a copy of another account's creation) with the server's
  sentence; a 503 `DB_UNAVAILABLE` there is reported as retryable, not as a refusal.
- **Hosted server**: the standalone SSE stream (`GET`) is answered 405, as the MCP spec allows for a server that offers
  none — this stateless server could never send anything on it, and each open stream held a socket and a server.
  Clients carry on with POST. `TWODAI_HTTP_GET_STREAM=1` brings back the 2.6.0 stream.

Fixes:

- A paid generation or Studio run is never lost while the tool waits on it. Before, a 429, a 5xx, a network error,
  a 401 or a 404 on the status poll (after the SDK's own retries) came back as an error such as « Rate limited. Wait
  a few seconds before retrying. », without the `queueId` / `runId`, and an agent that retried paid twice. Now the
  reply is the usual pending one (`queueId`, `pending: true`, or the run with its `runId`) and says the job keeps
  running and must not be submitted again. Only the host's own cancel still ends the call. (SDK 3.7 also retries a
  transient read failure itself until the wait budget.)
- `check_generation` with `queueIds`: a lookup that fails is reported as « could not be read » (`status: "unknown"`,
  `lookupFailed: true`, `unreadable` count) instead of « failed », which looked like a failed, paid job. A finished job
  in a batch no longer downloads a preview it never shows.
- Hosted server:
  - shutting down (deploy, `SIGTERM`) ends every wait at once, so in-flight calls answer with their `queueId` /
    `runId` and the process exits cleanly; before, a call still waiting was cut after 10 s with no answer;
  - a request body above 140 MiB (a 100 MB upload in base64 plus its envelope) is refused with 413 before it is read,
    so one request cannot exhaust the shared process;
  - a caller that hangs up mid-request ends that request only;
  - `TWODAI_KEEP_ALIVE_TIMEOUT_MS` is validated at start like the other settings.
- Error texts no longer end with a double period (« … HTTP 500).. »).
- `loadConfig(env)` / `loadHostedConfig(env)` read every setting from the `env` they are given (some were read from
  `process.env`).

Descriptions corrected (no schema change):

- `download_creation` `watermark`: turning the watermark off is a Holder-and-above option; the old text said the
  server stamps anyway for lower tiers, which it does not.
- `manage_folder`: `"none"` (not `null`) clears a poster or a group.
- `upload_image`: video clips upload from the Holder tier.

Internals (no behaviour change, pinned by a new golden test of every tool's requests and replies):

- One runner for the six `generate_*` tools (idempotency token, submit, adaptive wait, reply), one `handler()` per
  tool callback, `compact()` for optional arguments, one place for the generation and Studio waits (`wait.ts`).
- `describeError` is a code table plus small per-class functions; `get_account` is built from small pure functions
  over one resolved view of `/v1/me`, typed with the SDK's `Account` (no more loose casts).
- The tool list lives in `src/tools/index.ts`; chat rows in `chat-rows.ts`; shared argument helpers in `args.ts`.

## 2.6.0 (2026-12-02)

TIXI chats and AI Pro Studio come to the MCP (12 new tools, 37 in all); the hosted server answers at
`https://mcp.2dai.io` and also takes the key as `x-api-key`; the default API address moves to `https://api.2dai.io`.
The 25 existing tool schemas do not change. Requires `2dai-cloud-sdk` 3.6.0 and a server with the `/v1/chats` and
`/v1/studio` routes.

New tools (two new opt-in key scopes, `chats` and `studio`, each with the usual verb; scopes are fixed at mint, so
these tools need a new key):

- TIXI chats — `list_chats`, `get_chat` (`chats` + `read`), `manage_chat` (`chats` + `manage`): list, search, read
  and organise your conversations with TIXI (rename, favourite, file, trash, restore, delete for good from the trash,
  one per call). Read and organise only: never a message written, a chat created or its mode / NSFW changed; a read
  does not mark the chat as seen. `get_chat` cuts texts at `maxChars` (1000 by default) and lists the `creationIds` of
  each prompt card, never an image.
- Studio — `list_workflows`, `get_workflow`, `check_run`, `list_tasks` (`studio` + `read`), `manage_workflow`
  (`studio` + `manage`), `run_workflow`, `cancel_run` (`studio` + `generate`; a quote only needs `read`),
  `manage_task` (`generate` to create, turn on or change what a task runs; `manage` to turn off, rename, delete):
  - `get_workflow` is a readable summary (boxes, input boxes, issues, task, recent runs), never the raw graph;
  - `run_workflow` quotes for free (`quoteOnly`), and a run needs `maxCostUsd` (refused uncharged above it); it
    waits like `generate_*`, then returns the `runId` for `check_run`; `maxCostUsd` also stops a run mid-way
    (`check_run` says so); `resumeRunId` re-runs what failed, with its own `maxCostUsd`;
  - a task created here is on by default and spends within its own daily cap;
  - nothing creates, duplicates or edits a workflow graph.
- `manage_item_folders` (`kind: "chats" | "studio"`): the chat folders and Studio folders.
- `get_account` adds a Studio line and `studio` (open or not, workflows, tasks, live runs) for a key with the
  `studio` scope.
- Errors: a missing `chats` / `studio` scope says to mint a new key with it; `KEY_POLICY_FORBIDDEN` (bot, community
  and partner keys are refused on chats, Studio and wallet data), `RUN_IN_PROGRESS` (with the live `runId`),
  `COST_ABOVE_MAX`, `FOLDER_GONE` (fixed in the Studio editor), `TURN_IN_PROGRESS`, `STUDIO_PAUSED` and the not-found
  codes get their own sentence; `NOT_IN_TRASH` names the right tool.
- Server instructions: a CHATS and a STUDIO paragraph.
- Docs: README tools table and « TIXI chats and Studio » section, `skills/2dai/SKILL.md` § 8, new wiki pages
  « TIXI chats » and « Studio », Tools Reference, scopes and errors; 37 tools everywhere.
- Every tool schema stays plain (no union, nullable or type array; `"none"` means no folder); a test enforces it.

Hosted server and API address:

- Hosted address: `https://mcp.2dai.io` (port 443, root path). `https://mcp.2dai.io/mcp` and the old
  `https://mcp.2dai.io:800/mcp` keep working.
- Hosted auth: `Authorization: Bearer <key>`, or `x-api-key: <key>` (new) for apps that can only set a named header.
  A bare `2dai_sk_…` key in `Authorization` is accepted too. A request with neither gets 401.
- Opening `https://mcp.2dai.io` in a browser returns a short JSON card (name, version, how to connect, docs link)
  instead of an MCP error. Other paths answer 404.
- API address: `TWODAI_PUBLIC_API_BASE` (the origin of `downloadUrl`) defaults to `https://api.2dai.io`, and
  `TWODAI_API_BASE` falls back to the `2dai-cloud-sdk` default, which 3.6.0 moves there too. The old
  `https://dapp.2dai.io:444` keeps working, so a `downloadUrl` handed out before stays valid.
- Error texts: a rejected key says to check the key your app sends (`Authorization: Bearer` or `x-api-key` on the
  hosted server, `TWODAI_API_KEY` for the local server), not only `TWODAI_API_KEY`. A missing `finance` scope says to
  mint a key with it, since scopes are fixed when a key is minted; the three wallet tool descriptions say the same.
- Docs: hosted first, local second, with one exact hosted setup per app — Claude Code, Claude custom connectors,
  Claude Desktop through `mcp-remote`, Cursor · Grok Build, VS Code + GitHub Copilot, Codex, Gemini CLI, Cline, Devin
  Desktop (formerly Windsurf), n8n, and more in the wiki. The shared `"type": "streamable-http"` JSON is gone: Cline
  rejects it, and Claude Desktop skips `url` entries. `skills/2dai/SKILL.md`: a phone wallpaper or lock screen is
  `9:19.5`, a story / Reels / TikTok `9:16`.

Existing setups need no change. Reconnect the MCP in the host after the update (a running session keeps the old
descriptions).

## 2.5.0 (2026-11-17)

The Terms of Use and every 2DAI link, and refusals that say why. No tool schema change. Requires `2dai-cloud-sdk`
3.5.0.

- `get_account` ends its summary with the Terms of Use, the privacy policy, the website and every 2DAI community
  network (Telegram, X, Instagram, YouTube, Reddit, TikTok), and returns them in `platform.links` (`website`, `terms`,
  `privacy`, `socials: [{ id, name, description, url }]`), read from `/v1/me.links`. An older server without `links`
  still gets the Terms of Use line, and no `platform.links`.
- Moderation refusals (`NSFW_REJECTED` on a prompt or an upload, `NSFW_REFS_BLOCKED` on a reference) relay the
  server's reason (one sentence per category, never the prompt), the category when the content is prohibited, the
  refused reference ids, that nothing was charged, what to do next, and the Terms of Use link. They used to answer
  only « Blocked by content moderation ».
- The server instructions say every account follows the Terms of Use (with the link), that a refusal must be relayed
  with its reason and link and never resubmitted, and that `get_account` → `platform.links` holds the community links.
- `ACCOUNT_UNAVAILABLE` (a valid key on an account that is banned, deleted, not email-validated or has never accepted
  the Terms of Use) now says so, with the Terms link and « sign in at 2dai.io ». It used to read « The API key was
  rejected… check TWODAI_API_KEY », which sent users to a key that was fine. `INVALID_API_KEY` keeps that message.

Reconnect the MCP in the host after the update (a running session keeps the old instructions and descriptions).

## 2.4.0 (2026-11-12)

get_account describes each channel from the server (`/v1/me.channels`, server 2.9.0), so a new engine on a channel is
described without a release. No tool schema change: `refCreationIds` stays capped at 6 on `generate_image` and
`generate_video` (Gen8 video = the first frame plus up to 6 references). Requires `2dai-cloud-sdk` 3.4.0.

- `platform.engines.<video|image>.<default|next>` is now an object: `summary` (the sentence that was there before),
  `state` (`open`, `same` = alias of the default engine, `closed`) and, from a server that sends `channels`, the
  structured facts of the engine: `engine`, `label`, `allowed`, `maxRefCreationIds` (the first frame is not counted),
  `negativePrompt`, `traits`, and for video `sound`, `audioReference`, `audioUses`, `aspectRatio`, `outputFps`,
  `defaultDuration`.
- The engine sentence is built from those facts (reference cap, sound, frame rate, aspect ratio, traits); the built-in
  Gen8 table is only a fallback for older servers. Presets, lengths and access (`allowed`) are read from `channels` when
  present, else from the flat keys, which the server keeps (`qualities`, `videoDurations`, `canUseVideo`, …).
- A tier refusal on the `next` channel (`TOOL_NOT_ALLOWED_FOR_TIER` with `channel: "next"`) adds that the default
  channel may be open (omit `videoModel` / `imageModel`). Since server 2.9.0 the refusal's `tool` is the family,
  `video` or `image`.
- `TOO_MANY_REFS` points at `platform.engines.<kind>.<channel>.maxRefCreationIds`.

Reconnect the MCP in the host after the update (a running session keeps the old tool descriptions).

## 2.3.2 (2026-11-12)

`organise_creation` says plainly which actions are reversible. The title and the description now say that every
action except `delete` can be undone: `trash` deletes nothing, works like a desktop Trash, and `restore` brings the
creation back until the trash retention empties it. `delete` is the only permanent action. The `action` parameter lists
the reversible actions and the permanent one. Some permission checks read the old wording as a permanent deletion and
refused a plain `trash`. No schema or behaviour change.

## 2.3.1 (2026-11-11)

The next channel closed on 2026-11-11 (server switch): `videoModel "next"` / `imageModel "next"` answer
`VIDEO_MODEL_UNAVAILABLE` / `IMAGE_MODEL_UNAVAILABLE`, uncharged, until a new engine opens them; get_account already
reports it as closed. The default channels keep the Gen8.1 engines. No schema change. Requires `2dai-cloud-sdk` 3.3.1.

- get_account no longer describes a Gen7 engine in `platform.engines`: an engine this release does not know shows its
  bare label.
- Tool descriptions without the Gen7 clauses: `generate_video` (`refCreationIds`, `aspectRatio`, `audioCreationId`) and
  `generate_image` (`refCreationIds`).
- README and `skills/2dai/SKILL.md`: `next` is described as closed since 2026-11-11.

Reconnect the MCP in the host after the update (a running session keeps the old tool descriptions).

## 2.3.0 (2026-11-08)

New aspect ratio `"9:19.5"`, phone full screen: a picture or a clip that fills a modern phone screen edge to edge in
portrait (iPhone since the X, Galaxy S). Requires `2dai-cloud-sdk` 3.3.0.

- `generate_image`, `generate_with_refs` and `generate_in_artistic_style` accept `aspectRatio: "9:19.5"`;
  `generate_video` accepts it in its own list.
- The ratio guide and the server instructions now send a phone wallpaper or lock screen to `"9:19.5"`; stories, Reels
  and TikTok stay `"9:16"`. The quality still decides the resolution, so the price does not change.

## 2.2.0 (2026-11-03)

The default channels move to the Gen8 engines (server switch of 2026-11-03). No tool description or instruction writes an
engine version any more: get_account reads them from the server at call time, so the next switch needs no release.

Behaviour:

- `generate_video` passes `refCreationIds` and `aspectRatio` on every channel; the server keeps what the engine
  behind the channel takes. Up to 2.1.4 they were sent with `videoModel "next"` only, so a Gen8 default channel lost
  them without a word. Requires `2dai-cloud-sdk` 3.2.0. The tools still wait at most their own budget (45 s by
  default, `TWODAI_WAIT_BUDGET_MS`) and then return the `queueId` to collect with `check_generation`.
- `frameInterpolation` is gone from the `generate_video` schema: the Gen8 engines ignore it. Sessions that kept the
  old schema can still send it; it is dropped before the call.
- `videoModel` / `imageModel` keep `"default" | "next"`. `"next"` is the channel kept for the next engine.
- Errors relay the server's sentence: `VIDEO_MODEL_UNAVAILABLE` / `IMAGE_MODEL_UNAVAILABLE` (closed channel; the advice
  to "submit later" is gone), `INVALID_DURATION` (with the lengths the channel renders), `GENERATION_PAUSED` (503,
  short maintenance, nothing charged), `AUDIO_REF_NEXT_ONLY` (no longer advises `videoModel "next"`) and
  `TOO_MANY_REFS` (cap of the channel's engine).
- Generation replies add `aiModel` and, when the server sends it, `videoEngine` / `imageEngine`.
- `generate_video` and `generate_similar` state the clip length the server accepted (`duration`, when the submit
  answer carries it) and say so when it is shorter than the length asked or the source's: a re-run steps down to
  the longest length the tier and key allow instead of being refused.

get_account:

- Names the engine behind each channel from `modelLabels`, with what it takes (references, sound, ratio, audio), in
  the text and in `platform.engines`. `platform.model` is the label of the default channel; `platform.previews` is
  replaced by `platform.engines`; `platform.about` names the engine families the server reports.
- Says when `next` is closed, or serves the same engine as the default channel until it closes ("omit videoModel").
- `recommendation.image` / `recommendation.video` come from the presets: the platform's recommended preset when the
  tier opens it, else the best preset below it that is open (video: with the recommended unlocked length). The fixed
  "ultra at 5 seconds" advice is gone.
- Returns `modelLabels`, and names the key's own ceilings when it has a policy (`maxQuality`, `maxVideoQuality`,
  `maxVideoDurationSec`). `KEY_POLICY_QUALITY` / `KEY_POLICY_DURATION` errors quote the cap.

README and `skills/2dai/SKILL.md` rewritten for the Gen8 default channels: Gen8 preset ladder and tier tables,
exact lengths, sound and audio reference from Explorer, the film recipe on Gen8, `high` as the recommended video
preset; the Gen7 lengths, 18 / 36 fps, `frameInterpolation` and "Gen 7.2" are gone.

Server instructions: a CHANNELS paragraph (leave `next` unset unless get_account shows a distinct engine on it) and an
engine-neutral STACK paragraph that points to get_account.

Migration: reconnect the MCP in the host after the update (a running session keeps the old tool descriptions). Agents
that send `videoModel "next"` / `imageModel "next"` should drop it before 2026-11-17: after that day it answers
`VIDEO_MODEL_UNAVAILABLE` / `IMAGE_MODEL_UNAVAILABLE`, uncharged, until a new engine opens it.
