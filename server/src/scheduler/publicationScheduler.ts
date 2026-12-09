import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';

const INSTANCE_ID = crypto.randomUUID();
const LOCK_KEY = 'EXAM_PUBLICATION_SCHEDULER';
const LOCK_TTL_MS = 10_000;
let intervalHandle: NodeJS.Timeout | null = null;

async function acquireLock(): Promise<boolean> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + LOCK_TTL_MS);

  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.schedulerLock.findUnique({ where: { lockKey: LOCK_KEY } });
      if (existing && existing.expiresAt > now && existing.lockedBy !== INSTANCE_ID) {
        throw new Error('LOCK_HELD');
      }
      await tx.schedulerLock.upsert({
        where: { lockKey: LOCK_KEY },
        update: { lockedBy: INSTANCE_ID, lockedAt: now, expiresAt },
        create: { lockKey: LOCK_KEY, lockedBy: INSTANCE_ID, lockedAt: now, expiresAt },
      });
    });
    return true;
  } catch {
    return false;
  }
}

export async function runSchedulerTick(): Promise<void> {
  if (isDevFixtureMode()) {
    try {
      getLocalStore();
    } catch (err) {
      logger.error({ err }, 'Error syncing local store exam statuses');
    }
    return;
  }

  const acquired = await acquireLock();
  if (!acquired) return;

  const now = new Date();

  try {
    // 1. Publish approved/confirmed examinations whose publicationTime has arrived
    const toPublish = await prisma.examination.findMany({
      where: {
        status: { in: ['PUBLICATION_SCHEDULED', 'APPROVED', 'VERIFIED'] },
        publicationConfirmed: true,
        publicationTime: { lte: now },
        endTime: { gt: now },
        seatingAllocations: { some: {} },
      },
      select: {
        id: true,
        startTime: true,
        allocationVersions: {
          where: { isCurrent: true },
          select: { validationResult: true },
          take: 1,
        },
      },
    });

    for (const exam of toPublish) {
      const val = exam.allocationVersions[0]?.validationResult as
        | { valid?: boolean; totalMandatoryConflicts?: number }
        | undefined;
      if (val && (val.valid === false || (val.totalMandatoryConflicts ?? 0) > 0)) {
        continue;
      }
      const nextStatus = exam.startTime <= now ? 'ONGOING' : 'PUBLISHED';
      await prisma.$transaction([
        prisma.examination.update({
          where: { id: exam.id },
          data: { status: nextStatus },
        }),
        prisma.publicationJob.updateMany({
          where: { examinationId: exam.id, status: 'PENDING' },
          data: { status: 'COMPLETED', executedAt: now },
        }),
      ]);
      logger.info({ examinationId: exam.id, status: nextStatus }, 'Scheduler published examination');
      void publishRealtimeEvent(nextStatus === 'ONGOING' ? 'examination.started' : 'examination.published', {
        entityId: exam.id,
      });
    }

    // 2. Mark PUBLISHED examinations as ONGOING at startTime
    const started = await prisma.examination.updateMany({
      where: {
        status: 'PUBLISHED',
        startTime: { lte: now },
        endTime: { gt: now },
      },
      data: { status: 'ONGOING' },
    });
    if (started.count > 0) {
      void publishRealtimeEvent('examination.started');
    }

    // 3. Mark ONGOING or PUBLISHED examinations as COMPLETED at endTime
    const completed = await prisma.examination.updateMany({
      where: {
        status: { in: ['PUBLISHED', 'ONGOING'] },
        endTime: { lte: now },
      },
      data: { status: 'COMPLETED' },
    });
    if (completed.count > 0) {
      void publishRealtimeEvent('examination.completed');
    }
  } catch (err) {
    logger.error({ err }, 'Error in publication scheduler tick');
  }
}

export function startPublicationScheduler(intervalMs = 5_000) {
  if (intervalHandle) return;
  void runSchedulerTick();
  intervalHandle = setInterval(() => {
    void runSchedulerTick();
  }, intervalMs);
  logger.info({ intervalMs, instanceId: INSTANCE_ID }, 'Publication scheduler started');
}

export function stopPublicationScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
    logger.info('Publication scheduler stopped');
  }
}
