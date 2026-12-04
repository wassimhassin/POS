import type { FloorLayout, PrepStatus, SharedOrder } from '../bridge/contracts';
import { emptyTill, MAX_QTY, parseTill, saveRequest, type Till } from '../pos/posModel';
import type { SaveRequest } from './waiterApi';

/**
 * Phase 2.4E (doc 26): the waiter app's rules as pure functions (unit-tested). The ticket itself reuses the till's model
 * (posModel: lines, sent units, notes, rebase on a conflict); this adds the phone's drafts, its pending submission and
 * the live state of tables and preparation.
 */

// ------------------------------------------------------------------ drafts

/**
 * A ticket being taken on the phone. `pending` is a submission the gateway has not confirmed yet: it is kept with its
 * operation id and resent unchanged until the gateway answers (a replay is never applied twice), and the ticket stays
 * read-only meanwhile, so a lost answer can never turn into a duplicate.
 */
export interface Draft {
  key: string;
  till: Till;
  pending: SaveRequest | null;
  updatedAt: string;
}

export const DRAFT_LIMIT = 24;
const STORAGE_PREFIX = 'waiter.drafts.v1.';

export const draftKey = (t: Pick<Till, 'orderId' | 'mode' | 'tableId'>, local: string) =>
  t.orderId ?? (t.mode === 'dine_in' && t.tableId ? `table:${t.tableId}` : `new:${local}`);

export function newDraft(mode: Till['mode'], tableId: string | null, covers: number, local: string, now = new Date()): Draft {
  const till: Till = { ...emptyTill(now), mode, tableId: mode === 'dine_in' ? tableId : null, covers };
  return { key: draftKey(till, local), till, pending: null, updatedAt: now.toISOString() };
}

/** Freezes a submission: the request (and its operation id) that will be resent as is until the gateway confirms it. */
export function freeze(d: Draft, send: boolean, opId: string, approvalToken: string | null = null): Draft {
  return { ...d, pending: { operationId: opId, ...saveRequest(d.till, send, approvalToken) } };
}

/** A draft worth keeping: unsent changes, or a submission awaiting confirmation. */
export const keep = (d: Draft) => d.pending !== null || d.till.dirty;

export function parseDrafts(json: string | null): Draft[] {
  if (!json) return [];
  try {
    const raw = JSON.parse(json) as unknown;
    if (!Array.isArray(raw)) return [];
    const out: Draft[] = [];
    for (const x of raw as Partial<Draft>[]) {
      const till = parseTill(JSON.stringify(x?.till ?? null));
      if (!till || typeof x.key !== 'string') continue;
      const p = x.pending;
      const pending =
        p && typeof p.operationId === 'string' && Array.isArray(p.lines) && p.lines.every((l) => typeof l.productId === 'string' && Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= MAX_QTY)
          ? p
          : null;
      out.push({ key: x.key, till, pending, updatedAt: typeof x.updatedAt === 'string' ? x.updatedAt : new Date(0).toISOString() });
    }
    return out.slice(0, DRAFT_LIMIT);
  } catch {
    return [];
  }
}

/** Upserts a draft (most recent first); drafts with nothing to keep are dropped. */
export function putDraft(list: readonly Draft[], d: Draft): Draft[] {
  const rest = list.filter((x) => x.key !== d.key);
  return (keep(d) ? [d, ...rest] : rest).slice(0, DRAFT_LIMIT);
}

export function storageKey(operatorId: string) {
  return STORAGE_PREFIX + operatorId;
}

export function loadDrafts(operatorId: string): Draft[] {
  try {
    return parseDrafts(localStorage.getItem(storageKey(operatorId)));
  } catch {
    return [];
  }
}

export function saveDrafts(operatorId: string, list: readonly Draft[]): void {
  try {
    if (list.length) localStorage.setItem(storageKey(operatorId), JSON.stringify(list));
    else localStorage.removeItem(storageKey(operatorId));
  } catch {
    // storage full or disabled: the draft lives in memory only
  }
}

// ------------------------------------------------------------------ tables

export type TableState = 'free' | 'busy' | 'ready' | 'bill';

