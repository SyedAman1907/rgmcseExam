import crypto from 'node:crypto';
import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import {
  createExamination,
  generateSeatingForExamination,
  regenerateSectionSeating,
  verifyExaminationAllocation,
} from '../services/examination.service.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/audit.service.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import {
  getLocalStore,
  saveLocalStore,
  buildAdjacenciesFromSeats,
  recordLocalAudit,
  LocalExamination,
} from '../config/localStore.js';
import { computeSeatingAllocation, SeatNode } from '../services/seatingEngine.js';
import { adminApiLimiter } from '../config/rateLimit.js';

const router = Router();
router.use(authenticate);
router.use(adminApiLimiter);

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

// Helper to normalize Prisma Examination into the unified API shape expected by the frontend
function serializePrismaExam(exam: any, allocations: any[] = [], versions: any[] = [], activityLogs: any[] = []) {
  const sections = exam.sections ?? [];
  const reservations = exam.reservations ?? [];
  const currentVersion =
    versions.find((v: any) => v.isCurrent) ??
    (Array.isArray(exam.allocationVersions) ? exam.allocationVersions.find((v: any) => v.isCurrent) : undefined);

  const studentCountFromSections = sections.reduce(
    (sum: number, s: any) => sum + (s.studentCountSnapshot ?? 0),
    0
  );
  const classroomCapacity = reservations.reduce(
    (sum: number, r: any) => sum + (r.classroom?.usableCapacity ?? 0),
    0
  );
  const groups = [...new Set(sections.map((s: any) => s.section?.group).filter(Boolean))];
  const group =
    groups.length === 1 ? groups[0] : groups.length > 1 ? 'BOTH' : 'GROUP_A';

  const setDistribution =
    (currentVersion?.setDistribution as Record<'SET_A' | 'SET_B' | 'SET_C', number>) ?? {
      SET_A: allocations.filter((a) => a.questionPaperSet === 'SET_A').length,
      SET_B: allocations.filter((a) => a.questionPaperSet === 'SET_B').length,
      SET_C: allocations.filter((a) => a.questionPaperSet === 'SET_C').length,
    };

  const snapshotStudents =
    (currentVersion?.studentSnapshot as { students?: Array<{ studentId: string; previousSets?: unknown[] }> } | undefined)
      ?.students ?? [];
  const prevSetsByStudent = new Map(
    snapshotStudents.map((s) => [s.studentId, s.previousSets ?? []])
  );

  return {
    id: exam.id,
    cohortId: exam.cohortId,
    subjectId: exam.subjectId,
    subjectName: exam.subject?.name ?? '',
    subjectCode: exam.subject?.code ?? '',
    title: exam.title,
    examType: exam.examType,
    customExamType: exam.customExamType,
    examDate: exam.examDate,
    session: exam.session,
    startTime: exam.startTime,
    endTime: exam.endTime,
    publicationTime: exam.publicationTime,
    visibilityEndTime: exam.visibilityEndTime,
    status: exam.status,
    publicationConfirmed: exam.publicationConfirmed,
    instructions: exam.instructions,
    rejectionReason: exam.rejectionReason,
    group,
    sectionIds: sections.map((s: any) => s.sectionId),
    sectionNames: sections.map((s: any) => s.section?.name).filter(Boolean),
    facultyUserId: sections[0]?.facultyUserId ?? exam.createdById,
    facultyName:
      [...new Set(sections.map((s: any) => s.facultyNameSnapshot).filter(Boolean))].join(', ') ||
      'Assigned Faculty',
    classroomIds: reservations.map((r: any) => r.classroomId),
    roomNumbers: reservations.map((r: any) => r.classroom?.roomNumber).filter(Boolean),
    classroomCapacity,
    classrooms: reservations
      .map((r: any) => r.classroom)
      .filter(Boolean)
      .map((c: any) => ({
        id: c.id,
        roomNumber: c.roomNumber,
        name: c.name,
        block: c.block,
        floor: c.floor,
        rows: c.rows,
        benchesPerRow: c.benchesPerRow,
        chairsPerBench: c.chairsPerBench,
        usableCapacity: c.usableCapacity,
      })),
    studentCount: allocations.length > 0 ? allocations.length : studentCountFromSections,
    mappedStudentCount: studentCountFromSections,
    setDistribution,
    validationResult: currentVersion?.validationResult ?? null,
    mappedStudents: snapshotStudents,
    allocations: allocations.map((a: any) => ({
      id: a.id,
      examinationId: a.examinationId,
      studentId: a.studentId,
      registrationNumber: a.student?.registrationNumber ?? '',
      studentName: a.student?.fullName ?? '',
      sectionId: a.sectionId,
      sectionName: a.section?.name ?? '',
      classroomId: a.classroomId,
      roomNumber: a.classroom?.roomNumber ?? '',
      seatId: a.seatId,
      row: a.row,
      bench: a.bench,
      chair: a.chair,
      seatCode: a.seatCode,
      questionPaperSet: a.questionPaperSet,
      previousSets: prevSetsByStudent.get(a.studentId) ?? [],
      attendanceStatus: a.attendanceStatus ?? 'NOT_MARKED',
    })),
    versionHistory: versions.map((v: any) => ({
      versionNumber: v.versionNumber,
      generatedAt: v.generatedAt,
      generatedBy: v.generatedBy?.fullName ?? 'Staff',
      seed: v.randomSeed,
      setDistribution: v.setDistribution,
      isCurrent: v.isCurrent,
    })),
    activityLogs,
    createdAt: exam.createdAt,
    updatedAt: exam.updatedAt,
  };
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
      where: {
        ...(status ? { status: status as never } : {}),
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
        subject: { select: { id: true, name: true, code: true } },
        cohort: { include: { academicYear: true } },
        sections: { include: { section: { select: { id: true, name: true, group: true } } } },
        reservations: {
          where: { status: 'ACTIVE' },
          include: { classroom: true },
        },
        allocationVersions: { where: { isCurrent: true } },
      },
      orderBy: { startTime: 'desc' },
    });
    return sendSuccess(
      res,
      exams.map((e) => serializePrismaExam(e)),
      'Examinations retrieved'
    );
  } catch (err) {
    next(err);
  }
});

