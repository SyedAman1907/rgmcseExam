import crypto from 'node:crypto';
import { Router, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { createExamination, generateSeatingForExamination } from '../services/examination.service.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/audit.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import {
  getLocalStore,
  saveLocalStore,
  buildAdjacenciesFromSeats,
  recordLocalAudit,
  LocalExamination,
} from '../config/localStore.js';
import { computeSeatingAllocation, SeatNode } from '../services/seatingEngine.js';

const router = Router();
router.use(authenticate);

function generateLocalSeatingForExam(
  exam: LocalExamination,
  actorName: string,
  seed?: string
) {
  const store = getLocalStore();
  const mappings = store.mappings.filter(
    (m) =>
      m.isActive &&
      m.cohortId === exam.cohortId &&
      m.subjectId === exam.subjectId &&
      exam.sectionIds.includes(m.sectionId)
  );
  const mappingIds = new Set(mappings.map((m) => m.id));
  const studentById = new Map(store.students.map((s) => [s.id, s]));
  const secById = new Map(store.sections.map((s) => [s.id, s]));

  const rosterStudents: Array<{ studentId: string; sectionId: string }> = [];
  for (const rm of store.rosterMemberships) {
    if (!mappingIds.has(rm.mappingId)) continue;
    const m = mappings.find((x) => x.id === rm.mappingId);
    const stu = studentById.get(rm.studentId);
    if (m && stu && stu.isActive) {
      rosterStudents.push({ studentId: stu.id, sectionId: m.sectionId });
    }
  }

  if (rosterStudents.length === 0) {
    throw new AppError(
      400,
      'EMPTY_ROSTER',
      'No students found in the permanent semester roster for the selected subject and section.'
    );
  }

  const classrooms = store.classrooms.filter(
    (c) => c.isActive && exam.classroomIds.includes(c.id)
  );
  const seats: SeatNode[] = classrooms.flatMap((c) =>
    c.seats
      .filter((s) => !s.isDisabled)
      .map((s) => ({
        id: s.id,
        classroomId: c.id,
        row: s.row,
        bench: s.bench,
        chair: s.chair,
        seatCode: s.seatCode,
      }))
  );
  const adjacencies = classrooms.flatMap((c) => buildAdjacenciesFromSeats(c.seats));

  const randomSeed = seed || crypto.randomBytes(6).toString('hex');
  const { allocations, setDistribution } = computeSeatingAllocation({
    students: rosterStudents,
    seats,
    adjacencies,
    seed: randomSeed,
  });

  const nextVersion = (exam.versionHistory[0]?.versionNumber ?? 0) + 1;
  const roomById = new Map(classrooms.map((c) => [c.id, c]));

  exam.allocations = allocations.map((a) => {
    const stu = studentById.get(a.studentId)!;
    const sec = secById.get(a.sectionId);
    const room = roomById.get(a.classroomId)!;
    return {
      id: crypto.randomUUID(),
      examinationId: exam.id,
      versionNumber: nextVersion,
      studentId: a.studentId,
      registrationNumber: stu.registrationNumber,
      studentName: stu.fullName,
      sectionId: a.sectionId,
      sectionName: sec?.name ?? 'A1',
      classroomId: room.id,
      roomNumber: room.roomNumber,
      seatId: a.seatId,
      row: a.row,
      bench: a.bench,
      chair: a.chair,
      seatCode: a.seatCode,
      questionPaperSet: a.questionPaperSet,
      attendanceStatus: 'NOT_MARKED',
    };
  });
  exam.studentCount = exam.allocations.length;
  exam.setDistribution = setDistribution;
  exam.versionHistory.unshift({
    versionNumber: nextVersion,
    generatedAt: new Date().toISOString(),
    generatedBy: actorName,
    seed: randomSeed,
    setDistribution,
  });
  exam.status = 'PENDING_APPROVAL';
  exam.updatedAt = new Date().toISOString();
}

