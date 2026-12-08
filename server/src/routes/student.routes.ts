import crypto from 'node:crypto';
import { Router, Response, NextFunction } from 'express';
import ExcelJS from 'exceljs';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { uploadMiddleware } from '../middleware/upload.js';
import {
  parseStudentFile,
  isLikelyRegNo,
  isLikelyPersonName,
} from '../services/studentImport.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../services/audit.service.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { adminApiLimiter } from '../config/rateLimit.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';
import { normalizeRegistrationNumber, resolveStudentGroup } from '../utils/registration.js';

const router = Router();
router.use(authenticate);
router.use(adminApiLimiter);

// List students with subject, section, group, search & pagination
router.get('/', authorize('ADMIN', 'FACULTY'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const search = (req.query.search as string | undefined)?.trim().toLowerCase() || '';
    const subjectId = req.query.subjectId as string | undefined;
    const sectionId = req.query.sectionId as string | undefined;
    const groupFilter = req.query.group as 'GROUP_A' | 'GROUP_B' | undefined;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 25));
    const skip = (page - 1) * limit;

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const mapById = new Map(store.mappings.map((m) => [m.id, m]));
      const subById = new Map(store.subjects.map((s) => [s.id, s]));
      const secById = new Map(store.sections.map((s) => [s.id, s]));

      const allowedMappingIds =
        req.user!.role === 'FACULTY'
          ? new Set(store.mappings.filter((m) => m.facultyUserId === req.user!.sub && m.isActive).map((m) => m.id))
          : null;

      const enriched = store.students
        .filter((s) => s.isActive)
        .filter((s) => (!groupFilter || s.group === groupFilter))
        .filter(
          (s) =>
            !search ||
            s.registrationNumber.toLowerCase().includes(search) ||
            s.fullName.toLowerCase().includes(search)
        )
        .map((s) => {
          const memberships = store.rosterMemberships
            .filter((rm) => rm.studentId === s.id)
            .map((rm) => mapById.get(rm.mappingId))
            .filter((m): m is NonNullable<typeof m> => Boolean(m && m.isActive))
            .filter((m) => (!allowedMappingIds || allowedMappingIds.has(m.id)));

          // Filter by subject or section if specified
          const matching = memberships.filter(
            (m) => (!subjectId || m.subjectId === subjectId) && (!sectionId || m.sectionId === sectionId)
          );

          if ((subjectId || sectionId) && matching.length === 0) {
            return null;
          }
          if (req.user!.role === 'FACULTY' && memberships.length === 0) {
            return null;
          }

          const primary = matching[0] || memberships[0];
          const sub = primary ? subById.get(primary.subjectId) : undefined;
          const sec = primary ? secById.get(primary.sectionId) : undefined;

          return {
            id: s.id,
            registrationNumber: s.registrationNumber,
            fullName: s.fullName,
            group: s.group === 'GROUP_A' ? 'Group A' : 'Group B',
            groupCode: s.group,
            subject: sub ? `${sub.name} (${sub.abbreviation})` : 'Unassigned',
            subjectId: sub?.id ?? null,
            section: sec?.name ?? '—',
            sectionId: sec?.id ?? null,
            yearSemester: 'III Year II Sem',
            enrollmentsCount: memberships.length,
            isTestRecord: Boolean(s.isTestRecord),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .sort((a, b) => a.registrationNumber.localeCompare(b.registrationNumber));

      return sendSuccess(
        res,
        {
          items: enriched.slice(skip, skip + limit),
          total: enriched.length,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(enriched.length / limit)),
        },
        'Students retrieved'
      );
    }

    const where: Record<string, unknown> = {
      isActive: true,
      ...(search
        ? {
            OR: [
              { registrationNumber: { contains: search, mode: 'insensitive' as const } },
              { fullName: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
      ...(req.user!.role === 'FACULTY' || subjectId || sectionId
        ? {
            rosterMemberships: {
              some: {
                mapping: {
                  isActive: true,
                  ...(req.user!.role === 'FACULTY' ? { facultyUserId: req.user!.sub } : {}),
                  ...(subjectId ? { subjectId } : {}),
                  ...(sectionId ? { sectionId } : {}),
                },
              },
            },
          }
        : {}),
      ...(groupFilter
        ? {
            enrollments: {
              some: { group: groupFilter },
            },
          }
        : {}),
    };

    const [rawItems, total] = await Promise.all([
      prisma.student.findMany({
        where: where as never,
        skip,
        take: limit,
        orderBy: { registrationNumber: 'asc' },
        include: {
          enrollments: {
            include: {
              section: { select: { id: true, name: true, group: true } },
              cohort: { include: { academicYear: true } },
            },
          },
          rosterMemberships: {
            where: {
              mapping: {
                isActive: true,
                ...(req.user!.role === 'FACULTY' ? { facultyUserId: req.user!.sub } : {}),
              },
            },
            include: {
              mapping: {
                include: {
                  subject: { select: { id: true, name: true, code: true, abbreviation: true } },
                  section: { select: { id: true, name: true, group: true } },
                  faculty: { select: { id: true, fullName: true } },
                  cohort: { include: { academicYear: true } },
                },
              },
            },
          },
        },
      }),
      prisma.student.count({ where: where as never }),
    ]);

    const items = rawItems.map((s) => {
      const memberships = s.rosterMemberships.map((rm) => rm.mapping);
      const matching = memberships.filter(
        (m) => (!subjectId || m.subjectId === subjectId) && (!sectionId || m.sectionId === sectionId)
      );
      const primary = matching[0] || memberships[0];
      const enrollment = s.enrollments[0];
      const detectedGroup = resolveStudentGroup(s.registrationNumber);
      const groupCode: 'GROUP_A' | 'GROUP_B' =
        enrollment?.group ?? (detectedGroup === 'B' ? 'GROUP_B' : 'GROUP_A');
      const cohort = primary?.cohort || enrollment?.cohort;
      const yearLabel = cohort ? cohort.studentYear.replace('_YEAR', '') : 'III';
      const semLabel = cohort ? cohort.semester.replace('_SEMESTER', '') : 'II';

      return {
        id: s.id,
        registrationNumber: s.registrationNumber,
        fullName: s.fullName,
        department: s.department,
        isActive: s.isActive,
        isTestRecord: s.isTestRecord,
        group: groupCode === 'GROUP_A' ? 'Group A' : 'Group B',
        groupCode,
        academicYear: cohort?.academicYear?.name ?? '2026-2027',
        yearSemester: `${yearLabel} Year ${semLabel} Sem`,
        subject: primary
          ? `${primary.subject.name} (${primary.subject.abbreviation || primary.subject.code})`
          : 'Unassigned',
        subjectId: primary?.subjectId ?? null,
        section: primary?.section.name ?? enrollment?.section.name ?? '—',
        sectionId: primary?.sectionId ?? enrollment?.sectionId ?? null,
        enrollmentsCount: memberships.length,
        assignedSubjects: memberships.map((m) => ({
          mappingId: m.id,
          subjectId: m.subjectId,
          subjectName: m.subject.name,
          subjectCode: m.subject.code,
          sectionId: m.sectionId,
          sectionName: m.section.name,
          facultyName: m.faculty.fullName,
        })),
      };
    });

    return sendSuccess(
      res,
      { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
      'Students retrieved'
    );
  } catch (err) {
    next(err);
  }
});

// Add individual student and assign to subject-section roster
router.post(
  '/',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const regNo = normalizeRegistrationNumber(String(req.body.registrationNumber || ''));
      const fullName = String(req.body.fullName || '').trim().replace(/\s+/g, ' ');
      const subjectId = String(req.body.subjectId || '');
      const sectionId = String(req.body.sectionId || '');

      if (!regNo || !fullName) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Registration number and student name are required.');
      }
      if (!isLikelyRegNo(regNo)) {
        throw new AppError(400, 'INVALID_REG_NO', 'Invalid registration number format. Student names cannot be used as registration numbers.');
      }
      if (!isLikelyPersonName(fullName)) {
        throw new AppError(400, 'INVALID_STUDENT_NAME', 'Invalid student name. Registration numbers cannot be used as student names.');
      }

      const detectedGroup = resolveStudentGroup(regNo);
      const group: 'GROUP_A' | 'GROUP_B' =
        detectedGroup === 'B' || req.body.group === 'GROUP_B' ? 'GROUP_B' : 'GROUP_A';

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        let student = store.students.find((s) => s.registrationNumber === regNo);
        if (!student) {
          student = {
            id: `stu-${regNo}`,
            registrationNumber: regNo,
            fullName,
            cohortId: store.cohorts[0]?.id || 'cohort-3-2-2026',
            group,
            isActive: true,
            isTestRecord: Boolean(req.body.isTestRecord ?? true),
          };
          store.students.push(student);
        } else {
          student.fullName = fullName;
          student.isActive = true;
        }

        if (subjectId && sectionId) {
          const mapping = store.mappings.find(
            (m) => m.subjectId === subjectId && m.sectionId === sectionId && m.isActive
          );
          if (!mapping) {
            throw new AppError(400, 'MISSING_MAPPING', 'No active faculty mapping exists for this subject and section.');
          }
          if (req.user!.role === 'FACULTY' && mapping.facultyUserId !== req.user!.sub) {
            throw new AppError(403, 'FORBIDDEN', 'You can only add students to your own assigned sections.');
          }
          if (!store.rosterMemberships.some((r) => r.mappingId === mapping.id && r.studentId === student!.id)) {
            store.rosterMemberships.push({
              id: crypto.randomUUID(),
              mappingId: mapping.id,
              studentId: student.id,
              isTestRecord: Boolean(req.body.isTestRecord ?? true),
            });
          }
        }

        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'ADD_STUDENT',
          entityType: 'Student',
          entityId: student.id,
          details: `${student.registrationNumber} — ${student.fullName}`,
        });
        return sendSuccess(res, student, 'Student saved successfully', 201);
      }

      const student = await prisma.$transaction(async (tx) => {
        const isTest = Boolean(req.body.isTestRecord ?? false);
        const upserted = await tx.student.upsert({
          where: { registrationNumber: regNo },
          update: { fullName, isActive: true },
          create: { registrationNumber: regNo, fullName, isTestRecord: isTest },
        });

        if (subjectId && sectionId) {
          const mapping = await tx.facultySubjectMapping.findFirst({
            where: { subjectId, sectionId, isActive: true },
          });
          if (!mapping) {
            throw new AppError(400, 'MISSING_MAPPING', 'No active faculty mapping exists for this subject and section.');
          }
          if (req.user!.role === 'FACULTY' && mapping.facultyUserId !== req.user!.sub) {
            throw new AppError(403, 'FORBIDDEN', 'You can only add students to your own assigned sections.');
          }
          await tx.rosterMembership.upsert({
            where: { mappingId_studentId: { mappingId: mapping.id, studentId: upserted.id } },
            update: {},
            create: { mappingId: mapping.id, studentId: upserted.id, isTestRecord: isTest },
          });
        }

        return upserted;
      });
      void publishRealtimeEvent('student.created', { entityId: student.id });
      if (subjectId && sectionId) {
        void publishRealtimeEvent('roster.updated', { entityId: `${subjectId}:${sectionId}` });
      }
      return sendSuccess(res, student, 'Student saved successfully', 201);
    } catch (err) {
      next(err);
    }
  }
);

