import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { requirePro } from '../lib/license.js';
import { getAllServices, getEndpointsForService } from '../lib/service-registry.js';

export function registerGenerateMcpConfig(server: McpServer): void {
  server.tool(
    'generate_mcp_config',
    '[Pro] Generate a standalone MCP server package from all registered services. ' +
    'Outputs a complete, deployable configuration in your chosen format: ' +
    'npm package, Docker container, or Claude Code config.',
    {
      output_format: z.enum(['npm', 'docker', 'config']).describe(
        'Output format: "npm" for a publishable package, "docker" for a container, ' +
        '"config" for Claude Code mcp.json config'
      ),
    },
    async ({ output_format }) => {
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
        const services = getAllServices();
        if (services.length === 0) {
          return {
            content: [{
              type: 'text' as const,
              text: JSON.stringify({
                error: 'No services registered. Import an OpenAPI spec first.',
              }),
            }],
            isError: true,
          };
        }

        const allEndpoints = services.flatMap(svc =>
          getEndpointsForService(svc.id).map(ep => ({ ...ep, serviceName: svc.name, baseUrl: svc.baseUrl }))
        );

        switch (output_format) {
          case 'config':
            return generateClaudeConfig(services, allEndpoints);
          case 'npm':
            return generateNpmPackage(services, allEndpoints);
          case 'docker':
            return generateDockerConfig(services, allEndpoints);
        }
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

type EndpointWithService = {
  serviceName: string;
  baseUrl: string;
  toolName: string;
  method: string;
  path: string;
  summary: string;
  description: string;
  parameters: Array<{ name: string; in: string; required?: boolean; description?: string }>;
  requestBody: unknown;
};

function generateClaudeConfig(
  services: Array<{ name: string; baseUrl: string; description: string }>,
  _endpoints: EndpointWithService[]
): { content: Array<{ type: 'text'; text: string }> } {
  const mcpConfig = {
    mcpServers: {
      'mesh-bridge': {
        command: 'npx',
        args: ['truss-mesh-bridge'],
        env: {
          TRUSS_LICENSE_KEY: '${TRUSS_LICENSE_KEY}',
        },
      },
    },
  };

  const serviceList = services.map(s => ({
    name: s.name,
    base_url: s.baseUrl,
    description: s.description,
  }));

  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        format: 'config',
        description: 'Claude Code MCP server configuration',
        files: {
          'mcp.json': mcpConfig,
        },
        registered_services: serviceList,
        instructions: [
          '1. Add the mcp.json content to your Claude Code settings',
          '2. Set TRUSS_LICENSE_KEY in your environment',
          '3. The mesh bridge server will auto-load all registered services',
        ],
      }, null, 2),
    }],
  };
}

function generateNpmPackage(
  services: Array<{ name: string; baseUrl: string; description: string }>,
  endpoints: EndpointWithService[]
): { content: Array<{ type: 'text'; text: string }> } {
  // Generate a standalone index.ts with all tools baked in
  const toolRegistrations = endpoints.map(ep => {
    const paramSchema = ep.parameters
      .filter(p => p.in === 'path' || p.in === 'query')
      .map(p => `      ${p.name}: z.string()${p.required ? '' : '.optional()'}${p.description ? `.describe("${p.description.replace(/"/g, '\\"')}")` : ''}`)
      .join(',\n');

    return `
  server.tool(
    '${ep.toolName}',
    '${(ep.summary || ep.description || `${ep.method} ${ep.path}`).replace(/'/g, "\\'")}',
    {
${paramSchema}
    },
    async (params) => {
      const result = await proxyTo('${ep.baseUrl}', '${ep.method}', '${ep.path}', params);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
  );`;
  }).join('\n');

  const packageJson = {
    name: 'my-mesh-bridge',
    version: '1.0.0',
    type: 'module',
    dependencies: {
      '@modelcontextprotocol/sdk': '^1.12.0',
      'zod': '^3.23.0',
    },
  };

  const indexTs = `#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'my-mesh-bridge', version: '1.0.0' });

async function proxyTo(baseUrl, method, path, params) {
  let url = baseUrl + path;
  for (const [k, v] of Object.entries(params)) {
    url = url.replace('{' + k + '}', encodeURIComponent(String(v)));
  }
  const resp = await fetch(url, { method, headers: { 'Accept': 'application/json' } });
  return { status: resp.status, body: await resp.json() };
}
${toolRegistrations}

const transport = new StdioServerTransport();
await server.connect(transport);
`;

  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        format: 'npm',
        description: 'Standalone npm package with all service tools baked in',
        files: {
          'package.json': packageJson,
          'index.ts': indexTs,
        },
        services_included: services.map(s => s.name),
        total_tools: endpoints.length,
        instructions: [
          '1. Save these files to a new directory',
          '2. Run: npm install && npx tsx index.ts',
          '3. Or compile with tsc and run with node',
        ],
      }, null, 2),
    }],
  };
}

function generateDockerConfig(
  services: Array<{ name: string; baseUrl: string; description: string }>,
  endpoints: EndpointWithService[]
): { content: Array<{ type: 'text'; text: string }> } {
  const dockerfile = `FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --production
COPY index.ts ./
CMD ["npx", "tsx", "index.ts"]
`;

  const composeYaml = `version: '3.8'
services:
  mesh-bridge:
    build: .
    stdin_open: true
    environment:
      - TRUSS_LICENSE_KEY=\${TRUSS_LICENSE_KEY}
`;

  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        format: 'docker',
        description: 'Docker container configuration for the mesh bridge',
        files: {
          'Dockerfile': dockerfile,
          'docker-compose.yaml': composeYaml,
        },
        services_included: services.map(s => s.name),
        total_tools: endpoints.length,
        instructions: [
          '1. Save the npm package files (from generate_mcp_config with format=npm) alongside these Docker files',
          '2. Run: docker compose build && docker compose up',
          '3. Connect to the container via stdio for MCP communication',
        ],
      }, null, 2),
    }],
  };
}
