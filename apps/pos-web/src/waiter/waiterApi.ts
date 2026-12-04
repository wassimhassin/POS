import type { FloorLayout, OperatorInfo, OrderPrepState, Product, QrDecisionResult, QrRequestInfo, QrRequestsSnapshot, SharedOrder, StockAvailability } from '../bridge/contracts';

/**
 * Phase 2.4E (doc 26): the waiter app's calls to its branch gateway (same origin, over the LAN). The phone is identified
 * by an HttpOnly device cookie set at pairing, the staff member by an HttpOnly session cookie set at PIN sign-in: the
 * page never sees either. Every change also carries a header a cross-site page cannot send.
 */

export interface WaiterSession {
  deviceId: string;
  deviceName: string;
  branchName: string;
  staffRequired: boolean;
  pinLength: number;
  operator: OperatorInfo | null;
  lockAfterSeconds: number;
  serverTime: string;
}

export interface WaiterState {
  position: number;
  serverTime: string;
  orders: SharedOrder[];
  floor: FloorLayout;
}

export interface WaiterCatalog {
  source: string;
  revision: number | null;
  products: Product[];
}

export interface OperationResult {
  operationId: string;
  position: number;
  replayed: boolean;
  order: SharedOrder;
}

export interface BillResult {
  order: SharedOrder;
  printed: boolean;
  printerName: string | null;
}

export interface ApprovalResult {
  token: string;
  approverName: string;
}

export interface SaveRequest {
  operationId: string;
  orderId: string | null;
  expectedVersion: number | null;
  mode: string;
  tableId: string | null;
  covers: number | null;
  customerName: string | null;
  lines: { productId: string; quantity: number; note: string | null }[];
  send: boolean;
  approvalToken: string | null;
}

export class WaiterError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Not reachable, or no answer: the request may or may not have been applied (retry with the same operation id). */
export const isOffline = (e: unknown) => e instanceof WaiterError && (e.status === 0 || e.status >= 502);

const TIMEOUT_MS = 12_000;

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    res = await fetch(`/waiter/api/${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: abort.signal,
      headers: method === 'POST' ? { 'Content-Type': 'application/json', 'X-Waiter-Request': '1' } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new WaiterError(0, 'offline', 'Caisse injoignable · vérifiez le Wi-Fi.');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data ?? {}) as { code?: string; message?: string };
    throw new WaiterError(res.status, e.code ?? (res.status === 429 ? 'rate_limited' : 'error'), e.message ?? `Erreur ${res.status}`);
  }
  return data as T;
}

export const operationId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16));

export const waiterApi = {
  session: () => request<WaiterSession>('GET', 'session'),
  pair: (code: string) => request<WaiterSession>('POST', 'pair', { code }),
  unpair: () => request<void>('POST', 'unpair'),
  login: (pin: string) => request<OperatorInfo>('POST', 'operator/login', { pin }),
  lock: () => request<void>('POST', 'operator/lock'),
  authorize: (pin: string, orderId: string | null) => request<ApprovalResult>('POST', 'operator/authorize', { pin, action: 'orders.cancel', orderId }),
  state: () => request<WaiterState>('GET', 'state'),
  catalog: () => request<WaiterCatalog>('GET', 'catalog'),
  order: (id: string) => request<SharedOrder>('GET', `orders/${encodeURIComponent(id)}`),
  save: (r: SaveRequest) => request<OperationResult>('POST', 'orders/save', r),
  bill: (o: SharedOrder, opId: string, print: boolean) =>
    request<BillResult>('POST', `orders/${encodeURIComponent(o.id)}/bill`, { operationId: opId, expectedVersion: o.version, print }),
  served: (orderId: string) => request<OrderPrepState>('POST', `orders/${encodeURIComponent(orderId)}/served`, { operationId: operationId() }),
  // Phase 2.4F: customer QR requests (decided by the signed-in waiter; the gateway checks the permission).
  qr: () => request<QrRequestsSnapshot>('GET', 'qr/requests'),
  // Phase 2.4G: stock of tracked products (reloaded on the "stock" and "orders" events).
  stock: () => request<StockAvailability>('GET', 'stock'),
  qrAccept: (id: string) => request<QrDecisionResult>('POST', `qr/requests/${encodeURIComponent(id)}/accept`),
  qrReject: (id: string, reason: string) => request<QrRequestInfo>('POST', `qr/requests/${encodeURIComponent(id)}/reject`, { reason }),
};

/** Server-sent events ("orders", "prep", "catalog", "staff", "qr"); the browser reconnects by itself. */
export function subscribe(onEvent: (name: string) => void, onState: (live: boolean) => void): () => void {
  const es = new EventSource('/waiter/api/events', { withCredentials: true });
  for (const name of ['hello', 'orders', 'prep', 'catalog', 'staff', 'qr', 'stock']) {
    es.addEventListener(name, () => {
      onState(true);
      onEvent(name);
    });
  }
  es.onopen = () => onState(true);
  es.onerror = () => onState(false);
  return () => es.close();
}