// List examinations
router.get('/', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const status = req.query.status as string | undefined;
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      let exams = store.examinations;
      if (req.user!.role === 'FACULTY') {
        exams = exams.filter((e) => e.facultyUserId === req.user!.sub || e.createdById === req.user!.sub);
      }
      if (status) {
        exams = exams.filter((e) => e.status === status);
      }
      const list = exams
        .map(({ allocations: _allocs, ...rest }) => rest)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return sendSuccess(res, list, 'Examinations retrieved');
    }

    const exams = await prisma.examination.findMany({
      where: status ? { status: status as never } : undefined,
      include: {
        subject: { select: { id: true, name: true, code: true } },
        cohort: { include: { academicYear: true } },
        sections: { include: { section: { select: { id: true, name: true, group: true } } } },
        reservations: {
          where: { status: 'ACTIVE' },
          include: { classroom: { select: { id: true, roomNumber: true, name: true } } },
        },
      },
      orderBy: { startTime: 'desc' },
    });
    return sendSuccess(res, exams, 'Examinations retrieved');
  } catch (err) {
    next(err);
  }
});

// Get single examination with allocations & attendance
router.get('/:id', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const exam = store.examinations.find((e) => e.id === id);
      if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      if (req.user!.role === 'FACULTY' && exam.facultyUserId !== req.user!.sub && exam.createdById !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have access to this examination.');
      }
      return sendSuccess(res, exam, 'Examination retrieved');
    }
    const exam = await prisma.examination.findUnique({
      where: { id },
      include: {
        subject: true,
        sections: { include: { section: true } },
        reservations: { include: { classroom: true } },
      },
    });
    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
    return sendSuccess(res, exam, 'Examination retrieved');
  } catch (err) {
    next(err);
  }
});

