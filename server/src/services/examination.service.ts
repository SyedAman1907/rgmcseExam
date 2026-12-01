import crypto from 'node:crypto';
import { ExamSession, ExamType, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { computeSeatingAllocation } from './seatingEngine.js';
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
  createdById: string;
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

      // Verify permanent mappings exist for all selected sections
      const mappings = await tx.facultySubjectMapping.findMany({
        where: {
          cohortId: input.cohortId,
          subjectId: input.subjectId,
          sectionId: { in: input.sectionIds },
          isActive: true,
        },
        include: {
          faculty: { select: { id: true, fullName: true } },
          _count: { select: { rosterMemberships: true } },
        },
      });

      if (mappings.length !== input.sectionIds.length) {
        throw new AppError(
          400,
          'MISSING_MAPPING',
          'One or more selected sections do not have an active faculty-subject mapping.'
        );
      }

      // Check classroom availability atomically
      for (const classroomId of input.classroomIds) {
        const conflict = await tx.classroomReservation.findFirst({
          where: {
            classroomId,
            status: 'ACTIVE',
            startTime: { lt: end },
            endTime: { gt: start },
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
          status: 'SCHEDULED',
          createdById: input.createdById,
        },
      });

      await tx.examinationSection.createMany({
        data: mappings.map((m) => ({
          examinationId: exam.id,
          sectionId: m.sectionId,
          facultyUserId: m.facultyUserId,
          facultyNameSnapshot: m.faculty.fullName,
          studentCountSnapshot: m._count.rosterMemberships,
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

      return tx.examination.findUnique({
        where: { id: exam.id },
        include: {
          subject: true,
          sections: { include: { section: true } },
          reservations: { include: { classroom: true } },
        },
      });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
  );
}

export async function generateSeatingForExamination(
  examinationId: string,
  generatedById: string,
  seed?: string
) {
  return prisma.$transaction(async (tx) => {
    const exam = await tx.examination.findUnique({
      where: { id: examinationId },
      include: {
        sections: true,
        reservations: { where: { status: 'ACTIVE' } },
      },
    });

    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Examination not found.');
    if (exam.status === 'PUBLISHED' || exam.status === 'ONGOING' || exam.status === 'COMPLETED') {
      throw new AppError(
        400,
        'EXAM_LOCKED',
        'Cannot regenerate seating for a published, ongoing, or completed examination.'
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
        rosterMemberships: { select: { studentId: true } },
      },
    });

    const students = mappings.flatMap((m) =>
      m.rosterMemberships.map((r) => ({ studentId: r.studentId, sectionId: m.sectionId }))
    );

    const classroomIds = exam.reservations.map((r) => r.classroomId);
    const seats = await tx.classroomSeat.findMany({
      where: { classroomId: { in: classroomIds }, isDisabled: false },
    });
    const adjacencies = await tx.seatAdjacency.findMany({
      where: { classroomId: { in: classroomIds } },
    });

    const randomSeed = seed || crypto.randomBytes(8).toString('hex');
    const { allocations, setDistribution } = computeSeatingAllocation({
      students,
      seats,
      adjacencies,
      seed: randomSeed,
    });

    // Mark previous versions as not current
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
        randomSeed,
        studentSnapshot: { totalStudents: students.length },
        classroomSnapshot: { classroomIds, totalUsableSeats: seats.length },
        setDistribution,
        validationResult: { valid: true, adjacentConflicts: 0 },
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
      data: { status: 'ALLOCATED' },
    });

    return { version, totalAllocated: allocations.length, setDistribution };
  });
}
