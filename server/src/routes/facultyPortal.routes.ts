import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../middleware/errorHandler.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';

const router = Router();
router.use(authenticate, authorize('FACULTY'));

// Faculty dashboard: assigned subjects, sections, and examinations
router.get('/dashboard', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const facultyUserId = req.user!.sub;

      const myMappings = store.mappings.filter(
        (m) => m.facultyUserId === facultyUserId && m.isActive
      );

      const mappings = myMappings.map((m) => {
        const subject = store.subjects.find((s) => s.id === m.subjectId);
        const section = store.sections.find((s) => s.id === m.sectionId);
        const cohort = store.cohorts.find((c) => c.id === m.cohortId);
        const academicYear = cohort
          ? store.academicYears.find((y) => y.id === cohort.academicYearId)
          : undefined;
        const rosterCount = store.rosterMemberships.filter((rm) => rm.mappingId === m.id).length;

        return {
          id: m.id,
          subjectId: m.subjectId,
          sectionId: m.sectionId,
          cohortId: m.cohortId,
          subject: subject
            ? { id: subject.id, name: subject.name, code: subject.code, abbreviation: subject.abbreviation }
            : { id: m.subjectId, name: 'Unknown Subject', code: '' },
          section: section
            ? { id: section.id, name: section.name, group: section.group }
            : { id: m.sectionId, name: m.sectionId, group: 'GROUP_A' },
          cohort: cohort
            ? {
                id: cohort.id,
                studentYear: cohort.studentYear,
                semester: cohort.semester,
                regulation: cohort.regulation,
                academicYear: academicYear?.name ?? '2026-2027',
              }
            : null,
          _count: { rosterMemberships: rosterCount },
        };
      });

      const assignedPairs = new Set(myMappings.map((m) => `${m.subjectId}:${m.sectionId}`));
      const examinations = store.examinations
        .filter(
          (exam) =>
            exam.status !== 'CANCELLED' &&
            (exam.facultyUserId === facultyUserId ||
              exam.createdById === facultyUserId ||
              exam.sectionIds.some((secId) => assignedPairs.has(`${exam.subjectId}:${secId}`)))
        )
        .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
        .map((exam) => ({
          id: exam.id,
          title: exam.title,
          examType: exam.examType,
          examDate: exam.examDate,
          session: exam.session,
          startTime: exam.startTime,
          endTime: exam.endTime,
          status: exam.status,
          publicationConfirmed: exam.publicationConfirmed,
          group: exam.group,
          sectionIds: exam.sectionIds,
          sectionNames: exam.sectionNames,
          roomNumbers: exam.roomNumbers,
          studentCount: exam.studentCount,
          setDistribution: exam.setDistribution,
          rejectionReason: exam.rejectionReason,
          subject: { id: exam.subjectId, name: exam.subjectName, code: exam.subjectCode },
          sections: exam.sectionNames.map((name, idx) => ({
            sectionId: exam.sectionIds[idx] ?? name,
            section: { id: exam.sectionIds[idx] ?? name, name, group: exam.group },
          })),
          reservations: exam.roomNumbers.map((roomNumber, idx) => ({
            classroomId: exam.classroomIds[idx] ?? roomNumber,
            classroom: { id: exam.classroomIds[idx] ?? roomNumber, roomNumber, name: `Room ${roomNumber}` },
          })),
        }));

      return sendSuccess(res, { mappings, examinations }, 'Faculty portal data retrieved');
    }
    const facultyUserId = req.user!.sub;

    const [mappings, rawExams] = await Promise.all([
      prisma.facultySubjectMapping.findMany({
        where: { facultyUserId, isActive: true },
        include: {
          subject: { select: { id: true, name: true, code: true, abbreviation: true } },
          section: { select: { id: true, name: true, group: true } },
          cohort: { include: { academicYear: true } },
          _count: { select: { rosterMemberships: true } },
        },
      }),
      prisma.examination.findMany({
        where: {
          OR: [{ createdById: facultyUserId }, { sections: { some: { facultyUserId } } }],
          status: { not: 'CANCELLED' },
        },
        include: {
          subject: { select: { id: true, name: true, code: true } },
          sections: {
            include: { section: { select: { id: true, name: true, group: true } } },
          },
          reservations: {
            where: { status: 'ACTIVE' },
            include: { classroom: { select: { id: true, roomNumber: true, name: true } } },
          },
        },
        orderBy: { startTime: 'desc' },
      }),
    ]);

    const examinations = rawExams.map((exam) => ({
      ...exam,
      subjectName: exam.subject.name,
      subjectCode: exam.subject.code,
      sectionNames: exam.sections.map((s) => s.section.name),
      roomNumbers: exam.reservations.map((r) => r.classroom.roomNumber),
      studentCount: exam.sections.reduce((sum, s) => sum + s.studentCountSnapshot, 0),
    }));

    return sendSuccess(res, { mappings, examinations }, 'Faculty portal data retrieved');
  } catch (err) {
    next(err);
  }
});

// Faculty authorized seating roster for a specific examination
router.get('/examinations/:examId/roster', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const examId = String(req.params.examId);
    const facultyUserId = req.user!.sub;

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const exam = store.examinations.find((e) => e.id === examId);
      if (!exam) {
        throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      }

      const myMappings = store.mappings.filter(
        (m) => m.facultyUserId === facultyUserId && m.isActive && m.subjectId === exam.subjectId
      );
      const allowedSectionIds = new Set(myMappings.map((m) => m.sectionId));
      const isOwner =
        exam.facultyUserId === facultyUserId ||
        exam.createdById === facultyUserId ||
        exam.sectionIds.some((secId) => allowedSectionIds.has(secId));

      if (!isOwner) {
        throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this examination.');
      }

      const filtered = exam.allocations
        .filter((a) => allowedSectionIds.size === 0 || allowedSectionIds.has(a.sectionId) || exam.facultyUserId === facultyUserId)
        .sort((a, b) => a.row - b.row || a.bench - b.bench || a.chair - b.chair)
        .map((a) => ({
          id: a.id,
          row: a.row,
          bench: a.bench,
          chair: a.chair,
          seatCode: a.seatCode,
          questionPaperSet: a.questionPaperSet,
          attendanceStatus: a.attendanceStatus,
          student: { registrationNumber: a.registrationNumber, fullName: a.studentName },
          section: { name: a.sectionName, group: exam.group },
          classroom: { roomNumber: a.roomNumber, name: `Room ${a.roomNumber}` },
        }));

      return sendSuccess(res, filtered, 'Authorized examination roster retrieved');
    }

    const authorizedSections = await prisma.examinationSection.findMany({
      where: { examinationId: examId, facultyUserId },
      select: { sectionId: true },
    });

    if (authorizedSections.length === 0) {
      throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this examination.');
    }

    const sectionIds = authorizedSections.map((s) => s.sectionId);
    const allocations = await prisma.seatingAllocation.findMany({
      where: {
        examinationId: examId,
        sectionId: { in: sectionIds },
        allocationVersion: { isCurrent: true },
      },
      include: {
        student: { select: { registrationNumber: true, fullName: true } },
        section: { select: { name: true, group: true } },
        classroom: { select: { roomNumber: true, name: true } },
      },
      orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }],
    });

    return sendSuccess(res, allocations, 'Authorized examination roster retrieved');
  } catch (err) {
    next(err);
  }
});

export default router;
