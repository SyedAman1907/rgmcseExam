# ExamSeat AI — Test & Verification Report

**Test Date:** 2026-12-02  
**Target Environment:** Local Compiled Production Server (`npm start`, `node dist/server.js`, `DEV_FIXTURE_MODE=true`) & Vite Production Bundle (`client/dist`)

## 1. Static Checks, Prisma & Unit Tests

| Check | Command | Outcome | Details |
|---|---|---|---|
| Workspace Lint | `npm run lint` | **PASS** | `tsc --noEmit` on `server` & `client` exited `0` |
| Workspace Typecheck | `npm run typecheck` | **PASS** | `tsc --noEmit` on `server` & `client` exited `0` |
| Prisma Schema Validate | `npm --workspace=server run prisma:validate` | **PASS** | `schema.prisma` valid |
| Server Unit Tests | `npm --workspace=server run test` | **PASS** | 3 files, 6 tests passed (`registration.test.ts`, `seatingEngine.test.ts`, `serpentine.test.ts`) |
| Server Build | `npm --workspace=server exec tsc` | **PASS** | Compiled `server/dist/` cleanly |
| Client Build | `npm --workspace=client run build` | **PASS** | `tsc -b && vite build` transformed 2,301 modules cleanly |

## 2. End-to-End API & Workflow Verification

Executed against the compiled server on `http://localhost:5000`:
- **Health & Readiness Probes**: `GET /health`, `GET /ready`, `GET /api/health`, `GET /api/ready` all returned `200 OK`.
- **Unauthenticated Student Lookup**:
  - `POST /api/public/student/seat-lookup` and `POST /api/v1/student/seat-lookup` for `24091A05CF` succeeded with `200 OK` without cookies, JWT, or refresh tokens (`SEATING_AVAILABLE` -> `R1-B1-C4`, `SET_A` on live published exam; `NO_EXAM_SCHEDULED` after exam end time).
- **Administrator CRUD & Persistence**:
  - Added Academic Year (`2028-2029`), Faculty (+ logged in with newly created faculty account), Subject, Faculty–Subject–Section Mapping, Student, and Classroom (`usableCapacity: 72`): all succeeded (`201 Created`) and persisted across server restart (`node dist/server.js`).
- **Mandatory Approval & Publication Workflow**:
  - Faculty examination creation with `generateSeating: true` created exam in `PENDING_APPROVAL` and automatically prepared attendance records.
  - Faculty self-approval (`POST /api/v1/examinations/:id/approve`) blocked with `403 Forbidden`.
  - Pre-approval publication (`POST /api/v1/examinations/:id/publish`) blocked with `400 Bad Request`.
  - Admin approval (`APPROVED`) -> Publish (`PUBLISHED`) -> Attendance marking (`ABSENT`) -> Authenticated downloads (`attendance.pdf`, `seating.xlsx`, `attendance.xlsx`, `absentees.pdf`) all verified (`%PDF` & `PK` binary headers).

## 3. Attendance PDF Visual & Structural Inspection

Generated `Attendance_CC_A1_UNIT1_2026-12-01.pdf` (`196,151` bytes, `Content-Type: application/pdf`) for the 72-student `dev-exam-cc-a1-unit1` examination and visually inspected all pages:
- **Pages**: Exactly **3 pages** (`Page 1 of 3`, `Page 2 of 3`, `Page 3 of 3`), zero blank pages.
- **Header & Logos**: RGMCET logo left, CSE logo right, centered institutional text (`RAJEEV GANDHI MEMORIAL COLLEGE OF ENGINEERING & TECHNOLOGY`, `(AUTONOMOUS)`, `Department of Computer Science & Engineering`, `EXAMINATION ATTENDANCE SHEET`), dynamic metadata box.
- **Columns & Ordering**: Strictly `S.No.`, `Student Name`, `Registration Number`, `Set Number`, `Signature` in row-wise S-shaped serpentine order, continuous serial numbers `1–72`, no truncated names.
- **Final Page Only**: `Total Students: 72`, `Number Present: __________`, `Number Absent: __________`, and 3-column signature footer (`Faculty Signature`, `Incharge Signature`, `HOD Signature`).

## 4. Load & Concurrency Benchmark (`POST /api/public/student/seat-lookup`)

Measured against compiled `node dist/server.js` with `load-and-audit.mjs` (distinct `X-Forwarded-For` client IPs):

| Concurrency | Total Time | Throughput (req/s) | Avg Latency | P95 Latency | P99 Latency | Error Rate |
|---|---|---|---|---|---|---|
| 50 | 190.7 ms | 262.2 req/s | 133.6 ms | 167.0 ms | 172.1 ms | 0.00% (0/50) |
| 100 | 220.4 ms | 453.8 req/s | 145.6 ms | 190.5 ms | 197.3 ms | 0.00% (0/100) |
| 250 | 581.2 ms | 430.2 req/s | 419.1 ms | 532.1 ms | 539.3 ms | 0.00% (0/250) |
| 500 | 1014.5 ms | 492.9 req/s | 712.4 ms | 902.8 ms | 912.1 ms | 0.00% (0/500) |

- Admin Dashboard (`GET /api/v1/dashboard`) initial response time: `16.9 ms`.
- **Observation**: At 50 and 100 concurrent users, P95 latency (`167.0 ms` and `190.5 ms`) is well below the `500 ms` target; at 250 and 500 simultaneous burst requests on a single local Windows Node process, P95 rises to `532.1 ms` and `902.8 ms` with `0.00%` error rate.
