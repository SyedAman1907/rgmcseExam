import { Request, Response, NextFunction } from 'express';

const MAX_SAMPLES = 500;
const MAX_RECENT_ERRORS = 10;
const startedAt = new Date().toISOString();

let requestCount = 0;
let serverErrorCount = 0;
let clientErrorCount = 0;
let lastSuccessfulDbAt: string | null = null;
let lastHealthCheckAt: string | null = null;
const latencySamples: number[] = [];
const recentErrors: Array<{ method: string; path: string; statusCode: number; timestamp: string }> = [];

export function markDbSuccess() {
  lastSuccessfulDbAt = new Date().toISOString();
}

export function markHealthCheck() {
  lastHealthCheckAt = new Date().toISOString();
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const startNs = process.hrtime.bigint();
  res.on('finish', () => {
    // Skip health polling from distorting application latency metrics
    if (req.path.startsWith('/health') || req.path.startsWith('/api/v1/health')) {
      return;
    }
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    requestCount += 1;
    if (res.statusCode >= 500) {
      serverErrorCount += 1;
      recentErrors.unshift({
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        timestamp: new Date().toISOString(),
      });
      if (recentErrors.length > MAX_RECENT_ERRORS) {
        recentErrors.pop();
      }
    } else if (res.statusCode >= 400) {
      clientErrorCount += 1;
    }
    latencySamples.push(elapsedMs);
    if (latencySamples.length > MAX_SAMPLES) {
      latencySamples.shift();
    }
  });
  next();
}

export function getApiMetricsSnapshot() {
  const sorted = [...latencySamples].sort((a, b) => a - b);
  const count = sorted.length;
  const avgResponseTimeMs =
    count > 0 ? Number((sorted.reduce((sum, v) => sum + v, 0) / count).toFixed(2)) : 0;
  const p95Index = count > 0 ? Math.min(count - 1, Math.floor(count * 0.95)) : 0;
  const p95ResponseTimeMs = count > 0 ? Number(sorted[p95Index].toFixed(2)) : 0;
  const errorRatePct =
    requestCount > 0 ? Number(((serverErrorCount / requestCount) * 100).toFixed(2)) : 0;

  const mem = process.memoryUsage();

  return {
    appVersion: process.env.npm_package_version || '1.0.0',
    startedAt,
    uptimeSeconds: Math.floor(process.uptime()),
    lastSuccessfulDbAt,
    lastHealthCheckAt,
    commitSha:
      process.env.RAILWAY_GIT_COMMIT_SHA ||
      process.env.GIT_COMMIT_SHA ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      'local',
    environment: process.env.NODE_ENV || 'development',
    requestCount,
    serverErrorCount,
    clientErrorCount,
    errorRatePct,
    sampleWindowSize: count,
    avgResponseTimeMs,
    p95ResponseTimeMs,
    recentErrors,
    memory: {
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
      heapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
    },
  };
}
