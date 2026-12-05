import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { api, ApiError } from '../api';
import type { Ctx, DashboardAlert } from './context';
import { chg, clock, dayLabel, delta, diffDays, dLong, dShort, DOWL, emp, hhmm, MONTHSL, nf0, nf1, noState, popOf, seg, tnd } from './dash';
import { type OrderDetail, orderDrawer, type OrderRow, statusOf } from './orders';

/** Phase 2.4H (doc 29): the "Vue d'ensemble" view model — the design's renderVals on /sales/overview and /status. */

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
export interface Overview {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  bucket: 'hour' | 'day' | 'week';
  current: Totals;
  previous: Totals;
  buckets: { key: string; netMinor: number; orders: number; prevNetMinor: number; prevOrders: number }[];
  services: { name: string; hours: string; from: number; to: number; netMinor: number; orders: number; prevNetMinor: number }[];
  products: { productId: string; name: string; category: string | null; quantity: number; revenueMinor: number }[];
  payments: { method: string; amountMinor: number; refundMinor: number; count: number }[];
  branches: { branchId: string; name: string; netMinor: number; orders: number; prevNetMinor: number; prevOrders: number }[];
  recent: OrderRow[];
  currency: string;
  at: string;
}

export const SEV: Record<string, [string, string, number]> = { crit: ['var(--neg)', 'var(--neg-soft)', 0], warn: ['var(--warn)', 'var(--warn-soft)', 1], info: ['var(--ink-2)', 'var(--hover)', 2] };
export const PAY: Record<string, [string, string, string]> = { cash: ['Espèces', 'payments', 'var(--accent)'], card: ['Carte bancaire', 'credit_card', 'var(--ink-2)'] };

const m = (minor: number) => (minor || 0) / 1000;

