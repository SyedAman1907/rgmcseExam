import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Shield, RefreshCw } from 'lucide-react';
import { api } from '../../services/api';
import { formatIstDateTime } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface AuditRow {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details?: string;
  status: 'SUCCESS' | 'FAILURE';
  createdAt: string;
}

export default function AuditLogsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['audit-logs', page],
    queryFn: async () => (await api.get('/audit-logs', { params: { page, limit: 30 } })).data.data,
  });

  const logs: AuditRow[] = (data?.items ?? []).filter((row: AuditRow) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      row.action.toLowerCase().includes(q) ||
      row.entityType.toLowerCase().includes(q) ||
      (row.actorName || '').toLowerCase().includes(q) ||
      (row.details || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Security &amp; Administrative Audit Logs</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Append-only activity ledger across logins, allocations, approvals, and CRUD mutations
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          className="h-10 px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 space-y-4">
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter action, actor, or details..."
            className="w-full h-10 pl-10 pr-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm"
          />
        </div>

        {isLoading ? (
          <DashboardSkeleton />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                    <th className="py-2.5 px-3 font-medium">Timestamp (IST)</th>
                    <th className="py-2.5 px-3 font-medium">Actor</th>
                    <th className="py-2.5 px-3 font-medium">Action</th>
                    <th className="py-2.5 px-3 font-medium">Entity &amp; Details</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((row) => (
                    <tr key={row.id} className="border-b border-[var(--border-color)]/60">
                      <td className="py-2.5 px-3 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                        {formatIstDateTime(row.createdAt)}
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <div className="font-medium">{row.actorName || 'System'}</div>
                        <div className="text-[var(--text-secondary)]">{row.actorRole}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs font-semibold">
                        <span className="inline-flex items-center gap-1">
                          <Shield className="w-3 h-3 text-[var(--accent-primary)]" />
                          {row.action}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <span className="font-medium">{row.entityType}</span>
                        {row.details && (
                          <span className="text-[var(--text-secondary)]"> — {row.details}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            row.status === 'SUCCESS'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : 'bg-red-500/10 text-red-500'
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Total entries: {data?.total ?? logs.length}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded-lg border border-[var(--border-color)] disabled:opacity-40"
                >
                  Previous
                </button>
                <span>Page {page} of {data?.totalPages ?? 1}</span>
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
    </div>
  );
}
