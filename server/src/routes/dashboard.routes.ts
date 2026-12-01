import { Router, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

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
      totalFaculty,
      totalSubjects,
      totalClassrooms,
      usableSeatsAgg,
      todaysExaminations,
      upcomingExaminations,
      publishedExaminations,
      ongoingExaminations,
      completedExaminations,
      recentAuditLogs,
    ] = await Promise.all([
      prisma.student.count({ where: { isActive: true } }),
      prisma.user.count({ where: { role: 'FACULTY', isActive: true } }),
      prisma.subject.count({ where: { isActive: true } }),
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
      prisma.examination.count({ where: { status: 'PUBLISHED' } }),
      prisma.examination.count({ where: { status: 'ONGOING' } }),
      prisma.examination.count({ where: { status: 'COMPLETED' } }),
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
        },
      }),
    ]);

    return sendSuccess(
      res,
      {
        devMode: false,
        metrics: {
          totalStudents,
          totalFaculty,
          totalSubjects,
          totalClassrooms,
          totalUsableSeats: usableSeatsAgg._sum.usableCapacity ?? 0,
          todaysExaminations,
          upcomingExaminations,
          pendingApprovals: 0,
          publishedExaminations,
          ongoingExaminations,
          completedExaminations,
        },
        recentAuditLogs,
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
        status: { not: 'CANCELLED' },
        ...(cohortId ? { cohortId } : {}),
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
    return sendSuccess(res, exams, 'Timetable retrieved');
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
      { items, total, page, limit, totalPages: Math.ceil(total / limit) },
      'Audit logs retrieved'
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
    return sendSuccess(
      res,
      { testExaminations: 0, testAllocations: 0, testStudents: 0, testRosterMemberships: 0 },
      'No tagged test records found in production'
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

    throw new AppError(403, 'PRODUCTION_PROTECTED', 'Bulk test data deletion is restricted in production.');
  } catch (err) {
    next(err);
  }
});

export default router;