// Create examination (optionally generating seating + submitting for approval)
router.post(
  '/',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const cohortId = String(req.body.cohortId || store.cohorts[0]?.id || 'cohort-3-2-2026');
        const subjectId = String(req.body.subjectId || '');
        const subjectCode = String(req.body.subjectCode || '');
        const subject =
          store.subjects.find((s) => s.id === subjectId) ||
          store.subjects.find((s) => s.code === subjectCode);

        if (!subject) {
          throw new AppError(404, 'SUBJECT_NOT_FOUND', 'Selected subject not found.');
        }

        const sectionInputs: string[] = Array.isArray(req.body.sectionIds) ? req.body.sectionIds : [];
        const resolvedSections = sectionInputs
          .map((val) => store.sections.find((s) => s.id === val || s.name === val))
          .filter((s): s is NonNullable<typeof s> => Boolean(s));

        if (resolvedSections.length === 0) {
          throw new AppError(400, 'VALIDATION_ERROR', 'At least one valid section is required.');
        }

        const sectionIds = resolvedSections.map((s) => s.id);
        const mappings = store.mappings.filter(
          (m) => m.isActive && m.subjectId === subject.id && sectionIds.includes(m.sectionId)
        );
        if (mappings.length !== sectionIds.length) {
          throw new AppError(
            400,
            'MISSING_MAPPING',
            'One or more selected sections do not have an administrator-assigned faculty mapping.'
          );
        }

        if (req.user!.role === 'FACULTY' && mappings.some((m) => m.facultyUserId !== req.user!.sub)) {
          throw new AppError(403, 'FORBIDDEN', 'You can only create examinations for your own assigned sections.');
        }

        const classroomInputs: string[] = Array.isArray(req.body.classroomIds) ? req.body.classroomIds : [];
        const resolvedRooms = classroomInputs
          .map((val) => store.classrooms.find((c) => c.isActive && (c.id === val || c.roomNumber === val)))
          .filter((c): c is NonNullable<typeof c> => Boolean(c));

        if (resolvedRooms.length === 0) {
          throw new AppError(400, 'VALIDATION_ERROR', 'At least one active classroom is required.');
        }

        const start = new Date(req.body.startTime);
        const end = new Date(req.body.endTime);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
          throw new AppError(400, 'INVALID_TIME_RANGE', 'End time must be after start time.');
        }

        const pubTime = req.body.publicationTime
          ? new Date(req.body.publicationTime)
          : new Date(start.getTime() - 20 * 60 * 1000);
        if (pubTime >= start) {
          throw new AppError(400, 'INVALID_PUBLICATION_TIME', 'Publication time must be before examination start.');
        }
        const visibilityEndTime = new Date(start.getTime() + 10 * 60 * 1000);

        // Classroom conflict check
        const roomIds = resolvedRooms.map((r) => r.id);
        const conflict = store.examinations.find(
          (e) =>
            e.status !== 'CANCELLED' &&
            e.status !== 'REJECTED' &&
            e.classroomIds.some((cid) => roomIds.includes(cid)) &&
            new Date(e.startTime) < end &&
            new Date(e.endTime) > start
        );
        if (conflict) {
          throw new AppError(
            409,
            'CLASSROOM_CONFLICT',
            `Classroom is already reserved for "${conflict.title}" during this time window.`
          );
        }

        const primaryFacultyId = mappings[0].facultyUserId;
        const primaryFaculty = store.users.find((u) => u.id === primaryFacultyId);
        const examType = String(req.body.examType || 'UNIT_1');
        const title =
          String(req.body.title || '').trim() ||
          `III Year II Semester — ${subject.name} — ${examType.replace('_', ' ')} Examination`;

        const mappingIds = new Set(mappings.map((m) => m.id));
        const studentCount = store.rosterMemberships.filter((rm) => mappingIds.has(rm.mappingId)).length;

        const nowIso = new Date().toISOString();
        const exam: LocalExamination = {
          id: `exam-${crypto.randomUUID().slice(0, 8)}`,
          cohortId,
          subjectId: subject.id,
          subjectName: subject.name,
          subjectCode: subject.code,
          title,
          examType,
          examDate: String(req.body.examDate || start.toISOString().slice(0, 10)),
          session: req.body.session === 'PM' ? 'PM' : 'AM',
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          publicationTime: pubTime.toISOString(),
          visibilityEndTime: visibilityEndTime.toISOString(),
          status: 'DRAFT',
          publicationConfirmed: false,
          group: resolvedSections.every((s) => s.group === 'GROUP_A')
            ? 'GROUP_A'
            : resolvedSections.every((s) => s.group === 'GROUP_B')
              ? 'GROUP_B'
              : 'BOTH',
          sectionIds,
          sectionNames: resolvedSections.map((s) => s.name),
          facultyUserId: primaryFacultyId,
          facultyName: primaryFaculty?.fullName ?? req.user!.fullName,
          classroomIds: roomIds,
          roomNumbers: resolvedRooms.map((r) => r.roomNumber),
          studentCount,
          setDistribution: { SET_A: 0, SET_B: 0, SET_C: 0 },
          instructions: req.body.instructions ? String(req.body.instructions) : undefined,
          createdById: req.user!.sub,
          isTestRecord: Boolean(req.body.isTestRecord ?? true),
          createdAt: nowIso,
          updatedAt: nowIso,
          allocations: [],
          versionHistory: [],
        };

        if (req.body.generateSeating) {
          generateLocalSeatingForExam(exam, req.user!.fullName);
        }

        store.examinations.unshift(exam);
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorName: req.user!.fullName,
          actorRole: req.user!.role,
          action: req.body.generateSeating ? 'CREATE_AND_ALLOCATE_EXAM' : 'CREATE_EXAM_DRAFT',
          entityType: 'Examination',
          entityId: exam.id,
          details: `${exam.title} (${exam.status})`,
        });

        return sendSuccess(res, exam, 'Examination saved successfully', 201);
      }

      const exam = await createExamination({
        ...req.body,
        createdById: req.user!.sub,
      });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'CREATE_EXAMINATION',
        entityType: 'Examination',
        entityId: exam?.id,
        newValues: { title: exam?.title },
        requestId: req.requestId,
      });
      return sendSuccess(res, exam, 'Examination scheduled successfully', 201);
    } catch (err) {
      next(err);
    }
  }
);

