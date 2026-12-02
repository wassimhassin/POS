import type { OrderPayment, PaymentAllocation, PaymentItem, PaymentMethod, SharedOrder } from '../bridge/contracts';

/**
 * Phase 2.4A (doc 22): the checkout arithmetic of the approved POS design ("Caisse Dar Yasmine": payCalc, payParts,
 * payEqual, payTarget, payEdit, coItemsAmt, coDiscCalc), on integer millimes. The gateway is authoritative: it recomputes
 * and checks every amount with the same rules (Pos.Core CheckoutMath); these functions only display what it will accept.
 */

/** The design's fmt: 3 decimals, comma, no grouping ("12,500"). Exact integer formatting (no floating point). */
export function fmt(m: number): string {
  const v = Math.round(m);
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  return `${sign}${Math.trunc(a / 1000)},${String(a % 1000).padStart(3, '0')}`;
}

/** The design's fmtShort: whole dinars without decimals. */
export function fmtShort(m: number): string {
  return m % 1000 === 0 ? String(m / 1000) : fmt(m);
}

/** The design's parseRecv: "12,5" → 12500 millimes. */
export function parseRecv(v: string): number {
  if (!v) return 0;
  const [a = '', b = ''] = v.split(',');
  return parseInt(a || '0', 10) * 1000 + parseInt((b + '000').slice(0, 3), 10);
}

/** The design's payEdit: keypad entry with up to 5 integer digits and 3 decimals. */
export function payEdit(v: string, k: string): string {
  v = v || '';
  if (k === 'C') return '';
  if (k === '⌫') return v.slice(0, -1);
  if (k === ',') return v.includes(',') ? v : (v || '0') + ',';
  const [a, b] = v.split(',');
  if (b !== undefined) return b.length >= 3 ? v : v + k;
  if ((a || '').length >= 5) return v;
  return (a === '0' ? '' : a || '') + k;
}

/** The design's payParts: n amounts differing by at most 1 millime, adding up exactly. */
export function payParts(amt: number, n: number): number[] {
  const b = Math.floor(amt / n);
  const r = amt - b * n;
  return Array.from({ length: n }, (_, i) => b + (i < r ? 1 : 0));
}

export interface Calc {
  gross: number;
  disc: number;
  net: number;
  paid: number;
  rem: number;
}

/** The design's payCalc, from the gateway's figures. */
export function payCalc(order: SharedOrder): Calc {
  const gross = order.totalMinor;
  const disc = order.discountMinor ?? 0;
  const net = order.netMinor ?? gross - disc;
  const paid = (order.paidMinor ?? 0) - (order.refundedMinor ?? 0);
  const rem = order.dueMinor ?? Math.max(0, net - paid);
  return { gross, disc, net, paid, rem };
}

export interface EqualPlan {
  n: number;
  amts: number[];
  paid: boolean[];
  locked: boolean;
}

/**
 * The design's payEqual. Once a part is paid the gateway holds the plan (splitParts / splitBaseMinor); before that the plan
 * is local (localN) and based on what remains, exactly as the gateway will fix it with the first part paid.
 */
export function payEqual(order: SharedOrder, localN: number | null): EqualPlan | null {
  const { rem } = payCalc(order);
  const locked = order.splitParts != null;
  const n = order.splitParts ?? localN;
  if (!n) return null;
  const base = locked ? (order.splitBaseMinor ?? rem) : rem;
  const paidSet = new Set((order.payments ?? []).filter((p) => p.partIndex != null).map((p) => p.partIndex!));
  const amts = payParts(base, n);
  const unpaid = amts.map((_, i) => i).filter((i) => !paidSet.has(i));
  if (unpaid.length) {
    const others = unpaid.slice(0, -1).reduce((a, i) => a + amts[i]!, 0);
    amts[unpaid[unpaid.length - 1]!] = Math.max(0, rem - others);
  }
  return { n, amts, paid: amts.map((_, i) => paidSet.has(i)), locked };
}

export type Target =
  | { kind: 'all'; amt: number; label: '' }
  | { kind: 'part'; part: number; amt: number; label: string }
  | { kind: 'items'; items: Record<string, number>; amt: number; label: string }
  | { kind: 'custom'; amt: number; label: string };

/** The design's payTarget. */
export function payTarget(order: SharedOrder, target: Target | null, localN: number | null): Target {
  const c = payCalc(order);
  if (!target || target.kind === 'all') return { kind: 'all', amt: c.rem, label: '' };
  if (target.kind === 'part') {
    const eq = payEqual(order, localN);
    return { ...target, amt: eq ? Math.min(eq.amts[target.part] ?? 0, c.rem) : Math.min(target.amt, c.rem) };
  }
  return { ...target, amt: Math.min(target.amt, c.rem) };
}

/** Units already settled per product by "items" payments. */
export function unitsPaid(payments: readonly OrderPayment[] | null | undefined): Record<string, number> {
  const units: Record<string, number> = {};
  for (const p of payments ?? []) for (const it of p.items ?? []) units[it.productId] = (units[it.productId] ?? 0) + it.units;
  return units;
}

