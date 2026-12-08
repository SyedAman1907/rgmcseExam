import rateLimit from 'express-rate-limit';
import { env } from './env.js';

/**
 * Production-grade, independent rate-limit policies for ExamSeat AI.
 *
 * Each limiter is keyed so that:
 * - Public student lookup is keyed primarily by registration number (not shared IP),
 *   so an entire college on one Wi-Fi / egress IP is not collapsed into a single quota.
 * - Staff auth, refresh, SSE, and admin APIs each get independent, narrower windows.
 *
 * `trust proxy` must be enabled in the Express app (see app.ts) so `req.ip` resolves
 * the real client address from Railway's reverse-proxy X-Forwarded-For header.
 */

const WINDOW_1MIN = 60 * 1000;
const WINDOW_15MIN = 15 * 60 * 1000;

function standardHandler(_req: any, res: any, _next: any, code: string, message: string, retryAfterSeconds: number) {
  res.setHeader('Retry-After', String(retryAfterSeconds));
  return res.status(429).json({
    success: false,
    error: {
      code,
      message,
      retryAfterSeconds,
    },
  });
}

/**
 * Extract the student registration number from the lookup request body or query.
 * Falls back to the IP when no regNo is present (malformed requests still get IP-bounded).
 */
function studentLookupKeyGenerator(req: any): string {
  const raw =
    (req.body && req.body.registrationNumber) ||
    req.query.registrationNumber ||
    '';
  const regNo = String(raw).trim().toUpperCase();
  if (regNo) return `lookup:regno:${regNo}`;
  return `lookup:ip:${req.ip ?? 'unknown'}`;
}

/**
 * Public student seat lookup — per-registration-number quota.
 * Supports >= 500 legitimate lookups/minute across distinct registration numbers
 * while bounding any single registration number (and any single shared IP).
 */
export const studentLookupLimiter = rateLimit({
  windowMs: WINDOW_1MIN,
  max: 30, // per registration number per minute
  keyGenerator: studentLookupKeyGenerator,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'PUBLIC_LOOKUP_RATE_LIMIT_EXCEEDED',
      message: 'Too many seat lookup attempts for this registration number. Please wait before trying again.',
    },
  },
});

/**
 * IP-level abuse shield for the public lookup endpoint (burst + enumeration protection).
 * Separate from the per-regNo quota so a shared college IP cannot exhaust every student.
 */
export const studentLookupIpAbuseLimiter = rateLimit({
  windowMs: WINDOW_1MIN,
  max: 150, // requests per minute from a single IP (any endpoint path under /public/student)
  keyGenerator: (req) => `lookup:ip-abuse:${req.ip ?? 'unknown'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'PUBLIC_LOOKUP_IP_RATE_LIMIT_EXCEEDED',
      message: 'Too many lookup requests from your network. Please wait before trying again.',
    },
  },
});

/**
 * Staff login (admin & faculty) — IP-based, narrow window to thwart credential stuffing.
 */
export const staffAuthLimiter = rateLimit({
  windowMs: WINDOW_15MIN,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'STAFF_AUTH_RATE_LIMIT_EXCEEDED',
      message: 'Too many login attempts. Please try again after 15 minutes.',
    },
  },
});

/**
 * Token refresh — single-flight is enforced client-side; here we bound refresh requests
 * per IP to prevent refresh-storm loops after a revocation/outage.
 */
export const tokenRefreshLimiter = rateLimit({
  windowMs: WINDOW_1MIN,
  max: 60,
  keyGenerator: (req) => `refresh:ip:${req.ip ?? 'unknown'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'TOKEN_REFRESH_RATE_LIMIT_EXCEEDED',
      message: 'Too many token refresh attempts. Please wait before trying again.',
      retryAfterSeconds: 60,
    },
  },
});

/**
 * Authenticated SSE streams — long-lived connections; one stream per client/IP.
 */
export const sseLimiter = rateLimit({
  windowMs: WINDOW_1MIN,
  max: 10,
  keyGenerator: (req) => `sse:ip:${req.ip ?? 'unknown'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'SSE_RATE_LIMIT_EXCEEDED',
      message: 'Too many event-stream connections. Please wait before reconnecting.',
      retryAfterSeconds: 60,
    },
  },
});

/**
 * Authenticated administrative APIs — generous quota for logged-in staff.
 */
export const adminApiLimiter = rateLimit({
  windowMs: WINDOW_1MIN,
  max: 600,
  keyGenerator: (req) => `admin:ip:${req.ip ?? 'unknown'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'ADMIN_API_RATE_LIMIT_EXCEEDED',
      message: 'Too many administrative API requests. Please wait before trying again.',
      retryAfterSeconds: 60,
    },
  },
});

/**
 * Public SSE stream (student portal publication notifications) — unauthenticated,
 * zero-PII, connection-count limited per IP.
 */
export const publicSseLimiter = rateLimit({
  windowMs: WINDOW_1MIN,
  max: 15,
  keyGenerator: (req) => `public-sse:ip:${req.ip ?? 'unknown'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'PUBLIC_SSE_RATE_LIMIT_EXCEEDED',
      message: 'Too many public event-stream connections. Please wait before reconnecting.',
      retryAfterSeconds: 60,
    },
  },
});

export { WINDOW_1MIN, WINDOW_15MIN, standardHandler };
