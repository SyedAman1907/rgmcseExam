import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { createApp } from '../src/app.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import express from 'express';

// Ensure test suite runs in isolated in-memory fixture mode
process.env.NODE_ENV = 'test';
process.env.DEV_FIXTURE_MODE = 'true';

const app = createApp();

describe('ExamSeat AI API Regression Suite', () => {
  let adminToken = '';
  let facultyToken = '';
  let refreshCookie = '';

  beforeAll(async () => {
    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin@rgmcet.edu.in', password: 'admin@2026' });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.data.accessToken;
    const cookies = adminLogin.headers['set-cookie'];
    refreshCookie = Array.isArray(cookies) ? cookies.join('; ') : String(cookies || '');

    const facLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'faculty@rgmcet.edu.in', password: 'faculty@2026' });
    expect(facLogin.status).toBe(200);
    facultyToken = facLogin.body.data.accessToken;
  });

  describe('Health & Telemetry APIs', () => {
    it('serves /api/v1/health, /live, and /ready without exposing secrets', async () => {
      const [h, l, r] = await Promise.all([
        request(app).get('/api/v1/health'),
        request(app).get('/api/v1/health/live'),
        request(app).get('/api/v1/health/ready'),
      ]);
      expect(h.status).toBe(200);
      expect(h.body.status).toBe('ok');
      expect(JSON.stringify(h.body)).not.toContain('DATABASE_URL');

      expect(l.status).toBe(200);
      expect(l.body.status).toBe('alive');

      expect(r.status).toBe(200);
      expect(r.body.status).toBe('ready');
    });

    it('restricts /database, /services, and /metrics to ADMIN role', async () => {
      const unauth = await request(app).get('/api/v1/health/metrics');
      expect(unauth.status).toBe(401);

      const fac = await request(app)
        .get('/api/v1/health/metrics')
        .set('Authorization', `Bearer ${facultyToken}`);
      expect(fac.status).toBe(403);

      const [dbRes, svcRes, metRes] = await Promise.all([
        request(app).get('/api/v1/health/database').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/v1/health/services').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/v1/health/metrics').set('Authorization', `Bearer ${adminToken}`),
      ]);
      expect(dbRes.status).toBe(200);
      expect(svcRes.status).toBe(200);
      expect(metRes.status).toBe(200);
      expect(metRes.body.data).toHaveProperty('requestCount');
      expect(metRes.body.data).toHaveProperty('p95ResponseTimeMs');
    });
  });

  describe('Authentication & Session Persistence', () => {
    it('rejects invalid credentials with 401 and allows refresh rotation', async () => {
      const bad = await request(app)
        .post('/api/v1/auth/login')
        .send({ identifier: 'admin@rgmcet.edu.in', password: 'wrong-password' });
      expect(bad.status).toBe(401);

      const me = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(me.status).toBe(200);
      expect(me.body.data.role).toBe('ADMIN');

      const refreshed = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', refreshCookie);
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.data.accessToken).toBeTruthy();
    });
  });

  describe('Classroom CRUD & Disabled Seats (75 physical / 72 usable)', () => {
    const testRoomNumber = `3${String(Date.now()).slice(-3)}`;
    let createdRoomId = '';

    it('creates a classroom with 75 physical seats and 3 disabled seats (72 usable)', async () => {
      const facAttempt = await request(app)
        .post('/api/v1/classrooms')
        .set('Authorization', `Bearer ${facultyToken}`)
        .send({ roomNumber: testRoomNumber, rows: 5, benchesPerRow: 3, chairsPerBench: 5 });
      expect(facAttempt.status).toBe(403);

      const invalidAttempt = await request(app)
        .post('/api/v1/classrooms')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ roomNumber: '', rows: 5, benchesPerRow: 3, chairsPerBench: 5 });
      expect(invalidAttempt.status).toBe(400);

      const res = await request(app)
        .post('/api/v1/classrooms')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          roomNumber: testRoomNumber,
          block: 'ET BLOCK',
          floor: '3rd Floor',
          rows: 5,
          benchesPerRow: 3,
          chairsPerBench: 5,
          disabledSeatCodes: ['R3-B2-C5', 'R4-B2-C5', 'R5-B2-C5'],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.totalCapacity).toBe(75);
      expect(res.body.data.usableCapacity).toBe(72);
      createdRoomId = res.body.data.id;
    });

    it('returns 409 Conflict on duplicate classroom number', async () => {
      const dup = await request(app)
        .post('/api/v1/classrooms')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          roomNumber: testRoomNumber,
          block: 'ET BLOCK',
          floor: '3rd Floor',
          rows: 5,
          benchesPerRow: 3,
          chairsPerBench: 5,
        });
      expect(dup.status).toBe(409);
    });

    it('updates and deactivates the classroom cleanly', async () => {
      const patched = await request(app)
        .patch(`/api/v1/classrooms/${createdRoomId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          disabledSeatCodes: ['R3-B2-C5', 'R4-B2-C5'],
        });
      expect(patched.status).toBe(200);
      expect(patched.body.data.usableCapacity).toBe(73);

      const del = await request(app)
        .delete(`/api/v1/classrooms/${createdRoomId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(del.status).toBe(200);
    });
  });

  describe('Public Student Lookup & Error Handling', () => {
    it('allows public student lookup without staff authentication', async () => {
      const res = await request(app).get(
        '/api/public/student-lookup?registrationNumber=23091A0501'
      );
      expect([200, 404]).toContain(res.status);
    });

    it('returns structured 404 for unknown routes', async () => {
      const res = await request(app)
        .get('/api/v1/non-existent-route-xyz')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
    });

    it('maps Prisma connectivity error P1001 to HTTP 503', async () => {
      const mini = express();
      mini.get('/boom', (_req, _res, next) => {
        next(
          new Prisma.PrismaClientKnownRequestError('Can not reach database server', {
            code: 'P1001',
            clientVersion: '6.19.3',
          })
        );
      });
      mini.use(errorHandler);

      const res = await request(mini).get('/boom');
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('DATABASE_UNAVAILABLE');
    });
  });
});
