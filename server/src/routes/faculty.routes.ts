import crypto from 'node:crypto';
import { Router, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize, AuthenticatedRequest } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { createFacultySchema, updateFacultySchema } from '../validators/academic.validator.js';
import { recordAuditLog } from '../services/audit.service.js';
import { publishRealtimeEvent } from '../services/realtime.service.js';
import { AppError } from '../middleware/errorHandler.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { adminApiLimiter } from '../config/rateLimit.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';

const router = Router();
router.use(authenticate);
router.use(adminApiLimiter);

// List faculty with search, filter, pagination
router.get('/', authorize('ADMIN', 'FACULTY'), async (req, res: Response, next: NextFunction) => {
  try {
    const search = (req.query.search as string | undefined)?.trim().toLowerCase() || '';
    const isActiveParam = req.query.isActive as string | undefined;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const subjectById = new Map(store.subjects.map((s) => [s.id, s]));
      const sectionById = new Map(store.sections.map((s) => [s.id, s]));

      const allFaculty = store.users
        .filter((u) => u.role === 'FACULTY')
        .filter((u) => (isActiveParam !== undefined ? u.isActive === (isActiveParam === 'true') : true))
        .filter(
          (u) =>
            !search ||
            u.fullName.toLowerCase().includes(search) ||
            (u.facultyId ?? '').toLowerCase().includes(search) ||
            u.email.toLowerCase().includes(search) ||
            u.username.toLowerCase().includes(search)
        )
        .map((u) => {
          const maps = store.mappings
            .filter((m) => m.facultyUserId === u.id && m.isActive)
            .map((m) => ({
              id: m.id,
              cohortId: m.cohortId,
              subject: subjectById.get(m.subjectId),
              section: sectionById.get(m.sectionId),
              studentCount: store.rosterMemberships.filter((r) => r.mappingId === m.id).length,
            }));
          const groups = new Set(maps.map((m) => m.section?.group).filter(Boolean));
          const assignedGroup =
            groups.has('GROUP_A') && groups.has('GROUP_B')
              ? 'Both Groups'
              : groups.has('GROUP_A')
                ? 'Group A'
                : groups.has('GROUP_B')
                  ? 'Group B'
                  : '—';
          return {
            id: u.id,
            fullName: u.fullName,
            facultyId: u.facultyId,
            email: u.email,
            username: u.username,
            department: u.department,
            designation: u.designation,
            isActive: u.isActive,
            createdAt: u.createdAt,
            facultyMappings: maps,
            assignedSubjects: [...new Set(maps.map((m) => m.subject?.abbreviation || m.subject?.name).filter(Boolean))].join(', ') || '—',
            assignedSections: [...new Set(maps.map((m) => m.section?.name).filter(Boolean))].sort().join(', ') || '—',
            assignedGroup,
            totalAssignedStudents: maps.reduce((sum, m) => sum + m.studentCount, 0),
          };
        })
        .sort((a, b) => a.fullName.localeCompare(b.fullName));

      return sendSuccess(
        res,
        {
          items: allFaculty.slice(skip, skip + limit),
          total: allFaculty.length,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(allFaculty.length / limit)),
        },
        'Faculty list retrieved'
      );
    }

    const where = {
      role: 'FACULTY' as const,
      ...(isActiveParam !== undefined ? { isActive: isActiveParam === 'true' } : {}),
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: 'insensitive' as const } },
              { facultyId: { contains: search, mode: 'insensitive' as const } },
              { email: { contains: search, mode: 'insensitive' as const } },
              { username: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { fullName: 'asc' },
        select: {
          id: true,
          fullName: true,
          facultyId: true,
          email: true,
          username: true,
          department: true,
          designation: true,
          isActive: true,
          createdAt: true,
          facultyMappings: {
            where: { isActive: true },
            include: {
              subject: { select: { id: true, name: true, code: true, abbreviation: true } },
              section: { select: { id: true, name: true, group: true } },
              _count: { select: { rosterMemberships: true } },
            },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    const formattedItems = items.map((u) => {
      const maps = u.facultyMappings.map((m) => ({
        id: m.id,
        cohortId: m.cohortId,
        subject: m.subject,
        section: m.section,
        studentCount: m._count.rosterMemberships,
      }));
      const groups = new Set(maps.map((m) => m.section?.group).filter(Boolean));
      const assignedGroup =
        groups.has('GROUP_A') && groups.has('GROUP_B')
          ? 'Both Groups'
          : groups.has('GROUP_A')
            ? 'Group A'
            : groups.has('GROUP_B')
              ? 'Group B'
              : '—';

      return {
        ...u,
        facultyMappings: maps,
        assignedSubjects:
          [...new Set(maps.map((m) => m.subject?.abbreviation || m.subject?.name).filter(Boolean))].join(', ') || '—',
        assignedSections:
          [...new Set(maps.map((m) => m.section?.name).filter(Boolean))].sort().join(', ') || '—',
        assignedGroup,
        totalAssignedStudents: maps.reduce((sum, m) => sum + m.studentCount, 0),
      };
    });

    return sendSuccess(
      res,
      { items: formattedItems, total, page, limit, totalPages: Math.ceil(total / limit) },
      'Faculty list retrieved'
    );
  } catch (err) {
    next(err);
  }
});

