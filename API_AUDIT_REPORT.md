# ExamSeat AI — Production API Audit Report

**Audit Date:** 2026-12-02  
**Production Frontend:** https://examseat-frontend-production.up.railway.app  
**Production Backend:** https://rgmcseexam-production.up.railway.app  
**Production Deployment Commit SHA:** `8be7cf85746d188a37a9aebf323b00fce772634d` (`8be7cf8`)

---

## 1. Executive Summary

- **Total Discovered Express Route Handlers:** 72 handlers across 13 route modules (`academic`, `auth`, `classroom`, `dashboard`, `examination`, `faculty`, `facultyPortal`, `health`, `mapping`, `realtime`, `report`, `student`, `studentPortal`, `subject`).
- **Automated Regression Suite (`vitest` + `supertest`):** 5 test files, **28 / 28 tests passed** (`npm --workspace=server run test`).
- **Production Live Smoke & Integration Checks:** **28 / 28** verified live endpoints returned their expected HTTP status codes (`200`, `201`, `401`, `409`), with **0** unexpected HTTP `500` responses.
- **Untested Destructive / Write Endpoints in Live Production:** Mutating endpoints for `POST/DELETE /students/import/commit`, `POST/DELETE /faculty`, `POST/DELETE /subjects`, `POST/DELETE /mappings`, and `POST /settings/test-data/clear` were not executed destructively against live production records (covered in isolated Vitest tests).

---

## 2. Exact Root Causes & Implemented Fixes

| Area | Root Cause Identified | Fix Implemented |
|---|---|---|
| **Classroom Creation (`POST /api/v1/classrooms`)** | `ClassroomsPage.tsx` omitted `name` in the payload while `classroom.service.ts` passed `input.name` directly to `prisma.classroom.create()`, causing a `PrismaClientValidationError` (`HTTP 500`). Inactive duplicate `roomNumber`s and unvalidated dimensions could also cause unhandled errors. | Added Zod validation (`createClassroomSchema`), defaulted `name` to `${blockPrefix}-${roomNumber}`, returned `409 DUPLICATE_RECORD` for active duplicates, reactivated inactive rooms cleanly, and validated `disabledSeatCodes` against the physical grid so `usableCapacity = totalCapacity - validDisabledCount`. |
| **Classroom Editing & Listing (`PATCH /api/v1/classrooms/:id`, `GET /api/v1/classrooms`)** | `PATCH /:id` in `classroom.routes.ts` was a no-op outside dev-fixture mode (`return sendSuccess(res, null, 'Classroom updated')`), and `GET /` omitted `seats` while `ClassroomsPage.tsx` called `room.seats.filter(...)`. | Implemented `updateClassroomWithSeats()` in `classroom.service.ts` (preserving existing seat IDs when dimensions are unchanged, blocking resizes with `409` if allocations exist), returned `seats` in `GET /`, and guarded `room.seats ?? []` in `ClassroomsPage.tsx`. |
| **Auth Refresh & Same-Origin Cookies (`POST /api/v1/auth/refresh`, SSE)** | Cross-origin requests between Railway frontend and backend blocked `HttpOnly` refresh cookies, and concurrent `401` retries caused refresh token rotation races. | Added same-origin `/api/*` reverse proxy in `client/server.mjs`, single-flight `refreshAccessToken()` in `client/src/services/api.ts`, and header-based `fetch` SSE in `client/src/hooks/useRealtimeSync.ts`. |
| **Examination Creation & Publication (`POST /api/v1/examinations`)** | Missing `SchedulerLock_lockKey_key` unique index, orphaned `ClassroomReservation` rows, and sequential set logic. | Applied `0002_workflow_and_attendance` and `0003_repair_constraints_and_orphans` migrations, added batched history-aware MRV solver (`seatingEngine.ts`), and added `seatingAllocations: { some: {} }` guard to `publicationScheduler.ts`. |
| **Centralized Health & Telemetry** | Only basic `/health` and `/ready` existed with no `/api/v1/health/*` metrics or Admin UI visibility. | Added `server/src/middleware/metrics.ts`, `v1HealthRouter` (`/api/v1/health`, `/live`, `/ready`, and `ADMIN`-protected `/database`, `/services`, `/metrics`), and `client/src/pages/admin/SystemHealthPage.tsx` in the Admin sidebar. |

