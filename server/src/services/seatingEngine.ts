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
  previousSeatIds?: string[];
  previousNeighborIds?: string[];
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

export function getAllowedSetsForStudent(history?: StudentHistoryEntry): QuestionPaperSet[] {
  if (!history) return [...SETS];
  const unused = SETS.filter((s) => (history.setCounts[s] ?? 0) === 0 && s !== history.nextSet);
  if (unused.length > 0) {
    // Unit 1 (3 unused), Unit 2 (2 unused), Unit 3 (1 unused): strictly enforce unused sets first
    return unused.filter((s) => s !== history.previousSet);
  }
  // Unit 4 & Unit 5: all 3 sets used at least once; never repeat immediately preceding unit's set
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
      const allowed = getAllowedSetsForStudent(hist);
      if (
        (hist.previousSet && a.questionPaperSet === hist.previousSet) ||
        (hist.nextSet && a.questionPaperSet === hist.nextSet) ||
        (allowed.length > 0 && !allowed.includes(a.questionPaperSet))
      ) {
        consecutiveRepetitions++;
      }
    }
  }

  let adjacentConflicts = 0;
  let horizontalConflicts = 0;
  let verticalConflicts = 0;
  const checkedPairs = new Set<string>();
  const seatById = new Map<string, AllocationResultItem>();
  for (const a of allocations) {
    seatById.set(a.seatId, a);
  }

  // Check explicit adjacency edges (deduplicated)
  for (const edge of adjacencies) {
    const key = [edge.seatId, edge.adjacentSeatId].sort().join(':');
    if (checkedPairs.has(key)) continue;
    checkedPairs.add(key);

    const a1 = seatById.get(edge.seatId);
    const a2 = seatById.get(edge.adjacentSeatId);
    if (a1 && a2 && a1.questionPaperSet === a2.questionPaperSet) {
      adjacentConflicts++;
      if (a1.row !== a2.row) verticalConflicts++;
      else horizontalConflicts++;
    }
  }

  // Also check physical geometry (left/right & front/behind) in case any edge was missing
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

      const key = [a1.seatId, a2.seatId].sort().join(':');
      if (checkedPairs.has(key)) continue;
      checkedPairs.add(key);

      if (a1.questionPaperSet === a2.questionPaperSet) {
        adjacentConflicts++;
        if (isVertical) verticalConflicts++;
        else horizontalConflicts++;
      }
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

function colorSeatsWithTargets(params: {
  n: number;
  neighborIndices: number[][];
  targetCounts: Record<QuestionPaperSet, number>;
  rng: () => number;
  maxSteps: number;
}): QuestionPaperSet[] | null {
  const { n, neighborIndices, targetCounts, rng, maxSteps } = params;
  const assigned: Array<QuestionPaperSet | null> = new Array(n).fill(null);
  const counts: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
  let steps = 0;

  function getSeatCandidates(idx: number): QuestionPaperSet[] {
    const forbidden = new Set<QuestionPaperSet>();
    for (const nb of neighborIndices[idx]) {
      const s = assigned[nb];
      if (s) forbidden.add(s);
    }
    const valid = SETS.filter((s) => !forbidden.has(s));
    if (valid.length <= 1) return valid;
    // Prefer sets that still have remaining target quota, with random jitter
    const scored = valid.map((s) => {
      const remaining = targetCounts[s] - counts[s];
      return {
        set: s,
        score: (remaining > 0 ? -remaining * 10 : Math.abs(remaining) * 20) + rng() * 4,
      };
    });
    scored.sort((a, b) => a.score - b.score);
    return scored.map((x) => x.set);
  }

  function pickNext(): { idx: number; cands: QuestionPaperSet[] } | null {
    let bestIdx = -1;
    let bestCands: QuestionPaperSet[] = [];
    let bestTie = Infinity;
    for (let i = 0; i < n; i++) {
      if (assigned[i] !== null) continue;
      const cands = getSeatCandidates(i);
      if (cands.length === 0) return { idx: i, cands: [] };
      const tie = cands.length * 100 - neighborIndices[i].length * 5 + rng();
      if (bestIdx === -1 || cands.length < bestCands.length || (cands.length === bestCands.length && tie < bestTie)) {
        bestIdx = i;
        bestCands = cands;
        bestTie = tie;
        if (cands.length === 1) break;
      }
    }
    return bestIdx === -1 ? null : { idx: bestIdx, cands: bestCands };
  }

  function dfs(depth: number): boolean {
    if (depth === n) return true;
    if (++steps > maxSteps) return false;
    const next = pickNext();
    if (!next) return true;
    if (next.cands.length === 0) return false;
    for (const c of next.cands) {
      assigned[next.idx] = c;
      counts[c]++;
      let dead = false;
      for (const nb of neighborIndices[next.idx]) {
        if (assigned[nb] === null && getSeatCandidates(nb).length === 0) {
          dead = true;
          break;
        }
      }
      if (!dead && dfs(depth + 1)) return true;
      assigned[next.idx] = null;
      counts[c]--;
    }
    return false;
  }

  return dfs(0) ? (assigned as QuestionPaperSet[]) : null;
}

