import { type ChangeEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BridgeError, call } from '../bridge/bridge';
import type { StaffPermission, StockInventoryInfo, StockItemInfo, StockKind, StockSnapshot, StockStatus } from '../bridge/contracts';
import { newOperationId } from '../gateway/shared';
import { type Category, norm } from './posModel';
import { when } from './posVm';

/**
 * Phase 2.4G (doc 28): the approved POS design's "Gestion des stocks" screen (skX bindings, ported verbatim into the
 * generated PosView), on the gateway's stock: overview with filters and the product drawer (tracking, threshold, unit,
 * recent movements), the movement sheet (entry, withdrawal, adjustment with the design's reasons and keypad), the shared
 * inventory (draft counted from any till, review, validation) and the read-only history. Every change is a gateway
 * operation; sensitive ones (adjustments, withdrawals of 10 or more, settings, inventory validation) ask a manager's PIN
 * when the operator lacks stock.adjust, as the design does.
 */

const E = 'cubic-bezier(.2,.9,.25,1)';
const UNITS = ['pièce', 'portion', 'bouteille', 'canette'];
const TABS: [Tab, string][] = [
  ['overview', 'Vue d’ensemble'],
  ['inv', 'Inventaire'],
  ['hist', 'Historique'],
];
const KIND: Record<StockKind, string[]> = {
  in: ['Entrée', 'Entrée de stock', 'Quantité reçue', 'Enregistrer l’entrée'],
  out: ['Sortie', 'Sortie de stock', 'Quantité sortie', 'Enregistrer la sortie'],
  adj: ['Ajustement', 'Ajustement de stock', 'Nouvelle quantité comptée', 'Ajuster le stock'],
  sale: ['Vente'],
  inv: ['Inventaire'],
};
const REASONS: Record<'in' | 'out' | 'adj', string[]> = {
  in: ['Livraison', 'Production maison', 'Retour en stock', 'Autre'],
  out: ['Casse / perte', 'Péremption', 'Repas du personnel', 'Offert', 'Autre'],
  adj: ['Erreur de comptage', 'Correction de saisie', 'Autre'],
};
const PILL: Record<StockStatus, [string, string, string]> = {
  ok: ['En stock', 'var(--okSoft)', 'var(--ok)'],
  low: ['Stock faible', 'var(--accentSoft)', 'var(--accentInk)'],
  out: ['Rupture', 'var(--dangerSoft)', 'var(--dangerInk)'],
  none: ['Non suivi', 'var(--sunken)', 'var(--ink2)'],
};
const TPILL: Record<StockKind, [string, string]> = {
  in: ['var(--okSoft)', 'var(--ok)'],
  out: ['var(--dangerSoft)', 'var(--dangerInk)'],
  adj: ['var(--accentSoft)', 'var(--accentInk)'],
  sale: ['var(--sunken)', 'var(--ink)'],
  inv: ['var(--accentSoft)', 'var(--accentInk)'],
};
const RANK: Record<StockStatus, number> = { out: 0, low: 1, ok: 2, none: 3 };

type Tab = 'overview' | 'inv' | 'hist';
type Mv = { pid: string; kind: 'in' | 'out' | 'adj'; qty: string; reason: string | null; note: string };

const sign = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
const unitOf = (x: { unit: string }, n: number) => `${x.unit}${Math.abs(n) > 1 && !/s$/.test(x.unit) ? 's' : ''}`;
const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const anim = (el: Element | null | undefined, kf: Keyframe[], o: KeyframeAnimationOptions) =>
  el && 'animate' in el ? (el as HTMLElement).animate(kf, reduced() ? { ...o, duration: 1, delay: 0 } : o) : null;
const errMsg = (e: unknown) => (e instanceof BridgeError || e instanceof Error ? e.message : String(e));

export interface StockCtlProps {
  snapshot: StockSnapshot | null | undefined;
  cats: Category[];
  now: Date;
  inView: boolean;
  branchName: string;
  operatorFirst: string;
  can: (perm: StaffPermission) => boolean;
  askPin: (title: string, perm: StaffPermission, orderId: string | null, then: (token: string, approver: string) => Promise<void> | void, reason?: string) => void;
  toast: (msg: string, tone?: 'ok' | 'info') => void;
  shake: (el: Element | null | undefined) => void;
  back: () => void;
}

