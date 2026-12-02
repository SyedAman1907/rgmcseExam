import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

const classroomBaseSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  roomNumber: z.string().trim().min(1, 'Classroom room number is required.').max(40),
  block: z.string().trim().min(1).max(60).optional(),
  floor: z.string().trim().min(1).max(40).optional(),
  rows: z.coerce.number().int().min(1).max(50),
  benchesPerRow: z.coerce.number().int().min(1).max(50),
  chairsPerBench: z.coerce.number().int().min(1).max(20),
  aisleConfig: z.record(z.unknown()).optional(),
  disabledSeatCodes: z.array(z.string().trim().min(1)).optional(),
  defaultSection: z.string().trim().nullable().optional(),
});

const updateClassroomSchema = classroomBaseSchema.partial();

export interface CreateClassroomInput {
  name?: string;
  roomNumber: string;
  block?: string;
  floor?: string;
  rows: number;
  benchesPerRow: number;
  chairsPerBench: number;
  aisleConfig?: Record<string, unknown>;
  disabledSeatCodes?: string[];
  defaultSection?: string | null;
}

function buildSeatAndAdjacencyData(
  classroomId: string,
  rows: number,
  benchesPerRow: number,
  chairsPerBench: number,
  disabledSet: Set<string>
) {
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

  for (let r = 1; r <= rows; r++) {
    for (let b = 1; b <= benchesPerRow; b++) {
      for (let c = 1; c <= chairsPerBench; c++) {
        const seatCode = `R${r}-B${b}-C${c}`;
        const posX = (b - 1) * (chairsPerBench * 0.8 + 1.2) + (c - 1) * 0.75;
        const posZ = (r - 1) * 1.8;
        seatData.push({
          classroomId,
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

  return seatData;
}

function buildAdjacencies(
  classroomId: string,
  createdSeats: Array<{ id: string; row: number; bench: number; chair: number }>
) {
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
      adjacencies.push(
        { classroomId, seatId: s.id, adjacentSeatId: rightId, adjacencyType: 'HORIZONTAL' },
        { classroomId, seatId: rightId, adjacentSeatId: s.id, adjacencyType: 'HORIZONTAL' }
      );
    }
    const backId = seatMap.get(`${s.row + 1}-${s.bench}-${s.chair}`);
    if (backId) {
      adjacencies.push(
        { classroomId, seatId: s.id, adjacentSeatId: backId, adjacencyType: 'VERTICAL' },
        { classroomId, seatId: backId, adjacentSeatId: s.id, adjacencyType: 'VERTICAL' }
      );
    }
  }
  return adjacencies;
}

export async function createClassroomWithSeats(rawInput: CreateClassroomInput) {
  const parsed = classroomBaseSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid classroom configuration.'
    );
  }

  const input = parsed.data;
  const roomNumber = input.roomNumber.trim().toUpperCase();
  const block = input.block?.trim() || 'ET BLOCK';
  const floor = input.floor?.trim() || '3rd Floor';
  const name = input.name?.trim() || `${block.split(' ')[0] || 'ET'}-${roomNumber}`;
  const totalCapacity = input.rows * input.benchesPerRow * input.chairsPerBench;
  const disabledSet = new Set((input.disabledSeatCodes ?? []).map((c) => c.trim().toUpperCase()));

  const existing = await prisma.classroom.findUnique({
    where: { roomNumber },
    select: { id: true, isActive: true },
  });
  if (existing?.isActive) {
    throw new AppError(409, 'DUPLICATE_RECORD', `Classroom ${roomNumber} already exists.`);
  }

  return prisma.$transaction(async (tx) => {
    let classroomId: string;

    if (existing && !existing.isActive) {
      await tx.classroomSeat.deleteMany({ where: { classroomId: existing.id } });
      const reactivated = await tx.classroom.update({
        where: { id: existing.id },
        data: {
          name,
          block,
          floor,
          totalCapacity,
          usableCapacity: totalCapacity,
          rows: input.rows,
          benchesPerRow: input.benchesPerRow,
          chairsPerBench: input.chairsPerBench,
          aisleConfig: (input.aisleConfig ?? {}) as object,
          layoutConfirmed: true,
          isActive: true,
        },
      });
      classroomId = reactivated.id;
    } else {
      const created = await tx.classroom.create({
        data: {
          name,
          roomNumber,
          block,
          floor,
          totalCapacity,
          usableCapacity: totalCapacity,
          rows: input.rows,
          benchesPerRow: input.benchesPerRow,
          chairsPerBench: input.chairsPerBench,
          aisleConfig: (input.aisleConfig ?? {}) as object,
          layoutConfirmed: true,
          isActive: true,
        },
      });
      classroomId = created.id;
    }

    const seatData = buildSeatAndAdjacencyData(
      classroomId,
      input.rows,
      input.benchesPerRow,
      input.chairsPerBench,
      disabledSet
    );
    const actualDisabledCount = seatData.filter((s) => s.isDisabled).length;

    await tx.classroomSeat.createMany({ data: seatData });
    await tx.classroom.update({
      where: { id: classroomId },
      data: { usableCapacity: Math.max(0, totalCapacity - actualDisabledCount) },
    });

    const createdSeats = await tx.classroomSeat.findMany({
      where: { classroomId },
      orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }],
    });

    const adjacencies = buildAdjacencies(classroomId, createdSeats);
    if (adjacencies.length > 0) {
      await tx.seatAdjacency.createMany({ data: adjacencies, skipDuplicates: true });
    }

    return tx.classroom.findUnique({
      where: { id: classroomId },
      include: {
        seats: { orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }] },
        _count: { select: { seats: true } },
      },
    });
  });
}