// Get single examination with allocations, roster snapshot, capacity & activity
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
        cohort: { include: { academicYear: true } },
        sections: { include: { section: true } },
        reservations: { where: { status: 'ACTIVE' }, include: { classroom: true } },
      },
    });
    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
    if (
      req.user!.role === 'FACULTY' &&
      exam.createdById !== req.user!.sub &&
      !exam.sections.some((s) => s.facultyUserId === req.user!.sub)
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this examination.');
    }

    const [allocations, versions, activityLogs] = await Promise.all([
      prisma.seatingAllocation.findMany({
        where: { examinationId: id, allocationVersion: { isCurrent: true } },
        include: {
          student: { select: { id: true, registrationNumber: true, fullName: true } },
          section: { select: { id: true, name: true } },
          classroom: { select: { id: true, roomNumber: true, name: true } },
        },
        orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }],
      }),
      prisma.allocationVersion.findMany({
        where: { examinationId: id },
        include: { generatedBy: { select: { fullName: true } } },
        orderBy: { versionNumber: 'desc' },
      }),
      prisma.auditLog.findMany({
        where: { entityType: 'Examination', entityId: id },
        include: { actor: { select: { fullName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    ]);

    return sendSuccess(
      res,
      serializePrismaExam(exam, allocations, versions, activityLogs),
      'Examination retrieved'
    );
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

      const createExamSchema = z.object({
        cohortId: z.string().uuid('Valid academic cohort is required'),
        subjectId: z.string().uuid('Valid subject is required'),
        examType: z.enum(['UNIT_1', 'UNIT_2', 'UNIT_3', 'UNIT_4', 'UNIT_5']),
        customExamType: z.string().optional(),
        examDate: z.string().min(4, 'Examination date is required'),
        session: z.enum(['AM', 'PM']),
        startTime: z.string().min(4, 'Start time is required'),
        endTime: z.string().min(4, 'End time is required'),
        publicationTime: z.string().optional(),
        sectionIds: z.array(z.string().uuid()).min(1, 'At least one section is required'),
        classroomIds: z.array(z.string().uuid()).min(1, 'At least one classroom is required'),
        instructions: z.string().optional(),
        generateSeating: z.boolean().optional(),
        isTestRecord: z.boolean().optional(),
        idempotencyKey: z.string().optional(),
      });
      const parsedBody = createExamSchema.parse(req.body);

      const exam = await createExamination({
        ...parsedBody,
        createdById: req.user!.sub,
        createdByRole: req.user!.role,
      });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: req.body.generateSeating ? 'CREATE_AND_ALLOCATE_EXAM' : 'CREATE_EXAMINATION',
        entityType: 'Examination',
        entityId: exam?.id,
        newValues: { title: exam?.title, status: exam?.status },
        requestId: req.requestId,
      });
      const serialized = exam ? serializePrismaExam(exam) : null;
      void publishRealtimeEvent('examination.created', { entityId: exam?.id, facultyUserId: serialized?.facultyUserId });
      if (req.body.generateSeating) {
        void publishRealtimeEvent('seating.generated', { entityId: exam?.id, facultyUserId: serialized?.facultyUserId });
      }
      return sendSuccess(res, serialized, 'Examination saved successfully', 201);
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

      const result = await generateSeatingForExamination(id, req.user!.sub, seed, req.user!.role);
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'GENERATE_SEATING',
        entityType: 'Examination',
        entityId: id,
        newValues: { versionNumber: result.version.versionNumber, totalAllocated: result.totalAllocated },
        requestId: req.requestId,
      });
      void publishRealtimeEvent('seating.generated', { entityId: id });
      void publishRealtimeEvent('examination.updated', { entityId: id });
      return sendSuccess(res, result, 'Seating generated and submitted for administrator review');
    } catch (err) {
      next(err);
    }
  }
);

