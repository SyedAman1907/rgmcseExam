import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface MappingItem {
  id: string;
  faculty: { id: string; fullName: string; facultyId?: string };
  subject: { id: string; name: string; code: string; abbreviation?: string };
  section: { id: string; name: string; group: string };
  _count: { rosterMemberships: number };
}

export default function FacultyMappingsPage() {
  const qc = useQueryClient();
  const [filterSub, setFilterSub] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [facultyUserId, setFacultyUserId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { data: mappings = [], isLoading } = useQuery<MappingItem[]>({
    queryKey: ['mappings', filterSub],
    queryFn: async () =>
      (await api.get('/mappings', { params: filterSub ? { subjectId: filterSub } : undefined })).data.data ?? [],
  });

  const { data: subjects = [] } = useQuery<Array<{ id: string; name: string; code: string }>>({
    queryKey: ['subjects'],
    queryFn: async () => (await api.get('/subjects')).data.data ?? [],
  });

  const { data: facultyList = [] } = useQuery<Array<{ id: string; fullName: string; facultyId: string }>>({
    queryKey: ['faculty-select'],
    queryFn: async () => (await api.get('/faculty', { params: { limit: 100 } })).data.data?.items ?? [],
  });

  const { data: sections = [] } = useQuery<Array<{ id: string; name: string; group: string }>>({
    queryKey: ['sections'],
    queryFn: async () => (await api.get('/sections')).data.data ?? [],
  });

  async function handleAssign() {
    setError('');
    setSaving(true);
    try {
      await api.post('/mappings', { facultyUserId, subjectId, sectionId });
      await qc.invalidateQueries({ queryKey: ['mappings'] });
      setModalOpen(false);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(id: string) {
    try {
      await api.delete(`/mappings/${id}`);
      await qc.invalidateQueries({ queryKey: ['mappings'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Faculty–Subject Allocations</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Official RGMCET CSE Subject–Section Ownership &amp; Enrolled Roster Counts
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFacultyUserId(facultyList[0]?.id || '');
            setSubjectId(subjects[0]?.id || '');
            setSectionId(sections[0]?.id || '');
            setError('');
            setModalOpen(true);
          }}
          className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Assign Faculty
        </button>
      </div>

      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={filterSub}
            onChange={(e) => setFilterSub(e.target.value)}
            className="h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
          >
            <option value="">All Subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>
        </div>

        {isLoading ? (
          <DashboardSkeleton />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3 font-medium">S.No.</th>
                  <th className="py-2.5 px-3 font-medium">Subject</th>
                  <th className="py-2.5 px-3 font-medium">Section</th>
                  <th className="py-2.5 px-3 font-medium">Assigned Faculty</th>
                  <th className="py-2.5 px-3 font-medium">Roster Strength</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {mappings.map((m, idx) => (
                  <tr key={m.id} className="border-b border-[var(--border-color)]/60">
                    <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)]">{idx + 1}</td>
                    <td className="py-2.5 px-3 font-medium">
                      {m.subject.name} <span className="text-xs text-[var(--text-secondary)]">({m.subject.code})</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded-lg bg-[var(--selected-bg)] text-[var(--accent-primary)] text-xs font-semibold">
                        {m.section?.name}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">{m.faculty.fullName}</td>
                    <td className="py-2.5 px-3 text-xs font-medium">{m._count.rosterMemberships} students</td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleRemove(m.id)}
                        className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-red-500 text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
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
        title="Assign Faculty to Subject & Section"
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
              onClick={() => void handleAssign()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Allocation
            </button>
          </>
        }
      >
        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
            {error}
          </div>
        )}
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Subject</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Section</label>
            <select
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            >
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  Section {s.name} ({s.group === 'GROUP_A' ? 'Group A' : 'Group B'})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Faculty Member</label>
            <select
              value={facultyUserId}
              onChange={(e) => setFacultyUserId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            >
              {facultyList.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.fullName} ({f.facultyId})
                </option>
              ))}
            </select>
          </div>
        </div>
      </Modal>
    </div>
  );
}
