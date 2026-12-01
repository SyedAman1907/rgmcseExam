import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Users,
  BookOpen,
  Building2,
  CalendarDays,
  GraduationCap,
  CheckSquare,
  Clock,
  CheckCircle2,
  ArrowRight,
  Shield,
} from 'lucide-react';
import { api } from '../../services/api';
import { formatIstDateTime } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

export default function AdminDashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['admin-dashboard'],
    queryFn: async () => (await api.get('/dashboard')).data.data,
  });

  const m = data?.metrics ?? {};
  const recentLogs: Array<{
    id: string;
    action: string;
    entityType: string;
    actorName: string;
    createdAt: string;
  }> = data?.recentAuditLogs ?? [];

  const cards = [
    { label: 'Total Students', value: m.totalStudents ?? 0, sub: `A: ${m.groupAStudents ?? 0} • B: ${m.groupBStudents ?? 0}`, icon: <GraduationCap className="w-4 h-4 text-[var(--accent-primary)]" /> },
    { label: 'Active Faculty', value: m.totalFaculty ?? 0, sub: `${m.totalMappings ?? 0} allocations`, icon: <Users className="w-4 h-4 text-[var(--accent-primary)]" /> },
    { label: 'CSE Subjects', value: m.totalSubjects ?? 0, sub: 'III Year II Sem', icon: <BookOpen className="w-4 h-4 text-[var(--accent-primary)]" /> },
    { label: 'ET Classrooms', value: m.totalClassrooms ?? 0, sub: `${m.totalUsableSeats ?? 0} usable seats`, icon: <Building2 className="w-4 h-4 text-[var(--accent-primary)]" /> },
    { label: 'Pending Approvals', value: m.pendingApprovals ?? 0, sub: 'Review queue', icon: <CheckSquare className="w-4 h-4 text-amber-500" /> },
    { label: "Today's Exams", value: m.todaysExaminations ?? 0, sub: `${m.publishedExaminations ?? 0} published`, icon: <CalendarDays className="w-4 h-4 text-emerald-500" /> },
    { label: 'Upcoming Exams', value: m.upcomingExaminations ?? 0, sub: 'Scheduled & draft', icon: <Clock className="w-4 h-4 text-[var(--accent-primary)]" /> },
    { label: 'Completed Exams', value: m.completedExaminations ?? 0, sub: `${m.cancelledExaminations ?? 0} cancelled`, icon: <CheckCircle2 className="w-4 h-4 text-emerald-500" /> },
  ];

  const quickActions = [
    { label: 'Review Pending Approvals', to: '/admin/approvals', desc: `${m.pendingApprovals ?? 0} examination(s) awaiting review` },
    { label: 'Schedule Examination', to: '/admin/examinations', desc: 'Create exam, generate seating & publish' },
    { label: 'Manage Faculty Allocations', to: '/admin/mappings', desc: 'Map subjects & sections to faculty' },
    { label: 'Upload Nominal Rosters', to: '/admin/students', desc: 'Add students or import Excel/CSV' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Administrator Overview</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          RGMCET Department of CSE • Examination Controller Operations Center
        </p>
      </div>

      {isLoading ? (
        <DashboardSkeleton />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {cards.map((c) => (
              <div
                key={c.label}
                className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 shadow-xs"
              >
                <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>{c.label}</span>
                  {c.icon}
                </div>
                <div className="text-2xl font-bold mt-2">{c.value}</div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-1">{c.sub}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-3">
              <h2 className="text-base font-semibold">Quick Actions</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {quickActions.map((qa) => (
                  <Link
                    key={qa.to}
                    to={qa.to}
                    className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50 hover:border-[var(--accent-primary)] transition flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="text-xs font-semibold">{qa.label}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{qa.desc}</div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  </Link>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">Recent Security &amp; System Activity</h2>
                <Link to="/admin/audit-logs" className="text-xs font-medium text-[var(--accent-primary)]">
                  View all
                </Link>
              </div>
              {recentLogs.length === 0 ? (
                <div className="text-xs text-[var(--text-secondary)] py-4">No recent audit logs yet.</div>
              ) : (
                <div className="space-y-2">
                  {recentLogs.slice(0, 6).map((log) => (
                    <div
                      key={log.id}
                      className="flex items-center justify-between text-xs py-1.5 border-b border-[var(--border-color)]/50 last:border-b-0"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Shield className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                        <span className="font-mono font-medium truncate">{log.action}</span>
                        <span className="text-[var(--text-secondary)] truncate">({log.actorName || 'System'})</span>
                      </div>
                      <span className="text-[11px] text-[var(--text-secondary)] shrink-0">
                        {formatIstDateTime(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
