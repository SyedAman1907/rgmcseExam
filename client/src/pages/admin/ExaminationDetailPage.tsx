import { useMemo, useState } from 'react';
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
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { downloadAuthenticatedFile, formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface AllocationRow {
  id: string;
  registrationNumber: string;
  studentName: string;
  sectionName: string;
  roomNumber: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  questionPaperSet: 'SET_A' | 'SET_B' | 'SET_C';
  attendanceStatus: 'NOT_MARKED' | 'PRESENT' | 'ABSENT';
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
  studentCount: number;
  setDistribution: Record<'SET_A' | 'SET_B' | 'SET_C', number>;
  rejectionReason?: string;
  allocations: AllocationRow[];
}

export default function ExaminationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';

  const [tab, setTab] = useState<'SEATING' | 'ATTENDANCE'>('SEATING');
  const [search, setSearch] = useState('');
  const [roomFilter, setRoomFilter] = useState('');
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

  const presentCount = exam.allocations.filter((a) => effectiveStatus(a) === 'PRESENT').length;
  const absentCount = exam.allocations.filter((a) => effectiveStatus(a) === 'ABSENT').length;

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
            {exam.status}
          </span>

          {['DRAFT', 'ALLOCATED', 'RETURNED_FOR_CORRECTION', 'REJECTED'].includes(exam.status) && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('generate', async () => {
                  await api.post(`/examinations/${exam.id}/generate-seating`);
                  setNotice('Seating regenerated and submitted for administrator approval.');
                })
              }
              className="h-9 px-3.5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {busyAction === 'generate' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {exam.allocations.length > 0 ? 'Regenerate Seating' : 'Generate Seating'}
            </button>
          )}

          {isAdmin && exam.status === 'PENDING_APPROVAL' && (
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

          {exam.status === 'APPROVED' && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('publish', async () => {
                  await api.post(`/examinations/${exam.id}/publish`);
                  setNotice('Examination published to Public Student Seat Finder!');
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

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Allocated Students</div>
          <div className="text-xl font-bold mt-0.5">{exam.allocations.length}</div>
        </div>
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Set A / B / C</div>
          <div className="text-sm font-semibold mt-1">
            {exam.setDistribution?.SET_A ?? 0} / {exam.setDistribution?.SET_B ?? 0} / {exam.setDistribution?.SET_C ?? 0}
          </div>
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
            {exam.publicationConfirmed ? 'Published Window Active' : 'Pending Publication'}
          </div>
        </div>
      </div>

      {/* Tabs + Downloads */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-1">
          <button
            type="button"
            onClick={() => setTab('SEATING')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === 'SEATING' ? 'bg-[var(--accent-primary)] text-white' : 'text-[var(--text-secondary)]'
            }`}
          >
            Seating Matrix
          </button>
          <button
            type="button"
            onClick={() => setTab('ATTENDANCE')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === 'ATTENDANCE' ? 'bg-[var(--accent-primary)] text-white' : 'text-[var(--text-secondary)]'
            }`}
          >
            Attendance Sheet
          </button>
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

      {/* Filters & Table */}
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

        <div className="overflow-x-auto">
          {tab === 'SEATING' ? (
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
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3 font-medium">S.No.</th>
                  <th className="py-2.5 px-3 font-medium">Student Name</th>
                  <th className="py-2.5 px-3 font-medium">Registration Number</th>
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
                      <td className="py-2 px-3 font-medium">{a.studentName}</td>
                      <td className="py-2 px-3 font-mono text-xs">{a.registrationNumber}</td>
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
          )}
        </div>
      </div>
    </div>
  );
}