export function useOverviewVm(ctx: Ctx, first: string) {
  const { business, branchId, period, status, ui, open, setOpen } = ctx;
  const base = `/v1/organizations/${ctx.orgId}/businesses/${business.id}`;
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [grown, setGrown] = useState(false);
  const [metric, setMetric] = useState<'net' | 'orders'>('net');
  const [showPrev, setShowPrev] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const [payHover, setPayHover] = useState<number | null>(null);
  const [prodSort, setProdSort] = useState<'rev' | 'qty'>('rev');
  const [alertFilter, setAlertFilter] = useState<'all' | 'stock' | 'offline' | 'cash'>('all');
  const [ovDetail, setOvDetail] = useState(false);
  const [disp, setDisp] = useState({ net: 0, orders: 0, aov: 0 });
  const [drawer, setDrawer] = useState<{ type: 'tx'; d: OrderDetail | null; row: OrderRow } | { type: 'alert'; a: DashboardAlert } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setGrown(false);
    try {
      const q = new URLSearchParams({ from: period.from, to: period.to, prevFrom: period.prevFrom, prevTo: period.prevTo });
      if (branchId) q.set('branchId', branchId);
      const o = await api<Overview>('GET', `${base}/sales/overview?${q}`);
      if (n !== seq.current) return;
      setData(o);
      setError(false);
    } catch {
      if (n === seq.current) setError(true);
    } finally {
      if (n === seq.current) {
        setLoading(false);
        requestAnimationFrame(() => requestAnimationFrame(() => setGrown(true)));
      }
    }
  }, [base, branchId, period.from, period.to, period.prevFrom, period.prevTo]);
  useEffect(() => void load(), [load]);
  // Freshness: the figures follow the branches' uploads; refreshed every minute while the page is open.
  useEffect(() => {
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);

  // The design's count-up of the hero figures.
  const K = data?.current;
  useEffect(() => {
    if (!K) return;
    const to = { net: m(K.netMinor), orders: K.orders, aov: K.orders ? m(K.salesMinor) / K.orders : 0 };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setDisp(to);
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 900);
      const e = 1 - Math.pow(1 - k, 3);
      setDisp({ net: to.net * e, orders: to.orders * e, aov: to.aov * e });
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [K]);

  const retry = useCallback(() => {
    if (retrying) return;
    setRetrying(true);
    void load().finally(() => setRetrying(false));
  }, [retrying, load]);

  const openOrder = useCallback(
    (row: OrderRow) => {
      setDrawer({ type: 'tx', d: null, row });
      setDrawerOpen(true);
      api<OrderDetail>('GET', `${base}/sales/orders/${row.id}`)
        .then((d) => setDrawer((cur) => (cur?.type === 'tx' && cur.row.id === row.id ? { ...cur, d } : cur)))
        .catch((e: unknown) => ctx.toast(e instanceof ApiError ? e.message : 'Détail indisponible', 'error'));
    },
    [base, ctx],
  );
  const openAlert = useCallback((a: DashboardAlert) => {
    setDrawer({ type: 'alert', a });
    setDrawerOpen(true);
  }, []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  // ---------------------------------------------------------------- values
  const branches = status?.branches.filter((b) => !b.archived) ?? [];
  const cur = branchId ? branches.find((b) => b.id === branchId) : undefined;
  const sel = cur ? [cur] : branches;
  const single = sel.length <= 1;
  const P = data?.previous;
  const hasData = !!K && (K.orders > 0 || K.refundMinor > 0);
  const pState = loading && !data ? 'loading' : error ? 'error' : !hasData ? 'empty' : 'ok';
  const isErr = error && !data;
  const offline = sel.filter((b) => b.gatewayActive && !b.online);
  const noGateway = sel.filter((b) => !b.gatewayActive);
  const show = (v: number) => (loading && !data ? '—' : tnd(v));
  const aov = (t?: Totals) => (t && t.orders ? m(t.salesMinor) / t.orders : 0);

  const head = {
    eyebrow: `Vue d’ensemble · ${longDate(ctx.today)}`,
    greet: new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir',
    first,
    sub:
      loading && !data
        ? `Chargement des données de ${business.name}…`
        : isErr
          ? 'Les indicateurs sont momentanément indisponibles.'
          : !hasData
            ? 'Aucune vente enregistrée sur cette période.'
            : (() => {
                const dd = chg(K!.netMinor, P!.netMinor);
                const scope = single ? (cur ? `${business.name} ${cur.name}` : business.name) : `${business.name} · ${sel.length} établissements`;
                return `${scope} — ${tnd(m(K!.netMinor))} DT de chiffre d’affaires ${period.lbl}${dd == null ? '' : ', ' + (dd >= 0 ? 'en hausse de ' : 'en baisse de ') + nf1.format(Math.abs(dd)) + ' % ' + period.cmp.replace('comparé', 'par rapport')}.`;
              })(),
  };

  const kpi = {
    net: isErr ? '—' : tnd(disp.net),
    netD: isErr || !K || !P ? delta(null) : delta(chg(K.netMinor, P.netMinor)),
    cmp: period.cmp,
    netPrev: tnd(m(P?.netMinor ?? 0)),
    gross: show(m(K?.grossMinor ?? 0)),
    disc: show(m(K?.discountMinor ?? 0)),
    ref: show(m(K?.refundMinor ?? 0)),
    netFinal: show(m(K?.netMinor ?? 0)),
    side: [
      { label: 'Commandes', val: isErr ? '—' : nf0.format(Math.round(disp.orders)), unit: '', d: delta(K && P ? chg(K.orders, P.orders) : null), prev: 'contre ' + nf0.format(P?.orders ?? 0) },
      { label: 'Ticket moyen', val: isErr ? '—' : tnd(disp.aov), unit: 'DT', d: delta(K && P ? chg(aov(K), aov(P)) : null), prev: 'contre ' + tnd(aov(P)) + ' DT' },
    ],
  };

  // chart (buckets of the server; labels like the design)
  const bk = (data?.buckets ?? []).map((b) => {
    const isHour = data!.bucket === 'hour';
    const isNow = isHour ? period.to === ctx.today && Number(b.key) === new Date().getHours() : data!.bucket === 'day' && b.key === ctx.today;
    const future = isHour ? period.to === ctx.today && Number(b.key) > new Date().getHours() : b.key > ctx.today;
    const label = isHour ? `${b.key}h` : data!.bucket === 'week' ? dShort(b.key) : period.range === '7d' ? DOWL[new Date(b.key + 'T00:00:00Z').getUTCDay()]!.slice(0, 3) + '.' : String(Number(b.key.slice(8)));
    const title = isHour ? `${b.key}:00 – ${Number(b.key) + 1}:00` : data!.bucket === 'week' ? `Semaine du ${dShort(b.key)}` : dayLabel(b.key, ctx.today);
    return { label, title, now: isNow, future, c: { net: m(b.netMinor), orders: b.orders }, p: { net: m(b.prevNetMinor), orders: b.prevOrders } };
  });
  const val = (o: { net: number; orders: number }) => (metric === 'net' ? o.net : o.orders);
  const mx = Math.max(1, ...bk.map((b) => Math.max(val(b.c), showPrev ? val(b.p) : 0)));
  const raw = mx / 4;
  const pw = Math.pow(10, Math.floor(Math.log10(raw)));
  const nn = raw / pw;
  const stp = (nn <= 1 ? 1 : nn <= 2 ? 2 : nn <= 2.5 ? 2.5 : nn <= 5 ? 5 : 10) * pw;
  const top = stp * 4;
  const fmtV = (v: number) => (metric === 'orders' ? nf0.format(Math.round(v)) + ' commandes' : tnd(v) + ' DT');
  const n = bk.length;
  const bars = bk.map((b, i) => {
    const c = val(b.c);
    const p = val(b.p);
    const h = grown && !isErr ? (c / top) * 100 : 0;
    const ph = grown && !isErr ? (p / top) * 100 : 0;
    const hov = hover === i;
    const every = n > 20 ? 5 : n > 12 ? 2 : 1;
    return {
      label: i % every === 0 || hov ? b.label : '', h, ph, delay: i * (n > 20 ? 14 : 24), hover: hov, hl: hov ? 1 : 0,
      fill: b.now ? 'repeating-linear-gradient(135deg,var(--accent) 0 3px,color-mix(in oklab,var(--accent) 50%,transparent) 3px 6px)' : 'var(--accent)',
      op: hover == null || hov ? 1 : 0.38, lc: hov ? 'var(--ink)' : 'var(--ink-3)', lw: hov ? 600 : 400, tipB: Math.max(h, showPrev ? ph : 0), tipX: i < 2 ? '-22%' : i > n - 3 ? '-78%' : '-50%',
      tTitle: b.title + (b.now ? ' · en cours' : b.future ? ' · à venir' : ''), tVal: b.future ? '—' : fmtV(c), tPrev: (period.kind === 'hour' ? period.ghost : 'Avant') + ' : ' + fmtV(p), tDelta: b.future ? '' : delta(chg(c, p)).txt,
      enter: () => setHover((h0) => (h0 === i ? h0 : i)),
    };
  });
  const peak = bk.reduce((a, b, i) => (val(b.c) > val(bk[a]!.c) ? i : a), 0);
  const sumB = (k: 'c' | 'p') => bk.reduce((a, b) => ({ net: a.net + b[k].net, orders: a.orders + b[k].orders }), { net: 0, orders: 0 });
  const chart = {
    sub: period.sub, ticks: [0, 1, 2, 3, 4].map((i) => ({ b: i * 25, label: nf0.format(i * stp) })), bars, gap: n > 20 ? 4 : n > 10 ? 8 : 14, inset: n > 20 ? 8 : n > 10 ? 14 : 22, prevOp: showPrev ? 1 : 0,
    curLabel: period.curL, curTotal: fmtV(val(sumB('c'))), prevLabel: period.ghost, prevTotal: fmtV(val(sumB('p'))), peak: hasData && bk.length ? `Pic : ${bk[peak]!.title} · ${fmtV(val(bk[peak]!.c))}` : '',
  };
  const chartState =
    pState === 'error'
      ? emp('cloud_off', 'Données indisponibles', 'Le service d’analyse ne répond pas. Vos ventes restent enregistrées en toute sécurité sur les caisses.', retrying ? 'Nouvelle tentative…' : 'Réessayer', retry)
      : pState === 'empty'
        ? noGateway.length === sel.length && sel.length > 0
          ? emp('storefront', 'Pas encore de ventes', `${cur ? cur.name : 'Cet établissement'} n’a pas encore de caisse activée. Les ventes apparaîtront ici dès le premier ticket encaissé.`, 'Configurer les caisses', () => ctx.go('places'))
          : emp('event_busy', 'Aucune vente sur cette période', 'Essayez une autre période ou un autre établissement.', 'Voir les 7 derniers jours', () => ctx.go('overview:7d'))
        : noState;

  // performance: branches (several) or services of the day (one branch)
  const KN = m(K?.netMinor ?? 0);
  let perf;
  if (!single) {
    const rowsB = data?.branches ?? [];
    const maxNet = Math.max(1, ...rowsB.map((r) => m(r.netMinor)));
    perf = {
      title: 'Vos établissements', sub: 'Chiffre d’affaires et évolution, ' + period.cmp, c1: 'Établissement', actionLabel: 'Établissements', action: () => ctx.go('places'),
      rows: [...rowsB]
        .sort((a, b) => b.netMinor - a.netMinor)
        .map((r, i) => {
          const st = status?.branches.find((b) => b.id === r.branchId);
          const off = !!st && st.gatewayActive && !st.online;
          const none = !!st && !st.gatewayActive;
          const dl = delta(chg(r.netMinor, r.prevNetMinor));
          return {
            name: r.name, status: none ? 'Aucune caisse activée' : off ? `Déconnecté · chiffres à ${clock(st!.lastEventAt ?? st!.lastContactAt)}` : `${st?.terminals.filter((t) => t.status === 'active').length ?? 0} caisses connectées`,
            stColor: off ? 'var(--warn)' : 'var(--ink-3)', w: grown ? (m(r.netMinor) / maxNet) * 100 : 0, delay: i * 90, share: KN ? nf0.format((m(r.netMinor) / KN) * 100) + ' %' : '—',
            fill: off ? 'repeating-linear-gradient(135deg,var(--accent) 0 3px,color-mix(in oklab,var(--accent) 35%,transparent) 3px 6px)' : 'var(--accent)',
            net: tnd(m(r.netMinor)) + ' DT', delta: r.prevNetMinor ? dl.txt : 'Pas de données', dColor: r.prevNetMinor ? dl.c : 'var(--ink-3)', orders: nf0.format(r.orders),
            aov: tnd(r.orders ? m(r.netMinor) / r.orders : 0) + ' DT', cursor: 'pointer', hover: 'transparent', pick: () => ctx.setBranch(r.branchId),
          };
        }),
    };
  } else {
    const svc = data?.services ?? [];
    const ms = Math.max(1, ...svc.map((v) => m(v.netMinor)));
    const today = period.range === 'today';
    const hourNow = new Date().getHours();
    perf = {
      title: 'Par moment de la journée', sub: (cur ? cur.name : (sel[0]?.name ?? business.name)) + ' · établissement unique ou sélectionné', c1: 'Service',
      actionLabel: branches.length > 1 ? 'Tous les établissements' : 'Établissement', action: () => (branches.length > 1 ? ctx.setBranch(null) : ctx.go('places')),
      rows: svc.map((v, i) => {
        const fut = today && v.from > hourNow;
        const now = today && v.from <= hourNow && v.to >= hourNow;
        const dl = delta(chg(v.netMinor, v.prevNetMinor));
        return {
          name: v.name, status: v.hours + (now ? ' · en cours' : fut ? ' · à venir' : ''), stColor: now ? 'var(--accent)' : 'var(--ink-3)', w: grown ? (m(v.netMinor) / ms) * 100 : 0, delay: i * 90,
          share: KN ? nf0.format((m(v.netMinor) / KN) * 100) + ' %' : '—',
          fill: now ? 'repeating-linear-gradient(135deg,var(--accent) 0 3px,color-mix(in oklab,var(--accent) 45%,transparent) 3px 6px)' : 'var(--accent)',
          net: fut ? '—' : tnd(m(v.netMinor)) + ' DT', delta: fut ? 'À venir' : dl.txt, dColor: fut ? 'var(--ink-3)' : dl.c, orders: fut ? '—' : nf0.format(v.orders),
          aov: fut ? '' : tnd(v.orders ? m(v.netMinor) / v.orders : 0) + ' DT', cursor: 'default', hover: 'transparent', pick: () => undefined,
        };
      }),
    };
  }
  const pMsg = { show: pState === 'empty' || pState === 'error', text: pState === 'error' ? 'Impossible de charger ces données.' : 'Aucune donnée sur cette période.' };

  // payments (cash and card: the methods the tills take)
  const pays = (data?.payments ?? []).filter((p) => p.amountMinor > 0);
  const payTotal = pays.reduce((a, p) => a + p.amountMinor, 0);
  const lead = [...pays].sort((a, b) => b.amountMinor - a.amountMinor)[0];
  const pay = {
    sub: nf0.format(pays.reduce((a, p) => a + p.count, 0)) + ' transactions · ' + tnd(m(payTotal)) + ' DT',
    leadPct: lead && payTotal ? nf0.format((lead.amountMinor / payTotal) * 100) + ' %' : '—',
    leadText: lead ? 'des encaissements en ' + (PAY[lead.method]?.[0] ?? lead.method).toLowerCase() : 'aucun encaissement sur cette période',
    segs: pays.map((p, i) => ({
      name: PAY[p.method]?.[0] ?? p.method, color: PAY[p.method]?.[2] ?? 'var(--c-stone)', grow: grown ? ((p.amountMinor / payTotal) * 100).toFixed(2) : 1, op: payHover == null || payHover === i ? 1 : 0.35,
      pctStr: nf1.format((p.amountMinor / payTotal) * 100) + ' %', amount: tnd(m(p.amountMinor)) + ' DT', count: nf0.format(p.count) + ' transactions', enter: () => setPayHover((h) => (h === i ? h : i)),
    })),
  };

  const byRev = prodSort === 'rev';
  const prs = [...(data?.products ?? [])].sort((a, b) => (byRev ? b.revenueMinor - a.revenueMinor : b.quantity - a.quantity)).slice(0, 6);
  const pmax = Math.max(1, ...prs.map((p) => (byRev ? p.revenueMinor : p.quantity)));
  const prod = {
    sub: (byRev ? 'Par chiffre d’affaires' : 'Par quantité vendue') + ' · ' + period.chip.toLowerCase(),
    rows: prs.map((p, i) => ({
      rank: String(i + 1).padStart(2, '0'), name: p.name, cat: p.category ?? '—', w: grown ? ((byRev ? p.revenueMinor : p.quantity) / pmax) * 100 : 0, delay: i * 70,
      primary: byRev ? tnd(m(p.revenueMinor)) + ' DT' : nf0.format(p.quantity) + ' vendus', secondary: byRev ? nf0.format(p.quantity) + ' vendus' : tnd(m(p.revenueMinor)) + ' DT',
    })),
  };
  const prodSorts = (
    [
      ['rev', 'Montant'],
      ['qty', 'Quantité'],
    ] as const
  ).map(([id, label]) => ({ label, ...seg(prodSort === id), pick: () => setProdSort(id) }));

  const recent = data?.recent ?? [];
  const tx = {
    sub: (period.to === ctx.today ? 'Derniers tickets d’aujourd’hui' : 'Derniers tickets du ' + dLong(period.to)) + (single ? '' : ' · tous établissements'),
    col2: single ? 'Service' : 'Établissement',
    pending: offline.length
      ? { show: true, title: `${offline.map((b) => b.name).join(', ')} : ventes en attente de synchronisation.`, sub: 'Les tickets encaissés hors ligne apparaîtront ici dès le retour de la connexion.' }
      : { show: false, title: '', sub: '' },
    rows: recent.map((t) => {
      const s = statusOf(t.status);
      return {
        no: t.no, caisse: t.terminalName ?? 'Caisse', c2: single ? t.place : t.branchName, c2sub: single ? 'Servi par ' + t.operator.split(' ')[0] : t.place, time: hhmm(t.at),
        pay: t.methods.length > 1 ? 'Mixte' : (PAY[t.methods[0] ?? '']?.[0] ?? '—'), payIcon: t.methods.length > 1 ? 'call_split' : (PAY[t.methods[0] ?? '']?.[1] ?? 'remove'),
        status: s.label, stBg: s.bg, stC: s.c, amount: (t.status === 'refunded' ? '− ' : '') + tnd(m(t.status === 'refunded' ? t.refundMinor : t.netMinor)), amtC: t.status === 'refunded' ? 'var(--ink-3)' : 'var(--ink)',
        open: () => openOrder(t),
      };
    }),
  };

  // alerts (real: offline branches, cash differences, stock thresholds)
  const selIds = new Set(sel.map((b) => b.id));
  const act = (status?.alerts ?? []).filter((a) => selIds.has(a.branchId)).sort((a, b) => SEV[a.severity]![2] - SEV[b.severity]![2]);
  const fl = act.filter((a) => alertFilter === 'all' || a.type === alertFilter);
  const alertFilters = (
    [
      ['all', 'Toutes'],
      ['stock', 'Stock'],
      ['offline', 'Caisses'],
      ['cash', 'Écarts'],
    ] as const
  ).map(([id, label]) => {
    const a = alertFilter === id;
    return { label, n: id === 'all' ? act.length : act.filter((x) => x.type === id).length, bg: a ? 'var(--solid)' : 'transparent', color: a ? 'var(--solid-ink)' : 'var(--ink-2)', border: a ? 'var(--solid)' : 'var(--line-2)', pick: () => setAlertFilter(id) };
  });
  const bName = (id: string) => status?.branches.find((b) => b.id === id)?.name ?? '';
  const alerts = fl.map((a) => ({ title: a.title, meta: a.meta, time: clock(a.at), icon: a.icon, where: bName(a.branchId), color: SEV[a.severity]![0], tint: SEV[a.severity]![1], open: () => openAlert(a) }));
  const crit = act.filter((a) => a.severity === 'crit').length;

  const stale = offline.length
    ? {
        show: !loading || !!data,
        title: `${offline.map((b) => b.name).join(', ')} : chiffres arrêtés à ${clock(offline[0]!.lastEventAt ?? offline[0]!.lastContactAt)}.`,
        body: 'La caisse est déconnectée. Les ventes faites sur place depuis n’apparaissent pas encore ici ; elles arriveront automatiquement à la reconnexion.',
        open: () => {
          const a = act.find((x) => x.type === 'offline');
          if (a) openAlert(a);
          else ctx.go('places');
        },
      }
    : { show: false, title: '', body: '', open: () => undefined };

  // drawer
  const btn = (label: string, icon: string, run: () => void, primary = false) => ({ label, icon, run, spin: 'none', bg: primary ? 'var(--solid)' : 'transparent', color: primary ? 'var(--solid-ink)' : 'var(--ink)', border: primary ? 'var(--solid)' : 'var(--line-2)' });
  const dr = {
    op: drawerOpen ? 1 : 0, pe: drawerOpen ? 'auto' : 'none', tf: drawerOpen ? 'translateX(0)' : 'translateX(104%)', kicker: drawer?.type === 'tx' ? 'Détail de la transaction' : 'Alerte opérationnelle',
    isTx: drawer?.type === 'tx', isAlert: drawer?.type === 'alert',
    tx: drawer?.type === 'tx' ? orderDrawer(drawer.row, drawer.d, ctx.today) : { no: '', status: '', stBg: '', stC: '', when: '', total: '', tva: '', meta: [] as { k: string; v: string }[], items: [] as { q: number; n: string; sub: string; t: string }[], syncIcon: '', syncC: '', syncText: '' },
    al:
      drawer?.type === 'alert'
        ? { title: drawer.a.title, icon: drawer.a.icon, where: bName(drawer.a.branchId), time: 'signalé à ' + clock(drawer.a.at), desc: drawer.a.description, color: SEV[drawer.a.severity]![0], tint: SEV[drawer.a.severity]![1], rows: drawer.a.rows.map((r) => ({ k: r.key, v: r.value })) }
        : { title: '', icon: '', where: '', time: '', desc: '', color: '', tint: '', rows: [] as { k: string; v: string }[] },
    actions:
      drawer?.type === 'tx'
        ? [btn('Voir dans Ventes', 'receipt_long', () => (closeDrawer(), ctx.go('sales')), true)]
        : drawer?.type === 'alert'
          ? drawer.a.type === 'stock'
            ? [btn('Fermer', 'close', closeDrawer), btn('Voir le stock', 'arrow_forward', () => (closeDrawer(), ctx.go('stock')), true)]
            : drawer.a.type === 'cash'
              ? [btn('Fermer', 'close', closeDrawer), btn('Voir les sessions de caisse', 'arrow_forward', () => (closeDrawer(), ctx.go('reports')), true)]
              : [btn('Fermer', 'close', closeDrawer), btn('Voir l’établissement', 'arrow_forward', () => (closeDrawer(), ctx.go('places')), true)]
          : [],
  };

  const pv = ctx.periodVm;
  return {
    ui, p: { custom: popOf(open, 'custom') }, ...pv,
    head, kpi, chart, chartOk: pState === 'ok' || pState === 'loading', chartState,
    metrics: (
      [
        ['net', 'Ventes'],
        ['orders', 'Commandes'],
      ] as const
    ).map(([id, label]) => ({ label, ...seg(metric === id), pick: () => setMetric(id) })),
    prevSw: { track: showPrev ? 'var(--accent)' : 'var(--line-2)', x: showPrev ? 14 : 2 },
    perf, pOk: pState === 'ok', pMsg, skRows: [{ w: 72 }, { w: 56 }, { w: 64 }], pay, prod, prodSorts, tx,
    alerts, alertFilters, alertsEmpty: alerts.length === 0,
    alertsSub: act.length ? `${act.length} active${act.length > 1 ? 's' : ''}${crit ? ' · ' + crit + ' critique' + (crit > 1 ? 's' : '') : ''}` : 'aucune alerte',
    footNote: 'Mis à jour à ' + clock(data?.at) + (offline.length ? ` · ${offline.map((b) => b.name).join(', ')} : chiffres à ${clock(offline[0]!.lastEventAt ?? offline[0]!.lastContactAt)}` : ''),
    dr, stale, errorBanner: isErr, retrySpin: retrying ? 'spin 1s linear infinite' : 'none', loading: loading && !data, ready: !(loading && !data), retry,
    ovDetail, toggleOvDetail: () => setOvDetail((v) => !v), detailBtn: { label: ovDetail ? 'Masquer le détail' : 'Voir le détail : remises, remboursements, paiements', rot: ovDetail ? 180 : 0 },
    togglePrev: () => setShowPrev((v) => !v), chartLeave: () => setHover(null), payLeave: () => setPayHover(null),
    closeDrawer, closePop: () => setOpen(null), goSales: () => ctx.go('sales'),
    escape: () => (drawerOpen ? (closeDrawer(), true) : false),
  };
}

export function longDate(isoDay: string) {
  const d = new Date(isoDay + 'T00:00:00Z');
  return `${DOWL[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHSL[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The design's shared period controls (Vue d'ensemble and Ventes): presets, custom range popover (90 days max). */
export function periodControls(
  range: string,
  setRange: (r: 'today' | 'yesterday' | '7d' | 'month' | 'custom') => void,
  chip: string,
  open: string | null,
  setOpen: (k: string | null) => void,
  today: string,
  draft: { from: string; to: string },
  setDraft: (d: { from: string; to: string }) => void,
  apply: (from: string, to: string) => void,
) {
  const isCustom = range === 'custom';
  const span = draft.from && draft.to ? diffDays(draft.to, draft.from) + 1 : 0;
  const valid = !!draft.from && !!draft.to && span >= 1 && span <= 90 && draft.to <= today;
  return {
    periods: (
      [
        ['today', 'Aujourd’hui'],
        ['yesterday', 'Hier'],
        ['7d', '7 jours'],
        ['month', 'Ce mois'],
      ] as const
    ).map(([id, label]) => ({ label, ...seg(range === id), pick: () => (setRange(id), setOpen(null)) })),
    periodChip: chip,
    customBtn: { label: isCustom ? chip : 'Période', bg: isCustom ? 'var(--solid)' : 'var(--surface)', color: isCustom ? 'var(--solid-ink)' : 'var(--ink)', border: isCustom ? 'var(--solid)' : 'var(--line)' },
    cDraftFrom: draft.from, cDraftTo: draft.to,
    customMsg: !valid ? 'La date de début doit précéder la date de fin (90 jours max).' : `${span} jour${span > 1 ? 's' : ''} · comparé aux ${span} jours précédents`,
    customErrColor: valid ? 'var(--ink-3)' : 'var(--neg)', customOk: valid ? 1 : 0.4,
    toggleCustom: () => setOpen(open === 'custom' ? null : 'custom'),
    setDraftFrom: (e: ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, from: e.target.value }),
    setDraftTo: (e: ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, to: e.target.value }),
    applyCustom: () => {
      if (valid) (apply(draft.from, draft.to), setOpen(null));
    },
  };
}
export type OverviewVM = ReturnType<typeof useOverviewVm>;
