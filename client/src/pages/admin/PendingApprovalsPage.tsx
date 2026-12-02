import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  XCircle,
  RotateCcw,
  Eye,
  FileDown,
  Loader2,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  Archive,
} from 'lucide-react';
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

interface DetailedConflict {
  conflictId: string;
  type: string;
  subject?: string;
  examUnit?: string;
  sectionId?: string;
  sectionName?: string;
  group?: string;
  registrationNumber?: string;
  seatCode?: string;
  roomNumber?: string;
  message: string;
  explanation?: string;
  recommendedResolution?: string;
}

interface SectionSummary {
  sectionId: string;
  sectionName: string;
  group: string;
  facultyName: string;
  roomNumbers: string[];
  expectedStudents: number;
  allocatedStudents: number;
  missingStudents: number;
  conflictCount: number;
  setDistribution: Record<'SET_A' | 'SET_B' | 'SET_C', number>;
  verified: boolean;
}

interface ConflictReport {
  verified: boolean;
  overallStatus: 'VERIFIED' | 'FAILED';
  versionNumber: number;
  verifiedAt: string;
  totalEligibleStudents: number;
  totalAllocatedStudents: number;
  missingStudents: number;
  duplicateStudents: number;
  duplicateSeats: number;
  horizontalConflicts: number;
  verticalConflicts: number;
  historicalSetConflicts: number;
  classroomConflicts: number;
  disabledSeatViolations: number;
  totalMandatoryConflicts: number;
  setDistribution: Record<'SET_A' | 'SET_B' | 'SET_C', number>;
  sectionSummaries?: SectionSummary[];
  conflicts: DetailedConflict[];
}

interface AttendanceSectionItem {
  sectionId: string;
  sectionName: string;
  facultyName: string;
  classroomNames: string[];
  studentCount: number;
  isDraft: boolean;
  fileName: string;
}

