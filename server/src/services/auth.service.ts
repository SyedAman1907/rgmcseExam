import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  signAccessToken,
  generateRefreshToken,
  hashToken,
  AccessTokenPayload,
} from '../utils/jwt.js';
import { recordAuditLog } from './audit.service.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore, saveLocalStore, recordLocalAudit } from '../config/localStore.js';

const REFRESH_TOKEN_TTL_DAYS = 7;

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    username: string;
    fullName: string;
    role: string;
    department: string;
    facultyId: string | null;
    designation: string | null;
    studentId: string | null;
  };
}

async function issueTokens(
  user: {
    id: string;
    email: string;
    username: string;
    fullName: string;
    role: 'ADMIN' | 'FACULTY' | 'STUDENT';
    department: string;
    facultyId: string | null;
    designation: string | null;
    studentId: string | null;
  }
): Promise<AuthTokens> {
  const payload: AccessTokenPayload = {
    sub: user.id,
    role: user.role,
    username: user.username,
    fullName: user.fullName,
  };

  const accessToken = signAccessToken(payload);
  const rawRefreshToken = generateRefreshToken();
  const tokenHash = hashToken(rawRefreshToken);

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_TTL_DAYS);

  await prisma.refreshToken.create({
    data: {
      tokenHash,
      userId: user.id,
      expiresAt,
    },
  });

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  return {
    accessToken,
    refreshToken: rawRefreshToken,
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      department: user.department,
      facultyId: user.facultyId,
      designation: user.designation,
      studentId: user.studentId,
    },
  };
}

export async function loginWithCredentials(
  identifier: string,
  password: string,
  meta: { requestId?: string; ipAddress?: string }
): Promise<AuthTokens> {
  if (isDevFixtureMode()) {
    const store = getLocalStore();
    const idLower = identifier.trim().toLowerCase();
    const devUser = store.users.find(
      (u) =>
        u.email.toLowerCase() === idLower ||
        u.username.toLowerCase() === idLower ||
        (u.facultyId && u.facultyId.toLowerCase() === idLower)
    );
    if (!devUser || !devUser.isActive || !(await bcrypt.compare(password, devUser.passwordHash))) {
      recordLocalAudit({
        actorId: devUser?.id ?? null,
        actorName: devUser?.fullName ?? identifier,
        actorRole: devUser?.role ?? 'ANONYMOUS',
        action: 'LOGIN_FAILURE',
        entityType: 'User',
        entityId: devUser?.id ?? null,
        details: `Failed login attempt for ${identifier}`,
        status: 'FAILURE',
      });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials or inactive account.');
    }
    const accessToken = signAccessToken({
      sub: devUser.id,
      role: devUser.role,
      username: devUser.username,
      fullName: devUser.fullName,
    });
    const rawRefreshToken = generateRefreshToken();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_TTL_DAYS);
    store.refreshTokens.push({
      tokenHash: hashToken(rawRefreshToken),
      userId: devUser.id,
      expiresAt: expiresAt.toISOString(),
      revokedAt: null,
    });
    saveLocalStore(store);
    recordLocalAudit({
      actorId: devUser.id,
      actorName: devUser.fullName,
      actorRole: devUser.role,
      action: 'LOGIN_SUCCESS',
      entityType: 'User',
      entityId: devUser.id,
      status: 'SUCCESS',
    });
    return {
      accessToken,
      refreshToken: rawRefreshToken,
      user: {
        id: devUser.id,
        email: devUser.email,
        username: devUser.username,
        fullName: devUser.fullName,
        role: devUser.role,
        department: devUser.department,
        facultyId: devUser.facultyId,
        designation: devUser.designation,
        studentId: null,
      },
    };
  }

  const cleanIdentifier = identifier.trim();
  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { email: { equals: cleanIdentifier, mode: 'insensitive' } },
        { username: { equals: cleanIdentifier, mode: 'insensitive' } },
        { facultyId: { equals: cleanIdentifier, mode: 'insensitive' } },
      ],
    },
  });

  if (!user || !user.isActive) {
    await recordAuditLog({
      actorId: user?.id,
      actorRole: user?.role ?? 'ANONYMOUS',
      action: 'LOGIN_FAILURE',
      entityType: 'User',
      entityId: user?.id,
      newValues: {
        identifier: cleanIdentifier,
        reason: !user ? 'USER_NOT_FOUND' : 'ACCOUNT_INACTIVE',
      },
      status: 'FAILURE',
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials or inactive account.');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    await recordAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'LOGIN_FAILURE',
      entityType: 'User',
      entityId: user.id,
      newValues: { reason: 'INVALID_PASSWORD' },
      status: 'FAILURE',
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials or inactive account.');
  }

  const tokens = await issueTokens(user);

  await recordAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: 'LOGIN_SUCCESS',
    entityType: 'User',
    entityId: user.id,
    status: 'SUCCESS',
    requestId: meta.requestId,
    ipAddress: meta.ipAddress,
  });

  return tokens;
}

