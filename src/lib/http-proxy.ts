import { getConfig } from './config.js';
import { logRequest, findEndpointByToolName } from './service-registry.js';
import type { ProxyRequest, ProxyResponse, RegisteredEndpoint, RegisteredService } from '../types.js';

/**
 * Forward a request to a registered service endpoint.
 * Handles path parameter substitution, query params, request body,
 * retries with exponential backoff, and request logging.
 */
export async function proxyRequest(req: ProxyRequest): Promise<ProxyResponse> {
  const config = getConfig();

  // Resolve the endpoint from registry
  const endpoint = findEndpointByToolName(
    generateLookupToolName(req.service, req.endpoint, req.method)
  );

  let baseUrl: string;
  let resolvedPath: string;
  let serviceId: number;
  let endpointId: number;

  if (endpoint) {
    baseUrl = endpoint.service.baseUrl;
    resolvedPath = endpoint.path;
    serviceId = endpoint.service.id;
    endpointId = endpoint.id;
  } else {
    // Fallback: try to resolve service by name and use endpoint as raw path
    const { getAllServices } = await import('./service-registry.js');
    const services = getAllServices();
    const service = services.find(
      s => s.name === req.service || s.name.toLowerCase() === req.service.toLowerCase()
    );
    if (!service) {
      throw new Error(`Service "${req.service}" not found. Use list_services to see available services.`);
    }
    baseUrl = service.baseUrl;
    resolvedPath = req.endpoint;
    serviceId = service.id;
    endpointId = 0;
  }

  // Substitute path parameters: /pets/{petId} → /pets/123
  const params = req.params ?? {};
  let finalPath = resolvedPath;
  const queryParams: Record<string, string> = {};

  for (const [key, value] of Object.entries(params)) {
    const placeholder = `{${key}}`;
    if (finalPath.includes(placeholder)) {
      finalPath = finalPath.replace(placeholder, encodeURIComponent(String(value)));
    } else {
      // Non-path params go as query params for GET/DELETE, ignored for body methods
      queryParams[key] = String(value);
    }
  }

  // Build URL
  let url = `${baseUrl.replace(/\/$/, '')}${finalPath}`;
  const method = req.method.toUpperCase();

  // Add query params
  if (['GET', 'DELETE', 'HEAD'].includes(method) && Object.keys(queryParams).length > 0) {
    const qs = new URLSearchParams(queryParams).toString();
    url += url.includes('?') ? `&${qs}` : `?${qs}`;
  }

  // Build headers
  const headers: Record<string, string> = {
    'Accept': 'application/json',
    'User-Agent': 'truss-mesh-bridge/1.0.0',
    ...(config.defaultHeaders ?? {}),
    ...(req.headers ?? {}),
  };

  if (req.body !== undefined && !['GET', 'HEAD'].includes(method)) {
    headers['Content-Type'] = 'application/json';
  }

  // Execute with retries
  let lastError: Error | null = null;
  const startTime = Date.now();

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    if (attempt > 0) {
      // Exponential backoff: 1s, 2s, 4s...
      const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
      await new Promise(resolve => setTimeout(resolve, delay));
    }

    try {
      const response = await fetch(url, {
        method,
        headers,
        body: req.body !== undefined && !['GET', 'HEAD'].includes(method)
          ? JSON.stringify(req.body)
          : undefined,
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      });

      const timingMs = Date.now() - startTime;

      // Parse response
      let responseBody: unknown;
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('json')) {
        responseBody = await response.json();
      } else {
        responseBody = await response.text();
      }

      // Extract response headers
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });

      // Log the request
      logRequest({
        serviceId,
        endpointId,
        method,
        path: finalPath,
        statusCode: response.status,
        latencyMs: timingMs,
        error: response.ok ? null : `HTTP ${response.status}`,
        requestedAt: new Date().toISOString(),
      });

      // Don't retry on client errors (4xx)
      if (response.status >= 400 && response.status < 500) {
        return {
          status: response.status,
          headers: responseHeaders,
          body: responseBody,
          timing_ms: timingMs,
        };
      }

      // Retry on 5xx
      if (response.status >= 500 && attempt < config.maxRetries) {
        lastError = new Error(`HTTP ${response.status}`);
        continue;
      }

      return {
        status: response.status,
        headers: responseHeaders,
        body: responseBody,
        timing_ms: timingMs,
      };

    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));

      // Log failed request
      logRequest({
        serviceId,
        endpointId,
        method,
        path: finalPath,
        statusCode: 0,
        latencyMs: Date.now() - startTime,
        error: lastError.message,
        requestedAt: new Date().toISOString(),
      });

      if (attempt >= config.maxRetries) break;
    }
  }

  throw new Error(
    `Request to ${method} ${url} failed after ${config.maxRetries + 1} attempts: ${lastError?.message}`
  );
}

/**
 * Check if a service is reachable by making a lightweight request.
 */
export async function checkServiceHealth(
  baseUrl: string,
  timeoutMs = 5000
): Promise<{ healthy: boolean; latencyMs: number; statusCode: number | null; error: string | null }> {
  const start = Date.now();

  try {
    // Try common health endpoints
    const healthPaths = ['/health', '/healthz', '/api/health', '/', '/status'];

    for (const path of healthPaths) {
      try {
        const url = `${baseUrl.replace(/\/$/, '')}${path}`;
        const response = await fetch(url, {
          method: 'GET',
          headers: { 'User-Agent': 'truss-mesh-bridge/1.0.0' },
          signal: AbortSignal.timeout(timeoutMs),
        });

        const latency = Date.now() - start;

        if (response.status < 500) {
          return {
            healthy: true,
            latencyMs: latency,
            statusCode: response.status,
            error: null,
          };
        }
      } catch {
        // Try next path
      }
    }

    return {
      healthy: false,
      latencyMs: Date.now() - start,
      statusCode: null,
      error: 'No healthy endpoint found',
    };
  } catch (err) {
    return {
      healthy: false,
      latencyMs: Date.now() - start,
      statusCode: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Generate a tool name lookup key from service/endpoint/method.
 * This handles the common case where the user provides the
 * tool name directly or a combination of service + endpoint.
 */
function generateLookupToolName(service: string, endpoint: string, method: string): string {
  // If the endpoint already looks like a tool name, try it directly
  if (endpoint.includes('_') && !endpoint.startsWith('/')) {
    return endpoint;
  }

  // Generate from parts
  const pathPart = endpoint
    .replace(/\{[^}]+\}/g, 'by_id')
    .replace(/^\//, '')
    .replace(/[^a-z0-9]+/gi, '_')
    .toLowerCase()
    .replace(/_+/g, '_')
    .replace(/_+$/, '');

  const serviceName = service
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  return `${serviceName}_${method.toLowerCase()}_${pathPart}`;
}
