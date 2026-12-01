import type { Category, Product } from './api';

/** Pure helpers of the Products module (unit-tested). */

/** Minor units → "2,500" (French decimal comma, the currency's decimals). */
export function formatPrice(minor: number, decimals: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const factor = 10 ** decimals;
  const whole = Math.floor(abs / factor).toLocaleString('fr-FR').replace(/ | /g, ' ');
  if (decimals === 0) return sign + whole;
  return `${sign}${whole},${String(abs % factor).padStart(decimals, '0')}`;
}

/** "2,5" / "2.500" / "2" → minor units, or null when not a valid non-negative price with at most `decimals` decimals. */
export function parsePrice(text: string, decimals: number): number | null {
  const t = text.trim().replace(/\s/g, '').replace(',', '.');
  const re = decimals > 0 ? new RegExp(`^\\d{1,7}(\\.\\d{1,${decimals}})?$`) : /^\d{1,9}$/;
  if (!re.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return Number(whole) * 10 ** decimals + Number(frac.padEnd(decimals, '0') || '0');
}

export interface ProductGroup {
  category: Category;
  products: Product[];
}

/** Active products grouped by active category (category order, then product order, then name). */
export function groupProducts(categories: readonly Category[], products: readonly Product[], query: string, categoryId: string | null): ProductGroup[] {
  const q = normalize(query);
  return [...categories]
    .filter((c) => c.status === 'active' && (categoryId === null || c.id === categoryId))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'fr'))
    .map((category) => ({
      category,
      products: products
        .filter((p) => p.status === 'active' && p.categoryId === category.id && (q === '' || normalize(p.name).includes(q) || normalize(p.sku ?? '').includes(q)))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'fr')),
    }))
    .filter((g) => g.products.length > 0);
}

export function archivedProducts(products: readonly Product[], query: string): Product[] {
  const q = normalize(query);
  return products.filter((p) => p.status === 'archived' && (q === '' || normalize(p.name).includes(q))).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/** Accent- and case-insensitive search key. */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

export function letterOf(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase();
}

export const DESTINATIONS: { id: 'cuisine' | 'bar' | 'comptoir'; label: string }[] = [
  { id: 'cuisine', label: 'Cuisine' },
  { id: 'bar', label: 'Bar' },
  { id: 'comptoir', label: 'Comptoir' },
];
