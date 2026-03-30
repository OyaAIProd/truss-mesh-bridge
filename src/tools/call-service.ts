import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { proxyRequest } from '../lib/http-proxy.js';

export function registerCallService(server: McpServer): void {
  server.tool(
    'call_service',
    'Call any registered service endpoint. Specify the service name, endpoint path or tool name, ' +
    'HTTP method, and optional parameters/body. Handles path parameter substitution, ' +
    'query parameters, retries, and tracks latency.',
    {
      service: z.string().describe('Service name (as shown by list_services)'),
      endpoint: z.string().describe('Endpoint path (e.g., /pets/{petId}) or tool name'),
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
        .describe('HTTP method'),
      params: z.record(z.string(), z.any()).optional().describe(
        'Parameters — path params substituted into URL, others become query params'
      ),
      body: z.any().optional().describe('Request body (for POST/PUT/PATCH)'),
      headers: z.record(z.string(), z.string()).optional().describe('Additional headers to include'),
    },
    async ({ service, endpoint, method, params, body, headers }) => {
      try {
        const result = await proxyRequest({
          service,
          endpoint,
          method,
          params: params as Record<string, unknown> | undefined,
          body,
          headers,
        });

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              status: result.status,
              timing_ms: result.timing_ms,
              headers: result.headers,
              body: result.body,
            }, null, 2),
          }],
        };
      } catch (err) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
              tip: 'Use list_services to see available services and endpoints.',
            }),
          }],
          isError: true,
        };
      }
    }
  );
}
