import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, KeyRound, Edit2, UserCheck, UserX, Loader2, BookOpen, Trash2 } from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface FacultyMappingItem {
  id: string;
  cohortId?: string;
  subject?: { id: string; name: string; code: string; abbreviation?: string };
  section?: { id: string; name: string; group: string };
  studentCount?: number;
}

interface FacultyRecord {
  id: string;
  fullName: string;
  facultyId: string | null;
  email: string;
  username: string;
  department: string;
  designation: string | null;
  isActive: boolean;
  assignedSubjects?: string;
  assignedSections?: string;
  assignedGroup?: string;
  totalAssignedStudents?: number;
  facultyMappings?: FacultyMappingItem[];
}

interface SubjectOption {
  id: string;
  name: string;
  code: string;
  abbreviation: string;
  cohortId: string;
  applicableSections: string[];
}

interface SectionOption {
  id: string;
  name: string;
  group: string;
}

export default function FacultyManagementPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FacultyRecord | null>(null);
  const [resetTarget, setResetTarget] = useState<FacultyRecord | null>(null);
  const [newPassword, setNewPassword] = useState('Faculty@2026');
  const [assignTarget, setAssignTarget] = useState<FacultyRecord | null>(null);
  const [assignSubjectId, setAssignSubjectId] = useState('');
  const [assignSectionId, setAssignSectionId] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);

  const [fullName, setFullName] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [designation, setDesignation] = useState('Assistant Professor');
  const [password, setPassword] = useState('Faculty@2026');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { data: items = [], isLoading } = useQuery<FacultyRecord[]>({
    queryKey: ['faculty', search],
    queryFn: async () => {
      const res = await api.get('/faculty', { params: { search: search || undefined, limit: 100 } });
      return res.data.data?.items ?? [];
    },
  });

  const { data: subjectOptions = [] } = useQuery<SubjectOption[]>({
    queryKey: ['subjects'],
    queryFn: async () => (await api.get('/subjects')).data.data ?? [],
  });

  const { data: sectionOptions = [] } = useQuery<SectionOption[]>({
    queryKey: ['sections'],
    queryFn: async () => (await api.get('/sections')).data.data ?? [],
  });

  function openAddModal() {
    setEditing(null);
    setFullName('');
    setFacultyId('');
    setEmail('');
    setUsername('');
    setDesignation('Assistant Professor');
    setPassword('Faculty@2026');
    setError('');
    setModalOpen(true);
  }

  function openEditModal(rec: FacultyRecord) {
    setEditing(rec);
    setFullName(rec.fullName);
    setFacultyId(rec.facultyId ?? '');
    setEmail(rec.email);
    setUsername(rec.username);
    setDesignation(rec.designation ?? 'Assistant Professor');
    setError('');
    setModalOpen(true);
  }

  async function handleSave() {
    setError('');
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/faculty/${editing.id}`, {
          fullName: fullName.trim(),
          facultyId: facultyId.trim(),
          email: email.trim(),
          designation: designation.trim(),
          department: 'CSE',
        });
      } else {
        await api.post('/faculty', {
          fullName: fullName.trim(),
          facultyId: facultyId.trim(),
          email: email.trim(),
          username: username.trim() || email.split('@')[0],
          designation: designation.trim(),
          department: 'CSE',
          password,
        });
      }
      await qc.invalidateQueries({ queryKey: ['faculty'] });
      setModalOpen(false);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(rec: FacultyRecord) {
    try {
      await api.patch(`/faculty/${rec.id}`, { isActive: !rec.isActive });
      await qc.invalidateQueries({ queryKey: ['faculty'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  async function handleResetPassword() {
    if (!resetTarget) return;
    setError('');
    setSaving(true);
    try {
      await api.post(`/faculty/${resetTarget.id}/reset-password`, { password: newPassword });
      setResetTarget(null);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function openAssignModal(rec: FacultyRecord) {
    setAssignTarget(rec);
    setAssignSubjectId(subjectOptions[0]?.id ?? '');
    setAssignSectionId(sectionOptions[0]?.id ?? '');
    setError('');
  }

  async function handleAddAssignment() {
    if (!assignTarget || !assignSubjectId || !assignSectionId) return;
    setError('');
    setAssignSaving(true);
    try {
      const selectedSub = subjectOptions.find((s) => s.id === assignSubjectId);
      await api.post('/mappings', {
        facultyUserId: assignTarget.id,
        subjectId: assignSubjectId,
        sectionId: assignSectionId,
        cohortId: selectedSub?.cohortId,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['faculty'] }),
        qc.invalidateQueries({ queryKey: ['subjects'] }),
        qc.invalidateQueries({ queryKey: ['mappings'] }),
      ]);
      const refreshed = await api.get('/faculty', { params: { search: search || undefined, limit: 100 } });
      const updatedTarget = (refreshed.data.data?.items ?? []).find((x: FacultyRecord) => x.id === assignTarget.id);
      if (updatedTarget) setAssignTarget(updatedTarget);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setAssignSaving(false);
    }
  }

  async function handleRemoveAssignment(mappingId: string) {
    if (!assignTarget) return;
    setError('');
    setAssignSaving(true);
    try {
      await api.delete(`/mappings/${mappingId}`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['faculty'] }),
        qc.invalidateQueries({ queryKey: ['subjects'] }),
        qc.invalidateQueries({ queryKey: ['mappings'] }),
      ]);
      const refreshed = await api.get('/faculty', { params: { search: search || undefined, limit: 100 } });
      const updatedTarget = (refreshed.data.data?.items ?? []).find((x: FacultyRecord) => x.id === assignTarget.id);
      if (updatedTarget) setAssignTarget(updatedTarget);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setAssignSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Faculty Management</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            RGMCET CSE Faculty Roster, Credentials, and Subject Allocations
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Add Faculty
        </button>
      </div>

      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 space-y-4">
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search faculty name, ID, email..."
            className="w-full h-10 pl-10 pr-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
          />
        </div>

        {isLoading ? (
          <DashboardSkeleton />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3 font-medium">S.No.</th>
                  <th className="py-2.5 px-3 font-medium">Faculty Name</th>
                  <th className="py-2.5 px-3 font-medium">Faculty ID</th>
                  <th className="py-2.5 px-3 font-medium">Email</th>
                  <th className="py-2.5 px-3 font-medium">Subjects</th>
                  <th className="py-2.5 px-3 font-medium">Sections</th>
                  <th className="py-2.5 px-3 font-medium">Group</th>
                  <th className="py-2.5 px-3 font-medium">Students</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((f, idx) => (
                  <tr key={f.id} className="border-b border-[var(--border-color)]/60 hover:bg-[var(--bg-primary)]/40">
                    <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)]">{idx + 1}</td>
                    <td className="py-2.5 px-3 font-medium">
                      <div>{f.fullName}</div>
                      <div className="text-xs text-[var(--text-secondary)]">{f.designation || 'Faculty'}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs">{f.facultyId || '—'}</td>
                    <td className="py-2.5 px-3 text-xs">{f.email}</td>
                    <td className="py-2.5 px-3 text-xs font-medium">{f.assignedSubjects || '—'}</td>
                    <td className="py-2.5 px-3 text-xs">{f.assignedSections || '—'}</td>
                    <td className="py-2.5 px-3 text-xs">{f.assignedGroup || '—'}</td>
                    <td className="py-2.5 px-3 text-xs font-mono">{f.totalAssignedStudents ?? 0}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          f.isActive
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-zinc-500/10 text-zinc-500'
                        }`}
                      >
                        {f.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          title="Assign Subjects"
                          onClick={() => openAssignModal(f)}
                          className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent-primary)] text-[var(--accent-primary)]"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Edit"
                          onClick={() => openEditModal(f)}
                          className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent-primary)]"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Reset Password"
                          onClick={() => {
                            setResetTarget(f);
                            setNewPassword('Faculty@2026');
                          }}
                          className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent-primary)]"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title={f.isActive ? 'Deactivate' : 'Activate'}
                          onClick={() => void handleToggleActive(f)}
                          className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent-primary)]"
                        >
                          {f.isActive ? <UserX className="w-3.5 h-3.5 text-red-500" /> : <UserCheck className="w-3.5 h-3.5 text-emerald-500" />}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Faculty Member' : 'Add Faculty Member'}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {editing ? 'Save Changes' : 'Create Faculty'}
            </button>
          </>
        }
      >
        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
            {error}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Dr. M. Sravan Kumar Reddy"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Faculty ID</label>
            <input
              type="text"
              value={facultyId}
              onChange={(e) => setFacultyId(e.target.value.toUpperCase())}
              placeholder="FAC-CSE-024"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Designation</label>
            <input
              type="text"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="faculty@rgmcet.edu.in"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          {!editing && (
            <>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Optional (defaults to email prefix)"
                  className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Initial Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
                />
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title="Reset Faculty Password"
        subtitle={resetTarget ? `Target: ${resetTarget.fullName} (${resetTarget.email})` : undefined}
        footer={
          <>
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleResetPassword()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Update Password
            </button>
          </>
        }
      >
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">New Password</label>
          <input
            type="text"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] font-mono"
          />
        </div>
      </Modal>

      <Modal
        open={Boolean(assignTarget)}
        onClose={() => setAssignTarget(null)}
        title="Assign Subjects & Sections"
        subtitle={assignTarget ? `${assignTarget.fullName} (${assignTarget.email})` : undefined}
        footer={
          <button
            type="button"
            onClick={() => setAssignTarget(null)}
            className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
          >
            Close
          </button>
        }
      >
        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
            {error}
          </div>
        )}
        <div className="space-y-4">
          <div>
            <div className="text-xs font-semibold text-[var(--text-secondary)] mb-2">Current Assignments</div>
            {!assignTarget?.facultyMappings?.length ? (
              <div className="p-3 rounded-xl border border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                No active subject-section mappings assigned.
              </div>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {assignTarget.facultyMappings.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
                  >
                    <div>
                      <span className="font-semibold text-[var(--accent-primary)]">
                        {m.subject?.abbreviation || m.subject?.code}
                      </span>{' '}
                      <span className="text-[var(--text-primary)]">{m.subject?.name}</span>
                      <span className="mx-1.5 text-[var(--text-secondary)]">•</span>
                      <span className="font-mono font-semibold">{m.section?.name}</span>
                      <span className="ml-2 text-[var(--text-secondary)]">({m.studentCount ?? 0} students)</span>
                    </div>
                    <button
                      type="button"
                      disabled={assignSaving}
                      onClick={() => void handleRemoveAssignment(m.id)}
                      title="Remove assignment"
                      className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-red-500 text-red-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[var(--border-color)] space-y-2">
            <div className="text-xs font-semibold text-[var(--text-secondary)]">Add or Reassign Section</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={assignSubjectId}
                onChange={(e) => setAssignSubjectId(e.target.value)}
                className="h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
              >
                {subjectOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.abbreviation} — {s.name} ({s.code})
                  </option>
                ))}
              </select>
              <select
                value={assignSectionId}
                onChange={(e) => setAssignSectionId(e.target.value)}
                className="h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
              >
                {sectionOptions.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    {sec.name} ({sec.group === 'GROUP_A' ? 'Group A' : 'Group B'})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={assignSaving || !assignSubjectId || !assignSectionId}
              onClick={() => void handleAddAssignment()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {assignSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Assignment
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
