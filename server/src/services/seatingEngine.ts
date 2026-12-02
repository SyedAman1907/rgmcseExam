import crypto from 'node:crypto';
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

export interface StudentHistoryEntry {
  previousSet?: QuestionPaperSet | null;
  nextSet?: QuestionPaperSet | null;
  setCounts: Record<QuestionPaperSet, number>;
  lastSeatId?: string | null;
}

export interface StudentInput {
  studentId: string;
  sectionId: string;
  history?: StudentHistoryEntry;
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

export interface AllocationValidationSummary {
  valid: boolean;
  adjacentConflicts: number;
  consecutiveRepetitions: number;
  duplicateSeats: number;
  duplicateStudents: number;
  unallocatedStudents: number;
  historicalCompliancePct: number;
}

const SETS: QuestionPaperSet[] = ['SET_A', 'SET_B', 'SET_C'];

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

function fisherYatesShuffle<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getAllowedSetsForStudent(history?: StudentHistoryEntry): QuestionPaperSet[] {
  if (!history) return [...SETS];
  return SETS.filter((s) => s !== history.previousSet && s !== history.nextSet);
}

export function validateAllocationResult(params: {
  students: StudentInput[];
  allocations: AllocationResultItem[];
  adjacencies: AdjacencyEdge[];
}): AllocationValidationSummary {
  const { students, allocations, adjacencies } = params;
  const studentById = new Map(students.map((s) => [s.studentId, s]));
  const seatSetMap = new Map<string, QuestionPaperSet>();
  const seenSeats = new Set<string>();
  const seenStudents = new Set<string>();

  let duplicateSeats = 0;
  let duplicateStudents = 0;
  let consecutiveRepetitions = 0;

  for (const a of allocations) {
    if (seenSeats.has(a.seatId)) duplicateSeats++;
    seenSeats.add(a.seatId);

    if (seenStudents.has(a.studentId)) duplicateStudents++;
    seenStudents.add(a.studentId);

    seatSetMap.set(a.seatId, a.questionPaperSet);

    const hist = studentById.get(a.studentId)?.history;
    if (hist) {
      if (
        (hist.previousSet && a.questionPaperSet === hist.previousSet) ||
        (hist.nextSet && a.questionPaperSet === hist.nextSet)
      ) {
        consecutiveRepetitions++;
      }
    }
  }

  let adjacentConflicts = 0;
  for (const edge of adjacencies) {
    const s1 = seatSetMap.get(edge.seatId);
    const s2 = seatSetMap.get(edge.adjacentSeatId);
    if (s1 && s2 && s1 === s2) {
      adjacentConflicts++;
    }
  }

  const unallocatedStudents = Math.max(0, students.length - seenStudents.size);
  const compliant = students.length - consecutiveRepetitions;
  const historicalCompliancePct =
    students.length > 0 ? Math.round((compliant / students.length) * 100) : 100;

  return {
    valid:
      adjacentConflicts === 0 &&
      consecutiveRepetitions === 0 &&
      duplicateSeats === 0 &&
      duplicateStudents === 0 &&
      unallocatedStudents === 0,
    adjacentConflicts,
    consecutiveRepetitions,
    duplicateSeats,
    duplicateStudents,
    unallocatedStudents,
    historicalCompliancePct,
  };
}

function solveColoringWithBacktracking(params: {
  orderedSeats: SeatNode[];
  pairedStudents: StudentInput[];
  neighborIndices: number[][];
  rng: () => number;
  maxSteps: number;
}): { sets: QuestionPaperSet[]; fairnessCost: number; balanceSpread: number } | null {
  const { orderedSeats, pairedStudents, neighborIndices, rng, maxSteps } = params;
  const n = orderedSeats.length;
  const assigned: Array<QuestionPaperSet | null> = new Array(n).fill(null);
  const classCounts: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
  const baseAllowed = pairedStudents.map((s) => getAllowedSetsForStudent(s.history));

  if (baseAllowed.some((allowed) => allowed.length === 0)) {
    return null;
  }

  let steps = 0;

  function getCandidates(idx: number): QuestionPaperSet[] {
    const forbidden = new Set<QuestionPaperSet>();
    for (const nb of neighborIndices[idx]) {
      const nbSet = assigned[nb];
      if (nbSet) forbidden.add(nbSet);
    }
    const valid = baseAllowed[idx].filter((s) => !forbidden.has(s));
    if (valid.length <= 1) return valid;

    const hist = pairedStudents[idx].history;
    const minHistCount = hist
      ? Math.min(hist.setCounts.SET_A, hist.setCounts.SET_B, hist.setCounts.SET_C)
      : 0;

    // Score each candidate: prefer unused sets in current rotation, least frequent history, balanced classroom count, + random jitter
    const scored = valid.map((s) => {
      const histCount = hist ? hist.setCounts[s] : 0;
      const isNewInRotation = histCount === minHistCount ? 0 : 1;
      const classImbalance = classCounts[s];
      return {
        set: s,
        score: isNewInRotation * 100 + histCount * 20 + classImbalance * 3 + rng() * 2.5,
      };
    });
    scored.sort((a, b) => a.score - b.score);
    return scored.map((x) => x.set);
  }

  function pickNextUnassigned(): { idx: number; candidates: QuestionPaperSet[] } | null {
    let bestIdx = -1;
    let bestCandidates: QuestionPaperSet[] = [];
    let bestTie = Infinity;

    for (let i = 0; i < n; i++) {
      if (assigned[i] !== null) continue;
      const cands = getCandidates(i);
      if (cands.length === 0) return { idx: i, candidates: [] };
      const hist = pairedStudents[i].history;
      const histGap = hist
        ? Math.max(hist.setCounts.SET_A, hist.setCounts.SET_B, hist.setCounts.SET_C) -
          Math.min(hist.setCounts.SET_A, hist.setCounts.SET_B, hist.setCounts.SET_C)
        : 0;
      // MRV first, then prioritize students who still need an unused set in their rotation
      const tie = cands.length * 100 - histGap * 10 + rng();
      if (bestIdx === -1 || cands.length < bestCandidates.length || (cands.length === bestCandidates.length && tie < bestTie)) {
        bestIdx = i;
        bestCandidates = cands;
        bestTie = tie;
        if (cands.length === 1) break;
      }
    }

    return bestIdx === -1 ? null : { idx: bestIdx, candidates: bestCandidates };
  }

  function backtrack(depth: number): boolean {
    if (depth === n) return true;
    if (++steps > maxSteps) return false;

    const next = pickNextUnassigned();
    if (!next) return true;
    if (next.candidates.length === 0) return false;

    for (const candidate of next.candidates) {
      assigned[next.idx] = candidate;
      classCounts[candidate]++;
      // Forward check: ensure no unassigned neighbor loses all valid sets
      let deadEnd = false;
      for (const nb of neighborIndices[next.idx]) {
        if (assigned[nb] === null && getCandidates(nb).length === 0) {
          deadEnd = true;
          break;
        }
      }
      if (!deadEnd && backtrack(depth + 1)) return true;
      assigned[next.idx] = null;
      classCounts[candidate]--;
    }
    return false;
  }

  if (!backtrack(0)) return null;

  const finalSets = assigned as QuestionPaperSet[];
  const counts = [classCounts.SET_A, classCounts.SET_B, classCounts.SET_C];
  const balanceSpread = Math.max(...counts) - Math.min(...counts);

  let fairnessCost = 0;
  for (let i = 0; i < n; i++) {
    const hist = pairedStudents[i].history;
    if (hist) {
      const minH = Math.min(hist.setCounts.SET_A, hist.setCounts.SET_B, hist.setCounts.SET_C);
      fairnessCost += hist.setCounts[finalSets[i]] - minH;
    }
  }

  return { sets: finalSets, fairnessCost, balanceSpread };
}

export function computeSeatingAllocation(params: {
  students: StudentInput[];
  seats: SeatNode[];
  adjacencies: AdjacencyEdge[];
  seed?: string;
}): {
  allocations: AllocationResultItem[];
  setDistribution: Record<QuestionPaperSet, number>;
  validationResult: AllocationValidationSummary;
  seedUsed: string;
} {
  const { students, seats, adjacencies } = params;
  const seedUsed = params.seed || crypto.randomBytes(16).toString('hex');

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

  // Sort seats in physical order (classroomId, row, bench, chair) and take exact count needed
  const orderedSeats = [...seats]
    .sort(
      (a, b) =>
        a.classroomId.localeCompare(b.classroomId) ||
        a.row - b.row ||
        a.bench - b.bench ||
        a.chair - b.chair
    )
    .slice(0, students.length);

  const seatIndexById = new Map(orderedSeats.map((s, idx) => [s.id, idx]));
  const neighborIndices: number[][] = orderedSeats.map(() => []);
  for (const edge of adjacencies) {
    const i1 = seatIndexById.get(edge.seatId);
    const i2 = seatIndexById.get(edge.adjacentSeatId);
    if (i1 !== undefined && i2 !== undefined && i1 !== i2) {
      if (!neighborIndices[i1].includes(i2)) neighborIndices[i1].push(i2);
      if (!neighborIndices[i2].includes(i1)) neighborIndices[i2].push(i1);
    }
  }

  const rng = createSeededRng(seedUsed);
  const startTimeMs = Date.now();
  const MAX_ATTEMPTS = 120;
  const TIME_BUDGET_MS = 2000;

  let bestSolution: {
    pairedStudents: StudentInput[];
    sets: QuestionPaperSet[];
    score: number;
  } | null = null;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0 && Date.now() - startTimeMs > TIME_BUDGET_MS) break;

