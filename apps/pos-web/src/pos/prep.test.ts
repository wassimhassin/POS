import { describe, expect, it } from 'vitest';
import type { Product, SharedOrder } from '../bridge/contracts';
import { correctLine, emptyTill, MAX_NOTE, rebase, saveRequest, setLine, tillFromOrder } from './posModel';
import { prepOf } from './posVm';
import { formOf, joinNote, noteSet, splitNote, validateForm } from './settingsVm';

const pizza: Product = { id: 'p1', sku: 'P1', name: 'Pizza', category: 'Plats', priceMinor: 14000, currency: 'TND', stationId: 'kitchen' };
const order = (p: Partial<SharedOrder> = {}): SharedOrder =>
  ({
    id: 'o1',
    number: 12,
    status: 'submitted',
    version: 3,
    lines: [{ productId: 'p1', name: 'Pizza', unitPriceMinor: 14000, quantity: 2, lineTotalMinor: 28000, stationId: 'kitchen', sentQuantity: 2, note: 'Sans oignon' }],
    createdAt: '2026-12-04T12:00:00Z',
    ...p,
  }) as SharedOrder;

describe('notes and corrections on the till (Phase 2.4D)', () => {
  it('keeps notes through the gateway round trip and sends them trimmed', () => {
    const t = tillFromOrder(order());
    expect(t.lines[0]!.note).toBe('Sans oignon');
    const n = setLine(t, pizza, 3, '  Sans oignon,   bien cuit ')!;
    expect(saveRequest(n, true).lines).toEqual([{ productId: 'p1', quantity: 3, note: 'Sans oignon, bien cuit' }]);
    expect(setLine(t, pizza, 1, '')).toBeNull(); // below what was sent: a correction, not an edit
    expect(setLine(emptyTill(), pizza, 1, 'x'.repeat(200))!.lines[0]!.note).toHaveLength(MAX_NOTE);
  });

  it('keeps this till’s note edit when another till changed the order', () => {
    const t = setLine(tillFromOrder(order()), pizza, 2, 'Sauce à part')!;
    const r = rebase(t, order({ version: 4 }));
    expect(r.lines[0]!.note).toBe('Sauce à part');
    expect(r.dirty).toBe(true);
  });

  it('a correction only takes back sent units and carries the approval with the send', () => {
    const t = tillFromOrder(order());
    expect(correctLine(t, 'p1', 2)).toBeNull();
    const c = correctLine(t, 'p1', 1)!;
    expect(saveRequest(c, true, 'tok').lines[0]!.quantity).toBe(1);
    expect(saveRequest(c, true, 'tok').approvalToken).toBe('tok');
    expect(saveRequest(correctLine(t, 'p1', 0)!, true).lines).toEqual([]); // gone: the gateway reads it as 0
  });

  it('the order’s step is its least advanced station', () => {
    const st = (stationId: string, status: 'todo' | 'preparing' | 'ready' | 'served' | 'cancelled') => ({ stationId, status, items: 1, sentAt: '', readyAt: null, servedAt: null });
    expect(prepOf(order({ prep: [st('kitchen', 'ready'), st('bar', 'served')] }))).toBe('ready');
    expect(prepOf(order({ prep: [st('kitchen', 'cancelled'), st('bar', 'served')] }))).toBe('served');
    expect(prepOf(order({ prep: [] }))).toBeNull();
  });
});

describe('printer form (Phase 2.4D)', () => {
  it('validates like the approved design, per connection', () => {
    const f = { ...formOf(null), name: 'Cuisine', dests: ['kitchen' as const], addr: '192.168.1.40', port: '9100' };
    expect(validateForm(f, [])).toEqual({});
    expect(validateForm({ ...f, addr: '192.168.1.400' }, []).addr).toBeTruthy();
    expect(validateForm({ ...f, port: '0' }, []).port).toBeTruthy();
    expect(validateForm({ ...f, dests: [] }, []).dests).toBeTruthy();
    expect(validateForm({ ...f, conn: 'usb', addr: 'USB001' }, [])).toEqual({});
    expect(validateForm({ ...f, conn: 'bt', addr: '00:1B:7F:3A:22:C1' }, [])).toEqual({});
    expect(validateForm({ ...f, conn: 'bt', addr: 'nope' }, []).addr).toBeTruthy();
    const other = { id: 'x', name: 'cuisine' } as never;
    expect(validateForm(f, [other]).name).toBe('Une imprimante porte déjà ce nom');
  });

  it('splits saved notes back into the design’s chips and free text', () => {
    const chips = noteSet('Plats');
    expect(splitNote('Sans oignon, bien cuit', chips)).toEqual({ chips: ['Sans oignon'], text: 'bien cuit' });
    expect(joinNote(['Sans oignon'], ' bien cuit ')).toBe('Sans oignon, bien cuit');
    expect(noteSet('Cafés')).toContain('Bien chaud');
  });
});
