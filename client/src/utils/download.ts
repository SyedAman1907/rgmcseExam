import { api } from '../services/api';

export function getApiErrorMessage(err: unknown, fallback = 'Operation failed. Please try again.'): string {
  const e = err as {
    code?: string;
    response?: { status?: number; data?: { error?: { message?: string; requestId?: string }; message?: string } };
    message?: string;
  };
  if (!e?.response) {
    if (e?.code === 'ECONNABORTED') {
      return 'Request timed out while waiting for the server. Please check the Examination list before retrying.';
    }
    return 'Unable to reach backend service. Please check your connection and try again.';
  }
  const serverMsg = e.response.data?.error?.message || e.response.data?.message;
  const reqId = e.response.data?.error?.requestId;
  if (e.response.status && e.response.status >= 500) {
    const base = serverMsg || 'An unexpected internal error occurred on the server.';
    return reqId ? `${base} (Ref: ${reqId})` : base;
  }
  return serverMsg || e?.message || fallback;
}

export async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const res = await api.get(path, { responseType: 'blob' });
  const disposition = String(res.headers?.['content-disposition'] || '');
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const blobUrl = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

export function formatIstDateTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}
