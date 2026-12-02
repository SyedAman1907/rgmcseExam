import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  CheckCircle2,
  Database,
  Play,
  RefreshCw,
  Server,
  ShieldAlert,
  AlertTriangle,
  Clock,
  Cpu,
} from 'lucide-react';
import { api } from '../../services/api';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface DiagnosticResult {
  name: string;
  endpoint: string;
  status: number | string;
  latencyMs: number;
  ok: boolean;
}

function StatusBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
        ok
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
          : 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-red-500'}`} />
      {label}
    </span>
  );
}

export default function SystemHealthPage() {
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResults, setDiagResults] = useState<DiagnosticResult[] | null>(null);

  const healthQuery = useQuery({
    queryKey: ['system-health-overview'],
    queryFn: async () => (await api.get('/health')).data,
    refetchInterval: 30_000,
  });

  const dbQuery = useQuery({
    queryKey: ['system-health-database'],
    queryFn: async () => (await api.get('/health/database')).data.data,
    refetchInterval: 30_000,
  });

  const servicesQuery = useQuery({
    queryKey: ['system-health-services'],
    queryFn: async () => (await api.get('/health/services')).data.data,
    refetchInterval: 30_000,
  });

  const metricsQuery = useQuery({
    queryKey: ['system-health-metrics'],
    queryFn: async () => (await api.get('/health/metrics')).data.data,
    refetchInterval: 30_000,
  });

  async function handleRefreshAll() {
    await Promise.all([
      healthQuery.refetch(),
      dbQuery.refetch(),
      servicesQuery.refetch(),
      metricsQuery.refetch(),
    ]);
  }

  async function handleRunDiagnostics() {
    setDiagRunning(true);
    const checks: Array<{ name: string; endpoint: string; allow404?: boolean }> = [
      { name: 'Liveness Probe', endpoint: '/health/live' },
      { name: 'Readiness Probe', endpoint: '/health/ready' },
      { name: 'Authentication Service', endpoint: '/auth/me' },
      { name: 'Classroom Service', endpoint: '/classrooms' },
      { name: 'Subject Service', endpoint: '/subjects' },
      { name: 'Examination Service', endpoint: '/examinations' },
      { name: 'Faculty Workspace Service', endpoint: '/faculty' },
      { name: 'Dashboard Analytics', endpoint: '/dashboard' },
    ];

    const results: DiagnosticResult[] = [];
    for (const chk of checks) {
      const started = performance.now();
      try {
        const res = await api.get(chk.endpoint);
        results.push({
          name: chk.name,
          endpoint: chk.endpoint,
          status: res.status,
          latencyMs: Math.round(performance.now() - started),
          ok: res.status >= 200 && res.status < 300,
        });
      } catch (err: unknown) {
        const status =
          (err as { response?: { status?: number } })?.response?.status ?? 'ERR';
        results.push({
          name: chk.name,
          endpoint: chk.endpoint,
          status,
          latencyMs: Math.round(performance.now() - started),
          ok: Boolean(chk.allow404 && status === 404),
        });
      }
    }
    setDiagResults(results);
    setDiagRunning(false);
    void handleRefreshAll();
  }

  const isLoading =
    healthQuery.isLoading ||
    dbQuery.isLoading ||
    servicesQuery.isLoading ||
    metricsQuery.isLoading;

  if (isLoading) {
    return <DashboardSkeleton />;
  }

  const health = healthQuery.data;
  const db = dbQuery.data;
  const services = servicesQuery.data;
  const metrics = metricsQuery.data;
  const isRefreshing =
    healthQuery.isFetching ||
    dbQuery.isFetching ||
    servicesQuery.isFetching ||
    metricsQuery.isFetching;

  const overallOk = Boolean(health?.success && db?.connected);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1D1D1F] dark:text-white">
            System Health &amp; API Telemetry
          </h1>
          <p className="text-sm text-[#6E6E73] dark:text-neutral-400 mt-0.5">
            Live PostgreSQL connectivity, background services, and API latency metrics
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={isRefreshing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-white dark:bg-neutral-900 border border-black/10 dark:border-white/10 text-[#1D1D1F] dark:text-white hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            Refresh Health
          </button>
          <button
            type="button"
            onClick={() => void handleRunDiagnostics()}
            disabled={diagRunning}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-[#007AFF] text-white hover:bg-[#0066D6] transition-colors disabled:opacity-50"
          >
            <Play className="w-4 h-4" />
            {diagRunning ? 'Running Diagnostics...' : 'Run Diagnostics'}
          </button>
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-neutral-900 rounded-2xl p-5 border border-black/5 dark:border-white/10 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#6E6E73] dark:text-neutral-400">
              Overall Status
            </span>
            <Activity className="w-4 h-4 text-[#007AFF]" />
          </div>
          <div className="mt-3 flex items-center justify-between">
            <span className="text-xl font-semibold text-[#1D1D1F] dark:text-white">
              {overallOk ? 'Operational' : 'Degraded'}
            </span>
            <StatusBadge ok={overallOk} label={overallOk ? 'Healthy' : 'Issue'} />
          </div>
          <p className="text-xs text-[#6E6E73] dark:text-neutral-400 mt-2">
            Version {metrics?.appVersion ?? '1.0.0'} · Commit{' '}
            <span className="font-mono">
              {String(metrics?.commitSha ?? 'local').slice(0, 7)}
            </span>
          </p>
        </div>

        <div className="bg-white dark:bg-neutral-900 rounded-2xl p-5 border border-black/5 dark:border-white/10 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#6E6E73] dark:text-neutral-400">
              PostgreSQL Database
            </span>
            <Database className="w-4 h-4 text-[#007AFF]" />
          </div>
          <div className="mt-3 flex items-center justify-between">
            <span className="text-xl font-semibold text-[#1D1D1F] dark:text-white">
              {db?.latencyMs ?? 0} ms
            </span>
            <StatusBadge
              ok={Boolean(db?.connected)}
              label={db?.connected ? 'Connected' : 'Disconnected'}
            />
          </div>
          <p className="text-xs text-[#6E6E73] dark:text-neutral-400 mt-2">
            Mode: {db?.mode ?? 'postgresql'}
          </p>
        </div>

        <div className="bg-white dark:bg-neutral-900 rounded-2xl p-5 border border-black/5 dark:border-white/10 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#6E6E73] dark:text-neutral-400">
              API Latency (Avg / P95)
            </span>
            <Clock className="w-4 h-4 text-[#007AFF]" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-xl font-semibold text-[#1D1D1F] dark:text-white">
              {metrics?.avgResponseTimeMs ?? 0} ms
            </span>
            <span className="text-xs text-[#6E6E73] dark:text-neutral-400">
              P95: {metrics?.p95ResponseTimeMs ?? 0} ms
            </span>
          </div>
          <p className="text-xs text-[#6E6E73] dark:text-neutral-400 mt-2">
            {metrics?.requestCount ?? 0} requests · {metrics?.errorRatePct ?? 0}% 5xx rate
          </p>
        </div>

        <div className="bg-white dark:bg-neutral-900 rounded-2xl p-5 border border-black/5 dark:border-white/10 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#6E6E73] dark:text-neutral-400">
              Runtime &amp; Memory
            </span>
            <Cpu className="w-4 h-4 text-[#007AFF]" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-xl font-semibold text-[#1D1D1F] dark:text-white">
              {metrics?.memory?.rssMb ?? 0} MB
            </span>
            <span className="text-xs text-[#6E6E73] dark:text-neutral-400">
              Heap {metrics?.memory?.heapUsedMb ?? 0} MB
            </span>
          </div>
          <p className="text-xs text-[#6E6E73] dark:text-neutral-400 mt-2">
            Uptime: {Math.floor((metrics?.uptimeSeconds ?? 0) / 60)}m{' '}
            {(metrics?.uptimeSeconds ?? 0) % 60}s
          </p>
        </div>
      </div>

      {/* Services & Database Counts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-neutral-900 rounded-2xl p-5 border border-black/5 dark:border-white/10 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#007AFF]" />
            <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-white">
              Core Services
            </h2>
          </div>
          <div className="divide-y divide-black/5 dark:divide-white/10 text-sm">
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-[#1D1D1F] dark:text-neutral-200">Express API Server</span>
              <StatusBadge ok={services?.api?.status === 'healthy'} label="Healthy" />
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-[#1D1D1F] dark:text-neutral-200">PostgreSQL Pool</span>
              <StatusBadge
                ok={services?.database?.status === 'healthy'}
                label={services?.database?.status === 'healthy' ? 'Healthy' : 'Unhealthy'}
              />
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-[#1D1D1F] dark:text-neutral-200">
                Publication Scheduler ({services?.publicationScheduler?.intervalMs ?? 5000}ms)
              </span>
              <StatusBadge
                ok={Boolean(services?.publicationScheduler?.active)}
                label={services?.publicationScheduler?.active ? 'Active' : 'Inactive'}
              />
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-[#1D1D1F] dark:text-neutral-200">
                Real-Time Sync ({services?.realtimeSse?.transport ?? 'sse'})
              </span>
              <StatusBadge ok={services?.realtimeSse?.status === 'healthy'} label="Healthy" />
            </div>
          </div>
          <div className="pt-2 text-xs text-[#6E6E73] dark:text-neutral-400 space-y-1">
            <p>
              Last health check:{' '}
              {metrics?.lastHealthCheckAt
                ? new Date(metrics.lastHealthCheckAt).toLocaleString()
                : 'Just now'}
            </p>
            <p>
              Last successful DB query:{' '}
              {metrics?.lastSuccessfulDbAt
                ? new Date(metrics.lastSuccessfulDbAt).toLocaleString()
                : 'Just now'}
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-neutral-900 rounded-2xl p-5 border border-black/5 dark:border-white/10 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#007AFF]" />
            <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-white">
              Live PostgreSQL Table Counts
            </h2>
          </div>
          {db?.counts ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {Object.entries(db.counts as Record<string, number>).map(([key, val]) => (
                <div
                  key={key}
                  className="rounded-xl bg-[#F5F5F7] dark:bg-neutral-800/70 p-3 text-center"
                >
                  <div className="text-lg font-semibold text-[#1D1D1F] dark:text-white">
                    {val}
                  </div>
                  <div className="text-[11px] text-[#6E6E73] dark:text-neutral-400 capitalize">
                    {key.replace(/([A-Z])/g, ' $1').trim()}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[#6E6E73] dark:text-neutral-400">
              Table counts unavailable in current mode.
            </p>
          )}
        </div>
      </div>

      {/* Non-Destructive Diagnostics Results */}
      {diagResults && (
        <div className="bg-white dark:bg-neutral-900 rounded-2xl p-5 border border-black/5 dark:border-white/10 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#007AFF]" />
            <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-white">
              Non-Destructive Diagnostic Results
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-black/5 dark:border-white/10 text-[#6E6E73] dark:text-neutral-400">
                  <th className="py-2 pr-4 font-medium">Service</th>
                  <th className="py-2 pr-4 font-medium">Endpoint</th>
                  <th className="py-2 pr-4 font-medium">HTTP</th>
                  <th className="py-2 pr-4 font-medium">Latency</th>
                  <th className="py-2 font-medium">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 dark:divide-white/10">
                {diagResults.map((r) => (
                  <tr key={r.endpoint}>
                    <td className="py-2.5 pr-4 font-medium text-[#1D1D1F] dark:text-white">
                      {r.name}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-[#6E6E73] dark:text-neutral-400">
                      {r.endpoint}
                    </td>
                    <td className="py-2.5 pr-4">{r.status}</td>
                    <td className="py-2.5 pr-4">{r.latencyMs} ms</td>
                    <td className="py-2.5">
                      <StatusBadge ok={r.ok} label={r.ok ? 'Pass' : 'Fail'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Recent 5xx Failures */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl p-5 border border-black/5 dark:border-white/10 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[#007AFF]" />
          <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-white">
            Recent Server Failures (5xx)
          </h2>
        </div>
        {Array.isArray(metrics?.recentErrors) && metrics.recentErrors.length > 0 ? (
          <div className="divide-y divide-black/5 dark:divide-white/10 text-sm">
            {metrics.recentErrors.map(
              (
                err: { method: string; path: string; statusCode: number; timestamp: string },
                idx: number
              ) => (
                <div key={idx} className="py-2 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
                    <span className="font-mono text-xs">
                      {err.method} {err.path}
                    </span>
                  </div>
                  <div className="text-xs text-[#6E6E73] dark:text-neutral-400">
                    HTTP {err.statusCode} · {new Date(err.timestamp).toLocaleTimeString()}
                  </div>
                </div>
              )
            )}
          </div>
        ) : (
          <p className="text-sm text-[#6E6E73] dark:text-neutral-400">
            No HTTP 5xx failures recorded in the current server uptime window.
          </p>
        )}
      </div>
    </div>
  );
}
