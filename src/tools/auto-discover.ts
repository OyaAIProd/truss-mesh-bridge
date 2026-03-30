import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { requirePro } from '../lib/license.js';
import { importOpenAPISpec } from '../lib/openapi-importer.js';
import type { DiscoveredService } from '../types.js';

// Common paths where OpenAPI specs are hosted
const COMMON_SPEC_PATHS = [
  '/openapi.json',
  '/openapi.yaml',
  '/swagger.json',
  '/swagger.yaml',
  '/api-docs',
  '/api/docs',
  '/api/openapi.json',
  '/api/swagger.json',
  '/v1/openapi.json',
  '/v2/openapi.json',
  '/v3/openapi.json',
  '/api/v1/openapi.json',
  '/api/v2/openapi.json',
  '/api/v3/openapi.json',
  '/.well-known/openapi.json',
  '/docs/openapi.json',
];

export function registerAutoDiscover(server: McpServer): void {
  server.tool(
    'auto_discover',
    '[Pro] Scan a base URL for OpenAPI specs and auto-register discovered services. ' +
    'Probes common spec paths like /openapi.json, /swagger.json, etc.',
    {
      base_url: z.string().url().optional().describe(
        'Base URL to scan for API specs (e.g., https://api.example.com)'
      ),
      k8s_namespace: z.string().optional().describe(
        'Kubernetes namespace to scan (requires kubectl access — not yet implemented)'
      ),
    },
    async ({ base_url, k8s_namespace }) => {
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

      if (!base_url && !k8s_namespace) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              error: 'Either base_url or k8s_namespace must be provided',
            }),
          }],
          isError: true,
        };
      }

      if (k8s_namespace) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              error: 'Kubernetes namespace scanning coming soon. Use base_url for now.',
              tip: 'You can scan individual service URLs with base_url.',
            }),
          }],
          isError: true,
        };
      }

      try {
        const discovered: DiscoveredService[] = [];
        const autoRegistered: string[] = [];
        const errors: string[] = [];

        // Normalize base URL
        const baseUrlNorm = base_url!.replace(/\/$/, '');

        // Probe each common spec path
        for (const specPath of COMMON_SPEC_PATHS) {
          const specUrl = `${baseUrlNorm}${specPath}`;

          try {
            const response = await fetch(specUrl, {
              method: 'GET',
              headers: {
                'Accept': 'application/json, application/yaml, text/yaml',
                'User-Agent': 'truss-mesh-bridge/1.0.0',
              },
              signal: AbortSignal.timeout(5000),
            });

            if (!response.ok) continue;

            const contentType = response.headers.get('content-type') ?? '';
            const text = await response.text();

            // Quick check: does it look like an OpenAPI spec?
            if (!looksLikeOpenAPI(text)) continue;

            discovered.push({
              name: extractTitle(text) || `service_from_${specPath.replace(/\//g, '_')}`,
              base_url: baseUrlNorm,
              spec_url: specUrl,
              source: 'url_scan',
            });

            // Auto-register
            try {
              const result = await importOpenAPISpec({ specUrl });
              autoRegistered.push(result.service.name);
            } catch (importErr) {
              errors.push(`Failed to import ${specUrl}: ${importErr instanceof Error ? importErr.message : String(importErr)}`);
            }

            // Stop after first successful find for this base URL
            break;

          } catch {
            // Connection error — try next path
          }
        }

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              base_url: baseUrlNorm,
              paths_scanned: COMMON_SPEC_PATHS.length,
              discovered: discovered.map(d => ({
                name: d.name,
                spec_url: d.spec_url,
                source: d.source,
              })),
              auto_registered: autoRegistered,
              errors: errors.length > 0 ? errors : undefined,
              tip: discovered.length === 0
                ? 'No OpenAPI specs found at common paths. Try import_openapi with a direct spec URL.'
                : 'Services auto-registered. Use list_services to see endpoints.',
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

function looksLikeOpenAPI(text: string): boolean {
  return text.includes('"openapi"') ||
    text.includes('"swagger"') ||
    text.includes('openapi:') ||
    text.includes('swagger:') ||
    (text.includes('"paths"') && text.includes('"info"'));
}

function extractTitle(text: string): string | null {
  try {
    const parsed = JSON.parse(text);
    return parsed?.info?.title ?? null;
  } catch {
    // Try YAML-style extraction
    const match = text.match(/title:\s*['"]?([^'"}\n]+)/);
    return match?.[1]?.trim() ?? null;
  }
}