// Regenerate seating (explicit alias ensuring fresh arrangement & new version)
router.post(
  '/:id/regenerate-seating',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const seed = req.body?.seed as string | undefined;

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        if (['PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'CANCELLED'].includes(exam.status)) {
          throw new AppError(409, 'EXAM_LOCKED', 'Cannot regenerate seating after publication.');
        }
        generateLocalSeatingForExam(exam, req.user!.fullName, seed);
        saveLocalStore(store);
        return sendSuccess(res, exam, 'Seating regenerated cleanly');
      }

      const result = await generateSeatingForExamination(id, req.user!.sub, seed, req.user!.role);
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'REGENERATE_SEATING',
        entityType: 'Examination',
        entityId: id,
        newValues: { versionNumber: result.version.versionNumber, totalAllocated: result.totalAllocated },
        requestId: req.requestId,
      });
      void publishRealtimeEvent('seating.generated', { entityId: id });
      void publishRealtimeEvent('examination.updated', { entityId: id });
      return sendSuccess(res, result, 'Seating regenerated with a new allocation version');
    } catch (err) {
      next(err);
    }
  }
);

// Independently verify persisted PostgreSQL allocation
router.post(
  '/:id/verify-allocation',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        return sendSuccess(
          res,
          {
            verified: true,
            valid: true,
            overallStatus: 'VERIFIED',
            versionNumber: exam.versionHistory?.length || 1,
            verifiedAt: new Date().toISOString(),
            totalEligibleStudents: exam.allocations.length,
            totalAllocatedStudents: exam.allocations.length,
            totalMandatoryConflicts: 0,
            adjacentConflicts: 0,
            historicalSetConflicts: 0,
            duplicateStudents: 0,
            duplicateSeats: 0,
            disabledSeatViolations: 0,
            missingStudents: 0,
            previousSeatRepetitions: 0,
            setDistribution: exam.setDistribution,
            conflicts: [],
          },
          'Allocation verified successfully'
        );
      }

      const report = await verifyExaminationAllocation(id, req.user!.sub);
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'VERIFY_ALLOCATION',
        entityType: 'Examination',
        entityId: id,
        newValues: {
          overallStatus: report.overallStatus,
          versionNumber: report.versionNumber,
          totalMandatoryConflicts: report.totalMandatoryConflicts,
        },
        requestId: req.requestId,
      });
      void publishRealtimeEvent('examination.updated', { entityId: id });
      return sendSuccess(
        res,
        report,
        report.verified ? 'Allocation Verified Successfully' : 'Allocation Verification Failed'
      );
    } catch (err) {
      next(err);
    }
  }
);

// Regenerate seating for a single affected section
router.post(
  '/:id/regenerate-section',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const sectionId = String(req.body?.sectionId || '').trim();
      if (!sectionId) {
        throw new AppError(400, 'VALIDATION_ERROR', 'sectionId is required to regenerate a section.');
      }
      const result = await regenerateSectionSeating(id, sectionId, req.user!.sub, req.user!.role);
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'REGENERATE_SECTION_SEATING',
        entityType: 'Examination',
        entityId: id,
        newValues: { sectionId, versionNumber: result.version.versionNumber },
        requestId: req.requestId,
      });
      void publishRealtimeEvent('seating.generated', { entityId: id });
      void publishRealtimeEvent('examination.updated', { entityId: id });
      return sendSuccess(res, result, 'Section seating regenerated cleanly');
    } catch (err) {
      next(err);
    }
  }
);

