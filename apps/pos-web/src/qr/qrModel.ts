import type { QrMenu, QrOrderInfo, QrOrderRequest, QrOrderStatus, QrSessionInfo } from './qrApi';

/**
 * Phase 2.4F (doc 27): the customer QR page's pure logic (cart, statuses, the pending submission kept across
 * interruptions). Prices shown come from the cloud menu; the restaurant confirms (its tills' prices apply).
 */

export const MAX_LINES = 30;
export const MAX_QTY = 20;
export const MAX_NOTE = 80;
export const MAX_NAME = 40;

export interface CartLine {
  productId: string;
  quantity: number;
  note: string;
}

export interface Cart {
  lines: CartLine[];
  name: string;
}

export const emptyCart = (): Cart => ({ lines: [], name: '' });

export function addToCart(c: Cart, productId: string): Cart {
  const l = c.lines.find((x) => x.productId === productId);
  if (l) return l.quantity >= MAX_QTY ? c : { ...c, lines: c.lines.map((x) => (x === l ? { ...x, quantity: x.quantity + 1 } : x)) };
  if (c.lines.length >= MAX_LINES) return c;
  return { ...c, lines: [...c.lines, { productId, quantity: 1, note: '' }] };
}

/** Sets a line (quantity 0 removes it); the note is trimmed to the limit. */
export function setCartLine(c: Cart, productId: string, quantity: number, note?: string): Cart {
  const q = Math.max(0, Math.min(MAX_QTY, Math.round(quantity)));
  const exists = c.lines.some((x) => x.productId === productId);
  if (q === 0) return { ...c, lines: c.lines.filter((x) => x.productId !== productId) };
  if (!exists) return c.lines.length >= MAX_LINES ? c : { ...c, lines: [...c.lines, { productId, quantity: q, note: (note ?? '').slice(0, MAX_NOTE) }] };
  return { ...c, lines: c.lines.map((x) => (x.productId === productId ? { ...x, quantity: q, note: note === undefined ? x.note : note.slice(0, MAX_NOTE) } : x)) };
}

/** Drops lines whose product left the menu (sold out, removed from QR); returns their names. */
export function pruneCart(c: Cart, menu: QrMenu): { cart: Cart; removed: string[] } {
  const ids = new Set(menu.products.map((p) => p.id));
  const removed = c.lines.filter((l) => !ids.has(l.productId)).map((l) => l.productId);
  return removed.length ? { cart: { ...c, lines: c.lines.filter((l) => ids.has(l.productId)) }, removed } : { cart: c, removed };
}

export function cartTotals(c: Cart, menu: QrMenu | null) {
  let total = 0;
  let items = 0;
  for (const l of c.lines) {
    const p = menu?.products.find((x) => x.id === l.productId);
    if (!p) continue;
    total += p.priceMinor * l.quantity;
    items += l.quantity;
  }
  return { total, items };
}

export function toRequest(c: Cart, operationId: string): QrOrderRequest {
  return {
    operationId,
    customerName: c.name.trim() ? c.name.trim().slice(0, MAX_NAME) : null,
    lines: c.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, note: l.note.trim() ? l.note.trim().slice(0, MAX_NOTE) : null })),
  };
}

export const STATUS_LABEL: Record<QrOrderStatus, string> = {
  sent: 'Envoyée',
  received: 'En attente de validation',
  accepted: 'Acceptée',
  preparing: 'En préparation',
  ready: 'Prête',
  served: 'Servie',
  rejected: 'Refusée',
  cancelled: 'Annulée',
  expired: 'Non reçue',
};

export const STATUS_TONE: Record<QrOrderStatus, 'ok' | 'accent' | 'muted' | 'danger'> = {
  sent: 'muted',
  received: 'accent',
  accepted: 'accent',
  preparing: 'accent',
  ready: 'ok',
  served: 'muted',
  rejected: 'danger',
  cancelled: 'muted',
  expired: 'danger',
};

/** The progress steps shown to the customer; -1 for an order that ended without being served. */
export const STEPS: [QrOrderStatus, string][] = [
  ['received', 'Reçue'],
  ['accepted', 'Acceptée'],
  ['preparing', 'En préparation'],
  ['ready', 'Prête'],
];

export function stepOf(s: QrOrderStatus): number {
  if (s === 'rejected' || s === 'cancelled' || s === 'expired') return -1;
  if (s === 'sent') return 0;
  if (s === 'served') return STEPS.length;
  return STEPS.findIndex(([k]) => k === s) + 1;
}

export function statusText(o: QrOrderInfo): string {
  switch (o.status) {
    case 'sent':
      return 'Transmise · en attente de réception par le restaurant.';
    case 'received':
      return 'Reçue par le restaurant · un membre de l’équipe va la valider.';
    case 'accepted':
      return `Acceptée${o.orderNumber ? ` · commande n° ${String(o.orderNumber).padStart(3, '0')}` : ''} · transmise en préparation.`;
    case 'preparing':
      return 'En préparation.';
    case 'ready':
      return 'Prête · elle arrive à votre table.';
    case 'served':
      return 'Servie · bon appétit !';
    case 'rejected':
      return `Refusée par le restaurant${o.reason ? ` · ${o.reason}` : ''}. Rien ne vous sera facturé pour cette commande.`;
    case 'cancelled':
      return 'Annulée par le restaurant.';
    case 'expired':
      return 'Le restaurant ne l’a pas reçue : rien n’a été préparé. Commandez à nouveau ou demandez à un serveur.';
  }
}

export function unavailableText(s: QrSessionInfo): string {
  switch (s.unavailable) {
    case 'disabled':
      return 'La commande en ligne n’est pas ouverte pour le moment · consultez la carte et commandez auprès d’un serveur.';
    case 'table_unknown':
      return 'Cette table n’est plus reconnue · demandez à un serveur.';
    default:
      return 'Le restaurant ne peut pas recevoir de commande en ligne pour l’instant · rien ne sera envoyé. Réessayez dans un moment ou demandez à un serveur.';
  }
}

export const placeOf = (s: QrSessionInfo) => `Table ${s.tableNumber ?? '—'}${s.spaceName ? ` · ${s.spaceName}` : ''}`;

// ------------------------------------------------------------------ local persistence (this phone only)

const CART_KEY = 'pos-qr-cart';
const PENDING_KEY = 'pos-qr-pending';

/** A submission sent but not answered yet: resent unchanged (same operation id) until the cloud answers. */
export interface Pending {
  request: QrOrderRequest;
  at: number;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // private mode / quota: the page still works, without surviving a reload
  }
}

export function loadCart(): Cart {
  const c = read<Cart>(CART_KEY);
  return c && Array.isArray(c.lines) ? { lines: c.lines.filter((l) => l && typeof l.productId === 'string' && l.quantity > 0).slice(0, MAX_LINES), name: typeof c.name === 'string' ? c.name : '' } : emptyCart();
}

export const saveCart = (c: Cart) => write(CART_KEY, c.lines.length || c.name ? c : null);
export const loadPending = () => read<Pending>(PENDING_KEY);
export const savePending = (p: Pending | null) => write(PENDING_KEY, p);
