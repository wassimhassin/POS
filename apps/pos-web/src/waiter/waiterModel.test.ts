import { describe, expect, it } from 'vitest';
import type { FloorLayout, Product, SharedOrder } from '../bridge/contracts';
import { addProduct, rebase } from '../pos/posModel';
import { draftKey, followed, formatCode, freeze, keep, newDraft, newlyReady, parseDrafts, placeOf, prepOf, putDraft, readyKeys, tableCards } from './waiterModel';

const pizza: Product = { id: 'p1', sku: 'PZ', name: 'Pizza', category: 'Plats', priceMinor: 14000, currency: 'TND', stationId: 'kitchen' };
const tea: Product = { id: 'p2', sku: 'TH', name: 'Thé', category: 'Boissons', priceMinor: 3000, currency: 'TND', stationId: 'bar' };

function order(over: Partial<SharedOrder> = {}): SharedOrder {
  return {
    id: 'o1',
    number: 12,
    label: null,
    status: 'submitted',
    version: 3,
    lines: [{ productId: 'p1', name: 'Pizza', unitPriceMinor: 14000, quantity: 1, lineTotalMinor: 14000, stationId: 'kitchen', sentQuantity: 1 }],
    itemCount: 1,
    totalMinor: 14000,
    currency: 'TND',
    createdByName: 'Tél',
    updatedByName: 'Tél',
    createdAt: '2026-12-04T10:00:00Z',
    updatedAt: '2026-12-04T10:00:00Z',
    submittedAt: '2026-12-04T10:00:00Z',
    submittedByName: 'Tél',
    mode: 'dine_in',
    tableId: 't4',
    tableNumber: 4,
    covers: 2,
    prep: [{ stationId: 'kitchen', status: 'preparing', items: 1, sentAt: '2026-12-04T10:00:00Z', readyAt: null, servedAt: null }],
    ...over,
  };
}

const floor: FloorLayout = {
  revision: 1,
  spaces: [{ id: 's', name: 'Salle' }],
  tables: [
    { id: 't4', number: 4, spaceId: 's', shape: 'square', x: 0, y: 0, w: 100, h: 100, capacity: 4 },
    { id: 't2', number: 2, spaceId: 's', shape: 'round', x: 0, y: 0, w: 84, h: 84, capacity: 2 },
    { id: 't7', number: 7, spaceId: 's', shape: 'rect', x: 0, y: 0, w: 184, h: 96, capacity: 6 },
  ],
};

describe('waiter drafts', () => {
  it('keys a new table ticket by table and an existing one by order', () => {
    expect(draftKey({ orderId: null, mode: 'dine_in', tableId: 't4' }, 'x')).toBe('table:t4');
    expect(draftKey({ orderId: null, mode: 'takeaway', tableId: null }, 'abc')).toBe('new:abc');
    expect(draftKey({ orderId: 'o1', mode: 'dine_in', tableId: 't4' }, 'x')).toBe('o1');
  });

  it('freezes a submission with its operation id and the till request', () => {
    const d = newDraft('dine_in', 't4', 2, 'l');
    const filled = { ...d, till: addProduct(d.till, pizza, 2) };
    const f = freeze(filled, true, 'op-1');
    expect(f.pending).toMatchObject({ operationId: 'op-1', orderId: null, expectedVersion: null, mode: 'dine_in', tableId: 't4', covers: 2, send: true, approvalToken: null });
    expect(f.pending!.lines).toEqual([{ productId: 'p1', quantity: 2, note: null }]);
    expect(keep(f)).toBe(true);
  });

  it('keeps only drafts with something to keep, newest first, and survives a round trip through storage', () => {
    const a = { ...newDraft('dine_in', 't4', 2, 'a'), till: addProduct(newDraft('dine_in', 't4', 2, 'a').till, pizza) };
    const b = freeze({ ...newDraft('takeaway', null, 1, 'b'), till: addProduct(newDraft('takeaway', null, 1, 'b').till, tea) }, true, 'op-b');
    const clean = newDraft('dine_in', 't2', 2, 'c');
    let list = putDraft([], a);
    list = putDraft(list, b);
    list = putDraft(list, clean);
    expect(list.map((d) => d.key)).toEqual([b.key, a.key]);
    const back = parseDrafts(JSON.stringify(list));
    expect(back).toHaveLength(2);
    expect(back[0]!.pending!.operationId).toBe('op-b');
    expect(back[1]!.till.lines[0]!.productId).toBe('p1');
  });

  it('rejects malformed storage and invalid pending lines', () => {
    expect(parseDrafts('nope')).toEqual([]);
    expect(parseDrafts('{"a":1}')).toEqual([]);
    const d = freeze({ ...newDraft('takeaway', null, 1, 'z'), till: addProduct(newDraft('takeaway', null, 1, 'z').till, tea) }, false, 'op');
    const bad = JSON.parse(JSON.stringify(d)) as { pending: { lines: { quantity: number }[] } };
    bad.pending.lines[0]!.quantity = 1000;
    const [p] = parseDrafts(JSON.stringify([bad]));
    expect(p!.pending).toBeNull();
    expect(p!.till.lines).toHaveLength(1);
  });

  it('merges a table draft onto the order another till opened meanwhile (the conflict path)', () => {
    const d = newDraft('dine_in', 't4', 2, 'l');
    const mine = addProduct(addProduct(d.till, tea), tea);
    const merged = rebase(mine, order());
    expect(merged.orderId).toBe('o1');
    expect(merged.lines.find((l) => l.productId === 'p1')!.quantity).toBe(1);
    expect(merged.lines.find((l) => l.productId === 'p2')!.quantity).toBe(2);
    expect(merged.dirty).toBe(true);
  });
});

