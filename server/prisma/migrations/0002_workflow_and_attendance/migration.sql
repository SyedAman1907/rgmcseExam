-- Safe additive migration for ExamStatus workflow, AttendanceStatus, and test-record isolation

ALTER TYPE "ExamStatus" ADD VALUE IF NOT EXISTS 'PENDING_REVIEW';
ALTER TYPE "ExamStatus" ADD VALUE IF NOT EXISTS 'APPROVED';
ALTER TYPE "ExamStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
ALTER TYPE "ExamStatus" ADD VALUE IF NOT EXISTS 'RETURNED_FOR_CORRECTION';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AttendanceStatus') THEN
    CREATE TYPE "AttendanceStatus" AS ENUM ('NOT_MARKED', 'PRESENT', 'ABSENT');
  END IF;
END
$$;

ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "isTestRecord" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RosterMembership" ADD COLUMN IF NOT EXISTS "isTestRecord" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Examination" ADD COLUMN IF NOT EXISTS "instructions" TEXT;
ALTER TABLE "Examination" ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT;
ALTER TABLE "Examination" ADD COLUMN IF NOT EXISTS "isTestRecord" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SeatingAllocation" ADD COLUMN IF NOT EXISTS "attendanceStatus" "AttendanceStatus" NOT NULL DEFAULT 'NOT_MARKED';
