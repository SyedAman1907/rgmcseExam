import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, XCircle, RotateCcw, Eye, FileDown, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { downloadAuthenticatedFile, formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface ExamItem {
  id: string;
  title: string;
  examType: string;
  subjectName: string;
  subjectCode: string;
  facultyName: string;
  sectionNames: string[];
  roomNumbers: string[];
  studentCount: number;
  startTime: string;
  status: string;
  rejectionReason?: string;
}

export default function PendingApprovalsPage() {
  const qc = useQueryClient();
  const [rejectTarget, setRejectTarget] = useState<{ exam: ExamItem; returnForCorrection: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const { data: exams = [], isLoading } = useQuery<ExamItem[]>({
    queryKey: ['examinations'],
    queryFn: async () => (await api.get('/examinations')).data.data ?? [],
  });

  const pending = exams.filter((e) =>
    ['PENDING_REVIEW', 'PENDING_APPROVAL', 'ALLOCATED'].includes(e.status)
  );
  const recentDecisions = exams.filter((e) => ['APPROVED', 'REJECTED', 'RETURNED_FOR_CORRECTION', 'PUBLISHED'].includes(e.status));

  async function handleApprove(exam: ExamItem) {
    setError('');
    setBusyId(exam.id);
    try {
      await api.post(`/examinations/${exam.id}/approve`);
      await qc.invalidateQueries({ queryKey: ['examinations'] });
      await qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRejectSubmit() {
    if (!rejectTarget) return;
    if (!reason.trim()) {
      setError('Please enter a reason for rejecting or returning this examination.');
      return;
    }
    setError('');
    setBusyId(rejectTarget.exam.id);
    try {
      await api.post(`/examinations/${rejectTarget.exam.id}/reject`, {
        reason: reason.trim(),
        returnForCorrection: rejectTarget.returnForCorrection,
      });
      await qc.invalidateQueries({ queryKey: ['examinations'] });
      await qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
      setRejectTarget(null);
      setReason('');
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Pending Examination Approvals</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Review faculty-submitted seating allocations and attendance registers before publication
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Awaiting Administrator Review ({pending.length})</h2>
        </div>

        {isLoading ? (
          <DashboardSkeleton />
        ) : pending.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
            All submitted examinations have been reviewed. No pending approvals right now.
          </div>
        ) : (
          <div className="space-y-3">
            {pending.map((exam) => (
              <div
                key={exam.id}
                className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm">{exam.title}</span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      PENDING APPROVAL
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Submitted for Faculty: <span className="font-medium text-[var(--text-primary)]">{exam.facultyName}</span> • Sections: {exam.sectionNames?.join(', ')} • Rooms: {exam.roomNumbers?.join(', ')} • {exam.studentCount} students
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Scheduled Start: {formatIstDateTime(exam.startTime)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/admin/examinations/${exam.id}`}
                    className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                  >
                    <Eye className="w-3.5 h-3.5" /> Inspect Seating
                  </Link>
                  <button
                    type="button"
                    onClick={() => void downloadAuthenticatedFile(`/reports/examinations/${exam.id}/attendance.pdf`, `attendance-${exam.id}.pdf`)}
                    className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                  >
                    <FileDown className="w-3.5 h-3.5" /> Preview PDF
                  </button>
                  <button
                    type="button"
                    disabled={busyId === exam.id}
                    onClick={() => {
                      setReason('');
                      setRejectTarget({ exam, returnForCorrection: true });
                    }}
                    className="h-9 px-3 rounded-xl border border-amber-500/40 text-amber-600 dark:text-amber-400 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Return
                  </button>
                  <button
                    type="button"
                    disabled={busyId === exam.id}
                    onClick={() => {
                      setReason('');
                      setRejectTarget({ exam, returnForCorrection: false });
                    }}
                    className="h-9 px-3 rounded-xl border border-red-500/40 text-red-500 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                  <button
                    type="button"
                    disabled={busyId === exam.id}
                    onClick={() => void handleApprove(exam)}
                    className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {busyId === exam.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    Approve Exam
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Reviewed History */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-3">
        <h2 className="text-base font-semibold">Recent Review Decisions</h2>
        <div className="space-y-2">
          {recentDecisions.slice(0, 8).map((exam) => (
            <div
              key={exam.id}
              className="p-3 rounded-xl border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div>
                <div className="font-semibold">{exam.title}</div>
                {exam.rejectionReason && (
                  <div className="text-red-500 mt-0.5">Note: {exam.rejectionReason}</div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full font-semibold bg-[var(--selected-bg)] text-[var(--accent-primary)]">
                  {exam.status}
                </span>
                <Link
                  to={`/admin/examinations/${exam.id}`}
                  className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] font-medium"
                >
                  Open
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>

      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title={rejectTarget?.returnForCorrection ? 'Return Examination for Correction' : 'Reject Examination'}
        subtitle={rejectTarget?.exam.title}
        footer={
          <>
            <button
              type="button"
              onClick={() => setRejectTarget(null)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => void handleRejectSubmit()}
              className="h-9 px-4 rounded-xl bg-red-600 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {busyId !== null && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {rejectTarget?.returnForCorrection ? 'Confirm Return' : 'Confirm Rejection'}
            </button>
          </>
        }
      >
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Mandatory Feedback / Reason
          </label>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Specify classroom clash, missing students, or seating correction needed..."
            className="w-full p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          />
        </div>
      </Modal>
    </div>
  );
}
