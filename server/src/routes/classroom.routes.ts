import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import {
  createClassroomWithSeats,
  updateClassroomWithSeats,
  checkClassroomAvailability,
} from '../services/classroom.service.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/audit.service.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { adminApiLimiter } from '../config/rateLimit.js';
import {
  getLocalStore,
  saveLocalStore,
  buildClassroomSeats,
  recordLocalAudit,
} from '../config/localStore.js';

const router = Router();
router.use(authenticate);
router.use(adminApiLimiter);

// List classrooms
router.get('/', async (_req, res: Response, next: NextFunction) => {
  try {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const items = store.classrooms
        .filter((c) => c.isActive)
        .map((c) => ({
          ...c,
          _count: { seats: c.seats.length },
        }))
        .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber));
      return sendSuccess(res, items, 'Classrooms retrieved');
    }

    const classrooms = await prisma.classroom.findMany({
      where: { isActive: true },
      include: {
        seats: {
          select: { id: true, row: true, bench: true, chair: true, seatCode: true, isDisabled: true },
          orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }],
        },
        _count: { select: { seats: true } },
      },
      orderBy: { roomNumber: 'asc' },
    });
    return sendSuccess(res, classrooms, 'Classrooms retrieved');
  } catch (err) {
    next(err);
  }
});

// Get classroom with physical seats
router.get('/:id', async (req, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const classroom = store.classrooms.find((c) => c.id === id);
      if (!classroom) throw new AppError(404, 'CLASSROOM_NOT_FOUND', 'Classroom not found.');
      return sendSuccess(res, classroom, 'Classroom retrieved');
    }

    const classroom = await prisma.classroom.findUnique({
      where: { id },
      include: {
        seats: { orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }] },
      },
    });
    if (!classroom) {
      throw new AppError(404, 'CLASSROOM_NOT_FOUND', 'Classroom not found.');
    }
    return sendSuccess(res, classroom, 'Classroom retrieved');
  } catch (err) {
    next(err);
  }
});

// Create classroom & generate physical seats
router.post(
  '/',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const roomNumber = String(req.body.roomNumber || '').trim().toUpperCase();
        const block = String(req.body.block || 'ET BLOCK').trim();
        const floor = String(req.body.floor || '3rd Floor').trim();
        const rows = Math.max(1, Number(req.body.rows) || 5);
        const benchesPerRow = Math.max(1, Number(req.body.benchesPerRow) || 3);
        const chairsPerBench = Math.max(1, Number(req.body.chairsPerBench) || 5);
        const disabledSeatCodes: string[] = Array.isArray(req.body.disabledSeatCodes)
          ? req.body.disabledSeatCodes
          : [];
        const defaultSection = req.body.defaultSection ? String(req.body.defaultSection) : null;

        if (!roomNumber) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Classroom room number is required.');
        }
        if (store.classrooms.some((c) => c.roomNumber === roomNumber && c.isActive)) {
          throw new AppError(409, 'DUPLICATE_RECORD', `Classroom ${roomNumber} already exists.`);
        }

        const id = `room-${roomNumber}`;
        const seats = buildClassroomSeats(id, rows, benchesPerRow, chairsPerBench, disabledSeatCodes);
        const created = {
          id,
          name: String(req.body.name || `ET-${roomNumber}`),
          roomNumber,
          block,
          floor,
          rows,
          benchesPerRow,
          chairsPerBench,
          totalCapacity: seats.length,
          usableCapacity: seats.filter((s) => !s.isDisabled).length,
          defaultSection,
          layoutConfirmed: true,
          isActive: true,
          seats,
        };
        store.classrooms.push(created);
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'CREATE_CLASSROOM',
          entityType: 'Classroom',
          entityId: created.id,
          details: `${created.roomNumber} (${created.usableCapacity} usable seats)`,
        });
        return sendSuccess(res, created, 'Classroom created with physical seats', 201);
      }

      const classroom = await createClassroomWithSeats(req.body);
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'CREATE_CLASSROOM',
        entityType: 'Classroom',
        entityId: classroom?.id,
        newValues: classroom,
        requestId: req.requestId,
      });
      void publishRealtimeEvent('classroom.updated', { entityId: classroom?.id });
      return sendSuccess(res, classroom, 'Classroom created with physical seats', 201);
    } catch (err) {
      next(err);
    }
  }
);

