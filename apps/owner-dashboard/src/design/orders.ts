import { dayLabel, hhmm, nf0, tnd } from './dash';

/** Phase 2.4H (doc 29): orders as the cloud reports them (Ventes list and detail), with the design's status colours. */

export interface OrderRow {
  id: string;
  branchId: string;
  branchName: string;
  number: number;
  no: string;
  status: 'done' | 'partial' | 'refunded' | 'open' | 'void';
  at: string;
  date: string;
  mode: string;
  place: string;
  operator: string;
  terminalId: string | null;
  terminalName: string | null;
  items: number;
  grossMinor: number;
  discountMinor: number;
  refundMinor: number;
  netMinor: number;
  methods: string[];
  discountReason: string | null;
  cancelReason: string | null;
}
export interface OrderDetail {
  row: OrderRow;
  businessName: string;
  currency: string;
  createdAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
  covers: number | null;
  customer: string | null;
  lines: { productId: string; name: string; unitPriceMinor: number; quantity: number; lineTotalMinor: number; sentQuantity: number }[];
  payments: { method: string; amountMinor: number; tenderedMinor: number; changeMinor: number; operator: string | null; terminal: string | null; at: string; label: string | null }[];
  refunds: { method: string; amountMinor: number; reason: string; operator: string | null; approvedBy: string | null; terminal: string | null; at: string }[];
  discountKind: string | null;
  discountValue: number | null;
  discountBy: string | null;
  discountApprovedBy: string | null;
  cancelBy: string | null;
  cancelApprovedBy: string | null;
  history: { at: string; kind: string; title: string; sub: string }[];
}

/** Order status (OST of the design; "partial" is a paid order with a partial refund). */
export const OST: Record<string, [string, string, string]> = {
  done: ['Payée', 'var(--pos-soft)', 'var(--pos)'],
  partial: ['Payée', 'var(--pos-soft)', 'var(--pos)'],
  open: ['En cours', 'var(--accent-soft)', 'var(--accent)'],
  refunded: ['Remboursée', 'var(--neg-soft)', 'var(--neg)'],
  void: ['Annulée', 'var(--hover)', 'var(--ink-3)'],
};
/** Payment status (PST of the design). */
export const PST: Record<string, [string, string]> = {
  done: ['Payé', 'var(--pos)'],
  open: ['En attente', 'var(--warn)'],
  refunded: ['Remboursé', 'var(--neg)'],
  partial: ['Remboursée en partie', 'var(--warn)'],
  void: ['Sans paiement', 'var(--ink-3)'],
};
export const statusOf = (s: string) => {
  const o = OST[s] ?? OST.done!;
  return { label: o[0], bg: o[1], c: o[2] };
};
export const METHOD: Record<string, [string, string]> = { cash: ['Espèces', 'payments'], card: ['Carte bancaire', 'credit_card'] };
export const payName = (t: OrderRow) => (t.methods.length > 1 ? 'Paiement fractionné' : t.methods.length ? (METHOD[t.methods[0]!]?.[0] ?? t.methods[0]!) : '—');
export const payIcon = (t: OrderRow) => (t.status === 'open' ? 'hourglass_top' : !t.methods.length ? 'remove' : t.methods.length > 1 ? 'call_split' : (METHOD[t.methods[0]!]?.[1] ?? 'payments'));
const m = (minor: number) => tnd((minor || 0) / 1000);

/** The short transaction drawer of the Vue d'ensemble (design dr.tx). No VAT line: no tax rates are configured (deviation, doc 29). */
export function orderDrawer(row: OrderRow, d: OrderDetail | null, today: string) {
  const s = statusOf(row.status);
  return {
    no: row.no, status: s.label, stBg: s.bg, stC: s.c, when: dayLabel(row.date, today) + ' à ' + hhmm(row.at), total: m(row.netMinor),
    tva: '—',
    meta: [
      { k: 'Établissement', v: row.branchName },
      { k: 'Caisse', v: row.terminalName ?? '—' },
      { k: 'Service', v: row.place },
      { k: 'Serveur', v: row.operator },
      { k: 'Paiement', v: payName(row) },
      { k: 'Articles', v: nf0.format(row.items) },
    ],
    items: (d?.lines ?? []).map((l) => ({ q: l.quantity, n: l.name, sub: m(l.unitPriceMinor) + ' DT' + (l.quantity > 1 ? ' l’unité' : ''), t: m(l.lineTotalMinor) })),
    syncIcon: 'cloud_done', syncC: 'var(--pos)', syncText: 'Synchronisée avec le cloud par la passerelle de ' + row.branchName + '.',
  };
}