// Generate or regenerate seating (and automatically prepare attendance + set PENDING_APPROVAL)
router.post(
  '/:id/generate-seating',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const seed = req.body?.seed as string | undefined;

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        if (req.user!.role === 'FACULTY' && exam.facultyUserId !== req.user!.sub && exam.createdById !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'You can only generate seating for your own examinations.');
        }
        if (['APPROVED', 'SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED'].includes(exam.status)) {
          throw new AppError(400, 'EXAM_LOCKED', 'Cannot regenerate seating after approval or publication.');
        }
        generateLocalSeatingForExam(exam, req.user!.fullName, seed);
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorName: req.user!.fullName,
          actorRole: req.user!.role,
          action: 'GENERATE_SEATING',
          entityType: 'Examination',
          entityId: id,
          details: `${exam.allocations.length} students allocated; status PENDING_APPROVAL`,
        });
        return sendSuccess(res, exam, 'Seating generated and submitted for administrator approval');
      }

      const result = await generateSeatingForExamination(id, req.user!.sub, seed);
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'GENERATE_SEATING',
        entityType: 'Examination',
        entityId: id,
        newValues: { versionNumber: result.version.versionNumber, totalAllocated: result.totalAllocated },
        requestId: req.requestId,
      });
      return sendSuccess(res, result, 'Seating generated successfully');
    } catch (err) {
      next(err);
    }
  }
);

// Mandatory Administrator Approval (ADMIN ONLY — Faculty cannot self-approve!)
router.post(
  '/:id/approve',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        if (exam.allocations.length === 0) {
          throw new AppError(400, 'NO_ALLOCATIONS', 'Seating must be generated before approval.');
        }
        exam.status = 'APPROVED';
        exam.rejectionReason = undefined;
        exam.updatedAt = new Date().toISOString();
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorName: req.user!.fullName,
          actorRole: req.user!.role,
          action: 'APPROVE_EXAMINATION',
          entityType: 'Examination',
          entityId: id,
          details: exam.title,
        });
        return sendSuccess(res, exam, 'Examination approved by administrator');
      }
      const exam = await prisma.examination.update({
        where: { id },
        data: { status: 'VERIFIED' },
      });
      return sendSuccess(res, exam, 'Examination approved');
    } catch (err) {
      next(err);
    }
  }
);

// Administrator Reject or Return for Correction
router.post(
  '/:id/reject',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const reason = String(req.body?.reason || '').trim();
      const returnForCorrection = Boolean(req.body?.returnForCorrection);
      if (!reason) {
        throw new AppError(400, 'REASON_REQUIRED', 'A reason is required when rejecting or returning an examination.');
      }
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        exam.status = returnForCorrection ? 'RETURNED_FOR_CORRECTION' : 'REJECTED';
        exam.rejectionReason = reason;
        exam.updatedAt = new Date().toISOString();
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorName: req.user!.fullName,
          actorRole: req.user!.role,
          action: returnForCorrection ? 'RETURN_EXAMINATION' : 'REJECT_EXAMINATION',
          entityType: 'Examination',
          entityId: id,
          details: reason,
        });
        return sendSuccess(res, exam, returnForCorrection ? 'Examination returned for correction' : 'Examination rejected');
      }
      return sendSuccess(res, null, 'Examination updated');
    } catch (err) {
      next(err);
    }
  }
);

