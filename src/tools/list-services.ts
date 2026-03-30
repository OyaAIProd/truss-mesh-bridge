import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { getAllServices, getEndpointsForService, getLatestHealth } from '../lib/service-registry.js';

export function registerListServices(server: McpServer): void {
  server.tool(
    'list_services',
    'List all registered services and their endpoints. Shows service name, base URL, ' +
    'all available endpoints with their tool names, and health status.',
    {},
    async () => {
      try {
        const services = getAllServices();

        if (services.length === 0) {
          return {
            content: [{
              type: 'text' as const,
              text: JSON.stringify({
                services: [],
                total: 0,
                tip: 'No services registered. Use import_openapi to add a service.',
              }, null, 2),
            }],
          };
        }

        const result = services.map(svc => {
          const endpoints = getEndpointsForService(svc.id);
          const health = getLatestHealth(svc.id);

          return {
            service_name: svc.name,
            base_url: svc.baseUrl,
            description: svc.description,
            spec_url: svc.specUrl,
            health_status: health?.status ?? 'unknown',
            health_latency_ms: health?.latencyMs ?? null,
            last_health_check: health?.checkedAt ?? null,
            endpoint_count: endpoints.length,
            endpoints: endpoints.map(ep => ({
              tool_name: ep.toolName,
              method: ep.method,
              path: ep.path,
              summary: ep.summary,
              parameters: ep.parameters.map(p => ({
                name: p.name,
                in: p.in,
                required: p.required ?? false,
                description: p.description ?? '',
              })),
              has_request_body: ep.requestBody !== null,
            })),
            registered_at: svc.createdAt,
            updated_at: svc.updatedAt,
          };
        });

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              services: result,
              total_services: result.length,
              total_endpoints: result.reduce((sum, s) => sum + s.endpoint_count, 0),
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
