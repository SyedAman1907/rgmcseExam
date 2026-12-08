import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';
import { sendError } from '../utils/apiResponse.js';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;

  constructor(statusCode: number, code: string, message: string, isOperational = true) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  const requestId = (req as Request & { requestId?: string }).requestId;

  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.code, err.message, requestId);
  }

  if (err instanceof ZodError) {
    const firstIssue = err.errors[0];
    const message = firstIssue
      ? `${firstIssue.path.join('.')}: ${firstIssue.message}`
      : 'Validation failed';
    return sendError(res, 400, 'VALIDATION_ERROR', message, requestId);
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    logger.error({ code: err.errorCode, requestId }, 'Database initialization/connection error');
    return sendError(
      res,
      503,
      'DATABASE_UNAVAILABLE',
      'Database service is temporarily unavailable. Please try again later.',
      requestId
    );
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (['P1000', 'P1001', 'P1002', 'P1017', 'P2024'].includes(err.code)) {
      logger.error({ code: err.code, requestId }, 'Database connectivity/pool error');
      return sendError(
        res,
        503,
        'DATABASE_UNAVAILABLE',
        'Database connection is temporarily unavailable.',
        requestId
      );
    }
    if (err.code === 'P2034') {
      return sendError(
        res,
        409,
        'CONCURRENT_CONFLICT',
        'A concurrent database schedule update occurred. Please retry safely.',
        requestId
      );
    }
    if (err.code === 'P2002') {
      return sendError(
        res,
        409,
        'DUPLICATE_RECORD',
        'A record with this unique identifier already exists.',
        requestId
      );
    }
    if (err.code === 'P2025') {
      return sendError(res, 404, 'NOT_FOUND', 'Requested record was not found.', requestId);
    }
    if (err.code === 'P2003') {
      return sendError(
        res,
        400,
        'FOREIGN_KEY_CONSTRAINT',
        'Referenced record does not exist or cannot be modified.',
        requestId
      );
    }
  }

  logger.error({ err, requestId, path: req.path, method: req.method }, 'Unhandled error');

  const message =
    env.NODE_ENV === 'production'
      ? 'An unexpected internal error occurred.'
      : err.message || 'Internal server error';

  return sendError(res, 500, 'INTERNAL_SERVER_ERROR', message, requestId);
}
