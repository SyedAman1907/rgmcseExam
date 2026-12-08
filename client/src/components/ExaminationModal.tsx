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
  { value: 'UNIT_1', label: 'UNIT 1' },
  { value: 'UNIT_2', label: 'UNIT 2' },
  { value: 'UNIT_3', label: 'UNIT 3' },
  { value: 'UNIT_4', label: 'UNIT 4' },
  { value: 'UNIT_5', label: 'UNIT 5' },
];

const SECTION_DEFAULT_ROOM: Record<string, string> = {
  A1: '3010',
  A2: '3020',
  A3: '3030',
  A4: '3040',
  A5: '3050',
  A6: '3060',
};

function computeDefaultTimes(session: 'AM' | 'PM') {
  return session === 'AM'
    ? { start: '09:30', end: '10:30', pub: '09:10' }
    : { start: '14:00', end: '15:00', pub: '13:40' };
}

function format12Hour(dateStr: string, timeStr: string): string {
  const d = new Date(`${dateStr}T${timeStr}:00+05:30`);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function subtractMinutesIst(dateStr: string, timeStr: string, minutes: number): { date: string; time: string } | null {
  const d = new Date(`${dateStr}T${timeStr}:00+05:30`);
  if (Number.isNaN(d.getTime())) return null;
  const shifted = new Date(d.getTime() - minutes * 60 * 1000);
  // Format in Asia/Kolkata (YYYY-MM-DD and HH:mm 24-hour)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(shifted);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${hour}:${get('minute')}`,
  };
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
  const [title, setTitle] = useState('');
  const [titleManuallyEdited, setTitleManuallyEdited] = useState(false);
  const [examDate, setExamDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [session, setSession] = useState<'AM' | 'PM'>('AM');
  const [startTime, setStartTime] = useState('09:30');
  const [endTime, setEndTime] = useState('10:30');
  const [pubDate, setPubDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [pubTime, setPubTime] = useState('09:10');
  const [pubManuallyEdited, setPubManuallyEdited] = useState(false);
  const [selectedClassroomIds, setSelectedClassroomIds] = useState<string[]>([]);
  const [instructions, setInstructions] = useState('');
  const [showStudentsPreview, setShowStudentsPreview] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progressStage, setProgressStage] = useState('');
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
    queryKey: ['subjects', cohortId],
    enabled: open && Boolean(cohortId),
    queryFn: async ({ signal }) =>
      (await api.get('/subjects', { params: { cohortId }, signal })).data.data ?? [],
  });

  const { data: mappings = [] } = useQuery<MappingItem[]>({
    queryKey: ['mappings', cohortId],
    enabled: open && Boolean(cohortId),
    queryFn: async ({ signal }) =>
      (await api.get('/mappings', { params: { cohortId }, signal })).data.data ?? [],
  });

  const { data: classrooms = [] } = useQuery<ClassroomItem[]>({
    queryKey: ['classrooms'],
    enabled: open,
    queryFn: async () => (await api.get('/classrooms')).data.data ?? [],
  });

  const { data: existingExams = [] } = useQuery<
    Array<{ id: string; title: string; status: string; startTime: string; endTime: string; roomNumbers?: string[] }>
  >({
    queryKey: ['examinations'],
    enabled: open,
    queryFn: async () => (await api.get('/examinations')).data.data ?? [],
  });

  function handleAcademicYearChange(nextYearId: string) {
    setAcademicYearId(nextYearId);
    setCohortId('');
    setSubjectId('');
    setSelectedSectionIds([]);
    setSelectedClassroomIds([]);
    setShowStudentsPreview(false);
    setError('');
  }

  function handleCohortChange(nextCohortId: string) {
    setCohortId(nextCohortId);
    setSubjectId('');
    setSelectedSectionIds([]);
    setSelectedClassroomIds([]);
    setShowStudentsPreview(false);
    setError('');
  }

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
      const iiiYear = filteredCohorts.find((c) => c.studentYear === 'III_YEAR');
      setCohortId((iiiYear || filteredCohorts[0]).id);
    }
  }, [open, filteredCohorts, cohortId]);

  const availableSubjects = useMemo(() => {
    if (!cohortId) return [];
    const cohortSubjects = subjects.filter((s) => s.cohortId === cohortId);
    if (user?.role === 'FACULTY') {
      const allowedSubIds = new Set(mappings.filter((m) => m.cohortId === cohortId).map((m) => m.subjectId));
      return cohortSubjects.filter((s) => allowedSubIds.has(s.id));
    }
    return cohortSubjects;
  }, [subjects, mappings, user?.role, cohortId]);

  useEffect(() => {
    if (!open) return;
    if (preselectedSubjectId && availableSubjects.some((s) => s.id === preselectedSubjectId)) {
      setSubjectId(preselectedSubjectId);
    } else if (
      (!subjectId || !availableSubjects.some((s) => s.id === subjectId)) &&
      availableSubjects.length > 0
    ) {
      setSubjectId(availableSubjects[0].id);
    } else if (availableSubjects.length === 0) {
      setSubjectId('');
    }
  }, [open, preselectedSubjectId, availableSubjects, subjectId]);

  const subjectMappings = useMemo(() => {
    return mappings
      .filter(
        (m) =>
          m.cohortId === cohortId &&
          m.subjectId === subjectId &&
          (groupFilter === 'ALL' || m.section?.group === groupFilter)
      )
      .sort((a, b) => a.section.name.localeCompare(b.section.name));
  }, [mappings, cohortId, subjectId, groupFilter]);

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

  // Enforce permanent Section -> Classroom mapping (A1->3010 ... A6->3060)
  useEffect(() => {
    if (!open || classrooms.length === 0) return;
    const roomByNumber = new Map(classrooms.map((c) => [c.roomNumber, c]));
    const mappedRoomIds = selectedSectionIds
      .map((secId) => {
        const secName = subjectMappings.find((m) => m.sectionId === secId)?.section?.name;
        const roomNo = secName ? SECTION_DEFAULT_ROOM[secName] : undefined;
        return roomNo ? roomByNumber.get(roomNo)?.id : undefined;
      })
      .filter((id): id is string => Boolean(id));
    setSelectedClassroomIds([...new Set(mappedRoomIds)]);
  }, [open, selectedSectionIds, subjectMappings, classrooms]);

  const selectedCohort = cohorts.find((c) => c.id === cohortId);
  const selectedSubject = subjects.find((s) => s.id === subjectId);

  useEffect(() => {
    if (titleManuallyEdited || !selectedSubject) return;
    const yearLabel = (selectedCohort?.studentYear || 'III_YEAR').replace('_YEAR', ' Year');
    const semLabel = (selectedCohort?.semester || 'II_SEMESTER').replace('_SEMESTER', ' Semester');
    const typeLabel = EXAM_TYPES.find((t) => t.value === examType)?.label || examType.replace('_', ' ');
    setTitle(`${yearLabel} ${semLabel} — ${selectedSubject.name} — ${typeLabel} Examination`);
  }, [selectedCohort, selectedSubject, examType, titleManuallyEdited]);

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

  // Keep default publication time = 20 minutes before startTime (Asia/Kolkata, handles midnight/date transitions)
  useEffect(() => {
    if (pubManuallyEdited) return;
    const computed = subtractMinutesIst(examDate, startTime, 20);
    if (computed) {
      setPubDate(computed.date);
      setPubTime(computed.time);
    }
  }, [examDate, startTime, pubManuallyEdited]);

  // Keep session AM/PM aligned with startTime
  useEffect(() => {
    const hour = Number(startTime.split(':')[0]);
    if (!Number.isNaN(hour)) {
      setSession(hour >= 12 ? 'PM' : 'AM');
    }
  }, [startTime]);

  function handleSessionChange(nextSession: 'AM' | 'PM') {
    setSession(nextSession);
    setPubManuallyEdited(false);
    const defs = computeDefaultTimes(nextSession);
    setStartTime(defs.start);
    setEndTime(defs.end);
    setPubDate(examDate);
    setPubTime(defs.pub);
  }

  const roomByNumber = useMemo(
    () => new Map(classrooms.map((c) => [c.roomNumber, c])),
    [classrooms]
  );

  const classroomConflictByNumber = useMemo(() => {
    const map = new Map<string, string>();
    const start = new Date(`${examDate}T${startTime}:00+05:30`);
    const end = new Date(`${examDate}T${endTime}:00+05:30`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return map;

    for (const ex of existingExams) {
      if (['CANCELLED', 'REJECTED'].includes(ex.status)) continue;
      const exStart = new Date(ex.startTime);
      const exEnd = new Date(ex.endTime);
      if (exStart < end && exEnd > start) {
        for (const r of ex.roomNumbers ?? []) {
          map.set(r, ex.title);
        }
      }
    }
    return map;
  }, [existingExams, examDate, startTime, endTime]);

  function selectAllVisibleSections() {
    setSelectedSectionIds(subjectMappings.map((m) => m.sectionId));
  }

  function deselectAllSections() {
    setSelectedSectionIds([]);
  }

  function toggleSection(secId: string) {
    setSelectedSectionIds((prev) =>
      prev.includes(secId) ? prev.filter((id) => id !== secId) : [...prev, secId]
    );
  }

  async function handleSubmit(generateSeating: boolean) {
    if (loading) return;
    setError('');
    if (!cohortId || !subjectId) {
      setError('Please select an academic cohort and subject.');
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
      setError('No permanent classrooms resolved for the selected sections.');
      return;
    }
    if (durationMinutes <= 0) {
      setError('End time must be after start time.');
      return;
    }
    const startMs = new Date(`${examDate}T${startTime}:00+05:30`).getTime();
    const pubMs = new Date(`${pubDate}T${pubTime}:00+05:30`).getTime();
    if (Number.isNaN(pubMs) || pubMs >= startMs) {
      setError('Publication time must be before the examination start time.');
      return;
    }
    if (generateSeating && requiredSeats > selectedCapacity) {
      setError(
        `Insufficient classroom capacity (${selectedCapacity} usable seats) for ${requiredSeats} students.`
      );
      return;
    }

    setLoading(true);
    setProgressStage(
      generateSeating
        ? 'Validating student rosters & classroom availability...'
        : 'Validating examination schedule...'
    );
    try {
      const startIso = new Date(`${examDate}T${startTime}:00+05:30`).toISOString();
      const endIso = new Date(`${examDate}T${endTime}:00+05:30`).toISOString();
      const pubIso = new Date(`${pubDate}T${pubTime}:00+05:30`).toISOString();
      const idempotencyKey = crypto.randomUUID();

      if (generateSeating) {
        setProgressStage('Generating conflict-free seating & assigning sets...');
      }

      const res = await api.post('/examinations', {
        cohortId,
        subjectId,
        subjectCode: selectedSubject?.code,
        title: title.trim(),
        examType,
        examDate,
        session,
        startTime: startIso,
        endTime: endIso,
        publicationTime: pubIso,
        sectionIds: selectedSectionIds,
        classroomIds: selectedClassroomIds,
        instructions: instructions.trim() || undefined,
        generateSeating,
        idempotencyKey,
      });

      setProgressStage('Completed');
      onCreated(res.data?.data);
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to create examination.'));
    } finally {
      setLoading(false);
      setProgressStage('');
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
      {loading && progressStage && (
        <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400 text-xs flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>{progressStage}</span>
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
            onChange={(e) => handleAcademicYearChange(e.target.value)}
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
            onChange={(e) => handleCohortChange(e.target.value)}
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
            Exam Unit
          </label>
          <select
            value={examType}
            onChange={(e) => setExamType(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          >
            {EXAM_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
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
            <div className="text-xs font-semibold">Section-Wise Faculty, Roster &amp; Permanent Classroom Allocation</div>
            <div className="text-xs text-[var(--text-secondary)]">
              Selected: {selectedMappings.length} section(s) • {requiredSeats} students • {selectedCapacity} usable seats
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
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
            {subjectMappings.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={selectAllVisibleSections}
                  className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--border-color)] bg-[var(--bg-secondary)] hover:border-[var(--accent-primary)]"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={deselectAllSections}
                  className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--border-color)] bg-[var(--bg-secondary)] hover:border-[var(--accent-primary)]"
                >
                  Deselect All
                </button>
              </>
            )}
          </div>
        </div>

        {subjectMappings.length === 0 ? (
          <div className="text-xs text-amber-600 dark:text-amber-400">
            No active faculty-subject-section mappings found for this cohort and filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {subjectMappings.map((m) => {
              const checked = selectedSectionIds.includes(m.sectionId);
              const permRoomNo = SECTION_DEFAULT_ROOM[m.section.name];
              const permRoom = permRoomNo ? roomByNumber.get(permRoomNo) : undefined;
              const conflictTitle = permRoomNo ? classroomConflictByNumber.get(permRoomNo) : undefined;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleSection(m.sectionId)}
                  className={`p-3 rounded-xl border text-left transition space-y-1 ${
                    checked
                      ? 'bg-[var(--selected-bg)] border-[var(--accent-primary)]'
                      : 'border-[var(--border-color)] bg-[var(--bg-secondary)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">
                      Section {m.section.name}{' '}
                      <span className="text-[11px] font-normal text-[var(--text-secondary)]">
                        ({m.section.group === 'GROUP_A' ? 'Group A' : 'Group B'})
                      </span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        conflictTitle
                          ? 'bg-red-500/15 text-red-500'
                          : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {conflictTitle ? 'Occupied' : 'Available'}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-[var(--accent-primary)] truncate">
                    {m.faculty.fullName}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                    <span>{m._count.rosterMemberships} students</span>
                    <span>
                      ET BLOCK {permRoomNo || '—'} ({permRoom?.usableCapacity ?? 72} seats)
                    </span>
                  </div>
                  {conflictTitle && (
                    <div className="text-[10px] text-red-500 truncate">Conflict: {conflictTitle}</div>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {selectedMappings.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-xs text-[var(--text-secondary)] truncate">
              Faculty: {allocatedFacultyNames.join(', ')}
            </div>
            <button
              type="button"
              onClick={() => setShowStudentsPreview((v) => !v)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-[var(--border-color)] bg-[var(--bg-secondary)] hover:border-[var(--accent-primary)] flex items-center gap-1.5"
            >
              <Users className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              {showStudentsPreview ? 'Hide Students' : `View Students (${requiredSeats})`}
            </button>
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
            Start Time ({format12Hour(examDate, startTime)})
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
            End Time ({format12Hour(examDate, endTime)} • {durationMinutes > 0 ? `${durationMinutes}m` : 'Invalid'})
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
            onChange={(e) => {
              setPubManuallyEdited(true);
              setPubDate(e.target.value);
            }}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Publication Time ({format12Hour(pubDate, pubTime)})
          </label>
          <input
            type="time"
            value={pubTime}
            onChange={(e) => {
              setPubManuallyEdited(true);
              setPubTime(e.target.value);
            }}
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
            const conflictTitle = classroomConflictByNumber.get(c.roomNumber);
            const mappedSection = Object.entries(SECTION_DEFAULT_ROOM).find(([, r]) => r === c.roomNumber)?.[0];
            return (
              <div
                key={c.id}
                className={`p-2.5 rounded-xl border text-left transition ${
                  checked
                    ? 'bg-[var(--selected-bg)] border-[var(--accent-primary)]'
                    : 'border-[var(--border-color)] bg-[var(--bg-secondary)] opacity-70'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Room {c.roomNumber}</span>
                  {mappedSection && (
                    <span className="text-[10px] font-mono text-[var(--accent-primary)]">{mappedSection}</span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {c.block} • {c.usableCapacity} seats
                </div>
                {conflictTitle && (
                  <div className="text-[10px] text-red-500 truncate mt-0.5">Occupied: {conflictTitle}</div>
                )}
              </div>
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
