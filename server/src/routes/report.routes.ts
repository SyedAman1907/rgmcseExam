import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { generateAttendancePdf } from '../reports/attendancePdf.js';
import { generateAttendanceExcel, generateSeatingExcel } from '../reports/excelReport.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';

const router = Router();
router.use(authenticate, authorize('ADMIN', 'FACULTY'));

function getAuthorizedLocalExam(examId: string, req: AuthenticatedRequest) {
  const store = getLocalStore();
  const exam = store.examinations.find((e) => e.id === examId);
  if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');

  let allowedSectionIds: string[] = exam.sectionIds;
  if (req.user!.role === 'FACULTY') {
    const myMappings = store.mappings.filter(
      (m) => m.facultyUserId === req.user!.sub && m.isActive && m.subjectId === exam.subjectId
    );
    const mySecIds = myMappings.map((m) => m.sectionId);
    const isOwner =
      exam.facultyUserId === req.user!.sub ||
      exam.createdById === req.user!.sub ||
      exam.sectionIds.some((secId) => mySecIds.includes(secId));
    if (!isOwner) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this report.');
    }
    if (mySecIds.length > 0 && exam.facultyUserId !== req.user!.sub) {
      allowedSectionIds = exam.sectionIds.filter((secId) => mySecIds.includes(secId));
    }
  }

  return { store, exam, allowedSectionIds };
}