// Publish to Students (requires APPROVED status)
router.post(
  '/:id/publish',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        if (req.user!.role === 'FACULTY' && exam.facultyUserId !== req.user!.sub && exam.createdById !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'You can only publish your own approved examinations.');
        }
        if (exam.status !== 'APPROVED') {
          throw new AppError(
            400,
            'APPROVAL_REQUIRED',
            'Administrator approval is required before publishing to students.'
          );
        }
        const now = new Date();
        const pub = new Date(exam.publicationTime);
        const visEnd = new Date(exam.visibilityEndTime);
        if (now > visEnd) {
          throw new AppError(400, 'VISIBILITY_EXPIRED', 'The student visibility window for this examination has already closed.');
        }
        exam.publicationConfirmed = true;
        exam.status = pub <= now ? 'PUBLISHED' : 'SCHEDULED';
        exam.updatedAt = now.toISOString();
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorName: req.user!.fullName,
          actorRole: req.user!.role,
          action: 'PUBLISH_EXAMINATION',
          entityType: 'Examination',
          entityId: id,
          details: `Status set to ${exam.status}`,
        });
        return sendSuccess(res, exam, `Examination ${exam.status === 'PUBLISHED' ? 'published to students' : 'scheduled for publication'}`);
      }
      return sendSuccess(res, null, 'Publication confirmed');
    } catch (err) {
      next(err);
    }
  }
);

// Mark digital attendance (Present / Absent / Not Marked)
router.patch(
  '/:id/attendance',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const updates = req.body?.records as Array<{ allocationId: string; status: 'PRESENT' | 'ABSENT' | 'NOT_MARKED' }>;
      if (!Array.isArray(updates)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'records array is required.');
      }
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        if (req.user!.role === 'FACULTY' && exam.facultyUserId !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'Unauthorized attendance modification.');
        }
        const updateMap = new Map(updates.map((u) => [u.allocationId, u.status]));
        for (const alloc of exam.allocations) {
          const nextStatus = updateMap.get(alloc.id);
          if (nextStatus) alloc.attendanceStatus = nextStatus;
        }
        exam.updatedAt = new Date().toISOString();
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorName: req.user!.fullName,
          actorRole: req.user!.role,
          action: 'UPDATE_ATTENDANCE',
          entityType: 'Examination',
          entityId: id,
          details: `Updated ${updates.length} attendance records`,
        });
        return sendSuccess(res, exam.allocations, 'Attendance updated successfully');
      }
      return sendSuccess(res, null, 'Attendance updated');
    } catch (err) {
      next(err);
    }
  }
);

// Cancel examination
router.post(
  '/:id/cancel',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const reason = String(req.body?.reason || 'Cancelled by staff').trim();
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        if (req.user!.role === 'FACULTY' && exam.facultyUserId !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own examinations.');
        }
        exam.status = 'CANCELLED';
        exam.cancelReason = reason;
        exam.updatedAt = new Date().toISOString();
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorName: req.user!.fullName,
          actorRole: req.user!.role,
          action: 'CANCEL_EXAMINATION',
          entityType: 'Examination',
          entityId: id,
          details: reason,
        });
        return sendSuccess(res, exam, 'Examination cancelled');
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.classroomReservation.updateMany({
          where: { examinationId: id, status: 'ACTIVE' },
          data: { status: 'RELEASED' },
        });
        await tx.publicationJob.updateMany({
          where: { examinationId: id, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
        return tx.examination.update({
          where: { id },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: reason,
          },
        });
      });

      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'CANCEL_EXAMINATION',
        entityType: 'Examination',
        entityId: id,
        newValues: { reason },
        requestId: req.requestId,
      });

      return sendSuccess(res, updated, 'Examination cancelled and reservations released');
    } catch (err) {
      next(err);
    }
  }
);

// Delete draft examination
router.delete(
  '/:id',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        if (req.user!.role === 'FACULTY' && exam.createdById !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'Unauthorized deletion.');
        }
        if (!['DRAFT', 'REJECTED', 'RETURNED_FOR_CORRECTION'].includes(exam.status)) {
          throw new AppError(400, 'CANNOT_DELETE', 'Only draft or rejected examinations can be deleted.');
        }
        store.examinations = store.examinations.filter((e) => e.id !== id);
        saveLocalStore(store);
        return sendSuccess(res, null, 'Examination deleted');
      }
      return sendSuccess(res, null, 'Examination deleted');
    } catch (err) {
      next(err);
    }
  }
);

export default router;
