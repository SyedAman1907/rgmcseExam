import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw, Eye, CheckCircle2, Send, Sparkles } from 'lucide-react';
import { api } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { ExaminationModal } from '../../components/ExaminationModal';
import { formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { TextShimmer, DashboardSkeleton } from '../../components/TextShimmer';

interface ExamItem {
  id: string;
  title: string;
  examType: string;
  session: string;
  startTime: string;
  status: string;
  subjectName: string;
  subjectCode: string;
  sectionNames?: string[];
  roomNumbers?: string[];
  studentCount?: number;
}

export default function ExaminationsPage() {
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';
  const basePrefix = isAdmin ? '/admin/examinations' : '/faculty/examinations';

  const [modalOpen, setModalOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [error, setError] = useState('');
  const queryClient = useQueryClient();

  const { data: exams = [], isLoading, refetch } = useQuery<ExamItem[]>({
    queryKey: ['examinations', statusFilter],
    queryFn: async () => {
      const res = await api.get('/examinations', {
        params: statusFilter ? { status: statusFilter } : undefined,
      });
      return res.data.data ?? [];
    },
  });

  async function quickAction(id: string, action: 'generate-seating' | 'approve' | 'publish') {
    setError('');
    try {
      await api.post(`/examinations/${id}/${action}`);
      await queryClient.invalidateQueries({ queryKey: ['examinations'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-dashboard'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Examinations</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Schedule examinations, generate seating, manage approvals, and publish to students
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refetch()}
            className="h-10 px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Add Examination
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 shadow-xs space-y-4">
        <div className="flex flex-wrap gap-2">
          {['', 'PENDING_REVIEW', 'APPROVED', 'PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'DRAFT'].map((st) => (
            <button
              key={st || 'ALL'}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1 rounded-lg text-xs font-medium border transition ${
                statusFilter === st
                  ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                  : 'border-[var(--border-color)] bg-[var(--bg-primary)] text-[var(--text-secondary)]'
              }`}
            >
              {st ? st.replace(/_/g, ' ') : 'All Examinations'}
            </button>
          ))}
        </div>

        {isLoading ? (
          <div className="space-y-3">
            <TextShimmer text="Loading examinations..." className="text-xs" />
            <DashboardSkeleton />
          </div>
        ) : exams.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
            No examinations found for this filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3 font-medium">Examination Title</th>
                  <th className="py-2.5 px-3 font-medium">Sections / Rooms</th>
                  <th className="py-2.5 px-3 font-medium">Schedule</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {exams.map((exam) => (
                  <tr
                    key={exam.id}
                    className="border-b border-[var(--border-color)]/60 hover:bg-[var(--bg-primary)]/40"
                  >
                    <td className="py-2.5 px-3">
                      <div className="font-semibold">{exam.title}</div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        {exam.subjectName} ({exam.subjectCode}) • {exam.studentCount ?? 0} students
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      <div>Sec: {exam.sectionNames?.join(', ') || '—'}</div>
                      <div className="text-[var(--text-secondary)]">Rooms: {exam.roomNumbers?.join(', ') || '—'}</div>
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      <div>{formatIstDateTime(exam.startTime)}</div>
                      <div className="text-[var(--text-secondary)]">{exam.session} Session</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--selected-bg)] text-[var(--accent-primary)]">
                        {exam.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {exam.status === 'DRAFT' && (
                          <button
                            type="button"
                            onClick={() => void quickAction(exam.id, 'generate-seating')}
                            className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-xs font-medium flex items-center gap-1 hover:border-[var(--accent-primary)]"
                          >
                            <Sparkles className="w-3 h-3" /> Generate
                          </button>
                        )}
                        {isAdmin && ['PENDING_REVIEW', 'PENDING_APPROVAL', 'ALLOCATED'].includes(exam.status) && (
                          <button
                            type="button"
                            onClick={() => void quickAction(exam.id, 'approve')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Approve
                          </button>
                        )}
                        {isAdmin && exam.status === 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => void quickAction(exam.id, 'publish')}
                            className="px-2.5 py-1 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1"
                          >
                            <Send className="w-3 h-3" /> Publish
                          </button>
                        )}
                        <Link
                          to={`${basePrefix}/${exam.id}`}
                          className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-xs font-medium flex items-center gap-1 hover:border-[var(--accent-primary)]"
                        >
                          <Eye className="w-3 h-3" /> Workspace
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ExaminationModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={() => {
          queryClient.invalidateQueries({ queryKey: ['examinations'] });
          queryClient.invalidateQueries({ queryKey: ['admin-dashboard'] });
          void refetch();
        }}
      />
    </div>
  );
}
