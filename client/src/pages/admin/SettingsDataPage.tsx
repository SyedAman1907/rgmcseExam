import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Trash2,
  ShieldAlert,
  CheckCircle2,
  Loader2,
  Database,
  RefreshCw,
  Activity,
  Wifi,
  WifiOff,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface DatabaseStatusPayload {
  status: 'CONNECTED' | 'DEGRADED' | 'DISCONNECTED';
  engine: string;
  latencyMs: number;
  environment: string;
  serverTimestamp: string;
  migrationsApplied: number;
  latestMigration: string;
  liveCounts: {
    totalStudents: number;
    totalFaculty: number;
    activeFaculty: number;
    totalSubjects: number;
    academicYears: number;
    sections: number;
    mappings: number;
    rosterMemberships: number;
    classrooms: number;
    usableSeats: number;
    examinations: number;
    approvedExaminations: number;
    publishedExaminations: number;
    ongoingExaminations: number;
    completedExaminations: number;
    cancelledExaminations: number;
    seatingAllocations: number;
  };
}

export default function SettingsDataPage() {
  const qc = useQueryClient();
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resultMsg, setResultMsg] = useState('');
  const [tabActive, setTabActive] = useState(() => !document.hidden);
  const [lastSyncAt, setLastSyncAt] = useState<string>('');

  useEffect(() => {
    const onVis = () => setTabActive(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const {
    data: dbStatus,
    isLoading: loadingDb,
    isFetching: fetchingDb,
    isError: dbError,
    error: dbErrorObj,
    refetch: refetchDb,
  } = useQuery<DatabaseStatusPayload>({
    queryKey: ['database-status'],
    queryFn: async () => {
      const res = await api.get('/settings/database-status');
      setLastSyncAt(new Date().toISOString());
      return res.data.data;
    },
    refetchInterval: tabActive ? 15_000 : false,
    retry: 1,
  });

  const {
    data: preview,
    isLoading: loadingPreview,
    refetch: refetchPreview,
  } = useQuery({
    queryKey: ['test-data-preview'],
    queryFn: async () => (await api.get('/settings/test-data/preview')).data.data,
  });

  const { data: mock22, refetch: refetchMock22 } = useQuery<{
    subjectCount: number;
    mappingCount: number;
    totalMockStudents: number;
    regularStudents: number;
    lateralStudents: number;
    groupACount: number;
    groupBCount: number;
    sectionCounts: Record<string, number>;
  }>({
    queryKey: ['mock-2-2-preview'],
    queryFn: async () => (await api.get('/settings/mock-2-2/preview')).data.data,
  });
  const [mockBusy, setMockBusy] = useState(false);

  async function handleMockAction(endpoint: string, successMessage: string) {
    setError('');
    setMockBusy(true);
    try {
      await api.post(endpoint);
      setResultMsg(successMessage);
      await Promise.all([handleRefreshAll(), refetchMock22(), qc.invalidateQueries({ queryKey: ['subjects'] })]);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setMockBusy(false);
    }
  }

  async function handleRefreshAll() {
    await Promise.all([
      refetchDb(),
      refetchPreview(),
      qc.invalidateQueries({ queryKey: ['admin-dashboard'] }),
      qc.invalidateQueries({ queryKey: ['students'] }),
      qc.invalidateQueries({ queryKey: ['mappings'] }),
      qc.invalidateQueries({ queryKey: ['examinations'] }),
    ]);
  }

  async function handleClearTestData() {
    setError('');
    setBusy(true);
    try {
      const res = await api.post('/settings/test-data/clear', {
        confirmationPhrase: phrase.trim(),
        password,
      });
      const d = res.data.data;
      setResultMsg(
        `Removed ${d.removedExams} test examinations, ${d.removedStudents} test students, and ${d.removedMemberships} test roster memberships. All official RGMCET records remain intact.`
      );
      await handleRefreshAll();
      setConfirmModalOpen(false);
      setPhrase('');
      setPassword('');
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const connectionState: 'CONNECTING' | 'CONNECTED' | 'DEGRADED' | 'DISCONNECTED' = loadingDb
    ? 'CONNECTING'
    : dbError
      ? 'DISCONNECTED'
      : dbStatus?.status ?? 'DISCONNECTED';

  const statusBadgeClass =
    connectionState === 'CONNECTED'
      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
      : connectionState === 'DEGRADED' || connectionState === 'CONNECTING'
        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
        : 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30';

  const lc = dbStatus?.liveCounts;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings &amp; Database Management</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Real-time Railway PostgreSQL health monitoring, live academic record counts, synchronization, and test data isolation
        </p>
      </div>

      {resultMsg && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-sm flex items-start gap-2.5">
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{resultMsg}</span>
        </div>
      )}

      {/* Section 1: Database Connection */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--selected-bg)] text-[var(--accent-primary)] flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold">1. Database Connection</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Authoritative Railway PostgreSQL connection verified via SELECT 1
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-3 py-1 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 ${statusBadgeClass}`}>
              {connectionState === 'DISCONNECTED' ? <WifiOff className="w-3.5 h-3.5" /> : <Wifi className="w-3.5 h-3.5" />}
              {connectionState}
            </span>
            <button
              type="button"
              disabled={fetchingDb}
              onClick={() => void refetchDb()}
              className="min-h-[40px] px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs font-semibold flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${fetchingDb ? 'animate-spin' : ''}`} />
              Test Connection
            </button>
          </div>
        </div>

        {dbError ? (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>PostgreSQL connection failed: {getApiErrorMessage(dbErrorObj)}</span>
          </div>
        ) : loadingDb ? (
          <DashboardSkeleton />
        ) : dbStatus ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
              <div className="text-[var(--text-secondary)]">Engine / Env</div>
              <div className="font-semibold mt-1">{dbStatus.engine} ({dbStatus.environment})</div>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
              <div className="text-[var(--text-secondary)]">Query Latency</div>
              <div className="font-semibold mt-1 tabular-nums">{dbStatus.latencyMs} ms</div>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
              <div className="text-[var(--text-secondary)]">Migrations Applied</div>
              <div className="font-semibold mt-1 truncate" title={dbStatus.latestMigration}>
                {dbStatus.migrationsApplied} ({dbStatus.latestMigration})
              </div>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
              <div className="text-[var(--text-secondary)]">Last Verified</div>
              <div className="font-semibold mt-1">{formatIstDateTime(dbStatus.serverTimestamp)}</div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Section 2: Live Academic Records */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold">2. Live Academic Records (PostgreSQL)</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Live database counts queried directly from Railway PostgreSQL
          </p>
        </div>

        {dbError ? (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 text-xs">
            Unable to load live counts while database is disconnected.
          </div>
        ) : loadingDb || !lc ? (
          <DashboardSkeleton />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {[
              { label: 'Students', val: lc.totalStudents },
              { label: 'Active Faculty', val: `${lc.activeFaculty}/${lc.totalFaculty}` },
              { label: 'Subjects', val: lc.totalSubjects },
              { label: 'Mappings', val: lc.mappings },
              { label: 'Roster Entries', val: lc.rosterMemberships },
              { label: 'Classrooms', val: `${lc.classrooms} (${lc.usableSeats} seats)` },
              { label: 'Examinations', val: lc.examinations },
              { label: 'Approved', val: lc.approvedExaminations },
              { label: 'Published', val: lc.publishedExaminations },
              { label: 'Ongoing', val: lc.ongoingExaminations },
              { label: 'Completed', val: lc.completedExaminations },
              { label: 'Seat Allocations', val: lc.seatingAllocations },
            ].map((item) => (
              <div key={item.label} className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
                <div className="text-[11px] text-[var(--text-secondary)]">{item.label}</div>
                <div className="text-base sm:text-lg font-bold mt-1 tabular-nums">{item.val}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 3: Synchronization Status */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold">3. Real-Time Synchronization Status</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              PostgreSQL LISTEN/NOTIFY + SSE active • Auto-refresh: 15s (paused when inactive) • Last sync:{' '}
              {lastSyncAt ? formatIstDateTime(lastSyncAt) : 'Syncing...'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleRefreshAll()}
          className="min-h-[40px] px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${fetchingDb ? 'animate-spin' : ''}`} />
          Refresh Data
        </button>
      </div>

      {/* Section 4: Test Data Management */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-500 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold">4. Test Data Management</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Clearing test data deletes ONLY records explicitly tagged as <code className="font-mono">isTestRecord = true</code>. All official RGMCET students, faculty, subjects, mappings, classrooms, and exam history are strictly preserved.
            </p>
          </div>
        </div>

        {loadingPreview ? (
          <DashboardSkeleton />
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
                <div className="text-xs text-[var(--text-secondary)]">Tagged Test Students</div>
                <div className="text-xl font-bold mt-1">{preview?.testStudents ?? 0}</div>
                <div className="text-[11px] text-emerald-600">Official: {preview?.officialStudents ?? 0}</div>
              </div>
              <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
                <div className="text-xs text-[var(--text-secondary)]">Tagged Test Roster Entries</div>
                <div className="text-xl font-bold mt-1">{preview?.testRosterMemberships ?? 0}</div>
                <div className="text-[11px] text-emerald-600">Official: {preview?.officialMemberships ?? 0}</div>
              </div>
              <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
                <div className="text-xs text-[var(--text-secondary)]">Tagged Test Examinations</div>
                <div className="text-xl font-bold mt-1">{preview?.testExaminations ?? 0}</div>
                <div className="text-[11px] text-emerald-600">Official: {preview?.officialExaminations ?? 0}</div>
              </div>
              <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
                <div className="text-xs text-[var(--text-secondary)]">Tagged Test Seat Allocations</div>
                <div className="text-xl font-bold mt-1">{preview?.testAllocations ?? 0}</div>
                <div className="text-[11px] text-emerald-600">Official: {preview?.officialAllocations ?? 0}</div>
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={
              (preview?.testStudents ?? 0) === 0 &&
              (preview?.testExaminations ?? 0) === 0 &&
              (preview?.testRosterMemberships ?? 0) === 0
            }
            onClick={() => {
              setError('');
              setConfirmModalOpen(true);
            }}
            className="min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" /> Clear All Test Data
          </button>
        </div>
      </div>

      {/* Second-Year (2-2) Mock Data & Integration */}
      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">II Year II Semester (2-2) Integration &amp; Mock Dataset</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Provisional 2-2 subjects (DTI, SE, OS, AIT, DBMS), 27 faculty mappings, and isolated 432 synthetic mock students (isTestRecord = true).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={mockBusy}
              onClick={() => void handleMockAction('/settings/mock-2-2/setup-mappings', 'Configured 5 second-year subjects and 27 provisional faculty mappings.')}
              className="h-9 px-3 rounded-xl border border-[var(--border-color)] hover:border-[var(--accent-primary)] text-xs font-semibold"
            >
              Setup 2-2 Subjects &amp; Mappings
            </button>
            <button
              type="button"
              disabled={mockBusy}
              onClick={() => void handleMockAction('/settings/mock-2-2/generate', 'Generated 432 second-year mock students (384 Regular + 48 Lateral) & subject enrollments.')}
              className="h-9 px-3 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold"
            >
              Generate 432 Mock Students
            </button>
            <button
              type="button"
              disabled={mockBusy}
              onClick={() => void refetchMock22()}
              className="h-9 px-3 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Verify Mock Data
            </button>
          </div>
        </div>

        {mock22 && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div className="rounded-xl bg-[var(--bg-primary)] p-3 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">2-2 Subjects</div>
              <div className="font-bold text-base">{mock22.subjectCount} / 5</div>
            </div>
            <div className="rounded-xl bg-[var(--bg-primary)] p-3 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Faculty Mappings</div>
              <div className="font-bold text-base">{mock22.mappingCount} / 27</div>
            </div>
            <div className="rounded-xl bg-[var(--bg-primary)] p-3 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Mock Students</div>
              <div className="font-bold text-base">{mock22.totalMockStudents}</div>
            </div>
            <div className="rounded-xl bg-[var(--bg-primary)] p-3 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Regular / Lateral</div>
              <div className="font-bold text-base">{mock22.regularStudents} / {mock22.lateralStudents}</div>
            </div>
            <div className="rounded-xl bg-[var(--bg-primary)] p-3 border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)]">Group A / B</div>
              <div className="font-bold text-base">{mock22.groupACount} / {mock22.groupBCount}</div>
            </div>
          </div>
        )}
      </div>

      <Modal
        open={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title="Confirm Test Data Deletion"
        subtitle="Administrator password verification and confirmation phrase required"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmModalOpen(false)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleClearTestData()}
              className="h-9 px-4 rounded-xl bg-red-600 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Purge Test Data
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
          <p className="text-xs text-[var(--text-secondary)]">
            This will permanently remove tagged test students, roster entries, and test examinations. Official records will not be touched.
          </p>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Type <span className="font-mono font-bold text-[var(--text-primary)]">CLEAR TEST DATA</span>
            </label>
            <input
              type="text"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder="CLEAR TEST DATA"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] font-mono text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Administrator Password
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter administrator password"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
