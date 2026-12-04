import type { PrepStatus, PrepTicket } from '../bridge/contracts';

/**
 * Phase 2.4D (doc 25): the kitchen display's rules as pure functions. The gateway stays authoritative (statuses,
 * versions, which station sees what); the display only orders the cards, times them and offers the next step.
 */

export const STATION_NAMES: Record<string, string> = { kitchen: 'Cuisine', bar: 'Bar', counter: 'Comptoir' };
export const stationName = (id: string) => STATION_NAMES[id] ?? id;

export type Lane = 'active' | 'ready' | 'done';

/** How long a card has been waiting: since it was sent, until it was ready (then the timer stops). */
export function elapsedMs(t: PrepTicket, now: number): number {
  const start = Date.parse(t.createdAt);
  const end = t.readyAt ? Date.parse(t.readyAt) : now;
  return Math.max(0, end - start);
}

export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  if (m >= 60) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** 'late' past the station's threshold, 'soon' from two thirds of it, 'ok' before; finished cards are never late. */
export function delay(t: PrepTicket, now: number, thresholdMin: number): 'ok' | 'soon' | 'late' {
  if (t.status !== 'todo' && t.status !== 'preparing') return 'ok';
  const ms = elapsedMs(t, now);
  const limit = Math.max(1, thresholdMin) * 60_000;
  if (ms >= limit) return 'late';
  return ms >= limit * (2 / 3) ? 'soon' : 'ok';
}

export function laneOf(t: PrepTicket): Lane {
  if (t.status === 'todo' || t.status === 'preparing') return 'active';
  return t.status === 'ready' ? 'ready' : 'done';
}

/** The main button: the next step of the workflow (corrections and cancellations are only acknowledged). */
export function nextStep(t: PrepTicket): { status: PrepStatus; label: string } | null {
  if (t.kind !== 'order') return t.status === 'todo' ? { status: 'served', label: 'Vu' } : null;
  switch (t.status) {
    case 'todo':
      return { status: 'preparing', label: 'Commencer' };
    case 'preparing':
      return { status: 'ready', label: 'Prêt' };
    case 'ready':
      return { status: 'served', label: 'Servi' };
    default:
      return null;
  }
}

/** One step back (a mistaken tap): the gateway allows recalling a card to its previous status. */
export function previousStep(t: PrepTicket): PrepStatus | null {
  if (t.kind !== 'order') return t.status === 'served' ? 'todo' : null;
  switch (t.status) {
    case 'preparing':
      return 'todo';
    case 'ready':
      return 'preparing';
    case 'served':
      return 'ready';
    default:
      return null;
  }
}

export const STATUS_LABEL: Record<PrepStatus, string> = {
  todo: 'À préparer',
  preparing: 'En préparation',
  ready: 'Prêt',
  served: 'Servi',
  cancelled: 'Annulé',
};

/** Oldest first in the active lane (the longest wait is served first); the most recent first once finished. */
export function sortTickets(list: PrepTicket[]): PrepTicket[] {
  const rank = (t: PrepTicket) => (t.kind === 'order' ? 1 : 0); // corrections and cancellations jump the queue
  return list.slice().sort((a, b) => {
    const la = laneOf(a);
    const lb = laneOf(b);
    if (la !== lb) return la === 'active' ? -1 : lb === 'active' ? 1 : la === 'ready' ? -1 : 1;
    if (la === 'active' && rank(a) !== rank(b)) return rank(a) - rank(b);
    const ta = Date.parse(la === 'active' ? a.createdAt : (a.servedAt ?? a.readyAt ?? a.createdAt));
    const tb = Date.parse(lb === 'active' ? b.createdAt : (b.servedAt ?? b.readyAt ?? b.createdAt));
    return la === 'active' ? ta - tb : tb - ta;
  });
}

export function place(t: PrepTicket): string {
  if (t.mode === 'dine_in') return t.tableNumber != null ? `Table ${t.tableNumber}` : 'Sur place';
  if (t.mode === 'takeaway') return t.customerName ? `À emporter · ${t.customerName}` : 'À emporter';
  return 'Comptoir';
}

/** Pairing codes are 8 characters shown as XXXX-XXXX; the display accepts them typed with or without the dash. */
export function formatCode(raw: string): string {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}
