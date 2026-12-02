# ExamSeat AI

**Institution:** Rajeev Gandhi Memorial College of Engineering & Technology (Autonomous), Nandyal  
**Department:** Computer Science and Engineering  

Production-grade examination seating allocation, classroom visualization, approval workflow, attendance PDF/Excel reporting, and academic examination management platform.

## Architecture & Roles

- **Backend (`server/`)**: Node.js, Express, TypeScript, Prisma ORM, PostgreSQL (`${{Postgres.DATABASE_URL}}` with connection pooling, `SELECT 1` readiness, and `LISTEN/NOTIFY` + SSE real-time sync), randomized constraint-based history-aware seating solver, 5-second DB-locked publication scheduler, PDFKit (S-shaped serpentine attendance PDFs), ExcelJS, Pino structured logging.
- **Frontend (`client/`)**: React 19, Vite, TypeScript, Tailwind CSS v4, TanStack Query with real-time SSE invalidation, Zustand, Three.js / React Three Fiber (mobile-optimized 3D classroom with interactive SVG 2D fallback).
- **Roles**:
  - **Administrator (`ADMIN`)**: Academic Setup, Faculty Management, Subjects, Faculty–Subject Allocations, Students & Rosters, Classrooms, Examination Creation & Mandatory Approval Queue (`PENDING_APPROVAL` → `APPROVED`), Publication, Reports & Timetable, Audit Logs, Secure Test Data Isolation.
  - **Faculty (`FACULTY`)**: Scoped Subject/Section Portal, Semester Nominal Roster Uploads, Examination Creation & Seating Generation (submits to Admin Approval), Digital Attendance Marking, Authenticated PDF/Excel Reports, Profile & Password Security.
  - **Student (`STUDENT`)**: Public unauthenticated Seat Finder (`POST /api/public/student/seat-lookup`) using only registration number — no login, cookies, or tokens required.

## Quick Local Development

1. Configure `server/.env` (from [server/.env.example](file:///c:/Users/ZUBERIYA/OneDrive/Desktop/examSeatAi/server/.env.example)) and `client/.env` (from [client/.env.example](file:///c:/Users/ZUBERIYA/OneDrive/Desktop/examSeatAi/client/.env.example)).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run both frontend (`http://localhost:5173`) and backend (`http://localhost:5000`) concurrently:
   ```bash
   npm run dev
   ```
4. Useful workspace commands:
   - `npm run lint` — TypeScript check across server & client
   - `npm run typecheck` — Full strict typecheck
   - `npm run test` — Run unit test suites
   - `npm run build` — Generate Prisma Client, compile server `dist/`, build client `dist/`
   - `npm start` — Run compiled production backend (`node dist/server.js`)

## Railway Full-Stack Deployment (3 Services)

- **PostgreSQL (`Postgres`)**: Managed Railway PostgreSQL database (`${{Postgres.DATABASE_URL}}`).
- **Backend (`rgmcseExam`)**: Node.js + Express + Prisma (`npm run build --workspace=server` / `npm run start --workspace=server`, `NPM_CONFIG_INCLUDE=dev`, `NODE_ENV=production`, `DEV_FIXTURE_MODE=false`, `CLIENT_URL=https://examseat-frontend-production.up.railway.app`).
- **Frontend (`examseat-frontend`)**: React + Vite static build served via `client/server.mjs` (`Dockerfile.frontend`, `VITE_API_URL=https://rgmcseexam-production.up.railway.app/api/v1`).

- [PRODUCTION_AUDIT.md](./PRODUCTION_AUDIT.md) — Audit log of bugs found, fixes applied, security & dependency findings
- [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md) — Release gate status, readiness checks, and deployment prerequisites
- [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md) — Vercel (Frontend), Railway (Backend), and Railway PostgreSQL setup, migrations, backup & rollback
- [API_DOCUMENTATION.md](./API_DOCUMENTATION.md) — Complete REST API specification & error codes
- [TEST_REPORT.md](./TEST_REPORT.md) — Measured build, unit, E2E, persistence, and load-test results
- [FEATURE_RESTORATION_CHECKLIST.md](./FEATURE_RESTORATION_CHECKLIST.md) & [BUILD_PROGRESS.md](./BUILD_PROGRESS.md)
