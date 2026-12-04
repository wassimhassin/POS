/**
 * Phase 2.4F (doc 27): the customer QR page's calls to the cloud (same origin, public HTTPS). The guest session is an
 * HttpOnly cookie set when the table's code is scanned: the page never sees it. Every change carries a header a
 * cross-site page cannot send (and the cloud checks the Origin).
 */

export interface QrSessionInfo {
  businessName: string;
  branchName: string;
  tableNumber: number | null;
  spaceName: string | null;
  currency: string;
  available: boolean;
  unavailable: 'disabled' | 'offline' | 'table_unknown' | null;
  expiresAt: string;
}

export interface QrLine {
  productId: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  note: string | null;
}

export type QrOrderStatus = 'sent' | 'received' | 'accepted' | 'preparing' | 'ready' | 'served' | 'rejected' | 'cancelled' | 'expired';

export interface QrOrderInfo {
  id: string;
  operationId: string;
  status: QrOrderStatus;
  reason: string | null;
  orderNumber: number | null;
  lines: QrLine[];
  totalMinor: number;
  currency: string;
  customerName: string | null;
  submittedAt: string;
  updatedAt: string;
}

export interface QrSessionState {
  session: QrSessionInfo;
  orders: QrOrderInfo[];
}

export interface QrMenu {
  currency: string;
  categories: { id: string; name: string }[];
  products: { id: string; categoryId: string; name: string; description: string | null; priceMinor: number }[];
}

export interface QrOrderRequest {
  operationId: string;
  customerName: string | null;
  lines: { productId: string; quantity: number; note: string | null }[];
}

export class QrError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** No answer: the order may or may not have been stored (it is resent with the same operation id). */
export const isOffline = (e: unknown) => e instanceof QrError && (e.status === 0 || e.status >= 502);

const TIMEOUT_MS = 15_000;

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    res = await fetch(`/v1/qr/${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: abort.signal,
      headers: method === 'POST' ? { 'Content-Type': 'application/json', 'X-QR-Request': '1' } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new QrError(0, 'offline', 'Connexion interrompue · vérifiez votre réseau.');
  } finally {
    clearTimeout(timer);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data ?? {}) as { code?: string; message?: string };
    const message = res.status === 429 ? 'Trop de demandes · patientez quelques secondes.' : (e.message ?? `Erreur ${res.status}`);
    throw new QrError(res.status, e.code ?? (res.status === 429 ? 'rate_limited' : 'error'), message);
  }
  return data as T;
}

export const qrApi = {
  scan: (code: string) => request<QrSessionState>('POST', 'scan', { code }),
  session: () => request<QrSessionState>('GET', 'session'),
  menu: () => request<QrMenu>('GET', 'menu'),
  order: (r: QrOrderRequest) => request<QrOrderInfo>('POST', 'orders', r),
};
