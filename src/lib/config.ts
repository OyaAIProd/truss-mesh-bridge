import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { MeshBridgeConfig } from '../types.js';

let _config: MeshBridgeConfig | null = null;

export function getDataDir(): string {
  const dir = process.env.TRUSS_DATA_DIR || join(homedir(), '.truss', 'mesh-bridge');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function getConfig(): MeshBridgeConfig {
  if (_config) return _config;

  _config = {
    licenseKey: process.env.TRUSS_LICENSE_KEY,
    trussApiBaseUrl: process.env.TRUSS_API_BASE_URL || 'https://api.truss.dev/v1/license',
    dataDir: getDataDir(),
    aiApiKey: process.env.TRUSS_AI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY,
    aiModel: process.env.TRUSS_AI_MODEL || 'claude-sonnet-4-20250514',
    aiBaseUrl: process.env.TRUSS_AI_BASE_URL || 'https://api.anthropic.com/v1',
    defaultHeaders: parseHeaders(process.env.TRUSS_DEFAULT_HEADERS),
    healthCheckIntervalMs: parseInt(process.env.TRUSS_HEALTH_INTERVAL_MS || '300000', 10),
    requestTimeoutMs: parseInt(process.env.TRUSS_REQUEST_TIMEOUT_MS || '30000', 10),
    maxRetries: parseInt(process.env.TRUSS_MAX_RETRIES || '3', 10),
  };

  return _config;
}

function parseHeaders(raw: string | undefined): Record<string, string> | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    // Try "Key: Value, Key2: Value2" format
    const headers: Record<string, string> = {};
    for (const pair of raw.split(',')) {
      const idx = pair.indexOf(':');
      if (idx > 0) {
        headers[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
      }
    }
    return Object.keys(headers).length > 0 ? headers : undefined;
  }
}

/** Reset cached config (useful for testing). */
export function resetConfig(): void {
  _config = null;
}
