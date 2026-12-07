/**
 * Cloud API client. Same origin as the API (session cookie __Host-pos_session, SameSite=Strict): the browser sends the
 * cookie and the Origin header the API checks. No token is ever stored in JavaScript.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network', 'Connexion impossible. Vérifiez votre accès à Internet puis réessayez.');
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  const json: unknown = text ? safeJson(text) : undefined;
  if (!response.ok) {
    const e = (json ?? {}) as { code?: string; message?: string };
    throw new ApiError(response.status, e.code ?? 'error', e.message ?? `Erreur ${response.status}.`);
  }
  return json as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// --- contracts (subset of docs/api/cloud-v1.openapi.json) ---

export interface Membership {
  organizationId: string;
  role: string;
}

export interface Me {
  id: string;
  email: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  /** True when the account holds any membership: MFA is then mandatory (the session only allows enrolment until it is on). */
  mfaRequired: boolean;
  recoveryCodesRemaining: number;
  memberships: Membership[];
}

export interface LoginResult {
  status: 'signed_in' | 'mfa_required' | string;
  recoveryCodesRemaining?: number | null;
}

export interface TotpSetup {
  sharedKey: string;
  otpAuthUri: string;
}

export interface Organization {
  id: string;
  name: string;
}

export interface Business {
  id: string;
  name: string;
  status: 'active' | 'archived';
  currency: string | null;
}

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  version: number;
  status: 'active' | 'archived';
  activeProducts: number;
}

export type Destination = 'cuisine' | 'bar' | 'comptoir';

export interface Product {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  sku: string | null;
  priceMinor: number;
  currency: string;
  destination: Destination;
  sortOrder: number;
  version: number;
  status: 'active' | 'archived';
  updatedAt: string | null;
  /** Phase 2.4F: "En vente" (false: "Épuisé" on the tills, off the QR menu). */
  available: boolean;
  /** Phase 2.4F: offered on the customer QR menu. */
  qrEnabled: boolean;
}

export interface ProductPage {
  items: Product[];
  total: number;
  nextOffset: number | null;
}

export interface CurrencyInfo {
  currency: string | null;
  decimals: number | null;
  version: number;
}
