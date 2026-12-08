import { Router, Request, Response } from 'express';
import { verifyAccessToken } from '../utils/jwt.js';
import { subscribePublic, subscribeStaff } from '../services/realtime.service.js';
import { sseLimiter, publicSseLimiter } from '../config/rateLimit.js';

const router = Router();

function initSseHeaders(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);
}

// Authenticated SSE stream for Admin and Faculty portals
router.get('/stream', sseLimiter, (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : queryToken;

  if (!token) {
    return res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } });
  }

  try {
    const payload = verifyAccessToken(token);
    if (payload.role !== 'ADMIN' && payload.role !== 'FACULTY') {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Staff role required.' } });
    }
    initSseHeaders(res);
    const unsubscribe = subscribeStaff(res, payload.role, payload.sub);
    req.on('close', () => {
      unsubscribe();
    });
    return;
  } catch {
    return res.status(401).json({ success: false, error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token.' } });
  }
});

// Public SSE stream for Student Seat Finder (only publication/cancellation notifications, zero PII)
router.get('/public-stream', publicSseLimiter, (req: Request, res: Response) => {
  initSseHeaders(res);
  const unsubscribe = subscribePublic(res);
  req.on('close', () => {
    unsubscribe();
  });
});

export default router;