---

## 3. Database Connectivity & Migration Status

- **Prisma Migrations Applied (observed via `/api/v1/health/database`):**
  1. `0001_init` (`2026-12-01T19:44:15.018Z`)
  2. `0002_workflow_and_attendance` (`2026-12-02T04:14:32.213Z`)
  3. `0003_repair_constraints_and_orphans` (`2026-12-02T08:48:23.733Z`)
- **Database Health Check (`SELECT 1`):** `connected: true`, `mode: "postgresql"`, observed latency **`2 ms` – `4 ms`**.
- **PostgreSQL Counts After Student Cleanup & Classroom 3010 Verification:**
  - `users`: `24` (`1` Admin, `23` Faculty)
  - `students`: `0`
  - `subjects`: `7`
  - `examinations`: `5` (`publishedExaminations: 0`, `allocations: 0`)
  - `classrooms`: `6` active (`3010`–`3060`)

---

## 4. Live Production Endpoint Verification (`8be7cf8`)

| Endpoint | Method | Role | Expected | Observed Status | Latency (ms) |
|---|---|---|---|---:|---:|
| `/api/v1/health` | `GET` | Public | `200` | `200` | 857.71 |
| `/api/v1/health/live` | `GET` | Public | `200` | `200` | 465.12 |
| `/api/v1/health/ready` | `GET` | Public | `200` | `200` | 305.63 |
| `/api/v1/health/database` | `GET` | `ADMIN` | `200` | `200` | 427.55 |
| `/api/v1/health/services` | `GET` | `ADMIN` | `200` | `200` | 311.95 |
| `/api/v1/health/metrics` | `GET` | `ADMIN` | `200` | `200` | 336.36 |
| `/api/v1/auth/login` (invalid) | `POST` | Public | `401` | `401` | 743.92 |
| `/api/v1/auth/login` (admin) | `POST` | Public | `200` | `200` | 607.76 |
| `/api/v1/auth/me` | `GET` | Staff | `200` | `200` | 341.03 |
| `/api/v1/dashboard` | `GET` | `ADMIN` | `200` | `200` | 362.83 |
| `/api/v1/academic-years` | `GET` | Staff | `200` | `200` | 364.00 |
| `/api/v1/cohorts` | `GET` | Staff | `200` | `200` | 325.00 |
| `/api/v1/sections` | `GET` | Staff | `200` | `200` | 335.00 |
| `/api/v1/faculty` | `GET` | `ADMIN/FACULTY` | `200` | `200` | 362.40 |
| `/api/v1/subjects` | `GET` | Staff | `200` | `200` | 390.40 |
| `/api/v1/mappings` | `GET` | `ADMIN/FACULTY` | `200` | `200` | 521.14 |
| `/api/v1/students?limit=25` | `GET` | `ADMIN/FACULTY` | `200` | `200` | 343.93 |
| `/api/v1/classrooms` | `GET` | Staff | `200` | `200` | 368.76 |
| `/api/v1/classrooms` (Room `3010`, 75/72) | `POST` | `ADMIN` | `201` | `201` | 657.00 |
| `/api/v1/classrooms` (Duplicate `3010`) | `POST` | `ADMIN` | `409` | `409` | 328.13 |
| `/api/v1/classrooms/:id` (`3010`) | `PATCH` | `ADMIN` | `200` | `200` | 415.24 |
| `/api/v1/examinations` | `GET` | Staff | `200` | `200` | 436.64 |
| `/api/v1/audit-logs` | `GET` | `ADMIN` | `200` | `200` | 439.00 |
| `/api/v1/timetable` | `GET` | Staff | `200` | `200` | 359.00 |
| `/api/v1/settings/database-status` | `GET` | `ADMIN` | `200` | `200` | 467.00 |
| `/api/public/student/lookup` | `GET` | Public | `200` | `200` | 318.00 |