function formatIstDate(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
    .format(date)
    .replace(/\//g, '-');
}

function formatIstTime(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

router.get('/examinations/:examId/attendance.pdf', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const examId = String(req.params.examId);
    const sectionId = req.query.sectionId as string | undefined;
    const classroomId = req.query.classroomId as string | undefined;

    if (isDevFixtureMode()) {
      const { store, exam, allowedSectionIds } = getAuthorizedLocalExam(examId, req);
      const cohort = store.cohorts.find((c) => c.id === exam.cohortId);
      const academicYear = cohort
        ? store.academicYears.find((y) => y.id === cohort.academicYearId)
        : undefined;

      const targetSections = sectionId
        ? allowedSectionIds.filter((id) => id === sectionId)
        : allowedSectionIds;

      const rows = exam.allocations.filter((a) => {
        const secOk = targetSections.length === 0 || targetSections.includes(a.sectionId);
        const roomOk = !classroomId || a.classroomId === classroomId || a.roomNumber === classroomId;
        return secOk && roomOk;
      });

      if (rows.length === 0) {
        throw new AppError(
          400,
          'NO_ALLOCATIONS',
          'Seating allocation is missing or incomplete. Generate seating before downloading the Attendance PDF.'
        );
      }

      const classrooms = [...new Set(rows.map((r) => r.roomNumber))].join(', ');
      const sections = [...new Set(rows.map((r) => r.sectionName))].join(', ');
      const subjectObj = store.subjects.find((s) => s.id === exam.subjectId);
      const abbr = (subjectObj?.abbreviation || exam.subjectCode || 'EXAM').replace(/[^A-Za-z0-9]/g, '');
      const secSlug = (sections || exam.sectionNames.join('-') || 'ALL').replace(/[^A-Za-z0-9-]/g, '');
      const unitSlug = exam.examType.replace(/[^A-Za-z0-9]/g, '');
      const dateSlug = new Date(exam.examDate).toISOString().slice(0, 10);
      const fileName = `Attendance_${abbr}_${secSlug}_${unitSlug}_${dateSlug}.pdf`;

      const pdfBuffer = await generateAttendancePdf(
        {
          examTitle: exam.title,
          examUnit: exam.examType.replace(/_/g, ' '),
          academicYear: academicYear?.name ?? '2026-2027',
          studentYear: (cohort?.studentYear ?? 'III_YEAR').replace('_YEAR', ' Year'),
          semester: (cohort?.semester ?? 'II_SEMESTER').replace('_SEMESTER', ' Semester'),
          subjectName: exam.subjectName,
          subjectCode: exam.subjectCode,
          examDate: formatIstDate(new Date(exam.examDate)),
          session: exam.session,
          startTime: formatIstTime(new Date(exam.startTime)),
          endTime: formatIstTime(new Date(exam.endTime)),
          sectionName: sections || exam.sectionNames.join(', ') || 'All Sections',
          facultyName: exam.facultyName,
          classroomName: classrooms || exam.roomNumbers.join(', ') || 'Assigned Classroom',
        },
        rows.map((a) => ({
          registrationNumber: a.registrationNumber,
          studentName: a.studentName,
          row: a.row,
          bench: a.bench,
          chair: a.chair,
          questionPaperSet: a.questionPaperSet,
          attendanceStatus: a.attendanceStatus,
        }))
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      return res.send(pdfBuffer);
    }

    const exam = await prisma.examination.findUnique({
      where: { id: examId },
      include: {
        subject: true,
        cohort: { include: { academicYear: true } },
        sections: { include: { section: true } },
      },
    });
    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');

    if (req.user!.role === 'FACULTY') {
      const assigned = exam.sections.some((s) => s.facultyUserId === req.user!.sub);
      if (!assigned) {
        throw new AppError(403, 'FORBIDDEN', 'You are not authorized to download this report.');
      }
    }

    const allowedSectionIds =
      req.user!.role === 'FACULTY'
        ? exam.sections.filter((s) => s.facultyUserId === req.user!.sub).map((s) => s.sectionId)
        : sectionId
          ? [sectionId]
          : exam.sections.map((s) => s.sectionId);

    const allocations = await prisma.seatingAllocation.findMany({
      where: {
        examinationId: examId,
        sectionId: { in: allowedSectionIds },
        allocationVersion: { isCurrent: true },
        ...(classroomId ? { classroomId } : {}),
      },
      include: {
        student: { select: { registrationNumber: true, fullName: true } },
        classroom: { select: { roomNumber: true, name: true } },
        section: { select: { name: true } },
      },
    });

    if (allocations.length === 0) {
      throw new AppError(
        400,
        'NO_ALLOCATIONS',
        'Seating allocation is missing or incomplete. Generate seating before downloading the Attendance PDF.'
      );
    }

    const firstSec = exam.sections.find((s) => allowedSectionIds.includes(s.sectionId));
    const classrooms = [...new Set(allocations.map((a) => a.classroom.roomNumber))].join(', ');

    const pdfBuffer = await generateAttendancePdf(
      {
        examTitle: exam.title,
        examUnit: exam.examType.replace(/_/g, ' '),
        academicYear: exam.cohort.academicYear.name,
        studentYear: exam.cohort.studentYear.replace('_YEAR', ' Year'),
        semester: exam.cohort.semester.replace('_SEMESTER', ' Semester'),
        subjectName: exam.subject.name,
        subjectCode: exam.subject.code,
        examDate: formatIstDate(exam.examDate),
        session: exam.session,
        startTime: formatIstTime(exam.startTime),
        endTime: formatIstTime(exam.endTime),
        sectionName: firstSec?.section.name ?? 'All Sections',
        facultyName: firstSec?.facultyNameSnapshot ?? 'Assigned Faculty',
        classroomName: classrooms || 'Assigned Classroom',
      },
      allocations.map((a) => ({
        registrationNumber: a.student.registrationNumber,
        studentName: a.student.fullName,
        row: a.row,
        bench: a.bench,
        chair: a.chair,
        questionPaperSet: a.questionPaperSet,
        attendanceStatus: a.attendanceStatus,
      }))
    );

    const abbr = (exam.subject.abbreviation || exam.subject.code || 'EXAM').replace(/[^A-Za-z0-9]/g, '');
    const secSlug = (firstSec?.section.name ?? 'ALL').replace(/[^A-Za-z0-9-]/g, '');
    const unitSlug = exam.examType.replace(/[^A-Za-z0-9]/g, '');
    const dateSlug = exam.examDate.toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Attendance_${abbr}_${secSlug}_${unitSlug}_${dateSlug}.pdf"`);
    return res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});

router.get('/examinations/:examId/seating.xlsx', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const examId = String(req.params.examId);

    if (isDevFixtureMode()) {
      const { exam, allowedSectionIds } = getAuthorizedLocalExam(examId, req);
      const rows = exam.allocations.filter(
        (a) => allowedSectionIds.length === 0 || allowedSectionIds.includes(a.sectionId)
      );

      const xlsxBuffer = await generateSeatingExcel(
        exam.title,
        rows.map((a) => ({
          registrationNumber: a.registrationNumber,
          studentName: a.studentName,
          sectionName: a.sectionName,
          classroomName: a.roomNumber,
          row: a.row,
          bench: a.bench,
          chair: a.chair,
          seatCode: a.seatCode,
          questionPaperSet: a.questionPaperSet,
          attendanceStatus: a.attendanceStatus,
        }))
      );

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="seating-${examId}.xlsx"`);
      return res.send(xlsxBuffer);
    }
    const exam = await prisma.examination.findUnique({
      where: { id: examId },
      include: { sections: true },
    });
    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');

    if (req.user!.role === 'FACULTY') {
      const assigned = exam.sections.some((s) => s.facultyUserId === req.user!.sub);
      if (!assigned) {
        throw new AppError(403, 'FORBIDDEN', 'You are not authorized to download this report.');
      }
    }

    const allowedSectionIds =
      req.user!.role === 'FACULTY'
        ? exam.sections.filter((s) => s.facultyUserId === req.user!.sub).map((s) => s.sectionId)
        : exam.sections.map((s) => s.sectionId);

    const allocations = await prisma.seatingAllocation.findMany({
      where: {
        examinationId: examId,
        sectionId: { in: allowedSectionIds },
        allocationVersion: { isCurrent: true },
      },
      include: {
        student: { select: { registrationNumber: true, fullName: true } },
        classroom: { select: { roomNumber: true } },
        section: { select: { name: true } },
      },
    });

    const xlsxBuffer = await generateSeatingExcel(
      exam.title,
      allocations.map((a) => ({
        registrationNumber: a.student.registrationNumber,
        studentName: a.student.fullName,
        sectionName: a.section.name,
        classroomName: a.classroom.roomNumber,
        row: a.row,
        bench: a.bench,
        chair: a.chair,
        seatCode: a.seatCode,
        questionPaperSet: a.questionPaperSet,
      }))
    );

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="seating-${examId}.xlsx"`);
    return res.send(xlsxBuffer);
  } catch (err) {
    next(err);
  }
});

