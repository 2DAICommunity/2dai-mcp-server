import { ApiError } from '2dai-cloud-sdk';
import type { RegisterTool } from './types.js';
import { noArgsHandler, ok } from '../result.js';
import { formatAge } from '../format.js';

export const registerGetTokenPrice: RegisterTool = (server, ctx) => {
  server.registerTool(
    'get_token_price',
    {
      title: 'Get the $2DAI token price',
      description:
        'The cached $2DAI/USD quote. Works with the ordinary "read" scope — no finance scope ' +
        'needed. The quote is served from a cache and never triggers a live refresh, so treat it as ' +
        'indicative: the staleness is included so you can judge how current it is. Costs nothing.',
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    noArgsHandler(ctx, async (rc) => {
      try {
        const price = await rc.client.finance.tokenPrice(rc.signal);
        // Whole seconds first, like the quote's own staleness.
        const age = price.staleMs === null ? undefined : formatAge(Math.round(price.staleMs / 1000));
        return ok(
          `$2DAI = $${price.usdPrice} (cached quote${age ? `, ${age} old` : ''}).`,
          { usdPrice: price.usdPrice, asOf: price.asOf, staleMs: price.staleMs },
        );
      } catch (err) {
        if (err instanceof ApiError && err.code === 'PRICE_UNAVAILABLE') {
          throw new Error('No cached $2DAI price quote is available right now — try again in a few minutes.');
        }
        throw err;
      }
    }),
  );
};
