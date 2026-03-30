import { readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Set test data dir
process.env.TRUSS_DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '.test-data-call');

import { importOpenAPISpec } from '../src/lib/openapi-importer.js';
import {
  getAllServices,
  getEndpointsForService,
  findEndpointByToolName,
  getAggregateStats,
  closeDb,
} from '../src/lib/service-registry.js';
import { getMonitorData } from '../src/lib/monitor.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

interface EvalResult {
  name: string;
  passed: boolean;
  details: string;
}

export async function runCallEvals(): Promise<{
  results: EvalResult[];
  passed: number;
  failed: number;
}> {
  const results: EvalResult[] = [];

  // Setup: import the petstore spec
  const specPath = join(__dirname, '..', 'examples', 'petstore-spec.json');
  const specContent = readFileSync(specPath, 'utf-8');
  await importOpenAPISpec({ specContent });

  // Also import multi-service spec
  const multiPath = join(__dirname, '..', 'examples', 'multi-service.json');
  const multiContent = readFileSync(multiPath, 'utf-8');
  await importOpenAPISpec({ specContent: multiContent });

  // ── Test 1: Find endpoint by tool name ────────────────────────────

  try {
    const endpoint = findEndpointByToolName('petstore_getpetbyid');

    const passed = endpoint !== null &&
      endpoint.method === 'GET' &&
      endpoint.path === '/pet/{petId}' &&
      endpoint.service.name === 'petstore';

    results.push({
      name: 'Find endpoint by tool name',
      passed,
      details: passed
        ? `Found: ${endpoint!.method} ${endpoint!.path} on ${endpoint!.service.name}`
        : `endpoint=${JSON.stringify(endpoint)}`,
    });
  } catch (err) {
    results.push({
      name: 'Find endpoint by tool name',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 2: Multiple services coexist ─────────────────────────────

  try {
    const services = getAllServices();
    const hasPetstore = services.some(s => s.name === 'petstore');
    const hasAcme = services.some(s => s.name === 'acme_microservices');

    const passed = hasPetstore && hasAcme && services.length >= 2;

    results.push({
      name: 'Multiple services coexist in registry',
      passed,
      details: passed
        ? `${services.length} services: ${services.map(s => s.name).join(', ')}`
        : `petstore=${hasPetstore}, acme=${hasAcme}, total=${services.length}`,
    });
  } catch (err) {
    results.push({
      name: 'Multiple services coexist in registry',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 3: Endpoint count per service ────────────────────────────

  try {
    const services = getAllServices();
    const petstore = services.find(s => s.name === 'petstore')!;
    const acme = services.find(s => s.name === 'acme_microservices')!;

    const petstoreEndpoints = getEndpointsForService(petstore.id);
    const acmeEndpoints = getEndpointsForService(acme.id);

    const petstoreOk = petstoreEndpoints.length >= 10;
    const acmeOk = acmeEndpoints.length >= 8;

    const passed = petstoreOk && acmeOk;

    results.push({
      name: 'Correct endpoint counts per service',
      passed,
      details: passed
        ? `petstore=${petstoreEndpoints.length}, acme=${acmeEndpoints.length}`
        : `petstore=${petstoreEndpoints.length} (>= 10: ${petstoreOk}), acme=${acmeEndpoints.length} (>= 8: ${acmeOk})`,
    });
  } catch (err) {
    results.push({
      name: 'Correct endpoint counts per service',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 4: Tool name uniqueness ──────────────────────────────────

  try {
    const services = getAllServices();
    const allToolNames: string[] = [];

    for (const svc of services) {
      const endpoints = getEndpointsForService(svc.id);
      for (const ep of endpoints) {
        allToolNames.push(ep.toolName);
      }
    }

    const uniqueNames = new Set(allToolNames);
    const passed = uniqueNames.size === allToolNames.length;

    results.push({
      name: 'Tool names are globally unique',
      passed,
      details: passed
        ? `${allToolNames.length} tools, all unique`
        : `${allToolNames.length} tools, ${uniqueNames.size} unique (${allToolNames.length - uniqueNames.size} duplicates)`,
    });
  } catch (err) {
    results.push({
      name: 'Tool names are globally unique',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 5: Monitor data structure ────────────────────────────────

  try {
    const data = getMonitorData(60);

    const hasRequiredFields =
      typeof data.total_requests === 'number' &&
      typeof data.error_rate === 'number' &&
      typeof data.avg_latency_ms === 'number' &&
      Array.isArray(data.per_service_stats) &&
      Array.isArray(data.alerts) &&
      typeof data.window_minutes === 'number';

    const passed = hasRequiredFields && data.window_minutes === 60;

    results.push({
      name: 'Monitor data structure',
      passed,
      details: passed
        ? `Window=${data.window_minutes}min, services=${data.per_service_stats.length}`
        : `hasFields=${hasRequiredFields}, window=${data.window_minutes}`,
    });
  } catch (err) {
    results.push({
      name: 'Monitor data structure',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 6: Aggregate stats (empty window) ────────────────────────

  try {
    const services = getAllServices();
    const petstore = services.find(s => s.name === 'petstore')!;
    const stats = getAggregateStats(petstore.id, 60);

    const passed =
      stats.totalRequests === 0 &&
      stats.successCount === 0 &&
      stats.errorCount === 0 &&
      stats.avgLatencyMs === 0;

    results.push({
      name: 'Aggregate stats on empty window',
      passed,
      details: passed
        ? 'All zeros for empty window'
        : `total=${stats.totalRequests}, success=${stats.successCount}, error=${stats.errorCount}`,
    });
  } catch (err) {
    results.push({
      name: 'Aggregate stats on empty window',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 7: Service has correct base URL ──────────────────────────

  try {
    const services = getAllServices();
    const petstore = services.find(s => s.name === 'petstore')!;
    const acme = services.find(s => s.name === 'acme_microservices')!;

    const petstoreOk = petstore.baseUrl === 'https://petstore3.swagger.io/api/v3';
    const acmeOk = acme.baseUrl === 'https://api.acme-example.com/v2';

    const passed = petstoreOk && acmeOk;

    results.push({
      name: 'Base URLs correctly resolved from servers array',
      passed,
      details: passed
        ? `petstore=${petstore.baseUrl}, acme=${acme.baseUrl}`
        : `petstore=${petstore.baseUrl} (${petstoreOk}), acme=${acme.baseUrl} (${acmeOk})`,
    });
  } catch (err) {
    results.push({
      name: 'Base URLs correctly resolved from servers array',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 8: Acme endpoints have correct operation IDs ─────────────

  try {
    const services = getAllServices();
    const acme = services.find(s => s.name === 'acme_microservices')!;
    const endpoints = getEndpointsForService(acme.id);

    const hasListUsers = endpoints.some(e => e.toolName === 'acme_microservices_listusers');
    const hasCreateOrder = endpoints.some(e => e.toolName === 'acme_microservices_createorder');
    const hasGetRevenue = endpoints.some(e => e.toolName === 'acme_microservices_getrevenue');
    const hasHealthCheck = endpoints.some(e => e.toolName === 'acme_microservices_healthcheck');

    const passed = hasListUsers && hasCreateOrder && hasGetRevenue && hasHealthCheck;

    results.push({
      name: 'Acme service tool names from operationId',
      passed,
      details: passed
        ? 'All expected Acme tool names found'
        : `listUsers=${hasListUsers}, createOrder=${hasCreateOrder}, getRevenue=${hasGetRevenue}, healthCheck=${hasHealthCheck}`,
    });
  } catch (err) {
    results.push({
      name: 'Acme service tool names from operationId',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // Cleanup
  closeDb();
  try {
    rmSync(join(__dirname, '.test-data-call'), { recursive: true, force: true });
  } catch { /* ignore */ }

  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;

  return { results, passed, failed };
}