// Create faculty
router.post(
  '/',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = createFacultySchema.parse(req.body);
      const passwordHash = await bcrypt.hash(body.password, 12);

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const dup = store.users.some(
          (u) =>
            u.email.toLowerCase() === body.email.toLowerCase() ||
            u.username.toLowerCase() === body.username.toLowerCase() ||
            (u.facultyId && u.facultyId.toLowerCase() === body.facultyId.toLowerCase())
        );
        if (dup) {
          throw new AppError(409, 'DUPLICATE_RECORD', 'Faculty with this email, username, or faculty ID already exists.');
        }
        const created = {
          id: crypto.randomUUID(),
          email: body.email,
          username: body.username,
          passwordHash,
          fullName: body.fullName,
          role: 'FACULTY' as const,
          facultyId: body.facultyId,
          department: body.department,
          designation: body.designation ?? 'Assistant Professor',
          isActive: true,
          createdAt: new Date().toISOString(),
        };
        store.users.push(created);
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'CREATE_FACULTY',
          entityType: 'User',
          entityId: created.id,
          details: `${created.fullName} (${created.facultyId})`,
        });
        const { passwordHash: _ph, ...safe } = created;
        return sendSuccess(res, safe, 'Faculty created successfully', 201);
      }

      const faculty = await prisma.user.create({
        data: {
          fullName: body.fullName,
          facultyId: body.facultyId,
          email: body.email,
          username: body.username,
          passwordHash,
          role: 'FACULTY',
          department: body.department,
          designation: body.designation,
          isActive: true,
        },
        select: {
          id: true,
          fullName: true,
          facultyId: true,
          email: true,
          username: true,
          department: true,
          designation: true,
          isActive: true,
        },
      });

      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'CREATE_FACULTY',
        entityType: 'User',
        entityId: faculty.id,
        newValues: faculty,
        requestId: req.requestId,
      });

      void publishRealtimeEvent('faculty.created', { entityId: faculty.id });
      return sendSuccess(res, faculty, 'Faculty created successfully', 201);
    } catch (err) {
      next(err);
    }
  }
);

