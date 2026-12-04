import type { FloorLayout, FloorTable, OrderMode, Product, SharedOrder, TableShape } from '../bridge/contracts';

/**
 * Phase 2.4C (doc 24): the order being taken on this till (the design's order view) and the floor geometry of the
 * approved "Tables & Salle" screen, as pure functions. The gateway stays authoritative for prices, rounds and states:
 * the till only keeps quantities, the service and the version its edits are based on.
 */

// ------------------------------------------------------------------ order on the till

export interface TillLine {
  productId: string;
  quantity: number;
  /** Units already sent to preparation (they can no longer be removed). */
  sent: number;
  sentAt: string | null;
  /** Gateway price of a saved line (historical price), null while the line only exists on this till. */
  unitPriceMinor: number | null;
  name: string;
  /** Phase 2.4D: the remark printed on preparation tickets ("Sans oignon, Sauce à part"), and whether it was edited here. */
  note?: string;
  noteEdited?: boolean;
}

/** Phase 2.4D: notes are short (the gateway's limit), on one line. */
export const MAX_NOTE = 80;
export const cleanNote = (v: string) => v.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);

export interface Till {
  orderId: string | null;
  version: number | null;
  number: number | null;
  mode: OrderMode;
  tableId: string | null;
  covers: number;
  customerName: string;
  lines: TillLine[];
  /** Quantities of the last gateway state the edits are based on (rebased onto a newer state on a conflict). */
  base: Record<string, number>;
  openedAt: string;
  dirty: boolean;
}

export const MAX_QTY = 99;
export const MAX_COVERS = 20;

export function emptyTill(now = new Date()): Till {
  return { orderId: null, version: null, number: null, mode: 'dine_in', tableId: null, covers: 2, customerName: '', lines: [], base: {}, openedAt: now.toISOString(), dirty: false };
}

export function tillFromOrder(o: SharedOrder): Till {
  const lines = o.lines.map((l) => ({
    productId: l.productId,
    quantity: l.quantity,
    sent: l.sentQuantity ?? 0,
    sentAt: l.sentAt ?? null,
    unitPriceMinor: l.unitPriceMinor,
    name: l.name,
    note: l.note ?? '',
  }));
  return {
    orderId: o.id,
    version: o.version,
    number: o.number,
    mode: o.mode ?? 'counter',
    tableId: o.tableId ?? null,
    covers: o.covers ?? 1,
    customerName: o.customerName ?? '',
    lines,
    base: Object.fromEntries(lines.map((l) => [l.productId, l.quantity])),
    openedAt: o.createdAt,
    dirty: false,
  };
}

/** True when the order is still being served (it can be edited, transferred, merged or paid). */
export const isActive = (o: SharedOrder) => o.status === 'open' || o.status === 'submitted';

export function addProduct(t: Till, p: Product, qty = 1): Till {
  const i = t.lines.findIndex((l) => l.productId === p.id);
  const lines = t.lines.slice();
  if (i >= 0) lines[i] = { ...lines[i]!, quantity: Math.min(MAX_QTY, lines[i]!.quantity + qty) };
  else lines.push({ productId: p.id, quantity: Math.min(MAX_QTY, qty), sent: 0, sentAt: null, unitPriceMinor: null, name: p.name });
  return { ...t, lines, dirty: true };
}

/** Changes a quantity; never below what was already sent. Returns null when refused (the sent part stays). */
export function bump(t: Till, productId: string, d: number): Till | null {
  const l = t.lines.find((x) => x.productId === productId);
  if (!l) return null;
  const q = Math.min(MAX_QTY, l.quantity + d);
  if (q < l.sent) return null;
  const lines = q <= 0 ? t.lines.filter((x) => x !== l) : t.lines.map((x) => (x === l ? { ...x, quantity: q } : x));
  return { ...t, lines, dirty: true };
}

/** Phase 2.4D: the customize sheet ("Instructions spéciales"): quantity (never below what was sent) and note. */
export function setLine(t: Till, p: Product, qty: number, note: string): Till | null {
  const l = t.lines.find((x) => x.productId === p.id);
  const q = Math.min(MAX_QTY, Math.max(1, qty));
  const n = cleanNote(note);
  if (l && q < l.sent) return null;
  if (l && l.quantity === q && (l.note ?? '') === n) return t;
  const line = l
    ? { ...l, quantity: q, note: n, noteEdited: l.noteEdited || (l.note ?? '') !== n }
    : { productId: p.id, quantity: q, sent: 0, sentAt: null, unitPriceMinor: null, name: p.name, note: n, noteEdited: !!n };
  return { ...t, lines: l ? t.lines.map((x) => (x === l ? line : x)) : [...t.lines, line], dirty: true };
}

