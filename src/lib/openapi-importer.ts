import yaml from 'js-yaml';
import {
  registerService,
  registerEndpoint,
  clearEndpointsForService,
  getEndpointsForService,
} from './service-registry.js';
import type {
  OpenAPISpec,
  OpenAPIOperation,
  OpenAPIParameter,
  OpenAPIRequestBody,
  OpenAPISchema,
  RegisteredEndpoint,
  RegisteredService,
} from '../types.js';

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'] as const;

/**
 * Import an OpenAPI spec from a URL or raw content.
 * Parses the spec, registers the service and all endpoints.
 */
export async function importOpenAPISpec(opts: {
  specUrl?: string;
  specContent?: string;
}): Promise<{
  service: RegisteredService;
  endpoints: RegisteredEndpoint[];
  toolsCreated: string[];
}> {
  let rawContent: string;

  if (opts.specUrl) {
    const response = await fetch(opts.specUrl, {
      headers: { 'Accept': 'application/json, application/yaml, text/yaml' },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch spec from ${opts.specUrl}: ${response.status} ${response.statusText}`);
    }
    rawContent = await response.text();
  } else if (opts.specContent) {
    rawContent = opts.specContent;
  } else {
    throw new Error('Either spec_url or spec_content must be provided');
  }

  // Parse JSON or YAML
  const spec = parseSpec(rawContent);

  // Validate minimum structure
  if (!spec.info?.title) {
    throw new Error('Invalid OpenAPI spec: missing info.title');
  }
  if (!spec.paths || Object.keys(spec.paths).length === 0) {
    throw new Error('Invalid OpenAPI spec: no paths defined');
  }

  // Determine service name and base URL
  const serviceName = sanitizeServiceName(spec.info.title);
  const baseUrl = resolveBaseUrl(spec, opts.specUrl);

  // Register the service
  const service = registerService(
    serviceName,
    baseUrl,
    opts.specUrl ?? null,
    spec.info.description || `${spec.info.title} v${spec.info.version}`
  );

  // Clear existing endpoints for re-import
  clearEndpointsForService(service.id);

  // Register all endpoints
  const toolsCreated: string[] = [];

  for (const [path, pathItem] of Object.entries(spec.paths)) {
    // Path-level parameters apply to all operations
    const pathParams = pathItem.parameters ?? [];

    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;

      const toolName = generateToolName(serviceName, method, path, operation);

      // Merge path-level and operation-level parameters
      const allParams = mergeParameters(pathParams, operation.parameters ?? []);

      const reqBody = normalizeRequestBody(operation.requestBody);
      const responseSchema = extractResponseSchema(operation);

      registerEndpoint(
        service.id,
        path,
        method.toUpperCase(),
        operation.operationId ?? null,
        operation.summary ?? '',
        operation.description ?? operation.summary ?? '',
        allParams,
        reqBody,
        responseSchema,
        toolName
      );

      toolsCreated.push(toolName);
    }
  }

  const endpoints = getEndpointsForService(service.id);

  return { service, endpoints, toolsCreated };
}

// ── Parsing ─────────────────────────────────────────────────────────

function parseSpec(raw: string): OpenAPISpec {
  // Try JSON first
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as OpenAPISpec;
    } catch (e) {
      throw new Error(`Failed to parse spec as JSON: ${(e as Error).message}`);
    }
  }

  // Try YAML
  try {
    const parsed = yaml.load(trimmed);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('YAML parsed to non-object');
    }
    return parsed as OpenAPISpec;
  } catch (e) {
    throw new Error(`Failed to parse spec as YAML: ${(e as Error).message}`);
  }
}

// ── Naming ──────────────────────────────────────────────────────────

function sanitizeServiceName(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 50);
}

function generateToolName(
  serviceName: string,
  method: string,
  path: string,
  operation: OpenAPIOperation
): string {
  // Prefer operationId if available
  if (operation.operationId) {
    const cleaned = operation.operationId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `${serviceName}_${cleaned}`;
  }

  // Generate from method + path
  const pathPart = path
    .replace(/\{[^}]+\}/g, 'by_id')  // {petId} → by_id
    .replace(/^\//, '')
    .replace(/[^a-z0-9]+/gi, '_')
    .toLowerCase()
    .replace(/_+/g, '_')
    .replace(/_+$/, '');

  return `${serviceName}_${method}_${pathPart}`;
}

// ── URL Resolution ──────────────────────────────────────────────────

function resolveBaseUrl(spec: OpenAPISpec, specUrl?: string): string {
  // OpenAPI 3.x: servers array
  if (spec.servers && spec.servers.length > 0) {
    const url = spec.servers[0].url;
    // Handle relative URLs
    if (url.startsWith('/') && specUrl) {
      const base = new URL(specUrl);
      return `${base.protocol}//${base.host}${url}`;
    }
    return url;
  }

  // Swagger 2.x fallback
  const swagger = spec as unknown as { host?: string; basePath?: string; schemes?: string[] };
  if (swagger.host) {
    const scheme = swagger.schemes?.[0] ?? 'https';
    const basePath = swagger.basePath ?? '';
    return `${scheme}://${swagger.host}${basePath}`;
  }

  // Last resort: derive from spec URL
  if (specUrl) {
    const url = new URL(specUrl);
    return `${url.protocol}//${url.host}`;
  }

  return 'http://localhost:8080';
}

// ── Parameter Handling ──────────────────────────────────────────────

function mergeParameters(
  pathParams: OpenAPIParameter[],
  opParams: OpenAPIParameter[]
): OpenAPIParameter[] {
  // Operation parameters override path parameters (by name + in)
  const merged = new Map<string, OpenAPIParameter>();

  for (const p of pathParams) {
    merged.set(`${p.in}:${p.name}`, p);
  }
  for (const p of opParams) {
    merged.set(`${p.in}:${p.name}`, p);
  }

  return Array.from(merged.values());
}

function normalizeRequestBody(
  body: OpenAPIRequestBody | undefined
): OpenAPIRequestBody | null {
  if (!body) return null;
  return body;
}

function extractResponseSchema(
  operation: OpenAPIOperation
): Record<string, unknown> | null {
  if (!operation.responses) return null;

  // Look for 200, 201, or first 2xx
  const successCode = Object.keys(operation.responses)
    .find(code => code.startsWith('2'));

  if (!successCode) return null;

  const response = operation.responses[successCode];
  if (!response?.content) return null;

  const jsonContent = response.content['application/json'];
  if (!jsonContent?.schema) return null;

  return jsonContent.schema as Record<string, unknown>;
}

// ── Schema → Zod-compatible Description ─────────────────────────────

export function schemaToDescription(schema: OpenAPISchema, indent = 0): string {
  const prefix = '  '.repeat(indent);

  if (schema.$ref) {
    return `${prefix}(reference: ${schema.$ref})`;
  }

  switch (schema.type) {
    case 'object': {
      const lines: string[] = [`${prefix}object:`];
      if (schema.properties) {
        for (const [key, prop] of Object.entries(schema.properties)) {
          const required = schema.required?.includes(key) ? ' (required)' : '';
          const desc = prop.description ? ` — ${prop.description}` : '';
          lines.push(`${prefix}  ${key}: ${prop.type ?? 'any'}${required}${desc}`);
        }
      }
      return lines.join('\n');
    }
    case 'array':
      return `${prefix}array of ${schema.items?.type ?? 'any'}`;
    default:
      return `${prefix}${schema.type ?? 'any'}${schema.description ? ` — ${schema.description}` : ''}`;
  }
}
