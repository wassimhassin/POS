import { describe, expect, it } from 'vitest';
import type { QrMenu, QrOrderInfo } from './qrApi';
import { addToCart, cartTotals, emptyCart, MAX_QTY, pruneCart, setCartLine, statusText, stepOf, toRequest } from './qrModel';

const menu: QrMenu = {
  currency: 'TND',
  categories: [{ id: 'c1', name: 'Plats' }],
  products: [
    { id: 'p1', categoryId: 'c1', name: 'Pizza', description: null, priceMinor: 14000 },
    { id: 'p2', categoryId: 'c1', name: 'Salade', description: null, priceMinor: 9500 },
  ],
};

describe('customer QR cart', () => {
  it('adds, steps and caps quantities', () => {
    let c = addToCart(emptyCart(), 'p1');
    c = addToCart(c, 'p1');
    c = addToCart(c, 'p2');
    expect(c.lines).toEqual([
      { productId: 'p1', quantity: 2, note: '' },
      { productId: 'p2', quantity: 1, note: '' },
    ]);
    c = setCartLine(c, 'p1', 99);
    expect(c.lines[0]!.quantity).toBe(MAX_QTY);
    expect(addToCart(c, 'p1')).toBe(c);
    c = setCartLine(c, 'p2', 0);
    expect(c.lines.map((l) => l.productId)).toEqual(['p1']);
  });

  it('totals from the menu prices and ignores products no longer offered', () => {
    const c = setCartLine(setCartLine(emptyCart(), 'p1', 2), 'gone', 3);
    expect(cartTotals(c, menu)).toEqual({ total: 28000, items: 2 });
    const pruned = pruneCart(c, menu);
    expect(pruned.removed).toEqual(['gone']);
    expect(pruned.cart.lines.map((l) => l.productId)).toEqual(['p1']);
  });

  it('builds the request: trimmed name and notes, empty ones as null', () => {
    const c = { lines: [{ productId: 'p1', quantity: 1, note: '  sans oignons ' }, { productId: 'p2', quantity: 2, note: '   ' }], name: '  Nour ' };
    expect(toRequest(c, 'op')).toEqual({
      operationId: 'op',
      customerName: 'Nour',
      lines: [
        { productId: 'p1', quantity: 1, note: 'sans oignons' },
        { productId: 'p2', quantity: 2, note: null },
      ],
    });
    expect(toRequest({ ...c, name: ' ' }, 'op').customerName).toBeNull();
  });
});

describe('customer QR statuses', () => {
  const order = (status: QrOrderInfo['status'], extra: Partial<QrOrderInfo> = {}): QrOrderInfo => ({
    id: 'o', operationId: 'op', status, reason: null, orderNumber: null, lines: [], totalMinor: 0, currency: 'TND', customerName: null,
    submittedAt: '', updatedAt: '', ...extra,
  });

  it('maps statuses to progress steps', () => {
    expect(stepOf('sent')).toBe(0);
    expect(stepOf('received')).toBe(1);
    expect(stepOf('ready')).toBe(4);
    expect(stepOf('served')).toBe(4);
    expect(stepOf('rejected')).toBe(-1);
    expect(stepOf('expired')).toBe(-1);
  });

  it('never claims an order was accepted before the restaurant said so', () => {
    expect(statusText(order('sent'))).not.toMatch(/accept/i);
    expect(statusText(order('received'))).toMatch(/valider/);
    expect(statusText(order('accepted', { orderNumber: 7 }))).toContain('n° 007');
    expect(statusText(order('rejected', { reason: 'Produit indisponible' }))).toContain('Produit indisponible');
    expect(statusText(order('expired'))).toMatch(/pas reçue/);
  });
});
