import crypto from 'node:crypto';
import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/audit.service.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { adminApiLimiter } from '../config/rateLimit.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';

const router = Router();
router.use(authenticate);
router.use(adminApiLimiter);

// List permanent faculty-subject-section mappings with actual student counts
router.get('/', authorize('ADMIN', 'FACULTY'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const cohortId = req.query.cohortId as string | undefined;
    const subjectId = req.query.subjectId as string | undefined;
    const sectionId = req.query.sectionId as string | undefined;

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const userMap = new Map(store.users.map((u) => [u.id, u]));
      const subMap = new Map(store.subjects.map((s) => [s.id, s]));
      const secMap = new Map(store.sections.map((s) => [s.id, s]));
      const cohortMap = new Map(store.cohorts.map((c) => [c.id, c]));
      const ayMap = new Map(store.academicYears.map((y) => [y.id, y]));

      const items = store.mappings
        .filter((m) => m.isActive)
        .filter((m) => (!cohortId || m.cohortId === cohortId))
        .filter((m) => (!subjectId || m.subjectId === subjectId))
        .filter((m) => (!sectionId || m.sectionId === sectionId))
        .filter((m) => (req.user!.role === 'FACULTY' ? m.facultyUserId === req.user!.sub : true))
        .map((m) => {
          const fac = userMap.get(m.facultyUserId);
          const sub = subMap.get(m.subjectId);
          const sec = secMap.get(m.sectionId);
          const cohort = cohortMap.get(m.cohortId);
          const ay = cohort ? ayMap.get(cohort.academicYearId) : undefined;
          const count = store.rosterMemberships.filter((r) => r.mappingId === m.id).length;
          return {
            id: m.id,
            facultyUserId: m.facultyUserId,
            subjectId: m.subjectId,
            cohortId: m.cohortId,
            sectionId: m.sectionId,
            faculty: { id: m.facultyUserId, fullName: fac?.fullName ?? 'Unknown', facultyId: fac?.facultyId },
            subject: { id: m.subjectId, name: sub?.name ?? 'Unknown', code: sub?.code ?? '', abbreviation: sub?.abbreviation ?? '' },
            section: sec,
            cohort: cohort ? { ...cohort, academicYear: ay } : undefined,
            _count: { rosterMemberships: count },
          };
        });

      return sendSuccess(res, items, 'Mappings retrieved');
    }

    const where = {
      isActive: true,
      ...(cohortId ? { cohortId } : {}),
      ...(subjectId ? { subjectId } : {}),
      ...(sectionId ? { sectionId } : {}),
      ...(req.user!.role === 'FACULTY' ? { facultyUserId: req.user!.sub } : {}),
    };

    const mappings = await prisma.facultySubjectMapping.findMany({
      where,
      include: {
        faculty: { select: { id: true, fullName: true, facultyId: true } },
        subject: { select: { id: true, name: true, code: true } },
        section: {
          include: { defaultClassroom: { select: { id: true, roomNumber: true, name: true } } },
        },
        cohort: { include: { academicYear: true } },
        _count: { select: { rosterMemberships: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return sendSuccess(res, mappings, 'Mappings retrieved');
  } catch (err) {
    next(err);
  }
});

// Create or update a permanent mapping and assign student roster
router.post(
  '/',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { facultyUserId, subjectId, cohortId, sectionId, studentIds } = req.body as {
        facultyUserId: string;
        subjectId: string;
        cohortId?: string;
        sectionId: string;
        studentIds?: string[];
      };

      if (!facultyUserId || !subjectId || !sectionId) {
        throw new AppError(400, 'VALIDATION_ERROR', 'facultyUserId, subjectId, and sectionId are required.');
      }

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const targetCohortId = cohortId || store.cohorts[0]?.id || 'cohort-3-2-2026';
        let mapping = store.mappings.find(
          (m) => m.subjectId === subjectId && m.cohortId === targetCohortId && m.sectionId === sectionId
        );
        if (mapping) {
          mapping.facultyUserId = facultyUserId;
          mapping.isActive = true;
        } else {
          mapping = {
            id: `map-${subjectId}-${sectionId}-${crypto.randomUUID().slice(0, 4)}`,
            facultyUserId,
            subjectId,
            cohortId: targetCohortId,
            sectionId,
            isActive: true,
            isTestRecord: false,
          };
          store.mappings.push(mapping);
        }
        if (Array.isArray(studentIds)) {
          for (const studentId of studentIds) {
            if (!store.rosterMemberships.some((r) => r.mappingId === mapping!.id && r.studentId === studentId)) {
              store.rosterMemberships.push({
                id: crypto.randomUUID(),
                mappingId: mapping.id,
                studentId,
              });
            }
          }
        }
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'UPSERT_FACULTY_MAPPING',
          entityType: 'FacultySubjectMapping',
          entityId: mapping.id,
        });
        void publishRealtimeEvent('mapping.updated', { entityId: mapping?.id, facultyUserId });
      return sendSuccess(res, mapping, 'Mapping saved successfully', 201);
      }

      const resolvedCohortId =
        cohortId ||
        (await prisma.academicCohort.findFirst({ where: { isActive: true }, select: { id: true } }))?.id;
      if (!resolvedCohortId) {
        throw new AppError(400, 'COHORT_REQUIRED', 'No active academic cohort found.');
      }
      const mapping = await prisma.$transaction(async (tx) => {
        const upserted = await tx.facultySubjectMapping.upsert({
          where: {
            subjectId_cohortId_sectionId: { subjectId, cohortId: resolvedCohortId, sectionId },
          },
          update: { facultyUserId, isActive: true },
          create: { facultyUserId, subjectId, cohortId: resolvedCohortId, sectionId },
        });

        if (Array.isArray(studentIds) && studentIds.length > 0) {
          await tx.rosterMembership.createMany({
            data: studentIds.map((studentId) => ({
              mappingId: upserted.id,
              studentId,
            })),
            skipDuplicates: true,
          });
        }

        return tx.facultySubjectMapping.findUnique({
          where: { id: upserted.id },
          include: {
            faculty: { select: { id: true, fullName: true } },
            subject: { select: { id: true, name: true, code: true } },
            section: { select: { id: true, name: true, group: true } },
            _count: { select: { rosterMemberships: true } },
          },
        });
      });

      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'UPSERT_FACULTY_MAPPING',
        entityType: 'FacultySubjectMapping',
        entityId: mapping?.id,
        newValues: mapping,
        requestId: req.requestId,
      });

      void publishRealtimeEvent('mapping.updated', { entityId: mapping?.id, facultyUserId });
      return sendSuccess(res, mapping, 'Mapping saved successfully', 201);
    } catch (err) {
      next(err);
    }
  }
);

