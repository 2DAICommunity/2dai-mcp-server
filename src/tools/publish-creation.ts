import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { handler, ok } from '../result.js';

export const registerPublishCreation: RegisterTool = (server, ctx) => {
  server.registerTool(
    'publish_creation',
    {
      title: 'Publish or unpublish a creation',
      description:
        'Flip ONE creation\'s public visibility (needs the "publish" scope). Publishing puts it on the ' +
        '2DAI public feed. Only the account\'s own AI generations can go public — raw uploads, copies of another ' +
        'account\'s creation (CLONE_NOT_PUBLISHABLE) and content-rated creations (nsfwFlagged / contentRestricted) are ' +
        'refused by the platform. Unpublish always works on a public row. ' +
        'Publish only when the user explicitly asked.',
      inputSchema: {
        action: z.enum(['publish', 'unpublish']).describe('What to do.'),
        creationId: z.string().length(32).describe('The creation to act on.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => (args.action === 'publish'
      ? ok('Published — it is now on the public feed.', await rc.client.creations.publish(args.creationId, rc.signal))
      : ok('Unpublished — it is private again.', await rc.client.creations.unpublish(args.creationId, rc.signal)))),
  );
};