// Update faculty
router.patch(
  '/:id',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const body = updateFacultySchema.parse(req.body);

      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const user = store.users.find((u) => u.id === id && u.role === 'FACULTY');
        if (!user) throw new AppError(404, 'FACULTY_NOT_FOUND', 'Faculty member not found.');
        if (body.fullName) user.fullName = body.fullName;
        if (body.facultyId) user.facultyId = body.facultyId;
        if (body.email) user.email = body.email;
        if (body.department) user.department = body.department;
        if (body.designation !== undefined) user.designation = body.designation;
        if (typeof body.isActive === 'boolean') user.isActive = body.isActive;
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'UPDATE_FACULTY',
          entityType: 'User',
          entityId: user.id,
          details: user.fullName,
        });
        const { passwordHash: _ph, ...safe } = user;
        return sendSuccess(res, safe, 'Faculty updated successfully');
      }

      const existing = await prisma.user.findUnique({ where: { id } });
      if (!existing || existing.role !== 'FACULTY') {
        throw new AppError(404, 'FACULTY_NOT_FOUND', 'Faculty member not found.');
      }

      const updated = await prisma.user.update({
        where: { id },
        data: body,
        select: {
          id: true,
          fullName: true,
          facultyId: true,
          email: true,
          username: true,
          department: true,
          designation: true,
          isActive: true,
        },
      });

      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'UPDATE_FACULTY',
        entityType: 'User',
        entityId: updated.id,
        previousValues: { fullName: existing.fullName, isActive: existing.isActive },
        newValues: updated,
        requestId: req.requestId,
      });

      void publishRealtimeEvent('faculty.updated', { entityId: updated.id, facultyUserId: updated.id });
      return sendSuccess(res, updated, 'Faculty updated successfully');
    } catch (err) {
      next(err);
    }
  }
);

// Delete or deactivate faculty
router.delete(
  '/:id',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const user = store.users.find((u) => u.id === id && u.role === 'FACULTY');
        if (!user) throw new AppError(404, 'FACULTY_NOT_FOUND', 'Faculty member not found.');
        const referencedByExam = store.examinations.some((e) => e.facultyUserId === id);
        if (referencedByExam) {
          user.isActive = false;
        } else {
          store.users = store.users.filter((u) => u.id !== id);
          store.mappings = store.mappings.filter((m) => m.facultyUserId !== id);
        }
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: referencedByExam ? 'DEACTIVATE_FACULTY' : 'DELETE_FACULTY',
          entityType: 'User',
          entityId: id,
          details: user.fullName,
        });
        return sendSuccess(
          res,
          null,
          referencedByExam
            ? 'Faculty deactivated because historical examinations reference them'
            : 'Faculty removed successfully'
        );
      }

      const updated = await prisma.user.update({
        where: { id },
        data: { isActive: false },
      });
      void publishRealtimeEvent('faculty.deleted', { entityId: id, facultyUserId: id });
      return sendSuccess(res, updated, 'Faculty deactivated');
    } catch (err) {
      next(err);
    }
  }
);

// Reset faculty password (admin)
router.post(
  '/:id/reset-password',
  authorize('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const newPassword = req.body?.newPassword as string;
      if (!newPassword || newPassword.length < 8) {
        throw new AppError(400, 'VALIDATION_ERROR', 'New password must be at least 8 characters.');
      }
      const passwordHash = await bcrypt.hash(newPassword, 12);
      if (isDevFixtureMode()) {
        const store = getLocalStore();
        const user = store.users.find((u) => u.id === id && u.role === 'FACULTY');
        if (!user) throw new AppError(404, 'FACULTY_NOT_FOUND', 'Faculty member not found.');
        user.passwordHash = passwordHash;
        store.refreshTokens.forEach((t) => {
          if (t.userId === id && !t.revokedAt) t.revokedAt = new Date().toISOString();
        });
        saveLocalStore(store);
        recordLocalAudit({
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: 'ADMIN_RESET_FACULTY_PASSWORD',
          entityType: 'User',
          entityId: id,
        });
        return sendSuccess(res, null, 'Faculty password reset successfully');
      }

      await prisma.$transaction([
        prisma.user.update({ where: { id }, data: { passwordHash } }),
        prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
      ]);
      await recordAuditLog({
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: 'ADMIN_RESET_FACULTY_PASSWORD',
        entityType: 'User',
        entityId: id,
        requestId: req.requestId,
      });
      return sendSuccess(res, null, 'Faculty password reset successfully');
    } catch (err) {
      next(err);
    }
  }
);

export default router;