router.get('/examinations/:examId/attendance.xlsx', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const examId = String(req.params.examId);
    if (isDevFixtureMode()) {
      const { exam, allowedSectionIds } = getAuthorizedLocalExam(examId, req);
      const rows = exam.allocations.filter(
        (a) => allowedSectionIds.length === 0 || allowedSectionIds.includes(a.sectionId)
      );
      const xlsxBuffer = await generateAttendanceExcel(
        `${exam.title} — Attendance Register`,
        rows.map((a) => ({
          registrationNumber: a.registrationNumber,
          studentName: a.studentName,
          sectionName: a.sectionName,
          classroomName: a.roomNumber,
          row: a.row,
          bench: a.bench,
          chair: a.chair,
          seatCode: a.seatCode,
          questionPaperSet: a.questionPaperSet,
          attendanceStatus: a.attendanceStatus,
        }))
      );

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="attendance-${examId}.xlsx"`);
      return res.send(xlsxBuffer);
    }

    const exam = await prisma.examination.findUnique({ where: { id: examId }, include: { sections: true } });
    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
    const allowedSectionIds =
      req.user!.role === 'FACULTY'
        ? exam.sections.filter((s) => s.facultyUserId === req.user!.sub).map((s) => s.sectionId)
        : exam.sections.map((s) => s.sectionId);
    const allocations = await prisma.seatingAllocation.findMany({
      where: { examinationId: examId, sectionId: { in: allowedSectionIds }, allocationVersion: { isCurrent: true } },
      include: {
        student: { select: { registrationNumber: true, fullName: true } },
        classroom: { select: { roomNumber: true } },
        section: { select: { name: true } },
      },
    });
    const xlsxBuffer = await generateAttendanceExcel(
      `${exam.title} — Attendance Register`,
      allocations.map((a) => ({
        registrationNumber: a.student.registrationNumber,
        studentName: a.student.fullName,
        sectionName: a.section.name,
        classroomName: a.classroom.roomNumber,
        row: a.row,
        bench: a.bench,
        chair: a.chair,
        seatCode: a.seatCode,
        questionPaperSet: a.questionPaperSet,
      }))
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${examId}.xlsx"`);
    return res.send(xlsxBuffer);
  } catch (err) {
    next(err);
  }
});

