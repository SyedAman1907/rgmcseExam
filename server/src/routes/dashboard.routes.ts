import { Router, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';
import { AppError } from '../middleware/errorHandler.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { env } from '../config/env.js';
import { adminApiLimiter } from '../config/rateLimit.js';
import {
  deleteSecondYearMockData,
  generateSecondYearMockData,
  previewSecondYearMockData,
  setupSecondYearSubjectsAndMappings,
} from '../services/secondYearMock.service.js';

const router = Router();
router.use(authenticate);
router.use(adminApiLimiter);

// Admin dashboard live metrics
router.get('/dashboard', authorize('ADMIN'), async (_req, res: Response, next: NextFunction) => {
  try {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const activeStudents = store.students.filter((s) => s.isActive);
      const activeFaculty = store.users.filter((u) => u.role === 'FACULTY' && u.isActive);
      const activeSubjects = store.subjects.filter((s) => s.isActive);
      const activeClassrooms = store.classrooms.filter((c) => c.isActive);
      const now = new Date();
      const todayStr = now.toISOString().slice(0, 10);

      return sendSuccess(
        res,
        {
          devMode: true,
          metrics: {
            totalStudents: activeStudents.length,
            groupAStudents: activeStudents.filter((s) => s.group === 'GROUP_A').length,
            groupBStudents: activeStudents.filter((s) => s.group === 'GROUP_B').length,
            totalFaculty: activeFaculty.length,
            totalSubjects: activeSubjects.length,
            totalMappings: store.mappings.filter((m) => m.isActive).length,
            totalClassrooms: activeClassrooms.length,
            totalUsableSeats: activeClassrooms.reduce((acc, c) => acc + c.usableCapacity, 0),
            todaysExaminations: store.examinations.filter((e) => e.examDate === todayStr && e.status !== 'CANCELLED').length,
            upcomingExaminations: store.examinations.filter((e) => new Date(e.startTime) > now && !['CANCELLED', 'COMPLETED'].includes(e.status)).length,
            pendingApprovals: store.examinations.filter((e) => e.status === 'PENDING_APPROVAL').length,
            publishedExaminations: store.examinations.filter((e) => e.status === 'PUBLISHED').length,
            ongoingExaminations: store.examinations.filter((e) => e.status === 'ONGOING').length,
            completedExaminations: store.examinations.filter((e) => e.status === 'COMPLETED').length,
            cancelledExaminations: store.examinations.filter((e) => e.status === 'CANCELLED').length,
          },
          recentAuditLogs: store.auditLogs.slice(0, 8),
        },
        'Dashboard metrics retrieved'
      );
    }

    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 999);

    const [
      totalStudents,
      groupAStudents,
      groupBStudents,
      totalFaculty,
      totalSubjects,
      totalMappings,
      totalClassrooms,
      usableSeatsAgg,
      todaysExaminations,
      upcomingExaminations,
      pendingApprovals,
      publishedExaminations,
      ongoingExaminations,
      completedExaminations,
      cancelledExaminations,
      recentAuditLogs,
    ] = await Promise.all([
      prisma.student.count({ where: { isActive: true } }),
      prisma.studentEnrollment.count({ where: { group: 'GROUP_A', student: { isActive: true } } }),
      prisma.studentEnrollment.count({ where: { group: 'GROUP_B', student: { isActive: true } } }),
      prisma.user.count({ where: { role: 'FACULTY', isActive: true } }),
      prisma.subject.count({ where: { isActive: true } }),
      prisma.facultySubjectMapping.count({ where: { isActive: true } }),
      prisma.classroom.count({ where: { isActive: true } }),
      prisma.classroom.aggregate({
        where: { isActive: true },
        _sum: { usableCapacity: true },
      }),
      prisma.examination.count({
        where: { examDate: { gte: startOfDay, lte: endOfDay }, status: { not: 'CANCELLED' } },
      }),
      prisma.examination.count({
        where: { startTime: { gt: now }, status: { notIn: ['CANCELLED', 'COMPLETED'] } },
      }),
      prisma.examination.count({ where: { status: { in: ['PENDING_APPROVAL', 'ALLOCATED'] } } }),
      prisma.examination.count({ where: { status: 'PUBLISHED' } }),
      prisma.examination.count({ where: { status: 'ONGOING' } }),
      prisma.examination.count({ where: { status: 'COMPLETED' } }),
      prisma.examination.count({ where: { status: 'CANCELLED' } }),
      prisma.auditLog.findMany({
        take: 10,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          action: true,
          entityType: true,
          actorRole: true,
          status: true,
          createdAt: true,
          actor: { select: { fullName: true } },
        },
      }),
    ]);

    return sendSuccess(
      res,
      {
        devMode: false,
        metrics: {
          totalStudents,
          groupAStudents,
          groupBStudents,
          totalFaculty,
          totalSubjects,
          totalMappings,
          totalClassrooms,
          totalUsableSeats: usableSeatsAgg._sum.usableCapacity ?? 0,
          todaysExaminations,
          upcomingExaminations,
          pendingApprovals,
          publishedExaminations,
          ongoingExaminations,
          completedExaminations,
          cancelledExaminations,
        },
        recentAuditLogs: recentAuditLogs.map((l) => ({
          ...l,
          actorName: l.actor?.fullName ?? 'System',
        })),
      },
      'Dashboard metrics retrieved'
    );
  } catch (err) {
    next(err);
  }
});

