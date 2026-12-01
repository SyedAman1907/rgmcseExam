import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  FileDown,
  FileSpreadsheet,
  Plus,
  Users,
  CalendarDays,
  Eye,
  Lock,
  Loader2,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { ExaminationModal } from '../../components/ExaminationModal';
import { downloadAuthenticatedFile, formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface FacultyMapping {
  id: string;
  subjectId: string;
  sectionId: string;
  subject: { id: string; name: string; code: string; abbreviation?: string };
  section: { id: string; name: string; group: string };
  _count: { rosterMemberships: number };
}

interface FacultyExam {
  id: string;
  title: string;
  status: string;
  startTime: string;
  session: string;
  roomNumbers?: string[];
  sectionNames?: string[];
  studentCount?: number;
  rejectionReason?: string;
}

export default function FacultyDashboardPage({ mode = 'OVERVIEW' }: { mode?: 'OVERVIEW' | 'SUBJECTS' | 'PROFILE' }) {
  const { user } = useAuthStore();
  const qc = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [preSubjectId, setPreSubjectId] = useState<string | undefined>();
  const [preSectionId, setPreSectionId] = useState<string | undefined>();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['faculty-dashboard'],
    queryFn: async () => (await api.get('/faculty-portal/dashboard')).data.data,
  });

  const mappings: FacultyMapping[] = data?.mappings ?? [];
  const examinations: FacultyExam[] = data?.examinations ?? [];

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwErr('');
    setPwMsg('');
    setPwSaving(true);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setPwMsg('Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setPwErr(getApiErrorMessage(err));
    } finally {
      setPwSaving(false);
    }
  }

  if (mode === 'PROFILE') {
    return (
      <div className="space-y-6 max-w-2xl">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Faculty Profile &amp; Security</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Account details and password management
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-2 text-sm">
          <div><span className="text-[var(--text-secondary)]">Name:</span> <span className="font-semibold">{user?.fullName}</span></div>
          <div><span className="text-[var(--text-secondary)]">Email:</span> <span className="font-mono">{user?.email}</span></div>
          <div><span className="text-[var(--text-secondary)]">Role:</span> <span className="font-semibold">{user?.role}</span></div>
        </div>

        <form onSubmit={handleChangePassword} className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-4">
          <div className="flex items-center gap-2 font-semibold text-base">
            <Lock className="w-4 h-4 text-[var(--accent-primary)]" /> Change Password
          </div>
          {pwErr && <div className="p-3 rounded-xl bg-red-500/10 text-red-500 text-xs">{pwErr}</div>}
          {pwMsg && <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-600 text-xs">{pwMsg}</div>}
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Current Password</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">New Password (min 8 characters)</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={pwSaving}
            className="h-10 px-5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-2"
          >
            {pwSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Update Password
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {mode === 'SUBJECTS' ? 'My Assigned Subjects & Sections' : 'Faculty Portal Overview'}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Welcome, {user?.fullName} • RGMCET Department of CSE
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setPreSubjectId(undefined);
            setPreSectionId(undefined);
            setModalOpen(true);
          }}
          className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Add Examination
        </button>
      </div>

      {isLoading ? (
        <DashboardSkeleton />
      ) : (
        <>
          {mode === 'OVERVIEW' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4">
                <div className="text-xs text-[var(--text-secondary)] flex items-center justify-between">
                  Assigned Allocations <BookOpen className="w-4 h-4 text-[var(--accent-primary)]" />
                </div>
                <div className="text-2xl font-bold mt-2">{mappings.length}</div>
              </div>
              <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4">
                <div className="text-xs text-[var(--text-secondary)] flex items-center justify-between">
                  Enrolled Roster Strength <Users className="w-4 h-4 text-[var(--accent-primary)]" />
                </div>
                <div className="text-2xl font-bold mt-2">
                  {mappings.reduce((acc, m) => acc + (m._count?.rosterMemberships ?? 0), 0)}
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4">
                <div className="text-xs text-[var(--text-secondary)] flex items-center justify-between">
                  My Examinations <CalendarDays className="w-4 h-4 text-emerald-500" />
                </div>
                <div className="text-2xl font-bold mt-2">{examinations.length}</div>
              </div>
            </div>
          )}

          {/* Assigned Subjects */}
          <div className="space-y-3">
            <h2 className="text-base font-semibold">Assigned Subjects &amp; Sections</h2>
            {mappings.length === 0 ? (
              <div className="p-6 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-sm text-[var(--text-secondary)]">
                No administrator subject mappings assigned to this account yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {mappings.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm">{m.subject.name}</div>
                        <div className="text-xs text-[var(--text-secondary)]">Code: {m.subject.code}</div>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--selected-bg)] text-[var(--accent-primary)]">
                        Section {m.section.name}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      Enrolled Students: <span className="font-semibold text-[var(--text-primary)]">{m._count.rosterMemberships}</span>
                    </div>
                    <div className="flex gap-2 pt-1">
                      <Link
                        to="/faculty/rosters"
                        className="flex-1 h-8 rounded-xl border border-[var(--border-color)] text-xs font-medium flex items-center justify-center hover:border-[var(--accent-primary)]"
                      >
                        Manage Roster
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          setPreSubjectId(m.subjectId);
                          setPreSectionId(m.sectionId);
                          setModalOpen(true);
                        }}
                        className="flex-1 h-8 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold"
                      >
                        Create Exam
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {mode === 'OVERVIEW' && (
            <div className="space-y-3">
              <h2 className="text-base font-semibold">My Examinations</h2>
              {examinations.length === 0 ? (
                <div className="p-6 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-sm text-[var(--text-secondary)]">
                  No examinations created yet. Click &quot;Add Examination&quot; above to schedule one.
                </div>
              ) : (
                <div className="space-y-3">
                  {examinations.map((exam) => (
                    <div
                      key={exam.id}
                      className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-semibold text-sm">{exam.title}</div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {formatIstDateTime(exam.startTime)} • Status: <span className="font-semibold text-[var(--accent-primary)]">{exam.status}</span>
                        </div>
                        {exam.rejectionReason && (
                          <div className="text-xs text-red-500 mt-0.5">Admin Note: {exam.rejectionReason}</div>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Link
                          to={`/faculty/examinations/${exam.id}`}
                          className="h-8 px-3 rounded-xl border border-[var(--border-color)] text-xs font-medium flex items-center gap-1 hover:border-[var(--accent-primary)]"
                        >
                          <Eye className="w-3.5 h-3.5" /> Workspace
                        </Link>
                        <button
                          type="button"
                          onClick={() => void downloadAuthenticatedFile(`/reports/examinations/${exam.id}/attendance.pdf`, `attendance-${exam.id}.pdf`)}
                          className="h-8 px-3 rounded-xl border border-[var(--border-color)] text-xs font-medium flex items-center gap-1 hover:border-[var(--accent-primary)]"
                        >
                          <FileDown className="w-3.5 h-3.5" /> PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => void downloadAuthenticatedFile(`/reports/examinations/${exam.id}/seating.xlsx`, `seating-${exam.id}.xlsx`)}
                          className="h-8 px-3 rounded-xl border border-[var(--border-color)] text-xs font-medium flex items-center gap-1 hover:border-[var(--accent-primary)]"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <ExaminationModal
        open={modalOpen}
        preselectedSubjectId={preSubjectId}
        preselectedSectionId={preSectionId}
        onClose={() => setModalOpen(false)}
        onCreated={() => {
          void qc.invalidateQueries({ queryKey: ['faculty-dashboard'] });
          void qc.invalidateQueries({ queryKey: ['examinations'] });
        }}
      />
    </div>
  );
}
