import crypto from 'node:crypto';
import { ExamSession, ExamType, Prisma, QuestionPaperSet } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  computeSeatingAllocation,
  getAllowedSetsForStudent,
  inspectBenchRules,
  StudentHistoryEntry,
} from './seatingEngine.js';
import { env } from '../config/env.js';

export interface CreateExaminationInput {
  cohortId: string;
  subjectId: string;
  examType: ExamType;
  customExamType?: string;
  examDate: string; // ISO date
  session: ExamSession;
  startTime: string; // ISO datetime
  endTime: string; // ISO datetime
  publicationTime?: string; // ISO datetime
  sectionIds: string[];
  classroomIds: string[];
  instructions?: string;
  generateSeating?: boolean;
  isTestRecord?: boolean;
  idempotencyKey?: string;
  createdById: string;
  createdByRole?: string;
}

const SECTION_DEFAULT_ROOM: Record<string, string> = {
  A1: '3010',
  A2: '3020',
  A3: '3030',
  A4: '3040',
  A5: '3050',
  A6: '3060',
};

function formatIstShort(d: Date): string {
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

async function resolveSectionClassroomMap(
  db: Prisma.TransactionClient | typeof prisma,
  sectionIds: string[]
) {
  const sections = await db.section.findMany({
    where: { id: { in: sectionIds } },
    include: { defaultClassroom: true },
  });
  const roomNumbersNeeded = sections
    .filter((s) => !s.defaultClassroom)
    .map((s) => SECTION_DEFAULT_ROOM[s.name])
    .filter(Boolean);
  const fallbackRooms =
    roomNumbersNeeded.length > 0
      ? await db.classroom.findMany({ where: { roomNumber: { in: roomNumbersNeeded }, isActive: true } })
      : [];
  const fallbackByNumber = new Map(fallbackRooms.map((r) => [r.roomNumber, r]));

  const map = new Map<string, { sectionName: string; classroomId: string; roomNumber: string }>();
  for (const s of sections) {
    const cls = s.defaultClassroom ?? fallbackByNumber.get(SECTION_DEFAULT_ROOM[s.name] || '');
    if (cls) {
      map.set(s.id, { sectionName: s.name, classroomId: cls.id, roomNumber: cls.roomNumber });
    }
  }
  return map;
}

export async function generateSeatingInTx(
  tx: Prisma.TransactionClient,
  examinationId: string,
  generatedById: string,
  seed?: string,
  actorRole?: string
) {
  const exam = await tx.examination.findUnique({
    where: { id: examinationId },
    include: {
      sections: true,
      reservations: {
        where: { status: 'ACTIVE' },
        include: { classroom: true },
      },
    },
  });

  if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
  if (
    actorRole === 'FACULTY' &&
    exam.createdById !== generatedById &&
    !exam.sections.some((s) => s.facultyUserId === generatedById)
  ) {
    throw new AppError(403, 'FORBIDDEN', 'You can only generate seating for your own examinations.');
  }
  if (
    ['PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'CANCELLED'].includes(
      exam.status
    )
  ) {
    throw new AppError(
      409,
      'EXAM_LOCKED',
      'Cannot regenerate seating for a scheduled, published, ongoing, completed, or cancelled examination. Withdraw publication first.'
    );
  }

  const sectionIds = exam.sections.map((s) => s.sectionId);
  const mappings = await tx.facultySubjectMapping.findMany({
    where: {
      cohortId: exam.cohortId,
      subjectId: exam.subjectId,
      sectionId: { in: sectionIds },
      isActive: true,
    },
    include: {
      section: { select: { id: true, name: true } },
      rosterMemberships: {
        include: {
          student: { select: { id: true, registrationNumber: true, fullName: true, isActive: true } },
        },
      },
    },
  });

  const seenStudentIds = new Set<string>();
  const studentSnapshot: Array<{
    studentId: string;
    registrationNumber: string;
    fullName: string;
    sectionId: string;
    sectionName: string;
  }> = [];

  for (const m of mappings) {
    for (const rm of m.rosterMemberships) {
      if (!rm.student.isActive) continue;
      if (seenStudentIds.has(rm.studentId)) continue;
      seenStudentIds.add(rm.studentId);
      studentSnapshot.push({
        studentId: rm.studentId,
        registrationNumber: rm.student.registrationNumber,
        fullName: rm.student.fullName,
        sectionId: m.sectionId,
        sectionName: m.section.name,
      });
    }
  }

  if (studentSnapshot.length === 0) {
    throw new AppError(
      400,
      'NO_STUDENTS',
      'No students found in the permanent semester roster for the selected subject and section.'
    );
  }

  const classroomIds = exam.reservations.map((r) => r.classroomId);
  const seats = await tx.classroomSeat.findMany({
    where: { classroomId: { in: classroomIds }, isDisabled: false },
  });
  const adjacencies = await tx.seatAdjacency.findMany({
    where: { classroomId: { in: classroomIds } },
  });

  // Batched query for student-wise historical set & seat assignments for the SAME subject (excluding cancelled/rejected/draft)
  const studentIds = studentSnapshot.map((s) => s.studentId);
  const priorAllocations = await tx.seatingAllocation.findMany({
    where: {
      studentId: { in: studentIds },
      allocationVersion: { isCurrent: true },
      examination: {
        subjectId: exam.subjectId,
        id: { not: examinationId },
        status: { notIn: ['CANCELLED', 'REJECTED', 'DRAFT'] },
      },
    },
    include: {
      examination: {
        select: { id: true, examType: true, examDate: true, startTime: true, status: true },
      },
    },
  });

  // Fetch current allocation version if regenerating, so solver avoids repeating the same arrangement
  const currentAllocations = await tx.seatingAllocation.findMany({
    where: { examinationId, allocationVersion: { isCurrent: true } },
    select: { studentId: true, seatId: true, questionPaperSet: true },
  });
  const previousArrangement =
    currentAllocations.length > 0
      ? new Map(
          currentAllocations.map((a) => [
            a.studentId,
            { seatId: a.seatId, questionPaperSet: a.questionPaperSet },
          ])
        )
      : undefined;

  const currentExamOrder = new Date(exam.startTime).getTime();
  const historyByStudent = new Map<string, StudentHistoryEntry>();
  const historyListByStudent = new Map<
    string,
    Array<{ examType: string; examDate: string; questionPaperSet: QuestionPaperSet }>
  >();

  for (const sId of studentIds) {
    const records = priorAllocations
      .filter((p) => p.studentId === sId)
      .sort(
        (a, b) =>
          new Date(a.examination.startTime).getTime() -
          new Date(b.examination.startTime).getTime()
      );

    const prior = records.filter(
      (r) => new Date(r.examination.startTime).getTime() < currentExamOrder
    );
    const subsequent = records.filter(
      (r) => new Date(r.examination.startTime).getTime() > currentExamOrder
    );

    const setCounts: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
    for (const r of prior) {
      setCounts[r.questionPaperSet]++;
    }

    const previousAlloc = prior[prior.length - 1];
    const nextAlloc = subsequent[0];

    historyByStudent.set(sId, {
      previousSet: previousAlloc?.questionPaperSet ?? null,
      nextSet: nextAlloc?.questionPaperSet ?? null,
      setCounts,
      lastSeatId: previousAlloc?.seatId ?? null,
      previousSeatIds: prior.map((r) => r.seatId),
    });

    historyListByStudent.set(
      sId,
      records.map((r) => ({
        examType: r.examination.examType,
        examDate: r.examination.examDate.toISOString(),
        questionPaperSet: r.questionPaperSet,
      }))
    );
  }

  const randomSeed = seed || crypto.randomBytes(16).toString('hex');
  const sectionClassroomMap = await resolveSectionClassroomMap(tx, sectionIds);

  // Allocate each section strictly into its own permanent classroom (A1->3010 ... A6->3060)
  const allocations: ReturnType<typeof computeSeatingAllocation>['allocations'] = [];
  const setDistribution: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
  let totalAdjacentConflicts = 0;
  let totalThreeChairConflicts = 0;
  let totalForbiddenBenchPatterns = 0;
  let totalConsecutiveReps = 0;
  let totalDuplicateSeats = 0;
  let totalDuplicateStudents = 0;
  let totalUnallocated = 0;

  for (const secId of sectionIds) {
    const secStudents = studentSnapshot.filter((s) => s.sectionId === secId);
    if (secStudents.length === 0) continue;

    const permRoom = sectionClassroomMap.get(secId);
    const targetClassroomIds = permRoom ? [permRoom.classroomId] : classroomIds;
    if (permRoom && !classroomIds.includes(permRoom.classroomId)) {
      throw new AppError(
        409,
        'CLASSROOM_MAPPING_MISMATCH',
        `Section ${permRoom.sectionName} must be allocated to its permanent classroom ${permRoom.roomNumber}.`
      );
    }

    const roomSeats = seats.filter((s) => targetClassroomIds.includes(s.classroomId));
    const roomSeatIds = new Set(roomSeats.map((s) => s.id));
    const roomAdj = adjacencies.filter(
      (a) => roomSeatIds.has(a.seatId) && roomSeatIds.has(a.adjacentSeatId)
    );

    if (secStudents.length > roomSeats.length) {
      throw new AppError(
        409,
        'INSUFFICIENT_CAPACITY',
        `Section ${permRoom?.sectionName ?? secId} has ${secStudents.length} students, exceeding classroom ${permRoom?.roomNumber ?? ''} usable capacity (${roomSeats.length}).`
      );
    }

    const secResult = computeSeatingAllocation({
      students: secStudents.map((s) => ({
        studentId: s.studentId,
        sectionId: s.sectionId,
        history: historyByStudent.get(s.studentId),
      })),
      seats: roomSeats,
      adjacencies: roomAdj,
      seed: `${randomSeed}:${secId}`,
      previousArrangement,
    });

    allocations.push(...secResult.allocations);
    setDistribution.SET_A += secResult.setDistribution.SET_A;
    setDistribution.SET_B += secResult.setDistribution.SET_B;
    setDistribution.SET_C += secResult.setDistribution.SET_C;
    totalAdjacentConflicts += secResult.validationResult.adjacentConflicts;
    totalConsecutiveReps += secResult.validationResult.consecutiveRepetitions;
    totalDuplicateSeats += secResult.validationResult.duplicateSeats;
    totalDuplicateStudents += secResult.validationResult.duplicateStudents;
    totalUnallocated += secResult.validationResult.unallocatedStudents;
  }

  const seedUsed = randomSeed;
  const validationResult = {
    valid:
      totalAdjacentConflicts === 0 &&
      totalConsecutiveReps === 0 &&
      totalDuplicateSeats === 0 &&
      totalDuplicateStudents === 0 &&
      totalUnallocated === 0,
    adjacentConflicts: totalAdjacentConflicts,
    consecutiveRepetitions: totalConsecutiveReps,
    duplicateSeats: totalDuplicateSeats,
    duplicateStudents: totalDuplicateStudents,
    unallocatedStudents: totalUnallocated,
    historicalCompliancePct:
      studentSnapshot.length > 0
        ? Math.round(((studentSnapshot.length - totalConsecutiveReps) / studentSnapshot.length) * 100)
        : 100,
  };

  if (allocations.length !== studentSnapshot.length || allocations.length === 0) {
    throw new AppError(
      500,
      'ALLOCATION_MISMATCH',
      `Allocated student count (${allocations.length}) does not match roster count (${studentSnapshot.length}).`
    );
  }

  await tx.allocationVersion.updateMany({
    where: { examinationId, isCurrent: true },
    data: { isCurrent: false },
  });

  const lastVersion = await tx.allocationVersion.findFirst({
    where: { examinationId },
    orderBy: { versionNumber: 'desc' },
  });

  const version = await tx.allocationVersion.create({
    data: {
      examinationId,
      versionNumber: (lastVersion?.versionNumber ?? 0) + 1,
      generatedById,
      randomSeed: seedUsed,
      studentSnapshot: {
        totalStudents: studentSnapshot.length,
        students: studentSnapshot.map((s) => ({
          ...s,
          previousSets: historyListByStudent.get(s.studentId) ?? [],
        })),
      },
      classroomSnapshot: {
        classroomIds,
        totalUsableSeats: seats.length,
        rooms: exam.reservations.map((r) => ({
          id: r.classroomId,
          roomNumber: r.classroom.roomNumber,
          usableCapacity: r.classroom.usableCapacity,
        })),
      },
      setDistribution,
      validationResult: validationResult as unknown as Prisma.InputJsonValue,
      isCurrent: true,
    },
  });

  await tx.seatingAllocation.createMany({
    data: allocations.map((a) => ({
      examinationId,
      allocationVersionId: version.id,
      ...a,
    })),
  });

  await tx.examination.update({
    where: { id: examinationId },
    data: { status: 'PENDING_APPROVAL', publicationConfirmed: false, rejectionReason: null },
  });

  return { version, totalAllocated: allocations.length, setDistribution, validationResult };
}

const recentIdempotencyResults = new Map<string, { examId: string; expiresAt: number }>();

async function computeSeatingOutsideTx(params: {
  cohortId: string;
  subjectId: string;
  startTime: Date;
  sectionIds: string[];
  classroomIds: string[];
  examinationId?: string;
  seed?: string;
}) {
  const { cohortId, subjectId, startTime, sectionIds, classroomIds, examinationId, seed } = params;

  const [mappings, seats, adjacencies, sectionClassroomMap, classrooms] = await Promise.all([
    prisma.facultySubjectMapping.findMany({
      where: {
        cohortId,
        subjectId,
        sectionId: { in: sectionIds },
        isActive: true,
      },
      include: {
        section: { select: { id: true, name: true } },
        rosterMemberships: {
          include: {
            student: { select: { id: true, registrationNumber: true, fullName: true, isActive: true } },
          },
        },
      },
    }),
    prisma.classroomSeat.findMany({
      where: { classroomId: { in: classroomIds }, isDisabled: false },
    }),
    prisma.seatAdjacency.findMany({
      where: { classroomId: { in: classroomIds } },
    }),
    resolveSectionClassroomMap(prisma, sectionIds),
    prisma.classroom.findMany({
      where: { id: { in: classroomIds }, isActive: true },
      select: { id: true, roomNumber: true, usableCapacity: true },
    }),
  ]);

  const seenStudentIds = new Set<string>();
  const studentSnapshot: Array<{
    studentId: string;
    registrationNumber: string;
    fullName: string;
    sectionId: string;
    sectionName: string;
  }> = [];

  for (const m of mappings) {
    for (const rm of m.rosterMemberships) {
      if (!rm.student.isActive) continue;
      if (seenStudentIds.has(rm.studentId)) continue;
      seenStudentIds.add(rm.studentId);
      studentSnapshot.push({
        studentId: rm.studentId,
        registrationNumber: rm.student.registrationNumber,
        fullName: rm.student.fullName,
        sectionId: m.sectionId,
        sectionName: m.section.name,
      });
    }
  }

  if (studentSnapshot.length === 0) {
    throw new AppError(
      422,
      'NO_STUDENTS',
      'No students found in the permanent semester roster for the selected subject and section.'
    );
  }

  const studentIds = studentSnapshot.map((s) => s.studentId);
  const [priorAllocations, currentAllocations] = await Promise.all([
    prisma.seatingAllocation.findMany({
      where: {
        studentId: { in: studentIds },
        allocationVersion: { isCurrent: true },
        examination: {
          subjectId,
          ...(examinationId ? { id: { not: examinationId } } : {}),
          status: { notIn: ['CANCELLED', 'REJECTED', 'DRAFT'] },
        },
      },
      include: {
        examination: {
          select: { id: true, examType: true, examDate: true, startTime: true, status: true },
        },
      },
    }),
    examinationId
      ? prisma.seatingAllocation.findMany({
          where: { examinationId, allocationVersion: { isCurrent: true } },
          select: { studentId: true, seatId: true, questionPaperSet: true },
        })
      : Promise.resolve([]),
  ]);

  const previousArrangement =
    currentAllocations.length > 0
      ? new Map(
          currentAllocations.map((a) => [
            a.studentId,
            { seatId: a.seatId, questionPaperSet: a.questionPaperSet },
          ])
        )
      : undefined;

  const currentExamOrder = startTime.getTime();
  const historyByStudent = new Map<string, StudentHistoryEntry>();
  const historyListByStudent = new Map<
    string,
    Array<{ examType: string; examDate: string; questionPaperSet: QuestionPaperSet }>
  >();

  for (const sId of studentIds) {
    const records = priorAllocations
      .filter((p) => p.studentId === sId)
      .sort(
        (a, b) =>
          new Date(a.examination.startTime).getTime() -
          new Date(b.examination.startTime).getTime()
      );

    const prior = records.filter((r) => new Date(r.examination.startTime).getTime() < currentExamOrder);
    const subsequent = records.filter((r) => new Date(r.examination.startTime).getTime() > currentExamOrder);

    const setCounts: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
    for (const r of prior) setCounts[r.questionPaperSet]++;

    const previousAlloc = prior[prior.length - 1];
    const nextAlloc = subsequent[0];

    historyByStudent.set(sId, {
      previousSet: previousAlloc?.questionPaperSet ?? null,
      nextSet: nextAlloc?.questionPaperSet ?? null,
      setCounts,
      lastSeatId: previousAlloc?.seatId ?? null,
      previousSeatIds: prior.map((r) => r.seatId),
    });

    historyListByStudent.set(
      sId,
      records.map((r) => ({
        examType: r.examination.examType,
        examDate: r.examination.examDate.toISOString(),
        questionPaperSet: r.questionPaperSet,
      }))
    );
  }

  const randomSeed = seed || crypto.randomBytes(16).toString('hex');
  const allocations: ReturnType<typeof computeSeatingAllocation>['allocations'] = [];
  const setDistribution: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
  let totalAdjacentConflicts = 0;
  let totalThreeChairConflicts = 0;
  let totalForbiddenBenchPatterns = 0;
  let totalConsecutiveReps = 0;
  let totalDuplicateSeats = 0;
  let totalDuplicateStudents = 0;
  let totalUnallocated = 0;

  for (const secId of sectionIds) {
    const secStudents = studentSnapshot.filter((s) => s.sectionId === secId);
    if (secStudents.length === 0) continue;

    const permRoom = sectionClassroomMap.get(secId);
    const targetClassroomIds = permRoom ? [permRoom.classroomId] : classroomIds;
    if (permRoom && !classroomIds.includes(permRoom.classroomId)) {
      throw new AppError(
        409,
        'CLASSROOM_MAPPING_MISMATCH',
        `Section ${permRoom.sectionName} must be allocated to its permanent classroom ${permRoom.roomNumber}.`
      );
    }

    const roomSeats = seats.filter((s) => targetClassroomIds.includes(s.classroomId));
    const roomSeatIds = new Set(roomSeats.map((s) => s.id));
    const roomAdj = adjacencies.filter(
      (a) => roomSeatIds.has(a.seatId) && roomSeatIds.has(a.adjacentSeatId)
    );

    if (secStudents.length > roomSeats.length) {
      throw new AppError(
        422,
        'INSUFFICIENT_CAPACITY',
        `Section ${permRoom?.sectionName ?? secId} has ${secStudents.length} students, exceeding classroom ${permRoom?.roomNumber ?? ''} usable capacity (${roomSeats.length}).`
      );
    }

    const secResult = computeSeatingAllocation({
      students: secStudents.map((s) => ({
        studentId: s.studentId,
        sectionId: s.sectionId,
        history: historyByStudent.get(s.studentId),
      })),
      seats: roomSeats,
      adjacencies: roomAdj,
      seed: `${randomSeed}:${secId}`,
      previousArrangement,
    });

    allocations.push(...secResult.allocations);
    setDistribution.SET_A += secResult.setDistribution.SET_A;
    setDistribution.SET_B += secResult.setDistribution.SET_B;
    setDistribution.SET_C += secResult.setDistribution.SET_C;
    totalAdjacentConflicts += secResult.validationResult.adjacentConflicts;
    totalThreeChairConflicts += secResult.validationResult.threeChairConflicts;
    totalForbiddenBenchPatterns += secResult.validationResult.forbiddenBenchPatterns;
    totalConsecutiveReps += secResult.validationResult.consecutiveRepetitions;
    totalDuplicateSeats += secResult.validationResult.duplicateSeats;
    totalDuplicateStudents += secResult.validationResult.duplicateStudents;
    totalUnallocated += secResult.validationResult.unallocatedStudents;
  }

  const validationResult = {
    valid:
      totalAdjacentConflicts === 0 &&
      totalThreeChairConflicts === 0 &&
      totalForbiddenBenchPatterns === 0 &&
      totalConsecutiveReps === 0 &&
      totalDuplicateSeats === 0 &&
      totalDuplicateStudents === 0 &&
      totalUnallocated === 0,
    adjacentConflicts: totalAdjacentConflicts,
    threeChairConflicts: totalThreeChairConflicts,
    forbiddenBenchPatterns: totalForbiddenBenchPatterns,
    consecutiveRepetitions: totalConsecutiveReps,
    duplicateSeats: totalDuplicateSeats,
    duplicateStudents: totalDuplicateStudents,
    unallocatedStudents: totalUnallocated,
    historicalCompliancePct:
      studentSnapshot.length > 0
        ? Math.round(((studentSnapshot.length - totalConsecutiveReps) / studentSnapshot.length) * 100)
        : 100,
  };

  if (allocations.length !== studentSnapshot.length || allocations.length === 0) {
    throw new AppError(
      422,
      'ALLOCATION_MISMATCH',
      `Allocated student count (${allocations.length}) does not match roster count (${studentSnapshot.length}).`
    );
  }

  return {
    randomSeed,
    studentSnapshot,
    historyListByStudent,
    previousArrangement,
    classroomIds,
    totalUsableSeats: seats.length,
    classrooms,
    allocations,
    setDistribution,
    validationResult,
  };
}

export async function createExamination(input: CreateExaminationInput) {
  const start = new Date(input.startTime);
  const end = new Date(input.endTime);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new AppError(400, 'INVALID_TIME_RANGE', 'End time must be after start time.');
  }

  const pubTime = input.publicationTime
    ? new Date(input.publicationTime)
    : new Date(start.getTime() - env.DEFAULT_PUBLICATION_MINUTES * 60 * 1000);
  if (Number.isNaN(pubTime.getTime()) || pubTime >= start) {
    throw new AppError(400, 'INVALID_PUBLICATION_TIME', 'Publication time must be before examination start.');
  }
  const visibilityEndTime = new Date(
    start.getTime() + env.STUDENT_VISIBILITY_MINUTES * 60 * 1000
  );

  // Idempotency key deduplication
  if (input.idempotencyKey) {
    const cached = recentIdempotencyResults.get(input.idempotencyKey);
    if (cached && cached.expiresAt > Date.now()) {
      const existingExam = await prisma.examination.findUnique({
        where: { id: cached.examId },
        include: {
          subject: true,
          cohort: { include: { academicYear: true } },
          sections: { include: { section: true } },
          reservations: { where: { status: 'ACTIVE' }, include: { classroom: true } },
          allocationVersions: { where: { isCurrent: true } },
        },
      });
      if (existingExam) return existingExam;
    }
  }

  // Step 1-3: Batch reads and validation OUTSIDE transaction
  const [cohort, subject, mappings, permMap] = await Promise.all([
    prisma.academicCohort.findUnique({
      where: { id: input.cohortId },
      include: { academicYear: true },
    }),
    prisma.subject.findUnique({ where: { id: input.subjectId } }),
    prisma.facultySubjectMapping.findMany({
      where: {
        cohortId: input.cohortId,
        subjectId: input.subjectId,
        sectionId: { in: input.sectionIds },
        isActive: true,
      },
      include: {
        faculty: { select: { id: true, fullName: true } },
        section: { select: { id: true, name: true } },
        rosterMemberships: {
          include: { student: { select: { id: true, isActive: true } } },
        },
      },
    }),
    resolveSectionClassroomMap(prisma, input.sectionIds),
  ]);

  if (!cohort) throw new AppError(404, 'COHORT_NOT_FOUND', 'Academic cohort not found.');
  if (!subject) throw new AppError(404, 'SUBJECT_NOT_FOUND', 'Subject not found.');

  if (mappings.length !== input.sectionIds.length) {
    throw new AppError(
      422,
      'MISSING_MAPPING',
      'One or more selected sections do not have an active faculty-subject mapping.'
    );
  }

  if (
    input.createdByRole === 'FACULTY' &&
    mappings.some((m) => m.facultyUserId !== input.createdById)
  ) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'You can only create examinations for your own assigned subjects and sections.'
    );
  }

  const activeStudentIds = new Set<string>();
  for (const m of mappings) {
    for (const rm of m.rosterMemberships) {
      if (rm.student.isActive) activeStudentIds.add(rm.studentId);
    }
  }

  if (activeStudentIds.size === 0) {
    throw new AppError(
      422,
      'EMPTY_ROSTER',
      'Cannot create an examination with zero mapped students. Please upload the permanent roster first.'
    );
  }

  // Enforce permanent Section -> Classroom mapping (A1->3010 ... A6->3060)
  const resolvedClassroomIds = [
    ...new Set(
      input.sectionIds
        .map((secId) => permMap.get(secId)?.classroomId ?? input.classroomIds[0])
        .filter(Boolean)
    ),
  ];
  input.classroomIds = resolvedClassroomIds;

  const studentIdList = [...activeStudentIds];
  const [duplicateExam, classrooms, classroomConflicts, overlappingExams] = await Promise.all([
    prisma.examination.findFirst({
      where: {
        cohortId: input.cohortId,
        subjectId: input.subjectId,
        examType: input.examType,
        startTime: start,
        status: { notIn: ['CANCELLED', 'REJECTED'] },
        sections: { some: { sectionId: { in: input.sectionIds } } },
      },
      select: { id: true, title: true },
    }),
    prisma.classroom.findMany({
      where: { id: { in: input.classroomIds }, isActive: true },
    }),
    prisma.classroomReservation.findMany({
      where: {
        classroomId: { in: input.classroomIds },
        status: 'ACTIVE',
        startTime: { lt: end },
        endTime: { gt: start },
        examination: { status: { notIn: ['CANCELLED', 'REJECTED'] } },
      },
      include: {
        classroom: { select: { roomNumber: true } },
        examination: { select: { title: true, startTime: true, endTime: true } },
      },
    }),
    prisma.examination.findMany({
      where: {
        status: { notIn: ['CANCELLED', 'REJECTED'] },
        startTime: { lt: end },
        endTime: { gt: start },
      },
      select: {
        id: true,
        title: true,
        cohortId: true,
        subjectId: true,
        sections: { select: { sectionId: true } },
      },
    }),
  ]);

  if (duplicateExam) {
    throw new AppError(
      409,
      'DUPLICATE_EXAMINATION',
      `An active examination "${duplicateExam.title}" already exists for this subject, unit, section, and start time.`
    );
  }

  if (classrooms.length !== input.classroomIds.length) {
    throw new AppError(400, 'INVALID_CLASSROOM', 'One or more selected classrooms are inactive or not found.');
  }

  const totalCapacity = classrooms.reduce((sum, c) => sum + c.usableCapacity, 0);
  if (totalCapacity < activeStudentIds.size) {
    throw new AppError(
      422,
      'INSUFFICIENT_CAPACITY',
      `Selected classrooms provide ${totalCapacity} usable seats, but ${activeStudentIds.size} mapped students require seating.`
    );
  }

  if (classroomConflicts.length > 0) {
    const c = classroomConflicts[0];
    throw new AppError(
      409,
      'CLASSROOM_CONFLICT',
      `Classroom ${c.classroom.roomNumber} is already reserved for "${c.examination.title}" (${formatIstShort(c.examination.startTime)} – ${formatIstShort(c.examination.endTime)}).`
    );
  }

  if (overlappingExams.length > 0) {
    const overlapExamIds = overlappingExams.map((e) => e.id);
    const facultyIds = [...new Set(mappings.map((m) => m.facultyUserId))];
    const [otherAlloc, overlappingMembership, overlappingFacultyDuty] = await Promise.all([
      prisma.seatingAllocation.findFirst({
        where: {
          examinationId: { in: overlapExamIds },
          studentId: { in: studentIdList },
          allocationVersion: { isCurrent: true },
        },
        select: {
          student: { select: { registrationNumber: true } },
          examination: { select: { title: true } },
        },
      }),
      prisma.rosterMembership.findFirst({
        where: {
          studentId: { in: studentIdList },
          mapping: {
            isActive: true,
            OR: overlappingExams.map((o) => ({
              cohortId: o.cohortId,
              subjectId: o.subjectId,
              sectionId: { in: o.sections.map((s) => s.sectionId) },
            })),
          },
        },
        select: { student: { select: { registrationNumber: true } } },
      }),
      prisma.examinationSection.findFirst({
        where: {
          examinationId: { in: overlapExamIds },
          facultyUserId: { in: facultyIds },
        },
        select: {
          facultyNameSnapshot: true,
          examination: { select: { title: true } },
        },
      }),
    ]);

    if (otherAlloc) {
      throw new AppError(
        409,
        'STUDENT_CONFLICT',
        `Student ${otherAlloc.student.registrationNumber} is already scheduled in "${otherAlloc.examination.title}" during this time window.`
      );
    }
    if (overlappingMembership) {
      throw new AppError(
        409,
        'STUDENT_CONFLICT',
        `Student ${overlappingMembership.student.registrationNumber} already has an overlapping examination scheduled during this time window.`
      );
    }
    if (overlappingFacultyDuty) {
      throw new AppError(
        409,
        'FACULTY_CONFLICT',
        `Faculty ${overlappingFacultyDuty.facultyNameSnapshot} is already assigned to supervise "${overlappingFacultyDuty.examination.title}" during this time window.`
      );
    }
  }

  // Step 4-5: Generate & verify seating OUTSIDE database transaction
  const computedSeating = input.generateSeating
    ? await computeSeatingOutsideTx({
        cohortId: input.cohortId,
        subjectId: input.subjectId,
        startTime: start,
        sectionIds: input.sectionIds,
        classroomIds: input.classroomIds,
      })
    : null;

  const yearLabel = cohort.studentYear.replace('_YEAR', ' Year');
  const semLabel = cohort.semester.replace('_SEMESTER', ' Semester');
  const examLabel =
    String(input.examType) === 'OTHER'
      ? input.customExamType || 'Examination'
      : input.examType.replace('_', ' ');
  const title = `${yearLabel} ${semLabel} — ${subject.name} — ${examLabel} Examination`;

  // Step 6-8: Short atomic transaction to persist exam + allocations
  const createdExam = await prisma.$transaction(
    async (tx) => {
      const concurrentDup = await tx.examination.findFirst({
        where: {
          cohortId: input.cohortId,
          subjectId: input.subjectId,
          examType: input.examType,
          startTime: start,
          status: { notIn: ['CANCELLED', 'REJECTED'] },
          sections: { some: { sectionId: { in: input.sectionIds } } },
        },
        select: { id: true, title: true },
      });
      if (concurrentDup) {
        throw new AppError(
          409,
          'DUPLICATE_EXAMINATION',
          `An active examination "${concurrentDup.title}" already exists for this subject, unit, section, and start time.`
        );
      }

      const concurrentRoomConflict = await tx.classroomReservation.findFirst({
        where: {
          classroomId: { in: input.classroomIds },
          status: 'ACTIVE',
          startTime: { lt: end },
          endTime: { gt: start },
          examination: { status: { notIn: ['CANCELLED', 'REJECTED'] } },
        },
        include: {
          classroom: { select: { roomNumber: true } },
          examination: { select: { title: true } },
        },
      });
      if (concurrentRoomConflict) {
        throw new AppError(
          409,
          'CLASSROOM_CONFLICT',
          `Classroom ${concurrentRoomConflict.classroom.roomNumber} is already reserved for "${concurrentRoomConflict.examination.title}".`
        );
      }

      const exam = await tx.examination.create({
        data: {
          cohortId: input.cohortId,
          subjectId: input.subjectId,
          title,
          examType: input.examType,
          customExamType: input.customExamType,
          examDate: new Date(input.examDate),
          session: input.session,
          startTime: start,
          endTime: end,
          publicationTime: pubTime,
          visibilityEndTime,
          status: computedSeating ? 'PENDING_APPROVAL' : 'DRAFT',
          instructions: input.instructions,
          isTestRecord: Boolean(input.isTestRecord ?? false),
          createdById: input.createdById,
        },
      });

      await tx.examinationSection.createMany({
        data: mappings.map((m) => ({
          examinationId: exam.id,
          sectionId: m.sectionId,
          facultyUserId: m.facultyUserId,
          facultyNameSnapshot: m.faculty.fullName,
          studentCountSnapshot: m.rosterMemberships.filter((rm) => rm.student.isActive).length,
        })),
      });

      await tx.classroomReservation.createMany({
        data: input.classroomIds.map((classroomId) => ({
          examinationId: exam.id,
          classroomId,
          startTime: start,
          endTime: end,
          status: 'ACTIVE',
        })),
      });

      if (computedSeating) {
        const version = await tx.allocationVersion.create({
          data: {
            examinationId: exam.id,
            versionNumber: 1,
            generatedById: input.createdById,
            randomSeed: computedSeating.randomSeed,
            studentSnapshot: {
              totalStudents: computedSeating.studentSnapshot.length,
              students: computedSeating.studentSnapshot.map((s) => ({
                ...s,
                previousSets: computedSeating.historyListByStudent.get(s.studentId) ?? [],
              })),
            },
            classroomSnapshot: {
              classroomIds: computedSeating.classroomIds,
              totalUsableSeats: computedSeating.totalUsableSeats,
              rooms: computedSeating.classrooms,
            },
            setDistribution: computedSeating.setDistribution,
            validationResult: computedSeating.validationResult as unknown as Prisma.InputJsonValue,
            isCurrent: true,
          },
        });

        await tx.seatingAllocation.createMany({
          data: computedSeating.allocations.map((a) => ({
            examinationId: exam.id,
            allocationVersionId: version.id,
            ...a,
          })),
        });
      }

      return tx.examination.findUnique({
        where: { id: exam.id },
        include: {
          subject: true,
          cohort: { include: { academicYear: true } },
          sections: { include: { section: true } },
          reservations: { where: { status: 'ACTIVE' }, include: { classroom: true } },
          allocationVersions: { where: { isCurrent: true } },
        },
      });
    },
    { timeout: 20000 }
  );

  if (input.idempotencyKey && createdExam) {
    recentIdempotencyResults.set(input.idempotencyKey, {
      examId: createdExam.id,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
  }

  return createdExam;
}

const activeRegenerationLocks = new Set<string>();

export async function generateSeatingForExamination(
  examinationId: string,
  generatedById: string,
  seed?: string,
  actorRole?: string
) {
  if (activeRegenerationLocks.has(examinationId)) {
    throw new AppError(
      409,
      'REGENERATION_IN_PROGRESS',
      'Seating generation or regeneration is already in progress for this examination. Please wait.'
    );
  }
  activeRegenerationLocks.add(examinationId);
  try {
    const exam = await prisma.examination.findUnique({
      where: { id: examinationId },
      include: {
        sections: true,
        reservations: { where: { status: 'ACTIVE' } },
      },
    });

    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
    if (
      actorRole === 'FACULTY' &&
      exam.createdById !== generatedById &&
      !exam.sections.some((s) => s.facultyUserId === generatedById)
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You can only generate seating for your own examinations.');
    }
    if (
      ['PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'CANCELLED'].includes(
        exam.status
      )
    ) {
      throw new AppError(
        409,
        'EXAM_LOCKED',
        'Cannot regenerate seating for a scheduled, published, ongoing, completed, or cancelled examination. Withdraw publication first.'
      );
    }

    let computed = await computeSeatingOutsideTx({
      cohortId: exam.cohortId,
      subjectId: exam.subjectId,
      startTime: exam.startTime,
      sectionIds: exam.sections.map((s) => s.sectionId),
      classroomIds: exam.reservations.map((r) => r.classroomId),
      examinationId,
      seed,
    });

    const prevMap = computed.previousArrangement;
    if (prevMap && prevMap.size > 1) {
      const hasAnyDiff = computed.allocations.some((a) => {
        const prev = prevMap.get(a.studentId);
        return !prev || prev.seatId !== a.seatId || prev.questionPaperSet !== a.questionPaperSet;
      });
      if (!hasAnyDiff && !seed) {
        computed = await computeSeatingOutsideTx({
          cohortId: exam.cohortId,
          subjectId: exam.subjectId,
          startTime: exam.startTime,
          sectionIds: exam.sections.map((s) => s.sectionId),
          classroomIds: exam.reservations.map((r) => r.classroomId),
          examinationId,
        });
      }
    }

    let seatsChanged = 0;
    let setsChanged = 0;
    let bothChanged = 0;
    let unavoidableUnchangedSets = 0;
    let benchPatternsChanged = 0;
    if (prevMap && prevMap.size > 0) {
      const prevBySeat = new Map<string, QuestionPaperSet>();
      for (const a of computed.allocations) {
        const prev = prevMap.get(a.studentId);
        if (!prev) continue;
        prevBySeat.set(prev.seatId, prev.questionPaperSet);
        const seatDiff = prev.seatId !== a.seatId;
        const setDiff = prev.questionPaperSet !== a.questionPaperSet;
        if (seatDiff) seatsChanged++;
        if (setDiff) setsChanged++;
        else unavoidableUnchangedSets++;
        if (seatDiff && setDiff) bothChanged++;
      }
      const prevBenchSeq = new Map<string, string[]>();
      const curBenchSeq = new Map<string, string[]>();
      for (const a of [...computed.allocations].sort((x, y) => x.chair - y.chair)) {
        const bKey = `${a.classroomId}:${a.row}:${a.bench}`;
        const curList = curBenchSeq.get(bKey) ?? [];
        curList.push(a.questionPaperSet);
        curBenchSeq.set(bKey, curList);
        const prevSetAtSeat = prevBySeat.get(a.seatId);
        if (prevSetAtSeat) {
          const pList = prevBenchSeq.get(bKey) ?? [];
          pList.push(prevSetAtSeat);
          prevBenchSeq.set(bKey, pList);
        }
      }
      for (const [bKey, curList] of curBenchSeq.entries()) {
        const pList = prevBenchSeq.get(bKey) ?? [];
        if (pList.join(',') !== curList.join(',')) benchPatternsChanged++;
      }
    }

    const totalAllocated = computed.allocations.length;
    const saved = await prisma.$transaction(
      async (tx) => {
        await tx.allocationVersion.updateMany({
          where: { examinationId, isCurrent: true },
          data: { isCurrent: false },
        });

        const lastVersion = await tx.allocationVersion.findFirst({
          where: { examinationId },
          orderBy: { versionNumber: 'desc' },
        });

        const version = await tx.allocationVersion.create({
          data: {
            examinationId,
            versionNumber: (lastVersion?.versionNumber ?? 0) + 1,
            generatedById,
            randomSeed: computed.randomSeed,
            studentSnapshot: {
              totalStudents: computed.studentSnapshot.length,
              students: computed.studentSnapshot.map((s) => ({
                ...s,
                previousSets: computed.historyListByStudent.get(s.studentId) ?? [],
              })),
            },
            classroomSnapshot: {
              classroomIds: computed.classroomIds,
              totalUsableSeats: computed.totalUsableSeats,
              rooms: computed.classrooms,
            },
            setDistribution: computed.setDistribution,
            validationResult: computed.validationResult as unknown as Prisma.InputJsonValue,
            isCurrent: true,
          },
        });

        await tx.seatingAllocation.createMany({
          data: computed.allocations.map((a) => ({
            examinationId,
            allocationVersionId: version.id,
            ...a,
          })),
        });

        await tx.examination.update({
          where: { id: examinationId },
          data: { status: 'PENDING_APPROVAL', publicationConfirmed: false, rejectionReason: null },
        });

        return version;
      },
      { timeout: 20000 }
    );

    const regenerationComparison = {
      isRegeneration: Boolean(prevMap && prevMap.size > 0),
      totalAllocated,
      seatsChanged,
      setsChanged,
      bothChanged,
      benchPatternsChanged,
      unavoidableUnchangedSets,
      seatChangePct: totalAllocated > 0 && prevMap?.size ? Math.round((seatsChanged / totalAllocated) * 100) : 100,
      setChangePct: totalAllocated > 0 && prevMap?.size ? Math.round((setsChanged / totalAllocated) * 100) : 100,
      horizontalConflicts: computed.validationResult.adjacentConflicts,
      verticalConflicts: 0,
      threeChairConflicts: computed.validationResult.threeChairConflicts,
      forbiddenBenchPatterns: computed.validationResult.forbiddenBenchPatterns,
      previousUnitConflicts: computed.validationResult.consecutiveRepetitions,
      mandatoryConflicts:
        computed.validationResult.adjacentConflicts +
        computed.validationResult.threeChairConflicts +
        computed.validationResult.forbiddenBenchPatterns +
        computed.validationResult.consecutiveRepetitions +
        computed.validationResult.duplicateSeats +
        computed.validationResult.duplicateStudents +
        computed.validationResult.unallocatedStudents,
      versionNumber: saved.versionNumber,
      generatedAt: saved.generatedAt.toISOString(),
    };

    return {
      version: saved,
      totalAllocated,
      setDistribution: computed.setDistribution,
      validationResult: computed.validationResult,
      regenerationComparison,
    };
  } finally {
    activeRegenerationLocks.delete(examinationId);
  }
}

export interface ConflictStudentDetail {
  fullName: string;
  registrationNumber: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  questionPaperSet: string;
}

export interface VerificationConflictItem {
  conflictId?: string;
  type: string;
  subject?: string;
  examUnit?: string;
  sectionId?: string;
  sectionName?: string;
  group?: string;
  registrationNumber?: string;
  seatCode?: string;
  roomNumber?: string;
  student1?: ConflictStudentDetail;
  student2?: ConflictStudentDetail;
  message: string;
  explanation?: string;
  recommendedResolution?: string;
}

export async function verifyExaminationAllocation(
  examinationId: string,
  verifiedById: string
) {
  const startedAt = Date.now();
  const exam = await prisma.examination.findUnique({
    where: { id: examinationId },
    include: {
      subject: { select: { name: true, code: true } },
      sections: { include: { section: { select: { id: true, name: true, group: true, defaultClassroomId: true } } } },
      reservations: {
        where: { status: 'ACTIVE' },
        include: { classroom: true },
      },
      allocationVersions: {
        where: { isCurrent: true },
        take: 1,
      },
    },
  });

  if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
  const currentVersion = exam.allocationVersions[0];
  if (!currentVersion) {
    throw new AppError(
      400,
      'NO_ALLOCATIONS',
      'No seating allocation version exists for this examination. Generate seating first.'
    );
  }

  const allocations = await prisma.seatingAllocation.findMany({
    where: { examinationId, allocationVersionId: currentVersion.id },
    include: {
      student: { select: { id: true, registrationNumber: true, fullName: true, isActive: true } },
      section: { select: { id: true, name: true, group: true } },
      seat: {
        select: {
          id: true,
          classroomId: true,
          row: true,
          bench: true,
          chair: true,
          seatCode: true,
          isDisabled: true,
        },
      },
      classroom: { select: { id: true, roomNumber: true, rows: true, benchesPerRow: true, chairsPerBench: true, usableCapacity: true } },
    },
  });

  const sectionIds = exam.sections.map((s) => s.sectionId);
  const mappings = await prisma.facultySubjectMapping.findMany({
    where: {
      cohortId: exam.cohortId,
      subjectId: exam.subjectId,
      sectionId: { in: sectionIds },
      isActive: true,
    },
    include: {
      rosterMemberships: {
        include: {
          student: { select: { id: true, registrationNumber: true, fullName: true, isActive: true } },
        },
      },
    },
  });

  const eligibleMap = new Map<string, { registrationNumber: string; sectionId: string }>();
  for (const m of mappings) {
    for (const rm of m.rosterMemberships) {
      if (rm.student.isActive && !eligibleMap.has(rm.studentId)) {
        eligibleMap.set(rm.studentId, {
          registrationNumber: rm.student.registrationNumber,
          sectionId: m.sectionId,
        });
      }
    }
  }

  const classroomIds = exam.reservations.map((r) => r.classroomId);
  const allSeats = await prisma.classroomSeat.findMany({
    where: { classroomId: { in: classroomIds } },
  });
  const adjacencies = await prisma.seatAdjacency.findMany({
    where: { classroomId: { in: classroomIds } },
  });

  const conflicts: VerificationConflictItem[] = [];
  const seenStudents = new Map<string, number>();
  const seenSeats = new Map<string, number>();
  const seatSetMap = new Map<string, { set: QuestionPaperSet; regNo: string; seatCode: string; roomNumber: string }>();

  let duplicateStudents = 0;
  let duplicateSeats = 0;
  let unexpectedStudents = 0;
  let disabledSeatViolations = 0;
  let invalidCoordinates = 0;
  let invalidSets = 0;
  let mappingViolations = 0;

  for (const a of allocations) {
    const regNo = a.student.registrationNumber;
    const roomNumber = a.classroom.roomNumber;

    const stuCount = (seenStudents.get(a.studentId) ?? 0) + 1;
    seenStudents.set(a.studentId, stuCount);
    if (stuCount > 1) {
      duplicateStudents += 1;
      conflicts.push({
        type: 'DUPLICATE_STUDENT',
        registrationNumber: regNo,
        seatCode: a.seatCode,
        roomNumber,
        message: `Student ${regNo} is allocated more than once in version ${currentVersion.versionNumber}.`,
      });
    }

    const seatCount = (seenSeats.get(a.seatId) ?? 0) + 1;
    seenSeats.set(a.seatId, seatCount);
    if (seatCount > 1) {
      duplicateSeats += 1;
      conflicts.push({
        type: 'DUPLICATE_SEAT',
        registrationNumber: regNo,
        seatCode: a.seatCode,
        roomNumber,
        message: `Seat ${roomNumber} ${a.seatCode} is assigned to multiple students.`,
      });
    }

    const eligible = eligibleMap.get(a.studentId);
    if (!eligible) {
      unexpectedStudents += 1;
      conflicts.push({
        type: 'UNEXPECTED_STUDENT',
        registrationNumber: regNo,
        seatCode: a.seatCode,
        roomNumber,
        message: `Student ${regNo} is not in the active permanent roster for this examination.`,
      });
    } else if (eligible.sectionId !== a.sectionId) {
      mappingViolations += 1;
      conflicts.push({
        type: 'MAPPING_VIOLATION',
        registrationNumber: regNo,
        seatCode: a.seatCode,
        roomNumber,
        message: `Student ${regNo} section mismatch against permanent faculty-subject mapping.`,
      });
    }

    if (a.seat.isDisabled) {
      disabledSeatViolations += 1;
      conflicts.push({
        type: 'DISABLED_SEAT',
        registrationNumber: regNo,
        seatCode: a.seatCode,
        roomNumber,
        message: `Disabled seat ${roomNumber} ${a.seatCode} was assigned to ${regNo}.`,
      });
    }

    if (
      a.row < 1 ||
      a.row > a.classroom.rows ||
      a.bench < 1 ||
      a.bench > a.classroom.benchesPerRow ||
      a.chair < 1 ||
      a.chair > a.classroom.chairsPerBench ||
      !classroomIds.includes(a.classroomId)
    ) {
      invalidCoordinates += 1;
      conflicts.push({
        type: 'INVALID_COORDINATES',
        registrationNumber: regNo,
        seatCode: a.seatCode,
        roomNumber,
        message: `Invalid seat coordinates ${a.seatCode} in classroom ${roomNumber}.`,
      });
    }

    if (!['SET_A', 'SET_B', 'SET_C'].includes(a.questionPaperSet)) {
      invalidSets += 1;
      conflicts.push({
        type: 'INVALID_SET',
        registrationNumber: regNo,
        seatCode: a.seatCode,
        roomNumber,
        message: `Invalid question paper set ${a.questionPaperSet} for ${regNo}.`,
      });
    }

    seatSetMap.set(a.seatId, {
      set: a.questionPaperSet,
      regNo,
      seatCode: a.seatCode,
      roomNumber,
    });
  }

  let missingStudents = 0;
  for (const [stuId, info] of eligibleMap.entries()) {
    if (!seenStudents.has(stuId)) {
      missingStudents += 1;
      conflicts.push({
        type: 'MISSING_STUDENT',
        registrationNumber: info.registrationNumber,
        message: `Eligible student ${info.registrationNumber} is missing from the seating allocation.`,
      });
    }
  }

  // Adjacency checks (horizontal left/right & vertical front/behind, deduplicated per seat pair)
  let horizontalConflicts = 0;
  let verticalConflicts = 0;
  let frontConflicts = 0;
  let behindConflicts = 0;
  const checkedPairs = new Set<string>();
  const allocBySeatId = new Map(allocations.map((a) => [a.seatId, a]));

  for (const edge of adjacencies) {
    const pairKey = [edge.seatId, edge.adjacentSeatId].sort().join(':');
    if (checkedPairs.has(pairKey)) continue;
    checkedPairs.add(pairKey);

    const a1 = allocBySeatId.get(edge.seatId);
    const a2 = allocBySeatId.get(edge.adjacentSeatId);
    if (a1 && a2 && a1.questionPaperSet === a2.questionPaperSet) {
      if (edge.adjacencyType === 'VERTICAL') {
        verticalConflicts += 1;
        frontConflicts += 1;
        behindConflicts += 1;
      } else {
        horizontalConflicts += 1;
      }
      conflicts.push({
        type: `ADJACENT_${edge.adjacencyType}_CONFLICT`,
        registrationNumber: `${a1.student.registrationNumber} / ${a2.student.registrationNumber}`,
        seatCode: `${a1.seatCode} <-> ${a2.seatCode}`,
        roomNumber: a1.classroom.roomNumber,
        message: `Adjacent seats ${a1.seatCode} (${a1.student.registrationNumber}) and ${a2.seatCode} (${a2.student.registrationNumber}) share ${a1.questionPaperSet}.`,
      });
    }
  }

  // Physical coordinate fallback check in case any SeatAdjacency edge was missing
  for (let i = 0; i < allocations.length; i++) {
    for (let j = i + 1; j < allocations.length; j++) {
      const a1 = allocations[i];
      const a2 = allocations[j];
      if (a1.classroomId !== a2.classroomId) continue;
      const isHorizontal =
        a1.row === a2.row && a1.bench === a2.bench && Math.abs(a1.chair - a2.chair) === 1;
      const isVertical =
        Math.abs(a1.row - a2.row) === 1 && a1.bench === a2.bench && a1.chair === a2.chair;
      if (!isHorizontal && !isVertical) continue;

      const pairKey = [a1.seatId, a2.seatId].sort().join(':');
      if (checkedPairs.has(pairKey)) continue;
      checkedPairs.add(pairKey);

      if (a1.questionPaperSet === a2.questionPaperSet) {
        if (isVertical) {
          verticalConflicts += 1;
          frontConflicts += 1;
          behindConflicts += 1;
        } else {
          horizontalConflicts += 1;
        }
        conflicts.push({
          type: isVertical ? 'ADJACENT_VERTICAL_CONFLICT' : 'ADJACENT_HORIZONTAL_CONFLICT',
          registrationNumber: `${a1.student.registrationNumber} / ${a2.student.registrationNumber}`,
          seatCode: `${a1.seatCode} <-> ${a2.seatCode}`,
          roomNumber: a1.classroom.roomNumber,
          message: `Physically adjacent seats ${a1.seatCode} (${a1.student.registrationNumber}) and ${a2.seatCode} (${a2.student.registrationNumber}) share ${a1.questionPaperSet}.`,
        });
      }
    }
  }

  // Historical set & seat checks from prior finalized examinations of the same subject
  const allocatedStudentIds = [...seenStudents.keys()];
  const priorAllocations =
    allocatedStudentIds.length > 0
      ? await prisma.seatingAllocation.findMany({
          where: {
            studentId: { in: allocatedStudentIds },
            allocationVersion: { isCurrent: true },
            examination: {
              subjectId: exam.subjectId,
              id: { not: examinationId },
              status: { notIn: ['CANCELLED', 'REJECTED', 'DRAFT'] },
            },
          },
          include: {
            examination: { select: { startTime: true } },
          },
        })
      : [];

  const currentExamOrder = new Date(exam.startTime).getTime();
  let consecutiveSetRepetitions = 0;
  let unitUniquenessViolations = 0;
  let previousSeatRepetitions = 0;

  for (const a of allocations) {
    const records = priorAllocations
      .filter((p) => p.studentId === a.studentId)
      .sort((x, y) => new Date(x.examination.startTime).getTime() - new Date(y.examination.startTime).getTime());
    const prior = records.filter((r) => new Date(r.examination.startTime).getTime() < currentExamOrder);
    const subsequent = records.filter((r) => new Date(r.examination.startTime).getTime() > currentExamOrder);

    const setCounts: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
    for (const r of prior) setCounts[r.questionPaperSet] += 1;

    const hist: StudentHistoryEntry = {
      previousSet: prior[prior.length - 1]?.questionPaperSet ?? null,
      nextSet: subsequent[0]?.questionPaperSet ?? null,
      setCounts,
      lastSeatId: prior[prior.length - 1]?.seatId ?? null,
      previousSeatIds: prior.map((r) => r.seatId),
    };

    if (
      (hist.previousSet && a.questionPaperSet === hist.previousSet) ||
      (hist.nextSet && a.questionPaperSet === hist.nextSet)
    ) {
      consecutiveSetRepetitions += 1;
      conflicts.push({
        type: 'CONSECUTIVE_SET_REPETITION',
        registrationNumber: a.student.registrationNumber,
        seatCode: a.seatCode,
        roomNumber: a.classroom.roomNumber,
        message: `Student ${a.student.registrationNumber} repeated ${a.questionPaperSet} from an adjacent unit.`,
      });
    } else {
      const allowed = getAllowedSetsForStudent(hist);
      if (allowed.length > 0 && !allowed.includes(a.questionPaperSet)) {
        unitUniquenessViolations += 1;
        conflicts.push({
          type: 'UNIT_UNIQUENESS_VIOLATION',
          registrationNumber: a.student.registrationNumber,
          seatCode: a.seatCode,
          roomNumber: a.classroom.roomNumber,
          message: `Student ${a.student.registrationNumber} was assigned ${a.questionPaperSet} while unused sets (${allowed.join(', ')}) were still available.`,
        });
      }
    }

    if (hist.previousSeatIds?.includes(a.seatId)) {
      previousSeatRepetitions += 1;
    }
  }

  // Classroom & student scheduling conflicts
  const classroomConflicts = await prisma.classroomReservation.count({
    where: {
      classroomId: { in: classroomIds },
      examinationId: { not: examinationId },
      status: 'ACTIVE',
      startTime: { lt: exam.endTime },
      endTime: { gt: exam.startTime },
      examination: { status: { notIn: ['CANCELLED', 'REJECTED'] } },
    },
  });
  if (classroomConflicts > 0) {
    conflicts.push({
      type: 'CLASSROOM_CONFLICT',
      message: `${classroomConflicts} classroom reservation overlap(s) detected for this examination window.`,
    });
  }

  const studentScheduleConflicts =
    allocatedStudentIds.length > 0
      ? await prisma.seatingAllocation.count({
          where: {
            studentId: { in: allocatedStudentIds },
            examinationId: { not: examinationId },
            allocationVersion: { isCurrent: true },
            examination: {
              status: { notIn: ['CANCELLED', 'REJECTED'] },
              startTime: { lt: exam.endTime },
              endTime: { gt: exam.startTime },
            },
          },
        })
      : 0;
  if (studentScheduleConflicts > 0) {
    conflicts.push({
      type: 'STUDENT_SCHEDULE_CONFLICT',
      message: `${studentScheduleConflicts} student(s) have overlapping examinations during this time window.`,
    });
  }

  const totalAvailableSeats = allSeats.filter((s) => !s.isDisabled).length;
  const capacityViolations = allocations.length > totalAvailableSeats ? 1 : 0;
  if (capacityViolations > 0) {
    conflicts.push({
      type: 'CAPACITY_VIOLATION',
      message: `Allocated students (${allocations.length}) exceed usable seats (${totalAvailableSeats}).`,
    });
  }

  const benchRuleCheck = inspectBenchRules(allocations);
  for (const issue of benchRuleCheck.issues) {
    const roomNo = allocations.find((a) => a.classroomId === issue.classroomId)?.classroom.roomNumber ?? '';
    conflicts.push({
      type: issue.type,
      roomNumber: roomNo,
      seatCode: issue.seatCodes.join(', '),
      message: issue.message,
      explanation: issue.message,
      recommendedResolution:
        'Regenerate seating so every 3 consecutive chairs have distinct sets and only allowed 5-chair bench patterns are used.',
    });
  }

  const totalMandatoryConflicts =
    duplicateStudents +
    duplicateSeats +
    missingStudents +
    unexpectedStudents +
    disabledSeatViolations +
    invalidCoordinates +
    capacityViolations +
    horizontalConflicts +
    verticalConflicts +
    benchRuleCheck.threeChairConflicts +
    benchRuleCheck.forbiddenBenchPatterns +
    consecutiveSetRepetitions +
    unitUniquenessViolations +
    invalidSets +
    classroomConflicts +
    studentScheduleConflicts +
    mappingViolations;

  const setDistribution: Record<QuestionPaperSet, number> = {
    SET_A: allocations.filter((a) => a.questionPaperSet === 'SET_A').length,
    SET_B: allocations.filter((a) => a.questionPaperSet === 'SET_B').length,
    SET_C: allocations.filter((a) => a.questionPaperSet === 'SET_C').length,
  };

  const subjectLabel = `${exam.subject.name} (${exam.subject.code})`;
  const examUnitLabel = exam.examType.replace(/_/g, ' ');
  const sectionById = new Map(exam.sections.map((s) => [s.sectionId, s]));

  const enrichedConflicts = conflicts.slice(0, 50).map((c, idx) => {
    const matchedAlloc = allocations.find(
      (a) =>
        (c.seatCode && (a.seatCode === c.seatCode || c.seatCode.startsWith(`${a.seatCode} `))) ||
        (c.registrationNumber && c.registrationNumber.includes(a.student.registrationNumber))
    );
    const secMeta = matchedAlloc ? sectionById.get(matchedAlloc.sectionId) : exam.sections[0];
    return {
      ...c,
      conflictId: `CONF-${String(idx + 1).padStart(3, '0')}`,
      subject: subjectLabel,
      examUnit: examUnitLabel,
      sectionId: matchedAlloc?.sectionId ?? secMeta?.sectionId,
      sectionName: matchedAlloc?.section?.name ?? secMeta?.section?.name,
      group: matchedAlloc?.section?.group ?? secMeta?.section?.group,
      explanation: c.explanation || c.message,
      recommendedResolution:
        c.recommendedResolution ||
        (c.type.includes('ADJACENT')
          ? 'Regenerate the affected section so adjacent seats receive distinct question paper sets.'
          : c.type.includes('CLASSROOM')
            ? 'Adjust the examination time window or assign a non-overlapping classroom.'
            : 'Regenerate seating and re-run independent verification.'),
    };
  });

  const sectionSummaries = exam.sections.map((sec) => {
    const secAllocs = allocations.filter((a) => a.sectionId === sec.sectionId);
    const secExpected = [...eligibleMap.values()].filter((e) => e.sectionId === sec.sectionId).length;
    const secRooms = [...new Set(secAllocs.map((a) => a.classroom.roomNumber))];
    const secConfs = enrichedConflicts.filter((c) => c.sectionId === sec.sectionId);
    const expectedClassroomId = sec.section.defaultClassroomId;
    const incorrectClassroomCount = expectedClassroomId
      ? secAllocs.filter((a) => a.classroomId !== expectedClassroomId).length
      : 0;
    const secRoomSeats = expectedClassroomId
      ? allSeats.filter((s) => s.classroomId === expectedClassroomId)
      : allSeats.filter((s) => secAllocs.some((a) => a.classroomId === s.classroomId));
    const totalPhysicalChairs = secRoomSeats.length;
    const blockedChairs = secRoomSeats.filter((s) => s.isDisabled).length;
    const totalUsableChairs = totalPhysicalChairs - blockedChairs;
    const occupiedChairs = secAllocs.length;
    const emptyUsableChairs = Math.max(0, totalUsableChairs - occupiedChairs);

    return {
      sectionId: sec.sectionId,
      sectionName: sec.section.name,
      group: sec.section.group,
      facultyName: sec.facultyNameSnapshot,
      roomNumbers: secRooms,
      expectedStudents: secExpected,
      allocatedStudents: secAllocs.length,
      missingStudents: Math.max(0, secExpected - secAllocs.length),
      totalPhysicalChairs,
      totalUsableChairs,
      occupiedChairs,
      emptyUsableChairs,
      blockedChairs,
      incorrectClassroomAllocations: incorrectClassroomCount,
      conflictCount: secConfs.length + incorrectClassroomCount,
      setDistribution: {
        SET_A: secAllocs.filter((a) => a.questionPaperSet === 'SET_A').length,
        SET_B: secAllocs.filter((a) => a.questionPaperSet === 'SET_B').length,
        SET_C: secAllocs.filter((a) => a.questionPaperSet === 'SET_C').length,
      },
      verified: secConfs.length === 0 && incorrectClassroomCount === 0 && secAllocs.length === secExpected,
    };
  });

  const verifiedAt = new Date().toISOString();
  const report = {
    verified: totalMandatoryConflicts === 0,
    valid: totalMandatoryConflicts === 0,
    overallStatus: totalMandatoryConflicts === 0 ? 'VERIFIED' : 'FAILED',
    versionNumber: currentVersion.versionNumber,
    verifiedAt,
    verifiedById,
    verificationDurationMs: Date.now() - startedAt,
    totalEligibleStudents: eligibleMap.size,
    totalAllocatedStudents: allocations.length,
    totalAvailableSeats,
    totalUnusedSeats: Math.max(0, totalAvailableSeats - allocations.length),
    totalMandatoryConflicts,
    adjacentConflicts: horizontalConflicts + verticalConflicts,
    horizontalConflicts,
    verticalConflicts,
    threeChairConflicts: benchRuleCheck.threeChairConflicts,
    forbiddenBenchPatterns: benchRuleCheck.forbiddenBenchPatterns,
    frontConflicts,
    behindConflicts,
    historicalSetConflicts: consecutiveSetRepetitions + unitUniquenessViolations,
    consecutiveRepetitions: consecutiveSetRepetitions,
    unitUniquenessViolations,
    duplicateStudents,
    duplicateSeats,
    disabledSeatViolations,
    missingStudents,
    unexpectedStudents,
    invalidCoordinates,
    capacityViolations,
    invalidSets,
    classroomConflicts,
    studentScheduleConflicts,
    mappingViolations,
    previousSeatRepetitions,
    setDistribution,
    sectionSummaries,
    conflicts: enrichedConflicts,
  };

  await prisma.allocationVersion.update({
    where: { id: currentVersion.id },
    data: { validationResult: report as unknown as Prisma.InputJsonValue },
  });

  if (
    totalMandatoryConflicts === 0 &&
    ['DRAFT', 'ALLOCATED', 'PENDING_APPROVAL', 'RETURNED_FOR_CORRECTION'].includes(exam.status)
  ) {
    await prisma.examination.update({
      where: { id: examinationId },
      data: { status: 'VERIFIED' },
    });
  }

  return report;
}

export async function regenerateSectionSeating(
  examinationId: string,
  sectionId: string,
  generatedById: string,
  actorRole?: string
) {
  return prisma.$transaction(
    async (tx) => {
      const exam = await tx.examination.findUnique({
        where: { id: examinationId },
        include: {
          sections: true,
          reservations: { where: { status: 'ACTIVE' }, include: { classroom: true } },
          allocationVersions: { where: { isCurrent: true }, take: 1 },
        },
      });
      if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
      if (
        ['PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'CANCELLED'].includes(
          exam.status
        )
      ) {
        throw new AppError(
          409,
          'EXAM_LOCKED',
          'Cannot regenerate section seating after publication or completion.'
        );
      }
      if (
        actorRole === 'FACULTY' &&
        !exam.sections.some((s) => s.sectionId === sectionId && s.facultyUserId === generatedById)
      ) {
        throw new AppError(403, 'FORBIDDEN', 'You can only regenerate your assigned section.');
      }

      const currentVersion = exam.allocationVersions[0];
      if (!currentVersion) {
        return generateSeatingInTx(tx, examinationId, generatedById, undefined, actorRole);
      }

      const existingAllocs = await tx.seatingAllocation.findMany({
        where: { examinationId, allocationVersionId: currentVersion.id },
      });
      const otherAllocs = existingAllocs.filter((a) => a.sectionId !== sectionId);
      const targetPrevAllocs = existingAllocs.filter((a) => a.sectionId === sectionId);
      const occupiedSeatIds = new Set(otherAllocs.map((a) => a.seatId));

      // Retrieve latest permanent roster for the target section
      const mappings = await tx.facultySubjectMapping.findMany({
        where: { cohortId: exam.cohortId, subjectId: exam.subjectId, sectionId, isActive: true },
        include: {
          rosterMemberships: {
            include: { student: { select: { id: true, isActive: true } } },
          },
        },
      });
      const targetStudentIds = [
        ...new Set(
          mappings.flatMap((m) =>
            m.rosterMemberships.filter((rm) => rm.student.isActive).map((rm) => rm.studentId)
          )
        ),
      ];
      if (targetStudentIds.length === 0) {
        throw new AppError(422, 'EMPTY_ROSTER', 'No active students found in the selected section roster.');
      }

      const secPermMap = await resolveSectionClassroomMap(tx, [sectionId]);
      const permRoom = secPermMap.get(sectionId);
      const classroomIds = permRoom ? [permRoom.classroomId] : exam.reservations.map((r) => r.classroomId);
      const freeSeats = await tx.classroomSeat.findMany({
        where: {
          classroomId: { in: classroomIds },
          isDisabled: false,
          id: { notIn: [...occupiedSeatIds] },
        },
      });
      if (targetStudentIds.length > freeSeats.length) {
        throw new AppError(
          409,
          'INSUFFICIENT_CAPACITY',
          `Section ${permRoom?.sectionName ?? sectionId} has ${targetStudentIds.length} students, exceeding classroom ${permRoom?.roomNumber ?? ''} usable capacity (${freeSeats.length}).`
        );
      }
      const freeSeatIds = new Set(freeSeats.map((s) => s.id));
      const adjacencies = await tx.seatAdjacency.findMany({
        where: {
          classroomId: { in: classroomIds },
          seatId: { in: [...freeSeatIds] },
          adjacentSeatId: { in: [...freeSeatIds] },
        },
      });

      const priorAllocs = await tx.seatingAllocation.findMany({
        where: {
          studentId: { in: targetStudentIds },
          allocationVersion: { isCurrent: true },
          examination: {
            subjectId: exam.subjectId,
            id: { not: examinationId },
            status: { notIn: ['CANCELLED', 'REJECTED', 'DRAFT'] },
          },
        },
        include: { examination: { select: { startTime: true } } },
      });

      const currentExamOrder = new Date(exam.startTime).getTime();
      const historyByStudent = new Map<string, StudentHistoryEntry>();
      for (const sId of targetStudentIds) {
        const recs = priorAllocs
          .filter((p) => p.studentId === sId)
          .sort((a, b) => a.examination.startTime.getTime() - b.examination.startTime.getTime());
        const prior = recs.filter((r) => r.examination.startTime.getTime() < currentExamOrder);
        const sub = recs.filter((r) => r.examination.startTime.getTime() > currentExamOrder);
        const setCounts: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
        for (const r of prior) setCounts[r.questionPaperSet] += 1;
        historyByStudent.set(sId, {
          previousSet: prior[prior.length - 1]?.questionPaperSet ?? null,
          nextSet: sub[0]?.questionPaperSet ?? null,
          setCounts,
          lastSeatId: prior[prior.length - 1]?.seatId ?? null,
          previousSeatIds: prior.map((r) => r.seatId),
        });
      }

      const prevArr = new Map(
        targetPrevAllocs.map((a) => [a.studentId, { seatId: a.seatId, questionPaperSet: a.questionPaperSet }])
      );
      const randomSeed = crypto.randomBytes(16).toString('hex');
      const { allocations: newSectionAllocs, seedUsed } = computeSeatingAllocation({
        students: targetStudentIds.map((studentId) => ({
          studentId,
          sectionId,
          history: historyByStudent.get(studentId),
        })),
        seats: freeSeats,
        adjacencies,
        seed: randomSeed,
        previousArrangement: prevArr,
      });

      await tx.allocationVersion.updateMany({
        where: { examinationId, isCurrent: true },
        data: { isCurrent: false },
      });

      const lastVersion = await tx.allocationVersion.findFirst({
        where: { examinationId },
        orderBy: { versionNumber: 'desc' },
      });

      const combined = [
        ...otherAllocs.map((a) => ({
          studentId: a.studentId,
          sectionId: a.sectionId,
          classroomId: a.classroomId,
          seatId: a.seatId,
          row: a.row,
          bench: a.bench,
          chair: a.chair,
          seatCode: a.seatCode,
          questionPaperSet: a.questionPaperSet,
        })),
        ...newSectionAllocs,
      ];

      const setDistribution: Record<QuestionPaperSet, number> = {
        SET_A: combined.filter((a) => a.questionPaperSet === 'SET_A').length,
        SET_B: combined.filter((a) => a.questionPaperSet === 'SET_B').length,
        SET_C: combined.filter((a) => a.questionPaperSet === 'SET_C').length,
      };

      const version = await tx.allocationVersion.create({
        data: {
          examinationId,
          versionNumber: (lastVersion?.versionNumber ?? 0) + 1,
          generatedById,
          randomSeed: seedUsed,
          studentSnapshot: currentVersion.studentSnapshot as Prisma.InputJsonValue,
          classroomSnapshot: currentVersion.classroomSnapshot as Prisma.InputJsonValue,
          setDistribution,
          validationResult: { verified: false, valid: true } as unknown as Prisma.InputJsonValue,
          isCurrent: true,
        },
      });

      await tx.seatingAllocation.createMany({
        data: combined.map((a) => ({
          examinationId,
          allocationVersionId: version.id,
          ...a,
        })),
      });

      await tx.examination.update({
        where: { id: examinationId },
        data: { status: 'PENDING_APPROVAL', publicationConfirmed: false, rejectionReason: null },
      });

      return { version, totalAllocated: combined.length, setDistribution };
    },
    { timeout: 60000 }
  );
}