export function useStockCtl(p: StockCtlProps) {
  const { snapshot, cats, now, inView, can, askPin, toast, shake } = p;
  const refs = {
    skRef: useRef<HTMLElement>(null),
    skListRef: useRef<HTMLDivElement>(null),
    skDrRef: useRef<HTMLElement>(null),
    skMvRef: useRef<HTMLElement>(null),
    skRvRef: useRef<HTMLDivElement>(null),
    skIhRef: useRef<HTMLDivElement>(null),
  };
  const [tab, setTab] = useState<Tab>('overview');
  const [q, setQ] = useState('');
  const [hq, setHq] = useState('');
  const [f, setF] = useState<StockStatus | 'all'>('all');
  const [cat, setCat] = useState('all');
  const [popId, setPop] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [drOpen, setDrOpen] = useState(false);
  const [drScrim, setDrScrim] = useState(false);
  const [mv, setMv] = useState<Mv | null>(null);
  const [mvOpen, setMvOpen] = useState(false);
  const [invF, setInvF] = useState<'all' | 'todo' | 'diff'>('all');
  const [invScope, setInvScope] = useState('all');
  const [rv, setRv] = useState<'review' | 'discard' | null>(null);
  const [ih, setIh] = useState<string | null>(null);
  const [hDate, setHDate] = useState<'today' | '7' | '30' | 'all'>('7');
  const [hType, setHType] = useState<StockKind | 'all'>('all');
  const [hOp, setHOp] = useState('all');
  const [saved, setSaved] = useState(0);
  const [local, setLocal] = useState<Record<string, string>>({});
  const busy = useRef(false);
  const closing = useRef(false);
  const mvClosing = useRef(false);

  const items = snapshot?.items ?? [];
  const item = useCallback((pid: string) => items.find((i) => i.productId === pid), [items]);
  const catOf = (name: string) => cats.find((c) => c.id === name) ?? { id: name, name, hue: 60 };
  const mgr = can('stock.adjust');
  const draft = snapshot?.draft ?? null;

  // ---- design animations (skA): drawer and sheet slides, dialogs, rows on tab change, quantity pulse
  const prevTab = useRef(tab);
  useEffect(() => {
    if (prevTab.current === tab) return;
    const ids = TABS.map((t) => t[0]);
    const dir = ids.indexOf(tab) >= ids.indexOf(prevTab.current) ? 1 : -1;
    prevTab.current = tab;
    if (refs.skListRef.current) refs.skListRef.current.scrollTop = 0;
    animRows(refs.skListRef.current, dir, 0);
  }, [tab, refs.skListRef]);
  const filterKey = `${f}|${cat}|${hType}|${hDate}|${hOp}|${invF}`;
  const prevFilter = useRef(filterKey);
  useEffect(() => {
    if (prevFilter.current !== filterKey) animRows(refs.skListRef.current, 0.5, 0);
    prevFilter.current = filterKey;
  }, [filterKey, refs.skListRef]);
  const wasIn = useRef(inView);
  useLayoutEffect(() => {
    if (inView && !wasIn.current) {
      const R = refs.skRef.current;
      ['[data-sktitle]', '[data-sktabs]'].forEach((s, i) =>
        anim(R?.querySelector(s), [{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: i * 50, easing: E, fill: 'backwards' }),
      );
      animRows(refs.skListRef.current, 1, 90);
    }
    if (!inView && wasIn.current) {
      setDrOpen(false);
      setDrScrim(false);
      setSel(null);
      setMvOpen(false);
      setMv(null);
      setRv(null);
      setIh(null);
      setPop(null);
    }
    wasIn.current = inView;
  }, [inView, refs.skRef, refs.skListRef]);
  useLayoutEffect(() => {
    if (rv) anim(refs.skRvRef.current, [{ opacity: 0, transform: 'translateY(-50%) translateY(18px) scale(.96)' }, { opacity: 1, transform: 'translateY(-50%)' }], { duration: 360, easing: 'cubic-bezier(.2,.9,.22,1)' });
  }, [rv, refs.skRvRef]);
  useLayoutEffect(() => {
    if (ih) anim(refs.skIhRef.current, [{ opacity: 0, transform: 'translateY(-50%) translateY(18px) scale(.96)' }, { opacity: 1, transform: 'translateY(-50%)' }], { duration: 360, easing: 'cubic-bezier(.2,.9,.22,1)' });
  }, [ih, refs.skIhRef]);
  useLayoutEffect(() => {
    if (popId) anim(refs.skRef.current?.querySelector('[data-skpop]'), [{ opacity: 0, transform: 'translateY(-6px) scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: E });
  }, [popId, refs.skRef]);
  useLayoutEffect(() => {
    if (saved) anim(refs.skRef.current?.querySelector('[data-sksave]'), [{ transform: 'scale(1)' }, { transform: 'scale(1.06)', offset: 0.4 }, { transform: 'none' }], { duration: 420, easing: E });
  }, [saved, refs.skRef]);
  const prevQty = useRef(new Map<string, number>());
  useEffect(() => {
    const R = refs.skRef.current;
    for (const x of items) {
      const was = prevQty.current.get(x.productId);
      if (was !== undefined && was !== x.quantity && R) {
        anim(R.querySelector(`[data-skrow="${x.productId}"]`), [{ backgroundColor: 'var(--accentSoft)' }, { backgroundColor: 'transparent' }], { duration: 1200, easing: 'ease-out' });
        if (sel === x.productId) anim(R.querySelector('[data-skqbig]'), [{ transform: 'scale(1)' }, { transform: 'scale(1.08)', offset: 0.35 }, { transform: 'none' }], { duration: 520, easing: E });
      }
      prevQty.current.set(x.productId, x.quantity);
    }
  }, [items, sel, refs.skRef]);

  // ---- drawer
  const open = (pid: string) => () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    refs.skDrRef.current?.getAnimations?.().forEach((a) => a.cancel());
    closing.current = false;
    const was = drOpen;
    setSel(pid);
    setDrOpen(true);
    setDrScrim(true);
    setPop(null);
    requestAnimationFrame(() => {
      const el = refs.skDrRef.current;
      if (!el) return;
      if (!was) anim(el, [{ transform: 'translateX(calc(100% + 30px))' }, { transform: 'none' }], { duration: 440, easing: 'cubic-bezier(.2,.9,.22,1)' });
      el.querySelectorAll('[data-skd]').forEach((x, i) =>
        anim(x, [{ opacity: 0, transform: 'translateX(24px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: 60 + i * 40, easing: E, fill: 'backwards' }),
      );
    });
  };
  const close = () => {
    if (!drOpen || closing.current) return;
    closing.current = true;
    setDrScrim(false);
    const a = anim(refs.skDrRef.current, [{ transform: 'none' }, { transform: 'translateX(calc(100% + 30px))' }], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    const done = () => {
      setDrOpen(false);
      setSel(null);
      refs.skDrRef.current?.getAnimations?.().forEach((x) => x.cancel());
      closing.current = false;
    };
    if (a) a.onfinish = done;
    else done();
  };

  // ---- movement sheet
  const openMv = (kind: Mv['kind'], pid?: string) => () => {
    const id = pid ?? sel;
    if (!id) return;
    if (!item(id)?.tracked) return toast('Activez le suivi du stock pour ce produit');
    refs.skMvRef.current?.getAnimations?.().forEach((a) => a.cancel());
    mvClosing.current = false;
    const was = mvOpen;
    setMv({ pid: id, kind, qty: '', reason: null, note: '' });
    setMvOpen(true);
    if (!was) requestAnimationFrame(() => anim(refs.skMvRef.current, [{ transform: 'translateX(calc(100% + 30px))' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.22,1)' }));
  };
  const closeMv = () => {
    if (!mvOpen || mvClosing.current) return;
    mvClosing.current = true;
    const a = anim(refs.skMvRef.current, [{ transform: 'none' }, { transform: 'translateX(calc(100% + 30px))' }], { duration: 280, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    const done = () => {
      setMvOpen(false);
      setMv(null);
      refs.skMvRef.current?.getAnimations?.().forEach((x) => x.cancel());
      mvClosing.current = false;
    };
    if (a) a.onfinish = done;
    else done();
  };
  const patchMv = (x: Partial<Mv>) => setMv((m) => (m ? { ...m, ...x } : m));
  const prevMvKind = useRef(mv?.kind);
  useLayoutEffect(() => {
    if (mv && prevMvKind.current && mv.kind !== prevMvKind.current)
      refs.skMvRef.current?.querySelectorAll('[data-skmvb]').forEach((el, i) =>
        anim(el, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: i * 30, easing: E, fill: 'backwards' }),
      );
    prevMvKind.current = mv?.kind;
  }, [mv, refs.skMvRef]);
  const prevMvQty = useRef(mv?.qty);
  useLayoutEffect(() => {
    if (mv && prevMvQty.current !== undefined && mv.qty !== prevMvQty.current)
      anim(refs.skMvRef.current?.querySelector('[data-skres]'), [{ transform: 'scale(.94)', opacity: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: E });
    prevMvQty.current = mv?.qty;
  }, [mv, refs.skMvRef]);
  const mvKey = (k: string) => () => {
    if (!mv) return;
    let v = mv.qty;
    if (k === 'C') v = '';
    else if (k === '⌫') v = v.slice(0, -1);
    else {
      v = (v === '0' ? '' : v) + k;
      if (v.length > 4) return shake(refs.skMvRef.current?.querySelector('[data-skqv]'));
    }
    patchMv({ qty: v });
  };
  const calc = (m: Mv) => {
    const it = item(m.pid) ?? ({ quantity: 0, unit: 'pièce' } as StockItemInfo);
    const cur = it.quantity;
    const has = m.qty !== '';
    const n = has ? parseInt(m.qty, 10) || 0 : 0;
    const delta = m.kind === 'in' ? n : m.kind === 'out' ? -n : n - cur;
    const next = cur + delta;
    let err = '';
    if (has && m.kind !== 'adj' && n <= 0) err = 'Saisissez une quantité supérieure à zéro.';
    else if (has && m.kind === 'out' && n > cur) err = `Sortie impossible · seulement ${cur} ${unitOf(it, cur)} en stock.`;
    else if (has && m.kind === 'adj' && n === cur) err = 'La quantité saisie est identique au stock actuel.';
    const sens = m.kind === 'adj' || (m.kind === 'out' && n >= 10);
    return { it, cur, has, n, delta, next, err, sens, ok: has && !err && !!m.reason && (m.reason !== 'Autre' || !!m.note.trim()) };
  };
  const mvOk = () => {
    if (!mv || busy.current) return;
    const R = refs.skMvRef.current;
    const c = calc(mv);
    if (!c.has) return shake(R?.querySelector('[data-skqv]')), toast('Saisissez une quantité');
    if (c.err) return shake(R?.querySelector('[data-skqv]')), toast(c.err);
    if (!mv.reason) return shake(R?.querySelector('[data-skrs]')), toast('Choisissez un motif');
    if (mv.reason === 'Autre' && !mv.note.trim()) return shake(R?.querySelector('[data-sknote]')), toast('Précisez le motif dans la note');
    const m = mv;
    const go = async (token: string | null) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const r = await call('stock.move', { operationId: newOperationId(), productId: m.pid, kind: m.kind, quantity: c.n, reason: m.reason!, note: m.note.trim() || null, approvalToken: token });
        closeMv();
        toast(`${KIND[m.kind][0]} enregistrée · ${r.name} ${c.cur} → ${r.quantity} ${unitOf(r, r.quantity)}`, 'ok');
      } catch (e) {
        toast(errMsg(e));
      } finally {
        busy.current = false;
      }
    };
    if (c.sens && !mgr) return askPin('Mouvement de stock sensible', 'stock.adjust', null, (token) => go(token), 'Ce mouvement demande une autorisation. Un responsable peut valider avec son code PIN.');
    void go(null);
  };

  // ---- settings (sensitive: stock.adjust or a manager's PIN)
  const settings = (patch: { tracked?: boolean; threshold?: number; unit?: string }, done: (r: StockItemInfo) => string) => {
    const pid = sel;
    if (!pid) return;
    const go = async (token: string | null) => {
      try {
        const r = await call('stock.settings', { operationId: newOperationId(), productId: pid, tracked: patch.tracked ?? null, threshold: patch.threshold ?? null, unit: patch.unit ?? null, approvalToken: token });
        const msg = done(r);
        if (msg) toast(msg, 'ok');
      } catch (e) {
        toast(errMsg(e));
      }
    };
    if (!mgr) return askPin('Réglages du stock', 'stock.adjust', null, (token) => go(token));
    void go(null);
  };
  const toggleTrack = () => {
    const x = sel ? item(sel) : undefined;
    if (!x) return;
    const on = !x.tracked;
    settings({ tracked: on }, (r) => (on ? `Suivi activé · ${r.name} · saisissez la quantité par un ajustement` : `Suivi désactivé · ${r.name} n’est plus déduit des ventes`));
  };
  const bumpMin = (d: number) => () => {
    const x = sel ? item(sel) : undefined;
    if (x) settings({ threshold: Math.max(0, Math.min(999, x.threshold + d)) }, () => '');
  };
  const setUnit = (u: string) => () => settings({ unit: u }, () => '');

  // ---- inventory (draft on the gateway, shared by every till)
  const invLines = (dr: StockInventoryInfo | null) => {
    if (!dr) return [];
    return items
      .filter((x) => x.tracked && (dr.scope === 'all' || x.category === dr.scope))
      .map((x) => {
        const l = local[x.productId];
        const raw = l !== undefined ? l : dr.counts[x.productId] !== undefined ? String(dr.counts[x.productId]) : '';
        const has = raw !== '';
        const n = has ? parseInt(raw, 10) || 0 : null;
        return { pid: x.productId, x, has, n, raw, diff: has ? (n ?? 0) - x.quantity : 0 };
      });
  };
  useEffect(() => setLocal({}), [draft?.id]);
  const sendCount = (pid: string, v: string) => {
    if (!draft) return;
    setLocal((m) => ({ ...m, [pid]: v }));
    void call('stock.inventory.count', { inventoryId: draft.id, productId: pid, counted: v === '' ? null : parseInt(v, 10) }).catch((e: unknown) => toast(errMsg(e)));
  };
  const invStart = async () => {
    const n = items.filter((x) => x.tracked && (invScope === 'all' || x.category === invScope)).length;
    if (!n) return toast('Aucun produit suivi dans ce périmètre');
    try {
      const r = await call('stock.inventory.start', { operationId: newOperationId(), scope: invScope });
      setInvF('all');
      setQ('');
      toast(`Inventaire ${r.id} démarré · ${n} produits à compter`, 'ok');
    } catch (e) {
      toast(errMsg(e));
    }
  };
  const invConfirm = () => {
    if (!draft || busy.current) return;
    const id = draft.id;
    const go = async (token: string | null) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const r = await call('stock.inventory.validate', { operationId: newOperationId(), inventoryId: id, approvalToken: token });
        setRv(null);
        setIh(r.id);
        toast(`Inventaire ${r.id} validé · ${r.lines.length} ajustement${r.lines.length > 1 ? 's' : ''} appliqué${r.lines.length > 1 ? 's' : ''}`, 'ok');
      } catch (e) {
        toast(errMsg(e));
      } finally {
        busy.current = false;
      }
    };
    if (!mgr) return askPin('Valider l’inventaire', 'stock.adjust', null, (token) => go(token));
    void go(null);
  };
  const invDiscard = async () => {
    if (!draft) return;
    try {
      await call('stock.inventory.discard', { operationId: newOperationId(), inventoryId: draft.id });
      setRv(null);
      toast('Inventaire abandonné · aucun stock modifié', 'ok');
    } catch (e) {
      toast(errMsg(e));
    }
  };

  // ---- keyboard (design skKey / skGuard)
  useEffect(() => {
    if (!inView) return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
        if (e.key === 'Escape') t.blur();
        return;
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (rv) return setRv(null);
        if (ih) return setIh(null);
        if (mvOpen) return closeMv();
        if (popId) return setPop(null);
        if (drOpen) return close();
        return p.back();
      }
      if (mvOpen && /^[0-9]$/.test(e.key)) return e.preventDefault(), mvKey(e.key)();
      if (mvOpen && e.key === 'Backspace') return e.preventDefault(), mvKey('⌫')();
      if (mvOpen && e.key === 'Enter') return e.preventDefault(), mvOk();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  // ---- values (design stockVals)
  const all = items.map((x) => ({ x, st: x.status as StockStatus }));
  const cnt = { tracked: all.filter((r) => r.x.tracked).length, low: all.filter((r) => r.st === 'low').length, out: all.filter((r) => r.st === 'out').length };
  const nq = norm(q.trim());
  const base = all.filter((r) => (cat === 'all' || r.x.category === cat) && (!nq || norm(`${r.x.name} ${r.x.category}`).includes(nq)));
  const fc = { all: base.length, low: base.filter((r) => r.st === 'low').length, out: base.filter((r) => r.st === 'out').length, none: base.filter((r) => r.st === 'none').length };
  const order = (pid: string) => items.findIndex((x) => x.productId === pid);
  const list = base.filter((r) => f === 'all' || r.st === f).sort((a, b) => RANK[a.st] - RANK[b.st] || order(a.x.productId) - order(b.x.productId));
  const dot = (h: number | null) => (h == null ? 'var(--ink3)' : `oklch(0.66 0.11 ${h})`);
  const pill = (st: StockStatus) => ({ label: PILL[st][0], bg: PILL[st][1], color: PILL[st][2] });
  const skRows = list.map((r) => {
    const c = catOf(r.x.category);
    const P = pill(r.st);
    const s = drOpen && sel === r.x.productId;
    return {
      pid: r.x.productId,
      name: r.x.name,
      sub: r.x.tracked ? `${c.name} · ${r.x.unit}` : c.name,
      dot: dot(c.hue),
      tracked: r.x.tracked,
      untracked: !r.x.tracked,
      qty: String(r.x.quantity),
      unit: unitOf(r.x, r.x.quantity),
      min: r.x.tracked ? `≤ ${r.x.threshold}` : '—',
      qColor: r.st === 'out' ? 'var(--dangerInk)' : r.st === 'low' ? 'var(--accentInk)' : 'var(--ink)',
      st: P.label,
      stBg: P.bg,
      stColor: P.color,
      bg: s ? 'var(--raised)' : 'transparent',
      aria: `${r.x.name}, ${r.x.tracked ? `${r.x.quantity} ${unitOf(r.x, r.x.quantity)}, ` : ''}${P.label}`,
      open: open(r.x.productId),
    };
  });
  const chipF = (
    [
      ['all', 'Tous', fc.all],
      ['low', 'Stock faible', fc.low],
      ['out', 'Rupture', fc.out],
      ['none', 'Non suivis', fc.none],
    ] as [StockStatus | 'all', string, number][]
  ).map(([id, l, n]) => {
    const on = f === id;
    const warn = (id === 'low' || id === 'out') && n > 0;
    return {
      label: l,
      n: String(n),
      on,
      bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
      color: on ? 'var(--accentInk)' : 'var(--ink)',
      ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
      nBg: on ? 'var(--surface)' : warn ? (id === 'out' ? 'var(--dangerSoft)' : 'var(--accentSoft)') : 'var(--canvas)',
      nColor: warn ? (id === 'out' ? 'var(--dangerInk)' : 'var(--accentInk)') : 'var(--ink2)',
      tap: () => (setF(id), setPop(null)),
    };
  });
  const pop = <V extends string>(id: string, label: string, on: boolean, opts: [V, string][], cur: V, set: (v: V) => void) => ({
    id,
    label,
    open: popId === id,
    rot: popId === id ? '180deg' : '0deg',
    bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
    color: on ? 'var(--accentInk)' : 'var(--ink)',
    ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
    tap: () => setPop((x) => (x === id ? null : id)),
    opts: opts.map(([v, l]) => ({ label: l, ck: v === cur ? 1 : 0, fw: v === cur ? 600 : 500, bg: v === cur ? 'var(--sunken)' : 'transparent', tap: () => (set(v), setPop(null)) })),
  });
  const usedCats = cats.filter((c) => items.some((x) => x.category === c.id));
  const catChip = pop('cat', cat === 'all' ? 'Toutes les catégories' : catOf(cat).name, cat !== 'all', [['all', 'Toutes les catégories'], ...usedCats.map((c) => [c.id, c.name] as [string, string])], cat, setCat);

  const sx = sel ? item(sel) : undefined;
  let sksdr = { kicker: '', name: '', st: '', stBg: 'var(--sunken)', stColor: 'var(--ink)', qty: '0', unit: '', tracked: false, untracked: true, minTxt: '', min: '0', track: 'var(--ink3)', knob: '0px',
    units: [] as { label: string; on: boolean; bg: string; color: string; ring: string; tap: () => void }[],
    movs: [] as { time: string; label: string; by: string; delta: string; dColor: string; next: string; sep: string }[], noMovs: true, actOp: 0.4, note: '' };
  if (sx) {
    const P = pill(sx.status);
    const ms = (snapshot?.movements ?? []).filter((m) => m.productId === sx.productId).slice(0, 8);
    sksdr = {
      kicker: `${catOf(sx.category).name} · stock ${p.branchName}`,
      name: sx.name,
      st: P.label,
      stBg: P.bg,
      stColor: P.color,
      qty: String(sx.quantity),
      unit: unitOf(sx, sx.quantity),
      tracked: sx.tracked,
      untracked: !sx.tracked,
      minTxt: sx.tracked ? `Alerte à partir de ${sx.threshold} ${unitOf(sx, sx.threshold)}` : 'Le stock de ce produit n’est pas suivi',
      min: String(sx.threshold),
      track: sx.tracked ? 'var(--accent)' : 'var(--ink3)',
      knob: sx.tracked ? '22px' : '0px',
      units: UNITS.map((u) => ({ label: u, on: sx.unit === u, bg: sx.unit === u ? 'var(--accentSoft)' : 'var(--sunken)', color: sx.unit === u ? 'var(--accentInk)' : 'var(--ink)', ring: sx.unit === u ? 'inset 0 0 0 1.5px var(--accent)' : 'none', tap: setUnit(u) })),
      movs: ms.map((m, i) => ({
        time: when(m.at, now),
        label: `${KIND[m.kind][0]}${m.reason ? ' · ' + m.reason : ''}`,
        by: `${m.byName ?? ''}${m.approvedByName && m.approvedByName !== m.byName ? ' · validé par ' + m.approvedByName : ''}${m.note ? ' · ' + m.note : ''}`,
        delta: sign(m.delta),
        dColor: m.delta > 0 ? 'var(--ok)' : 'var(--dangerInk)',
        next: `→ ${m.next}`,
        sep: i ? '0 -1px 0 var(--line)' : 'none',
      })),
      noMovs: !ms.length,
      actOp: sx.tracked ? 1 : 0.4,
      note: sx.tracked
        ? 'Déduction automatique après chaque encaissement confirmé. Les commandes annulées avant encaissement ne sont jamais déduites.'
        : 'Activez le suivi pour déduire ce produit des ventes et l’afficher en rupture dans la caisse. Les produits non suivis restent toujours disponibles.',
    };
  }

  let skmv = { kicker: '', title: '', label: '', qty: '0', qColor: 'var(--ink3)', unit: '', kinds: [] as { label: string; on: boolean; color: string; tap: () => void }[], kindI: 0,
    keys: [] as { label: string; aria: string; color: string; tap: () => void }[], cur: '', delta: '', dColor: 'var(--ink2)', next: '', nUnit: '', nSt: '', nBg: 'var(--sunken)', nColor: 'var(--ink2)',
    hasNSt: false, hasErr: false, err: '', reasons: [] as { label: string; bg: string; color: string; ring: string; ckW: string; tap: () => void }[], note: '', notePh: '', noteRing: 'none',
    meta: '', sens: false, sensTxt: '', ok: '', okBg: 'var(--sunken)', okColor: 'var(--ink2)', okShadow: 'none' };
  if (mv) {
    const c = calc(mv);
    const K = KIND[mv.kind];
    const nx = Math.max(0, c.next);
    const nP = pill(c.it.tracked === false ? 'none' : nx <= 0 ? 'out' : nx <= (c.it.threshold ?? 0) ? 'low' : 'ok');
    skmv = {
      kicker: `Mouvement de stock · ${c.it.name ?? ''}`,
      title: K[1]!,
      label: K[2]!,
      qty: c.has ? String(c.n) : '0',
      qColor: c.has ? (c.err ? 'var(--dangerInk)' : 'var(--ink)') : 'var(--ink3)',
      unit: unitOf(c.it, c.n),
      kinds: (['in', 'out', 'adj'] as const).map((k) => ({ label: KIND[k][0]!, on: mv.kind === k, color: mv.kind === k ? 'var(--ink)' : 'var(--ink2)', tap: () => patchMv({ kind: k, reason: null, qty: '' }) })),
      kindI: ['in', 'out', 'adj'].indexOf(mv.kind),
      keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => ({ label: k, aria: k === '⌫' ? 'Effacer' : k === 'C' ? 'Tout effacer' : k, color: k === 'C' || k === '⌫' ? 'var(--ink2)' : 'var(--ink)', tap: mvKey(k) })),
      cur: String(c.cur),
      delta: c.has ? sign(c.delta) : '—',
      dColor: !c.has ? 'var(--ink3)' : c.delta >= 0 ? 'var(--ok)' : 'var(--dangerInk)',
      next: c.has && !c.err ? String(nx) : '—',
      nUnit: unitOf(c.it, nx),
      nSt: c.has && !c.err ? nP.label : '',
      nBg: nP.bg,
      nColor: nP.color,
      hasNSt: c.has && !c.err,
      hasErr: !!c.err,
      err: c.err,
      reasons: REASONS[mv.kind].map((r) => {
        const on = mv.reason === r;
        return { label: r, bg: on ? 'var(--accentSoft)' : 'var(--sunken)', color: on ? 'var(--accentInk)' : 'var(--ink)', ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none', ckW: on ? '16px' : '0px', tap: () => patchMv({ reason: r }) };
      }),
      note: mv.note,
      notePh: mv.reason === 'Autre' ? 'Précisez le motif (obligatoire)' : 'Note facultative',
      noteRing: mv.reason === 'Autre' && !mv.note.trim() ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
      meta: `Par ${p.operatorFirst} · ${when(new Date().toISOString(), now)} · ${p.branchName}`,
      sens: c.sens,
      sensTxt: c.sens ? (mgr ? 'Mouvement sensible · enregistré sous votre responsabilité.' : 'Mouvement sensible · le code PIN d’un responsable sera demandé.') : '',
      ok: c.sens && !mgr ? 'Continuer avec un code PIN' : K[3]!,
      okBg: c.ok ? 'var(--accent)' : 'var(--sunken)',
      okColor: c.ok ? 'var(--onAccent)' : 'var(--ink2)',
      okShadow: c.ok ? '0 12px 26px -14px var(--accent)' : 'none',
    };
  }

  const IL = invLines(draft);
  const counted = IL.filter((l) => l.has).length;
  const diffs = IL.filter((l) => l.has && l.diff !== 0);
  const invList = IL.filter((l) => (invF === 'all' || (invF === 'todo' ? !l.has : l.has && l.diff !== 0)) && (!nq || norm(l.x.name).includes(nq)));
  const skinv = {
    has: !!draft,
    none: !draft,
    id: draft?.id ?? '',
    meta: draft ? `Démarré ${when(draft.startedAt, now)} par ${draft.startedBy ?? '—'} · ${draft.scope === 'all' ? 'tous les produits suivis' : catOf(draft.scope).name}` : '',
    prog: `${counted} / ${IL.length} comptés`,
    progW: `${IL.length ? Math.round((counted / IL.length) * 100) : 0}%`,
    diffN: `${diffs.length} écart${diffs.length > 1 ? 's' : ''}`,
    rows: invList.map((l) => ({
      pid: l.pid,
      name: l.x.name,
      sub: `${catOf(l.x.category).name} · ${l.x.unit}`,
      exp: String(l.x.quantity),
      val: l.raw,
      ph: String(l.x.quantity),
      inRing: l.has ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
      diff: l.has ? (l.diff === 0 ? 'Conforme' : sign(l.diff)) : 'À compter',
      dColor: !l.has ? 'var(--ink3)' : l.diff === 0 ? 'var(--ok)' : l.diff > 0 ? 'var(--accentInk)' : 'var(--dangerInk)',
      onIn: (e: ChangeEvent<HTMLInputElement>) => sendCount(l.pid, String(e.target.value).replace(/\D/g, '').slice(0, 4)),
      dec: () => sendCount(l.pid, String(Math.max(0, (l.has ? (l.n ?? 0) : l.x.quantity) - 1))),
      inc: () => sendCount(l.pid, String(Math.min(9999, (l.has ? (l.n ?? 0) : l.x.quantity) + 1))),
      aria: `Quantité comptée pour ${l.x.name}`,
    })),
    empty: !invList.length,
    filters: (
      [
        ['all', 'Tous', IL.length],
        ['todo', 'À compter', IL.length - counted],
        ['diff', 'Écarts', diffs.length],
      ] as ['all' | 'todo' | 'diff', string, number][]
    ).map(([id, l, n]) => {
      const on = invF === id;
      return { label: l, n: String(n), bg: on ? 'var(--accentSoft)' : 'var(--sunken)', color: on ? 'var(--accentInk)' : 'var(--ink)', ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none', nBg: on ? 'var(--surface)' : 'var(--canvas)', tap: () => setInvF(id) };
    }),
    scopes: [
      ['all', `Tous les produits suivis · ${cnt.tracked}`],
      ...usedCats.map((c) => [c.id, `${c.name} · ${items.filter((x) => x.tracked && x.category === c.id).length}`]).filter((x) => !/· 0$/.test(x[1]!)),
    ].map(([id, l]) => {
      const on = invScope === id;
      return { label: l!, bg: on ? 'var(--accentSoft)' : 'var(--raised)', color: on ? 'var(--accentInk)' : 'var(--ink)', ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none', tap: () => setInvScope(id!) };
    }),
    hist: (snapshot?.inventories ?? []).map((h) => ({
      id: h.id,
      when: when(h.closedAt ?? h.startedAt, now),
      who: `${h.startedBy ?? '—'}${h.validatedBy && h.validatedBy !== h.startedBy ? ' · validé par ' + h.validatedBy : ''}`,
      n: h.lines.length ? `${h.lines.length} écart${h.lines.length > 1 ? 's' : ''}` : 'Aucun écart',
      nBg: h.lines.length ? 'var(--accentSoft)' : 'var(--okSoft)',
      nColor: h.lines.length ? 'var(--accentInk)' : 'var(--ok)',
      open: () => setIh(h.id),
    })),
    noHist: !(snapshot?.inventories ?? []).length,
  };
  const rvOpen = inView && !!rv && !!draft;
  const skrv = {
    pe: rvOpen ? 'auto' : 'none',
    vis: rvOpen ? 'visible' : 'hidden',
    scrim: rvOpen ? 1 : 0,
    isReview: rv === 'review',
    isDiscard: rv === 'discard',
    title: rv === 'discard' ? 'Abandonner l’inventaire ?' : `Vérifier les écarts · ${draft?.id ?? ''}`,
    sum: `${diffs.length} écart${diffs.length > 1 ? 's' : ''} · ${counted - diffs.length} conforme${counted - diffs.length > 1 ? 's' : ''} · ${IL.length - counted} non compté${IL.length - counted > 1 ? 's' : ''}`,
    lines: diffs.map((l) => ({ name: l.x.name, exp: String(l.x.quantity), cnt: String(l.n), diff: sign(l.diff), dColor: l.diff > 0 ? 'var(--accentInk)' : 'var(--dangerInk)', unit: unitOf(l.x, l.n ?? 0) })),
    noDiff: !diffs.length,
    warn: `${IL.length - counted ? `Les ${IL.length - counted} produits non comptés gardent leur quantité actuelle. ` : ''}${mgr ? 'Les ajustements seront validés à votre nom.' : 'Le code PIN d’un responsable sera demandé.'} Cette opération est définitive et conservée dans l’historique.`,
    ok: mgr ? (diffs.length ? `Confirmer ${diffs.length} ajustement${diffs.length > 1 ? 's' : ''}` : 'Valider l’inventaire') : 'Continuer avec un code PIN',
    discardTxt: `${counted} quantité${counted > 1 ? 's' : ''} saisie${counted > 1 ? 's' : ''} ser${counted > 1 ? 'ont' : 'a'} perdue${counted > 1 ? 's' : ''}. Aucun stock ne sera modifié.`,
  };
  const ihRec = ih ? (snapshot?.inventories ?? []).find((h) => h.id === ih) : undefined;
  const ihOpen = inView && !!ihRec;
  const skih = {
    pe: ihOpen ? 'auto' : 'none',
    vis: ihOpen ? 'visible' : 'hidden',
    scrim: ihOpen ? 1 : 0,
    title: ihRec ? `Inventaire ${ihRec.id}` : '',
    facts: ihRec
      ? [
          { k: 'Périmètre', v: ihRec.scopeName },
          { k: 'Comptés', v: `${ihRec.counted} / ${ihRec.total}` },
          { k: 'Démarré', v: `${when(ihRec.startedAt, now)} · ${ihRec.startedBy ?? '—'}` },
          { k: 'Validé', v: `${when(ihRec.closedAt ?? ihRec.startedAt, now)} · ${ihRec.validatedBy ?? '—'}` },
        ]
      : [],
    lines: ihRec ? ihRec.lines.map((l) => ({ name: l.name, exp: String(l.expected), cnt: String(l.counted), diff: sign(l.diff), dColor: l.diff > 0 ? 'var(--accentInk)' : 'var(--dangerInk)' })) : [],
    noLines: !!ihRec && !ihRec.lines.length,
  };
  const D = 86400000;
  const d0 = new Date(now);
  d0.setHours(0, 0, 0, 0);
  const t0 = d0.getTime();
  const hqn = norm(hq.trim());
  const from = hDate === 'today' ? t0 : hDate === '7' ? t0 - 6 * D : hDate === '30' ? t0 - 29 * D : 0;
  const movs = snapshot?.movements ?? [];
  const ops = [...new Set(movs.map((x) => x.byName).filter((x): x is string => !!x))].sort();
  const hl = movs.filter((x) => Date.parse(x.at) >= from && (hType === 'all' || x.kind === hType) && (hOp === 'all' || x.byName === hOp) && (!hqn || norm(`${x.productName} ${x.reason} ${x.byName ?? ''}`).includes(hqn)));
  const skhrows = hl.slice(0, 120).map((x) => {
    const it = item(x.productId);
    const TP = TPILL[x.kind];
    return {
      id: x.id,
      when: when(x.at, now),
      name: x.productName,
      type: KIND[x.kind][0]!,
      tBg: TP[0],
      tColor: TP[1],
      reason: x.reason || '—',
      by: `${x.byName ?? ''}${x.approvedByName && x.approvedByName !== x.byName ? ' · validé par ' + x.approvedByName : ''}${x.note ? ' · ' + x.note : ''}`,
      prev: String(x.previous),
      delta: sign(x.delta),
      dColor: x.delta > 0 ? 'var(--ok)' : 'var(--dangerInk)',
      next: String(x.next),
      unit: it?.unit ?? '',
      open: open(x.productId),
    };
  });
  const hChips = [
    pop('hdate', { today: 'Aujourd’hui', 7: '7 derniers jours', 30: '30 derniers jours', all: 'Toutes les dates' }[hDate], hDate !== '7', [['today', 'Aujourd’hui'], ['7', '7 derniers jours'], ['30', '30 derniers jours'], ['all', 'Toutes les dates']], hDate, setHDate),
    pop('htype', hType === 'all' ? 'Tous les types' : KIND[hType][0]!, hType !== 'all', [['all', 'Tous les types'], ['in', 'Entrées'], ['out', 'Sorties'], ['adj', 'Ajustements'], ['sale', 'Ventes'], ['inv', 'Inventaires']], hType, setHType),
    pop('hop', hOp === 'all' ? 'Tous les opérateurs' : hOp, hOp !== 'all', [['all', 'Tous les opérateurs'], ...ops.map((o) => [o, o] as [string, string])], hOp, setHOp),
  ];
  const tabI = Math.max(0, TABS.findIndex((t) => t[0] === tab));
  const isH = tab === 'hist';
  const alertN = cnt.low + cnt.out;
  const qv = isH ? hq : q;

  return {
    ...refs,
    skOp: inView ? 1 : 0,
    skX: inView ? '0px' : '28px',
    skPE: inView ? 'auto' : 'none',
    skVis: inView ? 'visible' : 'hidden',
    skTrans: inView
      ? 'opacity 260ms ease, transform 400ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 0s'
      : 'opacity 220ms ease, transform 340ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 340ms',
    skBack: p.back,
    skAlertN: String(alertN),
    skHasAlert: alertN > 0,
    skSum: snapshot ? `${cnt.tracked} suivis · ${cnt.low} en stock faible · ${cnt.out} en rupture` : 'Chargement du stock…',
    skBranchTxt: `Stock propre à ${p.branchName}`,
    skTabs: TABS.map(([id, name], i) => ({ name, on: i === tabI, color: i === tabI ? 'var(--ink)' : 'var(--ink2)', dot: id === 'inv' && !!draft, tap: () => (setTab(id), setPop(null)) })),
    skTabI: tabI,
    skIsO: tab === 'overview',
    skIsI: tab === 'inv',
    skIsH: isH,
    skShowQ: tab !== 'inv' || !!draft,
    skQv: qv,
    skQPh: isH ? 'Produit, motif, opérateur…' : 'Rechercher un produit…',
    skOnQ: (e: ChangeEvent<HTMLInputElement>) => (isH ? setHq : setQ)(e.target.value.slice(0, 30)),
    skHasQ: !!qv,
    skClearQ: () => (isH ? setHq : setQ)(''),
    skQRing: qv ? 'inset 0 0 0 2px var(--accent)' : 'none',
    skChipF: chipF,
    skCatChip: catChip,
    skHChips: hChips,
    skPopOpen: !!popId,
    skPopClose: () => setPop(null),
    skRows,
    skEmpty: !skRows.length,
    skEmptyT: 'Aucun produit',
    skEmptyS: snapshot ? 'Aucun produit ne correspond à cette recherche ou à ces filtres.' : 'Le stock se charge depuis la passerelle de la succursale.',
    skDrPE: drScrim ? 'auto' : 'none',
    skDrVis: drOpen ? 'visible' : 'hidden',
    skDrScrimOp: drScrim ? 1 : 0,
    skClose: close,
    sksdr,
    skToggleTrack: toggleTrack,
    skMinDec: bumpMin(-1),
    skMinInc: bumpMin(1),
    skActIn: openMv('in'),
    skActOut: openMv('out'),
    skActAdj: openMv('adj'),
    skMvVis: mvOpen ? 'visible' : 'hidden',
    skMvPE: mvOpen ? 'auto' : 'none',
    skCloseMv: closeMv,
    skmv,
    skMvOk: mvOk,
    skMvNote: (e: ChangeEvent<HTMLInputElement>) => patchMv({ note: e.target.value.slice(0, 80) }),
    skinv,
    skInvStart: () => void invStart(),
    skInvSave: () => {
      setSaved(Date.now());
      toast(`Brouillon enregistré · ${counted} / ${IL.length} comptés · reprise possible à tout moment`, 'ok');
    },
    skInvReview: () => (counted ? setRv('review') : toast('Comptez au moins un produit avant de vérifier')),
    skInvAskDiscard: () => setRv('discard'),
    skrv,
    skRvClose: () => setRv(null),
    skInvConfirm: invConfirm,
    skInvDiscard: () => void invDiscard(),
    skih,
    skIhClose: () => setIh(null),
    skhrows,
    skHEmpty: !skhrows.length,
    skHMore: hl.length > 120 ? `120 mouvements les plus récents sur ${hl.length}` : `${hl.length} mouvement${hl.length > 1 ? 's' : ''} · historique en lecture seule`,
  };
}

export type StockBindings = ReturnType<typeof useStockCtl>;

function animRows(L: HTMLElement | null, dir: number, delay: number) {
  if (!L) return;
  Array.from(L.querySelectorAll('[data-skrow], [data-skempty]'))
    .slice(0, 12)
    .forEach((el, i) => anim(el, [{ opacity: 0, transform: `translateX(${dir * 20}px)` }, { opacity: 1, transform: 'none' }], { duration: 340, delay: delay + i * 24, easing: E, fill: 'backwards' }));
}

/** The order view's tile stock state (design skTile): "Reste N", low, out, or full (nothing left beyond this ticket). */
export function stockTile(x: StockItemInfo | undefined, inCart: number, ownSaved: number) {
  if (!x || !x.tracked) return { tracked: false, out: false, low: false, full: false, txt: '', left: Infinity };
  const left = x.quantity - (x.reserved - ownSaved) - inCart;
  return { tracked: true, out: x.quantity <= 0, low: x.quantity > 0 && x.quantity <= x.threshold, full: x.quantity > 0 && left <= 0, txt: `Reste ${Math.max(0, left)}`, left };
}

export type StockTile = ReturnType<typeof stockTile>;

