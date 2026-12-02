import type { CashSession } from '../bridge/contracts';
import { fmt, payEdit } from '../checkout/checkoutMath';

/**
 * Phase 2.4B (doc 23): the approved register module's rules ("rg*" of the POS design), on gateway data. Every figure
 * comes from the gateway in integer millimes; nothing here decides an amount that is recorded.
 */

/** [key, group, value in millimes, label]: the design's denominations (same keys as the gateway). */
export const DENOMS = [
  ['b50', 'Billets', 50000, '50 DT'],
  ['b20', 'Billets', 20000, '20 DT'],
  ['b10', 'Billets', 10000, '10 DT'],
  ['b5', 'Billets', 5000, '5 DT'],
  ['p5', 'Pièces', 5000, '5 DT'],
  ['p2', 'Pièces', 2000, '2 DT'],
  ['p1', 'Pièces', 1000, '1 DT'],
  ['p500', 'Pièces', 500, '500 m'],
  ['p200', 'Pièces', 200, '200 m'],
  ['p100', 'Pièces', 100, '100 m'],
  ['p50', 'Pièces', 50, '50 m'],
  ['p20', 'Pièces', 20, '20 m'],
  ['p10', 'Pièces', 10, '10 m'],
] as const;

export const MOVEMENT_REASONS = {
  in: ['Complément de fond', 'Monnaie', 'Retour de coffre', 'Autre'],
  out: ['Remise au coffre', 'Dépôt bancaire', 'Achat fournisseur', 'Autre'],
} as const;

export const DIFF_REASONS = ['Erreur de rendu', 'Vente non saisie', 'Pièce ou billet manquant', 'Erreur de comptage', 'Autre'] as const;

export const QUICK_FLOATS = [100000, 150000, 200000, 300000] as const;

export const MAX_PIECES = 9999;

export interface CountState {
  mode: 'denom' | 'manual';
  counts: Record<string, string>;
  sel: string;
  manual: string;
}

export const emptyCount = (): CountState => ({ mode: 'denom', counts: {}, sel: 'b20', manual: '' });

const pieces = (v: string | undefined) => parseInt(v || '0', 10) || 0;

/** The counted total: by denomination, or the amount typed in manual mode (millimes). */
export function countTotal(ct: CountState | null, parse: (v: string) => number): number {
  if (!ct) return 0;
  if (ct.mode === 'manual') return parse(ct.manual);
  return DENOMS.reduce((a, [k, , v]) => a + v * pieces(ct.counts[k]), 0);
}

/** The gateway request of a count: only denominations actually counted are sent. */
export function countRequest(ct: CountState, parse: (v: string) => number): { mode: 'denom' | 'manual'; counts: Record<string, number> | null; countedMinor: number | null } {
  if (ct.mode === 'manual') return { mode: 'manual', counts: null, countedMinor: parse(ct.manual) };
  const counts: Record<string, number> = {};
  for (const [k] of DENOMS) {
    const n = pieces(ct.counts[k]);
    if (n > 0) counts[k] = n;
  }
  // An empty drawer is a valid count: one denomination at zero.
  if (Object.keys(counts).length === 0) counts.b20 = 0;
  return { mode: 'denom', counts, countedMinor: null };
}

/** The design's rgKeyEdit: integers (pieces) up to 4 digits, otherwise the payment keypad's decimal entry. */
export function keyEdit(v: string, k: string, intOnly: boolean): string {
  if (!intOnly) return payEdit(v, k);
  if (k === ',') return v;
  if (k === '⌫') return v.slice(0, -1);
  const n = (v === '0' ? '' : v) + k;
  return n.length > 4 ? v : n;
}

export function stepPieces(cur: string | undefined, delta: number): string {
  const n = Math.max(0, Math.min(MAX_PIECES, pieces(cur) + delta));
  return n ? String(n) : '';
}

/** "3 h 07". */
export function duration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

