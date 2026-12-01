# ExamSeat AI — Production Audit & Stabilization Log

**Audit Date:** 2026-12-02  
**Scope:** Monorepo (`package.json`, `server/`, `client/`), startup lifecycle, database/local repository isolation, auth/RBAC, 3D/2D visualization, security headers, API error handling, deployment manifests.

## 1. Issues Identified & Resolved

| # | Severity | Area | Finding | Resolution | Verification |
|---|---|---|---|---|---|
| 1 | **Critical** | Startup & Scripts (`package.json`) | Missing root `start` and `lint` scripts; `railway.json` invokes `npm start` which would fail on deploy | Added `"start": "npm --workspace=server run start"` and `"lint"` scripts across root, `server`, and `client` `package.json` | Verified script definitions and execution |
| 2 | **Critical** | Server Lifecycle (`server/src/server.ts`) | Unhandled `EADDRINUSE` crashed Node with raw stack trace; local dev skipped publication scheduler | Added structured `server.on('error')` handling for `EADDRINUSE`, clean `process.exit(1)`, and `syncLocalExamStatuses()` tick in `publicationScheduler.ts` | Verified server build & runtime startup |
| 3 | **Critical** | Readiness & Probes (`health.routes.ts`, `app.ts`) | `/ready` existed only at `/api/ready` and ran `prisma.$queryRaw` even in local dev mode | Mounted health/readiness on both `/` and `/api`; `/ready` validates `localStore` in dev fixture mode and strictly verifies PostgreSQL (`503 DATABASE_UNAVAILABLE`) in production without silent fallback | Verified `/health`, `/ready`, `/api/health`, `/api/ready` return `200` in local dev |
| 4 | **High** | Database Error Sanitization (`errorHandler.ts`) | `PrismaClientInitializationError`, `P1000`, `P1001`, `P1002`, `P2024` fell through to generic 500 or raw message | Added explicit sanitized `503 DATABASE_UNAVAILABLE` handling for Prisma connectivity/auth/pool codes; never exposes DB URLs or credentials | Verified TypeScript compilation (`tsc --noEmit`) |
| 5 | **High** | Staff Session Restoration (`ProtectedRoute.tsx`) | Refreshing browser (`F5`) wiped in-memory Zustand auth state and kicked staff to `/login` even with valid refresh cookie | Added automatic `POST /api/v1/auth/refresh` session restoration in `ProtectedRoute` for staff routes only (public Student Portal remains untouched & tokenless) | Verified `tsc -b && vite build` |
| 6 | **High** | Production Bundle URLs (`client/src/services/api.ts`, `StudentPortalPage.tsx`) | Hardcoded `'http://localhost:5000/api/v1'` fallback would be bundled into Vercel production assets if `VITE_API_URL` is unset | Used `import.meta.env.PROD ? '/api/v1' : 'http://localhost:5000/api/v1'` and exported `PUBLIC_API_URL` | Verified production bundle scan shows zero `localhost:5000` URLs |
| 7 | **High** | 3D Classroom & WebGL Fallback (`Classroom3DScene.tsx`, `StudentPortalPage.tsx`) | `Skip` paused camera mid-aisle instead of jumping to seat; single-cube chair placeholders; lacked WebGL `ErrorBoundary` fallback | Fixed `Skip` to snap camera & mark arrived; added desk/chair/backrest meshes with shared disposed geometries; added `WebGLErrorBoundary` auto-fallback to `Classroom2DMap` | Verified `vite build` |
| 8 | **High** | Vercel SPA Routing (`client/vercel.json`) | Missing Vercel rewrite configuration for client-side React Router routes | Added `client/vercel.json` rewriting `/(.*)` to `/index.html` | File verified |

## 2. Dependency Security Audit (`npm audit --omit=dev`)

Observed `npm audit --omit=dev` summary:
- **Critical:** `0`
- **High:** `5` (`zod <4.6.6` GHSA-mrhx-c7xc-m3w5 requiring major v4 upgrade; `prisma`/`@prisma/config` transitive `deepmerge-ts` & `effect`)
- **Moderate:** `7` (`archiver` transitive `glob`/`minimatch`; `exceljs` transitive `uuid`)
- `npm audit fix --force` was intentionally NOT run to avoid breaking major upgrades (`zod@4`, `archiver@8`, `exceljs@3.4`).

## 3. Security Controls Verified

- Password hashing via `bcryptjs` across all Admin/Faculty credentials.
- Public student endpoint (`POST /api/public/student/seat-lookup` & `/api/v1/student/seat-lookup`) requires no JWT/cookies, normalizes registration numbers, filters strictly to published/eligible examination windows, and enforces per-IP rate limiting (`60 req / min`).
- Staff login endpoint enforces rate limiting (`20 req / 15 min`), refresh token rotation, and RBAC (`authorize('ADMIN')` strictly enforced on examination approve/reject and all Admin CRUD routes).
- Test data clearance (`POST /api/v1/settings/test-data/clear`) requires `ADMIN` role, password re-verification, exact `"DELETE TEST DATA"` phrase, and preserves official faculty/subjects/sections/classrooms.
