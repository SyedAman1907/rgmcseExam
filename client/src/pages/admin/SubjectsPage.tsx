import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Edit2, Archive, Loader2, Users } from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface SubjectMappingItem {
  id: string;
  faculty?: { id: string; fullName: string; facultyId?: string | null };
  section?: { id: string; name: string; group: string };
}

interface SubjectRecord {
  id: string;
  name: string;
  code: string;
  abbreviation: string;
  cohortId: string;
  applicableSections: string[];
  assignedFacultyCount?: number;
  sectionMappingsCount?: number;
  assignedSections?: string;
  facultyMappings?: SubjectMappingItem[];
}

interface FacultyOption {
  id: string;
  fullName: string;
  facultyId?: string | null;
}

interface SectionOption {
  id: string;
  name: string;
  group: string;
}

const ALL_SECTIONS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'];

export default function SubjectsPage() {
  const qc = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SubjectRecord | null>(null);
  const [viewingSubject, setViewingSubject] = useState<SubjectRecord | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [abbreviation, setAbbreviation] = useState('');
  const [sections, setSections] = useState<string[]>(ALL_SECTIONS);
  const [sectionFacultyMap, setSectionFacultyMap] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { data: subjects = [], isLoading } = useQuery<SubjectRecord[]>({
    queryKey: ['subjects'],
    queryFn: async () => (await api.get('/subjects')).data.data ?? [],
  });

  const { data: facultyList = [] } = useQuery<FacultyOption[]>({
    queryKey: ['faculty', 'options'],
    queryFn: async () => (await api.get('/faculty', { params: { limit: 100 } })).data.data?.items ?? [],
  });

  const { data: sectionList = [] } = useQuery<SectionOption[]>({
    queryKey: ['sections'],
    queryFn: async () => (await api.get('/sections')).data.data ?? [],
  });

  function openAdd() {
    setEditing(null);
    setName('');
    setCode('');
    setAbbreviation('');
    setSections(ALL_SECTIONS);
    setSectionFacultyMap({});
    setError('');
    setModalOpen(true);
  }

  function openEdit(sub: SubjectRecord) {
    setEditing(sub);
    setName(sub.name);
    setCode(sub.code);
    setAbbreviation(sub.abbreviation);
    setSections(sub.applicableSections?.length ? sub.applicableSections : ALL_SECTIONS);
    const map: Record<string, string> = {};
    for (const m of sub.facultyMappings ?? []) {
      if (m.section?.name && m.faculty?.id) {
        map[m.section.name] = m.faculty.id;
      }
    }
    setSectionFacultyMap(map);
    setError('');
    setModalOpen(true);
  }

  function toggleSec(sec: string) {
    setSections((prev) => (prev.includes(sec) ? prev.filter((x) => x !== sec) : [...prev, sec]));
  }

  async function handleSave() {
    setError('');
    setSaving(true);
    try {
      const sectionByName = new Map(sectionList.map((s) => [s.name, s.id]));
      const facultyAssignments = sections
        .map((secName) => {
          const sectionId = sectionByName.get(secName);
          const facultyUserId = sectionFacultyMap[secName];
          if (!sectionId || !facultyUserId) return null;
          return { sectionId, facultyUserId };
        })
        .filter((x): x is { sectionId: string; facultyUserId: string } => Boolean(x));

      if (editing) {
        await api.patch(`/subjects/${editing.id}`, {
          name: name.trim(),
          code: code.trim().toUpperCase(),
          abbreviation: abbreviation.trim().toUpperCase(),
          applicableSections: sections,
          ...(sectionList.length > 0 ? { facultyAssignments } : {}),
        });
      } else {
        await api.post('/subjects', {
          name: name.trim(),
          code: code.trim().toUpperCase(),
          abbreviation: abbreviation.trim().toUpperCase(),
          applicableSections: sections,
          ...(facultyAssignments.length > 0 ? { facultyAssignments } : {}),
        });
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['subjects'] }),
        qc.invalidateQueries({ queryKey: ['faculty'] }),
        qc.invalidateQueries({ queryKey: ['mappings'] }),
      ]);
      setModalOpen(false);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(sub: SubjectRecord) {
    try {
      await api.delete(`/subjects/${sub.id}`);
      await qc.invalidateQueries({ queryKey: ['subjects'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Subject Management</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            III Year II Semester CSE Official Subjects &amp; Applicable Sections
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Add Subject
        </button>
      </div>

      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4">
        {isLoading ? (
          <DashboardSkeleton />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3 font-medium">S.No.</th>
                  <th className="py-2.5 px-3 font-medium">Subject Name</th>
                  <th className="py-2.5 px-3 font-medium">Code</th>
                  <th className="py-2.5 px-3 font-medium">Abbreviation</th>
                  <th className="py-2.5 px-3 font-medium">Applicable Sections</th>
                  <th className="py-2.5 px-3 font-medium">Mapped Faculty</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {subjects.map((s, idx) => (
                  <tr key={s.id} className="border-b border-[var(--border-color)]/60 hover:bg-[var(--bg-primary)]/40">
                    <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)]">{idx + 1}</td>
                    <td className="py-2.5 px-3 font-medium">{s.name}</td>
                    <td className="py-2.5 px-3 font-mono text-xs">{s.code}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded-lg bg-[var(--selected-bg)] text-[var(--accent-primary)] text-xs font-semibold">
                        {s.abbreviation}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-xs">{s.assignedSections || s.applicableSections?.join(', ')}</td>
                    <td className="py-2.5 px-3 text-xs">
                      <span className="font-medium">{s.assignedFacultyCount ?? 0} faculty</span>{' '}
                      <span className="text-[var(--text-secondary)]">
                        ({s.sectionMappingsCount ?? s.facultyMappings?.length ?? 0} sections)
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-1.5">
                      <button
                        type="button"
                        title="View Faculty Allocations"
                        onClick={() => setViewingSubject(s)}
                        className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent-primary)] text-[var(--accent-primary)]"
                      >
                        <Users className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Edit Subject & Faculty"
                        onClick={() => openEdit(s)}
                        className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent-primary)]"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleArchive(s)}
                        className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-red-500 text-red-500"
                      >
                        <Archive className="w-3.5 h-3.5" />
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
        title={editing ? 'Edit Subject' : 'Add Subject'}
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
              {editing ? 'Update Subject' : 'Create Subject'}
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
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Subject Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Cloud Computing"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Subject Code</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="2558800"
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Abbreviation</label>
              <input
                type="text"
                value={abbreviation}
                onChange={(e) => setAbbreviation(e.target.value.toUpperCase())}
                placeholder="CC"
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Applicable Sections</label>
            <div className="flex flex-wrap gap-2">
              {ALL_SECTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => toggleSec(sec)}
                  className={`px-3 py-1 rounded-lg text-xs font-medium border ${
                    sections.includes(sec)
                      ? 'bg-[var(--selected-bg)] border-[var(--accent-primary)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-color)]'
                  }`}
                >
                  {sec}
                </button>
              ))}
            </div>
          </div>
          {sections.length > 0 && (
            <div className="pt-2 border-t border-[var(--border-color)] space-y-2">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Section-Wise Faculty Mapping
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                {[...sections].sort().map((secName) => (
                  <div key={secName} className="flex items-center gap-2">
                    <span className="w-8 text-xs font-mono font-semibold">{secName}</span>
                    <select
                      value={sectionFacultyMap[secName] ?? ''}
                      onChange={(e) =>
                        setSectionFacultyMap((prev) => ({
                          ...prev,
                          [secName]: e.target.value,
                        }))
                      }
                      className="flex-1 h-9 px-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
                    >
                      <option value="">Unassigned</option>
                      {facultyList.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(viewingSubject)}
        onClose={() => setViewingSubject(null)}
        title={viewingSubject ? `${viewingSubject.name} (${viewingSubject.abbreviation})` : 'Subject Faculty'}
        subtitle={viewingSubject ? `Subject Code: ${viewingSubject.code}` : undefined}
        footer={
          <>
            <button
              type="button"
              onClick={() => setViewingSubject(null)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Close
            </button>
            {viewingSubject && (
              <button
                type="button"
                onClick={() => {
                  const target = viewingSubject;
                  setViewingSubject(null);
                  openEdit(target);
                }}
                className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold"
              >
                Manage Allocation
              </button>
            )}
          </>
        }
      >
        {!viewingSubject?.facultyMappings?.length ? (
          <div className="p-3 rounded-xl border border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
            No faculty members are mapped to this subject yet.
          </div>
        ) : (
          <div className="space-y-2">
            {[...viewingSubject.facultyMappings]
              .sort((a, b) => (a.section?.name ?? '').localeCompare(b.section?.name ?? ''))
              .map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-[var(--selected-bg)] text-[var(--accent-primary)] font-mono font-semibold">
                      {m.section?.name}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {m.section?.group === 'GROUP_A' ? 'Group A' : 'Group B'}
                    </span>
                  </div>
                  <span className="font-medium">{m.faculty?.fullName ?? 'Unassigned'}</span>
                </div>
              ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