// Delete mapping
router.delete(
  '/:id',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const m = store.mappings.find((x) => x.id === id);
        if (!m) throw new AppError(404, 'NOT_FOUND', 'Mapping not found.');
        m.isActive = false;
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'DEACTIVATE_FACULTY_MAPPING',
          entityType: 'FacultySubjectMapping',
          entityId: id,
        });
        return sendSuccess(res, null, 'Mapping deactivated');
      }

      await prisma.facultySubjectMapping.update({
        where: { id },
        data: { isActive: false },
      });
      void publishRealtimeEvent('mapping.updated', { entityId: id });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'DEACTIVATE_FACULTY_MAPPING',
        entityType: 'FacultySubjectMapping',
        entityId: id,
        requestId: req.requestId,
      });
      return sendSuccess(res, null, 'Mapping deactivated');
    } catch (err) {
      next(err);
    }
  }
);

// View permanent roster students for a specific subject-section mapping
router.get(
  '/:id/roster',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const mapping = store.mappings.find((m) => m.id === id && m.isActive);
        if (!mapping) throw new AppError(404, 'MAPPING_NOT_FOUND', 'Faculty mapping not found.');
        if (req.user!.role === 'FACULTY' && mapping.facultyUserId !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'You can only view rosters for your own assigned sections.');
        }
        const stuById = new Map(store.students.map((s) => [s.id, s]));
        const students = store.rosterMemberships
          .filter((rm) => rm.mappingId === id)
          .map((rm) => stuById.get(rm.studentId))
          .filter((s): s is NonNullable<typeof s> => Boolean(s && s.isActive))
          .sort((a, b) => a.registrationNumber.localeCompare(b.registrationNumber))
          .map((s) => ({
            id: s.id,
            registrationNumber: s.registrationNumber,
            fullName: s.fullName,
            group: s.group,
          }));
        return sendSuccess(res, { mappingId: id, total: students.length, students }, 'Permanent roster retrieved');
      }

      const mapping = await prisma.facultySubjectMapping.findUnique({
        where: { id },
        include: {
          subject: { select: { id: true, name: true, code: true } },
          section: { select: { id: true, name: true, group: true } },
          faculty: { select: { id: true, fullName: true } },
          cohort: { include: { academicYear: true } },
          rosterMemberships: {
            include: {
              student: { select: { id: true, registrationNumber: true, fullName: true, isActive: true } },
            },
          },
        },
      });
      if (!mapping || !mapping.isActive) {
        throw new AppError(404, 'MAPPING_NOT_FOUND', 'Faculty mapping not found.');
      }
      if (req.user!.role === 'FACULTY' && mapping.facultyUserId !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'You can only view rosters for your own assigned sections.');
      }

      const students = mapping.rosterMemberships
        .filter((rm) => rm.student.isActive)
        .map((rm) => ({
          id: rm.student.id,
          registrationNumber: rm.student.registrationNumber,
          fullName: rm.student.fullName,
        }))
        .sort((a, b) => a.registrationNumber.localeCompare(b.registrationNumber));

      return sendSuccess(
        res,
        {
          mappingId: mapping.id,
          subject: mapping.subject,
          section: mapping.section,
          faculty: mapping.faculty,
          cohort: mapping.cohort,
          updatedAt: mapping.updatedAt,
          total: students.length,
          students,
        },
        'Permanent roster retrieved'
      );
    } catch (err) {
      next(err);
    }
  }
);

