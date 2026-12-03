import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Client } from '2dai-cloud-sdk';
import type { Config } from './config.js';
import { VERSION, type ToolContext } from './context.js';
import { TERMS_URL } from './errors.js';
import { registerGetAccount } from './tools/get-account.js';
import { registerGenerateImage } from './tools/generate-image.js';
import { registerGenerateWithRefs } from './tools/generate-with-refs.js';
import { registerGenerateVideo } from './tools/generate-video.js';
import { registerGenerateSimilar } from './tools/generate-similar.js';
import { registerGenerateWallpaper } from './tools/generate-wallpaper.js';
import { registerGenerateArtisticStyle } from './tools/generate-artistic-style.js';
import { registerListArtisticStyles } from './tools/list-artistic-styles.js';
import { registerCheckGeneration } from './tools/check-generation.js';
import { registerCancelGeneration } from './tools/cancel-generation.js';
import { registerUploadImage } from './tools/upload-image.js';
import { registerUploadAudio } from './tools/upload-audio.js';
import { registerDownloadCreation } from './tools/download-creation.js';
import { registerGetCreation } from './tools/get-creation.js';
import { registerListCreations } from './tools/list-creations.js';
import { registerBrowseFeed } from './tools/browse-feed.js';
import { registerListFolders } from './tools/list-folders.js';
import { registerManageFolder } from './tools/manage-folder.js';
import { registerOrganiseCreation } from './tools/organise-creation.js';
import { registerPublishCreation } from './tools/publish-creation.js';
import { registerGetStats } from './tools/get-stats.js';
import { registerGetWalletStatus } from './tools/get-wallet-status.js';
import { registerGetLock } from './tools/get-lock.js';
import { registerGetWalletHistory } from './tools/get-wallet-history.js';
import { registerGetTokenPrice } from './tools/get-token-price.js';
import { registerListChats } from './tools/list-chats.js';
import { registerGetChat } from './tools/get-chat.js';
import { registerManageChat } from './tools/manage-chat.js';
import { registerListWorkflows } from './tools/list-workflows.js';
import { registerGetWorkflow } from './tools/get-workflow.js';
import { registerManageWorkflow } from './tools/manage-workflow.js';
import { registerRunWorkflow } from './tools/run-workflow.js';
import { registerCheckRun } from './tools/check-run.js';
import { registerCancelRun } from './tools/cancel-run.js';
import { registerListTasks } from './tools/list-tasks.js';
import { registerManageTask } from './tools/manage-task.js';
import { registerManageItemFolders } from './tools/manage-item-folders.js';

/** How many tools the server registers (the docs say the same number). */
export const TOOL_COUNT = 37;

/** Builds a fully configured MCP server, knowing nothing about how it will be
 *  transported. `index.ts` is the only file aware of stdio; `serve-http.ts`
 *  reuses this untouched — one call per stdio process, one call per HTTP
 *  request in the hosted transport. Each caller supplies its own SDK client,
 *  which is what lets the hosted process serve many users concurrently:
 *  every request builds its own client from the header key and its own
 *  server, and both are torn down when the response closes. */
export function createServer(config: Config, client: Client): McpServer {
  const bytesSentence = config.fileAccess === 'none'
    ? 'To hand the user the actual file bytes, call download_creation WITHOUT savePath: this server has no ' +
      'filesystem of yours, so the reply carries `downloadUrl` (GET it with the same Authorization: Bearer ' +
      'key you send here) plus an inline preview for images; uploads take base64, never a path. '
    : 'To hand the user the actual file bytes, call download_creation with a savePath. ';
  const server = new McpServer(
    { name: '2dai-mcp-server', version: VERSION },
    {
      instructions:
        'Tools for the 2DAI creative platform: generate images and video on the user\'s own account, ' +
        'upload references, organise their cloud drive, read their TIXI chats and run their Studio workflows. ' +
        'Generation and Studio runs spend real credit — call ' +
        'get_account first when you are unsure there is headroom, and never generate speculatively. ' +
        'Long generations return a queueId; collect them with check_generation rather than re-submitting, ' +
        'which would be charged again. The stats, feed and wallet tools are read-only and never spend. ' +
        'LINKS: the only shareable link is `viewUrl` — it opens the creation in the owner\'s 2DAI cloud ' +
        'drive (login prompt if needed). ' + bytesSentence +
        'Every generation reply also carries an inline preview image so you can see ' +
        'what came out without an extra call. ' +
        'CONTENT: generation replies include `nsfwLabel` (SFW / Suggestive / Near-nude / Adult NSFW / ' +
        'Prohibited) and `nsfwRate` (0..1). From Near-nude (rate ≥ 0.8) the reply also carries ' +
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
        'phone wallpaper or lock screen = 9:19.5 (fills a modern phone), story or Reels = 9:16, tablet portrait = 3:4, desktop or laptop = 16:9; "widescreen" alone means ' +
        'landscape 16:9, and 4:3 / 3:2 are landscape, never a phone. generate_wallpaper dimensions are landscape only. ' +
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
        'on its own schedule within its daily cap: say so when you create or turn one on. FOLDER_GONE means a box files ' +
        'into a deleted Cloud collection: the user fixes it in the Studio editor (viewUrl). manage_item_folders handles ' +
        'the chat and Studio folders.',
    },
  );

  const ctx: ToolContext = { client, config };

  registerGetAccount(server, ctx);
  registerGenerateImage(server, ctx);
  registerGenerateWithRefs(server, ctx);
  registerGenerateVideo(server, ctx);
  registerGenerateSimilar(server, ctx);
  registerGenerateWallpaper(server, ctx);
  registerGenerateArtisticStyle(server, ctx);
  registerCheckGeneration(server, ctx);
  registerCancelGeneration(server, ctx);
  registerUploadImage(server, ctx);
  registerUploadAudio(server, ctx);
  registerDownloadCreation(server, ctx);
  registerGetCreation(server, ctx);
  registerListCreations(server, ctx);
  registerBrowseFeed(server, ctx);
  registerListFolders(server, ctx);
  registerListArtisticStyles(server, ctx);
  registerManageFolder(server, ctx);
  registerOrganiseCreation(server, ctx);
  registerPublishCreation(server, ctx);
  registerGetStats(server, ctx);
  registerGetWalletStatus(server, ctx);
  registerGetLock(server, ctx);
  registerGetWalletHistory(server, ctx);
  registerGetTokenPrice(server, ctx);
  registerListChats(server, ctx);
  registerGetChat(server, ctx);
  registerManageChat(server, ctx);
  registerListWorkflows(server, ctx);
  registerGetWorkflow(server, ctx);
  registerManageWorkflow(server, ctx);
  registerRunWorkflow(server, ctx);
  registerCheckRun(server, ctx);
  registerCancelRun(server, ctx);
  registerListTasks(server, ctx);
  registerManageTask(server, ctx);
  registerManageItemFolders(server, ctx);

  return server;
}
