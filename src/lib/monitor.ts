import {
  getAllServices,
  getAggregateStats,
  logHealth,
} from './service-registry.js';
import { checkServiceHealth } from './http-proxy.js';
import type { MeshMonitorData, MeshAlert, ServiceStats, HealthLog } from '../types.js';

/**
 * Gather monitoring data for all registered services within a time window.
 */
export function getMonitorData(windowMinutes: number): MeshMonitorData {
  const services = getAllServices();

  let totalRequests = 0;
  let totalErrors = 0;
  let totalLatency = 0;
  let requestCount = 0;
  const perServiceStats: ServiceStats[] = [];
  const alerts: MeshAlert[] = [];

  for (const svc of services) {
    const stats = getAggregateStats(svc.id, windowMinutes);

    totalRequests += stats.totalRequests;
    totalErrors += stats.errorCount;
    if (stats.totalRequests > 0) {
      totalLatency += stats.avgLatencyMs * stats.totalRequests;
      requestCount += stats.totalRequests;
    }

    const errorRate = stats.totalRequests > 0
      ? stats.errorCount / stats.totalRequests
      : 0;

    perServiceStats.push({
      service: svc.name,
      totalRequests: stats.totalRequests,
      successCount: stats.successCount,
      errorCount: stats.errorCount,
      errorRate: Math.round(errorRate * 10000) / 100, // percentage
      avgLatencyMs: stats.avgLatencyMs,
      p95LatencyMs: stats.p95LatencyMs,
      lastRequestAt: stats.lastRequestAt,
    });

    // Generate alerts
    if (errorRate > 0.5) {
      alerts.push({
        severity: 'critical',
        service: svc.name,
        message: `Error rate ${(errorRate * 100).toFixed(1)}% exceeds 50% threshold`,
        timestamp: new Date().toISOString(),
      });
    } else if (errorRate > 0.1) {
      alerts.push({
        severity: 'warning',
        service: svc.name,
        message: `Error rate ${(errorRate * 100).toFixed(1)}% exceeds 10% threshold`,
        timestamp: new Date().toISOString(),
      });
    }

    if (stats.p95LatencyMs > 5000) {
      alerts.push({
        severity: 'critical',
        service: svc.name,
        message: `p95 latency ${stats.p95LatencyMs}ms exceeds 5s threshold`,
        timestamp: new Date().toISOString(),
      });
    } else if (stats.p95LatencyMs > 2000) {
      alerts.push({
        severity: 'warning',
        service: svc.name,
        message: `p95 latency ${stats.p95LatencyMs}ms exceeds 2s threshold`,
        timestamp: new Date().toISOString(),
      });
    }
  }

  const overallErrorRate = totalRequests > 0
    ? Math.round((totalErrors / totalRequests) * 10000) / 100
    : 0;

  const avgLatency = requestCount > 0
    ? Math.round((totalLatency / requestCount) * 100) / 100
    : 0;

  return {
    total_requests: totalRequests,
    error_rate: overallErrorRate,
    avg_latency_ms: avgLatency,
    per_service_stats: perServiceStats,
    alerts,
    window_minutes: windowMinutes,
  };
}

/**
 * Run health checks against all registered services.
 * Logs the results and returns them.
 */
export async function runHealthChecks(): Promise<Array<{
  service: string;
  status: 'healthy' | 'unhealthy' | 'unknown';
  latency_ms: number;
  last_checked: string;
}>> {
  const services = getAllServices();
  const results: Array<{
    service: string;
    status: 'healthy' | 'unhealthy' | 'unknown';
    latency_ms: number;
    last_checked: string;
  }> = [];

  const checks = services.map(async (svc) => {
    const health = await checkServiceHealth(svc.baseUrl);
    const status: HealthLog['status'] = health.healthy ? 'healthy' : 'unhealthy';
    const now = new Date().toISOString();

    logHealth({
      serviceId: svc.id,
      status,
      latencyMs: health.latencyMs,
      statusCode: health.statusCode,
      error: health.error,
      checkedAt: now,
    });

    return {
      service: svc.name,
      status,
      latency_ms: health.latencyMs,
      last_checked: now,
    };
  });

  const settled = await Promise.allSettled(checks);
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      results.push(r.value);
    }
  }

  return results;
}
