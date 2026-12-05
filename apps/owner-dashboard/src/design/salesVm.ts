import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { api, ApiError } from '../api';
import type { Ctx } from './context';
import { chg, clock, dayLabel, delta, hhmm, nf0, nf1, popOf, seg, tnd } from './dash';
import { downloadReport } from './download';
import { METHOD, OST, type OrderDetail, type OrderRow, payIcon, payName, PST } from './orders';

/** Phase 2.4H (doc 29): the "Ventes" view model — the design's salesVals on /sales/orders (server-side filters, facets, paging). */

interface Totals {
  grossMinor: number;
  discountMinor: number;
  salesMinor: number;
  refundMinor: number;
  netMinor: number;
  orders: number;
  discountedOrders: number;
  refundedOrders: number;
  cancelled: number;
  cancelledMinor: number;
}
interface Facet {
  value: string;
  label: string;
  sub: string | null;
  count: number;
}
interface OrderPage {
  rows: OrderRow[];
  total: number;
  all: number;
  summary: Totals;
  previousSummary: Totals | null;
  facets: Record<string, Facet[]>;
}
type Filters = { terminal: string[]; operator: string[]; method: string[]; status: string[] };
const NOF: Filters = { terminal: [], operator: [], method: [], status: [] };

const ROLE: Record<string, [string, string, string]> = {
  owner: ['Propriétaire', 'Toutes les entreprises et tous les établissements, exports compris.', 'workspace_premium'],
  admin: ['Administrateur', 'Toute l’organisation, exports compris.', 'admin_panel_settings'],
  manager: ['Gérant', 'Les ventes de son périmètre, exports compris.', 'how_to_reg'],
  viewer: ['Lecture seule', 'Consultation des ventes de son périmètre, sans export.', 'visibility'],
};

const m = (minor: number) => (minor || 0) / 1000;
const MODE: Record<string, string> = { dine_in: 'Sur place', takeaway: 'À emporter', counter: 'Comptoir' };
const pl = (n: number, w: string) => nf0.format(n) + ' ' + w + (n > 1 ? 's' : '');

