import { Router, Request, Response } from 'express';
import { prisma } from '../config/prisma.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { getApiMetricsSnapshot, markDbSuccess, markHealthCheck } from '../middleware/metrics.js';
import { sendSuccess } from '../utils/apiResponse.js';

async function checkDatabaseStatus() {
  markHealthCheck();
  if (isDevFixtureMode()) {
    markDbSuccess();
    return {
      connected: true,
      mode: 'dev-fixture',
      latencyMs: 0,
      error: null as string | null,
    };
  }
  const start = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    markDbSuccess();
    return {
      connected: true,
      mode: 'postgresql',
      latencyMs: Date.now() - start,
      error: null as string | null,
    };
  } catch (err) {
    return {
      connected: false,
      mode: 'postgresql',
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Database connection failed',
    };
  }
}

async function handleHealthOverview(_req: Request, res: Response) {
  const db = await checkDatabaseStatus();
  const metrics = getApiMetricsSnapshot();
  const status = db.connected ? 'ok' : 'degraded';
  return res.status(db.connected ? 200 : 503).json({
    success: db.connected,
    status,
    service: 'examseat-ai-api',
    timestamp: new Date().toISOString(),
    uptimeSeconds: metrics.uptimeSeconds,
    commitSha: metrics.commitSha,
    environment: metrics.environment,
    database: db,
  });
}

function handleLiveness(_req: Request, res: Response) {
  return res.status(200).json({
    success: true,
    status: 'alive',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
  });
}

async function handleReadiness(_req: Request, res: Response) {
  const db = await checkDatabaseStatus();
  return res.status(db.connected ? 200 : 503).json({
    success: db.connected,
    status: db.connected ? 'ready' : 'not_ready',
    timestamp: new Date().toISOString(),
    database: db,
  });
}

async function handleDatabaseHealth(_req: Request, res: Response) {
  const db = await checkDatabaseStatus();
  if (!db.connected) {
    return res.status(503).json({
      success: false,
      data: db,
      message: 'Database is unreachable',
    });
  }

  if (isDevFixtureMode()) {
    return sendSuccess(
      res,
      {
        ...db,
        counts: null,
        lastMigration: 'dev-fixture',
      },
      'Database health retrieved'
    );
  }

  const [
    users,
    students,
    faculty,
    classrooms,
    subjects,
    examinations,
    allocations,
    attendanceRecords,
    migrations,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.student.count({ where: { isActive: true } }),
    prisma.user.count({ where: { role: 'FACULTY', isActive: true } }),
    prisma.classroom.count({ where: { isActive: true } }),
    prisma.subject.count({ where: { isActive: true } }),
    prisma.examination.count(),
    prisma.seatingAllocation.count(),
    prisma.seatingAllocation.count({ where: { attendanceStatus: { not: 'NOT_MARKED' } } }),
    prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
      SELECT migration_name, finished_at
      FROM "_prisma_migrations"
      ORDER BY finished_at DESC NULLS LAST
      LIMIT 3
    `.catch(() => []),
  ]);

  return sendSuccess(
    res,
    {
      ...db,
      counts: {
        users,
        students,
        faculty,
        classrooms,
        subjects,
        examinations,
        allocations,
        attendanceRecords,
      },
      recentMigrations: migrations,
    },
    'Database health retrieved'
  );
}

async function handleServicesHealth(_req: Request, res: Response) {
  const db = await checkDatabaseStatus();
  const metrics = getApiMetricsSnapshot();

  let schedulerStatus: Record<string, unknown> = {
    active: !isDevFixtureMode(),
    intervalMs: 5000,
    lastLock: null,
  };

  if (!isDevFixtureMode() && db.connected) {
    const lock = await prisma.schedulerLock
      .findUnique({ where: { lockKey: 'publication-scheduler' } })
      .catch(() => null);
    schedulerStatus = {
      active: true,
      intervalMs: 5000,
      lastLock: lock
        ? {
            lockedBy: lock.lockedBy,
            lockedAt: lock.lockedAt,
            expiresAt: lock.expiresAt,
          }
        : null,
    };
  }

  return sendSuccess(
    res,
    {
      api: {
        status: 'healthy',
        uptimeSeconds: metrics.uptimeSeconds,
        commitSha: metrics.commitSha,
      },
      database: {
        status: db.connected ? 'healthy' : 'unhealthy',
        latencyMs: db.latencyMs,
        mode: db.mode,
      },
      publicationScheduler: schedulerStatus,
      realtimeSse: {
        status: 'healthy',
        transport: isDevFixtureMode() ? 'in-memory' : 'postgresql-listen-notify',
      },
    },
    'Service health retrieved'
  );
}

function handleMetrics(_req: Request, res: Response) {
  return sendSuccess(res, getApiMetricsSnapshot(), 'API metrics retrieved');
}

// Legacy root & /api health endpoints (/health, /ready)
const healthRouter = Router();
healthRouter.get('/health', handleHealthOverview);
healthRouter.get('/ready', handleReadiness);

// Versioned /api/v1/health endpoints
export const v1HealthRouter = Router();
v1HealthRouter.get('/', handleHealthOverview);
v1HealthRouter.get('/live', handleLiveness);
v1HealthRouter.get('/ready', handleReadiness);
v1HealthRouter.get('/database', authenticate, authorize('ADMIN'), handleDatabaseHealth);
v1HealthRouter.get('/services', authenticate, authorize('ADMIN'), handleServicesHealth);
v1HealthRouter.get('/metrics', authenticate, authorize('ADMIN'), handleMetrics);

export default healthRouter;
