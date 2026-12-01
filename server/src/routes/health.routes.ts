import { Router, Request, Response } from 'express';
import { prisma } from '../config/prisma.js';
import { sendSuccess, sendError } from '../utils/apiResponse.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';
import { logger } from '../config/logger.js';

const router = Router();

router.get('/health', (_req: Request, res: Response) => {
  return sendSuccess(
    res,
    {
      status: 'ok',
      service: 'examseat-ai-server',
      timestamp: new Date().toISOString(),
    },
    'Service is healthy'
  );
});

router.get('/ready', async (req: Request, res: Response) => {
  const requestId = (req as Request & { requestId?: string }).requestId;

  if (isDevFixtureMode()) {
    try {
      getLocalStore();
      return sendSuccess(
        res,
        {
          status: 'ready',
          repository: 'local-dev-store',
          database: 'dev-fixture-mode',
          timestamp: new Date().toISOString(),
        },
        'Service is ready (local development repository)'
      );
    } catch (err) {
      logger.error({ err, requestId }, 'Local repository readiness check failed');
      return sendError(res, 503, 'REPOSITORY_UNAVAILABLE', 'Local development repository is not ready', requestId);
    }
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    return sendSuccess(
      res,
      {
        status: 'ready',
        repository: 'postgresql',
        database: 'connected',
        timestamp: new Date().toISOString(),
      },
      'Service is ready'
    );
  } catch (err) {
    logger.error({ err, requestId }, 'Database readiness check failed');
    return sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Database connection is not ready', requestId);
  }
});

export default router;
