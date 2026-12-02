import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, AlertTriangle, CheckCircle2, Sparkles, Users } from 'lucide-react';
import { api } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { getApiErrorMessage } from '../utils/download';
import { Modal } from './ui/Modal';

interface ExaminationModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (exam?: { id: string; status: string }) => void;
  preselectedSubjectId?: string;
  preselectedSectionId?: string;
}

interface AcademicYearItem {
  id: string;
  name: string;
  isDefault: boolean;
}

interface CohortItem {
  id: string;
  academicYearId: string;
  studentYear: string;
  semester: string;
  regulation: string;
}

interface SubjectItem {
  id: string;
  name: string;
  code: string;
  abbreviation: string;
  cohortId: string;
}

interface MappingItem {
  id: string;
  facultyUserId: string;
  subjectId: string;
  cohortId: string;
  sectionId: string;
  faculty: { id: string; fullName: string };
  subject: { id: string; name: string; code: string; abbreviation?: string };
  section: { id: string; name: string; group: 'GROUP_A' | 'GROUP_B' };
  _count: { rosterMemberships: number };
}

interface ClassroomItem {
  id: string;
  roomNumber: string;
  name: string;
  block: string;
  floor: string;
  usableCapacity: number;
}

const EXAM_TYPES = [
  { value: 'UNIT_1', label: 'Unit 1' },
  { value: 'UNIT_2', label: 'Unit 2' },
  { value: 'UNIT_3', label: 'Unit 3' },
  { value: 'UNIT_4', label: 'Unit 4' },
  { value: 'UNIT_5', label: 'Unit 5' },
  { value: 'MID_1', label: 'Mid 1' },
  { value: 'MID_2', label: 'Mid 2' },
  { value: 'MID_3', label: 'Mid 3' },
  { value: 'MID_4', label: 'Mid 4' },
  { value: 'MID_5', label: 'Mid 5' },
];

function computeDefaultTimes(session: 'AM' | 'PM') {
  return session === 'AM'
    ? { start: '09:30', end: '10:30', pub: '09:10' }
    : { start: '14:00', end: '15:00', pub: '13:40' };
}

