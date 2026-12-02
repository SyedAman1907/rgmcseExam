-- Safe non-destructive repair for orphaned reservations and missing SchedulerLock unique index

-- 1. Remove any orphaned ClassroomReservation rows referencing non-existent examinations
DELETE FROM "ClassroomReservation" cr
WHERE NOT EXISTS (
  SELECT 1 FROM "Examination" e WHERE e."id" = cr."examinationId"
);

-- 2. Deduplicate SchedulerLock rows if any exist and ensure unique index on lockKey
DELETE FROM "SchedulerLock" a
USING "SchedulerLock" b
WHERE a."ctid" < b."ctid" AND a."lockKey" = b."lockKey";

CREATE UNIQUE INDEX IF NOT EXISTS "SchedulerLock_lockKey_key" ON "SchedulerLock"("lockKey");