export async function loginStudent(
  _registrationNumber: string,
  _password: string,
  _meta: { requestId?: string; ipAddress?: string }
): Promise<AuthTokens> {
  throw new AppError(
    410,
    'STUDENT_LOGIN_REMOVED',
    'Students do not require login. Use the public registration-number seat finder.'
  );
}

export async function rotateRefreshToken(rawToken: string): Promise<AuthTokens> {
  const tokenHash = hashToken(rawToken);

  if (isDevFixtureMode()) {
    const store = getLocalStore();
    const record = store.refreshTokens.find((t) => t.tokenHash === tokenHash);
    if (!record || record.revokedAt || new Date(record.expiresAt) < new Date()) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired.');
    }
    const devUser = store.users.find((u) => u.id === record.userId);
    if (!devUser || !devUser.isActive) {
      throw new AppError(401, 'ACCOUNT_INACTIVE', 'Account is inactive.');
    }
    record.revokedAt = new Date().toISOString();

    const accessToken = signAccessToken({
      sub: devUser.id,
      role: devUser.role,
      username: devUser.username,
      fullName: devUser.fullName,
    });
    const nextRefresh = generateRefreshToken();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_TTL_DAYS);
    store.refreshTokens.push({
      tokenHash: hashToken(nextRefresh),
      userId: devUser.id,
      expiresAt: expiresAt.toISOString(),
      revokedAt: null,
    });
    saveLocalStore(store);
    return {
      accessToken,
      refreshToken: nextRefresh,
      user: {
        id: devUser.id,
        email: devUser.email,
        username: devUser.username,
        fullName: devUser.fullName,
        role: devUser.role,
        department: devUser.department,
        facultyId: devUser.facultyId,
        designation: devUser.designation,
        studentId: null,
      },
    };
  }

  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!existing || existing.revokedAt || existing.expiresAt < new Date()) {
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired.');
  }

  if (!existing.user.isActive) {
    throw new AppError(401, 'ACCOUNT_INACTIVE', 'Account is inactive.');
  }

  await prisma.refreshToken.update({
    where: { id: existing.id },
    data: { revokedAt: new Date() },
  });

  return issueTokens(existing.user);
}

export async function revokeRefreshToken(rawToken: string): Promise<void> {
  const tokenHash = hashToken(rawToken);
  if (isDevFixtureMode()) {
    const store = getLocalStore();
    const record = store.refreshTokens.find((t) => t.tokenHash === tokenHash);
    if (record) {
      record.revokedAt = new Date().toISOString();
      saveLocalStore(store);
    }
    return;
  }
  await prisma.refreshToken.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  meta: { requestId?: string; ipAddress?: string }
): Promise<void> {
  if (isDevFixtureMode()) {
    const store = getLocalStore();
    const user = store.users.find((u) => u.id === userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) throw new AppError(400, 'INVALID_PASSWORD', 'Current password is incorrect.');
    user.passwordHash = await bcrypt.hash(newPassword, 12);
    store.refreshTokens.forEach((t) => {
      if (t.userId === userId && !t.revokedAt) t.revokedAt = new Date().toISOString();
    });
    saveLocalStore(store);
    recordLocalAudit({
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user.id,
    });
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  }

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    throw new AppError(400, 'INVALID_PASSWORD', 'Current password is incorrect.');
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  await recordAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: 'PASSWORD_CHANGED',
    entityType: 'User',
    entityId: user.id,
    status: 'SUCCESS',
    requestId: meta.requestId,
    ipAddress: meta.ipAddress,
  });
}