export function ExaminationModal({
  open,
  onClose,
  onCreated,
  preselectedSubjectId,
  preselectedSectionId,
}: ExaminationModalProps) {
  const { user } = useAuthStore();
  const [academicYearId, setAcademicYearId] = useState('');
  const [cohortId, setCohortId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [groupFilter, setGroupFilter] = useState<'ALL' | 'GROUP_A' | 'GROUP_B'>('ALL');
  const [selectedSectionIds, setSelectedSectionIds] = useState<string[]>([]);
  const [examType, setExamType] = useState('UNIT_1');
  const [customExamType, setCustomExamType] = useState('');
  const [title, setTitle] = useState('');
  const [titleManuallyEdited, setTitleManuallyEdited] = useState(false);
  const [examDate, setExamDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [session, setSession] = useState<'AM' | 'PM'>('AM');
  const [startTime, setStartTime] = useState('09:30');
  const [endTime, setEndTime] = useState('10:30');
  const [pubDate, setPubDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [pubTime, setPubTime] = useState('09:10');
  const [selectedClassroomIds, setSelectedClassroomIds] = useState<string[]>([]);
  const [instructions, setInstructions] = useState('');
  const [showStudentsPreview, setShowStudentsPreview] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const { data: academicYears = [] } = useQuery<AcademicYearItem[]>({
    queryKey: ['academic-years'],
    enabled: open,
    queryFn: async () => (await api.get('/academic-years')).data.data ?? [],
  });

  const { data: cohorts = [] } = useQuery<CohortItem[]>({
    queryKey: ['cohorts'],
    enabled: open,
    queryFn: async () => (await api.get('/cohorts')).data.data ?? [],
  });

  const { data: subjects = [] } = useQuery<SubjectItem[]>({
    queryKey: ['subjects'],
    enabled: open,
    queryFn: async () => (await api.get('/subjects')).data.data ?? [],
  });

  const { data: mappings = [] } = useQuery<MappingItem[]>({
    queryKey: ['mappings'],
    enabled: open,
    queryFn: async () => (await api.get('/mappings')).data.data ?? [],
  });

  const { data: classrooms = [] } = useQuery<ClassroomItem[]>({
    queryKey: ['classrooms'],
    enabled: open,
    queryFn: async () => (await api.get('/classrooms')).data.data ?? [],
  });

  // Initialize defaults once fetched
  useEffect(() => {
    if (!open) return;
    if (!academicYearId && academicYears.length > 0) {
      const def = academicYears.find((y) => y.isDefault) || academicYears[0];
      setAcademicYearId(def.id);
    }
  }, [open, academicYears, academicYearId]);

  const filteredCohorts = useMemo(
    () => cohorts.filter((c) => !academicYearId || c.academicYearId === academicYearId),
    [cohorts, academicYearId]
  );

  useEffect(() => {
    if (!open) return;
    if (!cohortId && filteredCohorts.length > 0) {
      setCohortId(filteredCohorts[0].id);
    }
  }, [open, filteredCohorts, cohortId]);

  const availableSubjects = useMemo(() => {
    if (user?.role === 'FACULTY') {
      const allowedSubIds = new Set(mappings.map((m) => m.subjectId));
      return subjects.filter((s) => allowedSubIds.has(s.id));
    }
    return subjects.filter((s) => !cohortId || s.cohortId === cohortId);
  }, [subjects, mappings, user?.role, cohortId]);

  useEffect(() => {
    if (!open) return;
    if (preselectedSubjectId) {
      setSubjectId(preselectedSubjectId);
    } else if (!subjectId && availableSubjects.length > 0) {
      setSubjectId(availableSubjects[0].id);
    }
  }, [open, preselectedSubjectId, availableSubjects, subjectId]);

  const subjectMappings = useMemo(() => {
    return mappings.filter(
      (m) =>
        m.subjectId === subjectId &&
        (groupFilter === 'ALL' || m.section?.group === groupFilter)
    );
  }, [mappings, subjectId, groupFilter]);

  useEffect(() => {
    if (!open) return;
    if (preselectedSectionId && subjectMappings.some((m) => m.sectionId === preselectedSectionId)) {
      setSelectedSectionIds([preselectedSectionId]);
    } else if (subjectMappings.length > 0) {
      setSelectedSectionIds((prev) => {
        const validPrev = prev.filter((id) => subjectMappings.some((m) => m.sectionId === id));
        return validPrev.length > 0 ? validPrev : [subjectMappings[0].sectionId];
      });
    } else {
      setSelectedSectionIds([]);
    }
  }, [open, preselectedSectionId, subjectMappings]);

  useEffect(() => {
    if (!open) return;
    if (selectedClassroomIds.length === 0 && classrooms.length > 0) {
      setSelectedClassroomIds([classrooms[0].id]);
    }
  }, [open, classrooms, selectedClassroomIds.length]);

  const selectedCohort = cohorts.find((c) => c.id === cohortId);
  const selectedSubject = subjects.find((s) => s.id === subjectId);

  useEffect(() => {
    if (titleManuallyEdited || !selectedSubject) return;
    const yearLabel = (selectedCohort?.studentYear || 'III_YEAR').replace('_YEAR', ' Year');
    const semLabel = (selectedCohort?.semester || 'II_SEMESTER').replace('_SEMESTER', ' Semester');
    const typeLabel =
      examType === 'OTHER'
        ? customExamType.trim() || 'Special'
        : EXAM_TYPES.find((t) => t.value === examType)?.label || examType;
    setTitle(`${yearLabel} ${semLabel} — ${selectedSubject.name} — ${typeLabel} Examination`);
  }, [selectedCohort, selectedSubject, examType, customExamType, titleManuallyEdited]);

  const selectedMappings = subjectMappings.filter((m) => selectedSectionIds.includes(m.sectionId));
  const selectedMappingIds = selectedMappings.map((m) => m.id);
  const { data: previewRosterStudents = [], isFetching: loadingRosterPreview } = useQuery<
    Array<{ id: string; registrationNumber: string; fullName: string; sectionName?: string }>
  >({
    queryKey: ['exam-modal-roster-preview', selectedMappingIds],
    enabled: open && showStudentsPreview && selectedMappingIds.length > 0,
    queryFn: async () => {
      const results = await Promise.all(
        selectedMappings.map(async (m) => {
          const res = await api.get(`/mappings/${m.id}/roster`);
          const list = (res.data.data?.students ?? []) as Array<{
            id: string;
            registrationNumber: string;
            fullName: string;
          }>;
          return list.map((s) => ({ ...s, sectionName: m.section.name }));
        })
      );
      return results.flat();
    },
  });
  const requiredSeats = selectedMappings.reduce(
    (sum, m) => sum + (m._count?.rosterMemberships ?? 0),
    0
  );
  const selectedCapacity = classrooms
    .filter((c) => selectedClassroomIds.includes(c.id))
    .reduce((sum, c) => sum + c.usableCapacity, 0);
  const allocatedFacultyNames = [...new Set(selectedMappings.map((m) => m.faculty.fullName))];

  const durationMinutes = useMemo(() => {
    const start = new Date(`${examDate}T${startTime}:00+05:30`);
    const end = new Date(`${examDate}T${endTime}:00+05:30`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
    return Math.round((end.getTime() - start.getTime()) / 60000);
  }, [examDate, startTime, endTime]);

  const visibilityEndLabel = useMemo(() => {
    const start = new Date(`${examDate}T${startTime}:00+05:30`);
    if (Number.isNaN(start.getTime())) return '—';
    const vis = new Date(start.getTime() + 10 * 60 * 1000);
    return vis.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [examDate, startTime]);

  function handleSessionChange(nextSession: 'AM' | 'PM') {
    setSession(nextSession);
    const defs = computeDefaultTimes(nextSession);
    setStartTime(defs.start);
    setEndTime(defs.end);
    setPubTime(defs.pub);
  }

  function toggleSection(secId: string) {
    setSelectedSectionIds((prev) =>
      prev.includes(secId) ? prev.filter((id) => id !== secId) : [...prev, secId]
    );
  }

  function toggleClassroom(roomId: string) {
    setSelectedClassroomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId]
    );
  }

  async function handleSubmit(generateSeating: boolean) {
    setError('');
    if (!subjectId) {
      setError('Please select a subject.');
      return;
    }
    if (selectedSectionIds.length === 0) {
      setError('Please select at least one mapped section.');
      return;
    }
    if (requiredSeats === 0) {
      setError('Cannot create an examination with zero mapped students. Please upload the permanent roster first.');
      return;
    }
    if (selectedClassroomIds.length === 0) {
      setError('Please select at least one classroom.');
      return;
    }
    if (durationMinutes <= 0) {
      setError('End time must be after start time.');
      return;
    }
    if (generateSeating && requiredSeats > selectedCapacity) {
      setError(
        `Insufficient classroom capacity (${selectedCapacity} usable seats) for ${requiredSeats} students. Select additional classrooms.`
      );
      return;
    }

    setLoading(true);
    try {
      const startIso = new Date(`${examDate}T${startTime}:00+05:30`).toISOString();
      const endIso = new Date(`${examDate}T${endTime}:00+05:30`).toISOString();
      const pubIso = new Date(`${pubDate}T${pubTime}:00+05:30`).toISOString();

      const res = await api.post('/examinations', {
        cohortId,
        subjectId,
        subjectCode: selectedSubject?.code,
        title: title.trim(),
        examType: examType === 'OTHER' && customExamType.trim() ? customExamType.trim().toUpperCase().replace(/\s+/g, '_') : examType,
        examDate,
        session,
        startTime: startIso,
        endTime: endIso,
        publicationTime: pubIso,
        sectionIds: selectedSectionIds,
        classroomIds: selectedClassroomIds,
        instructions: instructions.trim() || undefined,
        generateSeating,
      });

      onCreated(res.data?.data);
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to create examination.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidth="max-w-3xl"
      title="Create Examination & Seating Schedule"
      subtitle="RGMCET CSE • Timezone: Asia/Kolkata (IST) • Faculty-allocated & Admin-verified workflow"
      footer={
        <>
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            className="h-10 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium hover:bg-[var(--bg-secondary)] transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleSubmit(false)}
            className="h-10 px-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-semibold hover:border-[var(--accent-primary)] transition"
          >
            Save as Draft
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleSubmit(true)}
            className="w-full sm:w-auto min-h-[44px] sm:h-10 px-5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-70"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            Save &amp; Generate Seating
          </button>
        </>
      }
    >
      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
          {error}
        </div>
      )}

      {/* Academic Year & Cohort */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Academic Year
          </label>
          <select
            value={academicYearId}
            onChange={(e) => setAcademicYearId(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>
                {y.name} {y.isDefault ? '(Default)' : ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Student Year &amp; Semester
          </label>
          <select
            value={cohortId}
            onChange={(e) => setCohortId(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          >
            {filteredCohorts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.studentYear.replace('_YEAR', ' Year')} • {c.semester.replace('_SEMESTER', ' Sem')}{c.regulation ? ` (${c.regulation})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Subject & Exam Type */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Subject
          </label>
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          >
            {availableSubjects.length === 0 ? (
              <option value="">No assigned subjects available</option>
            ) : (
              availableSubjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Exam Type
          </label>
          <div className="flex gap-2">
            <select
              value={examType}
              onChange={(e) => setExamType(e.target.value)}
              className="flex-1 h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            >
              {EXAM_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            {examType === 'OTHER' && (
              <input
                type="text"
                placeholder="Custom Unit/Exam"
                value={customExamType}
                onChange={(e) => setCustomExamType(e.target.value)}
                className="flex-1 h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
              />
            )}
          </div>
        </div>
      </div>

      {/* Title */}
      <div>
        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
          Examination Title
        </label>
        <input
          type="text"
          value={title}
          onChange={(e) => {
            setTitleManuallyEdited(true);
            setTitle(e.target.value);
          }}
          className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
        />
      </div>

      {/* Group & Sections */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold">Sections &amp; Mapped Faculty</div>
            <div className="text-xs text-[var(--text-secondary)]">
              Faculty: {allocatedFacultyNames.length > 0 ? allocatedFacultyNames.join(', ') : 'Select a mapped section'}
            </div>
          </div>
          <div className="flex gap-1.5">
            {(['ALL', 'GROUP_A', 'GROUP_B'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGroupFilter(g)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                  groupFilter === g
                    ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                    : 'border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]'
                }`}
              >
                {g === 'ALL' ? 'All Groups' : g === 'GROUP_A' ? 'Group A' : 'Group B'}
              </button>
            ))}
          </div>
        </div>

        {subjectMappings.length === 0 ? (
          <div className="text-xs text-amber-600 dark:text-amber-400">
            No active faculty-subject-section mappings found for this filter.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {subjectMappings.map((m) => {
              const checked = selectedSectionIds.includes(m.sectionId);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleSection(m.sectionId)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-2 transition ${
                    checked
                      ? 'bg-[var(--selected-bg)] border-[var(--accent-primary)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-color)] bg-[var(--bg-secondary)]'
                  }`}
                >
                  <span>Section {m.section.name}</span>
                  <span className="opacity-70">({m._count.rosterMemberships} students)</span>
                </button>
              );
            })}
            {selectedMappings.length > 0 && (
              <button
                type="button"
                onClick={() => setShowStudentsPreview((v) => !v)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-[var(--border-color)] bg-[var(--bg-secondary)] hover:border-[var(--accent-primary)] flex items-center gap-1.5"
              >
                <Users className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                {showStudentsPreview ? 'Hide Students' : `View Students (${requiredSeats})`}
              </button>
            )}
          </div>
        )}

        {showStudentsPreview && selectedMappings.length > 0 && (
          <div className="mt-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3 space-y-2">
            <div className="text-xs font-semibold flex items-center justify-between">
              <span>Permanent Roster Students ({requiredSeats})</span>
              {loadingRosterPreview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            </div>
            {previewRosterStudents.length === 0 && !loadingRosterPreview ? (
              <div className="text-xs text-amber-600">No students mapped in the selected permanent roster yet.</div>
            ) : (
              <div className="max-h-40 overflow-y-auto divide-y divide-[var(--border-color)]/50 text-xs">
                {previewRosterStudents.map((stu, idx) => (
                  <div key={`${stu.id}-${idx}`} className="py-1 flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{stu.registrationNumber}</span>
                    <span className="flex-1 truncate">{stu.fullName}</span>
                    {stu.sectionName && (
                      <span className="text-[11px] text-[var(--text-secondary)]">Sec {stu.sectionName}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Date, Session, Time & Visibility */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Exam Date
          </label>
          <input
            type="date"
            value={examDate}
            onChange={(e) => {
              setExamDate(e.target.value);
              setPubDate(e.target.value);
            }}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Session
          </label>
          <select
            value={session}
            onChange={(e) => handleSessionChange(e.target.value as 'AM' | 'PM')}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          >
            <option value="AM">AM (Morning)</option>
            <option value="PM">PM (Afternoon)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Start Time
          </label>
          <input
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            End Time ({durationMinutes > 0 ? `${durationMinutes}m` : 'Invalid'})
          </label>
          <input
            type="time"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Publication Date
          </label>
          <input
            type="date"
            value={pubDate}
            onChange={(e) => setPubDate(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Publication Time
          </label>
          <input
            type="time"
            value={pubTime}
            onChange={(e) => setPubTime(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          />
        </div>
        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50 px-3 py-2 flex flex-col justify-center">
          <span className="text-[11px] text-[var(--text-secondary)]">Student Visibility Closes</span>
          <span className="text-xs font-semibold">{visibilityEndLabel} (+10 min after start)</span>
        </div>
      </div>

      {/* Classroom Multi-Select & Capacity */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold">Classrooms (ET BLOCK)</div>
          <div
            className={`text-xs font-medium flex items-center gap-1.5 ${
              selectedCapacity >= requiredSeats
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-500'
            }`}
          >
            {selectedCapacity >= requiredSeats ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5" />
            )}
            <span>
              Capacity: {selectedCapacity} usable seats / {requiredSeats} students
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {classrooms.map((c) => {
            const checked = selectedClassroomIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => toggleClassroom(c.id)}
                className={`p-2.5 rounded-xl border text-left transition ${
                  checked
                    ? 'bg-[var(--selected-bg)] border-[var(--accent-primary)]'
                    : 'border-[var(--border-color)] bg-[var(--bg-secondary)]'
                }`}
              >
                <div className="text-xs font-semibold">Room {c.roomNumber}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {c.block} • {c.usableCapacity} seats
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
          Instructions / Notes (Optional)
        </label>
        <textarea
          rows={2}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="Optional exam hall instructions for students or invigilators..."
          className="w-full p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
        />
      </div>
    </Modal>
  );
}
