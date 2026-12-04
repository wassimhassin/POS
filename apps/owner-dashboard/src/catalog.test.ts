import { describe, expect, it } from 'vitest';
import type { Category, Product } from './api';
import { archivedProducts, formatPrice, groupProducts, letterOf, normalize, parsePrice } from './catalog';

const cat = (id: string, name: string, sortOrder: number, status: Category['status'] = 'active'): Category => ({
  id, name, sortOrder, status, version: 1, activeProducts: 0,
});
const prod = (id: string, categoryId: string, name: string, extra: Partial<Product> = {}): Product => ({
  id, categoryId, name, description: null, sku: null, priceMinor: 2500, currency: 'TND', destination: 'bar', sortOrder: 0, version: 1,
  status: 'active', updatedAt: null, available: true, qrEnabled: false, ...extra,
});

describe('prices', () => {
  it('formats minor units with a French decimal comma', () => {
    expect(formatPrice(2500, 3)).toBe('2,500');
    expect(formatPrice(28000, 3)).toBe('28,000');
    expect(formatPrice(1234567, 3)).toBe('1 234,567');
    expect(formatPrice(250, 2)).toBe('2,50');
    expect(formatPrice(5, 0)).toBe('5');
  });

  it('parses typed prices strictly', () => {
    expect(parsePrice('2,5', 3)).toBe(2500);
    expect(parsePrice('2.500', 3)).toBe(2500);
    expect(parsePrice(' 28 ', 3)).toBe(28000);
    expect(parsePrice('0,001', 3)).toBe(1);
    expect(parsePrice('2,5001', 3)).toBeNull();
    expect(parsePrice('-1', 3)).toBeNull();
    expect(parsePrice('abc', 3)).toBeNull();
    expect(parsePrice('', 3)).toBeNull();
    expect(parsePrice('12', 0)).toBe(12);
  });
});

describe('grouping', () => {
  const categories = [cat('c2', 'Plats', 1), cat('c1', 'Boissons chaudes', 0), cat('c3', 'Ancienne', 2, 'archived')];
  const products = [
    prod('p1', 'c1', 'Café express', { sortOrder: 1 }),
    prod('p2', 'c1', 'Thé à la menthe', { sortOrder: 0 }),
    prod('p3', 'c2', 'Couscous à l’agneau'),
    prod('p4', 'c2', 'Brik', { status: 'archived' }),
    prod('p5', 'c3', 'Oublié'),
  ];

  it('groups active products by active category in order', () => {
    const groups = groupProducts(categories, products, '', null);
    expect(groups.map((g) => g.category.name)).toEqual(['Boissons chaudes', 'Plats']);
    expect(groups[0]!.products.map((p) => p.name)).toEqual(['Thé à la menthe', 'Café express']);
    expect(groups[1]!.products.map((p) => p.id)).toEqual(['p3']);
  });

  it('searches without accents or case and filters by category', () => {
    expect(groupProducts(categories, products, 'CAFE', null).flatMap((g) => g.products.map((p) => p.id))).toEqual(['p1']);
    expect(groupProducts(categories, products, '', 'c2').map((g) => g.category.id)).toEqual(['c2']);
    expect(archivedProducts(products, '').map((p) => p.id)).toEqual(['p4']);
    expect(normalize('Thé')).toBe('the');
    expect(letterOf(' café')).toBe('C');
  });
});
