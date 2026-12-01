import { Request, Response, NextFunction } from 'express';
import { Role } from '@prisma/client';
import { verifyAccessToken, AccessTokenPayload } from '../utils/jwt.js';
import { AppError } from './errorHandler.js';
import { prisma } from '../config/prisma.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';

export interface AuthenticatedRequest extends Request {
  user?: AccessTokenPayload;
  requestId?: string;
}

export async function authenticate(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7)
      : (req.cookies?.accessToken as string | undefined);

    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    const payload = verifyAccessToken(token);

    if (isDevFixtureMode()) {
      const store = getLocalStore();
      const localUser = store.users.find((u) => u.id === payload.sub);
      if (!localUser || !localUser.isActive) {
        throw new AppError(401, 'ACCOUNT_INACTIVE', 'Account is inactive or does not exist.');
      }
    } else {
      const user = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, isActive: true, role: true },
      });

      if (!user || !user.isActive) {
        throw new AppError(401, 'ACCOUNT_INACTIVE', 'Account is inactive or does not exist.');
      }
    }

    req.user = payload;
    next();
  } catch (err) {
    if (err instanceof AppError) {
      return next(err);
    }
    return next(new AppError(401, 'INVALID_TOKEN', 'Invalid or expired access token.'));
  }
}

export function authorize(...allowedRoles: Role[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
    }
    if (!allowedRoles.includes(req.user.role as Role)) {
      return next(
        new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.')
      );
    }
    next();
  };
}
