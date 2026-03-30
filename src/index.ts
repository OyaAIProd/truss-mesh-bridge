#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

// Tool registrations
import { registerImportOpenapi } from './tools/import-openapi.js';
import { registerListServices } from './tools/list-services.js';
import { registerCallService } from './tools/call-service.js';
import { registerHealthCheck } from './tools/health-check.js';
import { registerAutoDiscover } from './tools/auto-discover.js';
import { registerGenerateMcpConfig } from './tools/generate-mcp-config.js';
import { registerAggregateQuery } from './tools/aggregate-query.js';
import { registerMonitorMesh } from './tools/monitor-mesh.js';

// Library
import { closeDb } from './lib/service-registry.js';
import { getLicenseStatus } from './lib/license.js';

const server = new McpServer({
  name: 'truss-mesh-bridge',
  version: '1.0.0',
});

// ── Free Tier Tools ─────────────────────────────────────────────────

registerImportOpenapi(server);
registerListServices(server);
registerCallService(server);
registerHealthCheck(server);

// ── Pro Tier Tools ($49/mo) ─────────────────────────────────────────

registerAutoDiscover(server);
registerGenerateMcpConfig(server);
registerAggregateQuery(server);
registerMonitorMesh(server);

// ── Start Server ────────────────────────────────────────────────────

async function main(): Promise<void> {
  const transport = new StdioServerTransport();

  // Clean shutdown
  process.on('SIGINT', () => {
    closeDb();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    closeDb();
    process.exit(0);
  });

  // Log license status on startup
  const license = await getLicenseStatus();
  if (license.tier === 'free') {
    process.stderr.write(
      '[mesh-bridge] Running in free tier. ' +
      'Pro features (auto-discover, generate, aggregate, monitor) require a license: $49/mo at https://truss.dev/mesh-bridge\n'
    );
  } else {
    process.stderr.write('[mesh-bridge] Pro license active.\n');
  }

  await server.connect(transport);
}

main().catch((err) => {
  console.error('Fatal error starting MCP server:', err);
  closeDb();
  process.exit(1);
});
