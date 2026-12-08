import zlib from 'node:zlib';
import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { generateAttendancePdf } from '../reports/attendancePdf.js';
import { generateAttendanceExcel, generateSeatingExcel } from '../reports/excelReport.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { adminApiLimiter } from '../config/rateLimit.js';
import { getLocalStore } from '../config/localStore.js';

const router = Router();
router.use(authenticate, authorize('ADMIN', 'FACULTY'));
router.use(adminApiLimiter);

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
        classroom: { select: { roomNumber: true, name: true, block: true } },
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
    const roomList = [...new Set(allocations.map((a) => a.classroom.roomNumber))];
    const classrooms = roomList.join(', ');
    const blocks = [...new Set(allocations.map((a) => a.classroom.block))].join(', ');
    const isDraft = !['APPROVED', 'PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED'].includes(
      exam.status
    );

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
        blockName: blocks || 'ET BLOCK',
        regulation: (exam.cohort as { regulation?: string }).regulation || 'R23',
        isDraft,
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
    const roomSlug = (roomList[0] || 'ROOM').replace(/[^A-Za-z0-9-]/g, '');
    const unitSlug = exam.examType.replace(/[^A-Za-z0-9]/g, '');
    const dateSlug = exam.examDate.toISOString().slice(0, 10);
    const fileName = `Attendance_${abbr}_${unitSlug}_${secSlug}_${roomSlug}_${dateSlug}.pdf`;
    const disposition = req.query.preview === '1' || req.query.preview === 'true' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${fileName}"`);
    return res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});

function buildZipArchive(files: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const crc = zlib.crc32(file.data);
    const compressed = zlib.deflateRawSync(file.data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc >>> 0, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc >>> 0, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralBuf.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, endRecord]);
}

router.get('/examinations/:examId/attendance-sections', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const examId = String(req.params.examId);
    const exam = await prisma.examination.findUnique({
      where: { id: examId },
      include: {
        subject: true,
        sections: { include: { section: true } },
      },
    });
    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
    if (req.user!.role === 'FACULTY' && !exam.sections.some((s) => s.facultyUserId === req.user!.sub)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to view this examination.');
    }

    const visibleSections =
      req.user!.role === 'FACULTY'
        ? exam.sections.filter((s) => s.facultyUserId === req.user!.sub)
        : exam.sections;

    const allocs = await prisma.seatingAllocation.findMany({
      where: {
        examinationId: examId,
        sectionId: { in: visibleSections.map((s) => s.sectionId) },
        allocationVersion: { isCurrent: true },
      },
      include: { classroom: { select: { roomNumber: true } } },
    });

    const isDraft = !['APPROVED', 'PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED'].includes(exam.status);
    const abbr = (exam.subject.abbreviation || exam.subject.code || 'EXAM').replace(/[^A-Za-z0-9]/g, '');
    const unitSlug = exam.examType.replace(/[^A-Za-z0-9]/g, '');
    const dateSlug = exam.examDate.toISOString().slice(0, 10);

    const items = visibleSections.map((sec) => {
      const secAllocs = allocs.filter((a) => a.sectionId === sec.sectionId);
      const secSlug = sec.section.name.replace(/[^A-Za-z0-9-]/g, '');
      const rooms = [...new Set(secAllocs.map((a) => a.classroom.roomNumber))];
      const roomSlug = (rooms[0] || 'ROOM').replace(/[^A-Za-z0-9-]/g, '');
      return {
        sectionId: sec.sectionId,
        sectionName: sec.section.name,
        facultyName: sec.facultyNameSnapshot,
        classroomNames: rooms,
        studentCount: secAllocs.length,
        isDraft,
        fileName: `Attendance_${abbr}_${unitSlug}_${secSlug}_${roomSlug}_${dateSlug}.pdf`,
      };
    });

    return res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

router.get('/examinations/:examId/attendance.zip', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const examId = String(req.params.examId);
    const exam = await prisma.examination.findUnique({
      where: { id: examId },
      include: {
        subject: true,
        cohort: { include: { academicYear: true } },
        sections: { include: { section: true } },
      },
    });
    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
    if (req.user!.role === 'FACULTY' && !exam.sections.some((s) => s.facultyUserId === req.user!.sub)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to download these reports.');
    }

    const visibleSections =
      req.user!.role === 'FACULTY'
        ? exam.sections.filter((s) => s.facultyUserId === req.user!.sub)
        : exam.sections;

    const allocs = await prisma.seatingAllocation.findMany({
      where: {
        examinationId: examId,
        sectionId: { in: visibleSections.map((s) => s.sectionId) },
        allocationVersion: { isCurrent: true },
      },
      include: {
        student: { select: { registrationNumber: true, fullName: true } },
        classroom: { select: { roomNumber: true } },
      },
    });

    if (allocs.length === 0) {
      throw new AppError(400, 'NO_ALLOCATIONS', 'Seating allocation is missing. Generate seating first.');
    }

    const isDraft = !['APPROVED', 'PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED'].includes(exam.status);
    const abbr = (exam.subject.abbreviation || exam.subject.code || 'EXAM').replace(/[^A-Za-z0-9]/g, '');
    const unitSlug = exam.examType.replace(/[^A-Za-z0-9]/g, '');
    const dateSlug = exam.examDate.toISOString().slice(0, 10);

    const files: Array<{ name: string; data: Buffer }> = [];
    for (const sec of visibleSections) {
      const secAllocs = allocs.filter((a) => a.sectionId === sec.sectionId);
      if (secAllocs.length === 0) continue;
      const rooms = [...new Set(secAllocs.map((a) => a.classroom.roomNumber))];
      const classrooms = rooms.join(', ');
      const roomSlug = (rooms[0] || 'ROOM').replace(/[^A-Za-z0-9-]/g, '');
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
          sectionName: sec.section.name,
          facultyName: sec.facultyNameSnapshot,
          classroomName: classrooms || 'Assigned Classroom',
          regulation: (exam.cohort as { regulation?: string }).regulation || 'R23',
          isDraft,
        },
        secAllocs.map((a) => ({
          registrationNumber: a.student.registrationNumber,
          studentName: a.student.fullName,
          row: a.row,
          bench: a.bench,
          chair: a.chair,
          questionPaperSet: a.questionPaperSet,
          attendanceStatus: a.attendanceStatus,
        }))
      );
      const secSlug = sec.section.name.replace(/[^A-Za-z0-9-]/g, '');
      files.push({
        name: `Attendance_${abbr}_${unitSlug}_${secSlug}_${roomSlug}_${dateSlug}.pdf`,
        data: pdfBuffer,
      });
    }

    const zipBuffer = buildZipArchive(files);
    const zipName = `Attendance_${abbr}_${unitSlug}_${dateSlug}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);
    return res.send(zipBuffer);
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
