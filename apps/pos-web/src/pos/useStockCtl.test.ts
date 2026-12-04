import { describe, expect, it } from 'vitest';
import type { StockItemInfo } from '../bridge/contracts';
import { stockTile } from './useStockCtl';

const item = (quantity: number, reserved: number, threshold = 3): StockItemInfo => ({
  productId: 'p', name: 'Croissant', category: 'Viennoiseries', tracked: true, quantity, threshold, unit: 'pièce', reserved, available: Math.max(0, quantity - reserved), status: quantity <= 0 ? 'out' : quantity <= threshold ? 'low' : 'ok', version: 1,
});

describe('order view stock tile (design skTile)', () => {
  it('shows what is left beyond other orders and this ticket', () => {
    // 10 on hand, 4 reserved of which 1 by this saved order, 2 more on the ticket now.
    const t = stockTile(item(10, 4), 2, 1);
    expect(t).toMatchObject({ tracked: true, out: false, low: false, full: false, txt: 'Reste 5', left: 5 });
  });
  it('is full when nothing is left for this ticket, out when none on hand, low at the threshold', () => {
    expect(stockTile(item(3, 1), 2, 0)).toMatchObject({ full: true, low: true, txt: 'Reste 0' });
    expect(stockTile(item(0, 0), 0, 0)).toMatchObject({ out: true });
  });
  it('ignores untracked products', () => {
    expect(stockTile(undefined, 3, 0).tracked).toBe(false);
  });
});