router.get('/examinations/:examId/absentees.pdf', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const examId = String(req.params.examId);
    if (!isDevFixtureMode()) {
      throw new AppError(501, 'NOT_IMPLEMENTED', 'Absentee PDF in DB mode requires attendance records.');
    }
    const { store, exam, allowedSectionIds } = getAuthorizedLocalExam(examId, req);
    const cohort = store.cohorts.find((c) => c.id === exam.cohortId);
    const academicYear = cohort ? store.academicYears.find((y) => y.id === cohort.academicYearId) : undefined;
    const rows = exam.allocations.filter(
      (a) =>
        (allowedSectionIds.length === 0 || allowedSectionIds.includes(a.sectionId)) &&
        a.attendanceStatus === 'ABSENT'
    );
    const pdfBuffer = await generateAttendancePdf(
      {
        examTitle: exam.title,
        academicYear: academicYear?.name ?? '2026-2027',
        studentYear: (cohort?.studentYear ?? 'III_YEAR').replace('_YEAR', ' Year'),
        semester: (cohort?.semester ?? 'II_SEMESTER').replace('_SEMESTER', ' Semester'),
        subjectName: exam.subjectName,
        subjectCode: exam.subjectCode,
        examDate: formatIstDate(new Date(exam.examDate)),
        session: exam.session,
        startTime: formatIstTime(new Date(exam.startTime)),
        endTime: formatIstTime(new Date(exam.endTime)),
        sectionName: exam.sectionNames.join(', '),
        facultyName: exam.facultyName,
        classroomName: exam.roomNumbers.join(', '),
        totalStudents: exam.allocations.length,
        presentCount: exam.allocations.filter((a) => a.attendanceStatus === 'PRESENT').length,
        absentCount: rows.length,
      },
      rows.map((a) => ({
        registrationNumber: a.registrationNumber,
        studentName: a.studentName,
        row: a.row,
        bench: a.bench,
        chair: a.chair,
        questionPaperSet: a.questionPaperSet,
        attendanceStatus: a.attendanceStatus,
      })),
      { titleOverride: `${exam.title} — Absentee Report` }
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="absentees-${examId}.pdf"`);
    return res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});

router.get('/examinations/:examId/summary', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const examId = String(req.params.examId);
    if (!isDevFixtureMode()) {
      return sendSuccess(res, { totalStudents: 0, presentCount: 0, absentCount: 0, notMarkedCount: 0, byClassroom: [], bySection: [] });
    }
    const { exam, allowedSectionIds } = getAuthorizedLocalExam(examId, req);
    const rows = exam.allocations.filter(
      (a) => allowedSectionIds.length === 0 || allowedSectionIds.includes(a.sectionId)
    );
    const byClassroomMap = new Map<string, { roomNumber: string; total: number; present: number; absent: number }>();
    const bySectionMap = new Map<string, { sectionName: string; total: number; present: number; absent: number }>();
    rows.forEach((r) => {
      const roomEntry = byClassroomMap.get(r.roomNumber) ?? { roomNumber: r.roomNumber, total: 0, present: 0, absent: 0 };
      roomEntry.total += 1;
      if (r.attendanceStatus === 'PRESENT') roomEntry.present += 1;
      if (r.attendanceStatus === 'ABSENT') roomEntry.absent += 1;
      byClassroomMap.set(r.roomNumber, roomEntry);

      const secEntry = bySectionMap.get(r.sectionName) ?? { sectionName: r.sectionName, total: 0, present: 0, absent: 0 };
      secEntry.total += 1;
      if (r.attendanceStatus === 'PRESENT') secEntry.present += 1;
      if (r.attendanceStatus === 'ABSENT') secEntry.absent += 1;
      bySectionMap.set(r.sectionName, secEntry);
    });

    return sendSuccess(res, {
      examId: exam.id,
      title: exam.title,
      status: exam.status,
      totalStudents: rows.length,
      presentCount: rows.filter((r) => r.attendanceStatus === 'PRESENT').length,
      absentCount: rows.filter((r) => r.attendanceStatus === 'ABSENT').length,
      notMarkedCount: rows.filter((r) => r.attendanceStatus === 'NOT_MARKED').length,
      setDistribution: exam.setDistribution,
      byClassroom: [...byClassroomMap.values()],
      bySection: [...bySectionMap.values()],
    });
  } catch (err) {
    next(err);
  }
});

export default router;