export default function PendingApprovalsPage() {
  const qc = useQueryClient();
  const [rejectTarget, setRejectTarget] = useState<{ exam: ExamItem; returnForCorrection: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [conflictExam, setConflictExam] = useState<ExamItem | null>(null);
  const [conflictReport, setConflictReport] = useState<ConflictReport | null>(null);
  const [loadingConflicts, setLoadingConflicts] = useState(false);

  const [pdfExam, setPdfExam] = useState<ExamItem | null>(null);
  const [pdfSections, setPdfSections] = useState<AttendanceSectionItem[]>([]);
  const [loadingPdfs, setLoadingPdfs] = useState(false);

  const { data: exams = [], isLoading } = useQuery<ExamItem[]>({
    queryKey: ['examinations'],
    queryFn: async () => (await api.get('/examinations')).data.data ?? [],
  });

  const pending = exams.filter((e) =>
    ['PENDING_REVIEW', 'PENDING_APPROVAL', 'ALLOCATED', 'VERIFIED'].includes(e.status)
  );
  const recentDecisions = exams.filter((e) =>
    ['APPROVED', 'REJECTED', 'RETURNED_FOR_CORRECTION', 'PUBLISHED'].includes(e.status)
  );

  async function refreshAll() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['examinations'] }),
      qc.invalidateQueries({ queryKey: ['admin-dashboard'] }),
    ]);
  }

  async function openConflictsModal(exam: ExamItem, runVerify = false) {
    setError('');
    setNotice('');
    setConflictExam(exam);
    setLoadingConflicts(true);
    try {
      const res = runVerify
        ? await api.post(`/examinations/${exam.id}/verify-allocation`)
        : await api.get(`/examinations/${exam.id}/conflicts`);
      setConflictReport(res.data.data);
      if (runVerify) await refreshAll();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setLoadingConflicts(false);
    }
  }

  async function openPdfModal(exam: ExamItem) {
    setError('');
    setPdfExam(exam);
    setLoadingPdfs(true);
    try {
      const res = await api.get(`/reports/examinations/${exam.id}/attendance-sections`);
      setPdfSections(res.data.data ?? []);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setLoadingPdfs(false);
    }
  }

  async function handleRegenerate(exam: ExamItem, sectionId?: string) {
    setError('');
    setNotice('');
    setBusyId(exam.id);
    try {
      if (sectionId) {
        await api.post(`/examinations/${exam.id}/regenerate-section`, { sectionId });
        setNotice(`Regenerated seating for section in ${exam.title}.`);
      } else {
        await api.post(`/examinations/${exam.id}/regenerate-seating`);
        setNotice(`Regenerated complete seating for ${exam.title}.`);
      }
      await refreshAll();
      if (conflictExam?.id === exam.id) {
        await openConflictsModal(exam, true);
      }
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleApprove(exam: ExamItem) {
    setError('');
    setNotice('');
    setBusyId(exam.id);
    try {
      await api.post(`/examinations/${exam.id}/approve`);
      setNotice(`Approved ${exam.title}. Ready for publication.`);
      await refreshAll();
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
      await refreshAll();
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
          Inspect conflicts, verify allocations, preview section-wise attendance PDFs, and approve examinations
        </p>
      </div>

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
                className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm">{exam.title}</span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-400">
                        {exam.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      Faculty: <span className="font-medium text-[var(--text-primary)]">{exam.facultyName}</span> • Sections: {exam.sectionNames?.join(', ')} • Rooms: {exam.roomNumbers?.join(', ')} • {exam.studentCount} students
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      Scheduled Start: {formatIstDateTime(exam.startTime)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === exam.id}
                    onClick={() => void openConflictsModal(exam, false)}
                    className="h-9 px-3 rounded-xl border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> View Conflicts
                  </button>
                  <Link
                    to={`/admin/examinations/${exam.id}`}
                    className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                  >
                    <Eye className="w-3.5 h-3.5" /> Inspect Seating
                  </Link>
                  <button
                    type="button"
                    disabled={busyId === exam.id}
                    onClick={() => void handleRegenerate(exam)}
                    className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busyId === exam.id ? 'animate-spin' : ''}`} />
                    Regenerate Seating
                  </button>
                  <button
                    type="button"
                    disabled={busyId === exam.id}
                    onClick={() => void openConflictsModal(exam, true)}
                    className="h-9 px-3 rounded-xl border border-[#007AFF]/40 text-[#007AFF] text-xs font-semibold flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" /> Verify Allocation
                  </button>
                  <button
                    type="button"
                    onClick={() => void openPdfModal(exam)}
                    className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                  >
                    <FileDown className="w-3.5 h-3.5" /> Preview Attendance PDFs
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
                    <RotateCcw className="w-3.5 h-3.5" /> Return to Faculty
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

      {/* Detailed Conflict & Verification Modal */}
      <Modal
        open={Boolean(conflictExam)}
        onClose={() => setConflictExam(null)}
        title="Allocation Verification & Conflict Inspection"
        subtitle={conflictExam?.title}
        maxWidth="max-w-3xl"
      >
        {loadingConflicts ? (
          <DashboardSkeleton />
        ) : conflictReport ? (
          <div className="space-y-4">
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
                conflictReport.verified
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
              }`}
            >
              <span className="font-semibold">
                {conflictReport.verified
                  ? `Allocation Verified Successfully (Version #${conflictReport.versionNumber})`
                  : `Allocation Verification Failed — ${conflictReport.totalMandatoryConflicts} Mandatory Conflict(s)`}
              </span>
              <span>
                Set A: {conflictReport.setDistribution?.SET_A ?? 0} · B: {conflictReport.setDistribution?.SET_B ?? 0} · C: {conflictReport.setDistribution?.SET_C ?? 0}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
              <div className="p-2.5 rounded-xl bg-[#F5F5F7] dark:bg-neutral-800">
                <div className="text-base font-bold">{conflictReport.totalEligibleStudents} / {conflictReport.totalAllocatedStudents}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Expected / Allocated</div>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F5F5F7] dark:bg-neutral-800">
                <div className="text-base font-bold">{conflictReport.horizontalConflicts}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Horizontal</div>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F5F5F7] dark:bg-neutral-800">
                <div className="text-base font-bold">{conflictReport.verticalConflicts}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Vertical</div>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F5F5F7] dark:bg-neutral-800">
                <div className="text-base font-bold">{conflictReport.historicalSetConflicts}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Historical Sets</div>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F5F5F7] dark:bg-neutral-800">
                <div className="text-base font-bold">{conflictReport.classroomConflicts}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Classroom Overlap</div>
              </div>
            </div>

            {conflictReport.sectionSummaries && conflictReport.sectionSummaries.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold">Per-Section Verification</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {conflictReport.sectionSummaries.map((sec) => (
                    <div key={sec.sectionId} className="p-3 rounded-xl border border-[var(--border-color)] text-xs space-y-1.5">
                      <div className="flex items-center justify-between font-semibold">
                        <span>Section {sec.sectionName} ({sec.group})</span>
                        <span className={sec.verified ? 'text-emerald-600' : 'text-red-500'}>
                          {sec.verified ? 'Verified' : `${sec.conflictCount} conflict(s)`}
                        </span>
                      </div>
                      <div className="text-[var(--text-secondary)]">
                        {sec.facultyName} · Room {sec.roomNumbers.join(', ')} · {sec.allocatedStudents}/{sec.expectedStudents} students
                      </div>
                      {conflictExam && (
                        <button
                          type="button"
                          disabled={busyId === conflictExam.id}
                          onClick={() => void handleRegenerate(conflictExam, sec.sectionId)}
                          className="w-full h-7 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent-primary)] font-medium text-[11px]"
                        >
                          Regenerate {sec.sectionName}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {conflictReport.conflicts.length > 0 && (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                <div className="text-xs font-semibold">Exact Conflict Details</div>
                {conflictReport.conflicts.map((c) => (
                  <div key={c.conflictId} className="p-3 rounded-xl border border-red-500/20 bg-red-500/5 text-xs space-y-1">
                    <div className="font-semibold text-red-600 dark:text-red-400">
                      {c.conflictId} · {c.type} {c.sectionName ? `· Section ${c.sectionName}` : ''} {c.roomNumber ? `· Room ${c.roomNumber}` : ''}
                    </div>
                    <div>{c.explanation || c.message}</div>
                    {c.recommendedResolution && (
                      <div className="text-[var(--text-secondary)]">
                        Resolution: {c.recommendedResolution}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Section-Wise Attendance PDF Modal */}
      <Modal
        open={Boolean(pdfExam)}
        onClose={() => setPdfExam(null)}
        title="Section-Wise Attendance Registers"
        subtitle={pdfExam?.title}
        maxWidth="max-w-2xl"
      >
        {loadingPdfs ? (
          <DashboardSkeleton />
        ) : (
          <div className="space-y-3">
            {pdfSections.map((sec) => (
              <div
                key={sec.sectionId}
                className="p-3.5 rounded-xl border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <div className="font-semibold flex items-center gap-2">
                    <span>Section {sec.sectionName}</span>
                    {sec.isDraft && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 text-[10px]">
                        DRAFT — NOT VERIFIED
                      </span>
                    )}
                  </div>
                  <div className="text-[var(--text-secondary)] mt-0.5">
                    {sec.facultyName} · Room {sec.classroomNames.join(', ') || 'TBA'} · {sec.studentCount} students
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedFile(
                        `/reports/examinations/${pdfExam!.id}/attendance.pdf?sectionId=${sec.sectionId}&preview=1`,
                        sec.fileName
                      )
                    }
                    className="h-8 px-3 rounded-lg border border-[var(--border-color)] font-medium"
                  >
                    Preview PDF
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedFile(
                        `/reports/examinations/${pdfExam!.id}/attendance.pdf?sectionId=${sec.sectionId}`,
                        sec.fileName
                      )
                    }
                    className="h-8 px-3 rounded-lg bg-[#007AFF] text-white font-semibold"
                  >
                    Download PDF
                  </button>
                </div>
              </div>
            ))}

            {pdfExam && pdfSections.length > 0 && (
              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthenticatedFile(
                      `/reports/examinations/${pdfExam.id}/attendance.zip`,
                      `Attendance_${pdfExam.subjectCode}_${pdfExam.examType}.zip`
                    )
                  }
                  className="h-9 px-4 rounded-xl bg-[#007AFF] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Archive className="w-3.5 h-3.5" /> Download All PDFs as ZIP
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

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
