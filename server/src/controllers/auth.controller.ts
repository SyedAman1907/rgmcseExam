import { Request, Response, NextFunction } from 'express';
import {
  loginSchema,
  studentLoginSchema,
  refreshTokenSchema,
  changePasswordSchema,
} from '../validators/auth.validator.js';
import * as authService from '../services/auth.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';

function setAuthCookies(res: Response, accessToken: string, refreshToken: string) {
  const isProd = env.NODE_ENV === 'production';
  res.cookie('accessToken', accessToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: 15 * 60 * 1000,
  });
  res.cookie('refreshToken', refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    const body = loginSchema.parse(req.body);
    const requestId = (req as AuthenticatedRequest).requestId;
    const result = await authService.loginWithCredentials(body.identifier, body.password, {
      requestId,
      ipAddress: req.ip,
    });
    setAuthCookies(res, result.accessToken, result.refreshToken);
    return sendSuccess(res, result, 'Login successful');
  } catch (err) {
    next(err);
  }
}

export async function studentLogin(req: Request, res: Response, next: NextFunction) {
  try {
    const body = studentLoginSchema.parse(req.body);
    const requestId = (req as AuthenticatedRequest).requestId;
    const result = await authService.loginStudent(body.registrationNumber, body.password, {
      requestId,
      ipAddress: req.ip,
    });
    setAuthCookies(res, result.accessToken, result.refreshToken);
    return sendSuccess(res, result, 'Student login successful');
  } catch (err) {
    next(err);
  }
}

export async function refresh(req: Request, res: Response, next: NextFunction) {
  try {
    const body = refreshTokenSchema.parse(req.body ?? {});
    const token = body.refreshToken || (req.cookies?.refreshToken as string | undefined);
    if (!token) {
      throw new AppError(401, 'MISSING_REFRESH_TOKEN', 'Refresh token is required.');
    }
    const result = await authService.rotateRefreshToken(token);
    setAuthCookies(res, result.accessToken, result.refreshToken);
    return sendSuccess(res, result, 'Token refreshed');
  } catch (err) {
    next(err);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction) {
  try {
    const token =
      (req.body?.refreshToken as string | undefined) ||
      (req.cookies?.refreshToken as string | undefined);
    if (token) {
      await authService.revokeRefreshToken(token);
    }
    res.clearCookie('accessToken', { path: '/' });
    res.clearCookie('refreshToken', { path: '/' });
    return sendSuccess(res, null, 'Logged out successfully');
  } catch (err) {
    next(err);
  }
}

export async function me(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const u = store.users.find((x) => x.id === req.user!.sub);
      if (!u) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
      return sendSuccess(
        res,
        {
          id: u.id,
          email: u.email,
          username: u.username,
          fullName: u.fullName,
          role: u.role,
          department: u.department,
          facultyId: u.facultyId,
          designation: u.designation,
          studentId: null,
          isActive: u.isActive,
        },
        'User profile retrieved'
      );
    }
    const user = await prisma.user.findUnique({
      where: { id: req.user!.sub },
      select: {
        id: true,
        email: true,
        username: true,
        fullName: true,
        role: true,
        department: true,
        facultyId: true,
        designation: true,
        studentId: true,
        isActive: true,
        lastLoginAt: true,
      },
    });
    return sendSuccess(res, user, 'User profile retrieved');
  } catch (err) {
    next(err);
  }
}

export async function changePassword(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const body = changePasswordSchema.parse(req.body);
    await authService.changePassword(req.user!.sub, body.currentPassword, body.newPassword, {
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    return sendSuccess(res, null, 'Password updated successfully');
  } catch (err) {
    next(err);
  }
}
