# ExamSeat AI — REST API Documentation

Base URL (Development): `http://localhost:5000/api/v1`  
Public Health Endpoints: `/health`, `/ready`, `/api/health`, `/api/ready`

## 1. Public Student Seat Finder (Unauthenticated)

No JWT, cookies, or refresh tokens required. Rate-limited per client IP (`60 req / min`).

- `POST /api/public/student/seat-lookup` (and alias `POST /api/v1/student/seat-lookup`, `GET /api/public/student/lookup?registrationNumber=...`)
  - Body: `{ "registrationNumber": "24091A05CF" }`
  - Response `200`: `{ state: "SEATING_AVAILABLE" | "NOT_YET_PUBLISHED" | "VISIBILITY_CLOSED" | "NO_EXAM_SCHEDULED", registrationNumber, examination?, seat? }`
  - Rejects unapproved or unpublished exams automatically.

## 2. Staff Authentication (`/api/v1/auth`)

- `POST /api/v1/auth/login` — Login with `{ identifier, password }`; returns `{ accessToken, user }` + HTTP-only refresh cookie. Rate-limited (`20 req / 15 min`).
- `POST /api/v1/auth/refresh` — Rotates refresh token and issues new short-lived access token.
- `POST /api/v1/auth/logout` — Revokes active refresh token and clears cookie.
- `GET /api/v1/auth/me` — Returns current authenticated staff profile.
- `POST /api/v1/auth/change-password` — Updates password after verifying current password.
- `POST /api/v1/auth/student-login` — Returns `410 STUDENT_LOGIN_REMOVED`.

## 3. Academic Setup, Faculty, Subjects, Mappings & Students (JWT Bearer)

- **Academic Setup**:
  - `GET / POST / PATCH /api/v1/academic-years` (`ADMIN`)
  - `GET / POST /api/v1/cohorts` (`ADMIN`)
  - `GET / POST /api/v1/sections` (`ADMIN`)
- **Faculty** (`ADMIN` for mutations):
  - `GET / POST / PATCH / DELETE /api/v1/faculty`
  - `POST /api/v1/faculty/:id/reset-password`
- **Subjects** (`ADMIN` for mutations):
  - `GET / POST / PATCH / DELETE /api/v1/subjects`
- **Faculty–Subject–Section Mappings** (`ADMIN` for mutations; `FACULTY` sees own mappings):
  - `GET / POST / DELETE /api/v1/mappings`
- **Students & Nominal Rosters** (`ADMIN`, `FACULTY` scoped to own assigned mappings):
  - `GET / POST / PATCH / DELETE /api/v1/students`
  - `POST /api/v1/students/import/preview` (multipart `.xlsx`/`.xls`/`.csv`)
  - `POST /api/v1/students/import/commit`

## 4. Classrooms & Examinations

- **Classrooms**:
  - `GET / GET /:id / POST / PATCH / DELETE /api/v1/classrooms`
  - `GET /api/v1/classrooms/:id/availability?startTime=...&endTime=...`
- **Examinations & Approval Workflow**:
  - `GET /api/v1/examinations` & `GET /api/v1/examinations/:id`
  - `POST /api/v1/examinations` (optionally `generateSeating: true` -> auto-prepares attendance & sets `PENDING_APPROVAL`)
  - `POST /api/v1/examinations/:id/generate-seating` -> `PENDING_APPROVAL`
  - `POST /api/v1/examinations/:id/approve` (**`ADMIN` ONLY** -> `APPROVED`)
  - `POST /api/v1/examinations/:id/reject` (**`ADMIN` ONLY**, requires `reason`)
  - `POST /api/v1/examinations/:id/publish` (requires `APPROVED`; sets `PUBLISHED` or `SCHEDULED`)
  - `PATCH /api/v1/examinations/:id/attendance`
  - `POST /api/v1/examinations/:id/cancel`
  - `DELETE /api/v1/examinations/:id` (drafts/rejected only)

## 5. Faculty Portal, Dashboard, Reports & Data Management

- `GET /api/v1/faculty-portal/dashboard` & `GET /api/v1/faculty-portal/examinations/:examId/roster`
- `GET /api/v1/reports/examinations/:examId/attendance.pdf`
- `GET /api/v1/reports/examinations/:examId/seating.xlsx`
- `GET /api/v1/reports/examinations/:examId/attendance.xlsx`
- `GET /api/v1/reports/examinations/:examId/absentees.pdf`
- `GET /api/v1/reports/examinations/:examId/summary`
- `GET /api/v1/dashboard`, `GET /api/v1/timetable`, `GET /api/v1/audit-logs`
- `GET /api/v1/settings/test-data/preview`, `POST /api/v1/settings/test-data/clear` (`ADMIN` + password + `DELETE TEST DATA`)
