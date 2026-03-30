import Database from 'better-sqlite3';
import { join } from 'node:path';
import { getDataDir } from './config.js';
import type {
  RegisteredService,
  RegisteredEndpoint,
  HealthLog,
  RequestLog,
  OpenAPIParameter,
  OpenAPIRequestBody,
} from '../types.js';

let _db: Database.Database | null = null;

function getDbPath(): string {
  return join(getDataDir(), 'mesh-registry.db');
}

export function getDb(): Database.Database {
  if (_db) return _db;

  _db = new Database(getDbPath());
  _db.pragma('journal_mode = WAL');
  _db.pragma('foreign_keys = ON');

  initSchema(_db);
  return _db;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      base_url TEXT NOT NULL,
      spec_url TEXT,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS endpoints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      method TEXT NOT NULL,
      operation_id TEXT,
      summary TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      parameters TEXT NOT NULL DEFAULT '[]',
      request_body TEXT,
      response_schema TEXT,
      tool_name TEXT NOT NULL,
      UNIQUE(service_id, method, path)
    );

    CREATE TABLE IF NOT EXISTS health_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      latency_ms REAL NOT NULL,
      status_code INTEGER,
      error TEXT,
      checked_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS request_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      endpoint_id INTEGER REFERENCES endpoints(id) ON DELETE SET NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      latency_ms REAL NOT NULL,
      error TEXT,
      requested_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_health_logs_service ON health_logs(service_id, checked_at);
    CREATE INDEX IF NOT EXISTS idx_request_logs_service ON request_logs(service_id, requested_at);
    CREATE INDEX IF NOT EXISTS idx_endpoints_tool_name ON endpoints(tool_name);
  `);
}

// ── Service CRUD ────────────────────────────────────────────────────

export function registerService(
  name: string,
  baseUrl: string,
  specUrl: string | null,
  description: string
): RegisteredService {
  const db = getDb();

  // Upsert
  db.prepare(`
    INSERT INTO services (name, base_url, spec_url, description, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(name) DO UPDATE SET
      base_url = excluded.base_url,
      spec_url = excluded.spec_url,
      description = excluded.description,
      updated_at = datetime('now')
  `).run(name, baseUrl, specUrl, description);

  return getServiceByName(name)!;
}

export function getServiceByName(name: string): RegisteredService | null {
  const db = getDb();
  const row = db.prepare(`
    SELECT id, name, base_url, spec_url, description, created_at, updated_at
    FROM services WHERE name = ?
  `).get(name) as {
    id: number;
    name: string;
    base_url: string;
    spec_url: string | null;
    description: string;
    created_at: string;
    updated_at: string;
  } | undefined;

  if (!row) return null;

  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    specUrl: row.spec_url,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getAllServices(): RegisteredService[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, name, base_url, spec_url, description, created_at, updated_at
    FROM services ORDER BY name
  `).all() as Array<{
    id: number;
    name: string;
    base_url: string;
    spec_url: string | null;
    description: string;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map(row => ({
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    specUrl: row.spec_url,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function removeService(name: string): boolean {
  const db = getDb();
  const result = db.prepare('DELETE FROM services WHERE name = ?').run(name);
  return result.changes > 0;
}

// ── Endpoint CRUD ───────────────────────────────────────────────────

export function registerEndpoint(
  serviceId: number,
  path: string,
  method: string,
  operationId: string | null,
  summary: string,
  description: string,
  parameters: OpenAPIParameter[],
  requestBody: OpenAPIRequestBody | null,
  responseSchema: Record<string, unknown> | null,
  toolName: string
): void {
  const db = getDb();

  db.prepare(`
    INSERT INTO endpoints (service_id, path, method, operation_id, summary, description, parameters, request_body, response_schema, tool_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(service_id, method, path) DO UPDATE SET
      operation_id = excluded.operation_id,
      summary = excluded.summary,
      description = excluded.description,
      parameters = excluded.parameters,
      request_body = excluded.request_body,
      response_schema = excluded.response_schema,
      tool_name = excluded.tool_name
  `).run(
    serviceId,
    path,
    method.toUpperCase(),
    operationId,
    summary,
    description,
    JSON.stringify(parameters),
    requestBody ? JSON.stringify(requestBody) : null,
    responseSchema ? JSON.stringify(responseSchema) : null,
    toolName
  );
}

export function getEndpointsForService(serviceId: number): RegisteredEndpoint[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, service_id, path, method, operation_id, summary, description, parameters, request_body, response_schema, tool_name
    FROM endpoints WHERE service_id = ?
    ORDER BY path, method
  `).all(serviceId) as Array<{
    id: number;
    service_id: number;
    path: string;
    method: string;
    operation_id: string | null;
    summary: string;
    description: string;
    parameters: string;
    request_body: string | null;
    response_schema: string | null;
    tool_name: string;
  }>;

  return rows.map(row => ({
    id: row.id,
    serviceId: row.service_id,
    path: row.path,
    method: row.method,
    operationId: row.operation_id,
    summary: row.summary,
    description: row.description,
    parameters: JSON.parse(row.parameters) as OpenAPIParameter[],
    requestBody: row.request_body ? JSON.parse(row.request_body) as OpenAPIRequestBody : null,
    responseSchema: row.response_schema ? JSON.parse(row.response_schema) as Record<string, unknown> : null,
    toolName: row.tool_name,
  }));
}

export function getAllEndpoints(): RegisteredEndpoint[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, service_id, path, method, operation_id, summary, description, parameters, request_body, response_schema, tool_name
    FROM endpoints ORDER BY tool_name
  `).all() as Array<{
    id: number;
    service_id: number;
    path: string;
    method: string;
    operation_id: string | null;
    summary: string;
    description: string;
    parameters: string;
    request_body: string | null;
    response_schema: string | null;
    tool_name: string;
  }>;

  return rows.map(row => ({
    id: row.id,
    serviceId: row.service_id,
    path: row.path,
    method: row.method,
    operationId: row.operation_id,
    summary: row.summary,
    description: row.description,
    parameters: JSON.parse(row.parameters) as OpenAPIParameter[],
    requestBody: row.request_body ? JSON.parse(row.request_body) as OpenAPIRequestBody : null,
    responseSchema: row.response_schema ? JSON.parse(row.response_schema) as Record<string, unknown> : null,
    toolName: row.tool_name,
  }));
}

export function findEndpointByToolName(toolName: string): (RegisteredEndpoint & { service: RegisteredService }) | null {
  const db = getDb();
  const row = db.prepare(`
    SELECT e.id, e.service_id, e.path, e.method, e.operation_id, e.summary, e.description, e.parameters, e.request_body, e.response_schema, e.tool_name,
           s.name as service_name, s.base_url, s.spec_url, s.description as service_description, s.created_at, s.updated_at
    FROM endpoints e
    JOIN services s ON e.service_id = s.id
    WHERE e.tool_name = ?
  `).get(toolName) as {
    id: number;
    service_id: number;
    path: string;
    method: string;
    operation_id: string | null;
    summary: string;
    description: string;
    parameters: string;
    request_body: string | null;
    response_schema: string | null;
    tool_name: string;
    service_name: string;
    base_url: string;
    spec_url: string | null;
    service_description: string;
    created_at: string;
    updated_at: string;
  } | undefined;

  if (!row) return null;

  return {
    id: row.id,
    serviceId: row.service_id,
    path: row.path,
    method: row.method,
    operationId: row.operation_id,
    summary: row.summary,
    description: row.description,
    parameters: JSON.parse(row.parameters) as OpenAPIParameter[],
    requestBody: row.request_body ? JSON.parse(row.request_body) as OpenAPIRequestBody : null,
    responseSchema: row.response_schema ? JSON.parse(row.response_schema) as Record<string, unknown> : null,
    toolName: row.tool_name,
    service: {
      id: row.service_id,
      name: row.service_name,
      baseUrl: row.base_url,
      specUrl: row.spec_url,
      description: row.service_description,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
  };
}

export function clearEndpointsForService(serviceId: number): void {
  const db = getDb();
  db.prepare('DELETE FROM endpoints WHERE service_id = ?').run(serviceId);
}

// ── Health Logs ─────────────────────────────────────────────────────

export function logHealth(entry: HealthLog): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO health_logs (service_id, status, latency_ms, status_code, error, checked_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
  `).run(entry.serviceId, entry.status, entry.latencyMs, entry.statusCode, entry.error);
}

export function getLatestHealth(serviceId: number): HealthLog | null {
  const db = getDb();
  const row = db.prepare(`
    SELECT service_id, status, latency_ms, status_code, error, checked_at
    FROM health_logs WHERE service_id = ?
    ORDER BY checked_at DESC LIMIT 1
  `).get(serviceId) as {
    service_id: number;
    status: string;
    latency_ms: number;
    status_code: number | null;
    error: string | null;
    checked_at: string;
  } | undefined;

  if (!row) return null;

  return {
    serviceId: row.service_id,
    status: row.status as HealthLog['status'],
    latencyMs: row.latency_ms,
    statusCode: row.status_code,
    error: row.error,
    checkedAt: row.checked_at,
  };
}

// ── Request Logs ────────────────────────────────────────────────────

export function logRequest(entry: RequestLog): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO request_logs (service_id, endpoint_id, method, path, status_code, latency_ms, error, requested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `).run(entry.serviceId, entry.endpointId, entry.method, entry.path, entry.statusCode, entry.latencyMs, entry.error);
}

export function getRequestLogs(serviceId: number, windowMinutes: number): RequestLog[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT service_id, endpoint_id, method, path, status_code, latency_ms, error, requested_at
    FROM request_logs
    WHERE service_id = ? AND requested_at >= datetime('now', ?)
    ORDER BY requested_at DESC
  `).all(serviceId, `-${windowMinutes} minutes`) as Array<{
    service_id: number;
    endpoint_id: number;
    method: string;
    path: string;
    status_code: number;
    latency_ms: number;
    error: string | null;
    requested_at: string;
  }>;

  return rows.map(row => ({
    serviceId: row.service_id,
    endpointId: row.endpoint_id,
    method: row.method,
    path: row.path,
    statusCode: row.status_code,
    latencyMs: row.latency_ms,
    error: row.error,
    requestedAt: row.requested_at,
  }));
}

export function getAggregateStats(serviceId: number, windowMinutes: number): {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  lastRequestAt: string | null;
} {
  const db = getDb();

  const stats = db.prepare(`
    SELECT
      COUNT(*) as total,
      COALESCE(SUM(CASE WHEN status_code >= 200 AND status_code < 400 THEN 1 ELSE 0 END), 0) as success_count,
      COALESCE(SUM(CASE WHEN status_code >= 400 OR error IS NOT NULL THEN 1 ELSE 0 END), 0) as error_count,
      AVG(latency_ms) as avg_latency,
      MAX(requested_at) as last_request
    FROM request_logs
    WHERE service_id = ? AND requested_at >= datetime('now', ?)
  `).get(serviceId, `-${windowMinutes} minutes`) as {
    total: number;
    success_count: number;
    error_count: number;
    avg_latency: number | null;
    last_request: string | null;
  };

  // p95 calculation
  const p95Row = db.prepare(`
    SELECT latency_ms FROM request_logs
    WHERE service_id = ? AND requested_at >= datetime('now', ?)
    ORDER BY latency_ms ASC
    LIMIT 1 OFFSET (
      SELECT CAST(COUNT(*) * 0.95 AS INTEGER) FROM request_logs
      WHERE service_id = ? AND requested_at >= datetime('now', ?)
    )
  `).get(serviceId, `-${windowMinutes} minutes`, serviceId, `-${windowMinutes} minutes`) as { latency_ms: number } | undefined;

  return {
    totalRequests: stats.total,
    successCount: stats.success_count,
    errorCount: stats.error_count,
    avgLatencyMs: Math.round((stats.avg_latency ?? 0) * 100) / 100,
    p95LatencyMs: p95Row?.latency_ms ?? 0,
    lastRequestAt: stats.last_request,
  };
}
