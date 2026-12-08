import crypto from 'node:crypto';
import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import {
  createAcademicYearSchema,
  createCohortSchema,
  createSectionSchema,
} from '../validators/academic.validator.js';
import { recordAuditLog } from '../services/audit.service.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { adminApiLimiter } from '../config/rateLimit.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);
router.use(adminApiLimiter);

// Academic Years
router.get('/academic-years', async (_req, res: Response, next: NextFunction) => {
  try {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      return sendSuccess(res, store.academicYears, 'Academic years retrieved');
    }
    const years = await prisma.academicYear.findMany({ orderBy: { name: 'desc' } });
    return sendSuccess(res, years, 'Academic years retrieved');
  } catch (err) {
    next(err);
  }
});

router.post(
  '/academic-years',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = createAcademicYearSchema.parse(req.body);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        if (store.academicYears.some((y) => y.name === body.name)) {
          throw new AppError(409, 'DUPLICATE_RECORD', 'Academic year already exists.');
        }
        if (body.isDefault) {
          store.academicYears.forEach((y) => (y.isDefault = false));
        }
        const created = {
          id: crypto.randomUUID(),
          name: body.name,
          isDefault: Boolean(body.isDefault),
          isActive: true,
        };
        store.academicYears.unshift(created);
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'CREATE_ACADEMIC_YEAR',
          entityType: 'AcademicYear',
          entityId: created.id,
          details: created.name,
        });
        return sendSuccess(res, created, 'Academic year created', 201);
      }

      const year = await prisma.$transaction(async (tx) => {
        if (body.isDefault) {
          await tx.academicYear.updateMany({ data: { isDefault: false } });
        }
        return tx.academicYear.create({ data: body });
      });

      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'CREATE_ACADEMIC_YEAR',
        entityType: 'AcademicYear',
        entityId: year.id,
        newValues: year,
        requestId: req.requestId,
      });

      void publishRealtimeEvent('academic.updated', { entityId: year.id });
      return sendSuccess(res, year, 'Academic year created', 201);
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/academic-years/:id',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const year = store.academicYears.find((y) => y.id === id);
        if (!year) throw new AppError(404, 'NOT_FOUND', 'Academic year not found.');
        if (req.body.name) year.name = String(req.body.name).trim();
        if (typeof req.body.isActive === 'boolean') year.isActive = req.body.isActive;
        if (req.body.isDefault) {
          store.academicYears.forEach((y) => (y.isDefault = false));
          year.isDefault = true;
        }
        saveLocalStore(store);
        return sendSuccess(res, year, 'Academic year updated');
      }
      const updated = await prisma.academicYear.update({
        where: { id },
        data: req.body,
      });
      void publishRealtimeEvent('academic.updated', { entityId: id });
      return sendSuccess(res, updated, 'Academic year updated');
    } catch (err) {
      next(err);
    }
  }
);

// Academic Cohorts
router.get('/cohorts', async (req, res: Response, next: NextFunction) => {
  try {
    const academicYearId = req.query.academicYearId as string | undefined;
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const ayMap = new Map(store.academicYears.map((y) => [y.id, y]));
      const cohorts = store.cohorts
        .filter((c) => !academicYearId || c.academicYearId === academicYearId)
        .map((c) => ({ ...c, academicYear: ayMap.get(c.academicYearId) }));
      return sendSuccess(res, cohorts, 'Academic cohorts retrieved');
    }
    const cohorts = await prisma.academicCohort.findMany({
      where: academicYearId ? { academicYearId } : undefined,
      include: { academicYear: true },
      orderBy: [{ studentYear: 'asc' }, { semester: 'asc' }],
    });
    return sendSuccess(res, cohorts, 'Academic cohorts retrieved');
  } catch (err) {
    next(err);
  }
});

router.post(
  '/cohorts',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = createCohortSchema.parse(req.body);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exists = store.cohorts.some(
          (c) =>
            c.academicYearId === body.academicYearId &&
            c.studentYear === body.studentYear &&
            c.semester === body.semester
        );
        if (exists) throw new AppError(409, 'DUPLICATE_RECORD', 'Cohort already exists.');
        const created = {
          id: crypto.randomUUID(),
          academicYearId: body.academicYearId,
          studentYear: body.studentYear,
          semester: body.semester,
          regulation: String(req.body.regulation || 'R-23'),
          batch: String(req.body.batch || '2024'),
          isActive: true,
        };
        store.cohorts.push(created);
        saveLocalStore(store);
        return sendSuccess(res, created, 'Academic cohort created', 201);
      }
      const cohort = await prisma.academicCohort.create({
        data: body,
        include: { academicYear: true },
      });
      void publishRealtimeEvent('academic.updated', { entityId: cohort.id });
      return sendSuccess(res, cohort, 'Academic cohort created', 201);
    } catch (err) {
      next(err);
    }
  }
);

// Sections
router.get('/sections', async (req, res: Response, next: NextFunction) => {
  try {
    const group = req.query.group as 'GROUP_A' | 'GROUP_B' | undefined;
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const items = store.sections.filter((s) => s.isActive && (!group || s.group === group));
      return sendSuccess(res, items, 'Sections retrieved');
    }
    const sections = await prisma.section.findMany({
      where: { isActive: true, ...(group ? { group } : {}) },
      include: { defaultClassroom: true },
      orderBy: { name: 'asc' },
    });
    return sendSuccess(res, sections, 'Sections retrieved');
  } catch (err) {
    next(err);
  }
});

router.post(
  '/sections',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = createSectionSchema.parse(req.body);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        if (store.sections.some((s) => s.name === body.name)) {
          throw new AppError(409, 'DUPLICATE_RECORD', 'Section already exists.');
        }
        const created = {
          id: `sec-${body.name}`,
          name: body.name,
          group: body.group,
          department: body.department,
          defaultClassroomRoomNumber: null,
          isActive: true,
        };
        store.sections.push(created);
        saveLocalStore(store);
        return sendSuccess(res, created, 'Section created', 201);
      }
      const section = await prisma.section.create({ data: body });
      void publishRealtimeEvent('academic.updated', { entityId: section.id });
      return sendSuccess(res, section, 'Section created', 201);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