// Update classroom & disabled seats
router.patch(
  '/:id',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const room = store.classrooms.find((c) => c.id === id);
        if (!room) throw new AppError(404, 'CLASSROOM_NOT_FOUND', 'Classroom not found.');

        if (req.body.block) room.block = String(req.body.block);
        if (req.body.floor) room.floor = String(req.body.floor);
        if (req.body.defaultSection !== undefined) room.defaultSection = req.body.defaultSection;

        const rows = req.body.rows ? Math.max(1, Number(req.body.rows)) : room.rows;
        const benchesPerRow = req.body.benchesPerRow
          ? Math.max(1, Number(req.body.benchesPerRow))
          : room.benchesPerRow;
        const chairsPerBench = req.body.chairsPerBench
          ? Math.max(1, Number(req.body.chairsPerBench))
          : room.chairsPerBench;
        const disabledCodes: string[] = Array.isArray(req.body.disabledSeatCodes)
          ? req.body.disabledSeatCodes
          : room.seats.filter((s) => s.isDisabled).map((s) => s.seatCode);

        room.rows = rows;
        room.benchesPerRow = benchesPerRow;
        room.chairsPerBench = chairsPerBench;
        room.seats = buildClassroomSeats(room.id, rows, benchesPerRow, chairsPerBench, disabledCodes);
        room.totalCapacity = room.seats.length;
        room.usableCapacity = room.seats.filter((s) => !s.isDisabled).length;

        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'UPDATE_CLASSROOM',
          entityType: 'Classroom',
          entityId: room.id,
          details: `${room.roomNumber}: ${room.usableCapacity} usable seats`,
        });
        return sendSuccess(res, room, 'Classroom updated successfully');
      }
      const updated = await updateClassroomWithSeats(id, req.body);
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'UPDATE_CLASSROOM',
        entityType: 'Classroom',
        entityId: id,
        newValues: updated,
        requestId: req.requestId,
      });
      void publishRealtimeEvent('classroom.updated', { entityId: id });
      return sendSuccess(res, updated, 'Classroom updated successfully');
    } catch (err) {
      next(err);
    }
  }
);

// Deactivate classroom
router.delete(
  '/:id',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const room = store.classrooms.find((c) => c.id === id);
        if (!room) throw new AppError(404, 'CLASSROOM_NOT_FOUND', 'Classroom not found.');
        room.isActive = false;
        saveLocalStore(store);
        void publishRealtimeEvent('classroom.updated', { entityId: id });
      return sendSuccess(res, null, 'Classroom deactivated');
      }
      await prisma.classroom.update({ where: { id }, data: { isActive: false } });
      void publishRealtimeEvent('classroom.updated', { entityId: id });
      return sendSuccess(res, null, 'Classroom deactivated');
    } catch (err) {
      next(err);
    }
  }
);

// Check classroom availability
router.get('/:id/availability', async (req, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const startTime = new Date(String(req.query.startTime));
    const endTime = new Date(String(req.query.endTime));
    const excludeExaminationId = req.query.excludeExaminationId as string | undefined;

    if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) {
      throw new AppError(400, 'INVALID_TIME_RANGE', 'Valid startTime and endTime are required.');
    }

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const conflict = store.examinations.find(
        (e) =>
          e.id !== excludeExaminationId &&
          e.status !== 'CANCELLED' &&
          e.status !== 'REJECTED' &&
          e.classroomIds.includes(id) &&
          new Date(e.startTime) < endTime &&
          new Date(e.endTime) > startTime
      );
      if (conflict) {
        throw new AppError(
          409,
          'CLASSROOM_CONFLICT',
          `Classroom is already reserved for "${conflict.title}" during this time range.`
        );
      }
      return sendSuccess(res, { available: true }, 'Classroom is available');
    }

    await checkClassroomAvailability(id, startTime, endTime, excludeExaminationId);
    return sendSuccess(res, { available: true }, 'Classroom is available');
  } catch (err) {
    next(err);
  }
});

export default router;
