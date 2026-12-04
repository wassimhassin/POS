import { describe, expect, it } from 'vitest';
import type { PrepTicket } from '../bridge/contracts';
import { clock, delay, elapsedMs, formatCode, laneOf, nextStep, previousStep, sortTickets } from './kdsModel';

const T0 = Date.parse('2026-12-04T12:00:00Z');
const tk = (p: Partial<PrepTicket>): PrepTicket => ({
  id: 't',
  orderId: 'o',
  orderNumber: 42,
  round: 1,
  stationId: 'kitchen',
  kind: 'order',
  status: 'todo',
  version: 1,
  lines: [{ name: 'Pizza', quantity: 2, note: 'Sans oignon' }],
  itemCount: 2,
  mode: 'dine_in',
  tableNumber: 7,
  spaceName: 'Terrasse',
  customerName: null,
  covers: 4,
  operatorName: 'Sami',
  createdAt: new Date(T0).toISOString(),
  startedAt: null,
  readyAt: null,
  servedAt: null,
  orderStatus: 'open',
  ...p,
});

describe('kds model', () => {
  it('times a card until it is ready', () => {
    expect(clock(elapsedMs(tk({}), T0 + 95_000))).toBe('1:35');
    expect(elapsedMs(tk({ status: 'ready', readyAt: new Date(T0 + 60_000).toISOString() }), T0 + 600_000)).toBe(60_000);
    expect(clock(3_725_000)).toBe('1 h 02');
  });

  it('flags delays per station threshold, never on finished cards', () => {
    expect(delay(tk({}), T0 + 9 * 60_000, 15)).toBe('ok');
    expect(delay(tk({}), T0 + 10 * 60_000, 15)).toBe('soon');
    expect(delay(tk({ status: 'preparing' }), T0 + 15 * 60_000, 15)).toBe('late');
    expect(delay(tk({ status: 'ready' }), T0 + 60 * 60_000, 15)).toBe('ok');
    expect(delay(tk({ stationId: 'bar' }), T0 + 6 * 60_000, 6)).toBe('late');
  });

  it('offers the workflow À préparer → En préparation → Prêt → Servi and one step back', () => {
    expect(nextStep(tk({}))?.status).toBe('preparing');
    expect(nextStep(tk({ status: 'preparing' }))?.status).toBe('ready');
    expect(nextStep(tk({ status: 'ready' }))?.status).toBe('served');
    expect(nextStep(tk({ status: 'served' }))).toBeNull();
    expect(previousStep(tk({ status: 'ready' }))).toBe('preparing');
    expect(previousStep(tk({}))).toBeNull();
    // Corrections and cancellations are only acknowledged.
    expect(nextStep(tk({ kind: 'void' }))).toEqual({ status: 'served', label: 'Vu' });
    expect(previousStep(tk({ kind: 'cancel', status: 'served' }))).toBe('todo');
    expect(nextStep(tk({ kind: 'cancel', status: 'served' }))).toBeNull();
  });

  it('puts corrections first, then the oldest active card; finished cards most recent first', () => {
    const a = tk({ id: 'a', createdAt: new Date(T0).toISOString() });
    const b = tk({ id: 'b', createdAt: new Date(T0 + 1000).toISOString() });
    const v = tk({ id: 'v', kind: 'void', createdAt: new Date(T0 + 5000).toISOString() });
    const r = tk({ id: 'r', status: 'ready', readyAt: new Date(T0 + 9000).toISOString() });
    const s1 = tk({ id: 's1', status: 'served', servedAt: new Date(T0 + 1000).toISOString() });
    const s2 = tk({ id: 's2', status: 'served', servedAt: new Date(T0 + 2000).toISOString() });
    expect(sortTickets([s1, r, b, v, a, s2]).map((x) => x.id)).toEqual(['v', 'a', 'b', 'r', 's2', 's1']);
    expect(laneOf(tk({ status: 'cancelled' }))).toBe('done');
  });

  it('formats pairing codes', () => {
    expect(formatCode('7kq2xm4d')).toBe('7KQ2-XM4D');
    expect(formatCode('7KQ2-XM4D-ZZ')).toBe('7KQ2-XM4D');
    expect(formatCode('ab')).toBe('AB');
  });
});