// Update student details
router.patch(
  '/:id',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const stu = store.students.find((s) => s.id === id);
        if (!stu) throw new AppError(404, 'NOT_FOUND', 'Student not found.');
        if (req.body.fullName) stu.fullName = String(req.body.fullName).trim();
        if (req.body.group) stu.group = req.body.group;
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'UPDATE_STUDENT',
          entityType: 'Student',
          entityId: id,
          details: stu.registrationNumber,
        });
        return sendSuccess(res, stu, 'Student updated successfully');
      }
      const updated = await prisma.student.update({
        where: { id },
        data: { fullName: req.body.fullName },
      });
      void publishRealtimeEvent('student.updated', { entityId: updated.id });
      return sendSuccess(res, updated, 'Student updated successfully');
    } catch (err) {
      next(err);
    }
  }
);

// Remove student from roster or archive
router.delete(
  '/:id',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const subjectId = req.query.subjectId as string | undefined;
      const sectionId = req.query.sectionId as string | undefined;

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        if (subjectId && sectionId) {
          const mapping = store.mappings.find(
            (m) => m.subjectId === subjectId && m.sectionId === sectionId && m.isActive
          );
          if (mapping) {
            if (req.user!.role === 'FACULTY' && mapping.facultyUserId !== req.user!.sub) {
              throw new AppError(403, 'FORBIDDEN', 'Unauthorized roster modification.');
            }
            store.rosterMemberships = store.rosterMemberships.filter(
              (r) => !(r.mappingId === mapping.id && r.studentId === id)
            );
          }
        } else if (req.user!.role === 'ADMIN') {
          const stu = store.students.find((s) => s.id === id);
          if (stu) stu.isActive = false;
        } else {
          throw new AppError(403, 'FORBIDDEN', 'Faculty can only remove students from a specific assigned roster.');
        }
        saveLocalStore(store);
        return sendSuccess(res, null, 'Student removed from roster');
      }

      if (subjectId && sectionId) {
        const mapping = await prisma.facultySubjectMapping.findFirst({
          where: { subjectId, sectionId, isActive: true },
        });
        if (mapping) {
          if (req.user!.role === 'FACULTY' && mapping.facultyUserId !== req.user!.sub) {
            throw new AppError(403, 'FORBIDDEN', 'Unauthorized roster modification.');
          }
          await prisma.rosterMembership.deleteMany({
            where: { mappingId: mapping.id, studentId: id },
          });
          void publishRealtimeEvent('roster.updated', { entityId: mapping.id, facultyUserId: mapping.facultyUserId });
        }
        return sendSuccess(res, null, 'Student removed from subject roster');
      }

      if (req.user!.role !== 'ADMIN') {
        throw new AppError(403, 'FORBIDDEN', 'Faculty can only remove students from a specific assigned roster.');
      }

      await prisma.student.update({ where: { id }, data: { isActive: false } });
      void publishRealtimeEvent('student.deleted', { entityId: id });
      return sendSuccess(res, null, 'Student archived');
    } catch (err) {
      next(err);
    }
  }
);

