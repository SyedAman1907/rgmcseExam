import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Upload, Search, Trash2, Edit2, Loader2, Download } from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { getApiErrorMessage } from '../../utils/download';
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
  yearSemester: string;
}

export default function StudentsPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [page, setPage] = useState(1);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<StudentRow | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const [regNo, setRegNo] = useState('');
  const [fullName, setFullName] = useState('');
  const [formSubjectId, setFormSubjectId] = useState('');
  const [formSectionId, setFormSectionId] = useState('');
  const [formGroup, setFormGroup] = useState<'GROUP_A' | 'GROUP_B'>('GROUP_A');

  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [previewRows, setPreviewRows] = useState<Array<{ registrationNumber: string; fullName: string }>>([]);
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

  async function handlePreviewFile(file: File) {
    setError('');
    setUploadFile(file);
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await api.post('/students/import/preview', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setPreviewRows(res.data.data?.validRows ?? res.data.data?.rows ?? []);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to parse uploaded file.'));
    }
  }

  async function handleCommitUpload() {
    if (previewRows.length === 0 || !formSectionId) {
      setError('Select a target section and upload valid student rows first.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.post('/students/import/commit', {
        rows: previewRows,
        subjectId: formSubjectId || undefined,
        sectionId: formSectionId,
        group: formGroup,
        fileName: uploadFile?.name,
      });
      await qc.invalidateQueries({ queryKey: ['students'] });
      setUploadModalOpen(false);
      setPreviewRows([]);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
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
              setFormSubjectId(subjectFilter || subjects[0]?.id || '');
              setFormSectionId(sectionFilter || sections[0]?.id || '');
              setPreviewRows([]);
              setError('');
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

      {/* Filters */}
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
                      <td className="py-2.5 px-3 text-xs">{stu.subject}</td>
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

      {/* Bulk Roster Upload Modal */}
      <Modal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        maxWidth="max-w-2xl"
        title="Upload Nominal Student Roster (Excel / CSV)"
        footer={
          <>
            <button
              type="button"
              onClick={() => setUploadModalOpen(false)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || previewRows.length === 0}
              onClick={() => void handleCommitUpload()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Confirm Import ({previewRows.length} students)
            </button>
          </>
        }
      >
        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
            {error}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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

        <div className="rounded-xl border border-dashed border-[var(--border-color)] p-6 text-center">
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handlePreviewFile(file);
            }}
            className="text-xs"
          />
          <p className="text-xs text-[var(--text-secondary)] mt-2">
            Accepted formats: .xlsx, .xls, .csv with Registration Number &amp; Student Name columns.
          </p>
        </div>

        {previewRows.length > 0 && (
          <div className="max-h-48 overflow-y-auto rounded-xl border border-[var(--border-color)] p-3 text-xs space-y-1">
            <div className="font-semibold mb-1">Preview ({previewRows.length} valid records)</div>
            {previewRows.slice(0, 15).map((r) => (
              <div key={r.registrationNumber} className="flex justify-between py-0.5 border-b border-[var(--border-color)]/40">
                <span className="font-mono">{r.registrationNumber}</span>
                <span>{r.fullName}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
