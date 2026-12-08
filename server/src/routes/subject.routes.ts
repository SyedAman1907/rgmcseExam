import crypto from 'node:crypto';
import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { createSubjectSchema } from '../validators/academic.validator.js';
import { recordAuditLog } from '../services/audit.service.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { adminApiLimiter } from '../config/rateLimit.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);
router.use(adminApiLimiter);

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
            sectionMappingsCount: maps.length,
            assignedSections:
              [...new Set(maps.map((m) => m.section?.name).filter(Boolean))].sort().join(', ') ||
              s.applicableSections.join(', '),
          };
        });
      return sendSuccess(res, items, 'Subjects retrieved');
    }

    const subjects = await prisma.subject.findMany({
      where: {
        isActive: true,
        ...(cohortId ? { cohortId } : {}),
      },
      include: {
        cohort: { include: { academicYear: true } },
        facultyMappings: {
          where: { isActive: true },
          include: {
            faculty: { select: { id: true, fullName: true, facultyId: true } },
            section: { select: { id: true, name: true, group: true } },
          },
          orderBy: { section: { name: 'asc' } },
        },
      },
      orderBy: { name: 'asc' },
    });

    const formattedSubjects = subjects.map((s) => {
      const mappedSections = [...new Set(s.facultyMappings.map((m) => m.section?.name).filter(Boolean))].sort();
      return {
        ...s,
        assignedFacultyCount: new Set(s.facultyMappings.map((m) => m.facultyUserId)).size,
        sectionMappingsCount: s.facultyMappings.length,
        assignedSections: mappedSections.join(', ') || s.applicableSections.join(', '),
      };
    });

    return sendSuccess(res, formattedSubjects, 'Subjects retrieved');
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
      const resolvedCohortId =
        body.cohortId ||
        (await prisma.academicCohort.findFirst({ where: { isActive: true }, select: { id: true } }))?.id;
      if (!resolvedCohortId) {
        throw new AppError(400, 'COHORT_REQUIRED', 'No active academic cohort found.');
      }

      const derivedGroups: ('GROUP_A' | 'GROUP_B')[] =
        body.applicableGroups ??
        Array.from(
          new Set(
            body.applicableSections.map((sec) =>
              ['A1', 'A2', 'A3'].includes(sec.toUpperCase()) ? 'GROUP_A' : 'GROUP_B'
            )
          )
        );

      const subject = await prisma.$transaction(async (tx) => {
        const created = await tx.subject.create({
          data: {
            name: body.name,
            code: body.code,
            abbreviation: body.abbreviation || body.code,
            cohortId: resolvedCohortId,
            department: body.department,
            applicableGroups: derivedGroups,
            applicableSections: body.applicableSections,
          },
        });

        if (body.facultyAssignments && body.facultyAssignments.length > 0) {
          for (const assignment of body.facultyAssignments) {
            await tx.facultySubjectMapping.create({
              data: {
                facultyUserId: assignment.facultyUserId,
                subjectId: created.id,
                cohortId: resolvedCohortId,
                sectionId: assignment.sectionId,
              },
            });
          }
        }

        return tx.subject.findUnique({
          where: { id: created.id },
          include: {
            facultyMappings: {
              where: { isActive: true },
              include: {
                faculty: { select: { id: true, fullName: true } },
                section: { select: { id: true, name: true, group: true } },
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
      if (body.facultyAssignments && body.facultyAssignments.length > 0) {
        void publishRealtimeEvent('mapping.updated', { entityId: subject?.id });
      }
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
      const { name, code, abbreviation, applicableSections, applicableGroups, facultyAssignments } = req.body as {
        name?: string;
        code?: string;
        abbreviation?: string;
        applicableSections?: string[];
        applicableGroups?: ('GROUP_A' | 'GROUP_B')[];
        facultyAssignments?: Array<{ sectionId: string; facultyUserId: string }>;
      };

      const updated = await prisma.$transaction(async (tx) => {
        const current = await tx.subject.findUnique({ where: { id } });
        if (!current) throw new AppError(404, 'NOT_FOUND', 'Subject not found.');

        const nextSections = Array.isArray(applicableSections) ? applicableSections : current.applicableSections;
        const nextGroups = Array.isArray(applicableGroups)
          ? applicableGroups
          : Array.isArray(applicableSections)
            ? Array.from(
                new Set(
                  nextSections.map((sec) =>
                    ['A1', 'A2', 'A3'].includes(sec.toUpperCase()) ? ('GROUP_A' as const) : ('GROUP_B' as const)
                  )
                )
              )
            : current.applicableGroups;

        const sub = await tx.subject.update({
          where: { id },
          data: {
            ...(name ? { name: name.trim() } : {}),
            ...(code ? { code: code.trim().toUpperCase() } : {}),
            ...(abbreviation ? { abbreviation: abbreviation.trim().toUpperCase() } : {}),
            ...(Array.isArray(applicableSections) ? { applicableSections: nextSections, applicableGroups: nextGroups } : {}),
          },
        });

        if (Array.isArray(facultyAssignments)) {
          const keepSectionIds = new Set(facultyAssignments.map((a) => a.sectionId));
          await tx.facultySubjectMapping.updateMany({
            where: {
              subjectId: id,
              cohortId: current.cohortId,
              ...(keepSectionIds.size > 0 ? { sectionId: { notIn: [...keepSectionIds] } } : {}),
            },
            data: { isActive: false },
          });

          for (const assignment of facultyAssignments) {
            if (!assignment.sectionId || !assignment.facultyUserId) continue;
            await tx.facultySubjectMapping.upsert({
              where: {
                subjectId_cohortId_sectionId: {
                  subjectId: id,
                  cohortId: current.cohortId,
                  sectionId: assignment.sectionId,
                },
              },
              update: { facultyUserId: assignment.facultyUserId, isActive: true },
              create: {
                facultyUserId: assignment.facultyUserId,
                subjectId: id,
                cohortId: current.cohortId,
                sectionId: assignment.sectionId,
                isActive: true,
              },
            });
          }
        }

        return tx.subject.findUnique({
          where: { id },
          include: {
            facultyMappings: {
              where: { isActive: true },
              include: {
                faculty: { select: { id: true, fullName: true } },
                section: { select: { id: true, name: true, group: true } },
              },
            },
          },
        });
      });

      void publishRealtimeEvent('subject.updated', { entityId: id });
      if (Array.isArray(facultyAssignments)) {
        void publishRealtimeEvent('mapping.updated', { entityId: id });
      }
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