export function useSalesVm(ctx: Ctx) {
  const { business, branchId, period, status, ui, open, setOpen, access } = ctx;
  const base = `/v1/organizations/${ctx.orgId}/businesses/${business.id}`;
  const [f, setF] = useState<Filters>(() => (ctx.salesFilter?.operator ? { ...NOF, operator: [ctx.salesFilter.operator] } : NOF));
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ k: 'date' | 'amount' | 'no' | 'emp'; dir: 1 | -1 }>({ k: 'date', dir: -1 });
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<OrderPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(!!ctx.salesFilter?.operator);
  const [dec, setDec] = useState(false);
  const [tbOn, setTbOn] = useState(true);
  const [disp, setDisp] = useState({ net: 0, gross: 0, disc: 0, ref: 0, orders: 0 });
  const [exp, setExp] = useState<{ kind: string; phase: 'run' | 'done'; w: number; file: string } | null>(null);
  const [order, setOrder] = useState<{ row: OrderRow; d: OrderDetail | null } | null>(null);
  const [orderOpen, setOrderOpen] = useState(false);
  const [oTab, setOTab] = useState<'detail' | 'hist' | 'receipt'>('detail');
  const [oOn, setOOn] = useState(true);
  const tblRef = useRef<HTMLElement>(null);
  const seq = useRef(0);

  useEffect(() => setPage(1), [branchId, period.from, period.to, f, q, sort, size]);

  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const p = new URLSearchParams({ from: period.from, to: period.to, sort: sort.k, dir: String(sort.dir), page: String(page), size: String(size) });
      if (!q.trim()) (p.set('prevFrom', period.prevFrom), p.set('prevTo', period.prevTo));
      if (branchId) p.set('branchId', branchId);
      if (q.trim()) p.set('q', q.trim());
      (Object.keys(f) as (keyof Filters)[]).forEach((k) => f[k].length && p.set(k, f[k].join(',')));
      const r = await api<OrderPage>('GET', `${base}/sales/orders?${p}`);
      if (n !== seq.current) return;
      setData(r);
      setError(false);
      setTbOn(false);
      requestAnimationFrame(() => requestAnimationFrame(() => setTbOn(true)));
    } catch {
      if (n === seq.current) setError(true);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [base, branchId, period.from, period.to, period.prevFrom, period.prevTo, f, q, sort, page, size]);
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  useEffect(() => {
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);

  // count-up of the summary (design tweenS)
  const sm = data?.summary;
  useEffect(() => {
    if (!sm) return;
    const target = { net: m(sm.netMinor), gross: m(sm.grossMinor), disc: m(sm.discountMinor), ref: m(sm.refundMinor), orders: sm.orders };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setDisp(target);
    let raf = 0;
    const t0 = performance.now();
    setDisp((from) => {
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / 950);
        const e = 1 - Math.pow(1 - k, 4);
        setDisp({ net: from.net + (target.net - from.net) * e, gross: from.gross + (target.gross - from.gross) * e, disc: from.disc + (target.disc - from.disc) * e, ref: from.ref + (target.ref - from.ref) * e, orders: from.orders + (target.orders - from.orders) * e });
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      return from;
    });
    return () => cancelAnimationFrame(raf);
  }, [sm]);

  const retry = useCallback(() => {
    if (retrying) return;
    setRetrying(true);
    void load().finally(() => setRetrying(false));
  }, [retrying, load]);

  const openOrder = useCallback(
    (row: OrderRow) => {
      setOrder({ row, d: null });
      setOrderOpen(true);
      api<OrderDetail>('GET', `${base}/sales/orders/${row.id}`)
        .then((d) => setOrder((cur) => (cur && cur.row.id === row.id ? { row, d } : cur)))
        .catch((e: unknown) => ctx.toast(e instanceof ApiError ? e.message : 'Détail indisponible', 'error'));
    },
    [base, ctx],
  );
  const closeOrder = useCallback(() => setOrderOpen(false), []);
  const rows0 = data?.rows ?? [];
  const stepOrder = (dir: number) => {
    if (!order) return;
    const i = rows0.findIndex((r) => r.id === order.row.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= rows0.length) return;
    setOOn(false);
    openOrder(rows0[j]!);
    requestAnimationFrame(() => requestAnimationFrame(() => setOOn(true)));
  };

  const startExport = async (kind: string) => {
    if (exp?.phase === 'run') return;
    setExp({ kind, phase: 'run', w: 0, file: '' });
    requestAnimationFrame(() => requestAnimationFrame(() => setExp((e) => (e ? { ...e, w: 100 } : e))));
    try {
      const p = new URLSearchParams({ from: period.from, to: period.to });
      if (branchId) p.set('branchId', branchId);
      const r = await downloadReport(`${base}/reports/${kind}?${p}`);
      setExp({ kind, phase: 'done', w: 100, file: `${r.file} · ${Math.max(1, Math.round(r.bytes / 1024))} Ko` });
      ctx.toast('Export CSV prêt · ' + r.file, 'table_view');
    } catch (e) {
      setExp(null);
      ctx.toast(e instanceof Error ? e.message : 'Export impossible', 'error');
    }
  };

  // ---------------------------------------------------------------- values
  const psm = data?.previousSummary ?? null;
  const isErr = error && !data;
  const branches = status?.branches.filter((b) => !b.archived) ?? [];
  const cur = branchId ? branches.find((b) => b.id === branchId) : undefined;
  const multiB = branches.length > 1;
  const anyF = !!(f.terminal.length || f.operator.length || f.method.length || f.status.length);
  const qOn = !!q.trim();
  const dash = (v: string) => (isErr ? '—' : v);
  const dl = (a: number, b: number | undefined) => (psm && !isErr ? delta(chg(a, b ?? 0)) : delta(null));
  const pctOf = (a: number, b: number) => (b > 0 ? nf1.format((a / b) * 100) + ' %' : '—');
  const reset = () => (setF(NOF), setQ(''), setOpen(null));
  const sum = {
    net: dash(tnd(disp.net)), netD: dl(sm?.netMinor ?? 0, psm?.netMinor), cmp: psm ? period.cmp + ' · ' + tnd(m(psm.netMinor)) + ' DT' : 'Comparaison suspendue pendant la recherche',
    orders: dash(nf0.format(Math.round(disp.orders))), ordD: dl(sm?.orders ?? 0, psm?.orders), ordPrev: psm ? 'contre ' + nf0.format(psm.orders) : '',
    aov: dash(tnd(sm && sm.orders ? m(sm.salesMinor) / sm.orders : 0)),
    gross: dash(tnd(disp.gross)), grossD: dl(sm?.grossMinor ?? 0, psm?.grossMinor), disc: dash(tnd(disp.disc)),
    discSub: pl(sm?.discountedOrders ?? 0, 'ticket') + ' · ' + pctOf(sm?.discountMinor ?? 0, sm?.grossMinor ?? 0) + ' du brut',
    ref: dash(tnd(disp.ref)), refSub: pl(sm?.refundedOrders ?? 0, 'ticket') + ' · ' + pctOf(sm?.refundMinor ?? 0, sm?.grossMinor ?? 0) + ' du brut', netFinal: dash(tnd(disp.net)),
  };

  // filter chips (facets counted by the server, each excluding its own filter)
  const opt = (o: { label: string; sub?: string | null; n?: number }, on: boolean, pick: () => void, multi: boolean) => ({
    label: o.label, sub: o.sub ?? '', hasSub: !!o.sub, n: o.n == null ? '' : nf0.format(o.n), boxR: multi ? '5px' : '50%', boxBg: on ? 'var(--accent)' : 'transparent', boxBd: on ? 'var(--accent)' : 'var(--line-2)',
    chk: on ? 1 : 0, fw: on ? 600 : 450, op: o.n === 0 && !on ? 0.45 : 1, pick,
  });
  const togF = (k: keyof Filters, v: string) => () => setF((s) => ({ ...s, [k]: s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v] }));
  const clrF = (k: keyof Filters) => () => (setF((s) => ({ ...s, [k]: [] })), setOpen(null));
  const mkChip = (i: number, id: string, label: string, title: string, opts: ReturnType<typeof opt>[], cfg: { val?: string; fixed?: boolean; active?: boolean; multi?: boolean; clear?: () => void }) => {
    const k = 'f-' + id;
    return {
      pop: k, p: popOf(open, k), toggle: cfg.fixed ? () => undefined : () => setOpen(open === k ? null : k), label, val: cfg.val ?? '', hasVal: !!cfg.val,
      bg: cfg.active ? 'var(--accent-soft)' : 'transparent', bd: cfg.active ? 'transparent' : 'var(--line-2)', bs: cfg.fixed ? 'dashed' : 'solid', lc: cfg.active ? 'var(--accent)' : 'var(--ink-3)',
      chev: cfg.fixed ? 'none' : 'block', clearable: !!cfg.active, clear: cfg.clear ?? (() => undefined), title, opts, foot: !!cfg.multi && !!cfg.active, cur: cfg.fixed ? 'default' : 'pointer',
      pl: ui.mobile && i % 2 ? 'auto' : '0', pr: ui.mobile && i % 2 ? '0' : 'auto', padR: cfg.active ? '6px' : '12px',
    };
  };
  const chips: ReturnType<typeof mkChip>[] = [];
  const chip = (id: string, label: string, title: string, opts: ReturnType<typeof opt>[], cfg: Parameters<typeof mkChip>[5]) => chips.push(mkChip(chips.length, id, label, title, opts, cfg));
  const many = (a: string[], list: { v: string; short: string }[]) => (a.length === 0 ? '' : a.length === 1 ? (list.find((o) => o.v === a[0])?.short ?? a[0]!) : a.length + ' sélectionnés');
  chip(
    'branch', 'Établissement', 'Établissements · ' + business.name,
    [opt({ label: 'Tous les établissements', sub: 'Vue consolidée' }, !branchId, () => (ctx.setBranch(null), setOpen(null)), false)].concat(
      branches.map((b) => opt({ label: b.name, sub: b.gatewayActive ? (b.online ? 'En ligne' : 'Déconnecté') : 'Aucune caisse activée' }, branchId === b.id, () => (ctx.setBranch(b.id), setOpen(null)), false)),
    ),
    { val: cur ? cur.name : multiB ? 'Tous' : (branches[0]?.name ?? ''), fixed: !multiB, active: !!cur, clear: () => (ctx.setBranch(null), setOpen(null)) },
  );
  const fc = data?.facets ?? {};
  const facetOpts = (k: keyof Filters, label: (x: Facet) => string, sub?: (x: Facet) => string | null) => {
    const list = (fc[k] ?? []).map((x) => ({ v: x.value, label: label(x), sub: sub ? sub(x) : x.sub, short: label(x), n: x.count }));
    // keep selected values visible even when no longer present
    f[k].forEach((v) => !list.some((o) => o.v === v) && list.push({ v, label: v, sub: null, short: v, n: 0 }));
    return list;
  };
  const tO = facetOpts('terminal', (x) => x.label);
  chip('term', 'Caisse', 'Caisses & terminaux', tO.map((o) => opt(o, f.terminal.includes(o.v), togF('terminal', o.v), true)), { multi: true, active: f.terminal.length > 0, val: many(f.terminal, tO), clear: clrF('terminal') });
  const eO = facetOpts('operator', (x) => x.label);
  chip('emp', 'Employé', 'Équipe', eO.map((o) => opt(o, f.operator.includes(o.v), togF('operator', o.v), true)), { multi: true, active: f.operator.length > 0, val: many(f.operator, eO), clear: clrF('operator') });
  const pO = facetOpts('method', (x) => (x.value === 'split' ? 'Paiement fractionné' : (METHOD[x.value]?.[0] ?? x.value)), (x) => (x.value === 'split' ? 'Plusieurs modes sur un ticket' : null));
  chip('pay', 'Paiement', 'Modes de paiement', pO.map((o) => opt(o, f.method.includes(o.v), togF('method', o.v), true)), { multi: true, active: f.method.length > 0, val: many(f.method, pO), clear: clrF('method') });
  const sCount = (v: string) => (fc.status ?? []).find((x) => x.value === v)?.count ?? 0;
  const sO = (
    [
      ['done', 'Payée'],
      ['open', 'En cours'],
      ['partial', 'Remboursée en partie'],
      ['refunded', 'Remboursée'],
      ['void', 'Annulée'],
    ] as const
  ).map(([v, label]) => ({ v, label, short: label, n: sCount(v) }));
  chip('status', 'Statut', 'Statut de la commande', sO.map((o) => opt(o, f.status.includes(o.v), togF('status', o.v), true)), { multi: true, active: f.status.length > 0, val: many(f.status, sO), clear: clrF('status') });

  // rows & pagination (server-side)
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / size));
  const goPage = (n: number) => {
    setPage(n);
    const el = tblRef.current;
    if (el) {
      const y = el.getBoundingClientRect().top + window.scrollY - 90;
      if (window.scrollY > y) window.scrollTo({ top: y, behavior: 'smooth' });
    }
  };
  const rows = rows0.map((t) => {
    const st = OST[t.status]!;
    const ps = PST[t.status]!;
    const dim = t.status === 'void' || t.status === 'refunded';
    const pr = t.status === 'partial';
    return {
      no: t.no, late: false, spot: t.place, time: hhmm(t.at), day: t.status === 'open' ? 'Table ouverte' : dayLabel(t.date, ctx.today), c3: multiB && !cur ? t.branchName : (t.terminalName ?? '—'),
      c3sub: multiB && !cur ? (t.terminalName ?? '—') : (MODE[t.mode] ?? t.mode), emp: t.operator, nItems: pl(t.items, 'article'), pay: payName(t), payIcon: payIcon(t), ps: t.status === 'partial' ? 'Remb. en partie' : ps[0], psC: ps[1],
      psD: t.status === 'done' || t.status === 'void' || t.status === 'refunded' ? 'none' : 'flex', st: st[0], stBg: st[1], stC: st[2],
      amount: tnd(m(t.status === 'void' || t.status === 'open' ? t.grossMinor - t.discountMinor : t.status === 'refunded' ? t.grossMinor - t.discountMinor : t.netMinor)), amtC: dim ? 'var(--ink-3)' : 'var(--ink)', amtDeco: dim ? 'line-through' : 'none',
      amtSub: t.status === 'open' ? 'provisoire' : pr ? '− ' + tnd(m(t.refundMinor)) + ' remb.' : t.discountMinor ? '− ' + tnd(m(t.discountMinor)) + ' remise' : '', subC: pr ? 'var(--neg)' : 'var(--ink-3)',
      bg: orderOpen && order?.row.id === t.id ? 'var(--hover)' : 'transparent', open: () => openOrder(t),
    };
  });
  const pgs: { label: string; go: () => void; bg: string; c: string; fw: number; cur: string }[] = [];
  const addP = (n: number) => pgs.push({ label: String(n), go: () => goPage(n), bg: n === page ? 'var(--solid)' : 'transparent', c: n === page ? 'var(--solid-ink)' : 'var(--ink-2)', fw: n === page ? 600 : 500, cur: 'pointer' });
  const gapP = () => pgs.push({ label: '…', go: () => undefined, bg: 'transparent', c: 'var(--ink-3)', fw: 400, cur: 'default' });
  if (!ui.mobile) {
    if (pages <= 7) for (let i = 1; i <= pages; i++) addP(i);
    else {
      addP(1);
      if (page > 3) gapP();
      for (let i = Math.max(2, page - 1); i <= Math.min(pages - 1, page + 1); i++) addP(i);
      if (page < pages - 2) gapP();
      addP(pages);
    }
  }
  const cols = (
    [
      ['no', 'Commande', null, false],
      ['date', 'Date', null, false],
      [null, multiB && !cur ? 'Établissement' : 'Caisse', null, false],
      ['emp', 'Employé', ui.sEmpF, false],
      [null, 'Paiement', null, false],
      [null, 'Statut', null, false],
      ['amount', 'Montant', null, true],
    ] as const
  ).map(([k, label, disp2, right]) => {
    const a = !!k && sort.k === k;
    return {
      label, disp: disp2 ?? 'flex', jc: right ? 'flex-end' : 'flex-start', color: a ? 'var(--ink)' : 'var(--ink-3)', arOp: a ? 1 : 0, rot: a && sort.dir > 0 ? 0 : 180, cur: k ? 'pointer' : 'default',
      sort: () => k && setSort((s) => (s.k === k ? { k, dir: (-s.dir) as 1 | -1 } : { k, dir: k === 'date' || k === 'amount' ? -1 : 1 })),
    };
  });
  const tState = isErr
    ? { show: true, icon: 'cloud_off', title: 'Commandes indisponibles', body: 'Le service de consultation ne répond pas. Les ventes restent enregistrées en toute sécurité sur les caisses.', cta: retrying ? 'Nouvelle tentative…' : 'Réessayer', run: retry }
    : loading && !data
      ? { show: false, icon: '', title: '', body: '', cta: '', run: () => undefined }
      : !data?.all
        ? { show: true, icon: 'event_busy', title: 'Aucune commande sur cette période', body: 'Aucun ticket n’a été enregistré. Essayez une autre période ou un autre établissement.', cta: 'Voir les 7 derniers jours', run: () => ctx.go('sales:7d') }
        : !total
          ? { show: true, icon: 'search_off', title: 'Aucune commande ne correspond', body: qOn ? 'Aucun numéro ne contient « ' + q.trim() + ' » avec les filtres actuels.' : 'Aucune commande pour cette combinaison de filtres.', cta: 'Réinitialiser les filtres', run: reset }
          : { show: false, icon: '', title: '', body: '', cta: '', run: () => undefined };

  const canExport = ctx.can('sales.export');
  const exports = (
    [
      ['orders', 'table_view', 'CSV · détail des commandes', 'Une ligne par ticket'],
      ['payments', 'payments', 'CSV · encaissements', 'Une ligne par paiement'],
    ] as const
  ).map(([kind, icon, title, sub]) => {
    const me = exp?.kind === kind;
    return {
      icon: canExport ? icon : 'lock', title, sub: canExport ? (me && exp!.phase === 'done' ? exp!.file : me ? 'Préparation du fichier…' : sub) : 'Réservé au propriétaire, aux administrateurs et aux gérants', op: canExport ? 1 : 0.55,
      rIcon: me ? (exp!.phase === 'done' ? 'check_circle' : 'progress_activity') : canExport ? 'download' : '', rC: me && exp!.phase === 'done' ? 'var(--pos)' : 'var(--ink-3)', spin: me && exp!.phase === 'run' ? 'spin 1s linear infinite' : 'none',
      w: me ? exp!.w : 0, barOp: me ? 1 : 0, tr: me && exp!.w > 0 ? 'width 1.3s cubic-bezier(.4,0,.2,1)' : 'none',
      run: canExport ? () => void startExport(kind) : () => ctx.toast('Export indisponible pour votre rôle', 'lock'),
    };
  });
  const RL = ROLE[access.role] ?? ROLE.viewer!;
  const offline = (cur ? [cur] : branches).filter((b) => b.gatewayActive && !b.online);
  const sales = {
    eyebrow: 'Ventes · ' + business.name,
    sub: loading && !data ? 'Chargement des commandes de ' + business.name + '…' : isErr ? 'Les commandes sont momentanément indisponibles.' : (cur ? business.name + ' ' + cur.name : multiB ? business.name + ' · ' + pl(branches.length, 'établissement') : business.name) + ' — ' + pl(sm?.orders ?? 0, 'commande') + ' payée' + ((sm?.orders ?? 0) > 1 ? 's' : '') + ' ' + period.lbl + '.',
    roleLabel: RL[0], roleDesc: RL[1], roleHead: 'Vos droits', roleHint: 'Ce que votre rôle permet sur ces ventes. Les droits se gèrent dans Équipe.', preview: false, exitPreview: () => undefined,
    roles: [
      { label: RL[0], desc: RL[1], icon: RL[2], bg: 'var(--hover)', check: 1, pick: () => setOpen(null) },
      { label: 'Consulter les ventes', desc: 'Commandes, paiements, remises, remboursements et annulations.', icon: 'receipt_long', bg: 'transparent', check: 1, pick: () => setOpen(null) },
      { label: 'Exporter', desc: canExport ? 'Fichiers CSV des ventes et des rapports.' : 'Non autorisé pour votre rôle.', icon: canExport ? 'download' : 'lock', bg: 'transparent', check: canExport ? 1 : 0, pick: () => setOpen(null) },
    ],
    exports, expSub: 'Période ' + period.chip.toLowerCase() + ' · ' + (cur ? cur.name : business.name) + (anyF || qOn ? ' · filtres non appliqués à l’export' : ''),
    sum, mask: false, chips, showChips: filtersOpen || anyF,
    fBtn: { bg: filtersOpen || anyF ? 'var(--accent-soft)' : 'var(--surface)', bd: filtersOpen || anyF ? 'transparent' : 'var(--line-2)', n: f.terminal.length + f.operator.length + f.method.length + f.status.length || '', ic: filtersOpen ? 'expand_less' : 'tune' },
    showDec: dec, decLabel: dec ? 'Masquer le détail' : 'Voir le détail du calcul', decRot: dec ? 180 : 0, anyFilter: anyF || qOn, q, qOn,
    count: loading && !data ? 'Chargement…' : pl(total, 'commande') + (anyF || qOn ? ' sur ' + nf0.format(data?.all ?? 0) : ''),
    fresh: 'Mis à jour à ' + clock(status?.at) + (offline.length ? ` · ${offline.map((b) => b.name).join(', ')} : chiffres à ${clock(offline[0]!.lastEventAt ?? offline[0]!.lastContactAt)}` : ''),
    freshC: offline.length ? 'var(--warn)' : 'var(--pos)', hasLate: false,
    cols, rows, showTable: !(loading && !data) && !tState.show,
    pending: offline.length && page === 1 && !anyF && !qOn ? { show: true, title: `${offline.map((b) => b.name).join(', ')} : ventes en attente de synchronisation.`, sub: 'Les tickets encaissés hors connexion apparaîtront ici dès la reconnexion.' } : { show: false, title: '', sub: '' },
    state: tState, skel: [70, 52, 64, 58, 72, 48, 66, 55].map((w) => ({ w })),
    tb: { op: tbOn ? 1 : 0, y: tbOn ? 0 : 6, tr: tbOn ? 'opacity .45s ease,transform .55s cubic-bezier(.22,1,.36,1)' : 'none' },
    pageInfo: !total ? '' : ui.mobile ? 'Page ' + page + ' / ' + pages : (page - 1) * size + 1 + '–' + Math.min(page * size, total) + ' sur ' + nf0.format(total), pages: pgs,
    sizes: [25, 50, 100].map((n) => ({ label: String(n), ...seg(size === n), pick: () => setSize(n) })), prevOp: page > 1 ? 1 : 0.35, nextOp: page < pages ? 1 : 0.35,
    prev: () => page > 1 && goPage(page - 1), next: () => page < pages && goPage(page + 1),
  };

  // order drawer
  const od = orderVals(order, orderOpen, oOn, oTab, setOTab, rows0, (page - 1) * size, total, ctx.today);

  return {
    ui, ...ctx.periodVm, p: { custom: popOf(open, 'custom') }, sales, od, loading: loading && !data, ready: !(loading && !data),
    stale: { show: false, title: '', body: '', open: () => undefined }, footNote: '',
    toggleFilters: () => (setFiltersOpen((v) => !v), setOpen(null)), toggleDec: () => setDec((v) => !v), pRole: popOf(open, 'role'), pExp: popOf(open, 'export'),
    toggleRole: () => setOpen(open === 'role' ? null : 'role'), toggleExport: () => setOpen(open === 'export' ? null : 'export'),
    setQuery: (e: ChangeEvent<HTMLInputElement>) => setQ(e.target.value), clearQuery: () => setQ(''), resetFilters: reset,
    closeOrder, oPrev: () => stepOrder(-1), oNext: () => stepOrder(1), tblRef, closePop: () => setOpen(null),
    escape: () => (orderOpen ? (closeOrder(), true) : false),
  };
}

