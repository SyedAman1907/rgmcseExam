import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Plus, RefreshCw } from 'lucide-react';
import { api } from '../../services/api';
import { TextShimmer, DashboardSkeleton } from '../../components/TextShimmer';

interface AdminSectionPageProps {
  title: string;
  subtitle: string;
  endpoint: string;
  queryKey: string;
  columns: Array<{ key: string; label: string }>;
}

export default function AdminSectionPage({
  title,
  subtitle,
  endpoint,
  queryKey,
  columns,
}: AdminSectionPageProps) {
  const [search, setSearch] = useState('');
  const queryClient = useQueryClient();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [queryKey, search],
    queryFn: async () => {
      const res = await api.get(endpoint, { params: search ? { search } : undefined });
      const payload = res.data.data;
      return Array.isArray(payload) ? payload : payload?.items ?? [];
    },
  });

  const rows: Record<string, unknown>[] = data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-[var(--text-secondary)]">{subtitle}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: [queryKey] });
              void refetch();
            }}
            className="h-10 px-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)] transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void refetch()}
            className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            Add {title.split(' ')[0]}
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 shadow-xs">
        <div className="relative max-w-sm mb-4">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${title.toLowerCase()}...`}
            className="w-full h-10 pl-10 pr-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
          />
        </div>

        {isLoading ? (
          <div className="space-y-3">
            <TextShimmer text={`Loading ${title.toLowerCase()}...`} className="text-xs" />
            <DashboardSkeleton />
          </div>
        ) : error ? (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-sm flex items-center justify-between">
            <span>Unable to load {title.toLowerCase()} right now.</span>
            <button
              type="button"
              onClick={() => void refetch()}
              className="px-3 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)]"
            >
              Retry
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
            No {title.toLowerCase()} records found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                  {columns.map((c) => (
                    <th key={c.key} className="py-2.5 px-3 font-medium">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => (
                  <tr
                    key={String(row.id ?? idx)}
                    className="border-b border-[var(--border-color)]/60 hover:bg-[var(--bg-primary)]/60"
                  >
                    {columns.map((c) => (
                      <td key={c.key} className="py-2.5 px-3">
                        {String(row[c.key] ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