describe('waiter live state', () => {
  it('shows each table with its state: bill beats ready beats occupied', () => {
    const cards = tableCards(floor, [order(), order({ id: 'o2', tableId: 't7', tableNumber: 7, billRequestedAt: '2026-12-04T10:30:00Z' })], [newDraft('dine_in', 't2', 2, 'x')].map((d) => ({ ...d, till: addProduct(d.till, tea) })));
    expect(cards.map((c) => [c.number, c.state, c.draft])).toEqual([
      [2, 'free', true],
      [4, 'busy', false],
      [7, 'bill', false],
    ]);
    const ready = tableCards(floor, [order({ prep: [{ stationId: 'kitchen', status: 'ready', items: 1, sentAt: 'x', readyAt: 'y', servedAt: null }] })], []);
    expect(ready.find((c) => c.number === 4)!.state).toBe('ready');
    expect(tableCards(floor, [order({ status: 'paid' })], []).every((c) => c.state === 'free')).toBe(true);
  });

  it('takes the least advanced station and ignores cancelled ones', () => {
    expect(prepOf(order({ prep: [] }))).toBeNull();
    expect(
      prepOf(
        order({
          prep: [
            { stationId: 'kitchen', status: 'ready', items: 1, sentAt: 'a', readyAt: 'b', servedAt: null },
            { stationId: 'bar', status: 'preparing', items: 1, sentAt: 'a', readyAt: null, servedAt: null },
            { stationId: 'counter', status: 'cancelled', items: 1, sentAt: 'a', readyAt: null, servedAt: null },
          ],
        }),
      ),
    ).toBe('preparing');
  });

  it('notifies each station once when it becomes ready, and again for a later round', () => {
    const ready = order({ prep: [{ stationId: 'bar', status: 'ready', items: 1, sentAt: 'a', readyAt: '10:05', servedAt: null }] });
    expect(newlyReady(new Set(), [ready])).toEqual([{ orderId: 'o1', station: 'bar' }]);
    const seen = new Set(readyKeys([ready]));
    expect(newlyReady(seen, [ready])).toEqual([]);
    const later = order({ prep: [{ stationId: 'bar', status: 'ready', items: 2, sentAt: 'b', readyAt: '10:20', servedAt: null }] });
    expect(newlyReady(seen, [later])).toHaveLength(1);
    expect(newlyReady(new Set(), [order({ status: 'paid', prep: ready.prep })])).toEqual([]);
  });

  it('follows sent orders, ready first, and drops served ones', () => {
    const a = order({ id: 'a', lastSentAt: '2026-12-04T10:00:00Z' });
    const b = order({ id: 'b', lastSentAt: '2026-12-04T10:10:00Z', prep: [{ stationId: 'bar', status: 'ready', items: 1, sentAt: 'x', readyAt: 'y', servedAt: null }] });
    const c = order({ id: 'c', prep: [{ stationId: 'bar', status: 'served', items: 1, sentAt: 'x', readyAt: 'y', servedAt: 'z' }] });
    const d = order({ id: 'd', prep: [] });
    expect(followed([a, b, c, d]).map((o) => o.id)).toEqual(['b', 'a']);
  });

  it('names places and formats pairing codes', () => {
    expect(placeOf(order())).toBe('Table 4');
    expect(placeOf(order({ mode: 'takeaway', customerName: 'Sami' }))).toBe('À emporter · Sami');
    expect(placeOf(order({ mode: 'counter' }))).toBe('Comptoir');
    expect(formatCode('7kq2xm4d')).toBe('7KQ2-XM4D');
    expect(formatCode('7k-q')).toBe('7KQ');
  });
});