function orderVals(
  order: { row: OrderRow; d: OrderDetail | null } | null, isOpen: boolean, oOn: boolean, oTab: string, setOTab: (t: 'detail' | 'hist' | 'receipt') => void,
  rows: OrderRow[], offset: number, total: number, today: string,
) {
  const od = {
    op: isOpen ? 1 : 0, pe: isOpen ? 'auto' : 'none', tf: isOpen ? 'translateX(0)' : 'translateX(104%)', has: !!order, pos: '', prevOp: 0.3, nextOp: 0.3, fxOp: oOn ? 1 : 0, fxY: oOn ? 0 : 10,
    fxTr: oOn ? 'opacity .35s ease,transform .5s cubic-bezier(.22,1,.36,1)' : 'none',
    no: '', st: '', stBg: '', stC: '', ps: '', psC: '', late: false, when: '', meta: [] as { k: string; v: string }[], tabs: [] as (ReturnType<typeof seg> & { label: string; pick: () => void })[], tDetail: true, tHist: false, tReceipt: false, tLocked: false,
    items: [] as { q: number; n: string; sub: string; mod: string; hasMod: boolean; line: string; tag: string; hasTag: boolean }[], totals: [] as { k: string; v: string }[], totalK: '', total: '', totalDeco: 'none', tva: '', ht: '',
    pays: [] as { icon: string; name: string; amt: string; d1: string; d2: string }[], noPay: false, payEmpty: '', note: '', syncIcon: 'cloud_done', syncC: 'var(--pos)', syncText: '',
    hist: [] as { time: string; title: string; sub: string; icon: string; c: string; tint: string; line: number }[],
    receipt: [] as { l: string; r: string; fw: number; pl: string; bt: string; pt: string; mt: string; jc: string; ta: string; fs: string; op: number }[],
    actions: [] as { label: string; icon: string; run: () => void; bg: string; color: string; border: string }[],
  };
  if (!order) return od;
  const o = order.row;
  const d = order.d;
  const idx = rows.findIndex((r) => r.id === o.id);
  const st = OST[o.status]!;
  const ps = PST[o.status]!;
  const T = (v: number) => tnd(m(v));
  const paid = o.grossMinor - o.discountMinor;
  Object.assign(od, {
    no: o.no, st: st[0], stBg: st[1], stC: st[2], ps: ps[0], psC: ps[1],
    when: dayLabel(o.date, today) + (o.status === 'open' ? ' · ouverte à ' : ' · clôturée à ') + hhmm(o.at) + ' · ' + o.branchName,
    pos: idx >= 0 ? nf0.format(offset + idx + 1) + ' / ' + nf0.format(total) : '', prevOp: idx > 0 ? 1 : 0.3, nextOp: idx >= 0 && idx < rows.length - 1 ? 1 : 0.3,
    meta: [
      ['Établissement', o.branchName],
      ['Caisse', o.terminalName ?? '—'],
      ['Employé', o.operator],
      ['Service', o.place],
      ['Ouverture', d ? hhmm(d.createdAt) : '…'],
      ['Couverts', d?.covers ? String(d.covers) : '—'],
    ].map(([k, v]) => ({ k: k!, v: v! })),
    tabs: (
      [
        ['detail', 'Détail'],
        ['hist', 'Historique'],
        ['receipt', 'Reçu'],
      ] as const
    ).map(([id, label]) => ({ label, ...seg(oTab === id), pick: () => setOTab(id) })),
    tDetail: oTab === 'detail', tHist: oTab === 'hist', tReceipt: oTab === 'receipt', tLocked: false,
    items: (d?.lines ?? []).map((l) => ({ q: l.quantity, n: l.name, sub: T(l.unitPriceMinor) + ' DT' + (l.quantity > 1 ? ' l’unité' : ''), mod: '', hasMod: false, line: T(l.lineTotalMinor), tag: '', hasTag: false })),
    totals: [{ k: 'Sous-total', v: T(o.grossMinor) }]
      .concat(o.discountMinor ? [{ k: 'Remise' + (o.discountReason ? ' · ' + o.discountReason : ''), v: '− ' + T(o.discountMinor) }] : [])
      .concat(o.refundMinor ? [{ k: o.status === 'refunded' ? 'Remboursement total' : 'Remboursement partiel', v: '− ' + T(o.refundMinor) }] : []),
    totalK: o.status === 'open' ? 'Total provisoire' : o.status === 'void' ? 'Total annulé' : 'Total net',
    total: T(o.status === 'void' || o.status === 'open' ? paid : o.netMinor), totalDeco: o.status === 'void' ? 'line-through' : 'none',
    pays: (d?.payments ?? []).map((p) => ({
      icon: METHOD[p.method]?.[1] ?? 'payments', name: METHOD[p.method]?.[0] ?? p.method, amt: T(p.amountMinor) + ' DT',
      d1: p.method === 'cash' ? (p.changeMinor > 0 ? 'Reçu ' + T(p.tenderedMinor) + ' · rendu ' + T(p.changeMinor) : 'Appoint exact') : (p.label ?? 'Paiement par carte'),
      d2: [hhmm(p.at), p.operator, p.terminal].filter(Boolean).join(' · '),
    })),
    noPay: !!d && d.payments.length === 0,
    payEmpty: o.status === 'open' ? 'En attente d’encaissement — la commande est encore ouverte.' : 'Aucun encaissement : commande annulée avant paiement.',
    note: o.status === 'open' ? 'Commande en cours sur la caisse — consultation uniquement depuis le tableau de bord.' : 'Commande clôturée — historique en lecture seule. Corrections et remboursements s’effectuent sur la caisse et sont tracés.',
    syncIcon: o.status === 'open' ? 'sync' : 'cloud_done', syncC: 'var(--pos)',
    syncText: o.status === 'open' ? 'Commande ouverte — mise à jour à chaque synchronisation de la caisse.' : 'Reçue de la passerelle de ' + o.branchName + ' après l’encaissement (' + hhmm(o.at) + ').',
  });
  const ICON: Record<string, [string, string | null]> = { open: ['add_circle', null], sent: ['skillet', null], discount: ['sell', 'var(--accent)'], payment: ['payments', 'var(--pos)'], refund: ['undo', 'var(--neg)'], cancel: ['cancel', 'var(--neg)'] };
  od.hist = (d?.history ?? []).map((h, i, a) => {
    const [icon, c] = ICON[h.kind] ?? ['info', null];
    return { time: hhmm(h.at), title: h.title, sub: h.sub, icon, c: c ?? 'var(--ink-2)', tint: c ? 'color-mix(in oklab,' + c + ' 14%,transparent)' : 'var(--hover)', line: i < a.length - 1 ? 1 : 0 };
  });
  // receipt preview (duplicate, not a fiscal document)
  const RW = od.receipt;
  const L = (l: string, r = '', f: { b?: boolean; i?: boolean; sep?: boolean; c?: boolean; big?: boolean; m?: boolean } = {}) =>
    RW.push({ l, r, fw: f.b ? 700 : 400, pl: f.i ? '14px' : '0', bt: f.sep ? '1px dashed rgba(42,37,32,.35)' : '0', pt: f.sep ? '10px' : '0', mt: f.sep ? '10px' : '0', jc: f.c ? 'center' : 'space-between', ta: f.c ? 'center' : 'left', fs: f.big ? '14.5px' : '12px', op: f.m ? 0.62 : 1 });
  if (d) {
    const [y, mo, da] = o.date.split('-');
    L(d.businessName.toUpperCase(), '', { c: true, b: true, big: true });
    L(o.branchName, '', { c: true });
    L('Ticket', o.no, { sep: true });
    L('Date', `${da}/${mo}/${y} ${hhmm(o.at)}`);
    L('Caisse', [o.terminalName, o.operator].filter(Boolean).join(' · '));
    L('Service', o.place);
    d.lines.forEach((l, i) => {
      L(l.quantity + ' × ' + l.name, T(l.lineTotalMinor), i === 0 ? { sep: true } : {});
      if (l.quantity > 1) L(l.quantity + ' × ' + T(l.unitPriceMinor), '', { i: true, m: true });
    });
    L('Sous-total', T(o.grossMinor), { sep: true });
    if (o.discountMinor) L('Remise', '−' + T(o.discountMinor));
    L(o.status === 'open' ? 'TOTAL PROVISOIRE' : 'TOTAL', T(paid), { b: true, big: true });
    d.payments.forEach((p, i) => {
      L(METHOD[p.method]?.[0] ?? p.method, T(p.amountMinor), i === 0 ? { sep: true } : {});
      if (p.changeMinor > 0) L('Rendu', T(p.changeMinor), { m: true });
    });
    if (o.refundMinor) L(o.status === 'refunded' ? 'REMBOURSÉ' : 'Remboursement partiel', '−' + T(o.refundMinor), { sep: true, b: true });
    if (o.status === 'void') L('COMMANDE ANNULÉE', '', { sep: true, c: true, b: true });
    if (o.status === 'open') L('ADDITION — NON ENCAISSÉE', '', { sep: true, c: true, b: true });
    L('Duplicata · aperçu non fiscal', '', { sep: true, c: true, m: true });
  }
  od.actions = d
    ? [{ label: 'Imprimer le reçu', icon: 'print', run: () => printReceipt(o.no, RW), bg: 'var(--solid)', color: 'var(--solid-ink)', border: 'var(--solid)' }]
    : [];
  return od;
}

/** Prints the receipt preview in its own window (a duplicate, not a fiscal document). */
function printReceipt(no: string, rows: { l: string; r: string; fw: number; jc: string; ta: string; fs: string; op: number; bt: string; pt: string; mt: string; pl: string }[]) {
  const w = window.open('', '_blank', 'width=420,height=640');
  if (!w) return;
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  w.document.write(
    `<!doctype html><meta charset="utf-8"><title>Reçu ${esc(no)}</title><body style="font:12px ui-monospace,Menlo,Consolas,monospace;width:300px;margin:16px auto;color:#2a2520">` +
      rows
        .map((r) => `<div style="display:flex;justify-content:${r.jc};text-align:${r.ta};font-weight:${r.fw};font-size:${r.fs};opacity:${r.op};border-top:${r.bt};padding-top:${r.pt};margin-top:${r.mt};padding-left:${r.pl};gap:12px"><span>${esc(r.l)}</span>${r.r ? `<span>${esc(r.r)}</span>` : ''}</div>`)
        .join('') +
      '</body>',
  );
  w.document.close();
  w.focus();
  w.print();
}
export type SalesVM = ReturnType<typeof useSalesVm>;
