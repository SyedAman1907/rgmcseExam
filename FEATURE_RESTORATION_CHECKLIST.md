# ExamSeat AI — Feature Restoration Checklist

**Institution:** Rajeev Gandhi Memorial College of Engineering & Technology (Autonomous), Nandyal  
**Department:** Computer Science & Engineering  
**Academic Year:** 2026–2027 (Regulation R-23, Batch 2024)

| Phase / Feature | Status | Key Files & Endpoints | Verification |
|---|---|---|---|
| Institutional Branding & Logos | Tested | `client/public/branding/rgmcet-logo.webp`, `cse-logo.webp`, `InstitutionalHeader.tsx`, `GlobalFooter.tsx` | `vite build` passed |
| Apple-Inspired Design System | Tested | `client/src/index.css`, `TextShimmer.tsx`, `DashboardLayout.tsx`, `Modal.tsx` | `vite build` passed |
| Persistent Local Dev Repository | Tested | `server/src/config/localStore.ts` (`server/data/private/dev-store.json`) | Verified CRUD persistence across requests |
| Staff Auth & Refresh Token Rotation | Tested | `server/src/routes/auth.routes.ts`, `auth.service.ts`, `middleware/auth.ts`, `LoginPage.tsx` | Admin, default Faculty, & newly created Faculty logins verified |
| Public Student Seat Finder (No Auth) | Tested | `POST /api/public/student/seat-lookup`, `POST /api/v1/student/seat-lookup`, `publicApi`, `StudentPortalPage.tsx` | Unauthenticated `24091A05CF` lookup (`200 OK`) + 500 concurrent requests (`1135ms`, 500x `200 OK`) |
| Immersive 3D Classroom & Stop on Arrival | Tested | `client/src/components/Classroom3DScene.tsx`, `Classroom2DMap.tsx`, `StudentPortalPage.tsx` | Defaults to 3D navigation with 2D fallback; top-view selector removed; `vite build` passed |
| Complete Academic Setup CRUD | Tested | `server/src/routes/academic.routes.ts`, `client/src/pages/admin/AcademicSetupPage.tsx` | Academic years (`201`/`200`), cohorts, and sections (Group A: A1–A3, Group B: A4–A6) verified |
| Faculty Management & Password Reset | Tested | `server/src/routes/faculty.routes.ts`, `client/src/pages/admin/FacultyManagementPage.tsx` | 23 official CSE faculty + Add (`201`), Edit, Activate/Deactivate, Reset Password verified |
| Subjects & Faculty Allocations | Tested | `server/src/routes/subject.routes.ts`, `mapping.routes.ts`, `SubjectsPage.tsx`, `FacultyMappingsPage.tsx` | 7 CSE subjects + 30 official allocations + Add/Edit/Delete verified |
| Students & Nominal Rosters (No Dept Col) | Tested | `server/src/routes/student.routes.ts`, `client/src/pages/admin/StudentsPage.tsx` | 72-student CC roster + Add (`201`), Edit, Remove, Excel/CSV Import Preview & Export verified |
| Classrooms & Physical Seat Capacity | Tested | `server/src/routes/classroom.routes.ts`, `client/src/pages/admin/ClassroomsPage.tsx` | Rooms 3010–3060 + Add Classroom (`3070`, `usableCapacity: 72`) & Edit/Availability verified |
| Examination Creation & Lifecycle | Tested | `client/src/components/ExaminationModal.tsx`, `ExaminationsPage.tsx`, `ExaminationDetailPage.tsx`, `examination.routes.ts` | Dependent fields, capacity meter, `DRAFT` → `PENDING_APPROVAL` → `APPROVED` → `PUBLISHED` verified |
| Mandatory Admin Approval Workflow | Tested | `POST /examinations/:id/approve`, `POST /examinations/:id/reject`, `PendingApprovalsPage.tsx` | Faculty self-approval blocked (`403`); pre-approval publish blocked (`400`); Admin approval verified |
| Dynamic Faculty Portal & Permissions | Tested | `server/src/routes/facultyPortal.routes.ts`, `client/src/pages/faculty/FacultyDashboardPage.tsx`, `App.tsx` | Faculty sees assigned subjects/sections/exams, downloads PDF/Excel, manages profile |
| S-Shaped Serpentine Attendance & PDF/Excel | Tested | `server/src/reports/attendancePdf.ts`, `excelReport.ts`, `report.routes.ts`, `ReportsPage.tsx` | 5-column PDF with logos & final-page-only summary/signatures + Excel downloads (`%PDF`, `PK`) verified |
| Audit Logs & Test Data Isolation | Tested | `server/src/routes/dashboard.routes.ts`, `AuditLogsPage.tsx`, `SettingsDataPage.tsx` | Live dashboard metrics, audit trail, & `DELETE TEST DATA` preview verified |
| Live Railway PostgreSQL Migrations | Tested | `server/prisma/schema.prisma`, `server/prisma/migrations/0001_init/migration.sql`, `officialInit.ts` | `SELECT 1` & `prisma migrate status` up to date; 7 subjects, 23 faculty, 30 mappings, 6 ET rooms, Admin bootstrapped |