// Download Excel nominal roster template
router.get('/import/template', authorize('ADMIN', 'FACULTY'), async (_req, res: Response, next: NextFunction) => {
  try {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Nominal Roster');
    sheet.addRow(['S.No.', 'Registration Number', 'Student Name']).font = { bold: true };
    sheet.addRow([1, '24091A0501', 'SAMPLE STUDENT NAME']);
    sheet.columns = [{ width: 10 }, { width: 24 }, { width: 32 }];
    const buf = await workbook.xlsx.writeBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="RGMCET_Nominal_Roster_Template.xlsx"');
    return res.send(Buffer.from(buf));
  } catch (err) {
    next(err);
  }
});

// Preview Excel/CSV student import
router.post(
  '/import/preview',
  authorize('ADMIN', 'FACULTY'),
  uploadMiddleware.single('file'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        throw new AppError(400, 'FILE_REQUIRED', 'Please upload an Excel or CSV file.');
      }
      const rawBody = (req.body || {}) as Record<string, string | undefined>;
      const parseNum = (v?: string) => (v !== undefined && v !== '' ? Number(v) : undefined);
      const preview = await parseStudentFile(req.file.buffer, req.file.originalname, {
        sheetIndex: parseNum(rawBody.sheetIndex),
        headerRowNumber: parseNum(rawBody.headerRowNumber),
        regCol: parseNum(rawBody.regCol),
        nameCol: parseNum(rawBody.nameCol),
      });
      return sendSuccess(res, preview, 'Import preview generated');
    } catch (err) {
      next(err);
    }
  }
);

