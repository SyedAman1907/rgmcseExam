import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Upload,
  Search,
  Trash2,
  Edit2,
  Loader2,
  Download,
  Eye,
  ShieldCheck,
  Users,
  BookOpen,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { Modal } from '../../components/ui/Modal';
import { RosterUploadModal } from '../../components/RosterUploadModal';
import { formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface StudentRow {
  id: string;
  registrationNumber: string;
  fullName: string;
  subject: string;
  subjectId: string | null;
  section: string;
  sectionId: string | null;
  group: string;
  groupCode: 'GROUP_A' | 'GROUP_B';
  academicYear?: string;
  yearSemester: string;
  assignedSubjects?: Array<{
    mappingId: string;
    subjectId: string;
    subjectName: string;
    subjectCode: string;
    sectionId: string;
    sectionName: string;
    facultyName: string;
  }>;
}

interface MappingRosterRow {
  id: string;
  subjectId: string;
  sectionId: string;
  updatedAt?: string;
  faculty: { id: string; fullName: string };
  subject: { id: string; name: string; code: string; abbreviation?: string };
  section: { id: string; name: string; group: 'GROUP_A' | 'GROUP_B' };
  _count: { rosterMemberships: number };
}

export default function StudentsPage() {
  const qc = useQueryClient();
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';

  const [activeTab, setActiveTab] = useState<'MASTER' | 'ROSTERS'>('MASTER');
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [page, setPage] = useState(1);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<StudentRow | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadSubjectId, setUploadSubjectId] = useState<string | undefined>();
  const [uploadSectionId, setUploadSectionId] = useState<string | undefined>();

  const [viewRosterMapping, setViewRosterMapping] = useState<MappingRosterRow | null>(null);
  const [rosterSearch, setRosterSearch] = useState('');
  const [repairModalOpen, setRepairModalOpen] = useState(false);
  const [repairData, setRepairData] = useState<{
    totalChecked: number;
    corruptedCount: number;
    records: Array<{
      id: string;
      currentRegNo: string;
      currentName: string;
      issue: string;
      proposedRegNo: string | null;
      proposedName: string | null;
      hasExamHistory: boolean;
    }>;
  } | null>(null);
  const [repairLoading, setRepairLoading] = useState(false);

  const [regNo, setRegNo] = useState('');
  const [fullName, setFullName] = useState('');
  const [formSubjectId, setFormSubjectId] = useState('');
  const [formSectionId, setFormSectionId] = useState('');
  const [formGroup, setFormGroup] = useState<'GROUP_A' | 'GROUP_B'>('GROUP_A');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { data: subjects = [] } = useQuery<Array<{ id: string; name: string; abbreviation: string }>>({
    queryKey: ['subjects'],
    queryFn: async () => (await api.get('/subjects')).data.data ?? [],
  });

  const { data: sections = [] } = useQuery<Array<{ id: string; name: string; group: 'GROUP_A' | 'GROUP_B' }>>({
    queryKey: ['sections'],
    queryFn: async () => (await api.get('/sections')).data.data ?? [],
  });

  const { data: mappings = [], isLoading: loadingMappings } = useQuery<MappingRosterRow[]>({
    queryKey: ['mappings'],
    queryFn: async () => (await api.get('/mappings')).data.data ?? [],
  });

  const { data: viewRosterData, isFetching: loadingRosterModal } = useQuery<{
    total: number;
    students: Array<{ id: string; registrationNumber: string; fullName: string }>;
  }>({
    queryKey: ['mapping-roster', viewRosterMapping?.id],
    enabled: Boolean(viewRosterMapping),
    queryFn: async () => (await api.get(`/mappings/${viewRosterMapping!.id}/roster`)).data.data,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['students', search, subjectFilter, sectionFilter, groupFilter, page],
    queryFn: async () => {
      const res = await api.get('/students', {
        params: {
          search: search || undefined,
          subjectId: subjectFilter || undefined,
          sectionId: sectionFilter || undefined,
          group: groupFilter || undefined,
          page,
          limit: 25,
        },
      });
      return res.data.data as { items: StudentRow[]; total: number; totalPages: number };
    },
  });

  const students = data?.items ?? [];

  async function handleSaveStudent() {
    setError('');
    setSaving(true);
    try {
      if (editTarget) {
        await api.patch(`/students/${editTarget.id}`, {
          fullName: fullName.trim(),
          group: formGroup,
        });
      } else {
        await api.post('/students', {
          registrationNumber: regNo.trim().toUpperCase(),
          fullName: fullName.trim(),
          subjectId: formSubjectId || undefined,
          sectionId: formSectionId || undefined,
          group: formGroup,
        });
      }
      await qc.invalidateQueries({ queryKey: ['students'] });
      setAddModalOpen(false);
      setEditTarget(null);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveStudent(stu: StudentRow) {
    try {
      await api.delete(`/students/${stu.id}`, {
        params:
          subjectFilter && sectionFilter
            ? { subjectId: subjectFilter, sectionId: sectionFilter }
            : undefined,
      });
      await qc.invalidateQueries({ queryKey: ['students'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  async function handleCheckRepair() {
    setError('');
    setRepairLoading(true);
    setRepairModalOpen(true);
    try {
      const res = await api.get('/students/repair/preview');
      setRepairData(res.data.data);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setRepairLoading(false);
    }
  }

  async function handleApplyRepair() {
    if (!repairData) return;
    const fixable = repairData.records
      .filter((r) => r.proposedRegNo && r.proposedName)
      .map((r) => ({ id: r.id, registrationNumber: r.proposedRegNo!, fullName: r.proposedName! }));
    if (fixable.length === 0) return;
    setRepairLoading(true);
    try {
      await api.post('/students/repair/commit', { repairs: fixable });
      await qc.invalidateQueries({ queryKey: ['students'] });
      await handleCheckRepair();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setRepairLoading(false);
    }
  }

  async function handleRemoveFromRoster(mappingId: string, studentId: string) {
    try {
      await api.delete(`/mappings/${mappingId}/roster/${studentId}`);
      await qc.invalidateQueries({ queryKey: ['mapping-roster', mappingId] });
      await qc.invalidateQueries({ queryKey: ['mappings'] });
      await qc.invalidateQueries({ queryKey: ['students'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  function exportCsv() {
    const headers = ['S.No.', 'Registration Number', 'Student Name', 'Subject', 'Section', 'Group', 'Year and Semester'];
    const lines = [
      headers.join(','),
      ...students.map((s, idx) =>
        [
          idx + 1 + (page - 1) * 25,
          s.registrationNumber,
          `"${s.fullName.replace(/"/g, '""')}"`,
          `"${s.subject}"`,
          s.section,
          s.group,
          s.yearSemester,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rgmcet-cse-students-roster.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Students &amp; Nominal Rosters</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Subject-specific nominal rosters across III Year II Semester CSE sections
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => void handleCheckRepair()}
              className="h-10 px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-primary)]" /> Data Integrity Check
            </button>
          )}
          <button
            type="button"
            onClick={exportCsv}
            className="h-10 px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setUploadSubjectId(subjectFilter || undefined);
              setUploadSectionId(sectionFilter || undefined);
              setUploadModalOpen(true);
            }}
            className="h-10 px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-semibold flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" /> Upload Roster
          </button>
          <button
            type="button"
            onClick={() => {
              setEditTarget(null);
              setRegNo('');
              setFullName('');
              setFormSubjectId(subjectFilter || subjects[0]?.id || '');
              setFormSectionId(sectionFilter || sections[0]?.id || '');
              setError('');
              setAddModalOpen(true);
            }}
            className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Add Student
          </button>
        </div>
      </div>

      {/* View Mode Switcher */}
      <div className="inline-flex rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-1">
        <button
          type="button"
          onClick={() => setActiveTab('MASTER')}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
            activeTab === 'MASTER'
              ? 'bg-[var(--accent-primary)] text-white'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          <Users className="w-3.5 h-3.5" /> Student Master ({data?.total ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ROSTERS')}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
            activeTab === 'ROSTERS'
              ? 'bg-[var(--accent-primary)] text-white'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" /> Subject-Wise Permanent Rosters ({mappings.length})
        </button>
      </div>

      {activeTab === 'ROSTERS' ? (
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 space-y-4">
          {loadingMappings ? (
            <DashboardSkeleton />
          ) : mappings.length === 0 ? (
            <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
              No active subject-section mappings found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                    <th className="py-2.5 px-3 font-medium">Subject</th>
                    <th className="py-2.5 px-3 font-medium">Code</th>
                    <th className="py-2.5 px-3 font-medium">Section</th>
                    <th className="py-2.5 px-3 font-medium">Group</th>
                    <th className="py-2.5 px-3 font-medium">Assigned Faculty</th>
                    <th className="py-2.5 px-3 font-medium">Total Students</th>
                    <th className="py-2.5 px-3 font-medium">Last Updated</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {mappings.map((m) => (
                    <tr key={m.id} className="border-b border-[var(--border-color)]/60 hover:bg-[var(--bg-primary)]/40">
                      <td className="py-2.5 px-3 font-medium">{m.subject.name}</td>
                      <td className="py-2.5 px-3 font-mono text-xs">{m.subject.code}</td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-lg bg-[var(--selected-bg)] text-[var(--accent-primary)] text-xs font-semibold">
                          Section {m.section.name}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-xs">{m.section.group === 'GROUP_A' ? 'Group A' : 'Group B'}</td>
                      <td className="py-2.5 px-3 text-xs">{m.faculty.fullName}</td>
                      <td className="py-2.5 px-3 font-semibold text-xs">{m._count.rosterMemberships}</td>
                      <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)]">
                        {m.updatedAt ? formatIstDateTime(m.updatedAt) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setRosterSearch('');
                            setViewRosterMapping(m);
                          }}
                          className="h-8 px-2.5 rounded-lg border border-[var(--border-color)] text-xs font-medium inline-flex items-center gap-1 hover:border-[var(--accent-primary)]"
                        >
                          <Eye className="w-3.5 h-3.5" /> View Roster
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setUploadSubjectId(m.subjectId);
                            setUploadSectionId(m.sectionId);
                            setUploadModalOpen(true);
                          }}
                          className="h-8 px-2.5 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Upload className="w-3.5 h-3.5" /> Upload / Replace
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
      /* Filters */
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search Reg. No. or Name..."
              className="w-full h-10 pl-10 pr-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
            />
          </div>
          <select
            value={subjectFilter}
            onChange={(e) => {
              setSubjectFilter(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
          >
            <option value="">All Subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.abbreviation})
              </option>
            ))}
          </select>
          <select
            value={sectionFilter}
            onChange={(e) => {
              setSectionFilter(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
          >
            <option value="">All Sections</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                Section {s.name}
              </option>
            ))}
          </select>
          <select
            value={groupFilter}
            onChange={(e) => {
              setGroupFilter(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
          >
            <option value="">All Groups</option>
            <option value="GROUP_A">Group A</option>
            <option value="GROUP_B">Group B</option>
          </select>
        </div>

        {isLoading ? (
          <DashboardSkeleton />
        ) : students.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
            No students match the selected filters.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                    <th className="py-2.5 px-3 font-medium">S.No.</th>
                    <th className="py-2.5 px-3 font-medium">Registration Number</th>
                    <th className="py-2.5 px-3 font-medium">Student Name</th>
                    <th className="py-2.5 px-3 font-medium">Subject</th>
                    <th className="py-2.5 px-3 font-medium">Section</th>
                    <th className="py-2.5 px-3 font-medium">Group</th>
                    <th className="py-2.5 px-3 font-medium">Year and Semester</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((stu, idx) => (
                    <tr key={stu.id} className="border-b border-[var(--border-color)]/60 hover:bg-[var(--bg-primary)]/40">
                      <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)]">
                        {(page - 1) * 25 + idx + 1}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-xs">{stu.registrationNumber}</td>
                      <td className="py-2.5 px-3 font-medium">{stu.fullName}</td>
                      <td className="py-2.5 px-3 text-xs">
                        {stu.assignedSubjects && stu.assignedSubjects.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {stu.assignedSubjects.slice(0, 3).map((asg) => (
                              <span
                                key={asg.mappingId}
                                className="px-2 py-0.5 rounded-md bg-[var(--bg-primary)] border border-[var(--border-color)] text-[11px]"
                              >
                                {asg.subjectCode} • {asg.sectionName}
                              </span>
                            ))}
                            {stu.assignedSubjects.length > 3 && (
                              <span className="text-[11px] text-[var(--text-secondary)]">
                                +{stu.assignedSubjects.length - 3} more
                              </span>
                            )}
                          </div>
                        ) : (
                          stu.subject
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-lg bg-[var(--selected-bg)] text-[var(--accent-primary)] text-xs font-semibold">
                          {stu.section}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-xs">{stu.group}</td>
                      <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)]">{stu.yearSemester}</td>
                      <td className="py-2.5 px-3 text-right space-x-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditTarget(stu);
                            setRegNo(stu.registrationNumber);
                            setFullName(stu.fullName);
                            setFormGroup(stu.groupCode);
                            setError('');
                            setAddModalOpen(true);
                          }}
                          className="p-1.5 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent-primary)]"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveStudent(stu)}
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

            <div className="flex items-center justify-between pt-2 text-xs text-[var(--text-secondary)]">
              <span>Total: {data?.total ?? 0} students</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded-lg border border-[var(--border-color)] disabled:opacity-40"
                >
                  Previous
                </button>
                <span>
                  Page {page} of {data?.totalPages ?? 1}
                </span>
                <button
                  type="button"
                  disabled={page >= (data?.totalPages ?? 1)}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 rounded-lg border border-[var(--border-color)] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      )}

      {/* View Subject-Wise Permanent Roster Modal */}
      <Modal
        open={Boolean(viewRosterMapping)}
        onClose={() => setViewRosterMapping(null)}
        title={
          viewRosterMapping
            ? `${viewRosterMapping.subject.name} (${viewRosterMapping.subject.code}) — Section ${viewRosterMapping.section.name}`
            : 'Permanent Roster'
        }
        subtitle={
          viewRosterMapping
            ? `Faculty: ${viewRosterMapping.faculty.fullName} • ${viewRosterData?.total ?? 0} students`
            : undefined
        }
      >
        <div className="space-y-3">
          <input
            type="text"
            value={rosterSearch}
            onChange={(e) => setRosterSearch(e.target.value)}
            placeholder="Search registration number or student name..."
            className="w-full h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs"
          />
          {loadingRosterModal ? (
            <DashboardSkeleton />
          ) : (
            <div className="max-h-96 overflow-y-auto border border-[var(--border-color)] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[var(--bg-secondary)] border-b border-[var(--border-color)]">
                  <tr>
                    <th className="py-2 px-3">S.No.</th>
                    <th className="py-2 px-3">Registration No.</th>
                    <th className="py-2 px-3">Student Name</th>
                    <th className="py-2 px-3 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {(viewRosterData?.students ?? [])
                    .filter((s) => {
                      const q = rosterSearch.trim().toLowerCase();
                      return (
                        !q ||
                        s.registrationNumber.toLowerCase().includes(q) ||
                        s.fullName.toLowerCase().includes(q)
                      );
                    })
                    .map((s, idx) => (
                      <tr key={s.id} className="border-b border-[var(--border-color)]/50">
                        <td className="py-2 px-3 text-[var(--text-secondary)]">{idx + 1}</td>
                        <td className="py-2 px-3 font-mono font-semibold">{s.registrationNumber}</td>
                        <td className="py-2 px-3">{s.fullName}</td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleRemoveFromRoster(viewRosterMapping!.id, s.id)}
                            className="p-1 rounded-lg text-red-500 hover:bg-red-500/10"
                            title="Remove from this subject roster"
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
      </Modal>

      {/* Safe Data Integrity Repair Modal (Admin Only) */}
      <Modal
        open={repairModalOpen}
        onClose={() => setRepairModalOpen(false)}
        title="Student Master Data Integrity Check"
        subtitle="Detects reversed registration numbers and student names without guessing or modifying exam history"
        footer={
          repairData && repairData.records.some((r) => r.proposedRegNo && r.proposedName) ? (
            <button
              type="button"
              disabled={repairLoading}
              onClick={() => void handleApplyRepair()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {repairLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Apply Verified Swaps
            </button>
          ) : undefined
        }
      >
        {repairLoading ? (
          <DashboardSkeleton />
        ) : repairData ? (
          <div className="space-y-3 text-xs">
            <div>
              Checked <strong>{repairData.totalChecked}</strong> student records —{' '}
              <strong>{repairData.corruptedCount}</strong> issue(s) found.
            </div>
            {repairData.corruptedCount === 0 ? (
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                All student registration numbers and names in PostgreSQL pass validation cleanly.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto border border-[var(--border-color)] rounded-xl">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[var(--bg-secondary)] border-b border-[var(--border-color)]">
                    <tr>
                      <th className="py-2 px-3">Current Reg. No.</th>
                      <th className="py-2 px-3">Current Name</th>
                      <th className="py-2 px-3">Proposed Correction</th>
                    </tr>
                  </thead>
                  <tbody>
                    {repairData.records.map((r) => (
                      <tr key={r.id} className="border-b border-[var(--border-color)]/50">
                        <td className="py-2 px-3 text-red-500 font-mono">{r.currentRegNo}</td>
                        <td className="py-2 px-3">{r.currentName}</td>
                        <td className="py-2 px-3 text-emerald-600">
                          {r.proposedRegNo ? `${r.proposedRegNo} — ${r.proposedName}` : 'Requires source roster'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Add / Edit Student Modal */}
      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title={editTarget ? 'Edit Student Record' : 'Add Student to Subject Roster'}
        footer={
          <>
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveStudent()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {editTarget ? 'Update Student' : 'Save Student'}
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
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Registration Number</label>
            <input
              type="text"
              disabled={Boolean(editTarget)}
              value={regNo}
              onChange={(e) => setRegNo(e.target.value.toUpperCase())}
              placeholder="24091A05CF"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] font-mono uppercase disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Student Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="A. Student Name"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          {!editTarget && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Subject</label>
                <select
                  value={formSubjectId}
                  onChange={(e) => setFormSubjectId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.abbreviation})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Section</label>
                <select
                  value={formSectionId}
                  onChange={(e) => setFormSectionId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
                >
                  {sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      Section {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Group</label>
            <select
              value={formGroup}
              onChange={(e) => setFormGroup(e.target.value as 'GROUP_A' | 'GROUP_B')}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            >
              <option value="GROUP_A">Group A</option>
              <option value="GROUP_B">Group B</option>
            </select>
          </div>
        </div>
      </Modal>

      <RosterUploadModal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        subjects={subjects}
        sections={sections}
        initialSubjectId={uploadSubjectId || subjectFilter}
        initialSectionId={uploadSectionId || sectionFilter}
      />
    </div>
  );
}
