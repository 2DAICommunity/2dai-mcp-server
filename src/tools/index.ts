import type { RegisterTool } from './types.js';
import { registerGetAccount } from './get-account.js';
import { registerGenerateImage } from './generate-image.js';
import { registerGenerateWithRefs } from './generate-with-refs.js';
import { registerGenerateVideo } from './generate-video.js';
import { registerGenerateSimilar } from './generate-similar.js';
import { registerGenerateWallpaper } from './generate-wallpaper.js';
import { registerGenerateArtisticStyle } from './generate-artistic-style.js';
import { registerCheckGeneration } from './check-generation.js';
import { registerCancelGeneration } from './cancel-generation.js';
import { registerUploadImage } from './upload-image.js';
import { registerUploadAudio } from './upload-audio.js';
import { registerDownloadCreation } from './download-creation.js';
import { registerGetCreation } from './get-creation.js';
import { registerListCreations } from './list-creations.js';
import { registerBrowseFeed } from './browse-feed.js';
import { registerListFolders } from './list-folders.js';
import { registerListArtisticStyles } from './list-artistic-styles.js';
import { registerManageFolder } from './manage-folder.js';
import { registerOrganiseCreation } from './organise-creation.js';
import { registerPublishCreation } from './publish-creation.js';
import { registerGetStats } from './get-stats.js';
import { registerGetWalletStatus } from './get-wallet-status.js';
import { registerGetLock } from './get-lock.js';
import { registerGetWalletHistory } from './get-wallet-history.js';
import { registerGetTokenPrice } from './get-token-price.js';
import { registerListChats } from './list-chats.js';
import { registerGetChat } from './get-chat.js';
import { registerManageChat } from './manage-chat.js';
import { registerListWorkflows } from './list-workflows.js';
import { registerGetWorkflow } from './get-workflow.js';
import { registerManageWorkflow } from './manage-workflow.js';
import { registerRunWorkflow } from './run-workflow.js';
import { registerCheckRun } from './check-run.js';
import { registerCancelRun } from './cancel-run.js';
import { registerListTasks } from './list-tasks.js';
import { registerManageTask } from './manage-task.js';
import { registerManageItemFolders } from './manage-item-folders.js';

/** Every tool, in the order hosts list them (account, generation, files, library, stats and wallet, chats, Studio). */
export const TOOLS: readonly RegisterTool[] = [
  registerGetAccount,
  registerGenerateImage,
  registerGenerateWithRefs,
  registerGenerateVideo,
  registerGenerateSimilar,
  registerGenerateWallpaper,
  registerGenerateArtisticStyle,
  registerCheckGeneration,
  registerCancelGeneration,
  registerUploadImage,
  registerUploadAudio,
  registerDownloadCreation,
  registerGetCreation,
  registerListCreations,
  registerBrowseFeed,
  registerListFolders,
  registerListArtisticStyles,
  registerManageFolder,
  registerOrganiseCreation,
  registerPublishCreation,
  registerGetStats,
  registerGetWalletStatus,
  registerGetLock,
  registerGetWalletHistory,
  registerGetTokenPrice,
  registerListChats,
  registerGetChat,
  registerManageChat,
  registerListWorkflows,
  registerGetWorkflow,
  registerManageWorkflow,
  registerRunWorkflow,
  registerCheckRun,
  registerCancelRun,
  registerListTasks,
  registerManageTask,
  registerManageItemFolders,
];
