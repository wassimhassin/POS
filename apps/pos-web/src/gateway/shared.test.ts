import { describe, expect, it } from 'vitest';
import type { GatewayStatus, SharedOrder } from '../bridge/contracts';
import { awaitingPayment, canMutate, isPayable, openOrders, orderTitle, presentStatus, recentSubmitted } from './shared';

const status = (state: GatewayStatus['state'], extra: Partial<GatewayStatus> = {}): GatewayStatus => ({
  state,
  terminalId: 't1',
  terminalName: 'Caisse A',
  branchName: 'Centre',
  gatewayUrl: 'https://10.0.0.2:7443/',
  lastError: null,
  since: '2026-11-18T10:00:00Z',
  pendingOperations: 0,
  ...extra,
});

const order = (number: number, state: SharedOrder['status'], label: string | null = null): SharedOrder => ({
  id: `o${number}`,
  number,
  label,
  status: state,
  version: 1,
  lines: [],
  itemCount: 0,
  totalMinor: 0,
  currency: 'TND',
  createdByName: 'Caisse A',
  updatedByName: 'Caisse A',
  createdAt: '',
  updatedAt: '',
  submittedAt: null,
  submittedByName: null,
});

describe('gateway presentation', () => {
  it('only allows shared changes while connected (fail closed)', () => {
    expect(canMutate(status('connected'))).toBe(true);
    for (const s of ['connecting', 'offline', 'not_configured'] as const) expect(canMutate(status(s))).toBe(false);
    expect(canMutate(null)).toBe(false);
  });

  it('explains the offline state and that shared orders are blocked', () => {
    const p = presentStatus(status('offline', { lastError: 'Passerelle injoignable.' }));
    expect(p.tone).toBe('danger');
    expect(p.detail).toContain('Passerelle injoignable.');
    expect(p.detail).toContain('bloquées');
  });

  it('separates open, awaiting payment and settled orders (2.4A)', () => {
    const due = (o: SharedOrder): SharedOrder => ({ ...o, totalMinor: 5000, dueMinor: 5000 });
    const all = [due(order(3, 'submitted')), order(2, 'open'), order(1, 'open'), order(4, 'paid'), order(5, 'cancelled')];
    expect(openOrders(all).map((o) => o.number)).toEqual([1, 2]);
    expect(awaitingPayment(all).map((o) => o.number)).toEqual([3]);
    expect(recentSubmitted(all).map((o) => o.number)).toEqual([5, 4]);
  });

  it('only offers to pay orders with lines and something due', () => {
    const line = { productId: 'p', name: 'Café', unitPriceMinor: 2500, quantity: 2, lineTotalMinor: 5000, stationId: null };
    const o = { ...order(1, 'submitted'), lines: [line], totalMinor: 5000 };
    expect(isPayable({ ...o, dueMinor: 5000 })).toBe(true);
    expect(isPayable({ ...o, dueMinor: 0 })).toBe(false);
    expect(isPayable({ ...o, status: 'cancelled', dueMinor: 5000 })).toBe(false);
    expect(isPayable({ ...o, lines: [] })).toBe(false);
  });

  it('titles orders with their label', () => {
    expect(orderTitle(order(7, 'open', 'Table 4'))).toBe('Commande n°7 · Table 4');
    expect(orderTitle(order(7, 'open'))).toBe('Commande n°7');
  });
});
