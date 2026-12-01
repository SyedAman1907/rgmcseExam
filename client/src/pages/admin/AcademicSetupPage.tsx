import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Star, CheckCircle2, RefreshCw, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface AcademicYear {
  id: string;
  name: string;
  isDefault: boolean;
  isActive: boolean;
}

interface Cohort {
  id: string;
  academicYearId: string;
  studentYear: string;
  semester: string;
  regulation: string;
  batch: string;
  isActive: boolean;
  academicYear?: AcademicYear;
}

interface Section {
  id: string;
  name: string;
  group: 'GROUP_A' | 'GROUP_B';
  department: string;
  defaultClassroomRoomNumber: string | null;
  isActive: boolean;
}

export default function AcademicSetupPage() {
  const qc = useQueryClient();
  const [ayModalOpen, setAyModalOpen] = useState(false);
  const [cohortModalOpen, setCohortModalOpen] = useState(false);
  const [secModalOpen, setSecModalOpen] = useState(false);

  const [ayName, setAyName] = useState('2027-2028');
  const [ayDefault, setAyDefault] = useState(false);

  const [cohortAyId, setCohortAyId] = useState('');
  const [studentYear, setStudentYear] = useState<'I_YEAR' | 'II_YEAR' | 'III_YEAR' | 'IV_YEAR'>('III_YEAR');
  const [semester, setSemester] = useState<'I_SEMESTER' | 'II_SEMESTER'>('II_SEMESTER');
  const [regulation, setRegulation] = useState('R-23');
  const [batch, setBatch] = useState('2024');

  const [secName, setSecName] = useState('');
  const [secGroup, setSecGroup] = useState<'GROUP_A' | 'GROUP_B'>('GROUP_A');
  const [secRoom, setSecRoom] = useState('3010');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { data: years = [], isLoading: loadingYears } = useQuery<AcademicYear[]>({
    queryKey: ['academic-years'],
    queryFn: async () => (await api.get('/academic-years')).data.data ?? [],
  });

  const { data: cohorts = [], isLoading: loadingCohorts } = useQuery<Cohort[]>({
    queryKey: ['cohorts'],
    queryFn: async () => (await api.get('/cohorts')).data.data ?? [],
  });

  const { data: sections = [], isLoading: loadingSections } = useQuery<Section[]>({
    queryKey: ['sections'],
    queryFn: async () => (await api.get('/sections')).data.data ?? [],
  });

  async function refreshAll() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['academic-years'] }),
      qc.invalidateQueries({ queryKey: ['cohorts'] }),
      qc.invalidateQueries({ queryKey: ['sections'] }),
    ]);
  }

  async function handleCreateYear() {
    setError('');
    setSaving(true);
    try {
      await api.post('/academic-years', { name: ayName.trim(), isDefault: ayDefault });
      await refreshAll();
      setAyModalOpen(false);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSetDefaultYear(id: string) {
    try {
      await api.patch(`/academic-years/${id}`, { isDefault: true, isActive: true });
      await refreshAll();
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  async function handleToggleYearActive(y: AcademicYear) {
    try {
      await api.patch(`/academic-years/${y.id}`, { isActive: !y.isActive });
      await refreshAll();
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  async function handleCreateCohort() {
    setError('');
    setSaving(true);
    try {
      await api.post('/cohorts', {
        academicYearId: cohortAyId || years[0]?.id,
        studentYear,
        semester,
        regulation,
        batch,
      });
      await refreshAll();
      setCohortModalOpen(false);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateSection() {
    setError('');
    setSaving(true);
    try {
      await api.post('/sections', {
        name: secName.trim().toUpperCase(),
        group: secGroup,
        department: 'CSE',
        defaultClassroomRoomNumber: secRoom.trim() || null,
      });
      await refreshAll();
      setSecModalOpen(false);
      setSecName('');
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Academic Setup</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Manage Academic Years, Student Cohorts, Regulations, and CSE Sections
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshAll()}
          className="h-10 px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
          {error}
        </div>
      )}

      {/* Academic Years */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">Academic Years</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Default academic year is preselected in examinations and student lookups
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setError('');
              setAyModalOpen(true);
            }}
            className="h-9 px-3.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> Add Academic Year
          </button>
        </div>

        {loadingYears ? (
          <DashboardSkeleton />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3 font-medium">Academic Year</th>
                  <th className="py-2.5 px-3 font-medium">Default</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {years.map((y) => (
                  <tr key={y.id} className="border-b border-[var(--border-color)]/60">
                    <td className="py-2.5 px-3 font-semibold">{y.name}</td>
                    <td className="py-2.5 px-3">
                      {y.isDefault ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--selected-bg)] text-[var(--accent-primary)]">
                          <Star className="w-3 h-3" /> Default
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--text-secondary)]">Standard</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${
                          y.isActive
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-zinc-500/10 text-zinc-500'
                        }`}
                      >
                        {y.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-2">
                      {!y.isDefault && (
                        <button
                          type="button"
                          onClick={() => void handleSetDefaultYear(y.id)}
                          className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-xs font-medium hover:border-[var(--accent-primary)]"
                        >
                          Set Default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleToggleYearActive(y)}
                        className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-xs font-medium hover:border-[var(--accent-primary)]"
                      >
                        {y.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Cohorts & Sections Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold">Student Cohorts</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Year, Semester, Regulation &amp; Admission Batch
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setError('');
                setCohortAyId(years.find((y) => y.isDefault)?.id || years[0]?.id || '');
                setCohortModalOpen(true);
              }}
              className="h-9 px-3 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add Cohort
            </button>
          </div>
          {loadingCohorts ? (
            <DashboardSkeleton />
          ) : (
            <div className="space-y-2.5">
              {cohorts.map((c) => (
                <div
                  key={c.id}
                  className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50 flex items-center justify-between"
                >
                  <div>
                    <div className="font-semibold text-sm">
                      {c.studentYear.replace('_YEAR', ' Year')} • {c.semester.replace('_SEMESTER', ' Semester')}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      Academic Year: {c.academicYear?.name ?? '2026-2027'} • Regulation {c.regulation} • Batch {c.batch}
                    </div>
                  </div>
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold">Department Sections</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                CSE Sections grouped into Group A &amp; Group B
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setError('');
                setSecModalOpen(true);
              }}
              className="h-9 px-3 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add Section
            </button>
          </div>
          {loadingSections ? (
            <DashboardSkeleton />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {sections.map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50"
                >
                  <div className="font-bold text-sm">Section {s.name}</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {s.group === 'GROUP_A' ? 'Group A' : 'Group B'}
                  </div>
                  {s.defaultClassroomRoomNumber && (
                    <div className="text-[11px] text-[var(--accent-primary)] mt-1">
                      Default: Room {s.defaultClassroomRoomNumber}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      <Modal
        open={ayModalOpen}
        onClose={() => setAyModalOpen(false)}
        title="Add Academic Year"
        subtitle="Format: YYYY-YYYY (e.g., 2027-2028)"
        footer={
          <>
            <button
              type="button"
              onClick={() => setAyModalOpen(false)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleCreateYear()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Academic Year
            </button>
          </>
        }
      >
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Academic Year Name
          </label>
          <input
            type="text"
            value={ayName}
            onChange={(e) => setAyName(e.target.value)}
            placeholder="2027-2028"
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          />
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={ayDefault}
            onChange={(e) => setAyDefault(e.target.checked)}
          />
          Set as system default academic year
        </label>
      </Modal>

      <Modal
        open={cohortModalOpen}
        onClose={() => setCohortModalOpen(false)}
        title="Add Student Cohort"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCohortModalOpen(false)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleCreateCohort()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Create Cohort
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Academic Year
            </label>
            <select
              value={cohortAyId}
              onChange={(e) => setCohortAyId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            >
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Student Year
              </label>
              <select
                value={studentYear}
                onChange={(e) => setStudentYear(e.target.value as typeof studentYear)}
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
              >
                <option value="I_YEAR">I Year</option>
                <option value="II_YEAR">II Year</option>
                <option value="III_YEAR">III Year</option>
                <option value="IV_YEAR">IV Year</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Semester
              </label>
              <select
                value={semester}
                onChange={(e) => setSemester(e.target.value as typeof semester)}
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
              >
                <option value="I_SEMESTER">I Semester</option>
                <option value="II_SEMESTER">II Semester</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Regulation
              </label>
              <input
                type="text"
                value={regulation}
                onChange={(e) => setRegulation(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Batch
              </label>
              <input
                type="text"
                value={batch}
                onChange={(e) => setBatch(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
              />
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={secModalOpen}
        onClose={() => setSecModalOpen(false)}
        title="Add Section"
        footer={
          <>
            <button
              type="button"
              onClick={() => setSecModalOpen(false)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleCreateSection()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Create Section
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Section Name (e.g., A7, B1)
            </label>
            <input
              type="text"
              value={secName}
              onChange={(e) => setSecName(e.target.value.toUpperCase())}
              placeholder="A7"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Group
              </label>
              <select
                value={secGroup}
                onChange={(e) => setSecGroup(e.target.value as 'GROUP_A' | 'GROUP_B')}
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
              >
                <option value="GROUP_A">Group A</option>
                <option value="GROUP_B">Group B</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Default Room Number
              </label>
              <input
                type="text"
                value={secRoom}
                onChange={(e) => setSecRoom(e.target.value)}
                placeholder="3010"
                className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
              />
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