// Remove a student from a specific permanent subject-section roster without deleting master record
router.delete(
  '/:id/roster/:studentId',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const mappingId = String(req.params.id);
      const studentId = String(req.params.studentId);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const mapping = store.mappings.find((m) => m.id === mappingId && m.isActive);
        if (!mapping) throw new AppError(404, 'MAPPING_NOT_FOUND', 'Faculty mapping not found.');
        if (req.user!.role === 'FACULTY' && mapping.facultyUserId !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'Unauthorized roster modification.');
        }
        store.rosterMemberships = store.rosterMemberships.filter(
          (rm) => !(rm.mappingId === mappingId && rm.studentId === studentId)
        );
        saveLocalStore(store);
        return sendSuccess(res, null, 'Student removed from subject roster');
      }

      const mapping = await prisma.facultySubjectMapping.findUnique({ where: { id: mappingId } });
      if (!mapping) throw new AppError(404, 'MAPPING_NOT_FOUND', 'Faculty mapping not found.');
      if (req.user!.role === 'FACULTY' && mapping.facultyUserId !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'Unauthorized roster modification.');
      }
      await prisma.rosterMembership.deleteMany({
        where: { mappingId, studentId },
      });
      void publishRealtimeEvent('roster.updated', { entityId: mappingId, facultyUserId: mapping.facultyUserId });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'REMOVE_FROM_ROSTER',
        entityType: 'RosterMembership',
        entityId: `${mappingId}:${studentId}`,
        requestId: req.requestId,
      });
      return sendSuccess(res, null, 'Student removed from subject roster');
    } catch (err) {
      next(err);
    }
  }
);

export default router;
