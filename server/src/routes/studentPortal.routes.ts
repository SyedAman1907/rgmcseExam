import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../middleware/errorHandler.js';
import { identifyRegistrationCohort, normalizeRegistrationNumber, resolveStudentGroup } from '../utils/registration.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';
import {
  studentLookupLimiter,
  studentLookupIpAbuseLimiter,
} from '../config/rateLimit.js';

const router = Router();

const lookupCache = new Map<string, { data: unknown; message: string; expiresAt: number }>();

export function clearStudentLookupCache() {
  lookupCache.clear();
}

function getCachedLookup(regNo: string) {
  const entry = lookupCache.get(regNo);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    lookupCache.delete(regNo);
    return null;
  }
  return entry;
}

function setCachedLookup(regNo: string, data: unknown, message: string, ttlMs: number) {
  if (ttlMs <= 200) return;
  if (lookupCache.size > 2000) {
    const first = lookupCache.keys().next().value;
    if (first) lookupCache.delete(first);
  }
  lookupCache.set(regNo, { data, message, expiresAt: Date.now() + ttlMs });
}

router.use(studentLookupIpAbuseLimiter);
router.use(studentLookupLimiter);

// Public registration-number-based seat lookup (no login required, rate-limited)
async function handleSeatLookup(req: Request, res: Response, next: NextFunction) {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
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

    // --- Dev fixture path (local, non-production). Kept for development only. ---
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const student = store.students.find(
        (s) => s.registrationNumber === regNo && s.isActive
      );

      if (!student) {
        return sendSuccess(
          res,
          { state: 'STUDENT_NOT_FOUND', registrationNumber: regNo },
          'No active student record found for this registration number'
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
          { state: 'NO_EXAM', registrationNumber: regNo },
          'No currently available examination for this registration number'
        );
      }

      const pubMs = new Date(exam.publicationTime).getTime();
      const startMs = new Date(exam.startTime).getTime();
      const visibilityEndMs = Math.min(startMs + 10 * 60 * 1000, new Date(exam.endTime).getTime());
      const nowMs = now.getTime();

      if (!exam.publicationConfirmed || nowMs < pubMs) {
        return sendSuccess(
          res,
          {
            state: nowMs < pubMs ? 'UPCOMING' : 'AWAITING_PUBLICATION',
            registrationNumber: regNo,
            studentName: student.fullName,
            subject: { name: exam.subjectName, code: exam.subjectCode },
            publicationTime: exam.publicationTime,
            startTime: exam.startTime,
            serverTime: now.toISOString(),
          },
          'Seating not published yet'
        );
      }

      if (nowMs >= visibilityEndMs) {
        return sendSuccess(
          res,
          {
            state: 'COMPLETED',
            registrationNumber: regNo,
            studentName: student.fullName,
            subject: { name: exam.subjectName, code: exam.subjectCode },
            serverTime: now.toISOString(),
          },
          'Examination visibility window closed'
        );
      }

      const assigned = exam.allocations.find((a) => a.registrationNumber === regNo)!;
      const classroom = store.classrooms.find(
        (c) => c.id === assigned.classroomId || c.roomNumber === assigned.roomNumber
      );

      return sendSuccess(
        res,
        {
          state: 'AVAILABLE',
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
          serverTime: now.toISOString(),
        },
        'Seat allocation retrieved'
      );
    }

    const cached = getCachedLookup(regNo);
    if (cached) {
      return sendSuccess(res, cached.data, cached.message);
    }

    let student;
    try {
      student = await prisma.student.findUnique({
        where: { registrationNumber: regNo },
        select: {
          id: true,
          registrationNumber: true,
          fullName: true,
          isActive: true,
          enrollments: {
            include: { cohort: { select: { id: true, studentYear: true, semester: true } } },
            orderBy: { updatedAt: 'desc' },
          },
        },
      });
    } catch (dbErr) {
      return sendSuccess(
        res,
        { state: 'SERVICE_UNAVAILABLE', registrationNumber: regNo },
        'Unable to reach the student records service right now. Please try again.'
      );
    }

    if (!student || !student.isActive) {
      return sendSuccess(
        res,
        { state: 'STUDENT_NOT_FOUND', registrationNumber: regNo },
        'No active permanent student record was found for this registration number.'
      );
    }

    const prefixInfo = identifyRegistrationCohort(regNo);
    const matchingEnrollment =
      student.enrollments.find(
        (e) =>
          prefixInfo &&
          e.cohort.studentYear === prefixInfo.studentYear &&
          e.cohort.semester === prefixInfo.semester
      ) ?? student.enrollments[0];
    const verifiedCohortId = matchingEnrollment?.cohortId;
    const cohortLabel = matchingEnrollment
      ? `${matchingEnrollment.cohort.studentYear.replace('_YEAR', ' Year')} ${matchingEnrollment.cohort.semester.replace('_SEMESTER', ' Semester')}`
      : prefixInfo
        ? `${prefixInfo.studentYear.replace('_YEAR', ' Year')} ${prefixInfo.semester.replace('_SEMESTER', ' Semester')}`
        : undefined;

    const now = new Date();
    const nowMs = now.getTime();
    const groupInfo = resolveStudentGroup(regNo);
    const groupLabel = groupInfo ? `Group ${groupInfo}` : 'Group A';

    // 1. Check current verified/latest seating allocation for any active or upcoming examination in the student's verified cohort
    let allocation;
    try {
      allocation = await prisma.seatingAllocation.findFirst({
        where: {
          studentId: student.id,
          allocationVersion: { isCurrent: true },
          examination: {
            ...(verifiedCohortId ? { cohortId: verifiedCohortId } : {}),
            status: { notIn: ['CANCELLED', 'REJECTED'] },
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
              seats: {
                where: { isDisabled: true },
                select: { seatCode: true },
              },
            },
          },
          section: { select: { name: true } },
        },
        orderBy: { examination: { startTime: 'asc' } },
      });
    } catch (dbErr) {
      return sendSuccess(
        res,
        { state: 'SERVICE_UNAVAILABLE', registrationNumber: regNo },
        'Unable to reach the seating allocation service right now. Please try again.'
      );
    }

    if (!allocation) {
      // 2. Check subject-specific permanent roster memberships for examinations without an allocation yet
      let memberships;
      try {
        memberships = await prisma.rosterMembership.findMany({
          where: { studentId: student.id, mapping: { isActive: true } },
          include: { mapping: { select: { cohortId: true, subjectId: true, sectionId: true } } },
        });
      } catch (dbErr) {
        return sendSuccess(
          res,
          { state: 'SERVICE_UNAVAILABLE', registrationNumber: regNo },
          'Unable to reach the roster service right now. Please try again.'
        );
      }

      if (memberships.length > 0) {
        let upcomingRosterExam;
        try {
          upcomingRosterExam = await prisma.examination.findFirst({
            where: {
              OR: memberships.map((m) => ({
                cohortId: m.mapping.cohortId,
                subjectId: m.mapping.subjectId,
                sections: { some: { sectionId: m.mapping.sectionId } },
              })),
              status: { notIn: ['CANCELLED', 'REJECTED', 'COMPLETED'] },
              endTime: { gt: now },
            },
            include: { subject: { select: { name: true, code: true } } },
            orderBy: { startTime: 'asc' },
          });
        } catch (dbErr) {
          return sendSuccess(
            res,
            { state: 'SERVICE_UNAVAILABLE', registrationNumber: regNo },
            'Unable to reach the examination service right now. Please try again.'
          );
        }

        if (upcomingRosterExam) {
          let state: 'PENDING_APPROVAL' | 'AWAITING_PUBLICATION' | 'PENDING_ALLOCATION' | 'UPCOMING';
          const status = upcomingRosterExam.status;
          const pubConfirmed = upcomingRosterExam.publicationConfirmed;
          const pubMs = new Date(upcomingRosterExam.publicationTime).getTime();

          if (['DRAFT', 'PENDING_APPROVAL', 'ALLOCATED', 'RETURNED_FOR_CORRECTION'].includes(status)) {
            state = 'PENDING_APPROVAL';
          } else if (['APPROVED', 'VERIFIED', 'PUBLICATION_SCHEDULED'].includes(status) && !pubConfirmed) {
            state = 'AWAITING_PUBLICATION';
          } else if (nowMs < pubMs) {
            state = 'UPCOMING';
          } else {
            state = 'PENDING_ALLOCATION';
          }

          return sendSuccess(
            res,
            {
              state,
              registrationNumber: regNo,
              studentName: student.fullName,
              subject: upcomingRosterExam.subject,
              examType: upcomingRosterExam.examType,
              publicationTime: upcomingRosterExam.publicationTime,
              startTime: upcomingRosterExam.startTime,
              serverTime: now.toISOString(),
            },
            state === 'PENDING_APPROVAL'
              ? 'Your seating arrangement is under verification.'
              : 'Examination seating allocation is pending'
          );
        }
      }

      // 3. Check for recently cancelled examination
      let cancelledAlloc;
      try {
        cancelledAlloc = await prisma.seatingAllocation.findFirst({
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
      } catch (dbErr) {
        return sendSuccess(
          res,
          { state: 'SERVICE_UNAVAILABLE', registrationNumber: regNo },
          'Unable to reach the seating allocation service right now. Please try again.'
        );
      }

      if (cancelledAlloc) {
        return sendSuccess(
          res,
          {
            state: 'CANCELLED',
            registrationNumber: regNo,
            studentName: student.fullName,
            subject: cancelledAlloc.examination.subject,
            cancelReason: cancelledAlloc.examination.cancelReason || 'Cancelled by examination controller.',
          },
          'Examination cancelled'
        );
      }

      // 4. Check for recently completed examination (within last 24h)
      const yesterday = new Date(nowMs - 24 * 60 * 60 * 1000);
      let completedAlloc;
      try {
        completedAlloc = await prisma.seatingAllocation.findFirst({
          where: {
            studentId: student.id,
            allocationVersion: { isCurrent: true },
            examination: {
              status: { in: ['COMPLETED', 'PUBLISHED', 'ONGOING'] },
              endTime: { lte: now, gte: yesterday },
            },
          },
          include: {
            examination: { include: { subject: { select: { name: true, code: true } } } },
          },
          orderBy: { examination: { endTime: 'desc' } },
        });
      } catch (dbErr) {
        return sendSuccess(
          res,
          { state: 'SERVICE_UNAVAILABLE', registrationNumber: regNo },
          'Unable to reach the seating allocation service right now. Please try again.'
        );
      }

      if (completedAlloc) {
        return sendSuccess(
          res,
          {
            state: 'COMPLETED',
            registrationNumber: regNo,
            studentName: student.fullName,
            subject: completedAlloc.examination.subject,
            serverTime: now.toISOString(),
          },
          'Examination completed'
        );
      }

      return sendSuccess(
        res,
        { state: 'NO_EXAM', registrationNumber: regNo, studentName: student.fullName },
        'No currently available examination'
      );
    }

    const exam = allocation.examination;
    const pubMs = exam.publicationTime.getTime();
    const startMs = exam.startTime.getTime();
    const endMs = exam.endTime.getTime();
    const visibilityEndMs = Math.min(startMs + 10 * 60 * 1000, endMs);

    const isApprovedStatus = ['APPROVED', 'VERIFIED', 'PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING'].includes(
      exam.status
    );
    const isPublishedToStudents =
      (exam.publicationConfirmed && nowMs >= pubMs) ||
      ['PUBLISHED', 'ONGOING'].includes(exam.status);

    // Reconcile status immediately if publicationTime has arrived and scheduler hasn't ticked yet
    if (isPublishedToStudents && nowMs < endMs) {
      const desiredStatus = nowMs >= startMs ? 'ONGOING' : 'PUBLISHED';
      if (exam.status !== desiredStatus) {
        void prisma.examination
          .updateMany({
            where: {
              id: exam.id,
              publicationConfirmed: true,
              status: { in: ['APPROVED', 'VERIFIED', 'PUBLICATION_SCHEDULED', 'PUBLISHED'] },
            },
            data: { status: desiredStatus },
          })
          .catch(() => {
            // Scheduler will reconcile on next 5s tick
          });
      }
    }

    if (!isApprovedStatus) {
      return sendSuccess(
        res,
        {
          state: 'PENDING_APPROVAL',
          registrationNumber: regNo,
          studentName: student.fullName,
          subject: exam.subject,
          examType: exam.examType,
          publicationConfirmed: exam.publicationConfirmed,
          publicationTime: exam.publicationTime,
          startTime: exam.startTime,
          endTime: exam.endTime,
          serverTime: now.toISOString(),
        },
        'Your seating arrangement is under verification.'
      );
    }

    if (!exam.publicationConfirmed || nowMs < pubMs) {
      return sendSuccess(
        res,
        {
          state: exam.publicationConfirmed ? 'UPCOMING' : 'AWAITING_PUBLICATION',
          registrationNumber: regNo,
          studentName: student.fullName,
          subject: exam.subject,
          examType: exam.examType,
          publicationConfirmed: exam.publicationConfirmed,
          publicationTime: exam.publicationTime,
          startTime: exam.startTime,
          endTime: exam.endTime,
          serverTime: now.toISOString(),
        },
        nowMs < pubMs
          ? 'Examination approved and scheduled for publication.'
          : 'Approved by administrator; publication pending confirmation.'
      );
    }

    if (nowMs >= visibilityEndMs) {
      return sendSuccess(
        res,
        {
          state: 'VISIBILITY_CLOSED',
          registrationNumber: regNo,
          studentName: student.fullName,
          subject: exam.subject,
          examType: exam.examType,
          startTime: exam.startTime,
          endTime: exam.endTime,
          serverTime: now.toISOString(),
        },
        'Examination visibility window closed'
      );
    }

    const examSection = exam.sections.find((s) => s.sectionId === allocation.sectionId);

    const responsePayload = {
      state: 'AVAILABLE',
      registrationNumber: regNo,
      studentName: student.fullName,
      serverTime: now.toISOString(),
      examination: {
        id: exam.id,
        title: exam.title,
        examType: exam.examType,
        examDate: exam.examDate,
        startTime: exam.startTime,
        endTime: exam.endTime,
        subject: exam.subject,
        cohortLabel,
        facultyName: examSection?.facultyNameSnapshot ?? 'Assigned Faculty',
        section: allocation.section.name,
        group: groupLabel,
      },
      seat: {
        classroom: {
          roomNumber: allocation.classroom.roomNumber,
          block: allocation.classroom.block,
          floor: allocation.classroom.floor,
          rows: allocation.classroom.rows,
          benchesPerRow: allocation.classroom.benchesPerRow,
          chairsPerBench: allocation.classroom.chairsPerBench,
          disabledSeatCodes: allocation.classroom.seats.map((s) => s.seatCode),
        },
        row: allocation.row,
        bench: allocation.bench,
        chair: allocation.chair,
        seatCode: allocation.seatCode,
        questionPaperSet: allocation.questionPaperSet,
      },
    };
    const cacheTtl = Math.min(2000, Math.max(0, visibilityEndMs - nowMs - 500));
    setCachedLookup(regNo, responsePayload, 'Seat allocation retrieved', cacheTtl);
    return sendSuccess(res, responsePayload, 'Seat allocation retrieved');
  } catch (err) {
    next(err);
  }
}

router.get('/lookup', handleSeatLookup);
router.post('/seat-lookup', handleSeatLookup);

export default router;