const two = (n: number) => String(n).padStart(2, '0');
export const hhmmOf = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

/** The design's rgDT: "2 déc. · 14:05". */
export function dateTime(iso: string | number): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} · ${hhmmOf(d)}`;
}

/** Whole days between the start of today and the start of that day (0 = today). */
export function daysAgo(iso: string, now: Date): number {
  const a = new Date(now);
  a.setHours(0, 0, 0, 0);
  const b = new Date(iso);
  b.setHours(0, 0, 0, 0);
  return Math.round((a.getTime() - b.getTime()) / 86400000);
}

export const firstName = (name: string | null | undefined) => (name ?? '').split(' ')[0] ?? '';

/** Lower case without accents (history search). */
export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}`;

export interface Row {
  k: string;
  v: string;
  color: string;
}

/**
 * The expected-cash breakdown, which adds up exactly to the gateway's expected amount:
 * float + cash sales (settled) + partial cash − cash refunds + deposits − withdrawals.
 */
export function compRows(s: CashSession): Row[] {
  const r = s.report;
  const settledCash = r.cashSalesMinor - r.partialCashMinor;
  const ink2 = 'var(--ink2)';
  return [
    { k: 'Fond de caisse', v: fmt(s.floatMinor), color: ink2 },
    { k: 'Ventes en espèces', v: `+ ${fmt(settledCash)}`, color: ink2 },
    ...(r.partialCashMinor ? [{ k: 'Espèces partielles', v: `+ ${fmt(r.partialCashMinor)}`, color: ink2 }] : []),
    ...(r.cashRefundsMinor ? [{ k: 'Remboursements espèces', v: `− ${fmt(r.cashRefundsMinor)}`, color: ink2 }] : []),
    { k: 'Entrées', v: `+ ${fmt(r.insMinor)}`, color: ink2 },
    { k: 'Sorties', v: `− ${fmt(r.outsMinor)}`, color: ink2 },
  ];
}

/** Sum of the breakdown (equals the gateway's expected cash; used by tests). */
export function compTotal(s: CashSession): number {
  const r = s.report;
  return s.floatMinor + r.cashSalesMinor - r.cashRefundsMinor + r.insMinor - r.outsMinor;
}

export interface ZDoc {
  biz: string;
  addr: string;
  doc: string;
  dup: boolean;
  secs: { t: string; rows: { k: string; v: string; fw: number; color: string }[] }[];
}

