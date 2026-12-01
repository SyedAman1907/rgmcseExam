import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

export interface CreateClassroomInput {
  name: string;
  roomNumber: string;
  block?: string;
  floor?: string;
  rows: number;
  benchesPerRow: number;
  chairsPerBench: number;
  aisleConfig?: Record<string, unknown>;
  disabledSeatCodes?: string[];
}

export async function createClassroomWithSeats(input: CreateClassroomInput) {
  const totalCapacity = input.rows * input.benchesPerRow * input.chairsPerBench;
  const disabledSet = new Set(input.disabledSeatCodes ?? []);

  return prisma.$transaction(async (tx) => {
    const classroom = await tx.classroom.create({
      data: {
        name: input.name,
        roomNumber: input.roomNumber,
        block: input.block ?? 'ET BLOCK',
        floor: input.floor ?? '3rd Floor',
        totalCapacity,
        usableCapacity: totalCapacity - disabledSet.size,
        rows: input.rows,
        benchesPerRow: input.benchesPerRow,
        chairsPerBench: input.chairsPerBench,
        aisleConfig: (input.aisleConfig ?? {}) as object,
        layoutConfirmed: true,
        isActive: true,
      },
    });

    const seatData: Array<{
      classroomId: string;
      row: number;
      bench: number;
      chair: number;
      seatCode: string;
      isDisabled: boolean;
      posX: number;
      posY: number;
      posZ: number;
    }> = [];

    for (let r = 1; r <= input.rows; r++) {
      for (let b = 1; b <= input.benchesPerRow; b++) {
        for (let c = 1; c <= input.chairsPerBench; c++) {
          const seatCode = `R${r}-B${b}-C${c}`;
          const posX = (b - 1) * (input.chairsPerBench * 0.8 + 1.2) + (c - 1) * 0.75;
          const posZ = (r - 1) * 1.8;
          seatData.push({
            classroomId: classroom.id,
            row: r,
            bench: b,
            chair: c,
            seatCode,
            isDisabled: disabledSet.has(seatCode),
            posX,
            posY: 0,
            posZ,
          });
        }
      }
    }

    await tx.classroomSeat.createMany({ data: seatData });

    const createdSeats = await tx.classroomSeat.findMany({
      where: { classroomId: classroom.id },
      orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }],
    });

    // Build physical seat adjacency graph (horizontal within bench + front/back vertical)
    const seatMap = new Map<string, string>();
    for (const s of createdSeats) {
      seatMap.set(`${s.row}-${s.bench}-${s.chair}`, s.id);
    }

    const adjacencies: Array<{
      classroomId: string;
      seatId: string;
      adjacentSeatId: string;
      adjacencyType: 'HORIZONTAL' | 'VERTICAL';
    }> = [];

    for (const s of createdSeats) {
      const rightId = seatMap.get(`${s.row}-${s.bench}-${s.chair + 1}`);
      if (rightId) {
        adjacencies.push({
          classroomId: classroom.id,
          seatId: s.id,
          adjacentSeatId: rightId,
          adjacencyType: 'HORIZONTAL',
        });
        adjacencies.push({
          classroomId: classroom.id,
          seatId: rightId,
          adjacentSeatId: s.id,
          adjacencyType: 'HORIZONTAL',
        });
      }
      const backId = seatMap.get(`${s.row + 1}-${s.bench}-${s.chair}`);
      if (backId) {
        adjacencies.push({
          classroomId: classroom.id,
          seatId: s.id,
          adjacentSeatId: backId,
          adjacencyType: 'VERTICAL',
        });
        adjacencies.push({
          classroomId: classroom.id,
          seatId: backId,
          adjacentSeatId: s.id,
          adjacencyType: 'VERTICAL',
        });
      }
    }

    if (adjacencies.length > 0) {
      await tx.seatAdjacency.createMany({ data: adjacencies, skipDuplicates: true });
    }

    return tx.classroom.findUnique({
      where: { id: classroom.id },
      include: { _count: { select: { seats: true } } },
    });
  });
}

export async function checkClassroomAvailability(
  classroomId: string,
  startTime: Date,
  endTime: Date,
  excludeExaminationId?: string
) {
  const conflict = await prisma.classroomReservation.findFirst({
    where: {
      classroomId,
      status: 'ACTIVE',
      ...(excludeExaminationId ? { examinationId: { not: excludeExaminationId } } : {}),
      startTime: { lt: endTime },
      endTime: { gt: startTime },
    },
    include: {
      classroom: { select: { roomNumber: true, name: true } },
      examination: { select: { id: true, title: true, startTime: true, endTime: true } },
    },
  });

  if (conflict) {
    throw new AppError(
      409,
      'CLASSROOM_CONFLICT',
      `Classroom ${conflict.classroom.roomNumber} is already reserved for "${conflict.examination.title}" during this time range.`
    );
  }
}
