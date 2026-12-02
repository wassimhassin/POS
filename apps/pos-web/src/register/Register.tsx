import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BridgeError, call, logToHost } from '../bridge/bridge';
import type { CashOperationResult, CashSession, GatewaySnapshot, OperatorInfo } from '../bridge/contracts';
import { fmt, parseRecv, payEdit } from '../checkout/checkoutMath';
import { newOperationId } from '../gateway/shared';
import { isDuplicateConfirmationRequired, waitForPrintJob } from '../printing/jobs';
import { type PinOutcome, pinFailure } from '../staff/operator';
import { PinDialog } from '../staff/PinDialog';
import { useTheme } from '../lib/theme';
import { countRequest, countTotal, emptyCount, firstName, keyEdit, signed, stepPieces } from './registerMath';
import { buildRegisterVm, initialUi, type PrintState, type RegisterActions, type RegisterUi } from './registerVm';
import { RegisterView, RegisterViewCss } from './RegisterView';
import './register.css';

/**
 * Phase 2.4B (doc 23): the approved "Ouverture & Clôture de caisse" screen of the POS design, on the gateway's cash
 * sessions. Opening, movements, the blind count, the closing and its report are real, idempotent gateway operations;
 * the expected cash is only shown to managers (reports permission) and every amount is computed by the gateway.
 */
export interface RegisterProps {
  open: boolean;
  snapshot: GatewaySnapshot | null;
  operator: OperatorInfo | null;
  staffRequired: boolean;
  pinLength: number;
  bizName: string;
  onClose: () => void;
  onSwitchOperator: () => void;
  onNetwork: () => void;
  onPrinted: () => void;
}

const E = 'cubic-bezier(.2,.9,.25,1)';
type PinRequest = { title: string; onSubmit: (pin: string) => Promise<PinOutcome> };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const errCode = (e: unknown) => (e instanceof BridgeError ? e.code : '');
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function shake(el: Element | null | undefined) {
  el?.animate?.(
    [{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }],
    { duration: 340, easing: 'ease-out' },
  );
}

