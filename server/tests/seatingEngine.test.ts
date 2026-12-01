import { describe, it, expect, beforeAll } from 'vitest';

beforeAll(() => {
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.JWT_SECRET = 'test_jwt_secret_1234567890';
  process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_1234567890';
});

import { computeSeatingAllocation, SeatNode, AdjacencyEdge } from '../src/services/seatingEngine.js';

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

describe('computeSeatingAllocation', () => {
  it('assigns unique seats, unique students, and no adjacent identical sets', () => {
    const { seats, adjacencies } = buildGrid(5, 3, 5); // 75 seats
    const students = Array.from({ length: 72 }, (_, i) => ({
      studentId: `stu-${i + 1}`,
      sectionId: 'sec-a1',
    }));

    const result = computeSeatingAllocation({
      students,
      seats,
      adjacencies,
      seed: 'rgmcet-test-seed',
    });

    expect(result.allocations).toHaveLength(72);

    const uniqueStudents = new Set(result.allocations.map((a) => a.studentId));
    const uniqueSeats = new Set(result.allocations.map((a) => a.seatId));
    expect(uniqueStudents.size).toBe(72);
    expect(uniqueSeats.size).toBe(72);

    const seatSetMap = new Map(result.allocations.map((a) => [a.seatId, a.questionPaperSet]));
    for (const edge of adjacencies) {
      const s1 = seatSetMap.get(edge.seatId);
      const s2 = seatSetMap.get(edge.adjacentSeatId);
      if (s1 && s2) {
        expect(s1).not.toBe(s2);
      }
    }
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