/**
 * Phase 2.4D: a correction takes back units already sent (a "CORRECTION" ticket goes to the station). Only a send
 * carries it, with the orders.cancel permission or a manager's approval (the gateway checks both).
 */
export function correctLine(t: Till, productId: string, qty: number): Till | null {
  const l = t.lines.find((x) => x.productId === productId);
  if (!l || qty >= l.sent || qty < 0) return null;
  return { ...t, lines: t.lines.map((x) => (x === l ? { ...x, quantity: qty } : x)), dirty: true };
}

/** Removes the unsent part of a line (the whole line when nothing was sent). Null when everything was sent. */
export function removeUnsent(t: Till, productId: string): Till | null {
  const l = t.lines.find((x) => x.productId === productId);
  if (!l || l.quantity <= l.sent) return null;
  const lines = l.sent ? t.lines.map((x) => (x === l ? { ...x, quantity: x.sent } : x)) : t.lines.filter((x) => x !== l);
  return { ...t, lines, dirty: true };
}

/** "Vider": every unsent unit goes; sent units stay (cancelling them is a manager's cancellation). */
export function clearUnsent(t: Till): Till {
  const lines = t.lines.filter((l) => l.sent > 0).map((l) => ({ ...l, quantity: l.sent }));
  return { ...t, lines, dirty: true };
}

export const unitOf = (l: TillLine, catalog: ReadonlyMap<string, Product>) => l.unitPriceMinor ?? catalog.get(l.productId)?.priceMinor ?? 0;

export function totals(t: Till, catalog: ReadonlyMap<string, Product>, taxRate: number) {
  let total = 0;
  let items = 0;
  for (const l of t.lines) {
    total += unitOf(l, catalog) * l.quantity;
    items += l.quantity;
  }
  return { total, items, tva: Math.round(total - total / (1 + taxRate)), fresh: t.lines.reduce((a, l) => a + Math.max(0, l.quantity - l.sent), 0) };
}

/** The edits made on this till since `t.base`, applied onto a newer gateway state (another till changed the order). */
export function rebase(t: Till, server: SharedOrder): Till {
  const next = tillFromOrder(server);
  const byId = new Map(next.lines.map((l) => [l.productId, l]));
  const ids = new Set([...t.lines.map((l) => l.productId), ...Object.keys(t.base)]);
  const lines = next.lines.slice();
  for (const id of ids) {
    const mine = t.lines.find((l) => l.productId === id);
    const srv = byId.get(id);
    if (mine?.noteEdited && srv) lines[lines.indexOf(srv)] = { ...srv, note: mine.note ?? '', noteEdited: (mine.note ?? '') !== (srv.note ?? '') };
    const delta = (mine?.quantity ?? 0) - (t.base[id] ?? 0);
    if (!delta) continue;
    const s0 = byId.get(id);
    const s = s0 ? lines.find((l) => l.productId === id)! : undefined;
    const q = Math.max(s?.sent ?? 0, Math.min(MAX_QTY, (s?.quantity ?? 0) + delta));
    if (s) lines[lines.indexOf(s)] = { ...s, quantity: q };
    else if (q > 0 && mine) lines.push({ ...mine, quantity: q, sent: 0, sentAt: null, unitPriceMinor: null });
  }
  const changed = lines.filter((l) => l.quantity > 0);
  const differs = changed.length !== next.lines.length || changed.some((l) => byId.get(l.productId)?.quantity !== l.quantity || l.noteEdited);
  return { ...next, lines: changed, dirty: differs || t.mode !== next.mode || t.covers !== next.covers || t.customerName !== next.customerName,
    mode: t.mode, covers: t.covers, customerName: t.customerName, tableId: next.tableId ?? t.tableId };
}

export function saveRequest(t: Till, send: boolean, approvalToken: string | null = null) {
  return {
    orderId: t.orderId,
    expectedVersion: t.version,
    mode: t.mode,
    tableId: t.mode === 'dine_in' ? t.tableId : null,
    covers: t.mode === 'dine_in' ? t.covers : null,
    customerName: t.mode === 'takeaway' && t.customerName.trim() ? t.customerName.trim() : null,
    lines: t.lines.filter((l) => l.quantity > 0).map((l) => ({ productId: l.productId, quantity: l.quantity, note: cleanNote(l.note ?? '') || null })),
    send,
    approvalToken,
  };
}

