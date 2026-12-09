import crypto from 'node:crypto';
import { Response } from 'express';
import { Client as PgClient } from 'pg';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { clearStudentLookupCache } from '../routes/studentPortal.routes.js';

export type RealtimeEventType =
  | 'student.created'
  | 'student.updated'
  | 'student.deleted'
  | 'faculty.created'
  | 'faculty.updated'
  | 'faculty.deleted'
  | 'subject.updated'
  | 'academic.updated'
  | 'roster.imported'
  | 'roster.updated'
  | 'mapping.updated'
  | 'classroom.updated'
  | 'examination.created'
  | 'examination.updated'
  | 'examination.approved'
  | 'examination.published'
  | 'examination.started'
  | 'examination.cancelled'
  | 'examination.completed'
  | 'seating.generated'
  | 'attendance.updated';

export interface RealtimeEventPayload {
  eventId?: string;
  type: RealtimeEventType;
  entityId?: string;
  facultyUserId?: string;
  timestamp: string;
}

interface StaffSubscriber {
  id: string;
  res: Response;
  role: 'ADMIN' | 'FACULTY';
  userId: string;
}

const staffSubscribers = new Set<StaffSubscriber>();
const publicSubscribers = new Set<Response>();
const seenEventIds = new Set<string>();
const PUBLIC_EVENT_TYPES = new Set<RealtimeEventType>([
  'examination.approved',
  'examination.published',
  'examination.started',
  'examination.completed',
  'examination.cancelled',
  'examination.updated',
  'seating.generated',
]);

let pgListener: PgClient | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let shuttingDown = false;

function trackEventId(eventId: string): boolean {
  if (seenEventIds.has(eventId)) return false;
  seenEventIds.add(eventId);
  if (seenEventIds.size > 2000) {
    const first = seenEventIds.values().next().value;
    if (first) seenEventIds.delete(first);
  }
  return true;
}

function broadcastToSubscribers(payload: RealtimeEventPayload) {
  clearStudentLookupCache();
  const safePayload = {
    type: payload.type,
    entityId: payload.entityId,
    timestamp: payload.timestamp,
  };
  const frame = `event: ${payload.type}\ndata: ${JSON.stringify(safePayload)}\n\n`;

  for (const sub of staffSubscribers) {
    if (sub.role === 'FACULTY' && payload.facultyUserId && sub.userId !== payload.facultyUserId) {
      continue;
    }
    try {
      sub.res.write(frame);
    } catch {
      staffSubscribers.delete(sub);
    }
  }

  if (PUBLIC_EVENT_TYPES.has(payload.type)) {
    for (const res of publicSubscribers) {
      try {
        res.write(frame);
      } catch {
        publicSubscribers.delete(res);
      }
    }
  }
}

export function subscribeStaff(res: Response, role: 'ADMIN' | 'FACULTY', userId: string): () => void {
  const sub: StaffSubscriber = { id: crypto.randomUUID(), res, role, userId };
  staffSubscribers.add(sub);
  return () => {
    staffSubscribers.delete(sub);
  };
}

export function subscribePublic(res: Response): () => void {
  publicSubscribers.add(res);
  return () => {
    publicSubscribers.delete(res);
  };
}

export async function publishRealtimeEvent(
  type: RealtimeEventType,
  meta?: { entityId?: string; facultyUserId?: string }
): Promise<void> {
  const eventId = crypto.randomUUID();
  const payload: RealtimeEventPayload = {
    eventId,
    type,
    entityId: meta?.entityId,
    facultyUserId: meta?.facultyUserId,
    timestamp: new Date().toISOString(),
  };

  trackEventId(eventId);
  broadcastToSubscribers(payload);

  if (pgListener) {
    try {
      await pgListener.query('SELECT pg_notify($1, $2)', [
        'examseat_events',
        JSON.stringify(payload),
      ]);
    } catch (err) {
      logger.warn({ err, type }, 'Failed to send PostgreSQL NOTIFY for realtime event');
    }
  }
}

async function connectPgListener() {
  if (shuttingDown || isDevFixtureMode() || !env.DATABASE_URL || env.NODE_ENV === 'test') {
    return;
  }

  try {
    const client = new PgClient({ connectionString: env.DATABASE_URL });
    client.on('notification', (msg) => {
      if (msg.channel !== 'examseat_events' || !msg.payload) return;
      try {
        const parsed = JSON.parse(msg.payload) as RealtimeEventPayload;
        if (parsed.eventId && !trackEventId(parsed.eventId)) return;
        broadcastToSubscribers(parsed);
      } catch {
        // Ignore malformed payloads
      }
    });
    client.on('error', (err) => {
      logger.warn({ err }, 'PostgreSQL LISTEN connection error; scheduling reconnect');
      if (pgListener === client) pgListener = null;
      try {
        void client.end();
      } catch {
        // ignore
      }
      if (!shuttingDown && !reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          void connectPgListener();
        }, 5000);
      }
    });
    client.on('end', () => {
      if (pgListener === client) pgListener = null;
      if (!shuttingDown && !reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          void connectPgListener();
        }, 5000);
      }
    });

    await client.connect();
    await client.query('LISTEN examseat_events');
    pgListener = client;
    logger.info('PostgreSQL LISTEN/NOTIFY real-time listener connected');
  } catch (err) {
    logger.warn({ err }, 'Could not connect PostgreSQL LISTEN listener; retrying in 5s');
    if (!shuttingDown && !reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connectPgListener();
      }, 5000);
    }
  }
}

export function startRealtimeService() {
  shuttingDown = false;
  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      for (const sub of staffSubscribers) {
        try {
          sub.res.write(':heartbeat\n\n');
        } catch {
          staffSubscribers.delete(sub);
        }
      }
      for (const res of publicSubscribers) {
        try {
          res.write(':heartbeat\n\n');
        } catch {
          publicSubscribers.delete(res);
        }
      }
    }, 25_000);
  }
  void connectPgListener();
}

export async function stopRealtimeService() {
  shuttingDown = true;
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pgListener) {
    try {
      await pgListener.end();
    } catch {
      // ignore
    }
    pgListener = null;
  }
  staffSubscribers.clear();
  publicSubscribers.clear();
}