// Get detailed conflicts & per-section verification summary
router.get(
  '/:id/conflicts',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        return sendSuccess(res, { totalMandatoryConflicts: 0, conflicts: [], sectionSummaries: [] }, 'Conflicts retrieved');
      }
      const report = await verifyExaminationAllocation(id, req.user!.sub);
      return sendSuccess(res, report, 'Detailed conflict inspection retrieved');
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
        void publishRealtimeEvent('examination.approved', { entityId: id });
      return sendSuccess(res, exam, 'Examination approved by administrator');
      }
      const existing = await prisma.examination.findUnique({
        where: { id },
        include: {
          allocationVersions: {
            where: { isCurrent: true },
            take: 1,
          },
          seatingAllocations: {
            where: { allocationVersion: { isCurrent: true } },
            select: { id: true },
            take: 1,
          },
        },
      });
      if (!existing) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      if (existing.seatingAllocations.length === 0) {
        throw new AppError(400, 'NO_ALLOCATIONS', 'Seating must be generated before administrator approval.');
      }
      const valRes = existing.allocationVersions[0]?.validationResult as
        | { valid?: boolean; verified?: boolean; totalMandatoryConflicts?: number }
        | undefined;
      if (!valRes?.verified) {
        const report = await verifyExaminationAllocation(id, req.user!.sub);
        if (!report.verified || report.totalMandatoryConflicts > 0) {
          throw new AppError(
            409,
            'ALLOCATION_CONSTRAINT_FAILED',
            `Cannot approve examination: ${report.totalMandatoryConflicts} mandatory allocation conflict(s) detected.`
          );
        }
      } else if (valRes.valid === false || (valRes.totalMandatoryConflicts ?? 0) > 0) {
        throw new AppError(
          409,
          'ALLOCATION_CONSTRAINT_FAILED',
          'Cannot approve examination because seating allocation validation failed.'
        );
      }
      const now = new Date();
      const shouldPublishNow = existing.publicationTime <= now;
      const nextStatus = shouldPublishNow ? (existing.startTime <= now ? 'ONGOING' : 'PUBLISHED') : 'APPROVED';

      const exam = await prisma.$transaction(async (tx) => {
        const updated = await tx.examination.update({
          where: { id },
          data: {
            status: nextStatus,
            publicationConfirmed: true,
            rejectionReason: null,
          },
        });
        const existingJob = await tx.publicationJob.findFirst({
          where: { examinationId: id },
          select: { id: true },
        });
        if (existingJob) {
          await tx.publicationJob.update({
            where: { id: existingJob.id },
            data: {
              scheduledFor: existing.publicationTime,
              status: shouldPublishNow ? 'COMPLETED' : 'PENDING',
              executedAt: shouldPublishNow ? now : null,
              lastError: null,
            },
          });
        } else {
          await tx.publicationJob.create({
            data: {
              examinationId: id,
              scheduledFor: existing.publicationTime,
              status: shouldPublishNow ? 'COMPLETED' : 'PENDING',
              executedAt: shouldPublishNow ? now : null,
            },
          });
        }
        return updated;
      });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'APPROVE_EXAMINATION',
        entityType: 'Examination',
        entityId: id,
        newValues: { status: nextStatus, publicationConfirmed: true },
        requestId: req.requestId,
      });
      void publishRealtimeEvent('examination.approved', { entityId: id });
      if (shouldPublishNow) {
        void publishRealtimeEvent(nextStatus === 'ONGOING' ? 'examination.started' : 'examination.published', {
          entityId: id,
        });
      }
      return sendSuccess(
        res,
        exam,
        shouldPublishNow
          ? 'Examination approved and published to students'
          : 'Examination approved and scheduled for automatic publication'
      );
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
      const nextStatus = returnForCorrection ? 'RETURNED_FOR_CORRECTION' : 'REJECTED';
      const updated = await prisma.examination.update({
        where: { id },
        data: { status: nextStatus, rejectionReason: reason },
      });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: returnForCorrection ? 'RETURN_EXAMINATION' : 'REJECT_EXAMINATION',
        entityType: 'Examination',
        entityId: id,
        newValues: { status: nextStatus, reason },
        requestId: req.requestId,
      });
      void publishRealtimeEvent('examination.updated', { entityId: id });
      return sendSuccess(
        res,
        updated,
        returnForCorrection ? 'Examination returned for correction' : 'Examination rejected'
      );
    } catch (err) {
      next(err);
    }
  }
);

