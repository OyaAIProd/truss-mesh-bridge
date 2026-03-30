// ── License Types ────────────────────────────────────────────────────

export type LicenseTier = 'free' | 'pro';

export interface LicenseStatus {
  tier: LicenseTier;
  valid: boolean;
  expiresAt: string | null;
}

// ── Service Registry Types ──────────────────────────────────────────

export interface RegisteredService {
  id: number;
  name: string;
  baseUrl: string;
  specUrl: string | null;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface RegisteredEndpoint {
  id: number;
  serviceId: number;
  path: string;
  method: string;
  operationId: string | null;
  summary: string;
  description: string;
  parameters: OpenAPIParameter[];
  requestBody: OpenAPIRequestBody | null;
  responseSchema: Record<string, unknown> | null;
  toolName: string;
}

export interface HealthLog {
  serviceId: number;
  status: 'healthy' | 'unhealthy' | 'unknown';
  latencyMs: number;
  statusCode: number | null;
  error: string | null;
  checkedAt: string;
}

export interface RequestLog {
  serviceId: number;
  endpointId: number;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  error: string | null;
  requestedAt: string;
}

// ── OpenAPI Types ───────────────────────────────────────────────────

export interface OpenAPISpec {
  openapi?: string;
  swagger?: string;
  info: {
    title: string;
    description?: string;
    version: string;
  };
  servers?: Array<{ url: string; description?: string }>;
  paths: Record<string, OpenAPIPathItem>;
  components?: {
    schemas?: Record<string, OpenAPISchema>;
    securitySchemes?: Record<string, unknown>;
  };
}

export interface OpenAPIPathItem {
  get?: OpenAPIOperation;
  post?: OpenAPIOperation;
  put?: OpenAPIOperation;
  patch?: OpenAPIOperation;
  delete?: OpenAPIOperation;
  options?: OpenAPIOperation;
  head?: OpenAPIOperation;
  parameters?: OpenAPIParameter[];
}

export interface OpenAPIOperation {
  operationId?: string;
  summary?: string;
  description?: string;
  parameters?: OpenAPIParameter[];
  requestBody?: OpenAPIRequestBody;
  responses?: Record<string, OpenAPIResponse>;
  tags?: string[];
  security?: Array<Record<string, string[]>>;
}

export interface OpenAPIParameter {
  name: string;
  in: 'query' | 'path' | 'header' | 'cookie';
  description?: string;
  required?: boolean;
  schema?: OpenAPISchema;
}

export interface OpenAPIRequestBody {
  description?: string;
  required?: boolean;
  content?: Record<string, {
    schema?: OpenAPISchema;
  }>;
}

export interface OpenAPIResponse {
  description?: string;
  content?: Record<string, {
    schema?: OpenAPISchema;
  }>;
}

export interface OpenAPISchema {
  type?: string;
  format?: string;
  description?: string;
  properties?: Record<string, OpenAPISchema>;
  items?: OpenAPISchema;
  required?: string[];
  enum?: unknown[];
  $ref?: string;
  allOf?: OpenAPISchema[];
  oneOf?: OpenAPISchema[];
  anyOf?: OpenAPISchema[];
  default?: unknown;
  example?: unknown;
  nullable?: boolean;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  additionalProperties?: boolean | OpenAPISchema;
}

// ── HTTP Proxy Types ────────────────────────────────────────────────

export interface ProxyRequest {
  service: string;
  endpoint: string;
  method: string;
  params?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface ProxyResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  timing_ms: number;
}

// ── Monitor Types ───────────────────────────────────────────────────

export interface ServiceStats {
  service: string;
  totalRequests: number;
  successCount: number;
  errorCount: number;
  errorRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  lastRequestAt: string | null;
}

export interface MeshMonitorData {
  total_requests: number;
  error_rate: number;
  avg_latency_ms: number;
  per_service_stats: ServiceStats[];
  alerts: MeshAlert[];
  window_minutes: number;
}

export interface MeshAlert {
  severity: 'warning' | 'critical';
  service: string;
  message: string;
  timestamp: string;
}

// ── AI Router Types ─────────────────────────────────────────────────

export interface AggregateQueryResult {
  answer: string;
  services_called: Array<{
    service: string;
    endpoint: string;
    method: string;
    status: number;
  }>;
  total_time_ms: number;
}

// ── Discovery Types ─────────────────────────────────────────────────

export interface DiscoveredService {
  name: string;
  base_url: string;
  spec_url: string | null;
  source: 'url_scan' | 'k8s' | 'manual';
}

// ── Config Types ────────────────────────────────────────────────────

export interface MeshBridgeConfig {
  licenseKey?: string;
  trussApiBaseUrl: string;
  dataDir: string;
  aiApiKey?: string;
  aiModel?: string;
  aiBaseUrl?: string;
  defaultHeaders?: Record<string, string>;
  healthCheckIntervalMs: number;
  requestTimeoutMs: number;
  maxRetries: number;
}