function matchStudentsToColoredSeats(params: {
  students: StudentInput[];
  orderedSeats: SeatNode[];
  seatColors: QuestionPaperSet[];
  rng: () => number;
  previousArrangement?: Map<string, { seatId: string; questionPaperSet: QuestionPaperSet }>;
}): StudentInput[] | null {
  const { students, orderedSeats, seatColors, rng, previousArrangement } = params;
  const n = orderedSeats.length;

  const seatPool: Record<QuestionPaperSet, number[]> = { SET_A: [], SET_B: [], SET_C: [] };
  for (let i = 0; i < n; i++) {
    seatPool[seatColors[i]].push(i);
  }
  seatPool.SET_A = fisherYatesShuffle(seatPool.SET_A, rng);
  seatPool.SET_B = fisherYatesShuffle(seatPool.SET_B, rng);
  seatPool.SET_C = fisherYatesShuffle(seatPool.SET_C, rng);

  // Order students by fewest allowed sets first (MRV), shuffled within each tier
  const withAllowed = fisherYatesShuffle(students, rng).map((s) => ({
    student: s,
    allowed: getAllowedSetsForStudent(s.history),
  }));
  withAllowed.sort((a, b) => a.allowed.length - b.allowed.length);

  const paired = new Array<StudentInput>(n);
  for (const item of withAllowed) {
    // Rank allowed sets by remaining available seats of that color + historical fairness
    const candidates = item.allowed
      .filter((s) => seatPool[s].length > 0)
      .sort((a, b) => {
        const countA = item.student.history?.setCounts[a] ?? 0;
        const countB = item.student.history?.setCounts[b] ?? 0;
        if (countA !== countB) return countA - countB;
        return seatPool[b].length - seatPool[a].length;
      });

    if (candidates.length === 0) return null;
    const chosenSet = candidates[0];
    const pool = seatPool[chosenSet];

    // Pick a seat from pool avoiding previousSeatIds / previousArrangement if possible
    let pickedPos = pool.length - 1;
    const prevSet = new Set(item.student.history?.previousSeatIds ?? []);
    if (item.student.history?.lastSeatId) prevSet.add(item.student.history.lastSeatId);
    const prevCurSeat = previousArrangement?.get(item.student.studentId)?.seatId;

    for (let k = pool.length - 1; k >= Math.max(0, pool.length - 8); k--) {
      const sId = orderedSeats[pool[k]].id;
      if (!prevSet.has(sId) && sId !== prevCurSeat) {
        pickedPos = k;
        break;
      }
    }
    const seatIdx = pool.splice(pickedPos, 1)[0];
    paired[seatIdx] = item.student;
  }

  return paired;
}