export interface TableCard {
  id: string;
  number: number;
  spaceId: string;
  shape: 'round' | 'square' | 'rect';
  capacity: number;
  state: TableState;
  order: SharedOrder | null;
  draft: boolean;
}

/** The floor's tables with their live state: the bill asked beats ready beats occupied. */
export function tableCards(floor: FloorLayout | null, orders: readonly SharedOrder[], drafts: readonly Draft[]): TableCard[] {
  const byTable = new Map<string, SharedOrder>();
  for (const o of orders) {
    if ((o.status === 'open' || o.status === 'submitted') && o.mode === 'dine_in' && o.tableId) byTable.set(o.tableId, o);
  }
  const drafted = new Set(drafts.map((d) => d.till.tableId).filter(Boolean));
  return (floor?.tables ?? [])
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((t) => {
      const order = byTable.get(t.id) ?? null;
      const state: TableState = !order ? 'free' : order.billRequestedAt ? 'bill' : prepOf(order) === 'ready' ? 'ready' : 'busy';
      return { id: t.id, number: t.number, spaceId: t.spaceId, shape: t.shape, capacity: t.capacity, state, order, draft: drafted.has(t.id) };
    });
}

// ------------------------------------------------------------------ preparation

export const PREP_LABEL: Record<PrepStatus, string> = { todo: 'À préparer', preparing: 'En préparation', ready: 'Prête', served: 'Servie', cancelled: 'Annulée' };
const PREP_RANK: Record<PrepStatus, number> = { todo: 0, preparing: 1, ready: 2, served: 3, cancelled: 4 };
export const STATION_NAME: Record<string, string> = { kitchen: 'Cuisine', bar: 'Bar', counter: 'Comptoir' };

/** The order's least advanced station (cancelled stations ignored), or null when nothing was sent. */
export function prepOf(o: Pick<SharedOrder, 'prep'>): PrepStatus | null {
  const live = (o.prep ?? []).filter((s) => s.status !== 'cancelled');
  if (!live.length) return null;
  return live.reduce((a, s) => (PREP_RANK[s.status] < PREP_RANK[a] ? s.status : a), 'served' as PrepStatus);
}

/** One key per station that became ready (a later round that becomes ready again is a new key). */
export function readyKeys(orders: readonly SharedOrder[]): string[] {
  const keys: string[] = [];
  for (const o of orders) {
    if (o.status !== 'open' && o.status !== 'submitted') continue;
    for (const s of o.prep ?? []) if (s.status === 'ready') keys.push(`${o.id}|${s.stationId}|${s.readyAt ?? ''}`);
  }
  return keys;
}

/** Stations that became ready since the previous state (for the notification). */
export function newlyReady(seen: ReadonlySet<string>, orders: readonly SharedOrder[]): { orderId: string; station: string }[] {
  return readyKeys(orders)
    .filter((k) => !seen.has(k))
    .map((k) => {
      const [orderId, station] = k.split('|');
      return { orderId: orderId!, station: station! };
    });
}

/** "Table 4" / "À emporter · Sami" / "Comptoir" */
export function placeOf(o: Pick<SharedOrder, 'mode' | 'tableNumber' | 'customerName' | 'number'>): string {
  if (o.mode === 'dine_in') return o.tableNumber != null ? `Table ${o.tableNumber}` : 'Sur place';
  if (o.mode === 'takeaway') return o.customerName ? `À emporter · ${o.customerName}` : 'À emporter';
  return 'Comptoir';
}

/** Orders the "Suivi" tab follows: everything sent and still served, ready first, then oldest first. */
export function followed(orders: readonly SharedOrder[]): SharedOrder[] {
  const rank = (o: SharedOrder) => (prepOf(o) === 'ready' ? 0 : prepOf(o) === null ? 2 : 1);
  return orders
    .filter((o) => (o.status === 'open' || o.status === 'submitted') && (o.prep?.length ?? 0) > 0 && prepOf(o) !== 'served')
    .sort((a, b) => rank(a) - rank(b) || (a.lastSentAt ?? a.createdAt).localeCompare(b.lastSentAt ?? b.createdAt));
}

/** Upper-case pairing code shaped XXXX-XXXX (the gateway accepts it with or without the dash). */
export function formatCode(v: string): string {
  const raw = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}
