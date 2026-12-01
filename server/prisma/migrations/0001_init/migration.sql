-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'FACULTY', 'STUDENT');

-- CreateEnum
CREATE TYPE "StudentYear" AS ENUM ('I_YEAR', 'II_YEAR', 'III_YEAR', 'IV_YEAR');

-- CreateEnum
CREATE TYPE "Semester" AS ENUM ('I_SEMESTER', 'II_SEMESTER');

-- CreateEnum
CREATE TYPE "SectionGroup" AS ENUM ('GROUP_A', 'GROUP_B');

-- CreateEnum
CREATE TYPE "ExamSession" AS ENUM ('AM', 'PM');

-- CreateEnum
CREATE TYPE "ExamType" AS ENUM ('UNIT_1', 'UNIT_2', 'UNIT_3', 'UNIT_4', 'UNIT_5', 'MID_1', 'MID_2', 'MID_3', 'MID_4', 'MID_5');

-- CreateEnum
CREATE TYPE "ExamStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'ALLOCATED', 'VERIFIED', 'PUBLICATION_SCHEDULED', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "QuestionPaperSet" AS ENUM ('SET_A', 'SET_B', 'SET_C');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'RELEASED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AdjacencyType" AS ENUM ('HORIZONTAL', 'VERTICAL', 'DIAGONAL');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "facultyId" TEXT,
    "department" TEXT NOT NULL DEFAULT 'Computer Science and Engineering',
    "designation" TEXT,
    "studentId" UUID,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AcademicYear" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AcademicYear_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AcademicCohort" (
    "id" UUID NOT NULL,
    "academicYearId" UUID NOT NULL,
    "studentYear" "StudentYear" NOT NULL,
    "semester" "Semester" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AcademicCohort_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Section" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "group" "SectionGroup" NOT NULL,
    "department" TEXT NOT NULL DEFAULT 'Computer Science and Engineering',
    "defaultClassroomId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Section_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subject" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "abbreviation" TEXT,
    "cohortId" UUID NOT NULL,
    "department" TEXT NOT NULL DEFAULT 'Computer Science and Engineering',
    "applicableGroups" "SectionGroup"[],
    "applicableSections" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Student" (
    "id" UUID NOT NULL,
    "registrationNumber" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "department" TEXT NOT NULL DEFAULT 'Computer Science and Engineering',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Student_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentEnrollment" (
    "id" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "cohortId" UUID NOT NULL,
    "sectionId" UUID NOT NULL,
    "group" "SectionGroup" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacultySubjectMapping" (
    "id" UUID NOT NULL,
    "facultyUserId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "cohortId" UUID NOT NULL,
    "sectionId" UUID NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacultySubjectMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RosterMembership" (
    "id" UUID NOT NULL,
    "mappingId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RosterMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Classroom" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "roomNumber" TEXT NOT NULL,
    "block" TEXT NOT NULL DEFAULT 'ET BLOCK',
    "floor" TEXT NOT NULL DEFAULT '3rd Floor',
    "totalCapacity" INTEGER NOT NULL,
    "usableCapacity" INTEGER NOT NULL,
    "rows" INTEGER NOT NULL,
    "benchesPerRow" INTEGER NOT NULL,
    "chairsPerBench" INTEGER NOT NULL,
    "aisleConfig" JSONB,
    "layoutConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Classroom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassroomSeat" (
    "id" UUID NOT NULL,
    "classroomId" UUID NOT NULL,
    "row" INTEGER NOT NULL,
    "bench" INTEGER NOT NULL,
    "chair" INTEGER NOT NULL,
    "seatCode" TEXT NOT NULL,
    "isDisabled" BOOLEAN NOT NULL DEFAULT false,
    "posX" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "posY" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "posZ" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClassroomSeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeatAdjacency" (
    "id" UUID NOT NULL,
    "classroomId" UUID NOT NULL,
    "seatId" UUID NOT NULL,
    "adjacentSeatId" UUID NOT NULL,
    "adjacencyType" "AdjacencyType" NOT NULL DEFAULT 'HORIZONTAL',

    CONSTRAINT "SeatAdjacency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Examination" (
    "id" UUID NOT NULL,
    "cohortId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "examType" "ExamType" NOT NULL,
    "customExamType" TEXT,
    "examDate" TIMESTAMPTZ(6) NOT NULL,
    "session" "ExamSession" NOT NULL,
    "startTime" TIMESTAMPTZ(6) NOT NULL,
    "endTime" TIMESTAMPTZ(6) NOT NULL,
    "publicationTime" TIMESTAMPTZ(6) NOT NULL,
    "visibilityEndTime" TIMESTAMPTZ(6) NOT NULL,
    "status" "ExamStatus" NOT NULL DEFAULT 'DRAFT',
    "publicationConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "createdById" UUID NOT NULL,
    "cancelledAt" TIMESTAMPTZ(6),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Examination_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExaminationSection" (
    "id" UUID NOT NULL,
    "examinationId" UUID NOT NULL,
    "sectionId" UUID NOT NULL,
    "facultyUserId" UUID NOT NULL,
    "facultyNameSnapshot" TEXT NOT NULL,
    "studentCountSnapshot" INTEGER NOT NULL,

    CONSTRAINT "ExaminationSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassroomReservation" (
    "id" UUID NOT NULL,
    "examinationId" UUID NOT NULL,
    "classroomId" UUID NOT NULL,
    "startTime" TIMESTAMPTZ(6) NOT NULL,
    "endTime" TIMESTAMPTZ(6) NOT NULL,
    "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClassroomReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AllocationVersion" (
    "id" UUID NOT NULL,
    "examinationId" UUID NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "generatedById" UUID NOT NULL,
    "randomSeed" TEXT NOT NULL,
    "studentSnapshot" JSONB NOT NULL,
    "classroomSnapshot" JSONB NOT NULL,
    "setDistribution" JSONB NOT NULL,
    "validationResult" JSONB NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AllocationVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeatingAllocation" (
    "id" UUID NOT NULL,
    "examinationId" UUID NOT NULL,
    "allocationVersionId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "sectionId" UUID NOT NULL,
    "classroomId" UUID NOT NULL,
    "seatId" UUID NOT NULL,
    "row" INTEGER NOT NULL,
    "bench" INTEGER NOT NULL,
    "chair" INTEGER NOT NULL,
    "seatCode" TEXT NOT NULL,
    "questionPaperSet" "QuestionPaperSet" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeatingAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicationJob" (
    "id" UUID NOT NULL,
    "examinationId" UUID NOT NULL,
    "scheduledFor" TIMESTAMPTZ(6) NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "executedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicationJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MappingJob" (
    "id" UUID NOT NULL,
    "jobType" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "totalRecords" INTEGER NOT NULL DEFAULT 0,
    "processedRecords" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB,
    "payload" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MappingJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerLock" (
    "id" UUID NOT NULL,
    "lockKey" TEXT NOT NULL,
    "lockedBy" TEXT NOT NULL,
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerLock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "previousValues" JSONB,
    "newValues" JSONB,
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "requestId" TEXT,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportHistory" (
    "id" UUID NOT NULL,
    "importType" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "totalRows" INTEGER NOT NULL,
    "insertedRows" INTEGER NOT NULL,
    "updatedRows" INTEGER NOT NULL,
    "skippedRows" INTEGER NOT NULL,
    "errorRows" INTEGER NOT NULL,
    "errors" JSONB,
    "importedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationSetting" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "description" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdfExtractionCache" (
    "id" UUID NOT NULL,
    "fileHash" TEXT NOT NULL,
    "extractedData" JSONB NOT NULL,
    "modelUsed" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PdfExtractionCache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_facultyId_key" ON "User"("facultyId");

-- CreateIndex
CREATE UNIQUE INDEX "User_studentId_key" ON "User"("studentId");

-- CreateIndex
CREATE INDEX "User_role_isActive_idx" ON "User"("role", "isActive");

-- CreateIndex
CREATE INDEX "User_facultyId_idx" ON "User"("facultyId");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "RefreshToken_userId_idx" ON "RefreshToken"("userId");

-- CreateIndex
CREATE INDEX "RefreshToken_expiresAt_idx" ON "RefreshToken"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "AcademicYear_name_key" ON "AcademicYear"("name");

-- CreateIndex
CREATE INDEX "AcademicCohort_academicYearId_idx" ON "AcademicCohort"("academicYearId");

-- CreateIndex
CREATE UNIQUE INDEX "AcademicCohort_academicYearId_studentYear_semester_key" ON "AcademicCohort"("academicYearId", "studentYear", "semester");

-- CreateIndex
CREATE UNIQUE INDEX "Section_name_key" ON "Section"("name");

-- CreateIndex
CREATE INDEX "Section_group_isActive_idx" ON "Section"("group", "isActive");

-- CreateIndex
CREATE INDEX "Subject_cohortId_idx" ON "Subject"("cohortId");

-- CreateIndex
CREATE INDEX "Subject_code_idx" ON "Subject"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_code_cohortId_key" ON "Subject"("code", "cohortId");

-- CreateIndex
CREATE UNIQUE INDEX "Student_registrationNumber_key" ON "Student"("registrationNumber");

-- CreateIndex
CREATE INDEX "Student_registrationNumber_idx" ON "Student"("registrationNumber");

-- CreateIndex
CREATE INDEX "Student_fullName_idx" ON "Student"("fullName");

-- CreateIndex
CREATE INDEX "StudentEnrollment_cohortId_sectionId_idx" ON "StudentEnrollment"("cohortId", "sectionId");

-- CreateIndex
CREATE INDEX "StudentEnrollment_cohortId_group_idx" ON "StudentEnrollment"("cohortId", "group");

-- CreateIndex
CREATE UNIQUE INDEX "StudentEnrollment_studentId_cohortId_key" ON "StudentEnrollment"("studentId", "cohortId");

-- CreateIndex
CREATE INDEX "FacultySubjectMapping_facultyUserId_idx" ON "FacultySubjectMapping"("facultyUserId");

-- CreateIndex
CREATE INDEX "FacultySubjectMapping_cohortId_sectionId_idx" ON "FacultySubjectMapping"("cohortId", "sectionId");

-- CreateIndex
CREATE UNIQUE INDEX "FacultySubjectMapping_subjectId_cohortId_sectionId_key" ON "FacultySubjectMapping"("subjectId", "cohortId", "sectionId");

-- CreateIndex
CREATE INDEX "RosterMembership_studentId_idx" ON "RosterMembership"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "RosterMembership_mappingId_studentId_key" ON "RosterMembership"("mappingId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "Classroom_roomNumber_key" ON "Classroom"("roomNumber");

-- CreateIndex
CREATE INDEX "Classroom_block_isActive_idx" ON "Classroom"("block", "isActive");

-- CreateIndex
CREATE INDEX "ClassroomSeat_classroomId_isDisabled_idx" ON "ClassroomSeat"("classroomId", "isDisabled");

-- CreateIndex
CREATE UNIQUE INDEX "ClassroomSeat_classroomId_row_bench_chair_key" ON "ClassroomSeat"("classroomId", "row", "bench", "chair");

-- CreateIndex
CREATE INDEX "SeatAdjacency_classroomId_idx" ON "SeatAdjacency"("classroomId");

-- CreateIndex
CREATE UNIQUE INDEX "SeatAdjacency_seatId_adjacentSeatId_key" ON "SeatAdjacency"("seatId", "adjacentSeatId");

-- CreateIndex
CREATE INDEX "Examination_cohortId_status_idx" ON "Examination"("cohortId", "status");

-- CreateIndex
CREATE INDEX "Examination_startTime_endTime_idx" ON "Examination"("startTime", "endTime");

-- CreateIndex
CREATE INDEX "Examination_status_publicationTime_idx" ON "Examination"("status", "publicationTime");

-- CreateIndex
CREATE INDEX "Examination_examDate_idx" ON "Examination"("examDate");

-- CreateIndex
CREATE INDEX "ExaminationSection_facultyUserId_idx" ON "ExaminationSection"("facultyUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ExaminationSection_examinationId_sectionId_key" ON "ExaminationSection"("examinationId", "sectionId");

-- CreateIndex
CREATE INDEX "ClassroomReservation_classroomId_status_startTime_endTime_idx" ON "ClassroomReservation"("classroomId", "status", "startTime", "endTime");

-- CreateIndex
CREATE INDEX "ClassroomReservation_examinationId_idx" ON "ClassroomReservation"("examinationId");

-- CreateIndex
CREATE INDEX "AllocationVersion_examinationId_isCurrent_idx" ON "AllocationVersion"("examinationId", "isCurrent");

-- CreateIndex
CREATE UNIQUE INDEX "AllocationVersion_examinationId_versionNumber_key" ON "AllocationVersion"("examinationId", "versionNumber");

-- CreateIndex
CREATE INDEX "SeatingAllocation_examinationId_classroomId_idx" ON "SeatingAllocation"("examinationId", "classroomId");

-- CreateIndex
CREATE INDEX "SeatingAllocation_studentId_examinationId_idx" ON "SeatingAllocation"("studentId", "examinationId");

-- CreateIndex
CREATE UNIQUE INDEX "SeatingAllocation_examinationId_allocationVersionId_student_key" ON "SeatingAllocation"("examinationId", "allocationVersionId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "SeatingAllocation_examinationId_allocationVersionId_seatId_key" ON "SeatingAllocation"("examinationId", "allocationVersionId", "seatId");

-- CreateIndex
CREATE INDEX "PublicationJob_status_scheduledFor_idx" ON "PublicationJob"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "PublicationJob_examinationId_idx" ON "PublicationJob"("examinationId");

-- CreateIndex
CREATE INDEX "MappingJob_status_createdAt_idx" ON "MappingJob"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulerLock_lockKey_key" ON "SchedulerLock"("lockKey");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "ImportHistory_importedById_createdAt_idx" ON "ImportHistory"("importedById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationSetting_key_key" ON "ApplicationSetting"("key");

-- CreateIndex
CREATE UNIQUE INDEX "PdfExtractionCache_fileHash_key" ON "PdfExtractionCache"("fileHash");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcademicCohort" ADD CONSTRAINT "AcademicCohort_academicYearId_fkey" FOREIGN KEY ("academicYearId") REFERENCES "AcademicYear"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Section" ADD CONSTRAINT "Section_defaultClassroomId_fkey" FOREIGN KEY ("defaultClassroomId") REFERENCES "Classroom"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "AcademicCohort"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEnrollment" ADD CONSTRAINT "StudentEnrollment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEnrollment" ADD CONSTRAINT "StudentEnrollment_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "AcademicCohort"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEnrollment" ADD CONSTRAINT "StudentEnrollment_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultySubjectMapping" ADD CONSTRAINT "FacultySubjectMapping_facultyUserId_fkey" FOREIGN KEY ("facultyUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultySubjectMapping" ADD CONSTRAINT "FacultySubjectMapping_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultySubjectMapping" ADD CONSTRAINT "FacultySubjectMapping_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "AcademicCohort"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultySubjectMapping" ADD CONSTRAINT "FacultySubjectMapping_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterMembership" ADD CONSTRAINT "RosterMembership_mappingId_fkey" FOREIGN KEY ("mappingId") REFERENCES "FacultySubjectMapping"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterMembership" ADD CONSTRAINT "RosterMembership_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomSeat" ADD CONSTRAINT "ClassroomSeat_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatAdjacency" ADD CONSTRAINT "SeatAdjacency_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatAdjacency" ADD CONSTRAINT "SeatAdjacency_seatId_fkey" FOREIGN KEY ("seatId") REFERENCES "ClassroomSeat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatAdjacency" ADD CONSTRAINT "SeatAdjacency_adjacentSeatId_fkey" FOREIGN KEY ("adjacentSeatId") REFERENCES "ClassroomSeat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Examination" ADD CONSTRAINT "Examination_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "AcademicCohort"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Examination" ADD CONSTRAINT "Examination_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Examination" ADD CONSTRAINT "Examination_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExaminationSection" ADD CONSTRAINT "ExaminationSection_examinationId_fkey" FOREIGN KEY ("examinationId") REFERENCES "Examination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExaminationSection" ADD CONSTRAINT "ExaminationSection_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExaminationSection" ADD CONSTRAINT "ExaminationSection_facultyUserId_fkey" FOREIGN KEY ("facultyUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomReservation" ADD CONSTRAINT "ClassroomReservation_examinationId_fkey" FOREIGN KEY ("examinationId") REFERENCES "Examination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomReservation" ADD CONSTRAINT "ClassroomReservation_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AllocationVersion" ADD CONSTRAINT "AllocationVersion_examinationId_fkey" FOREIGN KEY ("examinationId") REFERENCES "Examination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AllocationVersion" ADD CONSTRAINT "AllocationVersion_generatedById_fkey" FOREIGN KEY ("generatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatingAllocation" ADD CONSTRAINT "SeatingAllocation_examinationId_fkey" FOREIGN KEY ("examinationId") REFERENCES "Examination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatingAllocation" ADD CONSTRAINT "SeatingAllocation_allocationVersionId_fkey" FOREIGN KEY ("allocationVersionId") REFERENCES "AllocationVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatingAllocation" ADD CONSTRAINT "SeatingAllocation_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatingAllocation" ADD CONSTRAINT "SeatingAllocation_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatingAllocation" ADD CONSTRAINT "SeatingAllocation_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeatingAllocation" ADD CONSTRAINT "SeatingAllocation_seatId_fkey" FOREIGN KEY ("seatId") REFERENCES "ClassroomSeat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicationJob" ADD CONSTRAINT "PublicationJob_examinationId_fkey" FOREIGN KEY ("examinationId") REFERENCES "Examination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MappingJob" ADD CONSTRAINT "MappingJob_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportHistory" ADD CONSTRAINT "ImportHistory_importedById_fkey" FOREIGN KEY ("importedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

