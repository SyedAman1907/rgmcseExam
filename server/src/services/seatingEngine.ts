import { QuestionPaperSet } from '@prisma/client';
import { AppError } from '../middleware/errorHandler.js';

export interface SeatNode {
  id: string;
  classroomId: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
}

export interface AdjacencyEdge {
  seatId: string;
  adjacentSeatId: string;
}

export interface StudentInput {
  studentId: string;
  sectionId: string;
}

export interface AllocationResultItem {
  studentId: string;
  sectionId: string;
  classroomId: string;
  seatId: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  questionPaperSet: QuestionPaperSet;
}

// Seeded Mulberry32 PRNG for reproducible allocation testing
function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const SETS: QuestionPaperSet[] = ['SET_A', 'SET_B', 'SET_C'];

export function computeSeatingAllocation(params: {
  students: StudentInput[];
  seats: SeatNode[];
  adjacencies: AdjacencyEdge[];
  seed: string;
}): {
  allocations: AllocationResultItem[];
  setDistribution: Record<QuestionPaperSet, number>;
} {
  const { students, seats, adjacencies, seed } = params;

  if (students.length === 0) {
    throw new AppError(400, 'NO_STUDENTS', 'No students found in the selected rosters.');
  }

  if (seats.length < students.length) {
    throw new AppError(
      400,
      'INSUFFICIENT_CAPACITY',
      `Insufficient usable seats (${seats.length}) for ${students.length} students.`
    );
  }

  const rng = createSeededRng(seed);
  const shuffledStudents = shuffleWithRng(students, rng);

  // Build adjacency map
  const adjMap = new Map<string, Set<string>>();
  for (const s of seats) {
    adjMap.set(s.id, new Set());
  }
  for (const edge of adjacencies) {
    adjMap.get(edge.seatId)?.add(edge.adjacentSeatId);
    adjMap.get(edge.adjacentSeatId)?.add(edge.seatId);
  }

  // Sort seats in physical order (row, bench, chair) and take exact number needed
  const orderedSeats = [...seats]
    .sort((a, b) => a.row - b.row || a.bench - b.bench || a.chair - b.chair)
    .slice(0, shuffledStudents.length);

  const assignedSet = new Map<string, QuestionPaperSet>();
  const setCounts: Record<QuestionPaperSet, number> = {
    SET_A: 0,
    SET_B: 0,
    SET_C: 0,
  };

  // Greedy graph coloring with balanced set preference
  for (const seat of orderedSeats) {
    const neighbors = adjMap.get(seat.id) ?? new Set();
    const forbidden = new Set<QuestionPaperSet>();
    for (const nId of neighbors) {
      const nSet = assignedSet.get(nId);
      if (nSet) forbidden.add(nSet);
    }

    const available = SETS.filter((s) => !forbidden.has(s));
    if (available.length === 0) {
      throw new AppError(
        422,
        'ALLOCATION_CONSTRAINT_FAILED',
        `Cannot assign a valid question paper set to seat ${seat.seatCode} without violating adjacency constraints.`
      );
    }

    // Pick the available set with the lowest current count for balanced distribution
    available.sort((a, b) => setCounts[a] - setCounts[b]);
    const chosen = available[0];
    assignedSet.set(seat.id, chosen);
    setCounts[chosen]++;
  }

  const allocations: AllocationResultItem[] = orderedSeats.map((seat, idx) => ({
    studentId: shuffledStudents[idx].studentId,
    sectionId: shuffledStudents[idx].sectionId,
    classroomId: seat.classroomId,
    seatId: seat.id,
    row: seat.row,
    bench: seat.bench,
    chair: seat.chair,
    seatCode: seat.seatCode,
    questionPaperSet: assignedSet.get(seat.id)!,
  }));

  return { allocations, setDistribution: setCounts };
}
