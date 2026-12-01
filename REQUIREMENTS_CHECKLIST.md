# ExamSeat AI — Requirements Checklist

| Module / Requirement | Status | Notes |
|---|---|---|
| Institutional Branding & RGMCET Logo | Tested | `client/public/branding/rgmcet-logo.png`, `InstitutionalHeader`, `GlobalFooter` |
| Pear/Ink/Magenta & Graphite/Ice/Lime Design System | Tested | `client/src/index.css`, Plus Jakarta Sans + Inter |
| Split-Screen Login Page | Tested | `client/src/pages/auth/LoginPage.tsx` |
| Dev Fixture Authentication (Admin, Faculty, Student `24091A0514`) | Tested | Verified against `http://localhost:5000/api/v1/auth/*` |
| Registration Group Classification (`resolveStudentGroup`) | Tested | `server/tests/registration.test.ts` (3 tests passing) |
| Intelligent Seating Engine (A/B/C Adjacency + Capacity) | Tested | `server/tests/seatingEngine.test.ts` (2 tests passing) |
| Physical Serpentine Attendance Ordering | Tested | `server/tests/serpentine.test.ts` (1 test passing) |
| PDFKit Attendance & ExcelJS Reports | Implemented | `server/src/reports/attendancePdf.ts`, `excelReport.ts` |
| 2D & 3D Classroom Seat Visualization | Implemented | `Classroom2DMap.tsx`, `Classroom3DScene.tsx` |
| Publication Scheduler (`SchedulerLock`, IST) | Implemented | `server/src/scheduler/publicationScheduler.ts` |
| Live Railway PostgreSQL Migrations & Official PDF Import | Blocked | Railway PostgreSQL `tramway.proxy.rlwy.net:22966` unreachable (`P1001`) |
