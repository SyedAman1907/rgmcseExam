import { Component, ReactNode, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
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
  const [viewMode, setViewMode] = useState<'2D' | '3D'>(() => {
    if (typeof window === 'undefined') return '2D';
    const saved = window.sessionStorage.getItem('examseat_student_view');
    if (saved === '2D' || saved === '3D') return saved;
    return window.matchMedia('(min-width: 1024px)').matches ? '3D' : '2D';
  });
  const manualViewRef = useRef<boolean>(
    typeof window !== 'undefined' && Boolean(window.sessionStorage.getItem('examseat_student_view'))
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (!manualViewRef.current) {
        setViewMode(e.matches ? '3D' : '2D');
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const selectViewMode = (mode: '2D' | '3D') => {
    manualViewRef.current = true;
    window.sessionStorage.setItem('examseat_student_view', mode);
    setViewMode(mode);
  };
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<any>(null);
  const [countdownText, setCountdownText] = useState('');
  const clockOffsetRef = useRef(0);
  const autoRefetchedRef = useRef(false);
  const requestSeqRef = useRef(0);

  const performLookup = useCallback(async (rawReg: string, silent = false) => {
    const normalized = rawReg.trim().toUpperCase();
    if (!resolveStudentGroup(normalized)) {
      if (!silent) {
        setError('Please enter a valid RGMCET CSE registration number (e.g., 24091A0514).');
      }
      return;
    }
    const seq = ++requestSeqRef.current;
    if (!silent) {
      setError('');
      setLoading(true);
    }
    try {
      const res = await publicApi.post(
        `/public/student/seat-lookup`,
        { registrationNumber: normalized },
        {
          baseURL: PUBLIC_API_URL,
          timeout: 10000,
          headers: { 'Cache-Control': 'no-cache' },
        }
      );
      if (seq !== requestSeqRef.current) return; // Ignore stale out-of-order response
      const payload = res.data?.data ?? res.data;
      if (!payload || typeof payload !== 'object' || !payload.state) {
        throw new Error('Unexpected response structure from seat-lookup API.');
      }
      if (payload?.serverTime) {
        clockOffsetRef.current = new Date(payload.serverTime).getTime() - Date.now();
      }
      autoRefetchedRef.current = false;
      setResult(payload);
    } catch (err: unknown) {
      if (seq !== requestSeqRef.current) return;
      if (!silent) {
        const resp = (err as { response?: { status?: number; headers?: Record<string, string>; data?: { error?: { message?: string } } } })?.response;
        const status = resp?.status;
        const retryAfter = resp?.headers?.['retry-after'];
        const serverMsg = resp?.data?.error?.message;
        if (status === 429) {
          setError(
            retryAfter
              ? `Too many requests right now. Please wait ${retryAfter} seconds and click Retry.`
              : 'Too many requests right now. Please wait a few seconds and click Retry.'
          );
        } else {
          setError(
            status === 503 || !status
              ? "We couldn't retrieve your examination details right now. Please try again."
              : serverMsg || "We couldn't retrieve your examination details right now. Please try again."
          );
        }
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  usePublicRealtimeSync(() => {
    if (!regInput.trim() || !result) return;
    void performLookup(regInput, true);
  });

  // Live server-synced countdown & automatic refetch when publicationTime arrives
  useEffect(() => {
    const isWaiting =
      result?.state === 'AWAITING_PUBLICATION' ||
      result?.state === 'NOT_YET_PUBLISHED' ||
      result?.state === 'ALLOCATION_PENDING' ||
      result?.state === 'PENDING_ALLOCATION' ||
      result?.state === 'AWAITING_APPROVAL' ||
      result?.state === 'PENDING_APPROVAL' ||
      result?.state === 'UPCOMING';
    const isCounting =
      result?.state === 'AWAITING_PUBLICATION' ||
      result?.state === 'NOT_YET_PUBLISHED' ||
      result?.state === 'UPCOMING';
    if (!isWaiting) {
      setCountdownText('');
      return;
    }
    const pubMs = result?.publicationTime ? new Date(result.publicationTime).getTime() : 0;

    const tick = () => {
      if (!pubMs) {
        setCountdownText('');
        return;
      }
      const serverNow = Date.now() + clockOffsetRef.current;
      const diff = pubMs - serverNow;
      if (diff <= 0) {
        setCountdownText('00:00');
        if (!autoRefetchedRef.current) {
          autoRefetchedRef.current = true;
          void performLookup(regInput || result.registrationNumber, true);
        }
        return;
      }
      if (!isCounting) {
        setCountdownText('');
        return;
      }
      const totalSec = Math.ceil(diff / 1000);
      const hrs = Math.floor(totalSec / 3600);
      const mins = Math.floor((totalSec % 3600) / 60);
      const secs = totalSec % 60;
      const pad = (n: number) => String(n).padStart(2, '0');
      setCountdownText(hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`);
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    // Controlled 15s fallback poll while waiting for publication or allocation
    const poll = window.setInterval(() => {
      void performLookup(regInput || result.registrationNumber, true);
    }, 15_000);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(poll);
    };
  }, [result?.state, result?.publicationTime, result?.registrationNumber, regInput, performLookup]);

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setResult(null);
    await performLookup(regInput, false);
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
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-sm flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void performLookup(regInput, false)}
              className="px-3 py-1.5 rounded-lg bg-[#007AFF] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        )}

        {result?.state === 'SERVICE_UNAVAILABLE' && (
          <div className="p-6 rounded-2xl border border-red-500/30 bg-red-500/5 flex flex-wrap items-center justify-between gap-3 text-sm">
            <span>We couldn't retrieve your examination details right now. Please try again.</span>
            <button
              type="button"
              onClick={() => void performLookup(regInput || result.registrationNumber, false)}
              className="px-4 py-2 rounded-xl bg-[#007AFF] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        )}

        {result?.state === 'CANCELLED' && (
          <div className="p-8 rounded-2xl border border-red-500/30 bg-red-500/5 space-y-2 shadow-xs">
            <h2 className="text-xl font-semibold text-red-600 dark:text-red-400">
              Examination Cancelled
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Your examination ({result.subject?.name} • {result.subject?.code}) for{' '}
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {result.registrationNumber}
              </span>
              .
            </p>
            <p className="text-sm text-[var(--text-primary)] font-medium">
              Your examination has been cancelled. Take this opportunity to relax and prepare for your next challenge!
            </p>
            {result.cancelReason && (
              <p className="text-xs text-[var(--text-secondary)]">Reason: {result.cancelReason}</p>
            )}
          </div>
        )}

        {result?.state === 'STUDENT_NOT_FOUND' && (
          <div className="p-8 rounded-2xl border border-amber-500/30 bg-amber-500/5 text-center space-y-2 shadow-xs">
            <h2 className="text-xl font-semibold text-amber-700 dark:text-amber-300">
              Student Record Not Found
            </h2>
            <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">
              No active permanent student record was found for{' '}
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {result.registrationNumber}
              </span>
              . Please verify your registration number or contact the Examination Cell if your nominal roster has not been uploaded yet.
            </p>
          </div>
        )}

        {(result?.state === 'NO_EXAM_SCHEDULED' || result?.state === 'NO_EXAM') && (
          <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-center space-y-2 shadow-xs">
            <h2 className="text-xl font-semibold text-[var(--text-primary)]">No examination scheduled for today.</h2>
            <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">
              You have no upcoming or active examinations scheduled right now.
            </p>
          </div>
        )}

        {(result?.state === 'AWAITING_PUBLICATION' || result?.state === 'NOT_YET_PUBLISHED' || result?.state === 'PENDING_APPROVAL' || result?.state === 'AWAITING_APPROVAL' || result?.state === 'PENDING_ALLOCATION' || result?.state === 'UPCOMING') && (
          <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] space-y-3 shadow-xs">
            <div className="flex items-center gap-2 font-semibold text-lg">
              <Clock className="w-5 h-5 text-[var(--accent-primary)]" />
              {result.state === 'UPCOMING' || result.state === 'AWAITING_PUBLICATION' || result.state === 'NOT_YET_PUBLISHED'
                ? 'Approved — Scheduled for Publication'
                : result.state === 'PENDING_ALLOCATION'
                  ? 'Seating Allocation In Progress'
                  : 'Seating Under Verification'}
            </div>
            <p className="text-sm text-[var(--text-secondary)]">
              {result.studentName ? `${result.studentName} (${result.registrationNumber}) — ` : ''}
              {result.state === 'PENDING_APPROVAL' || result.state === 'AWAITING_APPROVAL'
                ? 'Your seating arrangement is under verification.'
                : result.state === 'PENDING_ALLOCATION'
                  ? 'Your seating allocation is being finalized and will appear here once published.'
                  : `Your seating arrangement for ${result.subject?.name ?? 'your examination'} (${result.subject?.code ?? ''}) is approved and will appear automatically at the scheduled publication time.`}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-xs">
              {result.subject && (
                <div className="rounded-xl bg-[var(--bg-primary)] px-3 py-2 border border-[var(--border-color)]">
                  <div className="text-[11px] text-[var(--text-secondary)]">Subject &amp; Unit</div>
                  <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                    {result.subject.name} ({result.subject.code})
                    {result.examType ? ` • ${String(result.examType).replace(/_/g, ' ')}` : ''}
                  </div>
                </div>
              )}
              {result.startTime && (
                <div className="rounded-xl bg-[var(--bg-primary)] px-3 py-2 border border-[var(--border-color)]">
                  <div className="text-[11px] text-[var(--text-secondary)]">Examination Start Time</div>
                  <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                    {new Date(result.startTime).toLocaleString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      hour12: true,
                    })}{' '}
                    IST
                  </div>
                </div>
              )}
              {result.publicationTime && (
                <div className="rounded-xl bg-[var(--bg-primary)] px-3 py-2 border border-[var(--border-color)]">
                  <div className="text-[11px] text-[var(--text-secondary)]">Scheduled Publication Time</div>
                  <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                    {new Date(result.publicationTime).toLocaleString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      hour12: true,
                    })}{' '}
                    IST
                  </div>
                </div>
              )}
            </div>
            {(result.state === 'UPCOMING' || result.state === 'AWAITING_PUBLICATION' || result.state === 'NOT_YET_PUBLISHED') && countdownText && (
              <div className="pt-1 flex items-center gap-2 text-xs text-[var(--accent-primary)] font-semibold">
                <span>Seat details will appear automatically in:</span>
                <span className="px-2.5 py-1 rounded-lg bg-[var(--selected-bg)] font-mono text-sm tabular-nums">
                  {countdownText}
                </span>
              </div>
            )}
          </div>
        )}

        {result?.state === 'CANCELLED' && (
          <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] space-y-2 shadow-xs">
            <h2 className="text-lg font-semibold text-red-600 dark:text-red-400">
              Examination Cancelled
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Your examination has been cancelled. Take this opportunity to relax and prepare for your next challenge!
            </p>
          </div>
        )}

        {(result?.state === 'EXAM_COMPLETED' || result?.state === 'COMPLETED') && (
          <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] space-y-2 shadow-xs">
            <h2 className="text-lg font-semibold text-emerald-600 dark:text-emerald-400">
              Great work!
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Your examination has been completed. Keep learning and keep growing.
            </p>
          </div>
        )}

        {result &&
          ![
            'STUDENT_NOT_FOUND',
            'PENDING_ALLOCATION',
            'NO_EXAM_SCHEDULED',
            'NO_EXAM',
            'AWAITING_PUBLICATION',
            'NOT_YET_PUBLISHED',
            'PENDING_APPROVAL',
            'AWAITING_APPROVAL',
            'UPCOMING',
            'EXAM_CANCELLED',
            'CANCELLED',
            'EXAM_COMPLETED',
            'COMPLETED',
            'VISIBILITY_CLOSED',
            'SEAT_AVAILABLE',
            'SEATING_AVAILABLE',
            'AVAILABLE',
            'SERVICE_UNAVAILABLE',
          ].includes(result.state) && (
            <div className="p-6 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-sm text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-3">
              <span>We are refreshing your examination status for {result.registrationNumber}. Please check again in a moment.</span>
              <button
                type="button"
                onClick={() => void performLookup(regInput || result.registrationNumber, false)}
                className="px-3 py-1.5 rounded-lg bg-[#007AFF] text-white text-xs font-semibold"
              >
                Refresh Status
              </button>
            </div>
          )}

        {result?.state === 'VISIBILITY_CLOSED' && (
          <div className="p-6 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-sm text-[var(--text-secondary)]">
            The seating visibility window for {result.subject?.name} has closed.
          </div>
        )}

        {(result?.state === 'SEAT_AVAILABLE' || result?.state === 'SEATING_AVAILABLE' || result?.state === 'AVAILABLE') && (
          <div className="space-y-4 sm:space-y-6">
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 sm:p-6 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-color)]">
                <div className="min-w-0">
                  <div className="text-xs text-[var(--text-secondary)]">Student</div>
                  <div className="font-semibold text-sm sm:text-base truncate">
                    {result.studentName || result.registrationNumber}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-[var(--text-secondary)]">Registration No.</div>
                  <div className="font-mono font-bold text-sm text-[var(--accent-primary)]">
                    {result.registrationNumber}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="min-w-0">
                  <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                    <BookOpen className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" /> Subject
                  </div>
                  <div className="font-semibold text-sm mt-1 break-words">{result.examination.subject.name}</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {result.examination.subject.code} • {result.examination.examType.replace(/_/g, ' ')}
                    {result.examination.cohortLabel ? ` • ${result.examination.cohortLabel}` : ''}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" /> Classroom
                  </div>
                  <div className="font-semibold text-sm mt-1">
                    {result.seat.classroom.roomNumber} ({result.seat.classroom.block})
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {result.seat.classroom.floor} •{' '}
                    {new Date(result.examination.startTime).toLocaleTimeString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-[var(--text-secondary)]">Assigned Seat</div>
                  <div className="text-xl sm:text-2xl font-bold text-[var(--accent-primary)] mt-1 tabular-nums">
                    {result.seat.seatCode}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                    Row {result.seat.row} • Bench {result.seat.bench} • Chair {result.seat.chair}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-[var(--text-secondary)]">Question Paper Set</div>
                  <div className="text-xl sm:text-2xl font-bold mt-1">
                    {result.seat.questionPaperSet.replace('SET_', 'Set ')}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] truncate">
                    Section {result.examination.section}
                    {result.examination.group ? ` (${result.examination.group})` : ''} • {result.examination.facultyName}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Classroom Seat Location</h2>
              <div className="inline-flex rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-1 gap-1">
                <button
                  type="button"
                  onClick={() => selectViewMode('2D')}
                  className={`min-h-[40px] sm:min-h-[34px] px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                    viewMode === '2D'
                      ? 'bg-[var(--accent-primary)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Grid className="w-3.5 h-3.5" /> 2D View
                </button>
                <button
                  type="button"
                  onClick={() => selectViewMode('3D')}
                  className={`min-h-[40px] sm:min-h-[34px] px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                    viewMode === '3D'
                      ? 'bg-[var(--accent-primary)] text-white'
                      : 'text-[var(--text-secondary)]'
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
                questionPaperSet={result.seat.questionPaperSet}
                disabledSeatCodes={result.seat.classroom.disabledSeatCodes ?? []}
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
                    questionPaperSet={result.seat.questionPaperSet}
                    disabledSeatCodes={result.seat.classroom.disabledSeatCodes ?? []}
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
                    disabledSeatCodes={result.seat.classroom.disabledSeatCodes ?? []}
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