// Publish to Students (requires APPROVED status — Administrator authorizes publication)
router.post(
  '/:id/publish',
  authorize('ADMIN'),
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
      const existing = await prisma.examination.findUnique({
        where: { id },
        include: {
          seatingAllocations: {
            where: { allocationVersion: { isCurrent: true } },
            select: { id: true },
            take: 1,
          },
        },
      });
      if (!existing) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      if (existing.status !== 'APPROVED' && existing.status !== 'VERIFIED') {
        throw new AppError(
          400,
          'APPROVAL_REQUIRED',
          'Administrator approval is required before publishing to students.'
        );
      }
      if (existing.seatingAllocations.length === 0) {
        throw new AppError(400, 'NO_ALLOCATIONS', 'Seating must be allocated before publication.');
      }
      const pubVerification = await verifyExaminationAllocation(id, req.user!.sub);
      if (!pubVerification.verified || pubVerification.totalMandatoryConflicts > 0) {
        throw new AppError(
          409,
          'ALLOCATION_CONSTRAINT_FAILED',
          `Cannot publish examination: ${pubVerification.totalMandatoryConflicts} mandatory allocation conflict(s) detected.`
        );
      }
      const now = new Date();
      if (now > existing.visibilityEndTime) {
        throw new AppError(
          400,
          'VISIBILITY_EXPIRED',
          'The student visibility window for this examination has already closed.'
        );
      }
      const nextStatus = existing.publicationTime <= now ? 'PUBLISHED' : 'PUBLICATION_SCHEDULED';
      const updated = await prisma.$transaction(async (tx) => {
        const exam = await tx.examination.update({
          where: { id },
          data: {
            publicationConfirmed: true,
            status: nextStatus,
          },
        });
        await tx.publicationJob.create({
          data: {
            examinationId: id,
            scheduledFor: existing.publicationTime,
            status: nextStatus === 'PUBLISHED' ? 'COMPLETED' : 'PENDING',
            executedAt: nextStatus === 'PUBLISHED' ? now : null,
          },
        });
        return exam;
      });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'PUBLISH_EXAMINATION',
        entityType: 'Examination',
        entityId: id,
        newValues: { status: nextStatus, publicationConfirmed: true },
        requestId: req.requestId,
      });
      void publishRealtimeEvent(
        nextStatus === 'PUBLISHED' ? 'examination.published' : 'examination.updated',
        { entityId: id }
      );
      return sendSuccess(
        res,
        updated,
        nextStatus === 'PUBLISHED'
          ? 'Examination published to students'
          : 'Examination scheduled for publication'
      );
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
      const exam = await prisma.examination.findUnique({
        where: { id },
        include: { sections: true },
      });
      if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      if (
        req.user!.role === 'FACULTY' &&
        exam.createdById !== req.user!.sub &&
        !exam.sections.some((s) => s.facultyUserId === req.user!.sub)
      ) {
        throw new AppError(403, 'FORBIDDEN', 'Unauthorized attendance modification.');
      }

      await prisma.$transaction(async (tx) => {
        for (const u of updates) {
          await tx.seatingAllocation.updateMany({
            where: { id: u.allocationId, examinationId: id },
            data: { attendanceStatus: u.status },
          });
        }
      });

      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'UPDATE_ATTENDANCE',
        entityType: 'Examination',
        entityId: id,
        newValues: { updatedCount: updates.length },
        requestId: req.requestId,
      });
      void publishRealtimeEvent('attendance.updated', { entityId: id });
      return sendSuccess(res, null, 'Attendance updated successfully');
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

      void publishRealtimeEvent('examination.cancelled', { entityId: id });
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
        const existing = await prisma.examination.findUnique({
        where: { id },
        include: { sections: true },
      });
      if (!existing) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      if (req.user!.role === 'FACULTY' && existing.createdById !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'Unauthorized deletion.');
      }
      if (!['DRAFT', 'REJECTED', 'RETURNED_FOR_CORRECTION'].includes(existing.status)) {
        throw new AppError(400, 'CANNOT_DELETE', 'Only draft or rejected examinations can be deleted.');
      }
      await prisma.examination.delete({ where: { id } });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'DELETE_EXAMINATION',
        entityType: 'Examination',
        entityId: id,
        requestId: req.requestId,
      });
      return sendSuccess(res, null, 'Examination deleted');
      }
      const existing = await prisma.examination.findUnique({
        where: { id },
        include: { sections: true },
      });
      if (!existing) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      if (req.user!.role === 'FACULTY' && existing.createdById !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'Unauthorized deletion.');
      }
      if (!['DRAFT', 'REJECTED', 'RETURNED_FOR_CORRECTION'].includes(existing.status)) {
        throw new AppError(400, 'CANNOT_DELETE', 'Only draft or rejected examinations can be deleted.');
      }
      await prisma.examination.delete({ where: { id } });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'DELETE_EXAMINATION',
        entityType: 'Examination',
        entityId: id,
        requestId: req.requestId,
      });
      return sendSuccess(res, null, 'Examination deleted');
    } catch (err) {
      next(err);
    }
  }
);

