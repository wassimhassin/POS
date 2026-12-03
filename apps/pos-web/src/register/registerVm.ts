import type { ChangeEvent, MouseEvent, RefObject } from 'react';
import type { CashSession, OperatorInfo, SharedOrder } from '../bridge/contracts';
import { fmt, METHOD_ICONS, METHOD_NAMES } from '../checkout/checkoutMath';
import { initials, roleLabel } from '../staff/operator';
import {
  compRows,
  type CountState,
  countTotal,
  DATE_LABELS,
  dateTime,
  daysAgo,
  DENOMS,
  DIFF_REASONS,
  duration,
  type DateFilter,
  emptyCount,
  filterHistory,
  firstName,
  hhmmOf,
  MOVEMENT_REASONS,
  QUICK_FLOATS,
  signed,
  zReport,
} from './registerMath';

/**
 * Phase 2.4B (doc 23): the view model of the approved register screen, a port of the design's registerVals() on gateway
 * data. Field names are the design template's bindings (RegisterView.tsx is generated from that template).
 */

export type Step = 'review' | 'count' | 'compare' | 'report';
export type PrintState = { st: 'idle' | 'printing' | 'ok' | 'err'; n: number; msg: string };
export interface MovementDraft {
  kind: 'in' | 'out';
  entry: string;
  reason: string | null;
  note: string;
  err: string | null;
}
export interface Comparison {
  counted: number;
  expected: number;
  diff: number;
  recounts: number;
}

export interface RegisterUi {
  visible: boolean;
  tab: 'session' | 'hist';
  step: Step | null;
  openE: string;
  openNote: string;
  count: CountState | null;
  cmp: Comparison | null;
  reason: string | null;
  note: string;
  cf: { at: number } | null;
  mov: MovementDraft | null;
  movOpen: boolean;
  movScrim: boolean;
  hQ: string;
  hDate: DateFilter;
  hTerm: string;
  hOp: string;
  hPop: 'date' | 'term' | 'op' | null;
  hSel: string | null;
  hOpen: boolean;
  hScrim: boolean;
  hPr: PrintState | null;
  print: PrintState | null;
  last: CashSession | null;
  prints: Record<string, number>;
}

export const initialUi = (): RegisterUi => ({
  visible: false,
  tab: 'session',
  step: null,
  openE: '',
  openNote: '',
  count: null,
  cmp: null,
  reason: null,
  note: '',
  cf: null,
  mov: null,
  movOpen: false,
  movScrim: false,
  hQ: '',
  hDate: 'all',
  hTerm: 'all',
  hOp: 'all',
  hPop: null,
  hSel: null,
  hOpen: false,
  hScrim: false,
  hPr: null,
  print: null,
  last: null,
  prints: {},
});

export interface RegisterData {
  current: CashSession | null;
  sessions: CashSession[];
  orders: SharedOrder[];
  terminalName: string;
  branchName: string;
  bizName: string;
  operator: OperatorInfo | null;
  manager: boolean;
  connected: boolean;
  pending: number;
  now: Date;
  theme: 'light' | 'dark';
  parse: (v: string) => number;
}

type Tap = (e?: MouseEvent<HTMLElement>) => void;
type Change = (e: ChangeEvent<HTMLInputElement>) => void;

export interface RegisterActions {
  set: (patch: Partial<RegisterUi> | ((u: RegisterUi) => Partial<RegisterUi> | null)) => void;
  key: (target: 'open' | 'count' | 'mov', k: string) => void;
  doOpen: Tap;
  movStart: (kind: 'in' | 'out') => void;
  movClose: () => void;
  movSave: Tap;
  startClose: () => void;
  next: Tap;
  back: () => void;
  flowExit: () => void;
  cfYes: Tap;
  den: (k: string, d: number) => void;
  hOpenDrawer: (id: string) => void;
  hClose: () => void;
  print: (session: CashSession, target: 'print' | 'hPr') => void;
  toast: (msg: string, tone?: 'ok' | 'info') => void;
  exit: () => void;
  toggleTheme: () => void;
  switchOperator: () => void;
  networkTap: () => void;
}

export interface RegisterRefs {
  rgRef: RefObject<HTMLElement | null>;
  rgBodyRef: RefObject<HTMLDivElement | null>;
  rgStepRef: RefObject<HTMLDivElement | null>;
  rgMovRef: RefObject<HTMLElement | null>;
  rgHDrRef: RefObject<HTMLElement | null>;
  rgCfRef: RefObject<HTMLDivElement | null>;
  rgHListRef: RefObject<HTMLDivElement | null>;
}

const pad3 = (n: number) => String(n).padStart(3, '0');
const plural = (n: number, s: string, p = `${s}s`) => (n > 1 ? p : s);
const sinceLabel = (iso: string, now: Date) => {
  const m = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60000));
  return m < 60 ? `${m} min` : duration(m * 60000);
};