// Commit student import
router.post(
  '/import/commit',
  authorize('ADMIN', 'FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { rows, cohortId, subjectId, sectionId, group, fileName, replaceRoster } = req.body as {
        rows: Array<{ registrationNumber: string; fullName: string }>;
        cohortId?: string;
        subjectId?: string;
        sectionId: string;
        group: 'GROUP_A' | 'GROUP_B';
        fileName?: string;
        replaceRoster?: boolean;
      };

      if (!Array.isArray(rows) || rows.length === 0 || !sectionId || !group) {
        throw new AppError(400, 'VALIDATION_ERROR', 'rows, sectionId, and group are required.');
      }

      if (req.user!.role === 'FACULTY' && !subjectId) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Faculty must select an assigned subject and section.');
      }

      // Re-validate every single record on the backend before persisting
      const validatedRows: Array<{ regNo: string; fullName: string }> = [];
      const seen = new Set<string>();
      for (const row of rows) {
        const regNo = normalizeRegistrationNumber(String(row.registrationNumber || ''));
        const fullName = String(row.fullName || '').trim().replace(/\s+/g, ' ');
        if (!isLikelyRegNo(regNo)) {
          throw new AppError(
            400,
            'INVALID_REG_NO',
            `Invalid registration number "${row.registrationNumber}". Student names cannot be imported as registration numbers.`
          );
        }
        if (!isLikelyPersonName(fullName)) {
          throw new AppError(
            400,
            'INVALID_STUDENT_NAME',
            `Invalid student name "${row.fullName}" for registration number ${regNo}.`
          );
        }
        if (!seen.has(regNo)) {
          seen.add(regNo);
          validatedRows.push({ regNo, fullName });
        }
      }

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        let insertedRows = 0;
        let updatedRows = 0;
        const targetMapping = subjectId
          ? store.mappings.find((m) => m.subjectId === subjectId && m.sectionId === sectionId && m.isActive)
          : null;

        if (subjectId && !targetMapping) {
          throw new AppError(400, 'MISSING_MAPPING', 'No active faculty mapping found for this subject and section.');
        }
        if (req.user!.role === 'FACULTY' && targetMapping && targetMapping.facultyUserId !== req.user!.sub) {
          throw new AppError(403, 'FORBIDDEN', 'You can only upload rosters for your own assigned sections.');
        }

        for (const row of rows) {
          const regNo = normalizeRegistrationNumber(row.registrationNumber);
          const fullName = row.fullName.trim();
          let student = store.students.find((s) => s.registrationNumber === regNo);
          if (!student) {
            student = {
              id: `stu-${regNo}`,
              registrationNumber: regNo,
              fullName,
              cohortId: cohortId || store.cohorts[0]?.id || 'cohort-3-2-2026',
              group,
              isActive: true,
              isTestRecord: true,
            };
            store.students.push(student);
            insertedRows++;
          } else {
            updatedRows++;
          }

          if (targetMapping && !store.rosterMemberships.some((r) => r.mappingId === targetMapping.id && r.studentId === student!.id)) {
            store.rosterMemberships.push({
              id: crypto.randomUUID(),
              mappingId: targetMapping.id,
              studentId: student.id,
              isTestRecord: true,
            });
          }
        }

        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'COMMIT_STUDENT_IMPORT',
          entityType: 'Student',
          details: `${fileName || 'bulk-upload'}: ${insertedRows} inserted, ${updatedRows} existing`,
        });
        return sendSuccess(res, { totalRows: rows.length, insertedRows, updatedRows }, 'Student import committed', 201);
      }

      const resolvedCohort =
        cohortId
          ? await prisma.academicCohort.findUnique({ where: { id: cohortId } })
          : await prisma.academicCohort.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'desc' } });

      if (!resolvedCohort) {
        throw new AppError(400, 'COHORT_NOT_FOUND', 'No active academic cohort found.');
      }

      const targetMapping = subjectId
        ? await prisma.facultySubjectMapping.findFirst({
            where: {
              subjectId,
              sectionId,
              cohortId: resolvedCohort.id,
              isActive: true,
            },
          })
        : null;

      if (subjectId && !targetMapping) {
        throw new AppError(
          400,
          'MISSING_MAPPING',
          'No active administrator-assigned faculty mapping found for this subject and section.'
        );
      }
      if (req.user!.role === 'FACULTY' && targetMapping && targetMapping.facultyUserId !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'You can only upload rosters for your own assigned sections.');
      }

      const summary = await prisma.$transaction(
        async (tx) => {
          let insertedRows = 0;
          let updatedRows = 0;

          if (replaceRoster && targetMapping) {
            await tx.rosterMembership.deleteMany({
              where: { mappingId: targetMapping.id },
            });
          }

          for (const { regNo, fullName } of validatedRows) {
            let student = await tx.student.findUnique({ where: { registrationNumber: regNo } });
            if (!student) {
              student = await tx.student.create({
                data: { registrationNumber: regNo, fullName },
              });
              insertedRows++;
            } else {
              updatedRows++;
            }

            // Create cohort enrollment if missing, without overwriting another subject's section
            const existingEnrollment = await tx.studentEnrollment.findUnique({
              where: {
                studentId_cohortId: {
                  studentId: student.id,
                  cohortId: resolvedCohort.id,
                },
              },
            });
            if (!existingEnrollment) {
              await tx.studentEnrollment.create({
                data: {
                  studentId: student.id,
                  cohortId: resolvedCohort.id,
                  sectionId,
                  group,
                },
              });
            }

            if (targetMapping) {
              await tx.rosterMembership.upsert({
                where: {
                  mappingId_studentId: {
                    mappingId: targetMapping.id,
                    studentId: student.id,
                  },
                },
                update: {},
                create: {
                  mappingId: targetMapping.id,
                  studentId: student.id,
                },
              });
            }
          }

          await tx.importHistory.create({
            data: {
              importType: 'STUDENT_IMPORT',
              fileName: fileName || 'manual-import.xlsx',
              totalRows: validatedRows.length,
              insertedRows,
              updatedRows,
              skippedRows: 0,
              errorRows: 0,
              importedById: req.user!.sub,
            },
          });

          return { totalRows: validatedRows.length, insertedRows, updatedRows };
        },
        { timeout: 60000, maxWait: 10000 }
      );

      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'COMMIT_STUDENT_IMPORT',
        entityType: 'Student',
        newValues: summary,
        requestId: req.requestId,
      });

      void publishRealtimeEvent('roster.imported', {
        entityId: targetMapping?.id,
        facultyUserId: targetMapping?.facultyUserId,
      });
      return sendSuccess(res, summary, 'Student import committed successfully', 201);
    } catch (err) {
      next(err);
    }
  }
);