/** Parses the persisted till (opaque JSON in app_settings); anything unexpected starts a blank ticket. */
export function parseTill(json: string | null): Till | null {
  if (!json) return null;
  try {
    const t = JSON.parse(json) as Partial<Till>;
    if (!t || !Array.isArray(t.lines) || !['dine_in', 'takeaway', 'counter'].includes(t.mode as string)) return null;
    const lines = t.lines.filter((l) => l && typeof l.productId === 'string' && Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= MAX_QTY);
    return { ...emptyTill(), ...t, lines, base: t.base ?? {} } as Till;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ formatting

export const pad = (n: number | null | undefined) => (n == null ? '—' : String(n).padStart(4, '0'));
export const hhmm = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
export const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;
export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function duration(fromIso: string, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

export function period(now: Date): string {
  const h = now.getHours();
  return h < 11 ? 'Service du matin' : h < 17 ? 'Service du midi' : 'Service du soir';
}

export const MODE_LABEL: Record<OrderMode, string> = { dine_in: 'Sur place', takeaway: 'À emporter', counter: 'Comptoir' };
export const DESIGN_MODE: Record<OrderMode, 'surplace' | 'emporter' | 'comptoir'> = { dine_in: 'surplace', takeaway: 'emporter', counter: 'comptoir' };

/** The design's context label of an order ("Table 4", "À emporter", "Comptoir"). */
export function orderContext(o: Pick<SharedOrder, 'mode' | 'tableNumber'>): string {
  const mode = o.mode ?? 'counter';
  if (mode === 'dine_in') return o.tableNumber ? `Table ${o.tableNumber}` : 'Sur place';
  return MODE_LABEL[mode];
}

// ------------------------------------------------------------------ catalog presentation

/** The design's category hues, in order; the catalog has none, so each category takes the next one. */
const CAT_HUES = [52, 160, 82, 100, 12, 128, 32, 220];

export interface Category {
  id: string;
  name: string;
  hue: number;
}

export function categories(products: readonly Product[]): Category[] {
  const out: Category[] = [];
  for (const p of products) {
    if (!out.some((c) => c.id === p.category)) out.push({ id: p.category, name: p.category || 'Carte', hue: CAT_HUES[out.length % CAT_HUES.length]! });
  }
  return out;
}

export function searchProducts(products: readonly Product[], q: string): Product[] {
  const n = norm(q.trim());
  if (!n) return [];
  return products
    .filter((p) => norm(`${p.name} ${p.category} ${p.sku}`).includes(n))
    .sort((a, b) => (norm(b.name).startsWith(n) ? 1 : 0) - (norm(a.name).startsWith(n) ? 1 : 0));
}

// ------------------------------------------------------------------ floor geometry (the design's flSeats & co)

export const PW = 920;
export const PH = 550;
export const GR = 20;
export const FSH: Record<TableShape, { name: string; w: number; h: number; cap: number; min: number; max: number }> = {
  round: { name: 'Ronde', w: 84, h: 84, cap: 2, min: 70, max: 160 },
  square: { name: 'Carrée', w: 100, h: 100, cap: 4, min: 80, max: 180 },
  rect: { name: 'Rectangulaire', w: 184, h: 96, cap: 6, min: 70, max: 340 },
};

/** The design's table (n = number, space = space id, cap = places). */
export interface PlanTable {
  id: string;
  n: number;
  space: string;
  shape: TableShape;
  x: number;
  y: number;
  w: number;
  h: number;
  cap: number;
}
export interface Plan {
  /** The gateway's floor revision this plan comes from (optimistic concurrency of floor.save). */
  revision: number;
  spaces: { id: string; name: string }[];
  tables: PlanTable[];
}

export const toPlan = (f: FloorLayout | null | undefined): Plan => ({
  revision: f?.revision ?? 0,
  spaces: f?.spaces.length ? f.spaces.map((s) => ({ id: s.id, name: s.name })) : [{ id: 'salle', name: 'Salle' }],
  tables: (f?.tables ?? []).map((t) => ({ id: t.id, n: t.number, space: t.spaceId, shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, cap: t.capacity })),
});

export const fromPlan = (p: Plan): { spaces: { id: string; name: string }[]; tables: FloorTable[] } => ({
  spaces: p.spaces.map((s) => ({ id: s.id, name: s.name.trim() })),
  tables: p.tables.map((t) => ({ id: t.id, number: t.n, spaceId: t.space, shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, capacity: t.cap })),
});

export const radius = (t: Pick<PlanTable, 'shape'>) => (t.shape === 'round' ? '50%' : t.shape === 'square' ? '24px' : '26px');

export function maxCap(t: Pick<PlanTable, 'shape' | 'w' | 'h'>): number {
  if (t.shape === 'round') return Math.max(2, Math.min(12, Math.floor((Math.PI * (t.w + 22)) / 32)));
  return Math.max(2, Math.min(12, 2 * Math.floor(t.w / 44) + 2 * Math.floor(t.h / 44)));
}

export function seats(t: Pick<PlanTable, 'shape' | 'w' | 'h' | 'cap'>): { x: number; y: number; w: number; h: number; rot: number }[] {
  const out: { x: number; y: number; w: number; h: number; rot: number }[] = [];
  const { w, h, cap } = t;
  if (t.shape === 'round') {
    const R = w / 2 + 11;
    for (let i = 0; i < cap; i++) {
      const a = (((i * 360) / cap + (cap === 2 ? 0 : -90 + 180 / cap)) * Math.PI) / 180;
      out.push({ x: Math.round(w / 2 + R * Math.cos(a) - 5), y: Math.round(h / 2 + R * Math.sin(a) - 14), w: 10, h: 28, rot: Math.round((a * 180) / Math.PI) });
    }
    return out;
  }
  const kH = Math.max(1, Math.floor(w / 44));
  const kV = Math.max(1, Math.floor(h / 44));
  const cnt: Record<string, number> = { t: 0, b: 0, l: 0, r: 0 };
  const lim: Record<string, number> = { t: kH, b: kH, l: kV, r: kV };
  const order = t.shape === 'square' || Math.abs(w - h) < 10 ? ['t', 'b', 'l', 'r'] : w > h ? ['t', 'b'] : ['l', 'r'];
  const rest = w > h ? ['l', 'r'] : ['t', 'b'];
  let left = cap;
  let guard = 0;
  while (left > 0 && guard++ < 40) {
    const pool = order.filter((k) => cnt[k]! < lim[k]!).length ? order : rest;
    const open = pool.filter((y) => cnt[y]! < lim[y]!);
    const min = Math.min(...open.map((y) => cnt[y]!));
    const k = pool.find((x) => cnt[x]! < lim[x]! && cnt[x] === min);
    if (!k) break;
    cnt[k]!++;
    left--;
  }
  for (const k of ['t', 'b']) for (let i = 0; i < cnt[k]!; i++) out.push({ x: Math.round((w * (2 * i + 1)) / (2 * cnt[k]!) - 15), y: k === 't' ? -16 : h + 6, w: 30, h: 10, rot: 0 });
  for (const k of ['l', 'r']) for (let i = 0; i < cnt[k]!; i++) out.push({ x: k === 'l' ? -16 : w + 6, y: Math.round((h * (2 * i + 1)) / (2 * cnt[k]!) - 15), w: 10, h: 30, rot: 0 });
  return out;
}

export const snap = (v: number) => Math.round(v / GR) * GR;

export function clampT<T extends Pick<PlanTable, 'x' | 'y' | 'w' | 'h'>>(t: T): T {
  return { ...t, x: Math.max(16, Math.min(PW - t.w - 16, t.x)), y: Math.max(16, Math.min(PH - t.h - 16, t.y)) };
}

/** A free spot for a new table (the design's flFreeSpot, without decor). */
export function freeSpot(p: Plan, space: string, w: number, h: number, near: { x: number; y: number } | null): { x: number; y: number } {
  const ts = p.tables.filter((t) => t.space === space);
  const hit = (x: number, y: number) => ts.some((t) => x < t.x + t.w + 44 && t.x < x + w + 44 && y < t.y + t.h + 44 && t.y < y + h + 44);
  const cands: [number, number][] = [];
  for (let y = 40; y <= PH - h - 20; y += 20) for (let x = 40; x <= PW - w - 20; x += 20) if (!hit(x, y)) cands.push([x, y]);
  if (!cands.length) return { x: snap((PW - w) / 2), y: snap((PH - h) / 2) };
  if (near) cands.sort((a, b) => Math.hypot(a[0] - near.x, a[1] - near.y) - Math.hypot(b[0] - near.x, b[1] - near.y));
  return { x: cands[0]![0], y: cands[0]![1] };
}

/** Number of changed tables and spaces between the saved plan and the draft (the design's flDiff). */
export function planDiff(a: Plan, b: Plan): number {
  let n = 0;
  const cmp = (x: { id: string }[], y: { id: string }[]) => {
    const am = new Map(x.map((t) => [t.id, JSON.stringify(t)]));
    const bm = new Map(y.map((t) => [t.id, JSON.stringify(t)]));
    am.forEach((v, k) => {
      if (bm.get(k) !== v) n++;
    });
    bm.forEach((_, k) => {
      if (!am.has(k)) n++;
    });
  };
  cmp(a.tables, b.tables);
  cmp(a.spaces, b.spaces);
  if (!n && a.spaces.map((x) => x.id).join() !== b.spaces.map((x) => x.id).join()) n++;
  return n;
}

/** A new floor id (letters, digits, '-' and '_' only; checked by the gateway). */
export const floorId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
