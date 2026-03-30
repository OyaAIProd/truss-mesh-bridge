import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Set test data dir to avoid polluting real data
process.env.TRUSS_DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '.test-data-import');

import { importOpenAPISpec } from '../src/lib/openapi-importer.js';
import { getAllServices, getEndpointsForService, closeDb } from '../src/lib/service-registry.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

interface EvalResult {
  name: string;
  passed: boolean;
  details: string;
}

export async function runImportEvals(): Promise<{
  results: EvalResult[];
  passed: number;
  failed: number;
}> {
  const results: EvalResult[] = [];

  // ── Test 1: Import Petstore spec from file ────────────────────────

  try {
    const specPath = join(__dirname, '..', 'examples', 'petstore-spec.json');
    const specContent = readFileSync(specPath, 'utf-8');

    const result = await importOpenAPISpec({ specContent });

    const nameOk = result.service.name === 'petstore';
    const endpointsOk = result.endpoints.length >= 10; // petstore has 13 endpoints
    const toolsOk = result.toolsCreated.length >= 10;
    const baseUrlOk = result.service.baseUrl === 'https://petstore3.swagger.io/api/v3';

    const passed = nameOk && endpointsOk && toolsOk && baseUrlOk;

    results.push({
      name: 'Import Petstore spec (JSON)',
      passed,
      details: passed
        ? `name=${result.service.name}, endpoints=${result.endpoints.length}, tools=${result.toolsCreated.length}`
        : `name=${result.service.name} (${nameOk}), endpoints=${result.endpoints.length} (${endpointsOk}), tools=${result.toolsCreated.length} (${toolsOk}), baseUrl=${result.service.baseUrl} (${baseUrlOk})`,
    });
  } catch (err) {
    results.push({
      name: 'Import Petstore spec (JSON)',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 2: Import multi-service spec ─────────────────────────────

  try {
    const specPath = join(__dirname, '..', 'examples', 'multi-service.json');
    const specContent = readFileSync(specPath, 'utf-8');

    const result = await importOpenAPISpec({ specContent });

    const nameOk = result.service.name === 'acme_microservices';
    const endpointsOk = result.endpoints.length >= 8;
    const baseUrlOk = result.service.baseUrl === 'https://api.acme-example.com/v2';

    const passed = nameOk && endpointsOk && baseUrlOk;

    results.push({
      name: 'Import multi-service spec (JSON)',
      passed,
      details: passed
        ? `name=${result.service.name}, endpoints=${result.endpoints.length}`
        : `name=${result.service.name} (${nameOk}), endpoints=${result.endpoints.length} (${endpointsOk}), baseUrl=${result.service.baseUrl} (${baseUrlOk})`,
    });
  } catch (err) {
    results.push({
      name: 'Import multi-service spec (JSON)',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 3: Tool name generation ──────────────────────────────────

  try {
    const services = getAllServices();
    const petstore = services.find(s => s.name === 'petstore');

    if (!petstore) throw new Error('Petstore service not found');

    const endpoints = getEndpointsForService(petstore.id);

    // Check specific tool names
    const hasGetPetById = endpoints.some(e => e.toolName === 'petstore_getpetbyid');
    const hasFindByStatus = endpoints.some(e => e.toolName === 'petstore_findpetsbystatus');
    const hasAddPet = endpoints.some(e => e.toolName === 'petstore_addpet');
    const hasGetInventory = endpoints.some(e => e.toolName === 'petstore_getinventory');

    const passed = hasGetPetById && hasFindByStatus && hasAddPet && hasGetInventory;

    results.push({
      name: 'Tool name generation from operationId',
      passed,
      details: passed
        ? `All expected tool names found in ${endpoints.length} endpoints`
        : `getPetById=${hasGetPetById}, findByStatus=${hasFindByStatus}, addPet=${hasAddPet}, getInventory=${hasGetInventory}`,
    });
  } catch (err) {
    results.push({
      name: 'Tool name generation from operationId',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 4: YAML spec parsing ─────────────────────────────────────

  try {
    const yamlSpec = `
openapi: "3.0.0"
info:
  title: YAML Test API
  version: "1.0"
servers:
  - url: https://yaml-test.example.com
paths:
  /items:
    get:
      operationId: listItems
      summary: List items
      parameters:
        - name: limit
          in: query
          schema:
            type: integer
      responses:
        "200":
          description: Success
    post:
      operationId: createItem
      summary: Create an item
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                name:
                  type: string
      responses:
        "201":
          description: Created
  /items/{id}:
    get:
      operationId: getItem
      summary: Get item by ID
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Success
`;

    const result = await importOpenAPISpec({ specContent: yamlSpec });

    const nameOk = result.service.name === 'yaml_test_api';
    const endpointsOk = result.endpoints.length === 3;
    const baseUrlOk = result.service.baseUrl === 'https://yaml-test.example.com';

    const passed = nameOk && endpointsOk && baseUrlOk;

    results.push({
      name: 'Import YAML spec',
      passed,
      details: passed
        ? `name=${result.service.name}, endpoints=${result.endpoints.length}`
        : `name=${result.service.name} (${nameOk}), endpoints=${result.endpoints.length} (${endpointsOk}), baseUrl=${result.service.baseUrl} (${baseUrlOk})`,
    });
  } catch (err) {
    results.push({
      name: 'Import YAML spec',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 5: Re-import (upsert) ───────────────────────────────────

  try {
    const specPath = join(__dirname, '..', 'examples', 'petstore-spec.json');
    const specContent = readFileSync(specPath, 'utf-8');

    // Import twice — should update, not duplicate
    await importOpenAPISpec({ specContent });
    const result = await importOpenAPISpec({ specContent });

    const services = getAllServices();
    const petstoreCount = services.filter(s => s.name === 'petstore').length;

    const passed = petstoreCount === 1 && result.endpoints.length >= 10;

    results.push({
      name: 'Re-import upserts (no duplicates)',
      passed,
      details: passed
        ? `Single petstore service with ${result.endpoints.length} endpoints after 2 imports`
        : `petstore count=${petstoreCount}, endpoints=${result.endpoints.length}`,
    });
  } catch (err) {
    results.push({
      name: 'Re-import upserts (no duplicates)',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 6: Invalid spec handling ─────────────────────────────────

  try {
    let caught = false;
    try {
      await importOpenAPISpec({ specContent: '{"not": "an openapi spec"}' });
    } catch {
      caught = true;
    }

    results.push({
      name: 'Reject invalid spec',
      passed: caught,
      details: caught ? 'Correctly threw on invalid spec' : 'Should have thrown on invalid spec',
    });
  } catch (err) {
    results.push({
      name: 'Reject invalid spec',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 7: Parameter extraction ──────────────────────────────────

  try {
    const services = getAllServices();
    const petstore = services.find(s => s.name === 'petstore');
    if (!petstore) throw new Error('Petstore not found');

    const endpoints = getEndpointsForService(petstore.id);
    const getPetById = endpoints.find(e => e.toolName === 'petstore_getpetbyid');

    if (!getPetById) throw new Error('getPetById endpoint not found');

    const hasPathParam = getPetById.parameters.some(
      p => p.name === 'petId' && p.in === 'path' && p.required === true
    );

    const findByStatus = endpoints.find(e => e.toolName === 'petstore_findpetsbystatus');
    if (!findByStatus) throw new Error('findPetsByStatus not found');

    const hasQueryParam = findByStatus.parameters.some(
      p => p.name === 'status' && p.in === 'query'
    );

    const passed = hasPathParam && hasQueryParam;

    results.push({
      name: 'Parameter extraction (path + query)',
      passed,
      details: passed
        ? 'Path param petId and query param status correctly extracted'
        : `pathParam=${hasPathParam}, queryParam=${hasQueryParam}`,
    });
  } catch (err) {
    results.push({
      name: 'Parameter extraction (path + query)',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // ── Test 8: Request body detection ────────────────────────────────

  try {
    const services = getAllServices();
    const petstore = services.find(s => s.name === 'petstore');
    if (!petstore) throw new Error('Petstore not found');

    const endpoints = getEndpointsForService(petstore.id);

    const addPet = endpoints.find(e => e.toolName === 'petstore_addpet');
    const getPetById = endpoints.find(e => e.toolName === 'petstore_getpetbyid');

    const addPetHasBody = addPet?.requestBody !== null;
    const getDoesNotHaveBody = getPetById?.requestBody === null;

    const passed = addPetHasBody && getDoesNotHaveBody;

    results.push({
      name: 'Request body detection',
      passed,
      details: passed
        ? 'POST addPet has body, GET getPetById does not'
        : `addPet hasBody=${addPetHasBody}, getPetById noBody=${getDoesNotHaveBody}`,
    });
  } catch (err) {
    results.push({
      name: 'Request body detection',
      passed: false,
      details: `Error: ${(err as Error).message}`,
    });
  }

  // Cleanup
  closeDb();

  // Remove test data
  const { rmSync } = await import('node:fs');
  try {
    rmSync(join(__dirname, '.test-data-import'), { recursive: true, force: true });
  } catch { /* ignore */ }

  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;

  return { results, passed, failed };
}