// Examination timetable
router.get('/timetable', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      let exams = store.examinations.filter((e) => e.status !== 'CANCELLED' && e.status !== 'REJECTED');
      if (req.user!.role === 'FACULTY') {
        exams = exams.filter((e) => e.facultyUserId === req.user!.sub);
      }
      const list = exams.map(({ allocations: _a, ...rest }) => rest);
      return sendSuccess(res, list, 'Timetable retrieved');
    }

    const cohortId = req.query.cohortId as string | undefined;
    const exams = await prisma.examination.findMany({
      where: {
        status: { notIn: ['CANCELLED', 'REJECTED'] },
        ...(cohortId ? { cohortId } : {}),
        ...(req.user!.role === 'FACULTY'
          ? {
              OR: [
                { createdById: req.user!.sub },
                { sections: { some: { facultyUserId: req.user!.sub } } },
              ],
            }
          : {}),
      },
      include: {
        subject: { select: { name: true, code: true } },
        cohort: { include: { academicYear: true } },
        sections: { include: { section: { select: { name: true, group: true } } } },
        reservations: {
          where: { status: 'ACTIVE' },
          include: { classroom: { select: { roomNumber: true, block: true } } },
        },
      },
      orderBy: { startTime: 'asc' },
    });
    return sendSuccess(
      res,
      exams.map((e) => ({
        ...e,
        subjectName: e.subject.name,
        subjectCode: e.subject.code,
        sectionNames: e.sections.map((s) => s.section.name),
        roomNumbers: e.reservations.map((r) => r.classroom.roomNumber),
        studentCount: e.sections.reduce((sum, s) => sum + s.studentCountSnapshot, 0),
      })),
      'Timetable retrieved'
    );
  } catch (err) {
    next(err);
  }
});

// Audit logs (Admin only)
router.get('/audit-logs', authorize('ADMIN'), async (req, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const skip = (page - 1) * limit;

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      return sendSuccess(
        res,
        {
          items: store.auditLogs.slice(skip, skip + limit),
          total: store.auditLogs.length,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(store.auditLogs.length / limit)),
        },
        'Audit logs retrieved'
      );
    }

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { actor: { select: { fullName: true, username: true } } },
      }),
      prisma.auditLog.count(),
    ]);

    return sendSuccess(
      res,
      {
        items: items.map((l) => ({
          ...l,
          actorName: l.actor?.fullName ?? 'System',
        })),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      'Audit logs retrieved'
    );
  } catch (err) {
    next(err);
  }
});

