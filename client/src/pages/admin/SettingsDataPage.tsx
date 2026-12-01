import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, ShieldAlert, CheckCircle2, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

export default function SettingsDataPage() {
  const qc = useQueryClient();
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resultMsg, setResultMsg] = useState('');

  const { data: preview, isLoading } = useQuery({
    queryKey: ['test-data-preview'],
    queryFn: async () => (await api.get('/settings/test-data/preview')).data.data,
  });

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
        `Removed ${d.removedExams} test examinations, ${d.removedStudents} test students, and ${d.removedMemberships} test roster memberships. All official RGMCET faculty, subjects, sections, and classrooms remain intact.`
      );
      await qc.invalidateQueries({ queryKey: ['test-data-preview'] });
      await qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
      await qc.invalidateQueries({ queryKey: ['students'] });
      await qc.invalidateQueries({ queryKey: ['examinations'] });
      setConfirmModalOpen(false);
      setPhrase('');
      setPassword('');
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings &amp; Data Management</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Safely inspect and purge seeded test datasets prior to live RGMCET semester examinations
        </p>
      </div>

      {resultMsg && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-sm flex items-start gap-2.5">
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{resultMsg}</span>
        </div>
      )}

      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-500 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold">Seeded / Tagged Test Data Isolation</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Clearing test data removes ONLY records marked as test records. Official Academic Year (2026–2027), 23 CSE Faculty accounts, 7 CSE Subjects, 30 Faculty–Subject Mappings, and 6 ET BLOCK Classrooms (3010–3060) are strictly preserved.
            </p>
          </div>
        </div>

        {isLoading ? (
          <DashboardSkeleton />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
              <div className="text-xs text-[var(--text-secondary)]">Test Students</div>
              <div className="text-2xl font-bold mt-1">{preview?.testStudents ?? 0}</div>
            </div>
            <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
              <div className="text-xs text-[var(--text-secondary)]">Test Roster Entries</div>
              <div className="text-2xl font-bold mt-1">{preview?.testRosterMemberships ?? 0}</div>
            </div>
            <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
              <div className="text-xs text-[var(--text-secondary)]">Test Examinations</div>
              <div className="text-2xl font-bold mt-1">{preview?.testExaminations ?? 0}</div>
            </div>
            <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50">
              <div className="text-xs text-[var(--text-secondary)]">Test Seat Allocations</div>
              <div className="text-2xl font-bold mt-1">{preview?.testAllocations ?? 0}</div>
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={
              (preview?.testStudents ?? 0) === 0 &&
              (preview?.testExaminations ?? 0) === 0
            }
            onClick={() => {
              setError('');
              setConfirmModalOpen(true);
            }}
            className="h-10 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" /> Clear All Test Data
          </button>
        </div>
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
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Type <span className="font-mono font-bold text-red-500">DELETE TEST DATA</span> exactly
            </label>
            <input
              type="text"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder="DELETE TEST DATA"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] font-mono"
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
              placeholder="Enter Admin password"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