    const shuffledStudents = fisherYatesShuffle(students, rng);

    // Avoid assigning the exact same physical seat as the immediately previous exam when feasible
    if (shuffledStudents.length > 1) {
      for (let i = 0; i < shuffledStudents.length; i++) {
        if (shuffledStudents[i].history?.lastSeatId === orderedSeats[i].id) {
          const swapIdx = (i + 1 + Math.floor(rng() * (shuffledStudents.length - 1))) % shuffledStudents.length;
          if (shuffledStudents[swapIdx].history?.lastSeatId !== orderedSeats[i].id) {
            [shuffledStudents[i], shuffledStudents[swapIdx]] = [shuffledStudents[swapIdx], shuffledStudents[i]];
          }
        }
      }
    }

    const solved = solveColoringWithBacktracking({
      orderedSeats,
      pairedStudents: shuffledStudents,
      neighborIndices,
      rng,
      maxSteps: Math.max(200, orderedSeats.length * 15),
    });

    if (!solved) continue;

    const score = solved.fairnessCost * 100 + solved.balanceSpread * 10;
    if (!bestSolution || score < bestSolution.score) {
      bestSolution = { pairedStudents: shuffledStudents, sets: solved.sets, score };
    }
    if (solved.balanceSpread <= 1 && solved.fairnessCost === 0) {
      break;
    }
  }

  if (!bestSolution) {
    throw new AppError(
      422,
      'ALLOCATION_CONSTRAINT_FAILED',
      'Unable to find a valid seating and question paper set assignment satisfying all adjacency and non-repetition constraints.'
    );
  }

  const allocations: AllocationResultItem[] = orderedSeats.map((seat, idx) => ({
    studentId: bestSolution!.pairedStudents[idx].studentId,
    sectionId: bestSolution!.pairedStudents[idx].sectionId,
    classroomId: seat.classroomId,
    seatId: seat.id,
    row: seat.row,
    bench: seat.bench,
    chair: seat.chair,
    seatCode: seat.seatCode,
    questionPaperSet: bestSolution!.sets[idx],
  }));

  const validationResult = validateAllocationResult({
    students,
    allocations,
    adjacencies,
  });

  if (!validationResult.valid) {
    throw new AppError(
      422,
      'ALLOCATION_CONSTRAINT_FAILED',
      `Allocation validation failed (adjacent conflicts: ${validationResult.adjacentConflicts}, consecutive repetitions: ${validationResult.consecutiveRepetitions}).`
    );
  }

  const setDistribution: Record<QuestionPaperSet, number> = {
    SET_A: allocations.filter((a) => a.questionPaperSet === 'SET_A').length,
    SET_B: allocations.filter((a) => a.questionPaperSet === 'SET_B').length,
    SET_C: allocations.filter((a) => a.questionPaperSet === 'SET_C').length,
  };

  return { allocations, setDistribution, validationResult, seedUsed };
}
