import { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DashboardLayout } from './layouts/DashboardLayout';
import { ProtectedRoute } from './routes/ProtectedRoute';
import LoginPage from './pages/auth/LoginPage';
import { TextShimmer } from './components/TextShimmer';
import { AppErrorBoundary } from './components/AppErrorBoundary';

const AdminDashboardPage = lazy(() => import('./pages/admin/AdminDashboardPage'));
const AcademicSetupPage = lazy(() => import('./pages/admin/AcademicSetupPage'));
const FacultyManagementPage = lazy(() => import('./pages/admin/FacultyManagementPage'));
const SubjectsPage = lazy(() => import('./pages/admin/SubjectsPage'));
const FacultyMappingsPage = lazy(() => import('./pages/admin/FacultyMappingsPage'));
const StudentsPage = lazy(() => import('./pages/admin/StudentsPage'));
const ClassroomsPage = lazy(() => import('./pages/admin/ClassroomsPage'));
const PendingApprovalsPage = lazy(() => import('./pages/admin/PendingApprovalsPage'));
const ExaminationsPage = lazy(() => import('./pages/admin/ExaminationsPage'));
const ExaminationDetailPage = lazy(() => import('./pages/admin/ExaminationDetailPage'));
const ReportsPage = lazy(() => import('./pages/admin/ReportsPage'));
const AuditLogsPage = lazy(() => import('./pages/admin/AuditLogsPage'));
const SystemHealthPage = lazy(() => import('./pages/admin/SystemHealthPage'));
const SettingsDataPage = lazy(() => import('./pages/admin/SettingsDataPage'));
const FacultyDashboardPage = lazy(() => import('./pages/faculty/FacultyDashboardPage'));
const StudentPortalPage = lazy(() => import('./pages/student/StudentPortalPage'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function PageLoader() {
  return (
    <div className="p-8 text-center text-sm">
      <TextShimmer text="Preparing your workspace..." />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppErrorBoundary>
          <Suspense fallback={<PageLoader />}>
          <Routes>
            {/* Public Student Seat Finder */}
            <Route path="/" element={<StudentPortalPage />} />
            <Route path="/student" element={<StudentPortalPage />} />

            {/* Staff Login (Admin & Faculty) */}
            <Route path="/login" element={<LoginPage />} />

            <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
              <Route element={<DashboardLayout />}>
                <Route path="/admin" element={<AdminDashboardPage />} />
                <Route path="/admin/overview" element={<AdminDashboardPage />} />
                <Route path="/admin/academic" element={<AcademicSetupPage />} />
                <Route path="/admin/faculty" element={<FacultyManagementPage />} />
                <Route path="/admin/subjects" element={<SubjectsPage />} />
                <Route path="/admin/mappings" element={<FacultyMappingsPage />} />
                <Route path="/admin/students" element={<StudentsPage />} />
                <Route path="/admin/classrooms" element={<ClassroomsPage />} />
                <Route path="/admin/approvals" element={<PendingApprovalsPage />} />
                <Route path="/admin/examinations" element={<ExaminationsPage />} />
                <Route path="/admin/examinations/:id" element={<ExaminationDetailPage />} />
                <Route path="/admin/reports" element={<ReportsPage />} />
                <Route path="/admin/timetable" element={<ReportsPage />} />
                <Route path="/admin/audit-logs" element={<AuditLogsPage />} />
                <Route path="/admin/system-health" element={<SystemHealthPage />} />
                <Route path="/admin/settings" element={<SettingsDataPage />} />
              </Route>
            </Route>

            <Route element={<ProtectedRoute allowedRoles={['FACULTY']} />}>
              <Route element={<DashboardLayout />}>
                <Route path="/faculty" element={<FacultyDashboardPage mode="OVERVIEW" />} />
                <Route path="/faculty/overview" element={<FacultyDashboardPage mode="OVERVIEW" />} />
                <Route path="/faculty/subjects" element={<FacultyDashboardPage mode="SUBJECTS" />} />
                <Route path="/faculty/rosters" element={<StudentsPage />} />
                <Route path="/faculty/examinations" element={<ExaminationsPage />} />
                <Route path="/faculty/examinations/:id" element={<ExaminationDetailPage />} />
                <Route path="/faculty/seating" element={<ExaminationsPage />} />
                <Route path="/faculty/attendance" element={<ExaminationsPage />} />
                <Route path="/faculty/timetable" element={<ReportsPage />} />
                <Route path="/faculty/reports" element={<ReportsPage />} />
                <Route path="/faculty/profile" element={<FacultyDashboardPage mode="PROFILE" />} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        </AppErrorBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
