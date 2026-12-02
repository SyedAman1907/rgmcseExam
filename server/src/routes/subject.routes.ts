import crypto from 'node:crypto';
import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { createSubjectSchema } from '../validators/academic.validator.js';
import { recordAuditLog } from '../services/audit.service.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

// List subjects
router.get('/', async (req, res: Response, next: NextFunction) => {
  try {
    const cohortId = req.query.cohortId as string | undefined;
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const userMap = new Map(store.users.map((u) => [u.id, u]));
      const secMap = new Map(store.sections.map((s) => [s.id, s]));
      const cohortMap = new Map(store.cohorts.map((c) => [c.id, c]));

      const items = store.subjects
        .filter((s) => s.isActive && (!cohortId || s.cohortId === cohortId))
        .map((s) => {
          const maps = store.mappings
            .filter((m) => m.subjectId === s.id && m.isActive)
            .map((m) => ({
              id: m.id,
              faculty: { id: m.facultyUserId, fullName: userMap.get(m.facultyUserId)?.fullName ?? 'Unknown' },
              section: secMap.get(m.sectionId),
            }));
          return {
            ...s,
            cohort: cohortMap.get(s.cohortId),
            facultyMappings: maps,
            assignedFacultyCount: new Set(maps.map((m) => m.faculty.id)).size,
            assignedSections: s.applicableSections.join(', '),
          };
        });
      return sendSuccess(res, items, 'Subjects retrieved');
    }

    const subjects = await prisma.subject.findMany({
      where: cohortId ? { cohortId } : undefined,
      include: {
        cohort: { include: { academicYear: true } },
        facultyMappings: {
          where: { isActive: true },
          include: {
            faculty: { select: { id: true, fullName: true, facultyId: true } },
            section: { select: { id: true, name: true, group: true } },
          },
        },
      },
      orderBy: { name: 'asc' },
    });
    return sendSuccess(res, subjects, 'Subjects retrieved');
  } catch (err) {
    next(err);
  }
});

// Create subject
router.post(
  '/',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const name = String(req.body.name || '').trim();
        const code = String(req.body.code || '').trim().toUpperCase();
        const abbreviation = String(req.body.abbreviation || '').trim().toUpperCase();
        const cohortId = String(req.body.cohortId || store.cohorts[0]?.id || 'cohort-3-2-2026');
        const applicableSections: string[] = Array.isArray(req.body.applicableSections) && req.body.applicableSections.length
          ? req.body.applicableSections
          : ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'];
        const applicableGroups: ('GROUP_A' | 'GROUP_B')[] = Array.isArray(req.body.applicableGroups) && req.body.applicableGroups.length
          ? req.body.applicableGroups
          : ['GROUP_A', 'GROUP_B'];

        if (!name || !code) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Subject name and code are required.');
        }
        if (store.subjects.some((s) => s.code === code && s.cohortId === cohortId && s.isActive)) {
          throw new AppError(409, 'DUPLICATE_RECORD', `Subject code ${code} already exists in this cohort.`);
        }

        const created = {
          id: `sub-${crypto.randomUUID().slice(0, 8)}`,
          name,
          code,
          abbreviation: abbreviation || code,
          cohortId,
          applicableGroups,
          applicableSections,
          isActive: true,
        };
        store.subjects.push(created);
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'CREATE_SUBJECT',
          entityType: 'Subject',
          entityId: created.id,
          details: `${created.name} (${created.code})`,
        });
        return sendSuccess(res, created, 'Subject created successfully', 201);
      }

      const body = createSubjectSchema.parse(req.body);
      const subject = await prisma.$transaction(async (tx) => {
        const created = await tx.subject.create({
          data: {
            name: body.name,
            code: body.code,
            abbreviation: body.abbreviation,
            cohortId: body.cohortId,
            department: body.department,
            applicableGroups: body.applicableGroups,
            applicableSections: body.applicableSections,
          },
        });

        if (body.facultyAssignments && body.facultyAssignments.length > 0) {
          for (const assignment of body.facultyAssignments) {
            await tx.facultySubjectMapping.create({
              data: {
                facultyUserId: assignment.facultyUserId,
                subjectId: created.id,
                cohortId: body.cohortId,
                sectionId: assignment.sectionId,
              },
            });
          }
        }

        return tx.subject.findUnique({
          where: { id: created.id },
          include: {
            facultyMappings: {
              include: {
                faculty: { select: { id: true, fullName: true } },
                section: { select: { id: true, name: true } },
              },
            },
          },
        });
      });

      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'CREATE_SUBJECT',
        entityType: 'Subject',
        entityId: subject?.id,
        newValues: subject,
        requestId: req.requestId,
      });

      void publishRealtimeEvent('subject.updated', { entityId: subject?.id });
      return sendSuccess(res, subject, 'Subject created successfully', 201);
    } catch (err) {
      next(err);
    }
  }
);

// Update subject
router.patch(
  '/:id',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const sub = store.subjects.find((s) => s.id === id);
        if (!sub) throw new AppError(404, 'NOT_FOUND', 'Subject not found.');
        if (req.body.name) sub.name = String(req.body.name).trim();
        if (req.body.code) sub.code = String(req.body.code).trim().toUpperCase();
        if (req.body.abbreviation) sub.abbreviation = String(req.body.abbreviation).trim().toUpperCase();
        if (Array.isArray(req.body.applicableSections)) sub.applicableSections = req.body.applicableSections;
        saveLocalStore(store);
        return sendSuccess(res, sub, 'Subject updated successfully');
      }
      const updated = await prisma.subject.update({ where: { id }, data: req.body });
      void publishRealtimeEvent('subject.updated', { entityId: id });
      return sendSuccess(res, updated, 'Subject updated successfully');
    } catch (err) {
      next(err);
    }
  }
);

// Delete/archive subject
router.delete(
  '/:id',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const sub = store.subjects.find((s) => s.id === id);
        if (!sub) throw new AppError(404, 'NOT_FOUND', 'Subject not found.');
        sub.isActive = false;
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'ARCHIVE_SUBJECT',
          entityType: 'Subject',
          entityId: id,
          details: sub.name,
        });
        return sendSuccess(res, null, 'Subject archived successfully');
      }
      await prisma.subject.update({ where: { id }, data: { isActive: false } });
      void publishRealtimeEvent('subject.updated', { entityId: id });
      return sendSuccess(res, null, 'Subject archived');
    } catch (err) {
      next(err);
    }
  }
);

export default router;
