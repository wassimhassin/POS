import { describe, expect, it } from 'vitest';
import type { Product, SharedOrder } from '../bridge/contracts';
import {
  addProduct,
  bump,
  clampT,
  clearUnsent,
  emptyTill,
  FSH,
  maxCap,
  parseTill,
  PH,
  planDiff,
  PW,
  rebase,
  removeUnsent,
  saveRequest,
  searchProducts,
  snap,
  tillFromOrder,
  toPlan,
  fromPlan,
  totals,
} from './posModel';
import { odMatch, occupancy, tillState, type OdOrder } from './posVm';

const P = (id: string, name: string, priceMinor: number, category = 'boissons'): Product => ({ id, sku: id, name, category, priceMinor, currency: 'TND', stationId: 'bar' });
const espresso = P('p-esp', 'Café express', 2500);
const creme = P('p-crm', 'Crème brûlée', 9000, 'desserts');
const catalog = new Map([espresso, creme].map((p) => [p.id, p]));

function order(over: Partial<SharedOrder> = {}): SharedOrder {
  return {
    id: 'o1',
    number: 12,
    label: null,
    status: 'submitted',
    version: 3,
    currency: 'TND',
    lines: [{ productId: 'p-esp', name: 'Café express', unitPriceMinor: 2400, quantity: 2, lineTotalMinor: 4800, stationId: 'bar', sentQuantity: 2, sentAt: '2026-12-03T10:00:00Z' }],
    itemCount: 2,
    totalMinor: 4800,
    createdAt: '2026-12-03T09:50:00Z',
    updatedAt: '2026-12-03T10:00:00Z',
    mode: 'dine_in',
    tableId: 't4',
    tableNumber: 4,
    covers: 3,
    ...over,
  } as SharedOrder;
}

describe('till editing', () => {
  it('adds products, caps quantities and totals at the historical gateway price', () => {
    let t = addProduct(emptyTill(), espresso);
    t = addProduct(t, espresso, 200);
    expect(t.lines[0]!.quantity).toBe(99);
    const saved = tillFromOrder(order());
    const s = totals(addProduct(saved, creme), catalog, 0);
    expect(s.total).toBe(2400 * 2 + 9000); // the saved line keeps its price, the new one uses the catalog
    expect(s.fresh).toBe(1);
  });

  it('never goes below what was already sent', () => {
    const t = tillFromOrder(order());
    expect(bump(t, 'p-esp', -1)).toBeNull();
    expect(removeUnsent(t, 'p-esp')).toBeNull();
    const more = bump(t, 'p-esp', 2)!;
    expect(removeUnsent(more, 'p-esp')!.lines[0]!.quantity).toBe(2);
    expect(clearUnsent(addProduct(more, creme)).lines.map((l) => [l.productId, l.quantity])).toEqual([['p-esp', 2]]);
  });

  it('rebases local edits onto a newer gateway version', () => {
    const mine = addProduct(tillFromOrder(order()), creme); // +1 crème on version 3
    const theirs = order({ version: 4, lines: [...order().lines, { productId: 'p-tea', name: 'Thé', unitPriceMinor: 1500, quantity: 1, lineTotalMinor: 1500, stationId: 'bar', sentQuantity: 0 }] });
    const r = rebase(mine, theirs);
    expect(r.version).toBe(4);
    expect(r.lines.map((l) => [l.productId, l.quantity]).sort()).toEqual([['p-crm', 1], ['p-esp', 2], ['p-tea', 1]]);
    expect(r.dirty).toBe(true);
  });

  it('builds the save request (table only for dine-in, customer only for takeaway)', () => {
    const t = { ...addProduct(emptyTill(), espresso), tableId: 't1', customerName: ' Leila ' };
    expect(saveRequest(t, true)).toMatchObject({ mode: 'dine_in', tableId: 't1', covers: 2, customerName: null, send: true });
    expect(saveRequest({ ...t, mode: 'takeaway' }, false)).toMatchObject({ tableId: null, covers: null, customerName: 'Leila' });
  });

  it('parses the persisted till defensively', () => {
    expect(parseTill('not json')).toBeNull();
    expect(parseTill(JSON.stringify({ mode: 'x', lines: [] }))).toBeNull();
    const t = parseTill(JSON.stringify({ ...emptyTill(), lines: [{ productId: 'p', quantity: 500 }, { productId: 'q', quantity: 1 }] }))!;
    expect(t.lines.map((l) => l.productId)).toEqual(['q']);
  });

  it('knows when the ticket can be parked on its table', () => {
    expect(tillState(emptyTill())).toBe('empty');
    const t = addProduct(emptyTill(), espresso);
    expect(tillState(t)).toBe('unassigned');
    expect(tillState({ ...t, tableId: 't1' })).toBe('parkable');
    expect(tillState({ ...t, mode: 'counter' })).toBe('other');
  });
});

describe('floor plan', () => {
  it('converts gateway layouts, keeps a default space and detects changes', () => {
    const empty = toPlan(null);
    expect(empty.spaces).toEqual([{ id: 'salle', name: 'Salle' }]);
    const p = toPlan({ revision: 7, spaces: [{ id: 's1', name: 'Terrasse' }], tables: [{ id: 't1', number: 1, spaceId: 's1', shape: 'round', x: 40, y: 40, w: 84, h: 84, capacity: 2 }] } as never);
    expect(p.revision).toBe(7);
    expect(fromPlan(p).tables[0]).toMatchObject({ number: 1, spaceId: 's1', capacity: 2 });
    expect(planDiff(p, p)).toBe(0);
    expect(planDiff(p, { ...p, tables: [{ ...p.tables[0]!, x: 60 }] })).toBe(1);
  });

  it('snaps, clamps and limits capacity like the design', () => {
    expect(snap(53)).toBe(60);
    const t = clampT({ x: -50, y: 9999, w: 100, h: 100 });
    expect(t.x).toBeGreaterThanOrEqual(0);
    expect(t.y + t.h).toBeLessThanOrEqual(PH);
    expect(t.x + t.w).toBeLessThanOrEqual(PW);
    expect(maxCap({ shape: 'round', w: FSH.round.w, h: FSH.round.h })).toBeGreaterThanOrEqual(FSH.round.cap);
  });

  it('shows the gateway orders and this ticket on their tables', () => {
    const t = { ...addProduct(emptyTill(), espresso), tableId: 't2' };
    const occ = occupancy({ orders: [order()], till: t, catalog, operator: null });
    expect(occ.get('t4')?.cur).toBe(false);
    expect(occ.get('t2')?.cur).toBe(true);
    expect(occupancy({ orders: [order({ status: 'paid' })], till: emptyTill(), catalog, operator: null }).size).toBe(0);
  });
});

describe('search', () => {
  it('ignores accents and case', () => {
    expect(searchProducts([espresso, creme], 'creme').map((p) => p.id)).toEqual(['p-crm']);
    const row = { no: 12, table: 4, mode: 'dine_in', cust: '', server: 'Sami', space: 'Salle', lines: [{ name: 'Café express' }] } as unknown as OdOrder;
    expect(odMatch(row, 'cafe')).toBe(true);
    expect(odMatch(row, '12')).toBe(true);
    expect(odMatch(row, 'table 4')).toBe(true);
    expect(odMatch(row, 'thé')).toBe(false);
  });
});
