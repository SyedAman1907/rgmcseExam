import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './config/prisma.js';
import { createApp } from './app.js';
import { isDevFixtureMode } from './config/devFixtures.js';
import { ensureAdminBootstrapped } from './services/adminBootstrap.service.js';
import {
  startPublicationScheduler,
  stopPublicationScheduler,
} from './scheduler/publicationScheduler.js';
import {
  startRealtimeService,
  stopRealtimeService,
} from './services/realtime.service.js';

const app = createApp();

const server = app.listen(env.PORT, '0.0.0.0', () => {
  logger.info(
    {
      port: env.PORT,
      env: env.NODE_ENV,
      timezone: env.APP_TIMEZONE,
    },
    'ExamSeat AI server started'
  );
  if (env.NODE_ENV !== 'test') {
    startPublicationScheduler();
    startRealtimeService();
    if (!isDevFixtureMode()) {
      void ensureAdminBootstrapped().catch((err) => {
        logger.error({ err }, 'Startup administrator bootstrap failed');
      });
    }
  }
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    logger.error(
      { port: env.PORT, code: err.code },
      `Port ${env.PORT} is already in use. Stop the existing process or configure a different PORT before starting.`
    );
    process.exit(1);
  }
  logger.error({ err }, 'Server startup error');
  process.exit(1);
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down server gracefully...');
  stopPublicationScheduler();
  await stopRealtimeService();
  server.close(async () => {
    try {
      await prisma.$disconnect();
      logger.info('Prisma disconnected. Shutdown complete.');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during Prisma disconnect');
      process.exit(1);
    }
  });

  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
