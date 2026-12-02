import { Router, Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { prisma } from '../config/prisma.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../middleware/errorHandler.js';
import { normalizeRegistrationNumber, resolveStudentGroup } from '../utils/registration.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';

const router = Router();

const studentLookupLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 1500,
  standardHeaders: true,
  legacyHeaders: false,
});

const lookupCache = new Map<string, { data: unknown; message: string; expiresAt: number }>();

function getCachedLookup(regNo: string) {
  const entry = lookupCache.get(regNo);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    lookupCache.delete(regNo);
    return null;
  }
  return entry;
}

function setCachedLookup(regNo: string, data: unknown, message: string) {
  if (lookupCache.size > 2000) {
    const first = lookupCache.keys().next().value;
    if (first) lookupCache.delete(first);
  }
  lookupCache.set(regNo, { data, message, expiresAt: Date.now() + 3000 });
}

router.use(studentLookupLimiter);

// Public registration-number-based seat lookup (no login required, rate-limited)
async function handleSeatLookup(req: Request, res: Response, next: NextFunction) {
  try {
    const rawReg = String(
      (req.body as { registrationNumber?: string } | undefined)?.registrationNumber ||
        req.query.registrationNumber ||
        ''
    );
    const regNo = normalizeRegistrationNumber(rawReg);

    if (!regNo || !resolveStudentGroup(regNo)) {
      throw new AppError(
        400,
        'INVALID_REGISTRATION_NUMBER',
        'Please enter a valid RGMCET CSE registration number (e.g., 24091A0514).'
      );
    }

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const student = store.students.find(
        (s) => s.registrationNumber === regNo && s.isActive
      );

      if (!student) {
        return sendSuccess(
          res,
          { state: 'NO_EXAM_SCHEDULED', registrationNumber: regNo },
          'No currently available examination for this registration number'
        );
      }

      const now = new Date();
      const candidateExams = store.examinations
        .filter(
          (exam) =>
            ['SCHEDULED', 'PUBLISHED', 'ONGOING'].includes(exam.status) &&
            exam.publicationConfirmed &&
            new Date(exam.endTime) > now &&
            exam.allocations.some((a) => a.registrationNumber === regNo)
        )
        .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());

      const exam = candidateExams[0];
      if (!exam) {
        return sendSuccess(
          res,
          { state: 'NO_EXAM_SCHEDULED', registrationNumber: regNo },
          'No currently available examination for this registration number'
        );
      }

      if (exam.status === 'SCHEDULED' || now < new Date(exam.publicationTime)) {
        return sendSuccess(
          res,
          {
            state: 'NOT_YET_PUBLISHED',
            registrationNumber: regNo,
            subject: { name: exam.subjectName, code: exam.subjectCode },
            publicationTime: exam.publicationTime,
          },
          'Seating not published yet'
        );
      }

      if (now > new Date(exam.visibilityEndTime)) {
        return sendSuccess(
          res,
          {
            state: 'VISIBILITY_CLOSED',
            registrationNumber: regNo,
            subject: { name: exam.subjectName, code: exam.subjectCode },
          },
          'Seating visibility window closed'
        );
      }

      const assigned = exam.allocations.find((a) => a.registrationNumber === regNo)!;
      const classroom = store.classrooms.find(
        (c) => c.id === assigned.classroomId || c.roomNumber === assigned.roomNumber
      );

      return sendSuccess(
        res,
        {
          state: 'SEATING_AVAILABLE',
          registrationNumber: regNo,
          studentName: assigned.studentName || student.fullName,
          examination: {
            id: exam.id,
            title: exam.title,
            examType: exam.examType,
            examDate: exam.examDate,
            session: exam.session,
            startTime: exam.startTime,
            endTime: exam.endTime,
            subject: { name: exam.subjectName, code: exam.subjectCode },
            facultyName: exam.facultyName,
            section: assigned.sectionName,
          },
          seat: {
            classroom: {
              roomNumber: classroom?.roomNumber ?? assigned.roomNumber,
              block: classroom?.block ?? 'ET BLOCK',
              floor: classroom?.floor ?? '3rd Floor',
              rows: classroom?.rows ?? 5,
              benchesPerRow: classroom?.benchesPerRow ?? 3,
              chairsPerBench: classroom?.chairsPerBench ?? 5,
            },
            row: assigned.row,
            bench: assigned.bench,
            chair: assigned.chair,
            seatCode: assigned.seatCode,
            questionPaperSet: assigned.questionPaperSet,
          },
        },
        'Seat allocation retrieved'
      );
    }

    const cached = getCachedLookup(regNo);
    if (cached) {
      return sendSuccess(res, cached.data, cached.message);
    }

    const student = await prisma.student.findUnique({
      where: { registrationNumber: regNo },
      select: { id: true, registrationNumber: true, fullName: true, isActive: true },
    });

    if (!student || !student.isActive) {
      return sendSuccess(
        res,
        { state: 'NO_EXAM_SCHEDULED', registrationNumber: regNo },
        'No currently available examination'
      );
    }

    const now = new Date();
    const allocation = await prisma.seatingAllocation.findFirst({
      where: {
        studentId: student.id,
        allocationVersion: { isCurrent: true },
        examination: {
          status: { in: ['PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING'] },
          endTime: { gt: now },
        },
      },
      include: {
        examination: {
          include: {
            subject: { select: { name: true, code: true } },
            sections: { select: { sectionId: true, facultyNameSnapshot: true } },
          },
        },
        classroom: {
          select: {
            roomNumber: true,
            block: true,
            floor: true,
            rows: true,
            benchesPerRow: true,
            chairsPerBench: true,
          },
        },
        section: { select: { name: true } },
      },
      orderBy: { examination: { startTime: 'asc' } },
    });

    if (!allocation) {
      const cancelledAlloc = await prisma.seatingAllocation.findFirst({
        where: {
          studentId: student.id,
          allocationVersion: { isCurrent: true },
          examination: {
            status: 'CANCELLED',
            endTime: { gt: now },
          },
        },
        include: {
          examination: {
            include: { subject: { select: { name: true, code: true } } },
          },
        },
        orderBy: { examination: { startTime: 'desc' } },
      });

      if (cancelledAlloc) {
        return sendSuccess(
          res,
          {
            state: 'EXAM_CANCELLED',
            registrationNumber: regNo,
            studentName: student.fullName,
            subject: cancelledAlloc.examination.subject,
            cancelReason: cancelledAlloc.examination.cancelReason || 'Cancelled by examination controller.',
          },
          'Examination cancelled'
        );
      }

      return sendSuccess(
        res,
        { state: 'NO_EXAM_SCHEDULED', registrationNumber: regNo },
        'No currently available examination'
      );
    }

    const exam = allocation.examination;
    if (!exam.publicationConfirmed || exam.status === 'PUBLICATION_SCHEDULED' || now < exam.publicationTime) {
      return sendSuccess(
        res,
        {
          state: 'NOT_YET_PUBLISHED',
          registrationNumber: regNo,
          subject: exam.subject,
          publicationTime: exam.publicationTime,
        },
        'Seating not published yet'
      );
    }

    if (now > exam.visibilityEndTime) {
      return sendSuccess(
        res,
        { state: 'VISIBILITY_CLOSED', registrationNumber: regNo, subject: exam.subject },
        'Seating visibility window closed'
      );
    }

    const examSection = exam.sections.find((s) => s.sectionId === allocation.sectionId);

    const responsePayload = {
      state: 'SEATING_AVAILABLE',
      registrationNumber: regNo,
      studentName: student.fullName,
      examination: {
        id: exam.id,
        title: exam.title,
        examType: exam.examType,
        examDate: exam.examDate,
        startTime: exam.startTime,
        endTime: exam.endTime,
        subject: exam.subject,
        facultyName: examSection?.facultyNameSnapshot ?? 'Assigned Faculty',
        section: allocation.section.name,
      },
      seat: {
        classroom: allocation.classroom,
        row: allocation.row,
        bench: allocation.bench,
        chair: allocation.chair,
        seatCode: allocation.seatCode,
        questionPaperSet: allocation.questionPaperSet,
      },
    };
    setCachedLookup(regNo, responsePayload, 'Seat allocation retrieved');
    return sendSuccess(res, responsePayload, 'Seat allocation retrieved');
  } catch (err) {
    next(err);
  }
}

router.get('/lookup', handleSeatLookup);
router.post('/seat-lookup', handleSeatLookup);

export default router;
