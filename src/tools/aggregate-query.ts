import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { requirePro } from '../lib/license.js';
import { routeAggregateQuery } from '../lib/ai-router.js';

export function registerAggregateQuery(server: McpServer): void {
  server.tool(
    'aggregate_query',
    '[Pro] Query across multiple services with a single natural language request. ' +
    'An AI router determines which services to call, executes the requests, and ' +
    'synthesizes the results into a unified answer. Requires TRUSS_AI_API_KEY or ANTHROPIC_API_KEY.',
    {
      question: z.string().describe(
        'Natural language question to answer using the registered services ' +
        '(e.g., "How many pets are available and what are the store inventory levels?")'
      ),
    },
    async ({ question }) => {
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
        const result = await routeAggregateQuery(question);

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              answer: result.answer,
              services_called: result.services_called,
              total_time_ms: result.total_time_ms,
            }, null, 2),
          }],
        };
      } catch (err) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
              tip: 'Ensure TRUSS_AI_API_KEY or ANTHROPIC_API_KEY is set, and that services are registered.',
            }),
          }],
          isError: true,
        };
      }
    }
  );
}
