import { Suspense, lazy, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  Send,
  FileDown,
  FileSpreadsheet,
  RefreshCw,
  Loader2,
  Search,
  UserCheck,
  UserX,
  Ban,
  Box,
  Clock,
  Shield,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { downloadAuthenticatedFile, formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton, TextShimmer } from '../../components/TextShimmer';
import { Classroom2DMap, VisualSeatAllocation } from '../../components/Classroom2DMap';
import { Modal } from '../../components/ui/Modal';

interface VerificationReport {
  verified: boolean;
  overallStatus: 'VERIFIED' | 'FAILED';
  versionNumber: number;
  verifiedAt: string;
  totalEligibleStudents: number;
  totalAllocatedStudents: number;
  totalMandatoryConflicts: number;
  adjacentConflicts: number;
  horizontalConflicts?: number;
  verticalConflicts?: number;
  frontConflicts?: number;
  behindConflicts?: number;
  historicalSetConflicts: number;
  duplicateStudents: number;
  duplicateSeats: number;
  disabledSeatViolations: number;
  missingStudents: number;
  previousSeatRepetitions: number;
  setDistribution: Record<'SET_A' | 'SET_B' | 'SET_C', number>;
  conflicts?: Array<{
    type: string;
    registrationNumber?: string;
    seatCode?: string;
    roomNumber?: string;
    message: string;
  }>;
}

const Classroom3DScene = lazy(() => import('../../components/Classroom3DScene'));

interface AllocationRow {
  id: string;
  registrationNumber: string;
  studentName: string;
  sectionName: string;
  classroomId?: string;
  roomNumber: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  questionPaperSet: 'SET_A' | 'SET_B' | 'SET_C';
  previousSets?: Array<{ examType: string; examDate: string; questionPaperSet: string }>;
  attendanceStatus: 'NOT_MARKED' | 'PRESENT' | 'ABSENT';
}

interface ClassroomLayoutInfo {
  id: string;
  roomNumber: string;
  name: string;
  block: string;
  floor: string;
  rows: number;
  benchesPerRow: number;
  chairsPerBench: number;
  usableCapacity: number;
}

interface ExamDetail {
  id: string;
  title: string;
  examType: string;
  subjectName: string;
  subjectCode: string;
  examDate: string;
  session: 'AM' | 'PM';
  startTime: string;
  endTime: string;
  publicationTime: string;
  visibilityEndTime: string;
  status: string;
  publicationConfirmed: boolean;
  group: string;
  sectionNames: string[];
  facultyName: string;
  roomNumbers: string[];
  classroomCapacity?: number;
  classrooms?: ClassroomLayoutInfo[];
  studentCount: number;
  mappedStudentCount?: number;
  setDistribution: Record<'SET_A' | 'SET_B' | 'SET_C', number>;
  validationResult?: {
    valid: boolean;
    adjacentConflicts: number;
    consecutiveRepetitions: number;
    historicalCompliancePct: number;
  } | null;
  rejectionReason?: string;
  instructions?: string;
  allocations: AllocationRow[];
  versionHistory?: Array<{
    versionNumber: number;
    generatedAt: string;
    generatedBy: string;
    seed: string;
    isCurrent?: boolean;
  }>;
  activityLogs?: Array<{
    id: string;
    action: string;
    actorRole: string;
    actor?: { fullName?: string };
    createdAt: string;
  }>;
}

type DetailTab = 'OVERVIEW' | 'STUDENTS' | 'SEATING' | '3D' | 'ATTENDANCE' | 'ACTIVITY';

export default function ExaminationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';

  const [tab, setTab] = useState<DetailTab>(() => {
    if (typeof window === 'undefined') return 'SEATING';
    return window.matchMedia('(min-width: 1024px)').matches ? '3D' : 'SEATING';
  });
  const [search, setSearch] = useState('');
  const [roomFilter, setRoomFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [setFilter, setSetFilter] = useState<'ALL' | 'SET_A' | 'SET_B' | 'SET_C'>('ALL');
  const [showSets, setShowSets] = useState(true);
  const [showChairNumbers, setShowChairNumbers] = useState(false);
  const [selectedSeatInfo, setSelectedSeatInfo] = useState<{
    alloc: VisualSeatAllocation | null;
    seatCode: string;
  } | null>(null);
  const [selected3DStudentId, setSelected3DStudentId] = useState('');
  const [attendanceDraft, setAttendanceDraft] = useState<Record<string, 'PRESENT' | 'ABSENT' | 'NOT_MARKED'>>({});
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verificationReport, setVerificationReport] = useState<VerificationReport | null>(null);
  const [regenComparison, setRegenComparison] = useState<{
    totalAllocated: number;
    seatsChanged: number;
    setsChanged: number;
    bothChanged: number;
    benchPatternsChanged?: number;
    unavoidableUnchangedSets: number;
    seatChangePct: number;
    setChangePct: number;
    horizontalConflicts: number;
    verticalConflicts: number;
    previousUnitConflicts: number;
    mandatoryConflicts: number;
    versionNumber: number;
    generatedAt: string;
  } | null>(null);

  const { data: exam, isLoading } = useQuery<ExamDetail>({
    queryKey: ['examination', id],
    enabled: Boolean(id),
    queryFn: async () => (await api.get(`/examinations/${id}`)).data.data,
  });

  const { data: attendanceSections = [] } = useQuery<
    Array<{
      sectionId: string;
      sectionName: string;
      facultyName: string;
      classroomNames: string[];
      studentCount: number;
      isDraft: boolean;
      fileName: string;
    }>
  >({
    queryKey: ['examination-attendance-sections', id],
    enabled: Boolean(id),
    queryFn: async () => (await api.get(`/reports/examinations/${id}/attendance-sections`)).data.data ?? [],
  });

  const sortedAllocations = useMemo(() => {
    if (!exam?.allocations) return [];
    // Physical row-wise S-shaped serpentine order
    return [...exam.allocations]
      .sort((a, b) => {
        if (a.roomNumber !== b.roomNumber) return a.roomNumber.localeCompare(b.roomNumber);
        if (a.row !== b.row) return a.row - b.row;
        const even = a.row % 2 === 0;
        if (a.bench !== b.bench) return even ? b.bench - a.bench : a.bench - b.bench;
        return even ? b.chair - a.chair : a.chair - b.chair;
      })
      .filter((a) => {
        const q = search.trim().toLowerCase();
        const matchSearch =
          !q ||
          a.registrationNumber.toLowerCase().includes(q) ||
          a.studentName.toLowerCase().includes(q);
        const matchRoom = !roomFilter || a.roomNumber === roomFilter;
        const matchSection = !sectionFilter || a.sectionName === sectionFilter;
        return matchSearch && matchRoom && matchSection;
      });
  }, [exam, search, roomFilter, sectionFilter]);

  const activeRoomNumber = roomFilter || exam?.roomNumbers?.[0] || '';
  const visualRoomAllocations = useMemo<VisualSeatAllocation[]>(() => {
    if (!exam?.allocations) return [];
    return exam.allocations
      .filter((a) => (!activeRoomNumber || a.roomNumber === activeRoomNumber) && (!sectionFilter || a.sectionName === sectionFilter))
      .map((a) => ({
        id: a.id,
        registrationNumber: a.registrationNumber,
        studentName: a.studentName,
        sectionName: a.sectionName,
        roomNumber: a.roomNumber,
        row: a.row,
        bench: a.bench,
        chair: a.chair,
        seatCode: a.seatCode,
        questionPaperSet: a.questionPaperSet,
      }));
  }, [exam, activeRoomNumber, sectionFilter]);

  const visualConflictSeatCodes = useMemo(() => {
    const byCoord = new Map(
      visualRoomAllocations.map((a) => [`${a.row}:${a.bench}:${a.chair}`, a])
    );
    const bad = new Set<string>();
    for (const a of visualRoomAllocations) {
      const right = byCoord.get(`${a.row}:${a.bench}:${a.chair + 1}`);
      if (right && right.questionPaperSet === a.questionPaperSet) {
        bad.add(a.seatCode);
        bad.add(right.seatCode);
      }
      const behind = byCoord.get(`${a.row + 1}:${a.bench}:${a.chair}`);
      if (behind && behind.questionPaperSet === a.questionPaperSet) {
        bad.add(a.seatCode);
        bad.add(behind.seatCode);
      }
    }
    return [...bad];
  }, [visualRoomAllocations]);

  async function runAction(label: string, fn: () => Promise<void>) {
    setError('');
    setNotice('');
    setBusyAction(label);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['examination', id] });
      await qc.invalidateQueries({ queryKey: ['examination-attendance-sections', id] });
      await qc.invalidateQueries({ queryKey: ['examinations'] });
      await qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
      await qc.invalidateQueries({ queryKey: ['faculty-dashboard'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setBusyAction('');
    }
  }

  function effectiveStatus(row: AllocationRow): 'PRESENT' | 'ABSENT' | 'NOT_MARKED' {
    return attendanceDraft[row.id] ?? row.attendanceStatus;
  }

  async function handleSaveAttendance() {
    if (!exam) return;
    const records = exam.allocations.map((a) => ({
      allocationId: a.id,
      status: effectiveStatus(a),
    }));
    await runAction('attendance', async () => {
      await api.patch(`/examinations/${exam.id}/attendance`, { records });
      setAttendanceDraft({});
      setNotice('Digital attendance saved successfully.');
    });
  }

  function markAllRemainingPresent() {
    if (!exam) return;
    const next: Record<string, 'PRESENT' | 'ABSENT' | 'NOT_MARKED'> = { ...attendanceDraft };
    for (const row of exam.allocations) {
      const current = effectiveStatus(row);
      if (current !== 'ABSENT') next[row.id] = 'PRESENT';
    }
    setAttendanceDraft(next);
  }

  if (isLoading || !exam) {
    return (
      <div className="space-y-4">
        <DashboardSkeleton />
      </div>
    );
  }

  const totalMapped = exam.mappedStudentCount ?? exam.studentCount ?? exam.allocations.length;
  const totalAllocated = exam.allocations.length;
  const unallocated = Math.max(0, totalMapped - totalAllocated);
  const totalCapacity =
    exam.classroomCapacity ??
    exam.classrooms?.reduce((s, c) => s + c.usableCapacity, 0) ??
    Math.max(totalAllocated, 75);
  const availableSeats = Math.max(0, totalCapacity - totalAllocated);
  const presentCount = exam.allocations.filter((a) => effectiveStatus(a) === 'PRESENT').length;
  const absentCount = exam.allocations.filter((a) => effectiveStatus(a) === 'ABSENT').length;

  const target3DAlloc =
    exam.allocations.find((a) => a.id === selected3DStudentId) ?? exam.allocations[0];
  const target3DRoom =
    exam.classrooms?.find((c) => c.roomNumber === target3DAlloc?.roomNumber) ??
    exam.classrooms?.[0] ?? {
      rows: 5,
      benchesPerRow: 3,
      chairsPerBench: 5,
      roomNumber: target3DAlloc?.roomNumber ?? '3010',
    };

  const canGenerateSeating = ['DRAFT', 'PENDING_APPROVAL', 'ALLOCATED', 'VERIFIED', 'APPROVED', 'RETURNED_FOR_CORRECTION', 'REJECTED'].includes(exam.status);
  const canApprove = isAdmin && ['PENDING_APPROVAL', 'ALLOCATED', 'VERIFIED'].includes(exam.status) && exam.allocations.length > 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="text-xs text-[var(--text-secondary)] hover:text-[var(--accent-primary)] inline-flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Examinations
          </button>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">{exam.title}</h1>
          <div className="text-xs text-[var(--text-secondary)] flex flex-wrap gap-x-4 gap-y-1">
            <span>Subject: {exam.subjectName} ({exam.subjectCode})</span>
            <span>Sections: {exam.sectionNames?.join(', ')}</span>
            <span>Faculty: {exam.facultyName}</span>
            <span>Rooms: {exam.roomNumbers?.join(', ')}</span>
            <span>Start: {formatIstDateTime(exam.startTime)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-[var(--selected-bg)] text-[var(--accent-primary)]">
            {exam.status.replace(/_/g, ' ')}
          </span>

          {canGenerateSeating && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('generate', async () => {
                  const isRegen = exam.allocations.length > 0;
                  const endpoint = isRegen
                    ? `/examinations/${exam.id}/regenerate-seating`
                    : `/examinations/${exam.id}/generate-seating`;
                  const res = await api.post(endpoint);
                  if (res.data?.data?.regenerationComparison) {
                    setRegenComparison(res.data.data.regenerationComparison);
                  }
                  setNotice(
                    isRegen
                      ? 'Seating regenerated with a new allocation version. Verify allocation before approval.'
                      : 'Seating generated. Verify allocation before administrator approval.'
                  );
                })
              }
              className="h-9 px-3.5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              {busyAction === 'generate' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {exam.allocations.length > 0 ? 'Regenerate Seating' : 'Generate Seating'}
            </button>
          )}

          {exam.allocations.length > 0 && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('verify', async () => {
                  const res = await api.post(`/examinations/${exam.id}/verify-allocation`);
                  setVerificationReport(res.data.data);
                  setVerifyModalOpen(true);
                })
              }
              className="h-9 px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] hover:border-[var(--accent-primary)] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              {busyAction === 'verify' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 text-[#007AFF]" />}
              Verify Allocation
            </button>
          )}

          {canApprove && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('approve', async () => {
                  await api.post(`/examinations/${exam.id}/approve`);
                  setNotice('Examination approved. It can now be published to students.');
                })
              }
              className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Approve Examination
            </button>
          )}

          {isAdmin && exam.status === 'APPROVED' && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('publish', async () => {
                  await api.post(`/examinations/${exam.id}/publish`);
                  setNotice('Examination publication authorized for students.');
                })
              }
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" /> Publish to Students
            </button>
          )}

          {isAdmin && !['CANCELLED', 'COMPLETED'].includes(exam.status) && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('cancel', async () => {
                  await api.post(`/examinations/${exam.id}/cancel`, { reason: 'Cancelled by administrator' });
                  setNotice('Examination cancelled and rooms released.');
                })
              }
              className="h-9 px-3 rounded-xl border border-red-500/40 text-red-500 text-xs font-medium flex items-center gap-1"
            >
              <Ban className="w-3.5 h-3.5" /> Cancel Exam
            </button>
          )}
        </div>
      </div>

      {exam.rejectionReason && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
          Administrator Review Feedback: {exam.rejectionReason}
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs">
          {notice}
        </div>
      )}

      {regenComparison && (
        <div className="rounded-2xl border border-[var(--accent-primary)]/30 bg-[var(--selected-bg)]/40 p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[var(--accent-primary)]">
              Regeneration Comparison — Version v{regenComparison.versionNumber}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              {formatIstDateTime(regenComparison.generatedAt)}
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
            <div className="rounded-xl bg-[var(--bg-secondary)] p-2.5 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Allocated</div>
              <div className="font-bold">{regenComparison.totalAllocated}</div>
            </div>
            <div className="rounded-xl bg-[var(--bg-secondary)] p-2.5 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Seats Changed</div>
              <div className="font-bold">
                {regenComparison.seatsChanged} ({regenComparison.seatChangePct}%)
              </div>
            </div>
            <div className="rounded-xl bg-[var(--bg-secondary)] p-2.5 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Sets Changed</div>
              <div className="font-bold">
                {regenComparison.setsChanged} ({regenComparison.setChangePct}%)
              </div>
            </div>
            <div className="rounded-xl bg-[var(--bg-secondary)] p-2.5 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Bench Patterns Changed</div>
              <div className="font-bold">{regenComparison.benchPatternsChanged ?? regenComparison.bothChanged}</div>
            </div>
            <div className="rounded-xl bg-[var(--bg-secondary)] p-2.5 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Unchanged Sets</div>
              <div className="font-bold">{regenComparison.unavoidableUnchangedSets}</div>
            </div>
            <div className="rounded-xl bg-[var(--bg-secondary)] p-2.5 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Mandatory Conflicts</div>
              <div
                className={`font-bold ${
                  regenComparison.mandatoryConflicts === 0 ? 'text-emerald-600' : 'text-red-500'
                }`}
              >
                {regenComparison.mandatoryConflicts}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Examination Statistics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Mapped / Allocated</div>
          <div className="text-xl font-bold mt-0.5">
            {totalMapped} / {totalAllocated}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Unallocated: {unallocated}</div>
        </div>
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Classroom Capacity</div>
          <div className="text-xl font-bold mt-0.5">{totalCapacity}</div>
          <div className="text-[11px] text-[var(--text-secondary)]">Available: {availableSeats}</div>
        </div>
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Set A / B / C</div>
          <div className="text-sm font-semibold mt-1.5">
            {exam.setDistribution?.SET_A ?? 0} / {exam.setDistribution?.SET_B ?? 0} / {exam.setDistribution?.SET_C ?? 0}
          </div>
          {exam.validationResult && (
            <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
              Conflicts: {exam.validationResult.adjacentConflicts} • Repeats: {exam.validationResult.consecutiveRepetitions} ({exam.validationResult.historicalCompliancePct}%)
            </div>
          )}
        </div>
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Present</div>
          <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">{presentCount}</div>
        </div>
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Absent</div>
          <div className="text-xl font-bold text-red-500 mt-0.5">{absentCount}</div>
        </div>
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Publication</div>
          <div className="text-xs font-semibold mt-1">
            {exam.publicationConfirmed ? 'Authorized' : 'Pending Approval'}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            {formatIstDateTime(exam.publicationTime)}
          </div>
        </div>
      </div>

      {/* Tabs + Downloads */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-1 gap-1">
          {(
            [
              { id: 'OVERVIEW', label: 'Overview' },
              { id: 'STUDENTS', label: `Students (${totalAllocated})` },
              { id: 'SEATING', label: '2D View' },
              { id: '3D', label: '3D View' },
              { id: 'ATTENDANCE', label: 'Attendance PDF' },
              { id: 'ACTIVITY', label: 'Examination Activity' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                tab === t.id ? 'bg-[var(--accent-primary)] text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              void downloadAuthenticatedFile(
                `/reports/examinations/${exam.id}/attendance.zip`,
                `Attendance_${exam.subjectCode}_${exam.examType}.zip`
              )
            }
            className="h-9 px-3 rounded-xl bg-[#007AFF] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <FileDown className="w-3.5 h-3.5" /> Download All PDFs (ZIP)
          </button>
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile(`/reports/examinations/${exam.id}/attendance.pdf`, `attendance-${exam.id}.pdf`)}
            className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
          >
            <FileDown className="w-3.5 h-3.5" /> Combined PDF
          </button>
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile(`/reports/examinations/${exam.id}/seating.xlsx`, `seating-${exam.id}.xlsx`)}
            className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Seating Excel
          </button>
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile(`/reports/examinations/${exam.id}/attendance.xlsx`, `attendance-${exam.id}.xlsx`)}
            className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Attendance Excel
          </button>
        </div>
      </div>

      {/* Tab Content */}
      {tab === 'OVERVIEW' && (
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="space-y-2">
            <h3 className="font-semibold text-sm">Examination Information</h3>
            <div><span className="text-[var(--text-secondary)]">Title:</span> {exam.title}</div>
            <div><span className="text-[var(--text-secondary)]">Subject:</span> {exam.subjectName} ({exam.subjectCode})</div>
            <div><span className="text-[var(--text-secondary)]">Unit / Type:</span> {exam.examType.replace(/_/g, ' ')}</div>
            <div><span className="text-[var(--text-secondary)]">Faculty:</span> {exam.facultyName}</div>
            <div><span className="text-[var(--text-secondary)]">Sections / Group:</span> {exam.sectionNames?.join(', ')} ({exam.group})</div>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-sm">Schedule &amp; Classroom</h3>
            <div><span className="text-[var(--text-secondary)]">Exam Start:</span> {formatIstDateTime(exam.startTime)}</div>
            <div><span className="text-[var(--text-secondary)]">Exam End:</span> {formatIstDateTime(exam.endTime)}</div>
            <div><span className="text-[var(--text-secondary)]">Publication Time:</span> {formatIstDateTime(exam.publicationTime)}</div>
            <div><span className="text-[var(--text-secondary)]">Classrooms:</span> {exam.roomNumbers?.join(', ')}</div>
            {exam.instructions && (
              <div><span className="text-[var(--text-secondary)]">Instructions:</span> {exam.instructions}</div>
            )}
          </div>
        </div>
      )}

      {tab === '3D' && (
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 space-y-4">
          {!target3DAlloc ? (
            <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
              Generate seating first to preview the dynamic 3D classroom.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Box className="w-4 h-4 text-[var(--accent-primary)]" />
                  Room {target3DRoom.roomNumber} — Seat {target3DAlloc.seatCode} ({target3DAlloc.questionPaperSet.replace('SET_', 'Set ')})
                </div>
                <select
                  value={target3DAlloc.id}
                  onChange={(e) => setSelected3DStudentId(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
                >
                  {exam.allocations.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.registrationNumber} — {a.studentName} ({a.seatCode})
                    </option>
                  ))}
                </select>
              </div>
              <Suspense
                fallback={
                  <div className="h-[420px] flex items-center justify-center">
                    <TextShimmer text="Loading 3D classroom..." />
                  </div>
                }
              >
                <Classroom3DScene
                  rows={target3DRoom.rows}
                  benchesPerRow={target3DRoom.benchesPerRow}
                  chairsPerBench={target3DRoom.chairsPerBench}
                  targetRow={target3DAlloc.row}
                  targetBench={target3DAlloc.bench}
                  targetChair={target3DAlloc.chair}
                  seatCode={target3DAlloc.seatCode}
                  questionPaperSet={target3DAlloc.questionPaperSet}
                  mode="STAFF"
                  allocations={visualRoomAllocations}
                  conflictSeatCodes={visualConflictSeatCodes}
                  setFilter={setFilter}
                  showSets={showSets}
                  searchQuery={search}
                  onSelectSeat={(alloc, code) => setSelectedSeatInfo({ alloc, seatCode: code })}
                />
              </Suspense>
            </>
          )}
        </div>
      )}

      {tab === 'ACTIVITY' && (
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-4">
          <h3 className="text-sm font-semibold">Allocation Versions &amp; Audit Activity</h3>
          {(exam.versionHistory?.length ?? 0) > 0 && (
            <div className="space-y-2">
              {exam.versionHistory!.map((v) => (
                <div key={v.versionNumber} className="p-3 rounded-xl border border-[var(--border-color)] text-xs flex items-center justify-between">
                  <span className="font-semibold">
                    Version #{v.versionNumber} {v.isCurrent ? '(Current)' : ''} • Seed: {v.seed}
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    <Clock className="w-3 h-3 inline mr-1" />
                    {formatIstDateTime(v.generatedAt)} by {v.generatedBy}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="space-y-2">
            {(exam.activityLogs ?? []).length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)]">No audit events recorded yet.</div>
            ) : (
              exam.activityLogs!.map((log) => (
                <div key={log.id} className="p-2.5 rounded-xl border border-[var(--border-color)]/60 text-xs flex items-center justify-between">
                  <span className="flex items-center gap-2 font-mono">
                    <Shield className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    {log.action} ({log.actor?.fullName || log.actorRole})
                  </span>
                  <span className="text-[var(--text-secondary)]">{formatIstDateTime(log.createdAt)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {(tab === 'STUDENTS' || tab === 'SEATING' || tab === 'ATTENDANCE') && (
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter Reg. No. or Name..."
                  className="h-9 pl-9 pr-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
                />
              </div>
              <select
                value={roomFilter}
                onChange={(e) => setRoomFilter(e.target.value)}
                className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
              >
                <option value="">All Classrooms</option>
                {exam.roomNumbers?.map((r) => (
                  <option key={r} value={r}>Room {r}</option>
                ))}
              </select>
              <select
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
                className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
              >
                <option value="">All Sections</option>
                {exam.sectionNames?.map((s) => (
                  <option key={s} value={s}>Section {s}</option>
                ))}
              </select>
              {tab === 'SEATING' && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(['ALL', 'SET_A', 'SET_B', 'SET_C'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setSetFilter(f)}
                      className={`h-8 px-2.5 rounded-lg border font-semibold ${
                        setFilter === f
                          ? 'bg-[#007AFF] text-white border-[#007AFF]'
                          : 'border-[var(--border-color)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {f === 'ALL' ? 'All Sets' : f.replace('SET_', 'Set ')}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowSets((v) => !v)}
                    className={`h-8 px-2.5 rounded-lg border font-medium ${
                      showSets ? 'border-[#007AFF] text-[#007AFF]' : 'border-[var(--border-color)]'
                    }`}
                  >
                    Show Sets
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowChairNumbers((v) => !v)}
                    className={`h-8 px-2.5 rounded-lg border font-medium ${
                      showChairNumbers ? 'border-[#007AFF] text-[#007AFF]' : 'border-[var(--border-color)]'
                    }`}
                  >
                    Chair #
                  </button>
                </div>
              )}
            </div>

            {tab === 'ATTENDANCE' && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={markAllRemainingPresent}
                  className="h-9 px-3 rounded-xl border border-[var(--border-color)] text-xs font-medium hover:border-[var(--accent-primary)]"
                >
                  Mark Unmarked Present
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleSaveAttendance()}
                  className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  {busyAction === 'attendance' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Attendance
                </button>
              </div>
            )}
          </div>

          {tab === 'SEATING' && target3DAlloc && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#007AFF]" /> Set A ({visualRoomAllocations.filter((a) => a.questionPaperSet === 'SET_A').length})</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#16853D]" /> Set B ({visualRoomAllocations.filter((a) => a.questionPaperSet === 'SET_B').length})</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#8052CC]" /> Set C ({visualRoomAllocations.filter((a) => a.questionPaperSet === 'SET_C').length})</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-slate-400/40 border border-slate-400" /> Empty</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-slate-700" /> Disabled</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded border-2 border-red-600" /> Conflict ({visualConflictSeatCodes.length})</span>
              </div>

              <Classroom2DMap
                rows={target3DRoom.rows}
                benchesPerRow={target3DRoom.benchesPerRow}
                chairsPerBench={target3DRoom.chairsPerBench}
                targetRow={target3DAlloc.row}
                targetBench={target3DAlloc.bench}
                targetChair={target3DAlloc.chair}
                seatCode={target3DAlloc.seatCode}
                mode="STAFF"
                allocations={visualRoomAllocations}
                conflictSeatCodes={visualConflictSeatCodes}
                setFilter={setFilter}
                showSets={showSets}
                showChairNumbers={showChairNumbers}
                searchQuery={search}
                selectedSeatCode={selectedSeatInfo?.seatCode}
                onSelectSeat={(alloc, code) => setSelectedSeatInfo({ alloc, seatCode: code })}
              />

              {selectedSeatInfo && (
                <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/60 text-xs flex flex-wrap items-center justify-between gap-2">
                  {selectedSeatInfo.alloc ? (
                    <div className="space-y-0.5">
                      <div className="font-semibold">
                        {selectedSeatInfo.alloc.studentName} ({selectedSeatInfo.alloc.registrationNumber})
                      </div>
                      <div className="text-[var(--text-secondary)]">
                        {exam.subjectName} · Section {selectedSeatInfo.alloc.sectionName} · Room {selectedSeatInfo.alloc.roomNumber} · Row {selectedSeatInfo.alloc.row}, Bench {selectedSeatInfo.alloc.bench}, Chair {selectedSeatInfo.alloc.chair} ·{' '}
                        <strong>{selectedSeatInfo.alloc.questionPaperSet.replace('SET_', 'Set ')}</strong>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[var(--text-secondary)]">
                      Seat {selectedSeatInfo.seatCode} is currently unoccupied or disabled.
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedSeatInfo(null)}
                    className="px-2.5 py-1 rounded-lg border border-[var(--border-color)]"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'ATTENDANCE' && attendanceSections.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {attendanceSections.map((sec) => (
                <div
                  key={sec.sectionId}
                  className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/40 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-semibold">
                      Section {sec.sectionName}{' '}
                      {sec.isDraft && <span className="text-amber-600">(DRAFT)</span>}
                    </div>
                    <div className="text-[var(--text-secondary)]">
                      {sec.facultyName} · Room {sec.classroomNames.join(', ') || 'TBA'} · {sec.studentCount} students
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAuthenticatedFile(
                          `/reports/examinations/${exam.id}/attendance.pdf?sectionId=${sec.sectionId}&preview=1`,
                          sec.fileName
                        )
                      }
                      className="h-8 px-2.5 rounded-lg border border-[var(--border-color)] font-medium"
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAuthenticatedFile(
                          `/reports/examinations/${exam.id}/attendance.pdf?sectionId=${sec.sectionId}`,
                          sec.fileName
                        )
                      }
                      className="h-8 px-2.5 rounded-lg bg-[#007AFF] text-white font-semibold"
                    >
                      PDF
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {sortedAllocations.length === 0 ? (
            <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
              No seating allocations yet. Click <strong>Generate Seating</strong> to allocate seats from the permanent roster.
            </div>
          ) : (
            <div className="overflow-x-auto">
              {tab === 'ATTENDANCE' ? (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                      <th className="py-2.5 px-3 font-medium">S.No.</th>
                      <th className="py-2.5 px-3 font-medium">Registration Number</th>
                      <th className="py-2.5 px-3 font-medium">Student Name</th>
                      <th className="py-2.5 px-3 font-medium">Set Number</th>
                      <th className="py-2.5 px-3 font-medium text-right">Attendance Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedAllocations.map((a, idx) => {
                      const status = effectiveStatus(a);
                      return (
                        <tr key={a.id} className="border-b border-[var(--border-color)]/60">
                          <td className="py-2 px-3 text-xs text-[var(--text-secondary)]">{idx + 1}</td>
                          <td className="py-2 px-3 font-mono font-semibold text-xs">{a.registrationNumber}</td>
                          <td className="py-2 px-3 font-medium">{a.studentName}</td>
                          <td className="py-2 px-3 text-xs">{a.questionPaperSet.replace('SET_', 'Set ')}</td>
                          <td className="py-2 px-3 text-right">
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => setAttendanceDraft((prev) => ({ ...prev, [a.id]: 'PRESENT' }))}
                                className={`px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1 ${
                                  status === 'PRESENT'
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'border-[var(--border-color)]'
                                }`}
                              >
                                <UserCheck className="w-3 h-3" /> Present
                              </button>
                              <button
                                type="button"
                                onClick={() => setAttendanceDraft((prev) => ({ ...prev, [a.id]: 'ABSENT' }))}
                                className={`px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1 ${
                                  status === 'ABSENT'
                                    ? 'bg-red-600 text-white border-red-600'
                                    : 'border-[var(--border-color)]'
                                }`}
                              >
                                <UserX className="w-3 h-3" /> Absent
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                      <th className="py-2.5 px-3 font-medium">S.No.</th>
                      <th className="py-2.5 px-3 font-medium">Registration Number</th>
                      <th className="py-2.5 px-3 font-medium">Student Name</th>
                      <th className="py-2.5 px-3 font-medium">Section</th>
                      <th className="py-2.5 px-3 font-medium">Room</th>
                      <th className="py-2.5 px-3 font-medium">Seat Code</th>
                      <th className="py-2.5 px-3 font-medium">Set</th>
                      <th className="py-2.5 px-3 font-medium">Prior Unit Sets</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedAllocations.map((a, idx) => (
                      <tr key={a.id} className="border-b border-[var(--border-color)]/60">
                        <td className="py-2 px-3 text-xs text-[var(--text-secondary)]">{idx + 1}</td>
                        <td className="py-2 px-3 font-mono font-semibold text-xs">{a.registrationNumber}</td>
                        <td className="py-2 px-3">{a.studentName}</td>
                        <td className="py-2 px-3 text-xs">{a.sectionName}</td>
                        <td className="py-2 px-3 text-xs">Room {a.roomNumber}</td>
                        <td className="py-2 px-3 font-mono text-xs">{a.seatCode}</td>
                        <td className="py-2 px-3">
                          <span className="px-2 py-0.5 rounded-lg bg-[var(--selected-bg)] text-[var(--accent-primary)] text-xs font-semibold">
                            {a.questionPaperSet.replace('SET_', 'Set ')}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-[11px] text-[var(--text-secondary)]">
                          {a.previousSets && a.previousSets.length > 0
                            ? a.previousSets
                                .map((p) => `${p.examType.replace('_', ' ')}: ${p.questionPaperSet.replace('SET_', '')}`)
                                .join(', ')
                            : 'First Unit'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}

      {/* Independent Allocation Verification Report Modal */}
      <Modal
        open={verifyModalOpen && Boolean(verificationReport)}
        onClose={() => setVerifyModalOpen(false)}
        title="Allocation Verification Report"
        maxWidth="max-w-2xl"
      >
        {verificationReport && (
          <div className="space-y-4">
            <div
              className={`p-4 rounded-xl border flex items-start gap-3 ${
                verificationReport.verified
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
              }`}
            >
              {verificationReport.verified ? (
                <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-semibold text-sm">
                  {verificationReport.verified
                    ? 'Allocation Verified Successfully'
                    : 'Allocation Verification Failed'}
                </div>
                <div className="text-xs opacity-90 mt-0.5">
                  Version #{verificationReport.versionNumber} · Verified at{' '}
                  {new Date(verificationReport.verifiedAt).toLocaleString()}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">{verificationReport.totalAllocatedStudents}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Students Verified</div>
              </div>
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">{verificationReport.totalMandatoryConflicts}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Mandatory Conflicts</div>
              </div>
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">{verificationReport.horizontalConflicts ?? 0}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Horizontal Conflicts</div>
              </div>
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">
                  {verificationReport.verticalConflicts ?? 0} (F:{verificationReport.frontConflicts ?? 0} / B:{verificationReport.behindConflicts ?? 0})
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">Vertical Conflicts</div>
              </div>
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">{verificationReport.historicalSetConflicts}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Historical Set Conflicts</div>
              </div>
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">{verificationReport.duplicateStudents}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Duplicate Students</div>
              </div>
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">{verificationReport.duplicateSeats}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Duplicate Seats</div>
              </div>
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">{verificationReport.disabledSeatViolations}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Disabled Seat Violations</div>
              </div>
              <div className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800 p-3">
                <div className="text-lg font-bold">{verificationReport.missingStudents}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Missing Students</div>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-color)] p-3 text-xs flex flex-wrap items-center justify-between gap-2">
              <span>
                Set Distribution: <strong>A: {verificationReport.setDistribution?.SET_A ?? 0}</strong> ·{' '}
                <strong>B: {verificationReport.setDistribution?.SET_B ?? 0}</strong> ·{' '}
                <strong>C: {verificationReport.setDistribution?.SET_C ?? 0}</strong>
              </span>
              <span className="text-[var(--text-secondary)]">
                Historical Seat Repetition Warnings: <strong>{verificationReport.previousSeatRepetitions}</strong>
              </span>
            </div>

            {verificationReport.conflicts && verificationReport.conflicts.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-xl border border-red-500/20 bg-red-500/5 p-3 space-y-1.5 text-xs">
                {verificationReport.conflicts.map((c, i) => (
                  <div key={i} className="text-red-700 dark:text-red-300">
                    <strong>[{c.type}]</strong> {c.message}
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {canGenerateSeating && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    void runAction('regen-verify', async () => {
                      await api.post(`/examinations/${exam.id}/regenerate-seating`);
                      const res = await api.post(`/examinations/${exam.id}/verify-allocation`);
                      setVerificationReport(res.data.data);
                    })
                  }
                  className="h-9 px-4 rounded-xl bg-[#007AFF] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {busyAction === 'regen-verify' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  Regenerate &amp; Verify
                </button>
              )}
              <button
                type="button"
                onClick={() => setVerifyModalOpen(false)}
                className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