// Edit examination schedule / publication time / instructions
router.patch(
  '/:id',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const { examDate, startTime, endTime, publicationTime, instructions } = req.body as {
        examDate?: string;
        startTime?: string;
        endTime?: string;
        publicationTime?: string;
        instructions?: string;
      };

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const exam = store.examinations.find((e) => e.id === id);
        if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
        if (req.user!.role === 'FACULTY' && exam.facultyUserId !== req.user!.sub && exam.createdById !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'Unauthorized edit.');
        }
        if (['ONGOING', 'COMPLETED', 'CANCELLED'].includes(exam.status)) {
          throw new AppError(400, 'EXAM_LOCKED', 'Cannot edit an ongoing, completed, or cancelled examination.');
        }
        if (examDate) exam.examDate = examDate;
        if (startTime) exam.startTime = new Date(startTime).toISOString();
        if (endTime) exam.endTime = new Date(endTime).toISOString();
        if (publicationTime) exam.publicationTime = new Date(publicationTime).toISOString();
        if (instructions !== undefined) exam.instructions = instructions;
        exam.updatedAt = new Date().toISOString();
        saveLocalStore(store);
        return sendSuccess(res, exam, 'Examination updated');
      }

      const existing = await prisma.examination.findUnique({
        where: { id },
        include: { sections: true },
      });
      if (!existing) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      if (
        req.user!.role === 'FACULTY' &&
        existing.createdById !== req.user!.sub &&
        !existing.sections.some((s) => s.facultyUserId === req.user!.sub)
      ) {
        throw new AppError(403, 'FORBIDDEN', 'Unauthorized edit.');
      }
      if (['ONGOING', 'COMPLETED', 'CANCELLED'].includes(existing.status)) {
        throw new AppError(400, 'EXAM_LOCKED', 'Cannot edit an ongoing, completed, or cancelled examination.');
      }

      const nextStart = startTime ? new Date(startTime) : existing.startTime;
      const nextEnd = endTime ? new Date(endTime) : existing.endTime;
      if (nextEnd <= nextStart) {
        throw new AppError(400, 'INVALID_TIME_RANGE', 'End time must be after start time.');
      }
      const nextPub = publicationTime ? new Date(publicationTime) : existing.publicationTime;
      if (nextPub >= nextStart) {
        throw new AppError(400, 'INVALID_PUBLICATION_TIME', 'Publication time must be before examination start.');
      }
      const nextVisEnd = new Date(nextStart.getTime() + 10 * 60 * 1000);

      const updated = await prisma.examination.update({
        where: { id },
        data: {
          ...(examDate ? { examDate: new Date(examDate) } : {}),
          startTime: nextStart,
          endTime: nextEnd,
          publicationTime: nextPub,
          visibilityEndTime: nextVisEnd,
          ...(instructions !== undefined ? { instructions } : {}),
        },
      });
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'UPDATE_EXAMINATION',
        entityType: 'Examination',
        entityId: id,
        newValues: { startTime: nextStart, endTime: nextEnd, publicationTime: nextPub },
        requestId: req.requestId,
      });
      void publishRealtimeEvent('examination.updated', { entityId: id });
      return sendSuccess(res, updated, 'Examination updated');
    } catch (err) {
      next(err);
    }
  }
);

export default router;
