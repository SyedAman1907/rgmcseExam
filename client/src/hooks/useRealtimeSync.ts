import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { API_URL, PUBLIC_API_URL } from '../services/api';
import { useAuthStore } from '../stores/authStore';

const EVENT_QUERY_MAP: Record<string, string[][]> = {
  'student.created': [['students'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'student.updated': [['students'], ['mapping-roster'], ['examination'], ['database-status']],
  'student.deleted': [['students'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'faculty.created': [['faculty'], ['admin-dashboard'], ['database-status']],
  'faculty.updated': [['faculty'], ['mappings'], ['faculty-dashboard'], ['admin-dashboard'], ['database-status']],
  'faculty.deleted': [['faculty'], ['mappings'], ['faculty-dashboard'], ['admin-dashboard'], ['database-status']],
  'subject.updated': [['subjects'], ['mappings'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'academic.updated': [['academic-years'], ['cohorts'], ['sections'], ['admin-dashboard'], ['database-status']],
  'roster.imported': [['students'], ['mappings'], ['mapping-roster'], ['exam-modal-roster-preview'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'roster.updated': [['students'], ['mappings'], ['mapping-roster'], ['exam-modal-roster-preview'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'mapping.updated': [['mappings'], ['mapping-roster'], ['faculty-dashboard'], ['admin-dashboard'], ['database-status']],
  'classroom.updated': [['classrooms'], ['admin-dashboard'], ['database-status']],
  'examination.created': [['examinations'], ['timetable-reports'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'examination.updated': [['examinations'], ['examination'], ['timetable-reports'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'examination.approved': [['examinations'], ['examination'], ['timetable-reports'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'examination.published': [['examinations'], ['examination'], ['timetable-reports'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'examination.started': [['examinations'], ['examination'], ['timetable-reports'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'examination.cancelled': [['examinations'], ['examination'], ['timetable-reports'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'examination.completed': [['examinations'], ['examination'], ['timetable-reports'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'seating.generated': [['examinations'], ['examination'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'attendance.updated': [['examination'], ['examinations'], ['admin-dashboard']],
};

export function useStaffRealtimeSync() {
  const qc = useQueryClient();
  const token = useAuthStore((s) => s.accessToken);
  const hadConnectedOnce = useRef(false);

  useEffect(() => {
    if (!token) return;

    let es: EventSource | null = null;
    let closed = false;
    let reconnectTimer: number | null = null;
    let fallbackPoll: number | null = null;
    let retryDelay = 2000;

    const handleEvent = (type: string) => {
      const keys = EVENT_QUERY_MAP[type];
      if (!keys) return;
      for (const queryKey of keys) {
        void qc.invalidateQueries({ queryKey });
      }
    };

    const connect = () => {
      if (closed) return;
      const streamUrl = `${API_URL}/events/stream?token=${encodeURIComponent(token)}`;
      es = new EventSource(streamUrl);

      es.addEventListener('connected', () => {
        retryDelay = 2000;
        if (fallbackPoll) {
          window.clearInterval(fallbackPoll);
          fallbackPoll = null;
        }
        if (hadConnectedOnce.current) {
          // Revalidate active queries after a reconnect
          void qc.invalidateQueries();
        }
        hadConnectedOnce.current = true;
      });

      for (const eventType of Object.keys(EVENT_QUERY_MAP)) {
        es.addEventListener(eventType, () => handleEvent(eventType));
      }

      es.onerror = () => {
        es?.close();
        es = null;
        if (closed) return;
        if (!fallbackPoll) {
          fallbackPoll = window.setInterval(() => {
            void qc.invalidateQueries({ refetchType: 'active' });
          }, 45_000);
        }
        reconnectTimer = window.setTimeout(() => {
          retryDelay = Math.min(30_000, retryDelay * 1.5);
          connect();
        }, retryDelay);
      };
    };

    connect();

    return () => {
      closed = true;
      es?.close();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (fallbackPoll) window.clearInterval(fallbackPoll);
    };
  }, [token, qc]);
}

export function usePublicRealtimeSync(onExamChanged: () => void) {
  const callbackRef = useRef(onExamChanged);
  callbackRef.current = onExamChanged;

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      es = new EventSource(`${PUBLIC_API_URL}/public/events/public-stream`);
      const trigger = () => callbackRef.current();
      es.addEventListener('examination.published', trigger);
      es.addEventListener('examination.cancelled', trigger);
      es.onerror = () => {
        es?.close();
        es = null;
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 5000);
        }
      };
    };

    connect();

    return () => {
      closed = true;
      es?.close();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
    };
  }, []);
}
