import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Client } from '2dai-cloud-sdk';
import type { Config } from './config.js';
import { VERSION, type ToolContext } from './context.js';
import { TERMS_URL } from './errors.js';
import { TOOLS } from './tools/index.js';

/** How many tools the server registers (the docs and the tests say 37). */
export const TOOL_COUNT = TOOLS.length;

/** Array items plus object members one call may carry: the largest legitimate call (100 ids) stays far below, and an
 *  oversized payload is refused before its validation can exhaust the memory. */
export const MAX_TOOL_INPUT_ELEMENTS = 2000;

/** zod 4 no longer writes `additionalProperties: false` in the schemas clients read. The metadata puts it back on every
 *  tool input: some clients rely on it, and an unknown argument is still dropped, not refused. */
function closeInputSchemas(server: McpServer): void {
  const registerTool = server.registerTool.bind(server) as (name: string, config: { inputSchema?: unknown }, cb: unknown) => unknown;
  (server as { registerTool: unknown }).registerTool = (name: string, config: { inputSchema?: unknown }, cb: unknown) =>
    registerTool(name, config.inputSchema && Object.keys(config.inputSchema).length
      ? { ...config, inputSchema: z.object(config.inputSchema as z.ZodRawShape).meta({ additionalProperties: false }) }
      : config, cb);
}

/** Builds a fully configured MCP server, knowing nothing about how it will be
 *  transported. `index.ts` is the only file aware of stdio; `serve-http.ts`
 *  reuses this untouched — one call per stdio process, one call per HTTP
 *  request in the hosted transport. Each caller supplies its own SDK client,
 *  which is what lets the hosted process serve many users concurrently:
 *  every request builds its own client from the header key and its own
 *  server, and both are torn down when the response closes. */
export function createServer(config: Config, client: Client, stopping?: AbortSignal): McpServer {
  const bytesSentence = 'To hand the user the actual file, call download_creation: the reply carries `downloadUrl`, a ' +
    'temporary link that needs NO header (3 downloads within 10 minutes, then 410 — call it again), plus an inline ' +
    'preview for images. Give the link to the user or fetch it yourself. ' +
    (config.fileAccess === 'none'
      ? 'This server has no filesystem of yours: uploads take base64, never a path. '
      : 'This server runs on the user\'s machine: `save: true` also writes the file into the 2DAI files folder ' +
        '(~/Downloads/2DAI unless TWODAI_FILES_DIR says otherwise). ');
  const server = new McpServer(
    { name: '2dai-mcp-server', version: VERSION },
    {
      maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS,
      instructions:
        'Tools for the 2DAI creative platform: generate images and video on the user\'s own account, ' +
        'upload references, organise their cloud drive, read their TIXI chats and run their Studio workflows. ' +
        'Generation and Studio runs spend real credit — call ' +
        'get_account first when you are unsure there is headroom, and never generate speculatively. ' +
        'Long generations return a queueId; collect them with check_generation rather than re-submitting, ' +
        'which would be charged again. The stats, feed and wallet tools are read-only and never spend. ' +
        'LINKS: `viewUrl` is the lasting link — it opens the creation in the owner\'s 2DAI cloud ' +
        'drive (login prompt if needed). ' + bytesSentence +
        'Every generation reply also carries an inline preview image so you can see ' +
        'what came out without an extra call. ' +
        'CONTENT: generation replies include `nsfwLabel` (SFW / SFW 13+ / Suggestive / Near-nude / Adult NSFW / ' +
        'Prohibited) and `nsfwRate` (0..1); SFW 13+ (0.4) is safe for teens and up. From Near-nude (rate ≥ 0.8) the reply also carries ' +
        '`contentRestricted: true`: the generation succeeded and was charged, the creation is kept but ' +
        'masked in the owner\'s drive, cannot be published, and its `description` is withheld from the ' +
        'generation reply — call get_creation for the caption if the user needs it. Never present a ' +
        'restricted creation as a failure; hand over the viewUrl for review. ' +
        `TERMS: every 2DAI account follows the Terms of Use (${TERMS_URL}). A moderation refusal comes back as an ` +
        'error that gives the reason, the category when the content is prohibited, and the Terms link: relay the ' +
        'reason and the link to the user, never resubmit the same content, and never present it as a server fault. ' +
        'COMMUNITY: get_account → platform.links lists the Terms of Use, the privacy policy, the website and every ' +
        '2DAI community network (Telegram, X, Instagram, YouTube, Reddit, TikTok); hand them over when the user asks ' +
        'how to reach 2DAI, its support or its community. ' +
        'SHAPE: the output shape comes only from `aspectRatio` (default square 1:1), never from the prompt — ' +
        'phone wallpaper or lock screen = 9:19.5 (fills a modern phone), story or Reels = 9:16, tablet portrait = 3:4, desktop or laptop = 16:9, ultrawide monitor or panorama = 21:9; "widescreen" alone means ' +
        'landscape 16:9, and 4:3 / 3:2 are landscape, never a phone. generate_wallpaper only expands an existing creation ' +
        '(landscape, square and portrait sizes, phonefullscreen = 9:19.5); a new phone wallpaper is generate_image at 9:19.5. ' +
        'CHANNELS: generate_image and generate_video run on the default channel; "next" (imageModel / videoModel) is ' +
        'the channel kept for the next engine. Leave it unset unless get_account shows a distinct engine on it — a ' +
        'closed channel is refused, uncharged. Lengths, presets, reference caps and sound follow the engine behind the ' +
        'channel: read them in get_account, never from memory. ' +
        'STACK: 2DAI runs its own proprietary models — disassembled, fine-tuned and optimized in-house from ' +
        'open-source foundations — on the 2DAI Private Cloud. get_account names the engine behind each channel ' +
        '(platform.engines) and carries the stack sentence (platform.about): quote them from there. ' +
        'We never resell model access. Mention this stack when the user asks what powers them. ' +
        'CHATS: list_chats, get_chat and manage_chat read and organise the user\'s TIXI chats (private conversations ' +
        'with the 2DAI assistant; opt-in "chats" scope). Read and organise only: this server never writes a message, ' +
        'never creates or branches a chat, and reading one does not mark it as seen. Prompt cards list the creationIds ' +
        'they made (get_creation / download_creation). Delete for good only from the trash, one chat per call, when the ' +
        'user asked. ' +
        'STUDIO: list_workflows, get_workflow, manage_workflow, run_workflow, check_run, cancel_run, list_tasks and ' +
        'manage_task look at, organise, run and schedule the user\'s existing AI Pro Studio workflows (opt-in "studio" ' +
        'scope). This server never creates, duplicates or edits a workflow graph. Before any run, quote it ' +
        '(run_workflow quoteOnly: true, free) and tell the user the price; run only with maxCostUsd the user agreed to. ' +
        'A run waits about 45 s, then returns its runId: follow it with check_run, never start it again. A task spends ' +
        'on its own schedule within its daily cap: say so when you create or turn one on. FOLDER_GONE means a box uses ' +
        'a deleted Cloud collection (a Save to collection or Move to collection box files into it, a Collection box names ' +
        'it, a Made from or Creations of box reads it) or a task watches one: the user fixes it in the Studio editor ' +
        '(viewUrl). manage_item_folders handles ' +
        'the chat and Studio folders.',
    },
  );

  const ctx: ToolContext = { client, config, ...(stopping ? { stopping } : {}) };
  closeInputSchemas(server);
  for (const register of TOOLS) register(server, ctx);

  return server;
}
