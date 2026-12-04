import { type ChangeEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Business, type Category, type Product } from '../api';

/**
 * Phase 2.4G (doc 28): the approved Owner Dashboard design's "Vos stocks" screen (stock list with KPIs and filters,
 * inventory, history, product drawer), its view model ported from the design's stockVals onto the cloud stock API.
 * The branch gateways are the authority: every change here is a command the branch applies (shown "en attente" until it
 * reports back); a branch that has not pulled its commands lately is shown disconnected, as in the design.
 */

export interface StockLevel {
  branchId: string;
  tracked: boolean;
  quantity: number;
  threshold: number;
  unit: string;
  reserved: number;
  status: 'ok' | 'low' | 'out' | 'none';
  pending: number;
  updatedAt: string | null;
}
export interface StockBranch {
  id: string;
  name: string;
  blockOversell: boolean;
  reportedAt: string | null;
  pulledAt: string | null;
  online: boolean;
  pendingCommands: number;
}
export interface StockProduct {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  available: boolean;
  levels: StockLevel[];
}
export interface StockOverview {
  branches: StockBranch[];
  products: StockProduct[];
  at: string;
}
export interface StockMovement {
  id: string;
  branchId: string;
  branchName: string;
  productId: string;
  productName: string;
  kind: 'in' | 'out' | 'adj' | 'sale' | 'inv';
  delta: number;
  previous: number;
  next: number;
  reason: string;
  note: string | null;
  byName: string | null;
  approvedByName: string | null;
  reference: string | null;
  at: string;
}

const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const SUNIT: Record<string, [string, string]> = { pièce: ['pièce', 'pièces'], portion: ['portion', 'portions'], bouteille: ['bouteille', 'bouteilles'], canette: ['canette', 'canettes'] };
const uw = (n: number, u: string) => (SUNIT[u] ?? SUNIT['pièce']!)[Math.abs(n) > 1 ? 1 : 0];
const uq = (n: number, u: string) => `${nf0.format(n)} ${uw(n, u)}`;
const sgn = (d: number) => (d > 0 ? '+' : '−') + nf0.format(Math.abs(d));
const plu = (n: number, w: string) => `${nf0.format(n)} ${w}${n > 1 ? 's' : ''}`;
const parseN = (v: unknown) => {
  const t = String(v ?? '').trim();
  return /^\d+$/.test(t) ? parseInt(t, 10) : NaN;
};
const norm = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
const hm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayOff = (iso: string) => {
  const a = new Date(iso);
  a.setHours(0, 0, 0, 0);
  const b = new Date();
  b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
};
const dayL = (iso: string) => {
  const o = dayOff(iso);
  return o === 0 ? 'Aujourd’hui' : o === 1 ? 'Hier' : new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, (x) => x.toUpperCase());
};
const STK = { out: ['Rupture', 'var(--neg)', 'var(--neg-soft)', 0], low: ['Stock faible', 'var(--warn)', 'var(--warn-soft)', 1], ok: ['En stock', 'var(--pos)', 'var(--pos-soft)', 2], off: ['Non suivi', 'var(--ink-3)', 'var(--hover)', 3] } as const;
type St = keyof typeof STK;
const MVT = {
  in: ['Ajouter', 'add', ['Livraison', 'Production maison', 'Transfert reçu', 'Retour client']],
  out: ['Retirer', 'remove', ['Perte / casse', 'Périmé', 'Repas du personnel', 'Offert', 'Transfert envoyé']],
  fix: ['Corriger', 'edit', ['Recomptage', 'Erreur de saisie', 'Mise en place du suivi']],
} as const;
type Mode = keyof typeof MVT;
const MTYPE: Record<string, string> = { in: 'var(--pos)', out: 'var(--neg)', adj: 'var(--accent)', inv: 'var(--accent)', sale: 'var(--ink-3)' };
const stOf = (n: number, t: number): St => (n <= 0 ? 'out' : n <= t ? 'low' : 'ok');
const seg = (active: boolean) => ({ bg: active ? 'var(--surface-2)' : 'transparent', color: active ? 'var(--ink)' : 'var(--ink-2)', shadow: active ? 'var(--shadow-sm)' : 'none', fw: active ? 600 : 500 });

type Sd = { pid: string; br: string; mode: Mode; qty: string; reason: string; note: string; errs: { q?: string; r?: string; thr?: string }; confirm: boolean; saving: boolean; set: boolean; trk: boolean; thr: string; unit: string };

