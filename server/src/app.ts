import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import { env } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import { sendError } from './utils/apiResponse.js';
import healthRoutes, { v1HealthRouter } from './routes/health.routes.js';
import { metricsMiddleware } from './middleware/metrics.js';
import authRoutes from './routes/auth.routes.js';
import academicRoutes from './routes/academic.routes.js';
import facultyRoutes from './routes/faculty.routes.js';
import subjectRoutes from './routes/subject.routes.js';
import studentRoutes from './routes/student.routes.js';
import mappingRoutes from './routes/mapping.routes.js';
import classroomRoutes from './routes/classroom.routes.js';
import examinationRoutes from './routes/examination.routes.js';
import studentPortalRoutes from './routes/studentPortal.routes.js';
import facultyPortalRoutes from './routes/facultyPortal.routes.js';
import reportRoutes from './routes/report.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import realtimeRoutes from './routes/realtime.routes.js';

export function createApp() {
  const app = express();

  // Trust Railway's single reverse-proxy hop so req.ip resolves the real client
  // address from X-Forwarded-For (used by rate limiters keyed by client IP).
  app.set('trust proxy', 1);

  // Request ID middleware
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
    (req as Request & { requestId: string }).requestId = requestId;
    res.setHeader('x-request-id', requestId);
    next();
  });

  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      exposedHeaders: ['Content-Disposition'],
    })
  );

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());

  // Health & readiness (available at both root and /api for deployment probes)
  app.use(metricsMiddleware);
  app.use('/', healthRoutes);
  app.use('/api', healthRoutes);
  app.use('/api/v1/health', v1HealthRouter);

  // Public routes (no authentication required)
  app.use('/api/public/student', studentPortalRoutes);
  app.use('/api/public/events', realtimeRoutes);
  app.use('/api/v1/student', studentPortalRoutes);
  app.use('/api/v1/events', realtimeRoutes);

  // API v1 routes
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1', academicRoutes);
  app.use('/api/v1/faculty', facultyRoutes);
  app.use('/api/v1/subjects', subjectRoutes);
  app.use('/api/v1/students', studentRoutes);
  app.use('/api/v1/mappings', mappingRoutes);
  app.use('/api/v1/classrooms', classroomRoutes);
  app.use('/api/v1/examinations', examinationRoutes);
  app.use('/api/v1/student-portal', studentPortalRoutes);
  app.use('/api/v1/faculty-portal', facultyPortalRoutes);
  app.use('/api/v1/reports', reportRoutes);
  app.use('/api/v1', dashboardRoutes);

  // 404 handler
  app.use((req: Request, res: Response) => {
    const requestId = (req as Request & { requestId?: string }).requestId;
    return sendError(res, 404, 'ROUTE_NOT_FOUND', `Route ${req.method} ${req.path} not found`, requestId);
  });

  // Centralized error handler
  app.use(errorHandler);

  return app;
}
