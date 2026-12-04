import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../bridge/bridge';
import type { BranchPrinter, PrintersSnapshot, Product, StaffPermission } from '../bridge/contracts';
import { newOperationId } from '../gateway/shared';
import { correctLine, setLine, type Till } from './posModel';
import {
  formOf,
  initialSettingsUi,
  joinNote,
  noteSet,
  type PrinterForm,
  prSig,
  type PrTest,
  type SettingsActions,
  type SettingsRefs,
  type SettingsUi,
  splitNote,
  validateForm,
} from './settingsVm';

/**
 * Phase 2.4D (doc 25): state and actions of "Paramètres › Imprimantes", the printer sheet and the customize sheet,
 * with the approved design's motion (sheet slide-in, staggered sections, flip from the tile, paper strip on a test).
 * The gateway owns the registry: every change is an idempotent operation; managing printers needs the "reports"
 * permission or a manager's PIN (the gateway checks the approval again).
 */

const E = 'cubic-bezier(.2,.9,.25,1)';

interface Deps {
  printers: PrintersSnapshot | null;
  catalog: ReadonlyMap<string, Product>;
  catName: (p: Product) => string;
  tillRef: MutableRefObject<Till>;
  setTill: (t: Till) => void;
  toast: (msg: string, tone?: 'ok' | 'info', action?: { label: string; fn: () => void }) => void;
  shake: (el: Element | null | undefined) => void;
  can: (perm: StaffPermission) => boolean;
  askPin: (title: string, perm: StaffPermission, orderId: string | null, then: (token: string, approver: string) => Promise<void> | void, reason?: string) => void;
  guard: (needGateway?: boolean) => boolean;
  errMsg: (e: unknown) => string;
}

