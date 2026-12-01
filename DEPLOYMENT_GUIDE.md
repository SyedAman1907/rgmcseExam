# ExamSeat AI — Deployment Guide (Vercel + Railway)

## 1. Environment Variables

### Backend (`server/.env`)
- `NODE_ENV=production`
- `PORT=5000` (overridden automatically by Railway `$PORT`)
- `DATABASE_URL=postgresql://...` (Railway PostgreSQL connection string — never commit secrets)
- `JWT_SECRET` (minimum 16–32 random bytes)
- `JWT_REFRESH_SECRET` (distinct minimum 16–32 random bytes)
- `CLIENT_URL=https://your-vercel-domain.vercel.app`
- `APP_TIMEZONE=Asia/Kolkata`
- `DEFAULT_PUBLICATION_MINUTES=20`
- `STUDENT_VISIBILITY_MINUTES=10`
- `DEV_FIXTURE_MODE=false` (**MUST be `false` in production** — never silently switch production to local storage)

### Frontend (`client/.env` / Vercel Env)
- `VITE_API_URL=https://your-railway-backend.up.railway.app/api/v1`

## 2. Database Configuration & Migration (Railway PostgreSQL)

1. Verify Railway PostgreSQL connectivity from deployment environment:
   ```bash
   npm --workspace=server run prisma:validate
   npm run db:status
   ```
2. Apply existing production migrations safely (**NEVER run `prisma migrate reset` in production**):
   ```bash
   npm run db:migrate
   ```
3. Bootstrap the first Administrator account:
   ```bash
   BOOTSTRAP_ADMIN_EMAIL=admin@rgmcet.edu.in BOOTSTRAP_ADMIN_PASSWORD=<strong-password> npm --workspace=server run bootstrap:admin
   ```

## 3. Backend Deployment (Railway)

- Root config: [railway.json](./railway.json) and [.dockerignore](./.dockerignore)
- Install phase (managed automatically by Railway builder): `npm ci` (runs **once** before `COPY . /app/.`)
- Custom Build command: `npm run build --workspace=server` (`npx prisma generate && tsc` — generates Prisma Client without requiring a live DB connection and compiles `server/dist/server.js`)
- Start command: `npm run start --workspace=server` (`node dist/server.js`, binds to `0.0.0.0:$PORT`)
- Healthcheck path: `/api/health` (also exposed at `/health`)
- Readiness probe: `/ready` & `/api/ready` (verifies `SELECT 1` against PostgreSQL and returns `HTTP 503` if database is unreachable)

## 4. Frontend Deployment (Vercel)

- Root directory: `client`
- Build command: `npm run build`
- Output directory: `dist`
- SPA Rewrite config: [client/vercel.json](./client/vercel.json) rewrites all routes to `/index.html` so direct URL reloads on `/login`, `/admin/*`, and `/faculty/*` succeed without 404.
- Production bundle verification: When `import.meta.env.PROD` is `true`, `client/src/services/api.ts` defaults to relative `/api/v1` if `VITE_API_URL` is omitted (zero `localhost:5000` references in production bundles).

## 5. Backup & Rollback Procedure

- **Pre-migration backup**: Trigger a Railway PostgreSQL snapshot or `pg_dump --format=custom --no-owner` prior to deploying schema changes.
- **Application rollback**: Re-deploy the previous Railway build artifact and previous Vercel deployment alias.
- **Database rollback**: Restore snapshot if a backward-incompatible migration fails; keep additive migrations reversible where possible.