// Safe inspection of existing student records for reversed registration numbers & names (Admin only)
router.get('/repair/preview', authorize('ADMIN'), async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const flagged = store.students
        .filter((s) => !isLikelyRegNo(s.registrationNumber) || isLikelyRegNo(s.fullName))
        .map((s) => {
          const canSwap = !isLikelyRegNo(s.registrationNumber) && isLikelyRegNo(s.fullName);
          return {
            id: s.id,
            currentRegNo: s.registrationNumber,
            currentName: s.fullName,
            issue: canSwap ? 'REVERSED_REG_AND_NAME' : 'INVALID_REG_OR_NAME',
            proposedRegNo: canSwap ? normalizeRegistrationNumber(s.fullName) : null,
            proposedName: canSwap ? s.registrationNumber.trim() : null,
            hasExamHistory: false,
          };
        });
      return sendSuccess(res, { totalChecked: store.students.length, corruptedCount: flagged.length, records: flagged }, 'Data repair preview generated');
    }

    const students = await prisma.student.findMany({
      include: { _count: { select: { seatingAllocations: true } } },
    });

    const flagged = students
      .filter((s) => !isLikelyRegNo(s.registrationNumber) || isLikelyRegNo(s.fullName))
      .map((s) => {
        const canSwap = !isLikelyRegNo(s.registrationNumber) && isLikelyRegNo(s.fullName);
        return {
          id: s.id,
          currentRegNo: s.registrationNumber,
          currentName: s.fullName,
          issue: canSwap ? 'REVERSED_REG_AND_NAME' : 'INVALID_REG_OR_NAME',
          proposedRegNo: canSwap ? normalizeRegistrationNumber(s.fullName) : null,
          proposedName: canSwap ? s.registrationNumber.trim() : null,
          hasExamHistory: s._count.seatingAllocations > 0,
        };
      });

    return sendSuccess(
      res,
      { totalChecked: students.length, corruptedCount: flagged.length, records: flagged },
      'Data repair preview generated'
    );
  } catch (err) {
    next(err);
  }
});