export async function updateClassroomWithSeats(id: string, rawInput: Partial<CreateClassroomInput>) {
  const parsed = updateClassroomSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid classroom update payload.'
    );
  }
  const input = parsed.data;

  const existing = await prisma.classroom.findUnique({
    where: { id },
    include: { seats: { orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }] } },
  });
  if (!existing) {
    throw new AppError(404, 'CLASSROOM_NOT_FOUND', 'Classroom not found.');
  }

  const nextRoomNumber = input.roomNumber ? input.roomNumber.trim().toUpperCase() : existing.roomNumber;
  if (nextRoomNumber !== existing.roomNumber) {
    const dup = await prisma.classroom.findUnique({ where: { roomNumber: nextRoomNumber } });
    if (dup && dup.id !== id) {
      throw new AppError(409, 'DUPLICATE_RECORD', `Classroom ${nextRoomNumber} already exists.`);
    }
  }

  const rows = input.rows ?? existing.rows;
  const benchesPerRow = input.benchesPerRow ?? existing.benchesPerRow;
  const chairsPerBench = input.chairsPerBench ?? existing.chairsPerBench;
  const block = input.block?.trim() || existing.block;
  const floor = input.floor?.trim() || existing.floor;
  const name = input.name?.trim() || existing.name;
  const totalCapacity = rows * benchesPerRow * chairsPerBench;

  const disabledSet = new Set(
    (input.disabledSeatCodes !== undefined
      ? input.disabledSeatCodes
      : existing.seats.filter((s) => s.isDisabled).map((s) => s.seatCode)
    ).map((c) => c.trim().toUpperCase())
  );

  const dimensionsChanged =
    rows !== existing.rows ||
    benchesPerRow !== existing.benchesPerRow ||
    chairsPerBench !== existing.chairsPerBench;

  return prisma.$transaction(async (tx) => {
    if (dimensionsChanged) {
      const allocCount = await tx.seatingAllocation.count({ where: { classroomId: id } });
      if (allocCount > 0) {
        throw new AppError(
          409,
          'CLASSROOM_IN_USE',
          'Cannot resize a classroom with existing seating allocations; toggle individual seats instead.'
        );
      }

      await tx.classroomSeat.deleteMany({ where: { classroomId: id } });
      const seatData = buildSeatAndAdjacencyData(id, rows, benchesPerRow, chairsPerBench, disabledSet);
      const actualDisabledCount = seatData.filter((s) => s.isDisabled).length;
      await tx.classroomSeat.createMany({ data: seatData });

      const createdSeats = await tx.classroomSeat.findMany({
        where: { classroomId: id },
        orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }],
      });
      const adjacencies = buildAdjacencies(id, createdSeats);
      if (adjacencies.length > 0) {
        await tx.seatAdjacency.createMany({ data: adjacencies, skipDuplicates: true });
      }

      await tx.classroom.update({
        where: { id },
        data: {
          name,
          roomNumber: nextRoomNumber,
          block,
          floor,
          rows,
          benchesPerRow,
          chairsPerBench,
          totalCapacity,
          usableCapacity: Math.max(0, totalCapacity - actualDisabledCount),
        },
      });
    } else {
      const validDisabledCodes = existing.seats
        .filter((s) => disabledSet.has(s.seatCode))
        .map((s) => s.seatCode);

      if (validDisabledCodes.length > 0) {
        await tx.classroomSeat.updateMany({
          where: { classroomId: id, seatCode: { in: validDisabledCodes } },
          data: { isDisabled: true },
        });
      }
      await tx.classroomSeat.updateMany({
        where: {
          classroomId: id,
          ...(validDisabledCodes.length > 0 ? { seatCode: { notIn: validDisabledCodes } } : {}),
        },
        data: { isDisabled: false },
      });

      await tx.classroom.update({
        where: { id },
        data: {
          name,
          roomNumber: nextRoomNumber,
          block,
          floor,
          totalCapacity,
          usableCapacity: Math.max(0, totalCapacity - validDisabledCodes.length),
        },
      });
    }

    return tx.classroom.findUnique({
      where: { id },
      include: {
        seats: { orderBy: [{ row: 'asc' }, { bench: 'asc' }, { chair: 'asc' }] },
        _count: { select: { seats: true } },
      },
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
