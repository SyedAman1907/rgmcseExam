import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { API_URL, PUBLIC_API_URL, refreshAccessToken } from '../services/api';
import { useAuthStore } from '../stores/authStore';

const EVENT_QUERY_MAP: Record<string, string[][]> = {
  'student.created': [['students'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'student.updated': [['students'], ['mappings'], ['mapping-roster'], ['examination'], ['examinations'], ['timetable-reports'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'student.deleted': [['students'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'faculty.created': [['faculty'], ['admin-dashboard'], ['database-status']],
  'faculty.updated': [['faculty'], ['subjects'], ['mappings'], ['faculty-dashboard'], ['admin-dashboard'], ['database-status']],
  'faculty.deleted': [['faculty'], ['subjects'], ['mappings'], ['faculty-dashboard'], ['admin-dashboard'], ['database-status']],
  'subject.updated': [['subjects'], ['faculty'], ['mappings'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status']],
  'academic.updated': [['academic-years'], ['cohorts'], ['sections'], ['admin-dashboard'], ['database-status']],
  'roster.imported': [['students'], ['mappings'], ['mapping-roster'], ['exam-modal-roster-preview'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'roster.updated': [['students'], ['mappings'], ['mapping-roster'], ['exam-modal-roster-preview'], ['admin-dashboard'], ['faculty-dashboard'], ['database-status'], ['test-data-preview']],
  'mapping.updated': [['mappings'], ['faculty'], ['subjects'], ['examinations'], ['mapping-roster'], ['faculty-dashboard'], ['admin-dashboard'], ['database-status']],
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
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const hadConnectedOnce = useRef(false);

  useEffect(() => {
    if (!user || !accessToken) return;

    let closed = false;
    let controller: AbortController | null = null;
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

    const startFallbackPoll = () => {
      if (fallbackPoll || closed) return;
      fallbackPoll = window.setInterval(() => {
        void qc.invalidateQueries({ refetchType: 'active' });
      }, 45_000);
    };

    const stopFallbackPoll = () => {
      if (fallbackPoll) {
        window.clearInterval(fallbackPoll);
        fallbackPoll = null;
      }
    };

    const scheduleReconnect = () => {
      if (closed || reconnectTimer) return;
      startFallbackPoll();
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        retryDelay = Math.min(30_000, Math.round(retryDelay * 1.5));
        const currentToken = useAuthStore.getState().accessToken;
        if (currentToken) {
          void connect(currentToken);
        }
      }, retryDelay);
    };

    const connect = async (tokenToUse: string) => {
      if (closed) return;
      controller?.abort();
      controller = new AbortController();

      try {
        // Use fetch + Authorization header so JWT is never exposed in URL query params
        const res = await fetch(`${API_URL}/events/stream`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${tokenToUse}`,
            Accept: 'text/event-stream',
          },
          credentials: 'include',
          signal: controller.signal,
        });

        if (res.status === 401 || res.status === 403) {
          try {
            const refreshed = await refreshAccessToken();
            if (!closed) {
              retryDelay = 2000;
              void connect(refreshed);
            }
          } catch {
            // Session expired/revoked — stop retrying SSE
          }
          return;
        }

        if (!res.ok || !res.body) {
          scheduleReconnect();
          return;
        }

        retryDelay = 2000;
        stopFallbackPoll();
        if (hadConnectedOnce.current) {
          void qc.invalidateQueries();
        }
        hadConnectedOnce.current = true;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!closed) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const evtLine = frame.split('\n').find((l) => l.startsWith('event: '));
            if (evtLine) {
              handleEvent(evtLine.slice(7).trim());
            }
          }
        }

        if (!closed) scheduleReconnect();
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError' || closed) return;
        scheduleReconnect();
      }
    };

    void connect(accessToken);

    return () => {
      closed = true;
      controller?.abort();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      stopFallbackPoll();
    };
  }, [user?.id, accessToken, qc]);
}

export function usePublicRealtimeSync(onExamChanged: () => void) {
  const callbackRef = useRef(onExamChanged);
  callbackRef.current = onExamChanged;

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    let reconnectTimer: number | null = null;
    let retryDelay = 5000;

    const connect = () => {
      if (closed) return;
      es = new EventSource(`${PUBLIC_API_URL}/public/events/public-stream`);
      const trigger = () => callbackRef.current();
      es.onopen = () => {
        retryDelay = 5000;
      };
      es.addEventListener('examination.approved', trigger);
      es.addEventListener('examination.published', trigger);
      es.addEventListener('examination.started', trigger);
      es.addEventListener('examination.completed', trigger);
      es.addEventListener('examination.cancelled', trigger);
      es.addEventListener('examination.updated', trigger);
      es.addEventListener('seating.generated', trigger);
      es.onerror = () => {
        es?.close();
        es = null;
        if (!closed) {
          const delay = retryDelay;
          retryDelay = Math.min(60_000, Math.round(retryDelay * 1.5));
          reconnectTimer = window.setTimeout(connect, delay);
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
