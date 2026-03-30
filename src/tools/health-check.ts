import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { runHealthChecks } from '../lib/monitor.js';

export function registerHealthCheck(server: McpServer): void {
  server.tool(
    'health_check',
    'Check the health of all registered services. Attempts to reach each service ' +
    'and reports status, latency, and any errors. Results are logged for monitoring.',
    {},
    async () => {
      try {
        const results = await runHealthChecks();

        const healthy = results.filter(r => r.status === 'healthy').length;
        const unhealthy = results.filter(r => r.status === 'unhealthy').length;

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              summary: {
                total: results.length,
                healthy,
                unhealthy,
                unknown: results.length - healthy - unhealthy,
              },
              services: results,
            }, null, 2),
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