/** Orders still open on the branch (they stay open across sessions). */
export const openOrdersOf = (orders: SharedOrder[]) => orders.filter((o) => o.status === 'open' || o.status === 'submitted');

export const NW_ICONS = {
  cloud: 'M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.6 4.5 4.5 0 0 0 7 18.5z',
  gw: 'M4 13.5h16v6H4zM8 16.5h.01M12 9.5v4M8.5 7a5 5 0 0 1 7 0M6 4.5a8.5 8.5 0 0 1 12 0',
  sync: 'M4.5 12a7.5 7.5 0 0 1 12.9-5.2L20 9.5M20 4.5v5h-5M19.5 12a7.5 7.5 0 0 1-12.9 5.2L4 14.5M4 19.5v-5h5',
};

export function buildRegisterVm(d: RegisterData, u: RegisterUi, a: RegisterActions, refs: RegisterRefs) {
  const sess = d.current;
  const mgr = d.manager;
  const term = d.terminalName;
  const branch = d.branchName;
  const needAuth = !mgr;
  const step: Step | null = sess ? u.step : u.step === 'report' ? 'report' : null;
  const isHist = u.tab === 'hist' && !step;
  const lastS = u.last;

  const rg = {
    h1: step ? 'Clôture de caisse' : sess ? 'Caisse ouverte' : 'Ouverture de caisse',
    sub: `${term}${branch ? ` · ${branch}` : ''}${sess ? ` · session ${sess.code}` : ''}`,
    tabThumb: u.tab === 'hist' ? 'calc(4px + (100% - 8px) / 2)' : '4px',
    isSess: u.tab !== 'hist',
    isHist: u.tab === 'hist',
    sessColor: u.tab !== 'hist' ? 'var(--ink)' : 'var(--ink2)',
    histColor: u.tab === 'hist' ? 'var(--ink)' : 'var(--ink2)',
    tabsOp: step ? 0.4 : 1,
    tabsPE: step ? 'none' : 'auto',
    showOpen: !isHist && !step && !sess,
    showActive: !isHist && !step && !!sess,
    showFlow: !!step,
    showHist: isHist,
  };

  // ------------------------------------------------------------ opening
  const lastClosed = d.sessions
    .filter((x) => x.terminalName === term && x.status === 'closed' && x.closedAt)
    .sort((x, y) => (y.closedAt ?? '').localeCompare(x.closedAt ?? ''))[0];
  const ov = u.openE ? d.parse(u.openE) : 0;
  const operatorName = d.operator?.name ?? (mgr ? term : '—');
  const op = {
    facts: [
      { k: 'Terminal', v: term },
      { k: 'Branche', v: branch || '—' },
      { k: 'Opérateur', v: operatorName },
      { k: 'Date', v: dateTime(d.now.getTime()) },
    ],
    note: u.openNote,
    hasLast: !!lastClosed,
    last: lastClosed
      ? `Dernière clôture : ${lastClosed.code} · ${dateTime(lastClosed.closedAt!)} par ${firstName(lastClosed.closedByName) || term}${
          mgr && lastClosed.countedMinor !== null ? ` · ${fmt(lastClosed.countedMinor)} DT comptés` : ''
        }.`
      : '',
    entry: u.openE ? fmt(ov) : '0,000',
    color: u.openE ? 'var(--ink)' : 'var(--ink3)',
    ring: 'none',
    quick: QUICK_FLOATS.map((v) => {
      const on = !!u.openE && ov === v;
      return {
        label: `${v / 1000} DT`,
        bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
        color: on ? 'var(--accentInk)' : 'var(--ink)',
        tap: () => a.set({ openE: String(v / 1000) }),
      };
    }),
    okBg: u.openE ? 'var(--accent)' : 'var(--sunken)',
    okColor: u.openE ? 'var(--onAccent)' : 'var(--ink2)',
    okSh: u.openE ? '0 12px 26px -14px var(--accent)' : 'none',
    okAmt: u.openE ? `${fmt(ov)} DT` : '',
  };

  // ------------------------------------------------------------ active session
  const r = sess?.report;
  const expected = sess && !sess.masked ? sess.expectedMinor : null;
  const ac = sess && r
    ? {
        dur: duration(d.now.getTime() - new Date(sess.openedAt).getTime()),
        facts: [
          { k: 'Ouverte', v: dateTime(sess.openedAt) },
          { k: 'Par', v: firstName(sess.openedByName) || term },
          { k: 'Terminal', v: sess.terminalName },
          { k: 'Fond de caisse', v: `${fmt(sess.floatMinor)} DT` },
          ...(sess.openNote ? [{ k: 'Note', v: sess.openNote }] : []),
        ],
        sales: fmt(r.salesMinor),
        salesSub: `${r.ordersCount} ${plural(r.ordersCount, 'commande')} ${plural(r.ordersCount, 'encaissée')}`,
        methods: (['cash', 'card'] as const).map((k) => {
          const n = k === 'cash' ? r.cashPayments : r.cardPayments;
          const amt = k === 'cash' ? r.cashSalesMinor : r.cardSalesMinor;
          return { name: METHOD_NAMES[k], d1: METHOD_ICONS[k][0], d2: METHOD_ICONS[k][1], sub: `${n} ${plural(n, 'paiement')}`, amt: fmt(amt) };
        }),
        extra: [
          { k: 'Remises accordées', v: r.discountMinor ? `− ${fmt(r.discountMinor)} DT` : '0,000 DT', color: r.discountMinor ? 'var(--accentInk)' : 'var(--ink)' },
          { k: `Annulations · ${r.cancelledCount}`, v: `${fmt(r.cancelledMinor)} DT`, color: 'var(--ink)' },
          { k: 'Remboursements', v: r.refundsMinor ? `− ${fmt(r.refundsMinor)} DT` : 'Aucun', color: r.refundsMinor ? 'var(--ink)' : 'var(--ink2)' },
          ...(r.partialOrders
            ? [{ k: `Paiements partiels · ${r.partialOrders} ${plural(r.partialOrders, 'commande')}`, v: `${fmt(r.partialMinor)} DT`, color: 'var(--accentInk)' }]
            : []),
        ],
        canSee: expected !== null,
        masked: expected === null,
        exp: expected !== null ? fmt(expected) : '',
        comp: compRows(sess),
        movs: sess.movements
          .slice()
          .sort((x, y) => y.at.localeCompare(x.at))
          .map((m) => ({
            id: m.id,
            reason: m.reason,
            sub: [hhmmOf(new Date(m.at)), firstName(m.operatorName) || term, m.approvedByName ? `validé par ${firstName(m.approvedByName)}` : '', m.note ?? '']
              .filter(Boolean)
              .join(' · '),
            amt: `${m.kind === 'in' ? '+' : '−'} ${fmt(m.amountMinor)}`,
            icon: m.kind === 'in' ? 'M12 19V5M6 11l6-6 6 6' : 'M12 5v14M6 13l6 6 6-6',
            bg: m.kind === 'in' ? 'var(--okSoft)' : 'var(--accentSoft)',
            color: m.kind === 'in' ? 'var(--ok)' : 'var(--accentInk)',
          })),
        noMovs: sess.movements.length === 0,
      }
    : { dur: '', facts: [], sales: '', salesSub: '', methods: [], extra: [], canSee: false, masked: true, exp: '', comp: [], movs: [], noMovs: true };

  // ------------------------------------------------------------ closing flow
  const order: [Step, string][] = [
    ['review', 'Vérification'],
    ['count', 'Comptage'],
    ['compare', 'Écart'],
    ['report', 'Rapport'],
  ];
  const si = order.findIndex((x) => x[0] === step);
  const ct0 = u.count ?? emptyCount();
  const tot = countTotal(ct0, d.parse);
  const cmp = u.cmp;
  const fw = {
    steps: order.map(([, name], i) => ({
      name,
      mark: i < si ? '✓' : String(i + 1),
      bg: i < si ? 'var(--ok)' : i === si ? 'var(--accent)' : 'var(--sunken)',
      color: i <= si ? '#FFF9F3' : 'var(--ink2)',
      tColor: i === si ? 'var(--ink)' : 'var(--ink2)',
      lineOp: i === order.length - 1 ? 0 : 1,
      fill: i < si ? '100%' : '0%',
    })),
    isReview: step === 'review',
    isCount: step === 'count',
    isCompare: step === 'compare',
    isReport: step === 'report',
    exitLabel: step === 'report' ? 'Fermer' : 'Interrompre',
    exitAria: step === 'report' ? 'Fermer le rapport' : 'Interrompre la clôture',
    exitOp: 1,
    hasFoot: !!step && step !== 'report',
    hint: '',
    hasBack: step === 'count' || step === 'compare',
    backLabel: step === 'compare' ? 'Recompter' : 'Retour',
    next: '',
    nextAmt: '',
    nextBg: 'var(--accent)',
    nextColor: 'var(--onAccent)',
    nextSh: '0 12px 26px -14px var(--accent)',
    nextLock: false,
  };
  const openOrders = openOrdersOf(d.orders);
  const since = sess ? sess.openedAt : '';
  const parts = openOrders
    .filter((o) => (o.paidMinor ?? 0) > 0)
    .map((o) => {
      const pays = o.payments ?? [];
      const cash = pays.filter((p) => p.method === 'cash' && p.at >= since).reduce((x, p) => x + p.amountMinor, 0);
      return {
        title: `Commande n° ${pad3(o.number)}`,
        sub: `${pays.length} ${plural(pays.length, 'paiement')} ${plural(pays.length, 'enregistré')}${cash ? ` · dont ${fmt(cash)} DT en espèces` : ''}`,
        amt: fmt(o.paidMinor ?? 0),
      };
    });
  const rv = {
    title: 'Avant de compter',
    sub: 'Vérifiez les commandes encore ouvertes et les paiements en suspens. Rien n’est perdu : elles restent ouvertes et seront reprises dans la prochaine session.',
    openN: String(openOrders.length),
    open: openOrders.slice(0, 8).map((o) => {
      const pp = o.paidMinor ?? 0;
      return {
        no: pad3(o.number),
        ctx: `${o.label ?? 'Commande'}${o.createdByOperatorName ? ` · ${firstName(o.createdByOperatorName)}` : ''}`,
        sub: pp ? `Partiellement payée · ${fmt(pp)} DT` : `Ouverte depuis ${sinceLabel(o.createdAt, d.now)}`,
        subColor: pp ? 'var(--accentInk)' : 'var(--ink2)',
        total: fmt(o.netMinor ?? o.totalMinor),
      };
    }),
    noOpen: openOrders.length === 0,
    partN: String(parts.length),
    parts,
    noParts: parts.length === 0,
    note: r?.partialCashMinor ? 'Les espèces déjà reçues sur ces commandes sont comptées dans le tiroir.' : '',
  };
  const groups = (['Billets', 'Pièces'] as const).map((g) => ({
    name: g,
    cols: g === 'Billets' ? 4 : 3,
    items: DENOMS.filter((x) => x[1] === g).map(([k, , v, label]) => {
      const n = parseInt(ct0.counts[k] || '0', 10) || 0;
      const sel = ct0.sel === k;
      return {
        k,
        label,
        n: String(n),
        nColor: n ? 'var(--ink)' : 'var(--ink3)',
        sum: n ? fmt(n * v) : '',
        bg: sel ? 'var(--accentSoft)' : 'var(--sunken)',
        ring: sel ? 'inset 0 0 0 2px var(--accent)' : 'none',
        decOp: n ? 1 : 0.35,
        decAria: `Retirer un ${label}`,
        incAria: `Ajouter un ${label}`,
        sel: () => a.set((x) => (x.count ? { count: { ...x.count, sel: k } } : null)),
        dec: (e?: MouseEvent) => {
          e?.stopPropagation();
          a.den(k, -1);
        },
        inc: (e?: MouseEvent) => {
          e?.stopPropagation();
          a.den(k, 1);
        },
      };
    }),
  }));
  const selD = DENOMS.find((x) => x[0] === ct0.sel) ?? DENOMS[1];
  const manual = ct0.mode === 'manual';
  const ct = {
    thumb: manual ? 'calc(4px + (100% - 8px) / 2)' : '4px',
    dColor: !manual ? 'var(--ink)' : 'var(--ink2)',
    mColor: manual ? 'var(--ink)' : 'var(--ink2)',
    isDenom: !manual,
    isManual: manual,
    groups,
    padLabel: manual ? 'Total des espèces' : `Quantité · ${selD[1] === 'Billets' ? 'billets' : 'pièces'} de ${selD[3]}`,
    padVal: manual ? (ct0.manual ? fmt(d.parse(ct0.manual)) : '0,000') : String(parseInt(ct0.counts[ct0.sel] || '0', 10) || 0),
    padUnit: manual ? 'DT' : '×',
    padColor: (manual ? ct0.manual : ct0.counts[ct0.sel]) ? 'var(--ink)' : 'var(--ink3)',
    total: fmt(tot),
  };
  const diffColor = !cmp || cmp.diff === 0 ? 'var(--ok)' : cmp.diff > 0 ? 'var(--accentInk)' : 'var(--dangerInk)';
  const cm = {
    counted: cmp ? fmt(cmp.counted) : '',
    expected: cmp ? fmt(cmp.expected) : '',
    countedV: cmp ? cmp.counted : 0,
    expectedV: cmp ? cmp.expected : 0,
    diff: cmp ? signed(cmp.diff) : '',
    label: !cmp ? '' : cmp.diff === 0 ? 'Caisse équilibrée' : cmp.diff > 0 ? 'Excédent' : 'Manque',
    bg: !cmp || cmp.diff === 0 ? 'var(--okSoft)' : cmp.diff > 0 ? 'var(--accentSoft)' : 'var(--dangerSoft)',
    color: diffColor,
    comp: sess ? compRows(sess) : [],
    hasDiff: !!(cmp && cmp.diff),
    reasons: DIFF_REASONS.map((x) => {
      const on = u.reason === x;
      return {
        label: x,
        on,
        bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
        color: on ? 'var(--accentInk)' : 'var(--ink)',
        ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
        tap: () => a.set({ reason: x }),
      };
    }),
    note: u.note,
    notePh: u.reason === 'Autre' ? 'Précisez le motif (obligatoire)' : 'Précision facultative',
    hasAuth: !!cmp && needAuth,
    auth: !cmp ? '' : 'La clôture doit être validée par le code PIN d’un responsable.',
  };
  const n = openOrders.length;
  if (step === 'review')
    Object.assign(fw, { hint: `${n} ${plural(n, 'commande')} ${plural(n, 'ouverte')} · ${plural(n, 'reportée')} sur la prochaine session`, next: 'Commencer le comptage', nextAmt: '' });
  else if (step === 'count') Object.assign(fw, { hint: 'Le montant attendu reste masqué jusqu’à la validation du comptage.', next: 'Valider le comptage', nextAmt: `${fmt(tot)} DT` });
  else if (step === 'compare' && cmp) {
    const ok = !cmp.diff || (!!u.reason && (u.reason !== 'Autre' || !!u.note.trim()));
    Object.assign(fw, {
      hint: cmp.recounts ? `${cmp.recounts} ${plural(cmp.recounts, 'recomptage')} ${plural(cmp.recounts, 'effectué')}` : 'Vérifiez l’écart avant de clôturer.',
      next: 'Clôturer la caisse',
      nextAmt: '',
      nextLock: needAuth,
      nextBg: ok ? 'var(--accent)' : 'var(--sunken)',
      nextColor: ok ? 'var(--onAccent)' : 'var(--ink2)',
      nextSh: ok ? '0 12px 26px -14px var(--accent)' : 'none',
    });
  }

  // ------------------------------------------------------------ report (after closing)
  const pr = u.print ?? { st: 'idle', n: 0, msg: '' };
  const lastBalanced = lastS ? (lastS.diffMinor !== null ? lastS.diffMinor === 0 : !!lastS.balanced) : true;
  const rp2 = {
    sub:
      lastS && lastS.closedAt
        ? `Session ${lastS.code} · ${dateTime(lastS.openedAt)} → ${hhmmOf(new Date(lastS.closedAt))}. ${
            lastBalanced ? 'Caisse équilibrée.' : lastS.diffMinor !== null ? `Écart de ${signed(lastS.diffMinor)} DT justifié.` : 'Écart justifié.'
          } Les commandes ouvertes restent disponibles.`
        : '',
    prErr: pr.st === 'err',
    prMsg: pr.msg,
    prSpin: pr.st === 'printing',
    prLabel: pr.st === 'printing' ? 'Impression…' : pr.st === 'err' ? 'Réessayer' : pr.n ? 'Réimprimer' : 'Imprimer le rapport',
    prBg: pr.st === 'err' ? 'var(--dangerSoft)' : pr.n ? 'var(--sunken)' : 'var(--ink)',
    prColor: pr.st === 'err' ? 'var(--dangerInk)' : pr.n ? 'var(--ink)' : 'var(--canvas)',
  };
  const zr = lastS ? zReport(lastS, d.bizName, branch, { blind: !mgr, dup: (u.prints[lastS.id] ?? 0) > 0 }) : { biz: '', addr: '', doc: '', dup: false, secs: [] };

  // ------------------------------------------------------------ movement drawer
  const mvS = u.mov;
  const mva = mvS ? d.parse(mvS.entry) : 0;
  const outK = mvS?.kind === 'out';
  const ready = !!mvS && !!mva && !!mvS.reason;
  const mv = {
    pe: u.movScrim ? 'auto' : 'none',
    vis: u.movOpen ? 'visible' : 'hidden',
    scrim: u.movScrim ? 1 : 0,
    title: outK ? 'Sortie d’espèces' : 'Entrée d’espèces',
    thumb: outK ? 'calc(4px + (100% - 8px) / 2)' : '4px',
    inColor: !outK ? 'var(--ink)' : 'var(--ink2)',
    outColor: outK ? 'var(--ink)' : 'var(--ink2)',
    entry: mvS?.entry ? fmt(mva) : '0,000',
    color: mvS?.entry ? 'var(--ink)' : 'var(--ink3)',
    ring: mvS?.err && /montant|Sortie/i.test(mvS.err) ? 'inset 0 0 0 2px var(--danger)' : 'none',
    reasons: mvS
      ? MOVEMENT_REASONS[mvS.kind].map((x) => {
          const on = mvS.reason === x;
          return {
            label: x,
            on,
            bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
            color: on ? 'var(--accentInk)' : 'var(--ink)',
            ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
            tap: () => a.set((x0) => (x0.mov ? { mov: { ...x0.mov, reason: x, err: null } } : null)),
          };
        })
      : [],
    note: mvS?.note ?? '',
    notePh: mvS?.reason === 'Autre' ? 'Précisez le motif (obligatoire)' : 'Précision facultative',
    hasMsg: !!mvS,
    msg: mvS?.err
      ? mvS.err
      : outK
        ? mgr
          ? `Sortie enregistrée à votre nom.${expected !== null ? ` ${fmt(expected)} DT disponibles.` : ''}`
          : 'Toute sortie est validée par le code PIN d’un responsable.'
        : 'L’entrée est ajoutée aux espèces attendues dans le tiroir.',
    msgBg: mvS?.err ? 'var(--dangerSoft)' : 'var(--canvas)',
    msgColor: mvS?.err ? 'var(--dangerInk)' : 'var(--ink2)',
    msgIcon: mvS?.err
      ? 'M12 3.5l9 16H3zM12 10v4M12 17h.01'
      : outK
        ? 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3'
        : 'M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17zM12 11v5M12 8h.01',
    ok: outK ? 'Valider la sortie' : 'Enregistrer l’entrée',
    okAmt: mva ? `${outK ? '−' : '+'} ${fmt(mva)} DT` : '',
    lock: outK && needAuth,
    okBg: ready ? 'var(--accent)' : 'var(--sunken)',
    okColor: ready ? 'var(--onAccent)' : 'var(--ink2)',
    okSh: ready ? '0 12px 26px -14px var(--accent)' : 'none',
  };

  // ------------------------------------------------------------ history
  const all = d.sessions.slice().sort((x, y) => y.openedAt.localeCompare(x.openedAt));
  const terms = [...new Set(all.map((x) => x.terminalName))].sort();
  const ops = [...new Set(all.flatMap((x) => [firstName(x.openedByName), firstName(x.closedByName)]).filter(Boolean))].sort();
  const rows = filterHistory(all, { q: u.hQ, date: u.hDate, term: u.hTerm, op: u.hOp }, d.now);
  const chip = <V extends string>(id: 'date' | 'term' | 'op', label: string, on: boolean, opts: [V, string][], cur: V, set: (v: V) => Partial<RegisterUi>) => ({
    label,
    open: u.hPop === id,
    rot: u.hPop === id ? '180deg' : '0deg',
    bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
    color: on ? 'var(--accentInk)' : 'var(--ink)',
    ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
    tap: () => a.set((x) => ({ hPop: x.hPop === id ? null : id })),
    opts: opts.map(([v, l]) => ({
      label: l,
      ck: v === cur ? 1 : 0,
      fw: v === cur ? 600 : 500,
      bg: v === cur ? 'var(--sunken)' : 'transparent',
      tap: () => a.set({ ...set(v), hPop: null }),
    })),
  });
  const dateOpts = (Object.keys(DATE_LABELS) as DateFilter[]).map((k) => [k, DATE_LABELS[k]] as [DateFilter, string]);
  const hs = {
    q: u.hQ,
    popOpen: !!u.hPop,
    chips: [
      chip('date', DATE_LABELS[u.hDate], u.hDate !== 'all', dateOpts, u.hDate, (v) => ({ hDate: v })),
      chip('term', u.hTerm === 'all' ? 'Tous les terminaux' : u.hTerm, u.hTerm !== 'all', [['all', 'Tous les terminaux'], ...terms.map((t) => [t, t] as [string, string])], u.hTerm, (v) => ({ hTerm: v })),
      chip('op', u.hOp === 'all' ? 'Tous les opérateurs' : u.hOp, u.hOp !== 'all', [['all', 'Tous les opérateurs'], ...ops.map((o) => [o, o] as [string, string])], u.hOp, (v) => ({ hOp: v })),
    ],
    empty: rows.length === 0,
    rows: rows.map((x) => {
      const open = x.status === 'open';
      const dd = x.diffMinor;
      const balanced = dd !== null ? dd === 0 : !!x.balanced;
      const day = daysAgo(x.openedAt, d.now);
      const by = firstName(x.openedByName) || x.terminalName;
      const cb = firstName(x.closedByName) || x.terminalName;
      return {
        id: x.id,
        code: x.code,
        day: day === 0 ? 'Aujourd’hui' : day === 1 ? 'Hier' : new Date(x.openedAt).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }),
        term: branch ? `${x.terminalName} · ${branch}` : x.terminalName,
        ops: open ? `Ouverte par ${by}` : by === cb ? by : `${by} → ${cb}`,
        period: open ? `${hhmmOf(new Date(x.openedAt))} → en cours` : `${hhmmOf(new Date(x.openedAt))} → ${hhmmOf(new Date(x.closedAt!))}`,
        sales: `${fmt(x.report.salesMinor)} DT`,
        diff: open ? 'En cours' : balanced ? 'Équilibrée' : dd === null ? 'Écart justifié' : signed(dd),
        dBg: open ? 'var(--okSoft)' : balanced ? 'var(--sunken)' : dd !== null && dd > 0 ? 'var(--accentSoft)' : 'var(--dangerSoft)',
        dColor: open ? 'var(--ok)' : balanced ? 'var(--ink2)' : dd !== null && dd > 0 ? 'var(--accentInk)' : 'var(--dangerInk)',
        bg: u.hSel === x.id && u.hOpen ? 'var(--surface)' : 'transparent',
        aria: `Session ${x.code}, ${x.terminalName}`,
        open: () => a.hOpenDrawer(x.id),
      };
    }),
  };
  const hx = u.hSel ? (all.find((x) => x.id === u.hSel) ?? null) : null;
  const hpr = u.hPr ?? { st: 'idle', n: 0, msg: '' };
  const hz = hx ? zReport(hx, d.bizName, branch, { blind: !mgr, dup: (u.prints[hx.id] ?? 0) > 0 }) : { biz: '', addr: '', doc: '', dup: false, secs: [] };
  const hd = {
    pe: u.hScrim ? 'auto' : 'none',
    vis: u.hOpen ? 'visible' : 'hidden',
    scrim: u.hScrim ? 1 : 0,
    kicker: hx ? (hx.status === 'open' ? 'Session en cours · lecture seule' : 'Rapport de clôture · lecture seule') : '',
    title: hx ? `${hx.code} · ${hx.terminalName}` : '',
    isOpen: !!hx && hx.status === 'open',
    openMsg:
      hx && hx.status === 'open'
        ? hx.terminalName === term
          ? 'Session active sur ce terminal · clôturez-la depuis l’onglet Session.'
          : `Session active sur ${hx.terminalName} · elle se clôture depuis ce terminal.`
        : '',
    prErr: hpr.st === 'err',
    prMsg: hpr.msg,
    prSpin: hpr.st === 'printing',
    prOp: hx && hx.status === 'open' ? 0.45 : 1,
    prLabel: hpr.st === 'printing' ? 'Impression…' : hpr.st === 'err' ? 'Réessayer' : 'Réimprimer le rapport',
    prBg: hpr.st === 'err' ? 'var(--dangerSoft)' : 'var(--accent)',
    prColor: hpr.st === 'err' ? 'var(--dangerInk)' : 'var(--onAccent)',
  };

  // ------------------------------------------------------------ confirmation
  const rc = {
    pe: u.cf ? 'auto' : 'none',
    vis: u.cf ? 'visible' : 'hidden',
    scrim: u.cf ? 1 : 0,
    title: sess ? `Clôturer définitivement la session ${sess.code} ?` : '',
    rows:
      cmp && sess && r
        ? [
            { k: 'Terminal', v: sess.terminalName, color: 'var(--ink)' },
            { k: 'Ventes de la session', v: `${fmt(r.salesMinor)} DT`, color: 'var(--ink)' },
            { k: 'Espèces comptées', v: `${fmt(cmp.counted)} DT`, color: 'var(--ink)' },
            { k: 'Écart', v: cmp.diff ? `${signed(cmp.diff)} DT · ${u.reason ?? ''}` : 'Aucun', color: diffColor },
          ]
        : [],
    body: `La session sera verrouillée et le rapport archivé. ${n ? `${n} ${plural(n, 'commande')} ${plural(n, 'ouverte')} ${n > 1 ? 'seront' : 'sera'} ${plural(n, 'conservée')}.` : ''}`,
    ok: cmp && needAuth ? 'Valider avec un code PIN' : 'Clôturer la caisse',
    lock: !!(cmp && needAuth),
    okOp: 1,
  };

  // ------------------------------------------------------------ header (shared POS chrome)
  const offline = !d.connected;
  const nw = offline
    ? { label: 'Gateway indisponible', icon: NW_ICONS.gw, bg: 'var(--dangerSoft)', color: 'var(--dangerInk)', dot: 'var(--danger)', spin: false }
    : d.pending > 0
      ? { label: `Synchronisation · ${d.pending} en attente`, icon: NW_ICONS.sync, bg: 'var(--sunken)', color: 'var(--ink)', dot: 'var(--accent)', spin: true }
      : { label: '', icon: NW_ICONS.cloud, bg: 'var(--sunken)', color: 'var(--ink2)', dot: 'var(--ok)', spin: false };
  const opName = d.operator?.name ?? term;
  const keys = (target: 'open' | 'count' | 'mov', disabledComma = false) =>
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'].map((k) => ({
      label: k,
      aria: k === '⌫' ? 'Effacer' : k === ',' ? 'Virgule' : k,
      op: disabledComma && k === ',' ? 0.3 : 1,
      tap: () => a.key(target, k),
    }));

  return {
    ...refs,
    bizName: d.bizName,
    // The design's monogram ("y" for Dar Yasmine): the business name's first letter, lower case.
    bizMark: (d.bizName.trim()[0] ?? '·').toLowerCase(),
    termLabel: branch ? `${term} · ${branch}` : term,
    toggleMenu: a.exit,
    menuAria: 'Revenir à la vente',
    menuOpen: false,
    logoBg: 'transparent',
    nwTap: a.networkTap,
    nwAria: `État de la connexion : ${nw.label || 'tout fonctionne'}`,
    nwPopOpen: false,
    nwPadR: nw.label ? '16px' : '14px',
    nwBg: nw.bg,
    nwColor: nw.color,
    nwSpin: nw.spin ? 'dyspin 1.4s linear infinite' : 'none',
    nwIcon: nw.icon,
    nwDot: nw.dot,
    nwHasLabel: !!nw.label,
    nwLabel: nw.label,
    clock: hhmmOf(d.now),
    dateLabel: d.now.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }),
    toggleTheme: a.toggleTheme,
    themeLabel: d.theme === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair',
    isLight: d.theme === 'light',
    isDark: d.theme === 'dark',
    openSwitch: a.switchOperator,
    chipAria: `Opérateur : ${opName}. Changer d’opérateur`,
    sesInitials: initials(opName),
    sesFirst: firstName(opName),
    sesRole: d.operator ? roleLabel(d.operator.role) : 'Terminal',
    rgOp: u.visible ? 1 : 0,
    rgX: u.visible ? '0px' : '28px',
    rgPE: u.visible ? 'auto' : 'none',
    rgVis: u.visible ? 'visible' : 'hidden',
    rgTrans: u.visible
      ? 'opacity 260ms ease, transform 400ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 0s'
      : 'opacity 220ms ease, transform 340ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 340ms',
    rg,
    op,
    ac,
    fw,
    rv,
    ct,
    cm,
    rp2,
    zr,
    mv,
    hs,
    hd,
    hz,
    rc,
    rgTabSess: () => a.set({ tab: 'session', hPop: null }),
    rgTabHist: () => a.set({ tab: 'hist' }),
    rgOpenNote: ((e) => a.set({ openNote: e.target.value.slice(0, 80) })) as Change,
    rgDoOpen: a.doOpen,
    rgKeysOpen: keys('open'),
    rgKeysCount: keys('count', ct0.mode !== 'manual'),
    rgKeysMov: keys('mov'),
    rgMovIn: () => a.movStart('in'),
    rgMovOut: () => a.movStart('out'),
    rgMovClose: a.movClose,
    rgMovSave: a.movSave,
    rgMovKindIn: () => a.set((x) => (x.mov ? { mov: { ...x.mov, kind: 'in', reason: null, err: null } } : null)),
    rgMovKindOut: () => a.set((x) => (x.mov ? { mov: { ...x.mov, kind: 'out', reason: null, err: null } } : null)),
    rgMovNote: ((e) => {
      const note = e.target.value.slice(0, 80);
      a.set((x) => (x.mov ? { mov: { ...x.mov, note, err: null } } : null));
    }) as Change,
    rgStartClose: a.startClose,
    rgNext: a.next,
    rgBack: a.back,
    rgFlowExit: a.flowExit,
    rgCountDenom: () => a.set((x) => ({ count: { ...(x.count ?? emptyCount()), mode: 'denom' } })),
    rgCountManual: () => a.set((x) => ({ count: { ...(x.count ?? emptyCount()), mode: 'manual' } })),
    rgDiffNote: ((e) => a.set({ note: e.target.value.slice(0, 80) })) as Change,
    rgCfNo: () => a.set({ cf: null }),
    rgCfYes: a.cfYes,
    rgReportPrint: () => lastS && a.print(lastS, 'print'),
    rgToMenu: () => {
      a.set({ step: null });
      a.exit();
    },
    rgToOpen: () => a.set({ step: null, tab: 'session', openE: '' }),
    rgHQ: ((e) => a.set({ hQ: e.target.value.slice(0, 30) })) as Change,
    rgHPopClose: () => a.set({ hPop: null }),
    rgHClose: a.hClose,
    rgHPrint: () => {
      if (!hx) return;
      if (hx.status === 'open') return a.toast('Session en cours · le rapport sera disponible après la clôture');
      a.print(hx, 'hPr');
    },
  };
}

export type RegisterVM = ReturnType<typeof buildRegisterVm>;
