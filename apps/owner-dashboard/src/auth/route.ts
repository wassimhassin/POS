/**
 * Owner Dashboard authentication routes (under /app/auth/…, the links mailed by the cloud) and the pending invitation.
 *
 * Mailed links carry their single-use token in the URL fragment (never sent to the server, never in a Referer). The
 * fragment is read once and removed from the address bar. An invitation token is kept on this device until it is
 * accepted (or refused), so the invitee can create an account, verify the address and enable two-step verification
 * (possibly from another tab) without opening the mail again. The token alone grants nothing: the server only accepts
 * it from a signed-in, verified account with the invited address and enabled two-step verification.
 */

export const BASE = '/app';

export type AuthRoute = 'sign-in' | 'register' | 'verify-email' | 'forgot-password' | 'reset-password' | 'accept-invite' | 'join' | 'two-step';

const ROUTES: readonly AuthRoute[] = ['sign-in', 'register', 'verify-email', 'forgot-password', 'reset-password', 'accept-invite', 'join', 'two-step'];

/** The auth route of a path (/app/auth/<route>), or null for the dashboard itself. */
export function routeOf(pathname: string): AuthRoute | null {
  const m = /^\/app\/auth\/([a-z-]+)\/?$/.exec(pathname);
  const r = m?.[1];
  return r && (ROUTES as readonly string[]).includes(r) ? (r as AuthRoute) : null;
}

export const pathOf = (route: AuthRoute | null) => (route ? `${BASE}/auth/${route}` : `${BASE}/`);

/** The token of a mailed link (#token=…): 40 to 64 URL-safe characters, anything else is ignored. */
export function tokenOf(hash: string): string | null {
  const m = /^#token=([A-Za-z0-9_-]{40,64})$/.exec(hash);
  return m?.[1] ?? null;
}

export type InviteKind = 'owner' | 'member';

export interface PendingInvite {
  kind: InviteKind;
  token: string;
  savedAt: number;
}

const KEY = 'pos-owner-invite';
/** Invitations are valid 72 hours: an older saved token can only be refused, so it is dropped. */
const MAX_AGE_MS = 72 * 3600 * 1000;

export function readInvite(storage: Pick<Storage, 'getItem' | 'removeItem'> | null, now = Date.now()): PendingInvite | null {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PendingInvite>;
    if ((v.kind === 'owner' || v.kind === 'member') && typeof v.token === 'string' && tokenOf('#token=' + v.token) && typeof v.savedAt === 'number' && now - v.savedAt < MAX_AGE_MS && v.savedAt <= now + 60_000) {
      return { kind: v.kind, token: v.token, savedAt: v.savedAt };
    }
    storage?.removeItem(KEY);
  } catch {
    // unreadable or private mode: no pending invitation
  }
  return null;
}

export function saveInvite(storage: Pick<Storage, 'setItem'> | null, invite: PendingInvite) {
  try {
    storage?.setItem(KEY, JSON.stringify(invite));
  } catch {
    // private mode: the invitation lives only in memory for this tab
  }
}

export function clearInvite(storage: Pick<Storage, 'removeItem'> | null) {
  try {
    storage?.removeItem(KEY);
  } catch {
    // nothing stored
  }
}

/** A TOTP shared key in groups of four, as authenticator apps show it. */
export const groupKey = (key: string) => key.replace(/\s/g, '').replace(/(.{4})/g, '$1 ').trim();

/** What the user typed in a code field: a 6-digit TOTP code, or a recovery code. */
export function codeBody(input: string): { code: string | null; recoveryCode: string | null } {
  const digits = input.replace(/\s/g, '');
  return /^\d{6}$/.test(digits) ? { code: digits, recoveryCode: null } : { code: null, recoveryCode: input.trim() };
}