export function useSettingsCtl(dp: Deps) {
  const [s, setState] = useState<SettingsUi>(initialSettingsUi);
  const sRef = useRef(s);
  sRef.current = s;
  const dRef = useRef(dp);
  dRef.current = dp;
  const setS = useCallback((p: Partial<SettingsUi> | ((x: SettingsUi) => Partial<SettingsUi> | null)) => {
    setState((cur) => {
      const patch = typeof p === 'function' ? p(cur) : p;
      if (!patch) return cur;
      const next = { ...cur, ...patch };
      sRef.current = next;
      return next;
    });
  }, []);

  const refs: SettingsRefs = {
    stRef: useRef<HTMLElement>(null),
    stPaneRef: useRef<HTMLDivElement>(null),
    prRef: useRef<HTMLElement>(null),
    prBodyRef: useRef<HTMLDivElement>(null),
    sheetRef: useRef<HTMLDivElement>(null),
    sheetInnerRef: useRef<HTMLDivElement>(null),
  };
  const refsRef = useRef(refs);
  refsRef.current = refs;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const list = () => dRef.current.printers?.printers ?? [];
  const setT = (id: string, v: PrTest | null) =>
    setS((x) => {
      const t = { ...x.prTest };
      if (v) t[id] = v;
      else delete t[id];
      return { prTest: t };
    });

  /** Runs a printer change with the "reports" permission, or after a manager's PIN (approval token for that call). */
  const managed = (title: string, fn: (token: string | null) => Promise<void>) => {
    const d = dRef.current;
    if (!d.guard()) return;
    if (d.can('reports')) return void fn(null).catch((e: unknown) => d.toast(d.errMsg(e)));
    d.askPin(title, 'reports', null, (token) => fn(token).catch((e: unknown) => d.toast(d.errMsg(e))),
      'Modifier les imprimantes de la branche demande une autorisation. Un responsable peut valider avec son code PIN.');
  };
  const request = (f: PrinterForm, token: string | null) => ({
    operationId: newOperationId(),
    printerId: f.id,
    expectedVersion: f.version,
    name: f.name.trim(),
    model: f.model.trim() || null,
    connection: f.conn,
    address: f.conn === 'usb' ? f.addr.trim().toUpperCase() : f.addr.trim(),
    port: f.conn === 'lan' ? parseInt(f.port, 10) : null,
    destinations: f.dests,
    enabled: f.on,
    paperWidthMm: f.width,
    copies: f.copies,
    cut: f.cut,
    approvalToken: token,
  });

  // ------------------------------------------------------------ the settings screen
  const animateIn = useCallback(() => {
    const R = refsRef.current.stRef.current;
    if (!R) return;
    R.querySelector('[data-sttitle]')?.animate([{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: E });
    R.querySelectorAll('[data-stnav]').forEach((el, i) =>
      el.animate([{ opacity: 0, transform: 'translateX(-12px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: 40 + i * 24, easing: E, fill: 'backwards' }),
    );
    refsRef.current.stPaneRef.current
      ?.querySelectorAll('[data-stg]')
      .forEach((el, i) =>
        el.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: 110 + i * 40, easing: E, fill: 'backwards' }),
      );
  }, []);

  // ------------------------------------------------------------ printer sheet
  const prClosing = useRef(false);
  const prOpenD = (p: BranchPrinter | null) => {
    const d0 = refsRef.current.prRef.current;
    d0?.getAnimations({ subtree: true }).forEach((x) => x.cancel());
    prClosing.current = false;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const f = formOf(p);
    setS({ prOpen: true, prScrim: true, pr: f });
    requestAnimationFrame(() => {
      const d = refsRef.current.prRef.current;
      if (!d) return;
      if (refsRef.current.prBodyRef.current) refsRef.current.prBodyRef.current.scrollTop = 0;
      d.animate([{ transform: 'translateX(calc(100% + 30px))' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.22,1)' });
      d.querySelectorAll('[data-prsec]').forEach((el, i) =>
        el.animate([{ opacity: 0, transform: 'translateX(28px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 60 + i * 35, easing: E, fill: 'backwards' }),
      );
      if (f.mode === 'new')
        setTimeout(() => {
          const inp = d.querySelector<HTMLInputElement>('[data-prsec="name"] input');
          if (inp && sRef.current.prOpen) inp.focus();
        }, 420);
    });
  };
  const closePr = (force?: boolean) => {
    const st = sRef.current;
    if (!st.prOpen || prClosing.current) return;
    if (force !== true && st.pr && prSig(st.pr) !== st.pr.orig) {
      if (st.pr.discard) return dRef.current.shake(refsRef.current.prRef.current?.querySelector('[data-prfoot]'));
      return setS({ pr: { ...st.pr, discard: true } });
    }
    prClosing.current = true;
    setS({ prScrim: false });
    (document.activeElement as HTMLElement | null)?.blur?.();
    const d = refsRef.current.prRef.current;
    if (!d) {
      prClosing.current = false;
      return setS({ prOpen: false, pr: null });
    }
    const an = d.animate([{ transform: 'none' }, { transform: 'translateX(calc(100% + 30px))' }], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    an.onfinish = () => {
      setS({ prOpen: false, pr: null });
      requestAnimationFrame(() => {
        d.getAnimations().forEach((x) => x.cancel());
        prClosing.current = false;
      });
    };
  };
  const flash = (id: string) => {
    setS({ prFlash: id });
    later(() => setS((x) => (x.prFlash === id ? { prFlash: null } : null)), 1300);
  };
  const paper = (id: string) =>
    refsRef.current.stRef.current
      ?.querySelector(`[data-paper="${id}"]`)
      ?.animate([{ height: '0px', opacity: 1, transform: 'none' }, { height: '15px', opacity: 1, offset: 0.6 }, { height: '15px', opacity: 0, transform: 'translateY(5px)' }], {
        duration: 1300,
        easing: 'cubic-bezier(.3,.7,.3,1)',
      });

  const prSave = () => {
    const f = sRef.current.pr;
    if (!f || f.busy) return;
    const e = validateForm(f, list());
    if (Object.keys(e).length) {
      setS({ pr: { ...f, errors: e, adv: f.adv || !!(e.addr || e.port) } });
      setTimeout(() => dRef.current.shake(refsRef.current.prRef.current?.querySelector('[data-prfoot]')), 0);
      return;
    }
    managed(f.mode === 'new' ? 'Ajouter une imprimante' : `Modifier « ${f.name.trim()} »`, async (token) => {
      setS((x) => (x.pr ? { pr: { ...x.pr, busy: true } } : null));
      try {
        const saved = await call('printers.save', request(f, token));
        closePr(true);
        flash(saved.id);
        dRef.current.toast(f.mode === 'new' ? `Imprimante « ${saved.name} » ajoutée` : `« ${saved.name} » mise à jour`, 'ok');
        if (f.mode === 'new' && saved.enabled) {
          setT(saved.id, 'conn');
          later(() => setT(saved.id, null), 1000);
        }
      } finally {
        setS((x) => (x.pr ? { pr: { ...x.pr, busy: false } } : null));
      }
    });
  };
  const prDel = () => {
    const f = sRef.current.pr;
    if (!f?.id || f.version == null) return;
    managed(`Supprimer « ${f.name} »`, async (token) => {
      await call('printers.delete', { operationId: newOperationId(), printerId: f.id!, expectedVersion: f.version!, approvalToken: token });
      closePr(true);
      dRef.current.toast(`Imprimante « ${f.name} » supprimée · ses bons en attente passent sur une autre imprimante de la destination`);
    });
  };
  const prToggle = (id: string) => {
    const p = list().find((x) => x.id === id);
    if (!p) return;
    const on = !p.enabled;
    managed(`${on ? 'Activer' : 'Désactiver'} « ${p.name} »`, async (token) => {
      const f = { ...formOf(p), on };
      if (on) setT(id, 'conn');
      try {
        const saved = await call('printers.save', request(f, token));
        if (on) {
          const r = await call('printers.test', { printerId: id }).catch(() => ({ ok: false, error: null }));
          dRef.current.toast(r.ok ? `« ${saved.name} » connectée` : `« ${saved.name} » activée mais injoignable`, r.ok ? 'ok' : 'info');
        } else
          dRef.current.toast(`Imprimante « ${p.name} » désactivée`, 'info', {
            label: 'Annuler',
            fn: () => {
              const cur = list().find((x) => x.id === id);
              if (cur && !cur.enabled) prToggle(id);
            },
          });
      } finally {
        setT(id, null);
      }
    });
  };
  const prTestRun = (id: string) => {
    const d = dRef.current;
    const p = list().find((x) => x.id === id);
    if (!p) return;
    if (!p.enabled) return d.toast(`Activez « ${p.name} » pour lancer un test`);
    const t = sRef.current.prTest[id];
    if (t === 'run' || t === 'conn' || !d.guard()) return;
    setT(id, 'run');
    call('printers.test', { printerId: id })
      .then((r) => {
        setT(id, r.ok ? 'ok' : 'err');
        if (r.ok) {
          paper(id);
          d.toast(`Page de test imprimée · ${p.name}`, 'ok');
        } else d.toast(`« ${p.name} » ne répond pas · vérifiez l’alimentation, le câble ou l’adresse`);
      })
      .catch((e: unknown) => {
        setT(id, 'err');
        d.toast(d.errMsg(e));
      })
      .finally(() => later(() => setT(id, null), 2400));
  };

  // ------------------------------------------------------------ customize sheet (Instructions spéciales)
  const sheetOrigin = useRef<HTMLElement | null>(null);
  const shClosing = useRef(false);
  const suppressUntil = useRef(0);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flip = (el: HTMLElement, reverse: boolean) => {
    const sh = refsRef.current.sheetRef.current;
    const stage = sh?.offsetParent?.parentElement ?? null;
    if (!sh || !stage) return null;
    const S = sh.getBoundingClientRect();
    const o = el.getBoundingClientRect();
    const sx = Math.max(o.width / S.width, 0.01);
    const sy = Math.max(o.height / S.height, 0.01);
    const frames = [
      { transform: `translate(${o.left - S.left}px, ${o.top - S.top}px) scale(${sx}, ${sy})`, borderRadius: `${20 / sx}px / ${20 / sy}px` },
      { transform: 'none', borderRadius: '28px' },
    ];
    return reverse ? frames.reverse() : frames;
  };
  const openSheet = (pid: string, el: HTMLElement | null, edit: boolean) => {
    const d = dRef.current;
    const p = d.catalog.get(pid);
    if (!p) return;
    const l = d.tillRef.current.lines.find((x) => x.productId === pid) ?? null;
    const split = l?.note ? splitNote(l.note, noteSet(d.catName(p))) : { chips: [], text: '' };
    sheetOrigin.current = el;
    refsRef.current.sheetRef.current?.getAnimations().forEach((x) => x.cancel());
    shClosing.current = false;
    setS({ shOpen: true, shScrim: true, sheet: { pid, chips: split.chips, text: split.text, qty: edit && l ? l.quantity : 1, edit: edit && !!l, sent: edit && l ? l.sent : 0 } });
    requestAnimationFrame(() => {
      const sh = refsRef.current.sheetRef.current;
      const inner = refsRef.current.sheetInnerRef.current;
      if (!sh) return;
      const fr = el && el.isConnected ? flip(el, false) : null;
      if (fr) {
        sh.animate(fr, { duration: 380, easing: 'cubic-bezier(.2,.9,.22,1)' });
        inner?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }], { duration: 380, easing: 'ease-out' });
      } else sh.animate([{ opacity: 0, transform: 'translateY(18px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.22,1)' });
    });
  };
  const closeSheet = (toCart?: boolean) => {
    if (!sRef.current.shOpen || shClosing.current) return;
    shClosing.current = true;
    setS({ shScrim: false });
    const el = refsRef.current.sheetRef.current;
    const inner = refsRef.current.sheetInnerRef.current;
    if (!el) {
      shClosing.current = false;
      return setS({ shOpen: false, sheet: null });
    }
    let an: Animation;
    const oe = sheetOrigin.current;
    const fr = toCart !== true && oe && oe.isConnected ? flip(oe, true) : null;
    if (toCart === true)
      an = el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(140px) scale(.9)' }], { duration: 240, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    else if (fr) {
      an = el.animate(fr, { duration: 280, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'forwards' });
      inner?.animate([{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], { duration: 280, fill: 'forwards' });
    } else an = el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(14px) scale(.97)' }], { duration: 200, fill: 'forwards' });
    an.onfinish = () => {
      setS({ shOpen: false, sheet: null });
      requestAnimationFrame(() => {
        el.getAnimations().forEach((x) => x.cancel());
        inner?.getAnimations().forEach((x) => x.cancel());
        shClosing.current = false;
      });
    };
  };
  const sheetConfirm = () => {
    const d = dRef.current;
    const sh = sRef.current.sheet;
    const p = sh ? d.catalog.get(sh.pid) : undefined;
    if (!sh || !p || !d.guard(false)) return;
    const next = setLine(d.tillRef.current, p, sh.qty, joinNote(sh.chips, sh.text));
    if (!next) return d.toast('Article déjà envoyé · la correction passe par le bouton − du ticket');
    d.setTill(next);
    closeSheet(true);
  };
  const sheetRemove = () => {
    const d = dRef.current;
    const sh = sRef.current.sheet;
    if (!sh?.edit) return;
    const t = d.tillRef.current;
    const l = t.lines.find((x) => x.productId === sh.pid);
    if (!l) return closeSheet(true);
    if (l.sent) return d.toast('Article déjà envoyé · la correction passe par le bouton − du ticket');
    d.setTill({ ...t, lines: t.lines.filter((x) => x !== l), dirty: true });
    closeSheet(true);
  };

  const actions: SettingsActions = {
    setS,
    prNew: () => prOpenD(null),
    prOpen: (id) => {
      const p = list().find((x) => x.id === id);
      if (p) prOpenD(p);
    },
    closePr,
    prSave,
    prDel,
    prToggle,
    prTestRun,
    sheetConfirm,
    sheetRemove,
    closeSheet,
  };

  return {
    s,
    refs,
    actions,
    animateIn,
    openSheet,
    /** Long press on a product tile opens the sheet (the design's 420 ms hold); the tap that follows is ignored. */
    tileDown: (p: Product, el: HTMLElement) => {
      clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => {
        suppressUntil.current = Date.now() + 700;
        openSheet(p.id, el, false);
      }, 420);
    },
    tileUp: () => clearTimeout(holdTimer.current),
    suppressed: () => Date.now() < suppressUntil.current,
    /** A correction (units already sent): the till keeps the lower quantity until the send carries it. */
    correct: (pid: string, qty: number) => correctLine(dRef.current.tillRef.current, pid, qty),
    escape: () => {
      const st = sRef.current;
      if (st.shOpen) return closeSheet(), true;
      if (st.prOpen) return closePr(), true;
      return false;
    },
  };
}
