import { describe, expect, it } from 'vitest';
import type { OrderPayment, SharedOrder } from '../bridge/contracts';
import {
  allocationFor,
  cashQuick,
  discCalc,
  discountLabel,
  fmt,
  itemsAmount,
  parseRecv,
  payCalc,
  payEdit,
  payEqual,
  payParts,
  payTarget,
  splitLocked,
} from './checkoutMath';

const line = (productId: string, unit: number, quantity: number) => ({ productId, name: productId, unitPriceMinor: unit, quantity, lineTotalMinor: unit * quantity, stationId: null });

const base = (extra: Partial<SharedOrder> = {}): SharedOrder => {
  const lines = [line('cafe', 2500, 2), line('jus', 4000, 1), line('crepe', 6500, 1)];
  const total = lines.reduce((a, l) => a + l.lineTotalMinor, 0);
  return {
    id: 'o1',
    number: 1,
    label: null,
    status: 'open',
    version: 1,
    lines,
    itemCount: 4,
    totalMinor: total,
    currency: 'TND',
    createdByName: 'Caisse A',
    updatedByName: 'Caisse A',
    createdAt: '',
    updatedAt: '',
    submittedAt: null,
    submittedByName: null,
    discountMinor: 0,
    netMinor: total,
    paidMinor: 0,
    refundedMinor: 0,
    dueMinor: total,
    ...extra,
  };
};

const payment = (seq: number, amount: number, extra: Partial<OrderPayment> = {}): OrderPayment => ({
  id: `p${seq}`,
  seq,
  method: 'cash',
  amountMinor: amount,
  tenderedMinor: amount,
  changeMinor: 0,
  allocation: null,
  partIndex: null,
  partCount: null,
  items: null,
  label: null,
  operatorName: null,
  terminalName: 'Caisse A',
  at: '2026-12-02T10:00:00Z',
  ...extra,
});

describe('checkout arithmetic (design port, integer millimes)', () => {
  it('formats and parses amounts exactly', () => {
    expect(fmt(15500)).toBe('15,500');
    expect(fmt(7)).toBe('0,007');
    expect(fmt(-1250)).toBe('-1,250');
    expect(parseRecv('12,5')).toBe(12500);
    expect(parseRecv('0,001')).toBe(1);
    expect(parseRecv('')).toBe(0);
  });

  it('edits the keypad entry like the design (5 digits, 3 decimals)', () => {
    let v = '';
    for (const k of ['0', '1', '2', ',', '5', '0', '0', '9']) v = payEdit(v, k);
    expect(v).toBe('12,500');
    expect(payEdit('99999', '1')).toBe('99999');
    expect(payEdit('', ',')).toBe('0,');
    expect(payEdit('12', '⌫')).toBe('1');
    expect(payEdit('12', 'C')).toBe('');
  });

  it('splits into parts that add up to the millime', () => {
    const parts = payParts(15500, 3);
    expect(parts).toEqual([5167, 5167, 5166]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(15500);
  });

  it('keeps the equal-split plan fixed and lets the last unpaid part absorb the remainder', () => {
    const o = base({ splitParts: 3, splitBaseMinor: 15500, paidMinor: 5167, dueMinor: 10333, payments: [payment(1, 5167, { allocation: 'part', partIndex: 0, partCount: 3 })] });
    const eq = payEqual(o, null)!;
    expect(eq.locked).toBe(true);
    expect(eq.paid).toEqual([true, false, false]);
    expect(eq.amts.slice(1)).toEqual([5167, 5166]);
    expect(payTarget(o, { kind: 'part', part: 2, amt: 0, label: '' }, null).amt).toBe(5166);
  });

  it('computes the remaining balance from the gateway figures', () => {
    expect(payCalc(base({ paidMinor: 6000, refundedMinor: 1000, dueMinor: 10500 }))).toEqual({ gross: 15500, disc: 0, net: 15500, paid: 5000, rem: 10500 });
  });

  it('prices selected items with the discount shared out pro rata, the full rest when all are selected', () => {
    const o = base({ discountMinor: 1550, netMinor: 13950, dueMinor: 13950 });
    expect(itemsAmount(o, { cafe: 1 })).toEqual({ amt: 2250, cnt: 1 });
    expect(itemsAmount(o, { cafe: 2, jus: 1, crepe: 1 })).toEqual({ amt: 13950, cnt: 4 });
    expect(itemsAmount(o, {})).toEqual({ amt: 0, cnt: 0 });
  });

  it('locks split modes that would conflict with earlier settlements', () => {
    expect(splitLocked(base({ splitParts: 2 }), 'items')).toBe('Des parts égales ont déjà été réglées');
    expect(splitLocked(base({ payments: [payment(1, 2500, { allocation: 'items', items: [{ productId: 'cafe', units: 1 }] })] }), 'equal')).toBe(
      'Des articles ont déjà été réglés séparément',
    );
    expect(splitLocked(base(), 'custom')).toBeNull();
  });

  it('validates discounts like the design', () => {
    expect(discCalc(15500, 'pct', '10')).toMatchObject({ value: 10000, amt: 1550, err: null });
    expect(discCalc(15500, 'pct', '').err).toBe('Saisissez une remise');
    expect(discCalc(15500, 'pct', '150').err).toBe('Le pourcentage ne peut pas dépasser 100 %');
    expect(discCalc(15500, 'amount', '20').err).toBe('La remise doit rester inférieure au total');
    expect(discCalc(5, 'pct', '1').err).toBe('Remise trop faible pour ce montant');
    expect(discountLabel({ kind: 'pct', value: 12500, reason: 'Fidélité' })).toBe('Remise 12,5 % · Fidélité');
  });

  it('offers the exact amount then round notes for cash', () => {
    expect(cashQuick(15500)).toEqual([15500, 16000, 20000, 50000, 100000]);
    expect(cashQuick(20000)).toEqual([20000, 50000, 100000]);
  });

  it('declares an allocation only when the target is settled exactly', () => {
    const plan = { n: 3, amts: [5167, 5167, 5166], paid: [false, false, false], locked: false };
    expect(allocationFor({ kind: 'part', part: 1, amt: 5167, label: '' }, 5167, plan)).toMatchObject({ allocation: 'part', partIndex: 1, partCount: 3 });
    expect(allocationFor({ kind: 'part', part: 1, amt: 5167, label: '' }, 5000, plan).allocation).toBeNull();
    expect(allocationFor({ kind: 'items', items: { cafe: 1, jus: 0 }, amt: 2500, label: '' }, 2500, null).items).toEqual([{ productId: 'cafe', units: 1 }]);
    expect(allocationFor({ kind: 'all', amt: 15500, label: '' }, 15500, null).allocation).toBeNull();
  });
});
