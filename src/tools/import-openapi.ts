import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { importOpenAPISpec } from '../lib/openapi-importer.js';

export function registerImportOpenapi(server: McpServer): void {
  server.tool(
    'import_openapi',
    'Import an OpenAPI spec (JSON or YAML) and register all its endpoints as MCP tools. ' +
    'Provide either a URL to fetch the spec from or the raw spec content. ' +
    'Each API endpoint becomes a callable tool through the mesh bridge.',
    {
      spec_url: z.string().url().optional().describe(
        'URL to fetch the OpenAPI spec from (e.g., https://petstore3.swagger.io/api/v3/openapi.json)'
      ),
      spec_content: z.string().optional().describe(
        'Raw OpenAPI spec content (JSON or YAML string). Use this if the spec is not hosted at a URL.'
      ),
    },
    async ({ spec_url, spec_content }) => {
      if (!spec_url && !spec_content) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              error: 'Either spec_url or spec_content must be provided',
            }),
          }],
          isError: true,
        };
      }

      try {
        const result = await importOpenAPISpec({
          specUrl: spec_url,
          specContent: spec_content,
        });

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              success: true,
              service_name: result.service.name,
              base_url: result.service.baseUrl,
              services_registered: 1,
              endpoints_created: result.endpoints.length,
              tools_created: result.toolsCreated,
              description: result.service.description,
              tip: `Use call_service to invoke any endpoint, or list_services to see all registered services.`,
            }, null, 2),
          }],
        };
      } catch (err) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
              tip: 'Ensure the spec is valid OpenAPI 3.x or Swagger 2.x format.',
            }),
          }],
          isError: true,
        };
      }
    }
  );
}
