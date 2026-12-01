import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';

export interface AuditInput {
  actorId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  previousValues?: unknown;
  newValues?: unknown;
  status?: 'SUCCESS' | 'FAILURE';
  requestId?: string;
  ipAddress?: string;
}

export async function recordAuditLog(input: AuditInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        actorRole: input.actorRole,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        previousValues: input.previousValues ? (input.previousValues as object) : undefined,
        newValues: input.newValues ? (input.newValues as object) : undefined,
        status: input.status ?? 'SUCCESS',
        requestId: input.requestId ?? null,
        ipAddress: input.ipAddress ?? null,
      },
    });
  } catch (err) {
    logger.error({ err, action: input.action }, 'Failed to record audit log');
  }
}
