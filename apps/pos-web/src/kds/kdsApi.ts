import type { PrepStatus, PrepTicket } from '../bridge/contracts';

/**
 * Phase 2.4D (doc 25): the kitchen display's calls to its branch gateway (same origin, over the LAN). The device is
 * identified by an HttpOnly cookie set at pairing; every change also carries a header a cross-site page cannot send.
 */

export interface KdsSession {
  deviceId: string;
  deviceName: string;
  stations: string[];
  branchName: string;
  delayMinutes: Record<string, number>;
}

export interface KdsTickets {
  revision: number;
  serverTime: string;
  tickets: PrepTicket[];
}

export class KdsError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/kds/api/${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: method === 'POST' ? { 'Content-Type': 'application/json', 'X-KDS-Request': '1' } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new KdsError(0, 'offline', 'Passerelle injoignable · nouvelle tentative automatique.');
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data ?? {}) as { code?: string; message?: string };
    throw new KdsError(res.status, e.code ?? 'error', e.message ?? `Erreur ${res.status}`);
  }
  return data as T;
}

export const operationId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16));

export const kdsApi = {
  session: () => request<KdsSession>('GET', 'session'),
  pair: (code: string) => request<KdsSession>('POST', 'pair', { code }),
  logout: () => request<void>('POST', 'logout'),
  tickets: (station: string | null) => request<KdsTickets>('GET', station ? `tickets?station=${encodeURIComponent(station)}` : 'tickets'),
  setStatus: (t: PrepTicket, status: PrepStatus) =>
    request<PrepTicket>('POST', `tickets/${encodeURIComponent(t.id)}/status`, { operationId: operationId(), expectedVersion: t.version, status }),
};

/** Server-sent events: each "prep" event carries the new revision; the browser reconnects by itself. */
export function subscribe(onRevision: (rev: number) => void, onState: (live: boolean) => void): () => void {
  const es = new EventSource('/kds/api/events', { withCredentials: true });
  es.addEventListener('prep', (e) => {
    onState(true);
    onRevision(Number((e as MessageEvent<string>).data) || 0);
  });
  es.onopen = () => onState(true);
  es.onerror = () => onState(false);
  return () => es.close();
}