export function computeSeatingAllocation(params: {
  students: StudentInput[];
  seats: SeatNode[];
  adjacencies: AdjacencyEdge[];
  seed?: string;
  previousArrangement?: Map<string, { seatId: string; questionPaperSet: QuestionPaperSet }>;
}): {
  allocations: AllocationResultItem[];
  setDistribution: Record<QuestionPaperSet, number>;
  validationResult: AllocationValidationSummary;
  seedUsed: string;
} {
  const { students, seats, adjacencies, previousArrangement } = params;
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

  const rng = createSeededRng(seedUsed);

  // If more usable seats than students, pick a randomized subset so back/front seats vary; then sort physically
  const selectedSeats =
    seats.length > students.length
      ? fisherYatesShuffle(seats, rng).slice(0, students.length)
      : [...seats];

  const orderedSeats = selectedSeats.sort(
    (a, b) =>
      a.classroomId.localeCompare(b.classroomId) ||
      a.row - b.row ||
      a.bench - b.bench ||
      a.chair - b.chair
  );

  const seatIndexById = new Map(orderedSeats.map((s, idx) => [s.id, idx]));
  const neighborIndices: number[][] = orderedSeats.map(() => []);
  const addEdge = (i1: number, i2: number) => {
    if (i1 !== i2) {
      if (!neighborIndices[i1].includes(i2)) neighborIndices[i1].push(i2);
      if (!neighborIndices[i2].includes(i1)) neighborIndices[i2].push(i1);
    }
  };

  for (const edge of adjacencies) {
    const i1 = seatIndexById.get(edge.seatId);
    const i2 = seatIndexById.get(edge.adjacentSeatId);
    if (i1 !== undefined && i2 !== undefined) {
      addEdge(i1, i2);
    }
  }

  // Always enforce physical left/right and front/behind adjacency from seat coordinates
  const coordMap = new Map<string, number>();
  orderedSeats.forEach((s, idx) => {
    coordMap.set(`${s.classroomId}:${s.row}:${s.bench}:${s.chair}`, idx);
  });
  orderedSeats.forEach((s, idx) => {
    const rightIdx = coordMap.get(`${s.classroomId}:${s.row}:${s.bench}:${s.chair + 1}`);
    if (rightIdx !== undefined) addEdge(idx, rightIdx);
    const behindIdx = coordMap.get(`${s.classroomId}:${s.row + 1}:${s.bench}:${s.chair}`);
    if (behindIdx !== undefined) addEdge(idx, behindIdx);
  });

  const startTimeMs = Date.now();
  const MAX_ATTEMPTS = 120;
  const TIME_BUDGET_MS = 2000;
  let timedOut = false;

  // Pre-check proven infeasibility (any student with 0 allowed sets from history)
  const infeasibleStudent = students.find((s) => getAllowedSetsForStudent(s.history).length === 0);
  if (infeasibleStudent) {
    throw new AppError(
      409,
      'SEATING_INFEASIBLE',
      'No valid question paper set exists for one or more students due to conflicting prior and subsequent unit history.'
    );
  }

  // Compute target set distribution from forced-set students + balanced remainder
  const targetCounts: Record<QuestionPaperSet, number> = { SET_A: 0, SET_B: 0, SET_C: 0 };
  let flexCount = 0;
  for (const s of students) {
    const allowed = getAllowedSetsForStudent(s.history);
    if (allowed.length === 1) {
      targetCounts[allowed[0]] += 1;
    } else {
      flexCount += 1;
    }
  }
  for (let k = 0; k < flexCount; k++) {
    const minSet = SETS.reduce((best, cur) => (targetCounts[cur] < targetCounts[best] ? cur : best), SETS[0]);
    targetCounts[minSet] += 1;
  }

  let bestSolution: {
    pairedStudents: StudentInput[];
    sets: QuestionPaperSet[];
    score: number;
  } | null = null;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0 && Date.now() - startTimeMs > TIME_BUDGET_MS) {
      timedOut = true;
      break;
    }

    let pairedStudents: StudentInput[] | null = null;
    let sets: QuestionPaperSet[] | null = null;
    let fairnessCost = 0;
    let balanceSpread = 0;

    if (attempt % 2 === 0 || targetCounts.SET_A + targetCounts.SET_B + targetCounts.SET_C > 0 && students.some((s) => getAllowedSetsForStudent(s.history).length === 1)) {
      // Color seats first respecting target set quotas, then match constrained students randomly
      const seatColors = colorSeatsWithTargets({
        n: orderedSeats.length,
        neighborIndices,
        targetCounts,
        rng,
        maxSteps: Math.max(400, orderedSeats.length * 25),
      });
      if (seatColors) {
        const matched = matchStudentsToColoredSeats({
          students,
          orderedSeats,
          seatColors,
          rng,
          previousArrangement,
        });
        if (matched) {
          pairedStudents = matched;
          sets = seatColors;
          const cnt = { SET_A: 0, SET_B: 0, SET_C: 0 };
          for (const c of seatColors) cnt[c]++;
          balanceSpread = Math.max(cnt.SET_A, cnt.SET_B, cnt.SET_C) - Math.min(cnt.SET_A, cnt.SET_B, cnt.SET_C);
        }
      }
    }

    if (!pairedStudents || !sets) {
      const shuffledStudents = fisherYatesShuffle(students, rng);
      const solved = solveColoringWithBacktracking({
        orderedSeats,
        pairedStudents: shuffledStudents,
        neighborIndices,
        rng,
        maxSteps: Math.max(200, orderedSeats.length * 15),
      });
      if (!solved) continue;
      pairedStudents = shuffledStudents;
      sets = solved.sets;
      fairnessCost = solved.fairnessCost;
      balanceSpread = solved.balanceSpread;
    }

    // Optimization penalties: previous seat repetition, previous neighbor repetition, and current regen repetition
    let prevSeatHits = 0;
    let prevNeighborHits = 0;
    let regenRepeats = 0;

    for (let i = 0; i < pairedStudents.length; i++) {
      const stu = pairedStudents[i];
      const seatId = orderedSeats[i].id;
      if (stu.history?.lastSeatId === seatId || stu.history?.previousSeatIds?.includes(seatId)) {
        prevSeatHits += 1;
      }
      if (stu.history?.previousNeighborIds && stu.history.previousNeighborIds.length > 0) {
        const prevNbSet = new Set(stu.history.previousNeighborIds);
        for (const nbIdx of neighborIndices[i]) {
          if (prevNbSet.has(pairedStudents[nbIdx].studentId)) {
            prevNeighborHits += 1;
          }
        }
      }
      const prevCur = previousArrangement?.get(stu.studentId);
      if (prevCur) {
        if (prevCur.seatId === seatId) regenRepeats += 2;
        if (prevCur.questionPaperSet === sets[i]) regenRepeats += 1;
      }
    }

    const score =
      fairnessCost * 1000 +
      balanceSpread * 50 +
      prevSeatHits * 40 +
      prevNeighborHits * 25 +
      regenRepeats * 20;

    if (!bestSolution || score < bestSolution.score) {
      bestSolution = { pairedStudents, sets, score };
    }
    if (
      balanceSpread <= 1 &&
      fairnessCost === 0 &&
      prevSeatHits === 0 &&
      prevNeighborHits === 0 &&
      (!previousArrangement || regenRepeats === 0)
    ) {
      break;
    }
  }

  if (!bestSolution) {
    throw new AppError(
      409,
      timedOut ? 'SEATING_SOLVER_TIMEOUT' : 'SEATING_INFEASIBLE',
      timedOut
        ? 'Seating solver exceeded its time budget without finding a conflict-free assignment. Try adding seats or relaxing constraints.'
        : 'Unable to find a valid seating and question paper set assignment satisfying all adjacency and historical non-repetition constraints.'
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
