import crypto from 'node:crypto';
import { ExamSession, ExamType, Prisma, QuestionPaperSet } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { computeSeatingAllocation, StudentHistoryEntry } from './seatingEngine.js';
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
  createdById: string;
  createdByRole?: string;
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
    ['APPROVED', 'VERIFIED', 'PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'CANCELLED'].includes(
      exam.status
    )
  ) {
    throw new AppError(
      400,
      'EXAM_LOCKED',
      'Cannot regenerate seating after administrator approval, publication, or cancellation.'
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

  // Batched query for student-wise historical set assignments for the SAME subject (excluding cancelled/rejected/superseded)
  const studentIds = studentSnapshot.map((s) => s.studentId);
  const priorAllocations = await tx.seatingAllocation.findMany({
    where: {
      studentId: { in: studentIds },
      allocationVersion: { isCurrent: true },
      examination: {
        subjectId: exam.subjectId,
        id: { not: examinationId },
        status: { notIn: ['CANCELLED', 'REJECTED'] },
      },
    },
    include: {
      examination: {
        select: { id: true, examType: true, examDate: true, startTime: true, status: true },
      },
    },
  });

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
  const { allocations, setDistribution, validationResult, seedUsed } = computeSeatingAllocation({
    students: studentSnapshot.map((s) => ({
      studentId: s.studentId,
      sectionId: s.sectionId,
      history: historyByStudent.get(s.studentId),
    })),
    seats,
    adjacencies,
    seed: randomSeed,
  });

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
    data: { status: 'PENDING_REVIEW', rejectionReason: null },
  });

  return { version, totalAllocated: allocations.length, setDistribution, validationResult };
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

  return prisma.$transaction(
    async (tx) => {
      const cohort = await tx.academicCohort.findUnique({
        where: { id: input.cohortId },
        include: { academicYear: true },
      });
      if (!cohort) throw new AppError(404, 'COHORT_NOT_FOUND', 'Academic cohort not found.');

      const subject = await tx.subject.findUnique({ where: { id: input.subjectId } });
      if (!subject) throw new AppError(404, 'SUBJECT_NOT_FOUND', 'Subject not found.');

      const mappings = await tx.facultySubjectMapping.findMany({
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
      });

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

      // Idempotency guard against duplicate submissions
      const duplicateExam = await tx.examination.findFirst({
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
      if (duplicateExam) {
        throw new AppError(
          409,
          'DUPLICATE_EXAMINATION',
          `An active examination "${duplicateExam.title}" already exists for this subject, unit, section, and start time.`
        );
      }

      // Check classroom availability atomically
      const classrooms = await tx.classroom.findMany({
        where: { id: { in: input.classroomIds }, isActive: true },
      });
      if (classrooms.length !== input.classroomIds.length) {
        throw new AppError(400, 'INVALID_CLASSROOM', 'One or more selected classrooms are inactive or not found.');
      }

      const totalCapacity = classrooms.reduce((sum, c) => sum + c.usableCapacity, 0);
      if (totalCapacity < activeStudentIds.size) {
        throw new AppError(
          400,
          'INSUFFICIENT_CAPACITY',
          `Selected classrooms provide ${totalCapacity} usable seats, but ${activeStudentIds.size} mapped students require seating.`
        );
      }

      for (const classroomId of input.classroomIds) {
        const conflict = await tx.classroomReservation.findFirst({
          where: {
            classroomId,
            status: 'ACTIVE',
            startTime: { lt: end },
            endTime: { gt: start },
            examination: {
              status: { notIn: ['CANCELLED', 'REJECTED'] },
            },
          },
          include: {
            classroom: { select: { roomNumber: true } },
            examination: { select: { title: true } },
          },
        });
        if (conflict) {
          throw new AppError(
            409,
            'CLASSROOM_CONFLICT',
            `Classroom ${conflict.classroom.roomNumber} is already reserved for "${conflict.examination.title}".`
          );
        }
      }

      // Check student scheduling conflicts across overlapping active examinations
      const studentIdList = [...activeStudentIds];
      const overlappingExams = await tx.examination.findMany({
        where: {
          status: { notIn: ['CANCELLED', 'REJECTED'] },
          startTime: { lt: end },
          endTime: { gt: start },
        },
        include: {
          sections: { select: { sectionId: true } },
        },
      });

      for (const other of overlappingExams) {
        const otherAlloc = await tx.seatingAllocation.findFirst({
          where: {
            examinationId: other.id,
            studentId: { in: studentIdList },
            allocationVersion: { isCurrent: true },
          },
          select: { student: { select: { registrationNumber: true } } },
        });
        if (otherAlloc) {
          throw new AppError(
            409,
            'STUDENT_CONFLICT',
            `Student ${otherAlloc.student.registrationNumber} is already scheduled in "${other.title}" during this time window.`
          );
        }
        const otherSectionIds = other.sections.map((s) => s.sectionId);
        const overlappingMembership = await tx.rosterMembership.findFirst({
          where: {
            studentId: { in: studentIdList },
            mapping: {
              cohortId: other.cohortId,
              subjectId: other.subjectId,
              sectionId: { in: otherSectionIds },
              isActive: true,
            },
          },
          select: { student: { select: { registrationNumber: true } } },
        });
        if (overlappingMembership) {
          throw new AppError(
            409,
            'STUDENT_CONFLICT',
            `Student ${overlappingMembership.student.registrationNumber} already has "${other.title}" scheduled during this time window.`
          );
        }
      }

      const yearLabel = cohort.studentYear.replace('_YEAR', ' Year');
      const semLabel = cohort.semester.replace('_SEMESTER', ' Semester');
      const examLabel =
        String(input.examType) === 'OTHER'
          ? input.customExamType || 'Examination'
          : input.examType.replace('_', ' ');
      const title = `${yearLabel} ${semLabel} — ${subject.name} — ${examLabel} Examination`;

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
          status: 'DRAFT',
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

      if (input.generateSeating) {
        await generateSeatingInTx(tx, exam.id, input.createdById, undefined, input.createdByRole);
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
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60000 }
  );
}

export async function generateSeatingForExamination(
  examinationId: string,
  generatedById: string,
  seed?: string,
  actorRole?: string
) {
  return prisma.$transaction(
    (tx) => generateSeatingInTx(tx, examinationId, generatedById, seed, actorRole),
    { timeout: 60000 }
  );
}