// Admin-only detailed real-time PostgreSQL monitoring & live academic record counts
router.get('/settings/database-status', authorize('ADMIN'), async (req, res: Response, next: NextFunction) => {
  try {
    const t0 = performance.now();
    await prisma.$queryRaw`SELECT 1`;
    const latencyMs = Math.round(performance.now() - t0);

    let migrationsApplied = 0;
    let latestMigration = 'unknown';
    try {
      const migs = await prisma.$queryRaw<Array<{ migration_name: string }>>`
        SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY finished_at DESC
      `;
      migrationsApplied = migs.length;
      latestMigration = migs[0]?.migration_name ?? 'none';
    } catch {
      // Ignore if migration table is inaccessible
    }

    const [
      totalStudents,
      totalFaculty,
      activeFaculty,
      totalSubjects,
      academicYears,
      sections,
      mappings,
      rosterMemberships,
      classrooms,
      usableSeatsAgg,
      examinations,
      approvedExaminations,
      publishedExaminations,
      ongoingExaminations,
      completedExaminations,
      cancelledExaminations,
      seatingAllocations,
    ] = await Promise.all([
      prisma.student.count({ where: { isActive: true } }),
      prisma.user.count({ where: { role: 'FACULTY' } }),
      prisma.user.count({ where: { role: 'FACULTY', isActive: true } }),
      prisma.subject.count({ where: { isActive: true } }),
      prisma.academicYear.count({ where: { isActive: true } }),
      prisma.section.count({ where: { isActive: true } }),
      prisma.facultySubjectMapping.count({ where: { isActive: true } }),
      prisma.rosterMembership.count(),
      prisma.classroom.count({ where: { isActive: true } }),
      prisma.classroom.aggregate({ where: { isActive: true }, _sum: { usableCapacity: true } }),
      prisma.examination.count(),
      prisma.examination.count({ where: { status: { in: ['APPROVED', 'VERIFIED'] } } }),
      prisma.examination.count({ where: { status: 'PUBLISHED' } }),
      prisma.examination.count({ where: { status: 'ONGOING' } }),
      prisma.examination.count({ where: { status: 'COMPLETED' } }),
      prisma.examination.count({ where: { status: 'CANCELLED' } }),
      prisma.seatingAllocation.count({ where: { allocationVersion: { isCurrent: true } } }),
    ]);

    return sendSuccess(
      res,
      {
        status: latencyMs > 1000 ? 'DEGRADED' : 'CONNECTED',
        engine: 'PostgreSQL',
        latencyMs,
        environment: env.NODE_ENV,
        serverTimestamp: new Date().toISOString(),
        migrationsApplied,
        latestMigration,
        liveCounts: {
          totalStudents,
          totalFaculty,
          activeFaculty,
          totalSubjects,
          academicYears,
          sections,
          mappings,
          rosterMemberships,
          classrooms,
          usableSeats: usableSeatsAgg._sum.usableCapacity ?? 0,
          examinations,
          approvedExaminations,
          publishedExaminations,
          ongoingExaminations,
          completedExaminations,
          cancelledExaminations,
          seatingAllocations,
        },
      },
      'PostgreSQL database status retrieved'
    );
  } catch (err) {
    next(err);
  }
});

// Secure Test Data Preview & Deletion (Admin only)
router.get('/settings/test-data/preview', authorize('ADMIN'), async (_req, res: Response, next: NextFunction) => {
  try {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const testExams = store.examinations.filter((e) => e.isTestRecord);
      const testAllocations = testExams.reduce((acc, e) => acc + e.allocations.length, 0);
      const testStudents = store.students.filter((s) => s.isTestRecord);
      const testMemberships = store.rosterMemberships.filter((r) => r.isTestRecord);
      return sendSuccess(
        res,
        {
          testExaminations: testExams.length,
          testAllocations,
          testStudents: testStudents.length,
          testRosterMemberships: testMemberships.length,
        },
        'Test data preview retrieved'
      );
    }
    const [
      testExams,
      testStudents,
      testRosterMemberships,
      testAllocations,
      officialStudents,
      officialMemberships,
      officialExaminations,
      officialAllocations,
    ] = await Promise.all([
      prisma.examination.count({ where: { isTestRecord: true } }),
      prisma.student.count({ where: { isTestRecord: true } }),
      prisma.rosterMembership.count({ where: { isTestRecord: true } }),
      prisma.seatingAllocation.count({ where: { examination: { isTestRecord: true } } }),
      prisma.student.count({ where: { isTestRecord: false, isActive: true } }),
      prisma.rosterMembership.count({ where: { isTestRecord: false } }),
      prisma.examination.count({ where: { isTestRecord: false } }),
      prisma.seatingAllocation.count({ where: { examination: { isTestRecord: false }, allocationVersion: { isCurrent: true } } }),
    ]);

    return sendSuccess(
      res,
      {
        testExaminations: testExams,
        testAllocations,
        testStudents,
        testRosterMemberships,
        officialStudents,
        officialMemberships,
        officialExaminations,
        officialAllocations,
      },
      'Test data preview retrieved'
    );
  } catch (err) {
    next(err);
  }
});

