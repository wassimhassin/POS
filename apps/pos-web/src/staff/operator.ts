import { BridgeError } from '../bridge/bridge';
import type { OperatorInfo, OperatorState, StaffPermission } from '../bridge/contracts';

/** Phase 2.2C (doc 20): staff PIN helpers (pure, unit-tested). */

export const ROLE_LABELS: Record<string, string> = { caissier: 'Caissier', serveur: 'Serveur', manager: 'Manager' };

/** Inactivity before the till locks itself (the order in progress is kept). */
export const AUTO_LOCK_MS = 5 * 60_000;

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length >= 2 ? parts[0]![0]! + parts[parts.length - 1]![0]! : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

/** The till must show the PIN screen: the branch has staff and nobody is signed in (only meaningful while connected). */
export function isLocked(state: OperatorState | null | undefined, connected: boolean): boolean {
  return connected && !!state?.required && !state.current;
}

export function hasPermission(op: OperatorInfo | null | undefined, permission: StaffPermission): boolean {
  return !!op && op.permissions.includes(permission);
}

/** Appends a key press to a PIN buffer: digits up to the length, ⌫ removes one, C clears. Anything else is ignored. */
export function pressKey(buffer: string, key: string, length: number): string {
  if (key === '⌫' || key === 'Backspace') return buffer.slice(0, -1);
  if (key === 'C' || key === 'Escape' || key === 'Delete') return '';
  if (/^\d$/.test(key) && buffer.length < length) return buffer + key;
  return buffer;
}

export type PinOutcome = { ok: true; message: string } | { ok: false; message: string; locked: boolean };

/** Maps a gateway rejection to the dialog's message (the gateway's French messages are already operator-facing). */
export function pinFailure(e: unknown): PinOutcome {
  if (e instanceof BridgeError) {
    switch (e.code) {
      case 'pin_locked':
        return { ok: false, message: e.message, locked: true };
      case 'pin_invalid':
        return { ok: false, message: e.message || 'Code non reconnu ou accès insuffisant', locked: false };
      case 'approval_forbidden':
        return { ok: false, message: e.message, locked: false };
      case 'gateway_unavailable':
      case 'gateway_not_configured':
        return { ok: false, message: 'Passerelle indisponible : le code ne peut pas être vérifié.', locked: false };
      default:
        return { ok: false, message: e.message, locked: false };
    }
  }
  return { ok: false, message: e instanceof Error ? e.message : String(e), locked: false };
}

export const CANCEL_REASONS = ['Erreur de saisie', 'Client parti', 'Doublon', 'Produit indisponible'] as const;

export function validReason(reason: string): boolean {
  const r = reason.trim();
  return r.length > 0 && r.length <= 200;
}