// Apply verified repair for reversed registration number & student name records (Admin only)
router.post('/repair/commit', authorize('ADMIN'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const repairs = req.body?.repairs as Array<{ id: string; registrationNumber: string; fullName: string }>;
    if (!Array.isArray(repairs) || repairs.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'repairs array is required.');
    }

    for (const r of repairs) {
      const reg = normalizeRegistrationNumber(r.registrationNumber);
      const name = r.fullName.trim().replace(/\s+/g, ' ');
      if (!isLikelyRegNo(reg) || !isLikelyPersonName(name)) {
        throw new AppError(400, 'VALIDATION_ERROR', `Proposed repair for ${r.id} is not a valid registration number and student name pair.`);
      }
    }

    if (isDevFixtureMode()) {
      return sendSuccess(res, { repairedCount: 0 }, 'No repairs needed');
    }

    const repaired = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const r of repairs) {
        const existing = await tx.student.findUnique({ where: { id: r.id } });
        if (!existing) continue;
        const reg = normalizeRegistrationNumber(r.registrationNumber);
        const name = r.fullName.trim().replace(/\s+/g, ' ');
        const conflict = await tx.student.findUnique({ where: { registrationNumber: reg } });
        if (conflict && conflict.id !== existing.id) continue;
        await tx.student.update({
          where: { id: existing.id },
          data: { registrationNumber: reg, fullName: name },
        });
        count++;
      }
      return count;
    });

    await recordAuditLog({
      actorId: req.user!.sub,
      actorRole: req.user!.role,
      action: 'REPAIR_STUDENT_RECORDS',
      entityType: 'Student',
      newValues: { repairedCount: repaired },
      requestId: req.requestId,
    });

    return sendSuccess(res, { repairedCount: repaired }, `Safely repaired ${repaired} student record(s).`);
  } catch (err) {
    next(err);
  }
});

export default router;