router.post('/settings/test-data/clear', authorize('ADMIN'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const phrase = String(req.body?.confirmationPhrase || '').trim();
    const password = String(req.body?.password || '');
    if (phrase !== 'DELETE TEST DATA' && phrase !== 'CLEAR TEST DATA') {
      throw new AppError(400, 'CONFIRMATION_MISMATCH', 'Please type DELETE TEST DATA exactly to confirm.');
    }

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const admin = store.users.find((u) => u.id === req.user!.sub && u.role === 'ADMIN');
      if (!admin || !(await bcrypt.compare(password, admin.passwordHash))) {
        throw new AppError(401, 'INVALID_PASSWORD', 'Administrator password verification failed.');
      }

      const removedExams = store.examinations.filter((e) => e.isTestRecord).length;
      const removedStudents = store.students.filter((s) => s.isTestRecord).length;
      const removedMemberships = store.rosterMemberships.filter((r) => r.isTestRecord).length;

      store.examinations = store.examinations.filter((e) => !e.isTestRecord);
      store.students = store.students.filter((s) => !s.isTestRecord);
      store.rosterMemberships = store.rosterMemberships.filter((r) => !r.isTestRecord);
      saveLocalStore(store);

      recordLocalAudit({
        actorId: admin.id,
        actorName: admin.fullName,
        actorRole: admin.role,
        action: 'CLEAR_TEST_DATA',
        entityType: 'System',
        details: `Cleared ${removedExams} test exams, ${removedStudents} test students, ${removedMemberships} test memberships (official records preserved).`,
      });

      return sendSuccess(
        res,
        { removedExams, removedStudents, removedMemberships },
        'Test data cleared successfully. Official records preserved.'
      );
    }

    const admin = await prisma.user.findUnique({ where: { id: req.user!.sub } });
    if (!admin || admin.role !== 'ADMIN' || !(await bcrypt.compare(password, admin.passwordHash))) {
      throw new AppError(401, 'INVALID_PASSWORD', 'Administrator password verification failed.');
    }

    const result = await prisma.$transaction(async (tx) => {
      const removedExams = await tx.examination.deleteMany({ where: { isTestRecord: true } });
      const removedMemberships = await tx.rosterMembership.deleteMany({
        where: { OR: [{ isTestRecord: true }, { student: { isTestRecord: true } }] },
      });
      // Only delete test students that are NOT referenced by any remaining official seating allocation
      const safeTestStudents = await tx.student.findMany({
        where: { isTestRecord: true, seatingAllocations: { none: {} } },
        select: { id: true },
      });
      const safeStudentIds = safeTestStudents.map((s) => s.id);
      if (safeStudentIds.length > 0) {
        await tx.studentEnrollment.deleteMany({ where: { studentId: { in: safeStudentIds } } });
      }
      const removedStudents =
        safeStudentIds.length > 0
          ? await tx.student.deleteMany({ where: { id: { in: safeStudentIds } } })
          : { count: 0 };
      return {
        removedExams: removedExams.count,
        removedStudents: removedStudents.count,
        removedMemberships: removedMemberships.count,
      };
    });

    await prisma.auditLog.create({
      data: {
        actorId: admin.id,
        actorRole: admin.role,
        action: 'CLEAR_TEST_DATA',
        entityType: 'System',
        newValues: result,
        requestId: req.requestId,
      },
    });

    void publishRealtimeEvent('student.deleted');
    void publishRealtimeEvent('roster.updated');
    void publishRealtimeEvent('examination.updated');

    return sendSuccess(
      res,
      result,
      'Tagged test data cleared successfully. Official records preserved.'
    );
  } catch (err) {
    next(err);
  }
});

// Second-Year (2-2) Integration & Mock Data Management (Admin Only)
router.post('/settings/mock-2-2/setup-mappings', authorize('ADMIN'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const result = await setupSecondYearSubjectsAndMappings();
    void publishRealtimeEvent('subject.updated');
    void publishRealtimeEvent('mapping.updated');
    void publishRealtimeEvent('faculty.updated');
    return sendSuccess(res, result, 'Second-year subjects and 27 provisional faculty mappings configured');
  } catch (err) {
    next(err);
  }
});

router.post('/settings/mock-2-2/generate', authorize('ADMIN'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const result = await generateSecondYearMockData();
    void publishRealtimeEvent('student.created');
    void publishRealtimeEvent('roster.imported');
    void publishRealtimeEvent('mapping.updated');
    return sendSuccess(res, result, 'Generated 432 second-year mock students and subject enrollments');
  } catch (err) {
    next(err);
  }
});

router.get('/settings/mock-2-2/preview', authorize('ADMIN'), async (_req, res: Response, next: NextFunction) => {
  try {
    const result = await previewSecondYearMockData();
    return sendSuccess(res, result, 'Second-year mock dataset verification retrieved');
  } catch (err) {
    next(err);
  }
});

router.post('/settings/mock-2-2/delete', authorize('ADMIN'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const phrase = String(req.body?.confirmationPhrase || '').trim();
    const password = String(req.body?.password || '');
    if (phrase !== 'DELETE MOCK DATA') {
      throw new AppError(400, 'CONFIRMATION_MISMATCH', 'Please type DELETE MOCK DATA exactly to confirm.');
    }
    const admin = await prisma.user.findUnique({ where: { id: req.user!.sub } });
    if (!admin || admin.role !== 'ADMIN' || !(await bcrypt.compare(password, admin.passwordHash))) {
      throw new AppError(401, 'INVALID_PASSWORD', 'Administrator password verification failed.');
    }
    const result = await deleteSecondYearMockData();
    void publishRealtimeEvent('student.deleted');
    void publishRealtimeEvent('roster.updated');
    return sendSuccess(res, result, 'Second-year mock students deleted safely; third-year records preserved.');
  } catch (err) {
    next(err);
  }
});

export default router;