/** The design's coItemsAmt: selected units' value with the discount shared out pro rata, or the whole rest when all are selected. */
export function itemsAmount(order: SharedOrder, sel: Record<string, number>): { amt: number; cnt: number } {
  const c = payCalc(order);
  const paid = unitsPaid(order.payments);
  let g = 0;
  let cnt = 0;
  let allLeft = true;
  for (const l of order.lines) {
    const left = l.quantity - (paid[l.productId] ?? 0);
    const q = Math.min(left, sel[l.productId] ?? 0);
    g += l.unitPriceMinor * q;
    cnt += q;
    if (q < left) allLeft = false;
  }
  if (!cnt) return { amt: 0, cnt: 0 };
  const amt = allLeft ? c.rem : Math.min(c.rem, c.gross ? Math.round((g * c.net) / c.gross) : g);
  return { amt, cnt };
}

/** The design's coSplitLocked. */
export function splitLocked(order: SharedOrder, mode: 'equal' | 'items' | 'custom'): string | null {
  const eqPaid = order.splitParts != null;
  const itPaid = (order.payments ?? []).some((p) => p.allocation === 'items');
  if (mode === 'equal' && itPaid) return 'Des articles ont déjà été réglés séparément';
  if (mode === 'items' && eqPaid) return 'Des parts égales ont déjà été réglées';
  return null;
}

export interface DiscCalc {
  pct: boolean;
  /** Percentage in thousandths of a percent (the gateway's unit), or the amount in millimes. */
  value: number;
  amt: number;
  err: string | null;
}

/** The design's coDiscCalc (pv = entry / 1000 percent; amount = round(gross × pv / 100)). */
export function discCalc(gross: number, kind: 'pct' | 'amount', entry: string): DiscCalc {
  const v = parseRecv(entry);
  const pct = kind === 'pct';
  const amt = pct ? Math.round((gross * v) / 100_000) : v;
  let err: string | null = null;
  if (!entry || v <= 0) err = 'Saisissez une remise';
  else if (pct && v > 100_000) err = 'Le pourcentage ne peut pas dépasser 100 %';
  else if (amt >= gross) err = 'La remise doit rester inférieure au total';
  else if (amt <= 0) err = 'Remise trop faible pour ce montant';
  return { pct, value: v, amt, err };
}

/** "10" / "12,5" for a percentage stored in thousandths of a percent. */
export function pctLabel(value: number): string {
  return fmt(value).replace(/,?0+$/, '').replace(/,$/, '');
}

export function discountLabel(d: { kind: 'pct' | 'amount'; value: number; reason: string }): string {
  return d.kind === 'pct' ? `Remise ${pctLabel(d.value)} % · ${d.reason}` : `Remise · ${d.reason}`;
}

export const METHOD_NAMES: Record<PaymentMethod | 'mixed', string> = { cash: 'Espèces', card: 'Carte bancaire', mixed: 'Paiement mixte' };

/** The design's PAYM icons (two paths each). */
export const METHOD_ICONS: Record<PaymentMethod, [string, string]> = {
  cash: ['M3 7h18v10H3z', 'M12 9.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z'],
  card: ['M3 6.5h18v11H3z', 'M3 10h18M7 14.5h3'],
};

export const DISCOUNT_REASONS = ['Fidélité', 'Geste commercial', 'Attente prolongée', 'Repas du personnel'] as const;

/** The design's cash quick buttons: exact, then the next round notes/coins (max 6). */
export function cashQuick(amt: number): number[] {
  const qs = [amt];
  for (const st of [1000, 5000, 10000, 20000, 50000]) {
    const v = Math.ceil(amt / st) * st;
    if (v > amt && !qs.includes(v)) qs.push(v);
  }
  for (const v of [10000, 20000, 50000, 100000]) if (v > amt && !qs.includes(v)) qs.push(v);
  return [qs[0]!, ...qs.slice(1).sort((a, b) => a - b)].slice(0, 6);
}

/** What the gateway is asked to record for a payment of `amt` against the current target (allocation only when it is settled exactly). */
export function allocationFor(
  target: Target,
  amt: number,
  plan: EqualPlan | null,
): { allocation: PaymentAllocation | null; partIndex: number | null; partCount: number | null; items: PaymentItem[] | null } {
  const none = { allocation: null, partIndex: null, partCount: null, items: null };
  if (amt !== target.amt || target.kind === 'all') return none;
  if (target.kind === 'part') return plan ? { allocation: 'part', partIndex: target.part, partCount: plan.n, items: null } : none;
  if (target.kind === 'items') {
    const items = Object.entries(target.items)
      .filter(([, u]) => u > 0)
      .map(([productId, units]) => ({ productId, units }));
    return { allocation: 'items', partIndex: null, partCount: null, items };
  }
  return { allocation: 'custom', partIndex: null, partCount: null, items: null };
}

export function hhmm(iso: string): string {
  return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
