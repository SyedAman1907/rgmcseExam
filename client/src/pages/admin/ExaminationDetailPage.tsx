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
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { downloadAuthenticatedFile, formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton, TextShimmer } from '../../components/TextShimmer';
import { Classroom2DMap } from '../../components/Classroom2DMap';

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

  const [tab, setTab] = useState<DetailTab>('SEATING');
  const [search, setSearch] = useState('');
  const [roomFilter, setRoomFilter] = useState('');
  const [selected3DStudentId, setSelected3DStudentId] = useState('');
  const [attendanceDraft, setAttendanceDraft] = useState<Record<string, 'PRESENT' | 'ABSENT' | 'NOT_MARKED'>>({});
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const { data: exam, isLoading } = useQuery<ExamDetail>({
    queryKey: ['examination', id],
    enabled: Boolean(id),
    queryFn: async () => (await api.get(`/examinations/${id}`)).data.data,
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
        return matchSearch && matchRoom;
      });
  }, [exam, search, roomFilter]);

  async function runAction(label: string, fn: () => Promise<void>) {
    setError('');
    setNotice('');
    setBusyAction(label);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['examination', id] });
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

  const canGenerateSeating = ['DRAFT', 'PENDING_REVIEW', 'PENDING_APPROVAL', 'ALLOCATED', 'RETURNED_FOR_CORRECTION', 'REJECTED'].includes(exam.status);
  const canApprove = isAdmin && ['PENDING_REVIEW', 'PENDING_APPROVAL', 'ALLOCATED'].includes(exam.status);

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
                  await api.post(`/examinations/${exam.id}/generate-seating`);
                  setNotice('Seating generated and submitted for administrator review.');
                })
              }
              className="h-9 px-3.5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {busyAction === 'generate' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {exam.allocations.length > 0 ? 'Regenerate Seating' : 'Generate Seating'}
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
              { id: 'SEATING', label: 'Seating Arrangement' },
              { id: '3D', label: '3D Classroom' },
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
            onClick={() => void downloadAuthenticatedFile(`/reports/examinations/${exam.id}/attendance.pdf`, `attendance-${exam.id}.pdf`)}
            className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
          >
            <FileDown className="w-3.5 h-3.5" /> Attendance PDF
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
            <Classroom2DMap
              rows={target3DRoom.rows}
              benchesPerRow={target3DRoom.benchesPerRow}
              chairsPerBench={target3DRoom.chairsPerBench}
              targetRow={target3DAlloc.row}
              targetBench={target3DAlloc.bench}
              targetChair={target3DAlloc.chair}
              seatCode={target3DAlloc.seatCode}
            />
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
    </div>
  );
}
