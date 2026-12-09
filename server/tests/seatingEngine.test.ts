import { describe, it, expect, beforeAll } from 'vitest';
import { QuestionPaperSet } from '@prisma/client';

beforeAll(() => {
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.JWT_SECRET = 'test_jwt_secret_1234567890';
  process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_1234567890';
});

import {
  ALLOWED_FIVE_CHAIR_PATTERNS,
  computeSeatingAllocation,
  inspectBenchRules,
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

  it('rejects infeasible historical constraints with HTTP 409 without weakening rules', () => {
    const { seats, adjacencies } = buildGrid(1, 1, 3);
    const students: StudentInput[] = [
      {
        studentId: 'stu-impossible',
        sectionId: 'sec-a1',
        history: {
          previousSet: 'SET_A',
          nextSet: 'SET_B',
          // All 3 sets already used except SET_C, and if SET_C is also blocked via setCounts=1? Wait:
          // Here SET_C is the only allowed set, so make a 2-student grid where both are forced to SET_C adjacent!
          setCounts: { SET_A: 1, SET_B: 1, SET_C: 0 },
        },
      },
      {
        studentId: 'stu-impossible-2',
        sectionId: 'sec-a1',
        history: {
          previousSet: 'SET_A',
          nextSet: 'SET_B',
          setCounts: { SET_A: 1, SET_B: 1, SET_C: 0 },
        },
      },
    ];
    // 1x1x2 adjacent seats where BOTH students are forced to SET_C -> must fail with 409
    const twoSeats = seats.slice(0, 2);
    expect(() =>
      computeSeatingAllocation({ students, seats: twoSeats, adjacencies, seed: 'infeasible' })
    ).toThrow(/Unable to find a valid seating|No valid question paper set/);
  });

  it('fills 1, 50, 70, 71, 72 students contiguously in a 75-seat / 72-usable classroom and rejects 73 with 409', () => {
    const fullGrid = buildGrid(5, 3, 5);
    const disabled = new Set(['R3-B2-C5', 'R4-B2-C5', 'R5-B2-C5']);
    const usableSeats = fullGrid.seats.filter((s) => !disabled.has(s.seatCode));
    const usableIds = new Set(usableSeats.map((s) => s.id));
    const usableAdj = fullGrid.adjacencies.filter(
      (e) => usableIds.has(e.seatId) && usableIds.has(e.adjacentSeatId)
    );

    for (const count of [1, 50, 70, 71, 72]) {
      const students = Array.from({ length: count }, (_, i) => ({
        studentId: `stu-cnt-${i + 1}`,
        sectionId: 'sec-a1',
      }));
      const res = computeSeatingAllocation({
        students,
        seats: usableSeats,
        adjacencies: usableAdj,
        seed: `count-${count}`,
      });
      expect(res.allocations).toHaveLength(count);
      expect(res.validationResult.valid).toBe(true);
      expect(res.validationResult.adjacentConflicts).toBe(0);

      // Verify contiguous physical filling (first `count` usable seats in physical order)
      const expectedFirstIds = usableSeats.slice(0, count).map((s) => s.id);
      const actualIds = res.allocations.map((a) => a.seatId);
      expect(actualIds).toEqual(expectedFirstIds);

      if (count === 72) {
        expect(res.setDistribution.SET_A).toBe(24);
        expect(res.setDistribution.SET_B).toBe(24);
        expect(res.setDistribution.SET_C).toBe(24);
      }
    }

    const tooMany = Array.from({ length: 73 }, (_, i) => ({
      studentId: `stu-over-${i + 1}`,
      sectionId: 'sec-a1',
    }));
    expect(() =>
      computeSeatingAllocation({
        students: tooMany,
        seats: usableSeats,
        adjacencies: usableAdj,
        seed: 'over-capacity',
      })
    ).toThrow(/Insufficient usable seats/);
  });

  it('passes 1,000 randomized allocation iterations across Units 1, 2, and 3 on 75-seat room with 3 disabled seats (72 usable)', () => {
    const fullGrid = buildGrid(5, 3, 5); // 75 physical seats
    const disabled = new Set(['R3-B2-C5', 'R4-B2-C5', 'R5-B2-C5']);
    const usableSeats = fullGrid.seats.filter((s) => !disabled.has(s.seatCode));
    expect(usableSeats).toHaveLength(72);

    const usableIds = new Set(usableSeats.map((s) => s.id));
    const usableAdj = fullGrid.adjacencies.filter(
      (e) => usableIds.has(e.seatId) && usableIds.has(e.adjacentSeatId)
    );

    const SETS_ALL: Array<'SET_A' | 'SET_B' | 'SET_C'> = ['SET_A', 'SET_B', 'SET_C'];

    // 334 cycles * 3 units = 1,002 allocations across Unit 1, Unit 2, and Unit 3
    for (let cycle = 0; cycle < 334; cycle++) {
      const historyMap = new Map<
        string,
        { previousSet: 'SET_A' | 'SET_B' | 'SET_C' | null; setCounts: Record<'SET_A' | 'SET_B' | 'SET_C', number>; lastSeatId: string | null }
      >();
      for (let i = 1; i <= 72; i++) {
        historyMap.set(`stu-${i}`, {
          previousSet: null,
          setCounts: { SET_A: 0, SET_B: 0, SET_C: 0 },
          lastSeatId: null,
        });
      }

      for (const unit of [1, 2, 3]) {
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

        const res = computeSeatingAllocation({
          students,
          seats: usableSeats,
          adjacencies: usableAdj,
          seed: `c${cycle}-u${unit}`,
        });

        expect(res.allocations).toHaveLength(72);
        expect(res.validationResult.valid).toBe(true);
        expect(res.validationResult.adjacentConflicts).toBe(0);
        expect(res.validationResult.duplicateSeats).toBe(0);
        expect(res.validationResult.duplicateStudents).toBe(0);

        // Independent geometry verification: check left/right & front/behind & disabled seats
        const byCoord = new Map(res.allocations.map((a) => [`${a.row}-${a.bench}-${a.chair}`, a]));
        for (const a of res.allocations) {
          expect(disabled.has(a.seatCode)).toBe(false);
          const right = byCoord.get(`${a.row}-${a.bench}-${a.chair + 1}`);
          if (right) expect(right.questionPaperSet).not.toBe(a.questionPaperSet);
          const behind = byCoord.get(`${a.row + 1}-${a.bench}-${a.chair}`);
          if (behind) expect(behind.questionPaperSet).not.toBe(a.questionPaperSet);

          const h = historyMap.get(a.studentId)!;
          if (unit === 2) {
            expect(a.questionPaperSet).not.toBe(h.previousSet);
          } else if (unit === 3) {
            for (const s of SETS_ALL) {
              if (h.setCounts[s] > 0) expect(a.questionPaperSet).not.toBe(s);
            }
          }
          h.previousSet = a.questionPaperSet;
          h.setCounts[a.questionPaperSet] += 1;
          h.lastSeatId = a.seatId;
        }
      }
    }
  }, 30000);

  it('produces genuinely different, conflict-free arrangements across 100 repeated regenerations', () => {
    const { seats, adjacencies } = buildGrid(5, 3, 5);
    const disabled = new Set(['R1-B1-C1', 'R3-B2-C3', 'R5-B3-C5']);
    const usableSeats = seats.filter((s) => !disabled.has(s.seatCode));
    const usableIds = new Set(usableSeats.map((s) => s.id));
    const usableAdj = adjacencies.filter((a) => usableIds.has(a.seatId) && usableIds.has(a.adjacentSeatId));

    let prevArrangement = new Map<string, { seatId: string; questionPaperSet: 'SET_A' | 'SET_B' | 'SET_C' }>();
    const students: StudentInput[] = Array.from({ length: 72 }, (_, i) => ({
      studentId: `regen-stu-${i + 1}`,
      sectionId: 'sec-a1',
    }));

    for (let iter = 0; iter < 100; iter++) {
      const res = computeSeatingAllocation({
        students,
        seats: usableSeats,
        adjacencies: usableAdj,
        seed: `regen-100-iter-${iter}`,
        previousArrangement: prevArrangement.size > 0 ? prevArrangement : undefined,
      });

      expect(res.allocations).toHaveLength(72);
      expect(res.validationResult.valid).toBe(true);
      expect(res.validationResult.adjacentConflicts).toBe(0);
      expect(res.validationResult.threeChairConflicts).toBe(0);
      expect(res.validationResult.forbiddenBenchPatterns).toBe(0);
      expect(res.validationResult.duplicateSeats).toBe(0);
      expect(res.validationResult.duplicateStudents).toBe(0);

      if (prevArrangement.size > 0) {
        let changed = 0;
        for (const a of res.allocations) {
          const prev = prevArrangement.get(a.studentId);
          if (!prev || prev.seatId !== a.seatId || prev.questionPaperSet !== a.questionPaperSet) {
            changed++;
          }
        }
        expect(changed).toBeGreaterThan(50);
      }

      prevArrangement = new Map(
        res.allocations.map((a) => [
          a.studentId,
          { seatId: a.seatId, questionPaperSet: a.questionPaperSet },
        ])
      );
    }
  }, 30000);

  it('accepts all 5 allowed bench patterns and rejects A B C A B plus all 3-chair alternating/repeat patterns', () => {
    for (const pat of ALLOWED_FIVE_CHAIR_PATTERNS) {
      const allocs = pat.map((set, idx) => ({
        classroomId: 'room-3010',
        row: 1,
        bench: 1,
        chair: idx + 1,
        seatCode: `R1-B1-C${idx + 1}`,
        questionPaperSet: set,
      }));
      const check = inspectBenchRules(allocs);
      expect(check.threeChairConflicts).toBe(0);
      expect(check.forbiddenBenchPatterns).toBe(0);
    }

    // Forbidden A B C A B
    const abcab = (['SET_A', 'SET_B', 'SET_C', 'SET_A', 'SET_B'] as const).map((set, idx) => ({
      classroomId: 'room-3010',
      row: 1,
      bench: 1,
      chair: idx + 1,
      seatCode: `R1-B1-C${idx + 1}`,
      questionPaperSet: set,
    }));
    expect(inspectBenchRules(abcab).forbiddenBenchPatterns).toBe(1);

    // Forbidden 3-chair patterns: A B A, B C B, C A C, A C A, B A B, C B C, A A B, B B C, C C A
    const forbiddenTriples = [
      ['SET_A', 'SET_B', 'SET_A'],
      ['SET_B', 'SET_C', 'SET_B'],
      ['SET_C', 'SET_A', 'SET_C'],
      ['SET_A', 'SET_C', 'SET_A'],
      ['SET_B', 'SET_A', 'SET_B'],
      ['SET_C', 'SET_B', 'SET_C'],
      ['SET_A', 'SET_A', 'SET_B'],
      ['SET_B', 'SET_B', 'SET_C'],
      ['SET_C', 'SET_C', 'SET_A'],
    ] as const;

    for (const triple of forbiddenTriples) {
      const allocs = triple.map((set, idx) => ({
        classroomId: 'room-3010',
        row: 1,
        bench: 1,
        chair: idx + 1,
        seatCode: `R1-B1-C${idx + 1}`,
        questionPaperSet: set,
      }));
      expect(inspectBenchRules(allocs).threeChairConflicts).toBeGreaterThanOrEqual(1);
    }
  });
});