/** The design's rgZ: the closing report sheet (blind: no expected amount and no difference). */
export function zReport(s: CashSession, biz: string, branch: string, opts: { blind: boolean; dup: boolean }): ZDoc {
  const r = s.report;
  const tone = (v: number) => (v === 0 ? 'var(--ok)' : v > 0 ? 'var(--accentInk)' : 'var(--dangerInk)');
  type R = { k: string; v: string; fw?: number; color?: string };
  const methods: R[] = [
    ...(r.cashPayments ? [{ k: `Espèces · ${r.cashPayments}`, v: fmt(r.cashSalesMinor) }] : []),
    ...(r.cardPayments ? [{ k: `Carte bancaire · ${r.cardPayments}`, v: fmt(r.cardSalesMinor) }] : []),
  ];
  const counted = s.countedMinor ?? s.lastCount?.countedMinor ?? null;
  const diff = s.diffMinor;
  const secs: { t: string; rows: R[] }[] = [
    {
      t: 'Session',
      rows: [
        { k: 'Terminal', v: branch ? `${s.terminalName} · ${branch}` : s.terminalName },
        { k: 'Ouverture', v: `${dateTime(s.openedAt)} · ${firstName(s.openedByName) || s.terminalName}` },
        ...(s.closedAt ? [{ k: 'Clôture', v: `${dateTime(s.closedAt)} · ${firstName(s.closedByName) || s.terminalName}` }] : []),
        { k: 'Fond de caisse', v: fmt(s.floatMinor) },
      ],
    },
    {
      t: 'Ventes',
      rows: [
        { k: `Commandes encaissées · ${r.ordersCount}`, v: fmt(r.salesMinor), fw: 600 },
        ...methods,
        { k: 'Remises accordées', v: r.discountMinor ? `− ${fmt(r.discountMinor)}` : '0,000' },
        { k: `Annulations · ${r.cancelledCount}`, v: fmt(r.cancelledMinor) },
        { k: 'Remboursements', v: r.refundsMinor ? `− ${fmt(r.refundsMinor)}` : '0,000' },
      ],
    },
    {
      t: 'Espèces',
      rows: [
        { k: 'Entrées', v: `+ ${fmt(r.insMinor)}` },
        { k: 'Sorties', v: `− ${fmt(r.outsMinor)}` },
        ...(r.partialCashMinor ? [{ k: 'Paiements partiels', v: `+ ${fmt(r.partialCashMinor)}` }] : []),
        ...(r.cashRefundsMinor ? [{ k: 'Remboursements espèces', v: `− ${fmt(r.cashRefundsMinor)}` }] : []),
        ...(opts.blind || s.expectedMinor === null ? [] : [{ k: 'Attendu', v: fmt(s.expectedMinor) }]),
        ...(counted !== null && s.status === 'closed'
          ? [
              { k: `Compté${s.countMode === 'manual' ? ' · saisie totale' : ' · par coupures'}`, v: fmt(counted), fw: 600 },
              ...(opts.blind || diff === null ? [] : [{ k: 'Écart', v: `${diff > 0 ? '+ ' : diff < 0 ? '− ' : ''}${fmt(Math.abs(diff))}`, fw: 700, color: tone(diff) }]),
            ]
          : []),
      ],
    },
  ];
  if (s.diffReason || s.approvedByName) {
    secs.push({
      t: 'Justification',
      rows: [
        ...(s.diffReason ? [{ k: 'Motif', v: s.diffReason }] : []),
        ...(s.approvedByName ? [{ k: 'Autorisé par', v: firstName(s.approvedByName) }] : []),
        ...(r.pendingOrders ? [{ k: 'Commandes reportées', v: String(r.pendingOrders) }] : []),
      ],
    });
  }
  return {
    biz,
    addr: branch,
    doc: `${s.closedAt ? 'RAPPORT DE CLÔTURE' : 'ÉTAT INTERMÉDIAIRE'} · ${s.code}`,
    dup: opts.dup,
    secs: secs.map((x) => ({ t: x.t, rows: x.rows.map((w) => ({ k: w.k, v: w.v, fw: w.fw ?? 500, color: w.color ?? 'var(--ink)' })) })),
  };
}

export type DateFilter = 'all' | 'today' | 'week' | 'month';

export const DATE_LABELS: Record<DateFilter, string> = {
  all: 'Toutes les dates',
  today: 'Aujourd’hui',
  week: '7 derniers jours',
  month: '30 derniers jours',
};

export interface HistoryFilter {
  q: string;
  date: DateFilter;
  term: string;
  op: string;
}

/** The design's history filters (date window, terminal, operator, free text). */
export function filterHistory(all: CashSession[], f: HistoryFilter, now: Date): CashSession[] {
  const q = norm(f.q).trim();
  return all.filter((x) => {
    const d = daysAgo(x.openedAt, now);
    const inDate = f.date === 'all' || (f.date === 'today' ? d === 0 : f.date === 'week' ? d < 7 : d < 30);
    const ops = [x.openedByName, x.closedByName].map(firstName);
    return (
      inDate &&
      (f.term === 'all' || x.terminalName === f.term) &&
      (f.op === 'all' || ops.includes(f.op)) &&
      (!q || norm([x.code, x.terminalName, x.openedByName ?? '', x.closedByName ?? ''].join(' ')).includes(q))
    );
  });
}
