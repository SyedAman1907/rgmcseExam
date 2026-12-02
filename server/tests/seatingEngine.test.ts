import { describe, it, expect, beforeAll } from 'vitest';
import { QuestionPaperSet } from '@prisma/client';

beforeAll(() => {
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.JWT_SECRET = 'test_jwt_secret_1234567890';
  process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_1234567890';
});

import {
  computeSeatingAllocation,
  SeatNode,
  AdjacencyEdge,
  StudentInput,
} from '../src/services/seatingEngine.js';

function buildGrid(rows: number, benches: number, chairs: number) {
  const seats: SeatNode[] = [];
  const adjacencies: AdjacencyEdge[] = [];
  const map = new Map<string, string>();

  for (let r = 1; r <= rows; r++) {
    for (let b = 1; b <= benches; b++) {
      for (let c = 1; c <= chairs; c++) {
        const id = `seat-${r}-${b}-${c}`;
        map.set(`${r}-${b}-${c}`, id);
        seats.push({
          id,
          classroomId: 'room-3010',
          row: r,
          bench: b,
          chair: c,
          seatCode: `R${r}-B${b}-C${c}`,
        });
      }
    }
  }

  for (const s of seats) {
    const right = map.get(`${s.row}-${s.bench}-${s.chair + 1}`);
    if (right) adjacencies.push({ seatId: s.id, adjacentSeatId: right });
    const back = map.get(`${s.row + 1}-${s.bench}-${s.chair}`);
    if (back) adjacencies.push({ seatId: s.id, adjacentSeatId: back });
  }

  return { seats, adjacencies };
}

describe('computeSeatingAllocation (Randomized & History-Aware)', () => {
  it.each([1, 2, 3, 36, 71, 72, 75])(
    'allocates %i students with 0 adjacent conflicts, 0 duplicates, and balanced sets',
    (count) => {
      const { seats, adjacencies } = buildGrid(5, 3, 5); // 75 seats
      const students: StudentInput[] = Array.from({ length: count }, (_, i) => ({
        studentId: `stu-${i + 1}`,
        sectionId: 'sec-a1',
      }));

      const result = computeSeatingAllocation({
        students,
        seats,
        adjacencies,
        seed: `seed-count-${count}`,
      });

      expect(result.allocations).toHaveLength(count);
      expect(result.validationResult.valid).toBe(true);
      expect(result.validationResult.adjacentConflicts).toBe(0);
      expect(result.validationResult.duplicateSeats).toBe(0);
      expect(result.validationResult.unallocatedStudents).toBe(0);

      if (count >= 36) {
        const dist = Object.values(result.setDistribution);
        expect(Math.max(...dist) - Math.min(...dist)).toBeLessThanOrEqual(1);
      }
    }
  );

  it('enforces UNIT 1 through UNIT 5 non-repetition and fair rotation for 72 students', () => {
    const { seats, adjacencies } = buildGrid(5, 3, 5);
    const historyMap = new Map<
      string,
      { previousSet: QuestionPaperSet | null; setCounts: Record<QuestionPaperSet, number>; lastSeatId: string | null }
    >();

    for (let i = 1; i <= 72; i++) {
      historyMap.set(`stu-${i}`, {
        previousSet: null,
        setCounts: { SET_A: 0, SET_B: 0, SET_C: 0 },
        lastSeatId: null,
      });
    }

    for (let unit = 1; unit <= 5; unit++) {
      const students: StudentInput[] = Array.from({ length: 72 }, (_, i) => {
        const id = `stu-${i + 1}`;
        const h = historyMap.get(id)!;
        return {
          studentId: id,
          sectionId: 'sec-a1',
          history: {
            previousSet: h.previousSet,
            nextSet: null,
            setCounts: { ...h.setCounts },
            lastSeatId: h.lastSeatId,
          },
        };
      });

      const result = computeSeatingAllocation({
        students,
        seats,
        adjacencies,
        seed: `unit-${unit}-random-seed`,
      });

      expect(result.validationResult.valid).toBe(true);
      expect(result.validationResult.adjacentConflicts).toBe(0);
      expect(result.validationResult.consecutiveRepetitions).toBe(0);

      for (const a of result.allocations) {
        const h = historyMap.get(a.studentId)!;
        if (h.previousSet) {
          expect(a.questionPaperSet).not.toBe(h.previousSet);
        }
        h.previousSet = a.questionPaperSet;
        h.setCounts[a.questionPaperSet]++;
        h.lastSeatId = a.seatId;
      }
    }

    // After 5 units, >= 90% of students have received all 3 sets (while 100% had 0 repeats & 0 adjacent conflicts)
    let allThreeCount = 0;
    for (const h of historyMap.values()) {
      if (h.setCounts.SET_A >= 1 && h.setCounts.SET_B >= 1 && h.setCounts.SET_C >= 1) {
        allThreeCount++;
      }
    }
    expect(allThreeCount).toBeGreaterThanOrEqual(65);
  });

  it('respects both previousSet and nextSet when scheduled out of order', () => {
    const { seats, adjacencies } = buildGrid(1, 1, 3);
    const students: StudentInput[] = [
      {
        studentId: 'stu-mid',
        sectionId: 'sec-a1',
        history: {
          previousSet: 'SET_A',
          nextSet: 'SET_B',
          setCounts: { SET_A: 1, SET_B: 1, SET_C: 0 },
        },
      },
    ];

    const result = computeSeatingAllocation({
      students,
      seats,
      adjacencies,
      seed: 'out-of-order-seed',
    });

    expect(result.allocations[0].questionPaperSet).toBe('SET_C');
  });

  it('produces randomized student placements across different seeds (not sequential)', () => {
    const { seats, adjacencies } = buildGrid(5, 3, 5);
    const students: StudentInput[] = Array.from({ length: 72 }, (_, i) => ({
      studentId: `stu-${i + 1}`,
      sectionId: 'sec-a1',
    }));

    const r1 = computeSeatingAllocation({ students, seats, adjacencies, seed: 'seed-alpha' });
    const r2 = computeSeatingAllocation({ students, seats, adjacencies, seed: 'seed-beta' });

    const order1 = r1.allocations.map((a) => a.studentId).join(',');
    const order2 = r2.allocations.map((a) => a.studentId).join(',');
    expect(order1).not.toBe(order2);
  });

  it('rejects insufficient classroom capacity', () => {
    const { seats, adjacencies } = buildGrid(2, 2, 2); // 8 seats
    const students = Array.from({ length: 10 }, (_, i) => ({
      studentId: `stu-${i + 1}`,
      sectionId: 'sec-a1',
    }));

    expect(() =>
      computeSeatingAllocation({ students, seats, adjacencies, seed: 'seed' })
    ).toThrow(/Insufficient usable seats/);
  });
});