### Classroom 3010 Verification Details
- Configuration tested: `5` rows × `3` benches/row × `5` chairs/bench = **`75` physical seats**, disabled seats `["R3-B2-C5", "R4-B2-C5", "R5-B2-C5"]` (`3` disabled) = **`72` usable seats**.
- Duplicate `POST /api/v1/classrooms` for `3010` returned `HTTP 409` (`DUPLICATE_RECORD`).

### Attendance PDF & Examination Workflow
- Verified prior to student cleanup on live production: `POST /api/v1/examinations` (`201`), `GET /api/v1/reports/examinations/:examId/attendance.pdf` (`200 OK`, `application/pdf`, `196,184` bytes). After student cleanup, `seatingAllocations` is `0` and examinations require fresh nominal roster upload + seating generation before publication.

---

## 5. Bounded Concurrent Load Test Results

Executed against `https://examseat-frontend-production.up.railway.app/api/public/student/lookup?registrationNumber=24091A0501` (end-to-end HTTPS + reverse proxy from client to Railway `iad` region):

| Concurrency | Total Requests | Elapsed (s) | RPS | Avg (ms) | P50 (ms) | P95 (ms) | P99 (ms) | 5xx Error Rate |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 30 | 1.23 | 24.44 | 373.78 | 326.39 | 499.30 | 546.51 | 0.00% |
| 25 | 50 | 1.24 | 40.19 | 455.34 | 441.48 | 647.46 | 855.19 | 0.00% |
| 50 | 100 | 0.99 | 100.96 | 371.57 | 326.03 | 572.76 | 599.95 | 0.00% |

- **Server Process Telemetry During Audit:** `rssMb: 100.2 MB`, `heapUsedMb: 29.3 MB`, `heapTotalMb: 32.1 MB`, `serverErrorCount: 0`, `errorRatePct: 0%`.
- **Infrastructure Note:** Under `25` and `50` concurrent requests from an external client over TLS + proxy, end-to-end P95 (`572.76 ms`–`647.46 ms`) slightly exceeded `500 ms` due to network/proxy RTT, while server-side PostgreSQL query latency remained `2 ms`–`4 ms` with `0%` 5xx errors. Single-replica Railway container limits were respected; 250/500-user bursts were intentionally not run against the live production service.

---

## 6. Modified & Added Files

- `server/src/services/classroom.service.ts` — Zod validation, default `name`, `409` duplicate handling, `updateClassroomWithSeats()`.
- `server/src/routes/classroom.routes.ts` — Wired `updateClassroomWithSeats()` on `PATCH /:id` and included `seats` in `GET /`.
- `server/src/middleware/metrics.ts` — In-process request count, 5xx/4xx counters, rolling avg/P95 latency, memory & recent errors snapshot.
- `server/src/routes/health.routes.ts` — `GET /api/v1/health`, `/live`, `/ready`, `/database`, `/services`, `/metrics`.
- `server/src/app.ts` — Mounted `metricsMiddleware` and `v1HealthRouter`.
- `server/src/scheduler/publicationScheduler.ts` — Guarded auto-publication with `seatingAllocations: { some: {} }`.
- `server/tests/apiRegression.test.ts` — Supertest API regression test suite (9 tests).
- `server/package.json` — Added `api:test`, `smoke:test`, and `health:check` scripts.
- `client/src/pages/admin/ClassroomsPage.tsx` — Safe `room.seats ?? []` guard.
- `client/src/pages/admin/SystemHealthPage.tsx` — Admin System Health & Diagnostics page.
- `client/src/layouts/DashboardLayout.tsx` — Added **System Health** to Admin navigation.
- `client/src/App.tsx` — Added `/admin/system-health` route.
- `client/src/hooks/useRealtimeSync.ts` — Expanded `student.updated` query invalidations.
