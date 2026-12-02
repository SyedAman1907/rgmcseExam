import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  CalendarDays,
  Users,
  BookOpen,
  Building2,
  ClipboardList,
  FileSpreadsheet,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  GraduationCap,
  Shield,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  CheckSquare,
  Database,
  UserCog,
  Activity,
} from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { api } from '../services/api';
import { useStaffRealtimeSync } from '../hooks/useRealtimeSync';
import { InstitutionalHeader } from '../components/InstitutionalHeader';
import { GlobalFooter } from '../components/GlobalFooter';

interface NavItem {
  label: string;
  to: string;
  icon: React.ReactNode;
}

export function DashboardLayout() {
  useStaffRealtimeSync();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const { user, clearAuth, isDark, toggleTheme } = useAuthStore();
  const location = useLocation();
  const navigate = useNavigate();

  // Prevent background scroll when mobile drawer is open
  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const adminNav: NavItem[] = [
    { label: 'Overview', to: '/admin', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
    { label: 'Academic Setup', to: '/admin/academic', icon: <GraduationCap className="w-4 h-4 shrink-0" /> },
    { label: 'Faculty', to: '/admin/faculty', icon: <Users className="w-4 h-4 shrink-0" /> },
    { label: 'Subjects', to: '/admin/subjects', icon: <BookOpen className="w-4 h-4 shrink-0" /> },
    { label: 'Faculty Mappings', to: '/admin/mappings', icon: <GitBranch className="w-4 h-4 shrink-0" /> },
    { label: 'Students & Rosters', to: '/admin/students', icon: <ClipboardList className="w-4 h-4 shrink-0" /> },
    { label: 'Classrooms', to: '/admin/classrooms', icon: <Building2 className="w-4 h-4 shrink-0" /> },
    { label: 'Pending Approvals', to: '/admin/approvals', icon: <CheckSquare className="w-4 h-4 shrink-0" /> },
    { label: 'Examinations', to: '/admin/examinations', icon: <CalendarDays className="w-4 h-4 shrink-0" /> },
    { label: 'Reports & Timetable', to: '/admin/reports', icon: <FileSpreadsheet className="w-4 h-4 shrink-0" /> },
    { label: 'Audit Logs', to: '/admin/audit-logs', icon: <Shield className="w-4 h-4 shrink-0" /> },
    { label: 'System Health', to: '/admin/system-health', icon: <Activity className="w-4 h-4 shrink-0" /> },
    { label: 'Data Management', to: '/admin/settings', icon: <Database className="w-4 h-4 shrink-0" /> },
  ];

  const facultyNav: NavItem[] = [
    { label: 'Overview', to: '/faculty/overview', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
    { label: 'My Subjects', to: '/faculty/subjects', icon: <BookOpen className="w-4 h-4 shrink-0" /> },
    { label: 'Nominal Rosters', to: '/faculty/rosters', icon: <ClipboardList className="w-4 h-4 shrink-0" /> },
    { label: 'Examinations', to: '/faculty/examinations', icon: <GraduationCap className="w-4 h-4 shrink-0" /> },
    { label: 'Reports & Timetable', to: '/faculty/reports', icon: <FileSpreadsheet className="w-4 h-4 shrink-0" /> },
    { label: 'Profile & Security', to: '/faculty/profile', icon: <UserCog className="w-4 h-4 shrink-0" /> },
  ];

  const studentNav: NavItem[] = [
    { label: 'My Exam Seat', to: '/student', icon: <GraduationCap className="w-4 h-4 shrink-0" /> },
  ];

  const navItems =
    user?.role === 'ADMIN' ? adminNav : user?.role === 'FACULTY' ? facultyNav : studentNav;

  async function handleLogout() {
    try {
      await api.post('/auth/logout');
    } catch {
      // ignore
    } finally {
      clearAuth();
      navigate('/login');
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <InstitutionalHeader />

      <div className="flex-1 flex relative">
        {/* Mobile backdrop */}
        {mobileOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/30 backdrop-blur-xs lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}

        {/* Floating Sidebar */}
        <aside
          className={`fixed lg:sticky top-0 lg:top-4 left-0 lg:left-4 z-40 h-[100dvh] lg:h-[calc(100dvh-6.5rem)] lg:m-4 lg:mr-0 rounded-none lg:rounded-[22px] border-r lg:border border-[var(--border-color)] bg-[var(--bg-secondary)] shadow-sm flex flex-col transition-all duration-300 ${
            collapsed ? 'w-[72px]' : 'w-[260px] lg:w-[248px]'
          } ${mobileOpen ? 'translate-x-0' : '-translate-x-[120%] lg:translate-x-0'}`}
        >
          <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--border-color)]">
            {!collapsed && <span className="font-heading font-bold text-sm">ExamSeat AI</span>}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="hidden lg:flex p-1.5 rounded-lg hover:bg-[var(--bg-primary)] text-[var(--text-secondary)]"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="lg:hidden p-1.5 rounded-lg hover:bg-[var(--bg-primary)]"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto">
            {navItems.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  title={collapsed ? item.label : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                    active
                      ? 'bg-[var(--accent-primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--selected-bg)] hover:text-[var(--text-primary)]'
                  } ${collapsed ? 'justify-center px-0' : ''}`}
                >
                  {item.icon}
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
          </nav>

          <div className="p-2.5 border-t border-[var(--border-color)] space-y-1">
            {!collapsed && (
              <div className="px-3 py-1.5">
                <div className="text-xs font-semibold truncate">{user?.fullName}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">{user?.role}</div>
              </div>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              title="Toggle theme"
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-primary)] transition ${
                collapsed ? 'justify-center px-0' : ''
              }`}
            >
              {isDark ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
              {!collapsed && <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[var(--error)] hover:bg-red-500/10 transition ${
                collapsed ? 'justify-center px-0' : ''
              }`}
            >
              <LogOut className="w-4 h-4 shrink-0" />
              {!collapsed && <span>Sign Out</span>}
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className="lg:hidden px-3 pt-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-semibold shadow-xs"
            >
              <Menu className="w-4 h-4" />
              Navigation Menu
            </button>
          </div>

          <main className="flex-1 p-3 sm:p-6 max-w-7xl w-full mx-auto min-w-0">
            <Outlet />
          </main>
        </div>
      </div>

      <GlobalFooter />
    </div>
  );
}
