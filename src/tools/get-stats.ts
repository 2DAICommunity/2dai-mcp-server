import { z } from 'zod';
import type { RegisterTool } from './types.js';
import { handler, ok } from '../result.js';
import { formatAge } from '../format.js';

/** "1234567" → "1 234 567" — keeps big counters readable in the summary line. */
function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US').replace(/,/g, ' ');
}

function fmtGb(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 10 ? String(Math.round(gb)) : gb.toFixed(1);
}


export const registerGetStats: RegisterTool = (server, ctx) => {
  server.registerTool(
    'get_stats',
    {
      title: 'Get account statistics',
      description:
        'One consolidated read of the account\'s activity: creation counts and streak, storage use, ' +
        'generation volume and spend over a 30 or 90 day window (split by day, tool and origin), ' +
        'plus the most-used references, styles and keywords. The first line is a ready-made summary; ' +
        'the JSON block has the detail. Numbers come from a server-side cache — its age is reported, ' +
        'and a stale cache refreshes itself in the background. Costs nothing.',
      inputSchema: {
        days: z.number().optional()
          .describe('Window for the generation numbers: 30 (default) or 90 days.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    handler(ctx, async (args, rc) => {
      const days = args.days ?? 30;
      if (days !== 30 && days !== 90) throw new Error('days must be 30 or 90.');
      const [overview, generations, top] = await Promise.all([
        rc.client.stats.overview(rc.signal),
        rc.client.stats.generations({ days, signal: rc.signal }),
        rc.client.stats.top(rc.signal),
      ]);

      const c = overview.counters;
      const age = overview.cache.ageSeconds === null ? undefined : formatAge(overview.cache.ageSeconds);
      const summary =
        `${fmtInt(c.totalCreations)} creations (${c.weekCreations} this week, streak ${overview.streak.days}d) · ` +
        `${fmtGb(overview.storage.usedBytes)}/${fmtGb(overview.storage.quotaBytes)} GB · ` +
        `${days}d: ${fmtInt(generations.totals.count)} gens, $${generations.totals.costUsd.toFixed(2)} · ` +
        `stats ${age ?? 'fresh'}${age ? ' old' : ''}${overview.cache.stale ? ' (refreshing)' : ''}`;

      return ok(summary, {
        overview: {
          storage: overview.storage,
          counters: overview.counters,
          streak: overview.streak,
          smartSummaries: overview.smartSummaries,
          toolsRecent: overview.toolsRecent,
          cache: overview.cache,
        },
        generations,
        top: {
          topRefs: top.topRefs.slice(0, 8),
          topStyles: top.topStyles.slice(0, 10),
          topKeywords: top.topKeywords.slice(0, 10),
        },
      });
    }),
  );
};