/** The design's responsive values (ui.*): phone below 720 px, tablet below 1100 px. */
function useUi() {
  const [vw, setVw] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setVw(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const mobile = vw < 720;
  const tablet = vw < 1100 && !mobile;
  return {
    mobile,
    ui: {
      gap: mobile ? 24 : 32,
      h1: mobile ? 44 : tablet ? 54 : 62,
      kpiN: mobile ? 36 : tablet ? 46 : 56,
      kPad: mobile ? '0 10px' : '4px 28px',
      kPadF: mobile ? '0 10px 0 0' : '4px 28px 4px 0',
      notMobile: !mobile,
      odPad: mobile ? '22px 18px' : '28px',
      tp: mobile ? '18px 16px' : '26px 28px',
      edW: 'min(560px,100vw)',
      edCols: mobile ? '1fr' : '1fr 1fr',
      prChipWrap: mobile ? 'nowrap' : 'wrap',
      prChipOx: mobile ? 'auto' : 'visible',
      prSearchFlex: mobile ? '1 1 100%' : '0 1 340px',
      skCols: mobile ? '40px minmax(0,1fr) auto' : tablet ? '44px minmax(0,1fr) 120px 120px 18px' : '44px minmax(0,1fr) 170px 140px 18px',
      skTh: mobile ? 40 : 44,
      skPillD: mobile ? 'none' : 'flex',
      hCols: mobile ? 'minmax(0,1fr) auto' : tablet ? '52px minmax(0,1.2fr) minmax(0,1fr) 90px' : '56px minmax(0,1.2fr) minmax(0,1fr) minmax(0,.7fr) 100px',
      hByD: mobile || tablet ? 'none' : 'block',
      hReasonD: mobile ? 'none' : 'block',
      invCols: mobile ? 'minmax(0,1fr) 84px 56px' : 'minmax(0,1fr) 110px 130px 90px',
      invExpD: mobile ? 'none' : 'block',
    },
  };
}

interface Props {
  organizationId: string;
  business: Business;
  notify: (text: string) => void;
  dialog: (d: { icon: string; tone?: string; title: string; body: string; actions: { label: string; kind?: 'solid' | 'neg'; run: () => void }[] }) => void;
  closeDialog: () => void;
}

export function useStockVm({ organizationId, business, notify, dialog, closeDialog }: Props) {
  const { ui, mobile } = useUi();
  const base = `/v1/organizations/${organizationId}/businesses/${business.id}`;
  const [data, setData] = useState<StockOverview | null>(null);
  const [moves, setMoves] = useState<StockMovement[]>([]);
  const [isErr, setErr] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [tab, setTab] = useState<'stock' | 'count' | 'hist'>('stock');
  const [f, setF] = useState({ q: '', status: 'all' as 'all' | 'attention' | 'low' | 'out' | 'off', cat: 'all' });
  const [open, setOpen] = useState<string | null>(null);
  const [sd, setSd] = useState<Sd | null>(null);
  const [sdOpen, setSdOpen] = useState(false);
  const [inv, setInvState] = useState<{ br: string | null; counts: Record<string, string>; review: boolean; done: { n: number; at: string; br: string } | null }>({ br: null, counts: {}, review: false, done: null });
  const [hf, setHf] = useState({ q: '', type: 'all', br: 'all', open: false, n: 40 });

  const load = useCallback(async () => {
    try {
      const [o, m] = await Promise.all([api<StockOverview>('GET', `${base}/stock`), api<StockMovement[]>('GET', `${base}/stock/movements?limit=500`)]);
      setData(o);
      setMoves(m);
      setErr(false);
    } catch {
      setErr(true);
    } finally {
      setRetrying(false);
    }
  }, [base]);
  useEffect(() => void load(), [load]);
  // Live: every 15 s, every 3 s while changes wait for a branch.
  const waiting = (data?.branches ?? []).some((b) => b.pendingCommands > 0);
  useEffect(() => {
    const t = setInterval(() => void load(), waiting ? 3000 : 15000);
    return () => clearInterval(t);
  }, [load, waiting]);

  const loading = !data && !isErr;
  const live = data?.branches ?? [];
  const scope = live;
  const multi = scope.length > 1;
  const prods = useMemo(() => data?.products ?? [], [data]);
  const lvl = (p: StockProduct, br: string) => p.levels.find((l) => l.branchId === br);
  const tracked = (p: StockProduct) => p.levels.some((l) => l.tracked);
  const cfg = (p: StockProduct) => {
    const l = p.levels.find((x) => x.tracked) ?? p.levels[0];
    return { track: tracked(p), unit: l?.unit ?? 'pièce', thr: l?.threshold ?? 5 };
  };
  const offline = (br: string) => !live.find((b) => b.id === br)?.online;

  const info = prods.map((p) => {
    const k = cfg(p);
    if (!k.track) return { p, k, st: 'off' as St, tot: 0, per: [] as { b: StockBranch; n: number; st: St; pd: number; stale: boolean }[] };
    const per = scope.map((b) => {
      const l = lvl(p, b.id);
      const n = l?.quantity ?? 0;
      return { b, n, st: stOf(n, l?.threshold ?? k.thr), pd: l?.pending ?? 0, stale: offline(b.id) };
    });
    return { p, k, per, tot: per.reduce((a, x) => a + x.n, 0), st: (per.some((x) => x.st === 'out') ? 'out' : per.some((x) => x.st === 'low') ? 'low' : 'ok') as St };
  });
  const trk = info.filter((x) => x.st !== 'off');
  const nLow = trk.filter((x) => x.st === 'low').length;
  const nOut = trk.filter((x) => x.st === 'out').length;
  const nOff = info.length - trk.length;
  const qq = norm(f.q);
  const offB = scope.filter((b) => offline(b.id));
  const pendN = live.reduce((a, b) => a + b.pendingCommands, 0);
  const okSt = (x: (typeof info)[number]) => (f.status === 'all' ? x.st !== 'off' : f.status === 'attention' ? x.st === 'low' || x.st === 'out' : x.st === f.status);
  const vis = info
    .filter((x) => okSt(x) && (f.cat === 'all' || x.p.categoryId === f.cat) && (!qq || norm(x.p.name).includes(qq)))
    .sort((a, b) => STK[a.st][3] - STK[b.st][3] || a.p.name.localeCompare(b.p.name, 'fr'));
  const scopeName = multi ? plu(scope.length, 'établissement') : (scope[0]?.name ?? business.name);
  const setFP = (patch: Partial<typeof f>) => () => (setF((x) => ({ ...x, ...patch })), setOpen(null));
  const staleAt = (b: StockBranch) => (b.pulledAt ? hm(b.pulledAt) : '—');

  const openStock = useCallback(
    (p: StockProduct, br?: string, extra?: Partial<Sd>) => {
      const k = { track: p.levels.some((l) => l.tracked), unit: (p.levels.find((l) => l.tracked) ?? p.levels[0])?.unit ?? 'pièce', thr: (p.levels.find((l) => l.tracked) ?? p.levels[0])?.threshold ?? 5 };
      let b = br ?? null;
      if (!b) b = [...scope].sort((x, y) => (lvl(p, x.id)?.quantity ?? 0) - (lvl(p, y.id)?.quantity ?? 0))[0]?.id ?? null;
      if (!b) return;
      setSd({ pid: p.id, br: b, mode: 'in', qty: '', reason: '', note: '', errs: {}, confirm: false, saving: false, set: false, trk: k.track, thr: String(k.thr), unit: k.unit, ...(extra ?? {}) });
      setSdOpen(true);
      setOpen(null);
    },
    [scope],
  );
  const closeStock = useCallback(() => {
    setSdOpen(false);
    setTimeout(() => setSd((x) => (x ? null : x)), 650);
  }, []);
  const setSD = (patch: Partial<Sd>) => setSd((x) => (x ? { ...x, ...patch, errs: {}, confirm: false } : x));

  const command = async (br: string, body: Record<string, unknown>) => api('POST', `${base}/branches/${br}/stock/commands`, body);

  const rows = vis.map((x) => {
    const { p, k } = x;
    const ST = STK[x.st];
    const tr = x.st !== 'off';
    const one = x.per[0];
    const anyStale = x.per.some((y) => y.stale);
    const pd = x.per.reduce((a, y) => a + y.pd, 0);
    const issues = x.per.filter((y) => y.st !== 'ok').map((y) => (y.st === 'out' ? 'Rupture' : 'Faible') + ' à ' + y.b.name);
    let sub = multi && issues.length ? issues.join(' · ') : x.p.categoryName;
    if (tr && x.st === 'out' && !p.available) sub += ' · retiré de la vente';
    if (!tr) sub = x.p.categoryName + ' · préparé à la demande';
    const qn = tr ? (multi ? x.tot : (one?.n ?? 0)) : 0;
    return {
      name: p.name,
      nc: tr ? 'var(--ink)' : 'var(--ink-2)',
      letter: p.name[0] ?? '?',
      tint: ST[2],
      c: ST[1],
      st: ST[0],
      stBg: ST[2],
      sub,
      subC: multi && issues.length ? ST[1] : 'var(--ink-3)',
      qty: tr ? nf0.format(qn) : '—',
      unit: tr ? uw(qn, k.unit) : '',
      qc: tr ? (x.st === 'ok' ? 'var(--ink)' : ST[1]) : 'var(--ink-3)',
      qDeco: anyStale ? 'underline dotted' : 'none',
      stale: anyStale,
      staleT: `Quantité connue à ${offB[0] ? staleAt(offB[0]) : '—'} (caisse déconnectée)`,
      q2: !tr ? 'Non suivi' : pd ? sgn(pd) + ' en attente' : anyStale && !multi ? `connu à ${offB[0] ? staleAt(offB[0]) : '—'}` : mobile ? ST[0] : (multi ? 'total · ' : '') + 'alerte à ' + k.thr,
      q2c: pd || anyStale ? 'var(--warn)' : mobile && tr ? ST[1] : 'var(--ink-3)',
      open: () => openStock(p),
    };
  });
  const chip = (label: string, n: number | null, a: boolean, pick: () => void) => ({ label, n: n == null ? '' : nf0.format(n), bg: a ? 'var(--solid)' : 'transparent', color: a ? 'var(--solid-ink)' : 'var(--ink-2)', border: a ? 'var(--solid)' : 'var(--line-2)', pick });
  const chips = [chip('Tous les suivis', trk.length, f.status === 'all', setFP({ status: 'all' })), chip('À surveiller', nLow + nOut, f.status === 'attention', setFP({ status: 'attention' })), chip('Non suivis', nOff, f.status === 'off', setFP({ status: 'off' }))];
  const kp = (label: string, n: number, sub: string, st: 'all' | 'low' | 'out', col: string, i: number) => {
    const a = f.status === st;
    return { label, n: isErr ? '—' : nf0.format(n), sub, c: col, nc: n && st !== 'all' ? col : 'var(--ink)', w: a ? 100 : 0, pad: i ? ui.kPad : ui.kPadF, bl: i ? '1px solid var(--line)' : 'none', pick: setFP({ status: a && st !== 'all' ? 'all' : st }) };
  };
  const kpis = [
    kp('Produits suivis', trk.length, multi ? 'dans ' + plu(scope.length, 'établissement') : 'sur ' + plu(info.length, 'produit') + ' de la carte', 'all', 'var(--ink)', 0),
    kp('Stock faible', nLow, nLow ? 'Toucher pour voir' : 'Rien à signaler', 'low', 'var(--warn)', 1),
    kp('Ruptures', nOut, nOut ? 'Toucher pour voir' : 'Aucune rupture', 'out', 'var(--neg)', 2),
  ];
  const cats = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of prods) m.set(p.categoryId, p.categoryName);
    return [...m.entries()];
  }, [prods]);
  const cnt: Record<string, number> = {};
  trk.forEach((x) => (cnt[x.p.categoryId] = (cnt[x.p.categoryId] ?? 0) + 1));
  const catOpts = [{ name: 'Toutes', n: '', check: f.cat === 'all' ? 1 : 0, bg: f.cat === 'all' ? 'var(--hover)' : 'transparent', pick: setFP({ cat: 'all' }) }].concat(
    cats.map(([id, name]) => ({ name, n: cnt[id] ? String(cnt[id]) : '', check: f.cat === id ? 1 : 0, bg: f.cat === id ? 'var(--hover)' : 'transparent', pick: setFP({ cat: id }) })),
  );
  const emp = (icon: string, title: string, body: string, cta?: string, run?: () => void) => ({ show: true, icon, title, body, cta: cta ?? '', hasCta: !!cta, run: run ?? (() => undefined) });
  const retry = () => (setRetrying(true), void load());
  const errSt = emp('cloud_off', 'Stocks indisponibles', 'Impossible de charger les quantités pour le moment. Vos caisses continuent de fonctionner normalement.', retrying ? 'Nouvelle tentative…' : 'Réessayer', retry);
  const state = isErr
    ? errSt
    : loading
      ? { show: false, icon: '', title: '', body: '', cta: '', hasCta: false, run: () => undefined }
      : vis.length
        ? { show: false, icon: '', title: '', body: '', cta: '', hasCta: false, run: () => undefined }
        : f.status === 'off'
          ? emp('task_alt', 'Tous les produits sont suivis', 'Chaque produit de la carte a son stock suivi.')
          : (f.status === 'low' || f.status === 'out' || f.status === 'attention') && !qq && f.cat === 'all'
            ? emp('task_alt', 'Tout est en ordre', f.status === 'out' ? 'Aucune rupture en ce moment.' : 'Aucun produit en stock faible en ce moment.', 'Voir tous les produits', setFP({ status: 'all' }))
            : !trk.length && !qq
              ? emp('inventory_2', 'Aucun produit suivi', 'Activez le suivi du stock sur un produit (onglet Non suivis) pour connaître ses quantités et recevoir des alertes.', 'Voir les produits non suivis', setFP({ status: 'off' }))
              : emp('search_off', 'Aucun produit trouvé', qq ? 'Aucun produit ne correspond à « ' + f.q + ' ».' : 'Aucun produit ne correspond à ces filtres.', 'Effacer les filtres', setFP({ q: '', status: 'all', cat: 'all' }));
  const tabs = (
    [
      ['stock', 'Stock'],
      ['count', 'Inventaire'],
      ['hist', 'Historique'],
    ] as const
  ).map(([id, label]) => ({ label, ...seg(tab === id), pick: () => (setTab(id), setOpen(null)) }));
  const popOf = (k: string) => {
    const o = open === k;
    return { op: o ? 1 : 0, tf: o ? 'translateY(0) scale(1)' : 'translateY(-6px) scale(.985)', pe: o ? 'auto' : 'none' };
  };
  const syncAt = data?.at ? hm(data.at) : '—';
  const sk = {
    eyebrow: 'Stocks · ' + business.name,
    tabs,
    tStock: tab === 'stock',
    tCount: tab === 'count',
    tHist: tab === 'hist',
    sub: loading
      ? 'Chargement des stocks…'
      : isErr
        ? 'Les stocks sont momentanément indisponibles.'
        : nLow + nOut
          ? plu(nLow + nOut, 'produit') + ' à surveiller' + (multi ? ' dans vos établissements' : ' à ' + scopeName) + '. Les produits les plus urgents sont en haut de la liste.'
          : 'Tout est en ordre' + (multi ? ' dans vos ' + scope.length + ' établissements' : ' à ' + scopeName) + '. Aucun produit ne manque.',
    stale: {
      show: offB.length > 0 && !loading,
      title: offB.map((b) => b.name).join(', ') + ' : quantités arrêtées à ' + (offB[0] ? staleAt(offB[0]) : '—') + '.',
      body: 'La caisse est déconnectée : les ventes faites depuis ne sont pas encore déduites.' + (pendN ? ' ' + plu(pendN, 'changement') + ' en attente sera appliqué à son retour en ligne.' : ''),
      open: () => notify(offB.map((b) => `${b.name} : dernier contact à ${staleAt(b)}`).join(' · ')),
    },
    kpis,
    chips,
    q: f.q,
    qOn: !!f.q,
    setQ: (e: ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, q: e.target.value })),
    clearQ: setFP({ q: '' }),
    catPop: popOf('sk-cat'),
    toggleCat: () => setOpen((x) => (x === 'sk-cat' ? null : 'sk-cat')),
    catOpts,
    catBtn: { label: f.cat === 'all' ? 'Toutes' : (cats.find((c) => c[0] === f.cat)?.[1] ?? ''), bg: f.cat === 'all' ? 'var(--surface)' : 'var(--accent-soft)', bd: f.cat === 'all' ? 'var(--line-2)' : 'transparent' },
    sync: 'Mis à jour à ' + syncAt + (pendN ? ' · ' + pendN + ' en attente' : ''),
    syncC: offB.length ? 'var(--warn)' : 'var(--pos)',
    rows,
    showList: !loading && !isErr && vis.length > 0,
    state,
    foot: offB.length ? offB[0]!.name + ' : quantités à ' + staleAt(offB[0]!) : 'Quantités à jour à ' + syncAt,
  };

  // ---- inventory (counted here, applied by the branch as "Inventaire" movements)
  const iBr = scope.find((b) => b.id === inv.br) ? inv.br! : (scope.find((b) => !offline(b.id)) ?? scope[0])?.id;
  const iB = scope.find((b) => b.id === iBr);
  const items = trk.filter(() => !!iB).map((x) => ({ p: x.p, k: x.k, exp: lvl(x.p, iBr!)?.quantity ?? 0 }));
  const cts = inv.br === iBr ? inv.counts : {};
  const nC = items.filter((x) => cts[x.p.id] != null && cts[x.p.id] !== '').length;
  const diffs = items
    .map((x) => {
      const v = parseN(cts[x.p.id]);
      return isNaN(v) ? null : { ...x, v, d: v - x.exp };
    })
    .filter((x): x is NonNullable<typeof x> => !!x && x.d !== 0);
  const badN = items.some((x) => cts[x.p.id] && isNaN(parseN(cts[x.p.id])));
  const setInv = (patch: Partial<typeof inv>) => setInvState((st) => ({ ...st, br: iBr ?? null, done: null, ...patch }));
  const invCommit = async () => {
    if (!iBr || !iB) return;
    try {
      for (const x of diffs) await command(iBr, { kind: 'count', productId: x.p.id, quantity: x.v });
      setInvState({ br: iBr, counts: {}, review: false, done: { n: diffs.length, at: new Date().toISOString(), br: iB.name } });
      notify('Inventaire validé · ' + iB.name + (diffs.length ? ' · ' + plu(diffs.length, 'correction') : ' · aucun écart') + (offline(iBr) ? ' · appliqué à la reconnexion' : ''));
      void load();
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    }
  };
  const invVm = {
    multi: scope.length > 1,
    brs: scope.map((b) => ({ label: b.name, off: offline(b.id), ...seg(b.id === iBr), pick: () => setInvState({ br: b.id, counts: {}, review: false, done: null }) })),
    progress: iB ? nf0.format(nC) + ' sur ' + plu(items.length, 'produit') + ' compté' + (nC > 1 ? 's' : '') : '',
    editing: !inv.review || inv.br !== iBr,
    review: inv.review && inv.br === iBr,
    brName: iB?.name ?? '',
    hasItems: !!items.length && !loading && !isErr,
    offWarn: !!(iB && offline(iB.id)),
    offTxt: iB ? iB.name + ' : la caisse est déconnectée et les quantités attendues datent de ' + staleAt(iB) + '. Les corrections seront appliquées à son retour en ligne.' : '',
    done: { show: !!(inv.done && inv.br === iBr) && !inv.review, text: inv.done ? 'Inventaire de ' + inv.done.br + ' validé à ' + hm(inv.done.at) + ' · ' + (inv.done.n ? plu(inv.done.n, 'quantité') + ' corrigée' + (inv.done.n > 1 ? 's' : '') : 'aucun écart') : '' },
    rows: items.map((x) => {
      const raw = cts[x.p.id] == null ? '' : cts[x.p.id]!;
      const v = parseN(raw);
      const bad = raw !== '' && isNaN(v);
      const d = isNaN(v) ? null : v - x.exp;
      return {
        name: x.p.name,
        sub: x.p.categoryName + (mobile ? ' · attendu ' + x.exp : ''),
        exp: uq(x.exp, x.k.unit),
        val: raw,
        ph: String(x.exp),
        aria: 'Quantité comptée · ' + x.p.name,
        bd: bad ? 'var(--neg)' : 'var(--line-2)',
        bg: raw !== '' && !bad ? 'var(--surface-2)' : 'var(--surface)',
        diff: d == null ? '—' : d === 0 ? '0' : sgn(d),
        dc: d == null ? 'var(--ink-3)' : d === 0 ? 'var(--pos)' : d < 0 ? 'var(--neg)' : 'var(--warn)',
        set: (e: ChangeEvent<HTMLInputElement>) => {
          const v2 = e.target.value.replace(/[^\d]/g, '').slice(0, 5);
          setInv({ counts: { ...cts, [x.p.id]: v2 }, review: false });
        },
      };
    }),
    canReset: nC > 0,
    reset: () => setInv({ counts: {}, review: false }),
    revOp: nC && !badN ? 1 : 0.45,
    fill: () => {
      const c2 = { ...cts };
      items.forEach((x) => {
        if (c2[x.p.id] == null || c2[x.p.id] === '') c2[x.p.id] = String(x.exp);
      });
      setInv({ counts: c2 });
    },
    toReview: () => {
      if (badN) return notify('Vérifiez les quantités saisies');
      if (!nC) return notify('Saisissez au moins une quantité comptée');
      setInv({ review: true, counts: cts });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    back: () => setInv({ review: false, counts: cts }),
    title: diffs.length ? plu(diffs.length, 'écart') + ' à corriger' : 'Aucun écart',
    summary: diffs.length
      ? [diffs.filter((x) => x.d < 0).length ? plu(diffs.filter((x) => x.d < 0).length, 'produit') + ' en moins' : '', diffs.filter((x) => x.d > 0).length ? plu(diffs.filter((x) => x.d > 0).length, 'produit') + ' en plus' : '']
          .filter(Boolean)
          .join(' et ') +
        '. Les quantités seront corrigées avec le motif « Inventaire ». ' +
        (items.length - nC ? plu(items.length - nC, 'produit') + ' non compté' + (items.length - nC > 1 ? 's restent' : ' reste') + ' inchangé' + (items.length - nC > 1 ? 's' : '') + '.' : '')
      : 'Le comptage correspond au stock attendu' + (items.length - nC ? ' · ' + plu(items.length - nC, 'produit') + ' non compté' + (items.length - nC > 1 ? 's' : '') : '') + '.',
    diffs: diffs.map((x) => ({ name: x.p.name, line: 'Attendu ' + uq(x.exp, x.k.unit) + ' → compté ' + uq(x.v, x.k.unit), diff: sgn(x.d), c: x.d < 0 ? 'var(--neg)' : 'var(--warn)', bg: x.d < 0 ? 'var(--neg-soft)' : 'var(--warn-soft)' })),
    validate: () =>
      dialog({
        icon: 'fact_check',
        title: 'Valider l’inventaire de ' + (iB?.name ?? '') + ' ?',
        body: diffs.length ? plu(diffs.length, 'quantité') + ' seront corrigées. Cette action sera visible dans l’historique et ne pourra pas être modifiée.' : 'Aucune quantité ne sera modifiée. L’inventaire sera simplement enregistré.',
        actions: [
          { label: 'Annuler', run: closeDialog },
          { label: 'Valider', kind: 'solid', run: () => (closeDialog(), void invCommit()) },
        ],
      }),
    state: isErr ? errSt : loading ? { show: false, icon: '', title: '', body: '', cta: '', hasCta: false, run: () => undefined } : !items.length ? emp('inventory_2', 'Aucun produit suivi', 'Activez le suivi du stock sur au moins un produit pour pouvoir faire un inventaire.', 'Voir les produits non suivis', () => (setTab('stock'), setF((x) => ({ ...x, status: 'off' })))) : { show: false, icon: '', title: '', body: '', cta: '', hasCta: false, run: () => undefined },
  };

  // ---- history
  const hq = norm(hf.q);
  const TY: Record<string, string[] | null> = { all: null, in: ['in'], out: ['out'], fix: ['adj', 'inv'], sale: ['sale'] };
  const hScope = scope.filter((b) => hf.br === 'all' || b.id === hf.br);
  const hm2 = moves.filter((m) => hScope.some((b) => b.id === m.branchId) && (!TY[hf.type] || TY[hf.type]!.includes(m.kind)) && (!hq || norm(m.productName).includes(hq)));
  const shown = hm2.slice(0, hf.n);
  const groups: { day: string; rows: StockMovement[] }[] = [];
  shown.forEach((m) => {
    const d = dayL(m.at);
    let g = groups[groups.length - 1];
    if (!g || g.day !== d) groups.push((g = { day: d, rows: [] }));
    g.rows.push(m);
  });
  const setH = (patch: Partial<typeof hf>) => () => setHf((x) => ({ ...x, n: 40, ...patch }));
  const hChip = (label: string, a: boolean, pick: () => void) => ({ label, n: '', bg: a ? 'var(--solid)' : 'transparent', color: a ? 'var(--solid-ink)' : 'var(--ink-2)', border: a ? 'var(--solid)' : 'var(--line-2)', pick });
  const hfN = (hf.type !== 'all' ? 1 : 0) + (hf.br !== 'all' ? 1 : 0);
  const unitOf = (pid: string) => prods.find((p) => p.id === pid)?.levels.find((l) => l.tracked)?.unit ?? 'pièce';
  const catOf = (pid: string) => prods.find((p) => p.id === pid)?.categoryName ?? '';
  const by = (m: StockMovement) => (m.byName ?? '') + (m.approvedByName && m.approvedByName !== m.byName ? ' · validé par ' + m.approvedByName : '');
  const hi = {
    q: hf.q,
    qOn: !!hf.q,
    setQ: (e: ChangeEvent<HTMLInputElement>) => setHf((x) => ({ ...x, q: e.target.value, n: 40 })),
    clearQ: setH({ q: '' }),
    fOpen: hf.open || hfN > 0,
    toggleF: () => setHf((x) => ({ ...x, open: !(x.open || hfN > 0) })),
    fBtn: { n: hfN || '', ic: hf.open || hfN ? 'expand_less' : 'tune', bg: hf.open || hfN ? 'var(--accent-soft)' : 'var(--surface)', bd: hf.open || hfN ? 'transparent' : 'var(--line-2)' },
    types: (
      [
        ['all', 'Tous'],
        ['in', 'Entrées'],
        ['out', 'Sorties'],
        ['fix', 'Corrections'],
        ['sale', 'Ventes'],
      ] as const
    ).map(([id, l]) => hChip(l, hf.type === id, setH({ type: id }))),
    multi,
    brs: [hChip('Tous', hf.br === 'all', setH({ br: 'all' }))].concat(scope.map((b) => hChip(b.name, hf.br === b.id, setH({ br: b.id })))),
    groups: groups.map((g) => ({
      day: g.day,
      n: plu(g.rows.length, 'mouvement'),
      rows: g.rows.map((m) => {
        const u = unitOf(m.productId);
        return {
          time: hm(m.at),
          name: m.productName,
          sub: mobile ? [hm(m.at), m.reason, multi ? m.branchName : '', by(m)].filter(Boolean).join(' · ') : (multi ? m.branchName : catOf(m.productId)) + (ui.hByD === 'none' ? ' · ' + by(m) : ''),
          reason: m.reason,
          note: m.note ?? '',
          hasNote: !!m.note && !mobile,
          tc: MTYPE[m.kind] ?? 'var(--ink-3)',
          by: by(m),
          d: sgn(m.delta) + ' ' + uw(m.delta, u),
          dc: m.kind === 'sale' ? 'var(--ink-2)' : m.delta > 0 ? 'var(--pos)' : 'var(--neg)',
          pending: false,
        };
      }),
    })),
    show: !loading && !isErr && shown.length > 0,
    more: hm2.length > hf.n,
    moreLabel: 'Afficher plus · ' + nf0.format(hm2.length - hf.n) + ' restants',
    loadMore: () => setHf((x) => ({ ...x, n: x.n + 40 })),
    state: isErr
      ? errSt
      : loading
        ? { show: false, icon: '', title: '', body: '', cta: '', hasCta: false, run: () => undefined }
        : shown.length
          ? { show: false, icon: '', title: '', body: '', cta: '', hasCta: false, run: () => undefined }
          : emp('history', 'Aucun mouvement', hq || hfN ? 'Aucun mouvement ne correspond à cette recherche.' : 'Aucun mouvement enregistré pour le moment.', hq || hfN ? 'Effacer les filtres' : '', setH({ q: '', type: 'all', br: 'all' })),
  };

  // ---- drawer
  const D = sd;
  const sdVm: Record<string, unknown> = { op: sdOpen ? 1 : 0, pe: sdOpen ? 'auto' : 'none', tf: sdOpen ? 'translateX(0)' : 'translateX(104%)', has: !!D, foot: false, confirm: false, noConfirm: true, kicker: 'Stock', modes: [], reasons: [], brs: [], units: [], moves: [], hint: { show: false } };
  const p = D ? prods.find((x) => x.id === D.pid) : undefined;
  if (D && p) {
    const k = cfg(p);
    const tr = k.track;
    const b = scope.find((x) => x.id === D.br) ?? scope[0];
    const off = !!(b && offline(b.id));
    const cur = (b && lvl(p, b.id)?.quantity) ?? 0;
    const n = parseN(D.qty);
    const after = isNaN(n) ? cur : D.mode === 'in' ? cur + n : D.mode === 'out' ? cur - n : n;
    const d = after - cur;
    const cst = stOf(cur, k.thr);
    const ast = stOf(after, k.thr);
    const pdv = b ? (lvl(p, b.id)?.pending ?? 0) : 0;
    const er = D.errs;
    const tu = parseN(D.thr);
    const check = () => {
      const errs: Sd['errs'] = {};
      if (isNaN(n)) errs.q = D.mode === 'fix' ? 'Indiquez la quantité réellement présente.' : 'Indiquez une quantité.';
      else if (D.mode !== 'fix' && n === 0) errs.q = 'La quantité doit être supérieure à 0.';
      else if (D.mode === 'out' && n > cur) errs.q = 'Vous ne pouvez pas retirer plus que le stock actuel (' + cur + ').';
      else if (D.mode === 'fix' && d === 0) errs.q = 'La quantité est déjà de ' + cur + '.';
      if (!D.reason) errs.r = 'Choisissez un motif.';
      if (Object.keys(errs).length) return setSd({ ...D, errs });
      setSd({ ...D, confirm: true });
    };
    const commit = async () => {
      if (D.saving || !b) return;
      setSd({ ...D, saving: true });
      try {
        await command(b.id, { kind: 'move', productId: p.id, moveKind: D.mode === 'fix' ? 'adj' : D.mode, quantity: n, reason: D.reason, note: D.note.trim() || null });
        closeStock();
        notify(p.name + ' · ' + sgn(d) + ' ' + uw(d, k.unit) + ' à ' + b.name + (off ? ' · appliqué à la reconnexion' : ' · envoyé à la caisse'));
        void load();
      } catch (e) {
        setSd((x) => (x ? { ...x, saving: false, confirm: false } : x));
        notify(e instanceof Error ? e.message : String(e));
      }
    };
    const saveSet = () => {
      if (D.trk && isNaN(tu)) return setSd({ ...D, errs: { thr: 'Indiquez un nombre entier, ex. 10.' } });
      const go = async () => {
        try {
          for (const br of scope) await command(br.id, { kind: 'settings', productId: p.id, tracked: D.trk, threshold: D.trk ? tu : null, unit: D.unit });
          setSd((x) => (x ? { ...x, set: D.trk } : x));
          notify(D.trk ? 'Réglages enregistrés · ' + p.name : 'Stock de « ' + p.name + ' » plus suivi');
          if (!D.trk) closeStock();
          void load();
        } catch (e) {
          notify(e instanceof Error ? e.message : String(e));
        }
      };
      if (k.track && !D.trk)
        return dialog({
          icon: 'visibility_off',
          tone: 'warn',
          title: 'Ne plus suivre « ' + p.name + ' » ?',
          body: 'Ses quantités ne seront plus mises à jour et aucune alerte ne sera envoyée. L’historique est conservé.',
          actions: [
            { label: 'Annuler', run: closeDialog },
            { label: 'Ne plus suivre', kind: 'solid', run: () => (closeDialog(), void go()) },
          ],
        });
      void go();
    };
    const toggleAvail = async () => {
      try {
        const full = await api<Product>('GET', `${base}/catalog/products/${p.id}`);
        await api('PATCH', `${base}/catalog/products/${p.id}`, { expectedVersion: full.version, available: !p.available });
        notify('« ' + p.name + ' » ' + (!p.available ? 'remis en vente' : 'indisponible') + ' sur toutes les caisses');
        void load();
      } catch (e) {
        notify(e instanceof Error ? e.message : String(e));
      }
    };
    Object.assign(sdVm, {
      kicker: 'Stock · ' + (b ? b.name : business.name),
      name: p.name,
      sub: p.categoryName + (tr ? ' · alerte à partir de ' + uq(k.thr, k.unit) : ''),
      untracked: !tr,
      tracked: tr,
      foot: tr,
      confirm: D.confirm,
      noConfirm: !D.confirm,
      startTrack: () => {
        const go = async () => {
          try {
            for (const br of scope) await command(br.id, { kind: 'settings', productId: p.id, tracked: true, threshold: null, unit: null });
            setSd({ ...D, trk: true, mode: 'fix', reason: 'Mise en place du suivi', qty: '', errs: {}, confirm: false });
            notify('Suivi activé · indiquez la quantité actuelle');
            void load();
          } catch (e) {
            notify(e instanceof Error ? e.message : String(e));
          }
        };
        void go();
      },
      multi: scope.length > 1,
      brs: scope.map((x) => {
        const nn = lvl(p, x.id)?.quantity ?? 0;
        const st2 = stOf(nn, k.thr);
        const a = !!b && x.id === b.id;
        const pd2 = lvl(p, x.id)?.pending ?? 0;
        return {
          name: x.name,
          n: nf0.format(nn),
          c: st2 === 'ok' ? 'var(--ink)' : STK[st2][1],
          sub: offline(x.id) ? 'Connu à ' + staleAt(x) + (pd2 ? ' · ' + sgn(pd2) + ' en attente' : '') : STK[st2][0],
          subC: offline(x.id) ? 'var(--warn)' : STK[st2][1],
          bd: a ? 'var(--accent)' : 'var(--line)',
          bg: a ? 'var(--accent-soft)' : 'transparent',
          rb: a ? 'var(--accent)' : 'var(--line-2)',
          dot: a ? 1 : 0,
          pick: () => setSD({ br: x.id }),
        };
      }),
      curLbl: off ? 'Quantité connue à ' + (b ? staleAt(b) : '—') : 'Quantité actuelle',
      cur: nf0.format(cur),
      unitL: uw(cur, k.unit),
      curC: cst === 'ok' ? 'var(--ink)' : STK[cst][1],
      st: STK[cst][0],
      stBg: STK[cst][2],
      curNote: pdv ? sgn(pdv) + ' ' + uw(pdv, k.unit) + ' en attente d’envoi' : 'alerte à partir de ' + k.thr,
      noteC: pdv ? 'var(--warn)' : 'var(--ink-3)',
      hint:
        cst === 'out' && p.available && tr
          ? { show: true, icon: 'do_not_disturb_on', c: 'var(--neg)', bg: 'var(--neg-soft)', text: 'Ce produit est encore en vente sur les caisses.', cta: 'Rendre indisponible', run: () => void toggleAvail() }
          : cst !== 'out' && !p.available
            ? { show: true, icon: 'storefront', c: 'var(--accent)', bg: 'var(--accent-soft)', text: 'Ce produit est indisponible à la vente sur les caisses.', cta: 'Remettre en vente', run: () => void toggleAvail() }
            : { show: false },
      modes: (Object.keys(MVT) as Mode[]).map((m) => ({ label: MVT[m][0], icon: MVT[m][1], ...seg(D.mode === m), pick: () => setSD({ mode: m, reason: (MVT[m][2] as readonly string[]).includes(D.reason) ? D.reason : '' }) })),
      qLbl: D.mode === 'fix' ? 'Nouvelle quantité' : D.mode === 'in' ? 'Quantité ajoutée' : 'Quantité retirée',
      qv: D.qty,
      qBd: er.q ? 'var(--neg)' : 'var(--line-2)',
      hasQErr: !!er.q,
      qErr: er.q ?? '',
      setQ: (e: ChangeEvent<HTMLInputElement>) => setSD({ qty: e.target.value.replace(/[^\d]/g, '').slice(0, 5) }),
      inc: () => setSD({ qty: String((parseN(D.qty) || 0) + 1) }),
      dec: () => setSD({ qty: String(Math.max(0, (parseN(D.qty) || 0) - 1)) }),
      after: isNaN(n) ? '—' : nf0.format(after),
      afterC: isNaN(n) ? 'var(--ink-3)' : after < 0 ? 'var(--neg)' : ast === 'ok' ? 'var(--ink)' : STK[ast][1],
      afterSt: isNaN(n) || after < 0 ? '' : STK[ast][0],
      reasons: (MVT[D.mode][2] as readonly string[]).map((r) => {
        const a = D.reason === r;
        return { label: r, bg: a ? 'var(--solid)' : 'transparent', color: a ? 'var(--solid-ink)' : 'var(--ink-2)', border: a ? 'var(--solid)' : 'var(--line-2)', pick: () => setSD({ reason: r }) };
      }),
      hasRErr: !!er.r,
      rErr: er.r ?? '',
      note: D.note,
      setNote: (e: ChangeEvent<HTMLTextAreaElement>) => setSd({ ...D, note: e.target.value.slice(0, 80), confirm: false }),
      offWarn: off,
      offTxt: b ? b.name + ' : la caisse est déconnectée. Votre changement sera enregistré et appliqué automatiquement à son retour en ligne.' : '',
      setOpen: D.set,
      setRot: D.set ? 180 : 0,
      toggleSet: () => setSd({ ...D, set: !D.set }),
      setSum: 'Alerte à partir de ' + uq(k.thr, k.unit),
      trkTrack: D.trk ? 'var(--accent)' : 'var(--line-2)',
      trkX: D.trk ? 14 : 2,
      togTrack: () => setSd({ ...D, trk: !D.trk, errs: {} }),
      thr: D.thr,
      setThr: (e: ChangeEvent<HTMLInputElement>) => setSd({ ...D, thr: e.target.value.replace(/[^\d]/g, '').slice(0, 4), errs: {} }),
      thrBd: er.thr ? 'var(--neg)' : 'var(--line-2)',
      hasThrErr: !!er.thr,
      thrErr: er.thr ?? '',
      units: Object.keys(SUNIT).map((u) => ({ label: SUNIT[u]![1], ...seg(D.unit === u), pick: () => setSd({ ...D, unit: u }) })),
      setDirty: D.trk !== k.track || (D.trk && (tu !== k.thr || D.unit !== k.unit)),
      saveSet,
      moves: moves
        .filter((m) => m.productId === p.id && b && m.branchId === b.id)
        .slice(0, 4)
        .map((m) => ({ reason: m.reason, sub: (dayOff(m.at) === 0 ? 'Aujourd’hui' : dayOff(m.at) === 1 ? 'Hier' : new Date(m.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })) + ' · ' + hm(m.at) + ' · ' + by(m), tc: MTYPE[m.kind] ?? 'var(--ink-3)', d: sgn(m.delta), dc: m.kind === 'sale' ? 'var(--ink-2)' : m.delta > 0 ? 'var(--pos)' : 'var(--neg)' })),
      toHist: () => {
        closeStock();
        setTab('hist');
        setHf((x) => ({ ...x, q: p.name, n: 40 }));
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      check,
      edit: () => setSd({ ...D, confirm: false }),
      commit: () => void commit(),
      cSum: (isNaN(n) ? '' : sgn(d) + ' ' + uw(d, k.unit)) + ' · ' + (D.reason || '') + ' · ' + (b ? b.name : ''),
      cLabel: D.saving ? 'Enregistrement…' : 'Confirmer',
      cIcon: D.saving ? 'progress_activity' : 'check',
      spin: D.saving ? 'spin 1s linear infinite' : 'none',
    });
  }

  const tbOn = !loading;
  return {
    ui,
    loading,
    ready: !loading,
    sales: {
      skel: [70, 52, 64, 58, 72, 48, 66, 55].map((w) => ({ w })),
      tb: { op: tbOn ? 1 : 0, y: tbOn ? 0 : 6, tr: tbOn ? 'opacity .45s ease,transform .55s cubic-bezier(.22,1,.36,1)' : 'none' },
    },
    sk,
    inv: invVm,
    hi,
    sd: sdVm as SdVm,
    closeStock,
    escape: () => {
      if (sdOpen) closeStock();
      else if (open) setOpen(null);
    },
  };
}

export type StockVM = ReturnType<typeof useStockVm>;

/** The drawer's bindings, assembled field by field as the design's sd object (all present once a product is open). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Bind = Record<string, any>;
type SdVm = Bind & { brs: Bind[]; modes: Bind[]; reasons: Bind[]; units: Bind[]; moves: Bind[] };
export type { Category };
