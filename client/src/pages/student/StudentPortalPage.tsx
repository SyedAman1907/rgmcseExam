import { Component, ReactNode, Suspense, lazy, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Clock, BookOpen, Box, Grid, Search, ShieldCheck } from 'lucide-react';
import { publicApi, PUBLIC_API_URL } from '../../services/api';
import { InstitutionalHeader } from '../../components/InstitutionalHeader';
import { GlobalFooter } from '../../components/GlobalFooter';
import { TextShimmer } from '../../components/TextShimmer';
import { Classroom2DMap } from '../../components/Classroom2DMap';
import { resolveStudentGroup } from '../../utils/registration';
import { usePublicRealtimeSync } from '../../hooks/useRealtimeSync';

const Classroom3DScene = lazy(() => import('../../components/Classroom3DScene'));

class WebGLErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

export default function StudentPortalPage() {
  const [regInput, setRegInput] = useState('');
  const [viewMode, setViewMode] = useState<'2D' | '3D'>('3D');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<any>(null);

  usePublicRealtimeSync(() => {
    const normalized = regInput.trim().toUpperCase();
    if (!normalized || !resolveStudentGroup(normalized) || !result) return;
    void publicApi
      .post(`/public/student/seat-lookup`, { registrationNumber: normalized }, { baseURL: PUBLIC_API_URL, timeout: 10000 })
      .then((res) => setResult(res.data.data))
      .catch(() => {
        // Keep last valid result on transient network errors
      });
  });

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError('');
    setResult(null);

    const normalized = regInput.trim().toUpperCase();
    if (!resolveStudentGroup(normalized)) {
      setError('Please enter a valid RGMCET CSE registration number (e.g., 24091A0514).');
      return;
    }

    setLoading(true);
    try {
      const res = await publicApi.post(
        `/public/student/seat-lookup`,
        { registrationNumber: normalized },
        {
          baseURL: PUBLIC_API_URL,
          timeout: 10000,
        }
      );
      setResult(res.data.data);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message || 'Unable to retrieve seating information. Please try again.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <InstitutionalHeader />

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
              Find Your Examination Seat
            </h1>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              Enter your registration number to view your classroom, bench, chair, and question paper set.
            </p>
          </div>
          <Link
            to="/login"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-semibold hover:border-[var(--accent-primary)] transition"
          >
            <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)]" />
            Faculty / Admin Login
          </Link>
        </div>

        <form
          onSubmit={handleLookup}
          className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 sm:p-6 shadow-xs flex flex-col sm:flex-row gap-3"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
            <input
              type="text"
              required
              value={regInput}
              onChange={(e) => setRegInput(e.target.value.toUpperCase())}
              placeholder="Enter Registration Number (e.g., 24091A0514)"
              className="w-full h-11 pl-10 pr-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="h-11 px-6 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-75 transition"
          >
            {loading ? (
              <TextShimmer text="Finding your examination seat..." className="!text-white/90" />
            ) : (
              'Find My Seat'
            )}
          </button>
        </form>

        {error && (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-sm">
            {error}
          </div>
        )}

        {result?.state === 'EXAM_CANCELLED' && (
          <div className="p-8 rounded-2xl border border-red-500/30 bg-red-500/5 space-y-2 shadow-xs">
            <h2 className="text-xl font-semibold text-red-600 dark:text-red-400">
              Examination Cancelled
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              The upcoming examination ({result.subject?.name} • {result.subject?.code}) for{' '}
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {result.registrationNumber}
              </span>{' '}
              has been cancelled.
            </p>
            {result.cancelReason && (
              <p className="text-xs text-[var(--text-secondary)]">Reason: {result.cancelReason}</p>
            )}
          </div>
        )}

        {result?.state === 'NO_EXAM_SCHEDULED' && (
          <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-center space-y-2 shadow-xs">
            <h2 className="text-xl font-semibold text-[var(--text-primary)]">You're all clear!</h2>
            <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">
              There are no examinations currently scheduled for{' '}
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {result.registrationNumber}
              </span>
              . Enjoy your day and keep learning!
            </p>
          </div>
        )}

        {result?.state === 'NOT_YET_PUBLISHED' && (
          <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] space-y-2 shadow-xs">
            <div className="flex items-center gap-2 font-semibold text-lg">
              <Clock className="w-5 h-5 text-[var(--accent-primary)]" />
              Get ready to shine!
            </div>
            <p className="text-sm text-[var(--text-secondary)]">
              Your examination ({result.subject?.name} • {result.subject?.code}) is coming up. Your
              seat details will be available at the scheduled publication time.
            </p>
            <p className="text-sm">
              Scheduled Publication Time:{' '}
              <span className="font-semibold tabular-nums">
                {new Date(result.publicationTime).toLocaleString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                })}
              </span>
            </p>
          </div>
        )}

        {result?.state === 'CANCELLED' && (
          <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] space-y-2 shadow-xs">
            <h2 className="text-lg font-semibold">A little change of plans!</h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Your examination has been cancelled. Keep smiling and use this extra time to prepare.
              Check back for further updates.
            </p>
          </div>
        )}

        {result?.state === 'COMPLETED' && (
          <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] space-y-2 shadow-xs">
            <h2 className="text-lg font-semibold">Well done!</h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Your examination has ended. Great effort! Wishing you the best for your results.
            </p>
          </div>
        )}

        {result?.state === 'VISIBILITY_CLOSED' && (
          <div className="p-6 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-sm text-[var(--text-secondary)]">
            The seating visibility window for {result.subject?.name} has closed.
          </div>
        )}

        {result?.state === 'SEATING_AVAILABLE' && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 shadow-xs">
              <div>
                <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5 text-[var(--accent-primary)]" /> Subject
                </div>
                <div className="font-semibold mt-1">{result.examination.subject.name}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {result.examination.subject.code} • {result.examination.examType.replace('_', ' ')}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[var(--accent-primary)]" /> Classroom
                </div>
                <div className="font-semibold mt-1">
                  {result.seat.classroom.roomNumber} ({result.seat.classroom.block})
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {result.seat.classroom.floor}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)]">Assigned Seat</div>
                <div className="text-2xl font-bold text-[var(--accent-primary)] mt-1 tabular-nums">
                  {result.seat.seatCode}
                </div>
                <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                  Row {result.seat.row} • Bench {result.seat.bench} • Chair {result.seat.chair}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)]">Question Paper Set</div>
                <div className="text-2xl font-bold mt-1">
                  {result.seat.questionPaperSet.replace('SET_', 'Set ')}
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Section {result.examination.section} • {result.examination.facultyName}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Classroom Seat Location</h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setViewMode('2D')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 border transition ${
                    viewMode === '2D'
                      ? 'bg-[var(--accent-primary)] text-white border-transparent'
                      : 'border-[var(--border-color)] bg-[var(--bg-secondary)]'
                  }`}
                >
                  <Grid className="w-3.5 h-3.5" /> 2D Map
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('3D')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 border transition ${
                    viewMode === '3D'
                      ? 'bg-[var(--accent-primary)] text-white border-transparent'
                      : 'border-[var(--border-color)] bg-[var(--bg-secondary)]'
                  }`}
                >
                  <Box className="w-3.5 h-3.5" /> 3D View
                </button>
              </div>
            </div>

            {viewMode === '2D' ? (
              <Classroom2DMap
                rows={result.seat.classroom.rows}
                benchesPerRow={result.seat.classroom.benchesPerRow}
                chairsPerBench={result.seat.classroom.chairsPerBench}
                targetRow={result.seat.row}
                targetBench={result.seat.bench}
                targetChair={result.seat.chair}
                seatCode={result.seat.seatCode}
              />
            ) : (
              <WebGLErrorBoundary
                fallback={
                  <Classroom2DMap
                    rows={result.seat.classroom.rows}
                    benchesPerRow={result.seat.classroom.benchesPerRow}
                    chairsPerBench={result.seat.classroom.chairsPerBench}
                    targetRow={result.seat.row}
                    targetBench={result.seat.bench}
                    targetChair={result.seat.chair}
                    seatCode={result.seat.seatCode}
                  />
                }
              >
                <Suspense
                  fallback={
                    <div className="p-8 text-center text-sm">
                      <TextShimmer text="Preparing classroom visualization..." />
                    </div>
                  }
                >
                  <Classroom3DScene
                    rows={result.seat.classroom.rows}
                    benchesPerRow={result.seat.classroom.benchesPerRow}
                    chairsPerBench={result.seat.classroom.chairsPerBench}
                    targetRow={result.seat.row}
                    targetBench={result.seat.bench}
                    targetChair={result.seat.chair}
                    seatCode={result.seat.seatCode}
                    questionPaperSet={result.seat.questionPaperSet}
                  />
                </Suspense>
              </WebGLErrorBoundary>
            )}
          </div>
        )}
      </main>

      <GlobalFooter />
    </div>
  );
}
