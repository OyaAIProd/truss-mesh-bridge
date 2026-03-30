import { getConfig } from './config.js';
import { getAllServices, getEndpointsForService } from './service-registry.js';
import { proxyRequest } from './http-proxy.js';
import type { AggregateQueryResult, RegisteredEndpoint, RegisteredService } from '../types.js';

interface AIServiceCall {
  service: string;
  endpoint: string;
  method: string;
  params?: Record<string, unknown>;
  body?: unknown;
}

/**
 * Route a natural language query across the service mesh.
 *
 * 1. Build a catalog of all registered services + endpoints
 * 2. Ask the AI to pick which services/endpoints to call
 * 3. Execute those calls
 * 4. Ask the AI to synthesize the results
 */
export async function routeAggregateQuery(question: string): Promise<AggregateQueryResult> {
  const config = getConfig();
  const startTime = Date.now();

  if (!config.aiApiKey) {
    throw new Error(
      'AI routing requires an API key. Set TRUSS_AI_API_KEY, ANTHROPIC_API_KEY, or OPENAI_API_KEY.'
    );
  }

  // Build the service catalog
  const catalog = buildServiceCatalog();
  if (catalog.length === 0) {
    throw new Error('No services registered. Import an OpenAPI spec first using import_openapi.');
  }

  // Step 1: Ask AI to plan the calls
  const planPrompt = buildPlanPrompt(question, catalog);
  const plan = await callAI(planPrompt);
  const serviceCalls = parsePlan(plan);

  if (serviceCalls.length === 0) {
    return {
      answer: `I could not determine which services to call for: "${question}". Available services: ${catalog.map(c => c.service).join(', ')}`,
      services_called: [],
      total_time_ms: Date.now() - startTime,
    };
  }

  // Step 2: Execute all planned calls in parallel
  const callResults: Array<{
    call: AIServiceCall;
    result: unknown;
    status: number;
    error: string | null;
  }> = [];

  const callPromises = serviceCalls.map(async (call) => {
    try {
      const result = await proxyRequest({
        service: call.service,
        endpoint: call.endpoint,
        method: call.method,
        params: call.params,
        body: call.body,
      });
      return { call, result: result.body, status: result.status, error: null };
    } catch (err) {
      return {
        call,
        result: null,
        status: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  const results = await Promise.allSettled(callPromises);
  for (const r of results) {
    if (r.status === 'fulfilled') {
      callResults.push(r.value);
    }
  }

  // Step 3: Synthesize results
  const synthesisPrompt = buildSynthesisPrompt(question, callResults);
  const answer = await callAI(synthesisPrompt);

  return {
    answer,
    services_called: callResults.map(r => ({
      service: r.call.service,
      endpoint: r.call.endpoint,
      method: r.call.method,
      status: r.status,
    })),
    total_time_ms: Date.now() - startTime,
  };
}

// ── Catalog Building ────────────────────────────────────────────────

interface CatalogEntry {
  service: string;
  description: string;
  baseUrl: string;
  endpoints: Array<{
    method: string;
    path: string;
    toolName: string;
    summary: string;
    params: string[];
    hasBody: boolean;
  }>;
}

function buildServiceCatalog(): CatalogEntry[] {
  const services = getAllServices();
  const catalog: CatalogEntry[] = [];

  for (const svc of services) {
    const endpoints = getEndpointsForService(svc.id);
    catalog.push({
      service: svc.name,
      description: svc.description,
      baseUrl: svc.baseUrl,
      endpoints: endpoints.map(ep => ({
        method: ep.method,
        path: ep.path,
        toolName: ep.toolName,
        summary: ep.summary || ep.description,
        params: ep.parameters.map(p => `${p.name} (${p.in}${p.required ? ', required' : ''})`),
        hasBody: ep.requestBody !== null,
      })),
    });
  }

  return catalog;
}

// ── Prompt Construction ─────────────────────────────────────────────

function buildPlanPrompt(question: string, catalog: CatalogEntry[]): string {
  const catalogText = catalog.map(svc => {
    const epList = svc.endpoints.map(ep => {
      const params = ep.params.length > 0 ? ` [params: ${ep.params.join(', ')}]` : '';
      const body = ep.hasBody ? ' [accepts body]' : '';
      return `    ${ep.method} ${ep.path} — ${ep.summary}${params}${body}`;
    }).join('\n');

    return `  Service: ${svc.service}\n  Description: ${svc.description}\n  Base URL: ${svc.baseUrl}\n  Endpoints:\n${epList}`;
  }).join('\n\n');

  return `You are an API routing assistant. Given a user question and a catalog of available services, determine which API calls to make.

SERVICE CATALOG:
${catalogText}

USER QUESTION: ${question}

Respond with a JSON array of API calls to make. Each call should have:
- service: the service name
- endpoint: the path (with parameter placeholders if needed)
- method: HTTP method
- params: object of parameters (optional)
- body: request body (optional)

Example response:
[{"service": "petstore", "endpoint": "/pets", "method": "GET", "params": {"limit": 10}}]

If the question cannot be answered by any available service, respond with an empty array: []

JSON response:`;
}

function buildSynthesisPrompt(
  question: string,
  results: Array<{ call: AIServiceCall; result: unknown; status: number; error: string | null }>
): string {
  const resultText = results.map((r, i) => {
    const status = r.error ? `ERROR: ${r.error}` : `HTTP ${r.status}`;
    const body = r.result ? JSON.stringify(r.result, null, 2).slice(0, 2000) : 'null';
    return `Call ${i + 1}: ${r.call.method} ${r.call.service}${r.call.endpoint}\nStatus: ${status}\nResponse:\n${body}`;
  }).join('\n\n');

  return `You are a helpful assistant. The user asked a question and we queried multiple APIs. Synthesize the results into a clear, concise answer.

USER QUESTION: ${question}

API RESULTS:
${resultText}

Provide a clear, direct answer to the user's question based on these API results:`;
}

// ── AI Call ──────────────────────────────────────────────────────────

async function callAI(prompt: string): Promise<string> {
  const config = getConfig();
  const apiKey = config.aiApiKey!;
  const model = config.aiModel || 'claude-sonnet-4-20250514';
  const baseUrl = config.aiBaseUrl || 'https://api.anthropic.com/v1';

  // Detect if using Anthropic or OpenAI-compatible API
  const isAnthropic = baseUrl.includes('anthropic.com');

  if (isAnthropic) {
    return callAnthropic(baseUrl, apiKey, model, prompt);
  } else {
    return callOpenAICompatible(baseUrl, apiKey, model, prompt);
  }
}

async function callAnthropic(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string
): Promise<string> {
  const response = await fetch(`${baseUrl}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Anthropic API error: ${response.status} — ${err}`);
  }

  const body = await response.json() as {
    content: Array<{ type: string; text?: string }>;
  };

  const textBlock = body.content.find(c => c.type === 'text');
  return textBlock?.text ?? '';
}

async function callOpenAICompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string
): Promise<string> {
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 4096,
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`AI API error: ${response.status} — ${err}`);
  }

  const body = await response.json() as {
    choices: Array<{ message: { content: string } }>;
  };

  return body.choices[0]?.message?.content ?? '';
}

// ── Plan Parsing ────────────────────────────────────────────────────

function parsePlan(aiResponse: string): AIServiceCall[] {
  try {
    // Extract JSON array from the response (handle markdown fences)
    const jsonMatch = aiResponse.match(/\[[\s\S]*?\]/);
    if (!jsonMatch) return [];

    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed)) return [];

    return parsed.filter((item: unknown): item is AIServiceCall => {
      if (typeof item !== 'object' || item === null) return false;
      const obj = item as Record<string, unknown>;
      return typeof obj.service === 'string' &&
        typeof obj.endpoint === 'string' &&
        typeof obj.method === 'string';
    });
  } catch {
    return [];
  }
}
