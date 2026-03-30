import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { requirePro } from '../lib/license.js';
import { getMonitorData } from '../lib/monitor.js';

export function registerMonitorMesh(server: McpServer): void {
  server.tool(
    'monitor_mesh',
    '[Pro] Real-time monitoring dashboard data for all registered services. ' +
    'Shows total requests, error rates, latency percentiles, per-service breakdowns, ' +
    'and alerts for degraded services.',
    {
      window_minutes: z.number().min(1).max(10080).optional().describe(
        'Time window in minutes to aggregate stats over (default: 60, max: 10080 = 7 days)'
      ),
    },
    async ({ window_minutes }) => {
      try {
        await requirePro();
      } catch (err) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
              tier: 'free',
              upgrade_url: 'https://truss.dev/mesh-bridge',
              price: '$49/mo',
            }),
          }],
          isError: true,
        };
      }

      try {
        const windowMins = window_minutes ?? 60;
        const data = getMonitorData(windowMins);

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify(data, null, 2),
          }],
        };
      } catch (err) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
            }),
          }],
          isError: true,
        };
      }
    }
  );
}