export function Register(props: RegisterProps) {
  const { open, snapshot, operator, staffRequired, pinLength, bizName, onClose, onSwitchOperator, onNetwork, onPrinted } = props;
  const status = snapshot?.status ?? null;
  const connected = status?.state === 'connected';
  const manager = !staffRequired || (operator?.permissions.includes('reports') ?? false);
  const { theme, toggle: toggleTheme } = useTheme();

  const [mounted, setMounted] = useState(open);
  const [ui, setUi] = useState<RegisterUi>(initialUi);
  const [current, setCurrent] = useState<CashSession | null>(null);
  const [sessions, setSessions] = useState<CashSession[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [pin, setPin] = useState<PinRequest | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'info'; id: number; show: boolean } | null>(null);

  const refs = {
    rgRef: useRef<HTMLElement>(null),
    rgBodyRef: useRef<HTMLDivElement>(null),
    rgStepRef: useRef<HTMLDivElement>(null),
    rgMovRef: useRef<HTMLElement>(null),
    rgHDrRef: useRef<HTMLElement>(null),
    rgCfRef: useRef<HTMLDivElement>(null),
    rgHListRef: useRef<HTMLDivElement>(null),
  };
  const busy = useRef(0);
  const inFlight = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const newMov = useRef<string | null>(null);
  const movClosing = useRef(false);
  const hClosing = useRef(false);
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const currentRef = useRef(current);
  currentRef.current = current;

  const set: RegisterActions['set'] = useCallback((patch) => {
    setUi((u) => {
      const p = typeof patch === 'function' ? patch(u) : patch;
      return p ? { ...u, ...p } : u;
    });
  }, []);

  const notify = useCallback((msg: string, tone: 'ok' | 'info' = 'info') => {
    clearTimeout(toastTimer.current);
    const id = Date.now();
    setToast({ msg, tone, id, show: true });
    toastTimer.current = setTimeout(() => setToast((s) => (s && s.id === id ? { ...s, show: false } : s)), 2600);
  }, []);

  // ------------------------------------------------------------ data from the gateway
  const reload = useCallback(async () => {
    try {
      const [cur, list] = await Promise.all([call('cash.current', {}), call('cash.list', {})]);
      setCurrent(cur.session);
      setSessions(list.sessions);
    } catch (e) {
      logToHost('warn', 'Cash sessions reload failed', errText(e));
    }
  }, []);

  // Mount with the design's slide-in, unmount after its slide-out.
  useEffect(() => {
    if (open) {
      setMounted(true);
      void reload();
      const id = requestAnimationFrame(() => requestAnimationFrame(() => set({ visible: true })));
      return () => cancelAnimationFrame(id);
    }
    set({ visible: false, movOpen: false, movScrim: false, mov: null, hOpen: false, hScrim: false, hSel: null, cf: null, hPop: null });
    const t = setTimeout(() => setMounted(false), 360);
    return () => clearTimeout(t);
  }, [open, reload, set]);

  // Live figures: sales, partial payments and the clock follow the branch while the screen is shown.
  const ordersKey = snapshot?.orders.map((o) => `${o.id}:${o.version}`).join(',') ?? '';
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void reload(), 400);
    return () => clearTimeout(t);
  }, [open, ordersKey, connected, reload]);
  useEffect(() => {
    if (!open) return;
    const tick = setInterval(() => setNow(new Date()), 15_000);
    const poll = setInterval(() => void reload(), 20_000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [open, reload]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // ------------------------------------------------------------ helpers
  const guard = () => {
    if (inFlight.current || Date.now() - busy.current < 900) return false;
    if (!connected) {
      notify('Passerelle indisponible · réessayez une fois reconnectée');
      return false;
    }
    return true;
  };

  const run = async <T,>(fn: () => Promise<T>): Promise<T> => {
    inFlight.current = true;
    busy.current = Date.now();
    try {
      return await fn();
    } finally {
      inFlight.current = false;
    }
  };

  const conflict = (e: unknown): boolean => {
    const code = errCode(e);
    if (code === 'version_conflict' || code === 'cash_session_closed' || code === 'cash_session_open') {
      void reload();
      notify(code === 'cash_session_open' ? 'Une session est déjà ouverte sur ce terminal' : 'La session a changé · données actualisées');
      return true;
    }
    return false;
  };

  /** Manager approval (reports) for this session: the token is single-use and bound to the session on the gateway. */
  const withApproval = (title: string, sessionId: string, apply: (token: string | null) => Promise<void>) => {
    if (manager) {
      void apply(null);
      return;
    }
    setPin({
      title,
      onSubmit: async (code) => {
        try {
          const approval = await call('operator.authorize', { pin: code, action: 'reports', orderId: sessionId });
          setTimeout(() => void apply(approval.token), 380);
          return { ok: true, message: `Accès autorisé · ${firstName(approval.approverName)}` };
        } catch (e) {
          return pinFailure(e);
        }
      },
    });
  };

  // ------------------------------------------------------------ opening
  const doOpen = (e?: MouseEvent<HTMLElement>) => {
    const u = uiRef.current;
    if (currentRef.current) return notify('Une session est déjà ouverte sur ce terminal');
    if (!u.openE) {
      shake(refs.rgRef.current?.querySelector('[data-rgentry="open"]'));
      return notify('Saisissez le fond de caisse compté');
    }
    if (!guard()) return;
    void e;
    const floatMinor = parseRecv(u.openE);
    const note = u.openNote.trim() || null;
    void run(() => call('cash.open', { operationId: newOperationId(), floatMinor, note }))
      .then((r) => {
        setCurrent(r.session);
        set({ openE: '', openNote: '', step: null });
        notify(`Caisse ouverte · fond ${fmt(r.session.floatMinor)} DT · session ${r.session.code}`, 'ok');
        void reload();
      })
      .catch((err: unknown) => conflict(err) || notify(errText(err)));
  };

  // ------------------------------------------------------------ movements
  const movStart = (kind: 'in' | 'out') => {
    if (!currentRef.current) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    refs.rgMovRef.current?.getAnimations().forEach((x) => x.cancel());
    movClosing.current = false;
    set({ mov: { kind, entry: '', reason: null, note: '', err: null }, movOpen: true, movScrim: true });
  };

  const movClose = () => {
    if (!uiRef.current.movOpen || movClosing.current) return;
    movClosing.current = true;
    set({ movScrim: false });
    const d = refs.rgMovRef.current;
    if (!d || reduced()) {
      movClosing.current = false;
      return set({ movOpen: false, mov: null });
    }
    const anim = d.animate([{ transform: 'none' }, { transform: 'translateX(calc(100% + 30px))' }], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    anim.onfinish = () => {
      set({ movOpen: false, mov: null });
      requestAnimationFrame(() => {
        d.getAnimations().forEach((x) => x.cancel());
        movClosing.current = false;
      });
    };
  };

  const movError = (err: string) => set((u) => (u.mov ? { mov: { ...u.mov, err } } : null));

  const movSave = () => {
    const u = uiRef.current;
    const mv = u.mov;
    const sess = currentRef.current;
    if (!mv || !sess) return;
    const D = refs.rgMovRef.current;
    const amt = parseRecv(mv.entry);
    if (!amt) {
      shake(D?.querySelector('[data-mventry]'));
      return movError('Saisissez un montant');
    }
    if (mv.kind === 'out' && sess.expectedMinor !== null && amt > sess.expectedMinor) {
      shake(D?.querySelector('[data-mventry]'));
      return movError(`Sortie impossible · seulement ${fmt(sess.expectedMinor)} DT d’espèces attendus`);
    }
    if (!mv.reason) {
      shake(D?.querySelector('[data-mvreason]'));
      return movError('Choisissez un motif');
    }
    if (mv.reason === 'Autre' && !mv.note.trim()) {
      shake(D?.querySelector('[data-mvnote]'));
      return movError('Précisez le motif');
    }
    if (!guard()) return;
    const reason = mv.reason;
    const note = mv.note.trim() || null;
    const kind = mv.kind;
    const apply = async (token: string | null) => {
      try {
        const r = await run(() =>
          call('cash.movement', {
            operationId: newOperationId(),
            sessionId: sess.id,
            expectedVersion: currentRef.current?.version ?? sess.version,
            kind,
            amountMinor: amt,
            reason,
            note,
            approvalToken: token,
          }),
        );
        const m = r.session.movements[r.session.movements.length - 1];
        newMov.current = m?.id ?? null;
        setCurrent(r.session);
        movClose();
        const auth = m?.approvedByName ? ` · validée par ${firstName(m.approvedByName)}` : '';
        notify(`${kind === 'in' ? 'Entrée' : 'Sortie'} de ${fmt(amt)} DT enregistrée${auth}`, 'ok');
        void reload();
      } catch (err) {
        if (errCode(err) === 'cash_insufficient') {
          shake(refs.rgMovRef.current?.querySelector('[data-mventry]'));
          return movError('Sortie impossible · montant supérieur aux espèces du tiroir');
        }
        if (errCode(err) === 'version_conflict') void reload();
        movError(errText(err));
      }
    };
    if (kind === 'out') return withApproval('Sortie d’espèces', sess.id, apply);
    void apply(null);
  };

  // ------------------------------------------------------------ closing flow
  const startClose = () => {
    if (!currentRef.current) return;
    set({ step: 'review', count: emptyCount(), cmp: null, reason: null, note: '', print: null });
  };

  const next = () => {
    const u = uiRef.current;
    const sess = currentRef.current;
    const R = refs.rgRef.current;
    if (!sess) return;
    if (u.step === 'review') return set({ step: 'count' });
    if (u.step === 'count' && u.count) {
      if (u.count.mode === 'manual' && !u.count.manual) {
        shake(R?.querySelector('[data-rgentry="count"]'));
        return notify('Saisissez le total compté');
      }
      if (!guard()) return;
      const req = countRequest(u.count, parseRecv);
      void run(() => call('cash.count', { operationId: newOperationId(), sessionId: sess.id, expectedVersion: sess.version, ...req }))
        .then((r: CashOperationResult) => {
          const c = r.session.lastCount;
          setCurrent(r.session);
          if (!c) return;
          set((x) => ({
            step: 'compare',
            cmp: { counted: c.countedMinor, expected: c.expectedMinor, diff: c.diffMinor, recounts: r.session.recounts },
            reason: c.diffMinor === 0 ? null : x.reason,
          }));
        })
        .catch((err: unknown) => conflict(err) || notify(errText(err)));
      return;
    }
    if (u.step === 'compare' && u.cmp) {
      if (u.cmp.diff !== 0 && !u.reason) {
        shake(R?.querySelector('[data-rgreason]'));
        return notify('Indiquez le motif de l’écart');
      }
      if (u.cmp.diff !== 0 && u.reason === 'Autre' && !u.note.trim()) {
        shake(R?.querySelector('[data-rgnote]'));
        return notify('Précisez le motif de l’écart');
      }
      set({ cf: { at: Date.now() } });
    }
  };

  const back = () => {
    const p = ({ count: 'review', compare: 'count' } as const)[uiRef.current.step as 'count' | 'compare'];
    if (p) set({ step: p });
  };

  const flowExit = () => {
    if (uiRef.current.step === 'report') return set({ step: null });
    set({ step: null, count: null, cmp: null });
    notify('Clôture interrompue · la session reste ouverte');
  };

  const cfYes = () => {
    const u = uiRef.current;
    const sess = currentRef.current;
    if (!u.cf || !sess || !u.cmp) return;
    if (Date.now() - u.cf.at < 450 || !guard()) return;
    const cmp = u.cmp;
    const reason = cmp.diff ? `${u.reason ?? ''}${u.note.trim() ? ` · ${u.note.trim()}` : ''}` : null;
    const apply = async (token: string | null) => {
      try {
        const r = await run(() =>
          call('cash.close', {
            operationId: newOperationId(),
            sessionId: sess.id,
            expectedVersion: currentRef.current?.version ?? sess.version,
            reason,
            approvalToken: token,
          }),
        );
        setCurrent(null);
        set({ cf: null, step: 'report', last: r.session, print: { st: 'idle', n: 0, msg: '' } });
        notify(`Session ${r.session.code} clôturée${cmp.diff ? ` · écart ${signed(cmp.diff)} DT` : ' · caisse équilibrée'}`, 'ok');
        void reload();
      } catch (err) {
        set({ cf: null });
        if (errCode(err) === 'count_stale') {
          void reload();
          set({ step: 'count' });
          return notify('Des espèces ont été enregistrées depuis le comptage · recomptez le tiroir');
        }
        if (!conflict(err)) notify(errText(err));
      }
    };
    if (!manager) {
      set({ cf: null });
      return withApproval('Clôture de caisse', sess.id, apply);
    }
    void apply(null);
  };

  // ------------------------------------------------------------ count keypad
  const den = (k: string, d: number) =>
    set((u) => (u.count ? { count: { ...u.count, sel: k, counts: { ...u.count.counts, [k]: stepPieces(u.count.counts[k], d) } } } : null));

  const key = (target: 'open' | 'count' | 'mov', k: string) =>
    set((u) => {
      if (target === 'open') return { openE: payEdit(u.openE, k) };
      if (target === 'mov') return u.mov ? { mov: { ...u.mov, entry: payEdit(u.mov.entry, k), err: null } } : null;
      const ct = u.count;
      if (!ct) return null;
      if (ct.mode === 'manual') return { count: { ...ct, manual: payEdit(ct.manual, k) } };
      return { count: { ...ct, counts: { ...ct.counts, [ct.sel]: keyEdit(String(ct.counts[ct.sel] || ''), k, true) } } };
    });

  // ------------------------------------------------------------ printing (the closing report, from the gateway's session)
  const print = (session: CashSession, target: 'print' | 'hPr') => {
    const cur: PrintState = uiRef.current[target] ?? { st: 'idle', n: 0, msg: '' };
    if (cur.st === 'printing') return;
    set({ [target]: { ...cur, st: 'printing' } } as Partial<RegisterUi>);
    const send = (confirmDuplicate: boolean): Promise<{ jobId: string; dup: boolean }> =>
      call('cash.print', { sessionId: session.id, confirmDuplicate }).then(
        (r) => ({ jobId: r.jobs[0]!.id, dup: confirmDuplicate }),
        (e: unknown) => {
          // "Réimprimer" is an explicit request for a copy: it prints as a numbered DUPLICATA.
          if (!confirmDuplicate && isDuplicateConfirmationRequired(e)) return send(true);
          throw e;
        },
      );
    const before = uiRef.current.prints[session.id] ?? 0;
    const fail = (msg: string, copies = 0) =>
      set((u) => ({ [target]: { st: 'err', n: cur.n + copies, msg }, prints: { ...u.prints, [session.id]: (u.prints[session.id] ?? 0) + copies } }) as Partial<RegisterUi>);
    send(before > 0)
      .then(async ({ jobId, dup }) => {
        onPrinted();
        // As the checkout receipt: the report is only "printed" once the host has sent it to the printer.
        const job = await waitForPrintJob(jobId);
        if (job?.status === 'sent') {
          set((u) => ({ [target]: { st: 'ok', n: cur.n + 1, msg: '' }, prints: { ...u.prints, [session.id]: (u.prints[session.id] ?? 0) + 1 } }) as Partial<RegisterUi>);
          notify(`Rapport ${session.code} imprimé${dup ? ' · duplicata' : ''}`, 'ok');
          return;
        }
        const printer = job?.lastPrinter ?? job?.destinationName ?? 'Imprimante tickets';
        if (!job) return fail('L’impression n’a pas été confirmée. La clôture reste enregistrée · vérifiez l’imprimante puis réessayez.');
        // An uncertain job may have printed: the next attempt is a duplicate.
        if (job.status === 'uncertain') return fail(`Résultat incertain sur « ${printer} ». La clôture reste enregistrée · vérifiez le ticket avant de réimprimer.`, 1);
        fail(
          !job.lastPrinter
            ? 'Aucune imprimante active pour les tickets. La clôture reste enregistrée · activez-en une dans Impression.'
            : `« ${printer} » ne répond pas. La clôture reste enregistrée · vérifiez l’imprimante puis réessayez.`,
        );
      })
      .catch((e: unknown) => {
        logToHost('warn', 'Cash report print failed', errText(e));
        fail(`${errText(e)} · la clôture reste enregistrée.`);
      });
  };

  // ------------------------------------------------------------ history drawer
  const hOpenDrawer = (id: string) => {
    refs.rgHDrRef.current?.getAnimations().forEach((x) => x.cancel());
    hClosing.current = false;
    set({ hSel: id, hOpen: true, hScrim: true, hPr: null, hPop: null });
  };
  const hClose = () => {
    if (!uiRef.current.hOpen || hClosing.current) return;
    hClosing.current = true;
    set({ hScrim: false });
    const d = refs.rgHDrRef.current;
    if (!d || reduced()) {
      hClosing.current = false;
      return set({ hOpen: false, hSel: null });
    }
    const anim = d.animate([{ transform: 'none' }, { transform: 'translateX(calc(100% + 30px))' }], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    anim.onfinish = () => {
      set({ hOpen: false, hSel: null });
      requestAnimationFrame(() => {
        d.getAnimations().forEach((x) => x.cancel());
        hClosing.current = false;
      });
    };
  };

  const actions: RegisterActions = {
    set,
    key,
    doOpen,
    movStart,
    movClose,
    movSave,
    startClose,
    next,
    back,
    flowExit,
    cfYes,
    den,
    hOpenDrawer,
    hClose,
    print,
    toast: notify,
    exit: onClose,
    toggleTheme,
    switchOperator: onSwitchOperator,
    networkTap: onNetwork,
  };

  const vm = buildRegisterVm(
    {
      current,
      sessions,
      orders: snapshot?.orders ?? [],
      terminalName: status?.terminalName ?? 'Caisse',
      branchName: status?.branchName ?? '',
      bizName,
      operator,
      manager,
      connected,
      pending: status?.pendingOperations ?? 0,
      now,
      theme,
      parse: parseRecv,
    },
    ui,
    actions,
    refs,
  );

  // ------------------------------------------------------------ the design's animations (didUpdateRegister)
  const prev = useRef<{ ui: RegisterUi; openCount: number } | null>(null);
  const openCount = current ? 1 : 0;
  useLayoutEffect(() => {
    const p = prev.current;
    prev.current = { ui, openCount };
    const R = refs.rgRef.current;
    if (!R || !ui.visible || reduced()) return;
    const anim = (el: Element | null | undefined, k: Keyframe[], o: KeyframeAnimationOptions) => el?.animate?.(k, o);
    const rows = () =>
      Array.from(refs.rgHListRef.current?.querySelectorAll('[data-rghrow]') ?? [])
        .slice(0, 10)
        .forEach((el, i) => anim(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 26, easing: E, fill: 'backwards' }));
    if (!p || !p.ui.visible) {
      // animateRegisterIn
      anim(R.querySelector('[data-rgtitle]'), [{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: E });
      R.querySelectorAll('[data-rgv] [data-rgs]').forEach((el, i) =>
        anim(el, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 400, delay: 70 + i * 55, easing: E, fill: 'backwards' }),
      );
      if (ui.tab === 'hist') rows();
      return;
    }
    const vk = (u: RegisterUi, n: number) => [u.tab, u.step ? 'flow' : '', n].join('|');
    if (vk(ui, openCount) !== vk(p.ui, p.openCount)) {
      anim(R.querySelector('[data-rgv]'), [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 400, easing: E });
      R.querySelectorAll('[data-rgv] [data-rgs]').forEach((el, i) =>
        anim(el, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 60 + i * 50, easing: E, fill: 'backwards' }),
      );
      if (ui.tab === 'hist') rows();
    }
    const order = ['review', 'count', 'compare', 'report'];
    if (ui.step && p.ui.step && ui.step !== p.ui.step) {
      const dir = order.indexOf(ui.step) >= order.indexOf(p.ui.step) ? 1 : -1;
      anim(R.querySelector('[data-rgstep]'), [{ opacity: 0, transform: `translateX(${dir * 40}px)` }, { opacity: 1, transform: 'none' }], { duration: 420, easing: E });
    }
    if (ui.step === 'compare' && p.ui.step !== 'compare') {
      setTimeout(() => {
        R.querySelectorAll<HTMLElement>('[data-cu]').forEach((el) => {
          const v = parseInt(el.getAttribute('data-cu') ?? '0', 10) || 0;
          const t0 = performance.now();
          const fin = el.textContent;
          const step = (t: number) => {
            const q = Math.min(1, (t - t0) / 760);
            el.textContent = fmt(Math.round(v * (1 - Math.pow(1 - q, 3))));
            if (q < 1) requestAnimationFrame(step);
            else el.textContent = fin;
          };
          requestAnimationFrame(step);
        });
      }, 120);
      anim(
        R.querySelector('[data-rgdiff]'),
        [{ opacity: 0, transform: 'scale(.94)' }, { opacity: 0, offset: 0.5 }, { opacity: 1, transform: 'scale(1.03)', offset: 0.8 }, { opacity: 1, transform: 'none' }],
        { duration: 1000, easing: E },
      );
    }
    if (ui.step === 'report' && p.ui.step !== 'report') {
      anim(R.querySelector('[data-rgck]'), [{ strokeDashoffset: 24 }, { strokeDashoffset: 24, offset: 0.35 }, { strokeDashoffset: 0 }], { duration: 700, easing: 'cubic-bezier(.4,0,.2,1)' });
      anim(R.querySelector('[data-rgok]'), [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1.1)', opacity: 1, offset: 0.6 }, { transform: 'none' }], { duration: 520, easing: E });
      anim(R.querySelector('[data-ztk]'), [{ opacity: 0, transform: 'translateY(-36px)' }, { opacity: 1, transform: 'none' }], { duration: 620, delay: 180, easing: E, fill: 'backwards' });
    }
    if (ui.count && p.ui.count && ui.step === 'count') {
      const a = countTotal(ui.count, parseRecv);
      const b = countTotal(p.ui.count, parseRecv);
      if (a !== b)
        anim(R.querySelector('[data-rgtotal]'), [{ transform: `translateY(${a > b ? 6 : -6}px)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: E });
      const k = ui.count.sel;
      if (ui.count.counts[k] !== p.ui.count.counts[k]) anim(R.querySelector(`[data-dn="${k}"]`), [{ transform: 'scale(1.18)' }, { transform: 'none' }], { duration: 220, easing: E });
    }
    if (newMov.current) {
      const id = newMov.current;
      newMov.current = null;
      setTimeout(() => {
        anim(R.querySelector(`[data-rgmov="${id}"]`), [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: E });
        anim(R.querySelector('[data-rgexp]'), [{ transform: 'translateY(-8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: E });
      }, 40);
    }
    if (ui.cf && !p.ui.cf)
      anim(refs.rgCfRef.current, [{ opacity: 0, transform: 'translateY(-50%) translateY(16px) scale(.96)' }, { opacity: 1, transform: 'translateY(-50%)' }], {
        duration: 340,
        easing: 'cubic-bezier(.2,.9,.22,1)',
      });
    if (ui.hPop && ui.hPop !== p.ui.hPop) anim(R.querySelector('[data-rgpop]'), [{ opacity: 0, transform: 'translateY(-6px) scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: E });
    if (ui.tab === 'hist' && p.ui.tab === 'hist' && [ui.hQ, ui.hDate, ui.hTerm, ui.hOp].join() !== [p.ui.hQ, p.ui.hDate, p.ui.hTerm, p.ui.hOp].join()) rows();
    if (ui.movOpen && !p.ui.movOpen) {
      const d = refs.rgMovRef.current;
      anim(d, [{ transform: 'translateX(calc(100% + 30px))' }, { transform: 'none' }], { duration: 440, easing: 'cubic-bezier(.2,.9,.22,1)' });
      d?.querySelectorAll('[data-mvs]').forEach((el, i) =>
        anim(el, [{ opacity: 0, transform: 'translateX(24px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: 60 + i * 40, easing: E, fill: 'backwards' }),
      );
    }
    if (ui.hOpen && !p.ui.hOpen) {
      const d = refs.rgHDrRef.current;
      anim(d, [{ transform: 'translateX(calc(100% + 30px))' }, { transform: 'none' }], { duration: 440, easing: 'cubic-bezier(.2,.9,.22,1)' });
      d?.querySelectorAll('[data-hds]').forEach((el, i) =>
        anim(el, [{ opacity: 0, transform: 'translateX(22px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: 60 + i * 50, easing: E, fill: 'backwards' }),
      );
    }
  });

  // ------------------------------------------------------------ keyboard (the design's rgKey)
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    const u = uiRef.current;
    if (!open || pin) return;
    const t = e.target as HTMLElement | null;
    if (t?.tagName === 'INPUT') {
      if (e.key === 'Escape' || e.key === 'Enter') t.blur();
      return;
    }
    if (e.key === 'Escape') {
      if (u.cf) return set({ cf: null });
      if (u.movOpen) return movClose();
      if (u.hOpen) return hClose();
      if (u.hPop) return set({ hPop: null });
      if (u.step) return flowExit();
      return onClose();
    }
    const k = /^[0-9]$/.test(e.key) ? e.key : e.key === ',' || e.key === '.' ? ',' : e.key === 'Backspace' ? '⌫' : null;
    if (!k || u.cf) return;
    if (u.movOpen && u.mov) return key('mov', k);
    if (u.step === 'count') return key('count', k);
    if (!u.step && u.tab === 'session' && !currentRef.current) key('open', k);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const style = useMemo(() => <style>{RegisterViewCss}</style>, []);
  if (!mounted) return null;

  return (
    <div className="pos-design" style={{ position: 'fixed', inset: 0, zIndex: 45 }} data-testid="register" data-step={ui.step ?? (current ? 'active' : 'open')} data-session={current?.code ?? ''}>
      {style}
      <RegisterView vm={vm} />
      <div
        role="status"
        aria-live="polite"
        data-testid="rg-toast"
        style={{
          position: 'fixed',
          top: 78,
          left: '50%',
          zIndex: 80,
          transform: `translate(-50%, ${toast?.show ? '0px' : '-14px'})`,
          opacity: toast?.show ? 1 : 0,
          pointerEvents: toast?.show ? 'auto' : 'none',
          transition: 'transform 340ms cubic-bezier(.2,.9,.25,1), opacity 220ms ease',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          background: 'var(--dock)',
          color: 'var(--dockInk)',
          borderRadius: 18,
          padding: '0 18px 0 14px',
          height: 54,
          maxWidth: 'calc(100vw - 32px)',
          boxShadow: '0 20px 44px -18px rgba(20,12,6,0.55)',
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ width: 24, height: 24, borderRadius: '50%', background: toast?.tone === 'ok' ? 'var(--ok)' : 'var(--accent)', display: 'grid', placeItems: 'center', flex: 'none' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'var(--dock)', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <span style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>{toast?.msg}</span>
      </div>
      {pin && (
        <PinDialog
          kicker="Autorisation requise"
          title={pin.title}
          reason="Ce module demande la permission « Rapports ». Un responsable autorisé peut valider avec son code PIN."
          head="Code PIN du responsable"
          headSub="Confirmation à usage unique"
          icon="shield"
          operatorLabel="Opérateur actuel"
          operator={operator}
          pinLength={pinLength}
          canCancel
          onSubmit={pin.onSubmit}
          onCancel={() => setPin(null)}
          onDone={() => setPin(null)}
        />
      )}
    </div>
  );
}
