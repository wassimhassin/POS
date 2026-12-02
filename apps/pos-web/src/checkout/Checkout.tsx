import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BridgeError, call, logToHost } from '../bridge/bridge';
import type { OperatorInfo, PaymentMethod, PrintJob, SharedOrder } from '../bridge/contracts';
import { newOperationId } from '../gateway/shared';
import { hasPermission, type PinOutcome, pinFailure } from '../staff/operator';
import { PinDialog } from '../staff/PinDialog';
import {
  allocationFor,
  cashQuick,
  type DiscCalc,
  discCalc,
  DISCOUNT_REASONS,
  discountLabel,
  fmt,
  fmtShort,
  hhmm,
  itemsAmount,
  METHOD_ICONS,
  METHOD_NAMES,
  parseRecv,
  payCalc,
  payEdit,
  payEqual,
  payParts,
  payTarget,
  pctLabel,
  splitLocked,
  type Target,
  unitsPaid,
} from './checkoutMath';

/**
 * Phase 2.4A (doc 22): the approved checkout of the Windows POS design ("Caisse Dar Yasmine", checkout dialog 1320×728,
 * split/discount side panel, done screen with the customer receipt), ported from its markup and logic and wired to the
 * gateway: every payment, discount and receipt is a real, idempotent gateway operation; nothing is decided locally.
 */
export interface CheckoutProps {
  order: SharedOrder;
  origin: HTMLElement | null;
  operator: OperatorInfo | null;
  staffRequired: boolean;
  pinLength: number;
  connected: boolean;
  terminalName: string;
  branchName: string;
  onClose: () => void;
  onNewOrder: () => void;
}

const E = 'cubic-bezier(.2,.9,.25,1)';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'] as const;
const METHODS: PaymentMethod[] = ['cash', 'card'];

type CardState = { st: 'pending' | 'recording' | 'ok' | 'declined' | 'cut'; amt: number; full: boolean; aborted?: boolean; error?: string };
type Panel = 'split' | 'disc';
type SplitMode = 'equal' | 'items' | 'custom';
type Receipt = { st: 'idle' | 'printing' | 'ok' | 'err'; n: number; msg: string; jobId: string | null; retry: boolean };
type PinRequest = { mode: 'confirm' | 'auth'; title: string; onSubmit: (pin: string) => Promise<PinOutcome> };
type Rect = { x: number; y: number; w: number; h: number };

const pad = (n: number) => String(n).padStart(3, '0');
const first = (name: string | null | undefined) => (name ?? '').split(' ')[0] ?? '';

function stageRect(): Rect {
  const w = Math.min(1320, window.innerWidth - 32);
  const h = Math.min(728, window.innerHeight - 32);
  return { x: Math.round((window.innerWidth - w) / 2), y: Math.round((window.innerHeight - h) / 2), w, h };
}

function rectOf(el: HTMLElement | null, fallback: Rect): Rect {
  if (!el || !el.isConnected) return { x: fallback.x + fallback.w / 2 - 60, y: fallback.y + fallback.h - 70, w: 120, h: 60 };
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

/** The design's flipFrames: from the pay button to the dialog. */
function flipFrames(o: Rect, s: Rect, r0: number): Keyframe[] {
  const sx = Math.max(o.w / s.w, 0.01);
  const sy = Math.max(o.h / s.h, 0.01);
  return [
    { transform: `translate(${o.x - s.x}px, ${o.y - s.y}px) scale(${sx}, ${sy})`, borderRadius: `${r0 / sx}px / ${r0 / sy}px` },
    { transform: 'none', borderRadius: '28px' },
  ];
}

function shake(el: Element | null | undefined) {
  el?.animate?.(
    [{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }],
    { duration: 340, easing: 'ease-out' },
  );
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Checkout(props: CheckoutProps) {
  const { origin, operator, staffRequired, pinLength, connected, terminalName, onClose, onNewOrder } = props;

  // The live order (gateway pushes) or the latest result of our own operations, whichever is newer.
  const [latest, setLatest] = useState<SharedOrder>(props.order);
  const order = props.order.version >= latest.version ? props.order : latest;
  const [paidOrder, setPaidOrder] = useState<SharedOrder | null>(null);
  const done = paidOrder !== null;

  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [received, setReceived] = useState('');
  const [target, setTarget] = useState<Target | null>(null);
  const [planN, setPlanN] = useState<number | null>(null);
  const [card, setCard] = useState<CardState | null>(null);
  const [chgNow, setChgNow] = useState<{ amt: number; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [panelFade, setPanelFade] = useState(false);
  const [panelErr, setPanelErr] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState<SplitMode>('equal');
  const [splitN, setSplitN] = useState(2);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [splitEntry, setSplitEntry] = useState('');
  const [discKind, setDiscKind] = useState<'pct' | 'amount'>('pct');
  const [discEntry, setDiscEntry] = useState('');
  const [discReason, setDiscReason] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt>({ st: 'idle', n: 0, msg: '', jobId: null, retry: false });
  const [pin, setPin] = useState<PinRequest | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'info'; id: number; show: boolean } | null>(null);
  const [scrim, setScrim] = useState(false);
  const [rect, setRect] = useState<Rect>(stageRect);

  const coRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const closing = useRef(false);
  const panelClosing = useRef(false);
  const payBusy = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));

  const c = payCalc(order);
  const eq = payEqual(order, planN);
  const t = payTarget(order, target, planN);
  const units = unitsPaid(order.payments);
  const pays = order.payments ?? [];
  const ctx = `${terminalName}${order.label ? ` · ${order.label}` : ''}`;

  const notifyToast = useCallback((msg: string, tone: 'ok' | 'info' = 'info') => {
    clearTimeout(toastTimer.current);
    const id = Date.now();
    setToast({ msg, tone, id, show: true });
    toastTimer.current = setTimeout(() => setToast((s) => (s && s.id === id ? { ...s, show: false } : s)), 2600);
  }, []);

  useEffect(() => {
    const t0 = timers.current;
    return () => {
      clearTimeout(toastTimer.current);
      t0.forEach(clearTimeout);
    };
  }, []);

  useEffect(() => {
    const onResize = () => setRect(stageRect());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // --- open (FLIP from the pay button) ---
  useLayoutEffect(() => {
    const el = coRef.current;
    const inner = innerRef.current;
    if (!el || !inner) return;
    const s = stageRect();
    el.animate?.(flipFrames(rectOf(origin, s), s, 20), { duration: 420, easing: 'cubic-bezier(.2,.9,.22,1)' });
    inner.animate?.([{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' });
    requestAnimationFrame(() => setScrim(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- settlement: by this till or by another one while the dialog is open ---
  useEffect(() => {
    if (!done && order.paidAt && order.status === 'paid') {
      later(() => setPaidOrder(order), pays.length ? 320 : 0);
      setToast((s) => (s ? { ...s, show: false } : s));
      setPanel(null);
      setCard(null);
      setTarget(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.paidAt, order.status, done]);

  const reportGatewayError = useCallback(
    (e: unknown) => {
      notifyToast(e instanceof BridgeError && e.code === 'version_conflict' ? `${e.message}` : errText(e));
    },
    [notifyToast],
  );

  // --- close (reverse FLIP) ---
  const closeCo = useCallback(() => {
    if (closing.current || pin) return;
    if (panel) return coPanelClose();
    if (card && (card.st === 'pending' || card.st === 'recording' || card.st === 'ok')) {
      shake(coRef.current?.querySelector('[data-cocard]'));
      return notifyToast('Paiement carte en cours · confirmez le résultat du TPE ou interrompez');
    }
    closing.current = true;
    setScrim(false);
    const el = coRef.current;
    const inner = innerRef.current;
    const s = stageRect();
    if (!done && c.paid > 0) notifyToast(`${pays.length} paiement${pays.length > 1 ? 's' : ''} conservé${pays.length > 1 ? 's' : ''} · reste ${fmt(c.rem)} DT`);
    if (!el?.animate || !inner) return onClose();
    const a = el.animate(flipFrames(rectOf(origin, s), s, 20).reverse(), { duration: 300, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'forwards' });
    inner.animate([{ opacity: 1 }, { opacity: 0, offset: 0.45 }, { opacity: 0 }], { duration: 300, fill: 'forwards' });
    a.onfinish = () => (done ? onNewOrder() : onClose());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, panel, card, done, c.paid, c.rem, pays.length, origin, onClose, onNewOrder, notifyToast]);

  // --- side panel (split / discount) ---
  const coPanelOpen = (kind: Panel) => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    panelClosing.current = false;
    setPanelErr(null);
    setPanel(kind);
    requestAnimationFrame(() => {
      const P = panelRef.current;
      if (!P?.animate) return;
      P.animate([{ transform: 'translateX(calc(100% + 20px))' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.22,1)' });
      P.querySelectorAll('[data-cps]').forEach((el, i) =>
        el.animate([{ opacity: 0, transform: 'translateX(22px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: 60 + i * 40, easing: E, fill: 'backwards' }),
      );
    });
  };

  const coPanelClose = useCallback(() => {
    if (panelClosing.current) return;
    const P = panelRef.current;
    panelClosing.current = true;
    if (!P?.animate) {
      panelClosing.current = false;
      setPanel(null);
      return;
    }
    const a = P.animate([{ transform: 'none' }, { transform: 'translateX(calc(100% + 20px))' }], { duration: 280, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    setPanelFade(true);
    a.onfinish = () => {
      setPanel(null);
      setPanelFade(false);
      P.getAnimations().forEach((x) => x.cancel());
      panelClosing.current = false;
    };
  }, []);

  // --- payments ---
  const afterPayment = useCallback(
    (next: SharedOrder, m: PaymentMethod, amt: number, change: number) => {
      setLatest(next);
      setTarget(null);
      setReceived('');
      setChgNow(null);
      if (next.paidAt) return; // the settlement effect shows the done screen
      const nc = payCalc(next);
      const neq = payEqual(next, planN);
      const nx = neq ? neq.amts.findIndex((a, i) => !neq.paid[i] && a > 0) : -1;
      if (neq && nx >= 0) setTarget({ kind: 'part', part: nx, amt: neq.amts[nx]!, label: `Part ${nx + 1} sur ${neq.n}` });
      const id = newOperationId();
      if (m === 'cash' && change > 0) setChgNow({ amt: change, id });
      notifyToast(
        m === 'cash' && change > 0
          ? `Rendre ${fmt(change)} DT maintenant · reste ${fmt(nc.rem)} DT`
          : `${METHOD_NAMES[m]} · ${fmt(amt)} DT enregistrés · reste ${fmt(nc.rem)} DT`,
        'ok',
      );
    },
    [planN, notifyToast],
  );

  const record = useCallback(
    async (m: PaymentMethod, amt: number, tendered: number) => {
      const alloc = allocationFor(t, amt, eq);
      const r = await call('checkout.pay', {
        operationId: newOperationId(),
        orderId: order.id,
        expectedVersion: order.version,
        method: m,
        amountMinor: amt,
        tenderedMinor: m === 'cash' ? tendered : null,
        ...alloc,
      });
      return r.order;
    },
    [t, eq, order.id, order.version],
  );

  const coValidate = useCallback(async () => {
    if (done || panel || busy || pin) return;
    if (payBusy.current && Date.now() - payBusy.current < 800) return;
    const R = coRef.current;
    if (card && (card.st === 'pending' || card.st === 'recording' || card.st === 'ok')) return;
    if (!connected) {
      shake(R?.querySelector('[data-coval]'));
      return notifyToast('Gateway locale indisponible · Encaissement impossible pour l’instant');
    }
    if (t.amt <= 0) return;
    const entry = received ? parseRecv(received) : null;
    if (method === 'cash') {
      const recv = entry ?? t.amt;
      if (recv < t.amt) {
        shake(R?.querySelector('[data-recvbox]'));
        return notifyToast(`Montant insuffisant · il manque ${fmt(t.amt - recv)} DT`);
      }
      payBusy.current = Date.now();
      setBusy(true);
      try {
        const next = await record('cash', t.amt, recv);
        afterPayment(next, 'cash', t.amt, recv - t.amt);
      } catch (e) {
        shake(R?.querySelector('[data-coval]'));
        reportGatewayError(e);
      } finally {
        setBusy(false);
      }
      return;
    }
    const amt = entry ?? t.amt;
    if (amt <= 0) {
      shake(R?.querySelector('[data-recvbox]'));
      return notifyToast('Saisissez un montant');
    }
    if (amt > c.rem) {
      shake(R?.querySelector('[data-recvbox]'));
      return notifyToast(`Montant supérieur au reste dû · ${fmt(c.rem)} DT maximum`);
    }
    setCard({ st: 'pending', amt, full: amt === t.amt });
  }, [done, panel, busy, pin, card, connected, t.amt, received, method, c.rem, record, afterPayment, notifyToast, reportGatewayError]);

  /** Manual card recording: the cashier confirms what the payment terminal answered (no TPE integration in 2.4A). */
  const coCardAccepted = useCallback(async () => {
    if (!card || (card.st !== 'pending' && card.st !== 'cut') || busy) return;
    const amt = card.amt;
    setCard({ ...card, st: 'recording' });
    setBusy(true);
    try {
      const next = await record('card', amt, amt);
      setCard({ ...card, st: 'ok' });
      later(() => {
        setCard(null);
        afterPayment(next, 'card', amt, 0);
      }, 900);
    } catch (e) {
      setCard({ ...card, st: 'cut', error: errText(e) });
      reportGatewayError(e);
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, busy, record, afterPayment, reportGatewayError]);

  const coCardDeclined = () => card && card.st === 'pending' && setCard({ ...card, st: 'declined' });
  const coCardAbort = () => card && card.st === 'pending' && setCard({ ...card, st: 'cut', aborted: true });
  const coCardReset = () => setCard(null);

  const coSetMethod = (m: PaymentMethod) => {
    if (m === method) return;
    if (card && (card.st === 'pending' || card.st === 'recording' || card.st === 'ok')) return shake(coRef.current?.querySelector('[data-cocard]'));
    setMethod(m);
    setReceived('');
    setCard(null);
  };

  // --- keypad (on-screen and physical keyboard) ---
  const coKey = useCallback(
    (k: string) => {
      if (done || pin) return;
      if (panel === 'disc') {
        setDiscEntry((v) => payEdit(v, k));
        setPanelErr(null);
        return;
      }
      if (panel === 'split') {
        if (splitMode === 'custom') {
          setSplitEntry((v) => payEdit(v, k));
          setPanelErr(null);
        }
        return;
      }
      if (card && card.st !== 'declined' && card.st !== 'cut') return;
      setReceived((v) => payEdit(v, k));
    },
    [done, pin, panel, splitMode, card],
  );

  // --- split ---
  const coOpenSplit = () => {
    if (c.rem <= 0 || done) return;
    const mode: SplitMode = order.splitParts != null ? 'equal' : Object.keys(units).length ? 'items' : splitMode;
    setSplitMode(mode);
    setSplitN(order.splitParts ?? planN ?? 2);
    setSel({});
    setSplitEntry('');
    coPanelOpen('split');
  };

  const coSplitPick = (i: number) => {
    let plan = eq;
    if (!plan) {
      setPlanN(splitN);
      const amts = payParts(c.rem, splitN);
      plan = { n: splitN, amts, paid: amts.map(() => false), locked: false };
    } else if (plan.paid[i]) return notifyToast(`Part ${i + 1} déjà payée`);
    setTarget({ kind: 'part', part: i, amt: plan.amts[i]!, label: `Part ${i + 1} sur ${plan.n}` });
    setReceived('');
    setCard(null);
    coPanelClose();
  };

  const coSplitN = (d: number) => {
    if (order.splitParts != null) return notifyToast('Nombre de parts verrouillé · une part est déjà payée');
    const n = Math.max(2, Math.min(12, splitN + d));
    if (n === splitN) return;
    setSplitN(n);
    if (planN != null) {
      setPlanN(n);
      if (target?.kind === 'part') setTarget(null);
    }
  };

  const coSplitOk = () => {
    const P = panelRef.current;
    const lock = splitLocked(order, splitMode);
    if (lock) {
      shake(P?.querySelector('[data-cpok]'));
      return notifyToast(lock);
    }
    if (splitMode === 'items') {
      const r = itemsAmount(order, sel);
      if (!r.cnt) {
        shake(P?.querySelector('[data-cpok]'));
        return setPanelErr('Sélectionnez au moins un article');
      }
      setTarget({ kind: 'items', items: { ...sel }, amt: r.amt, label: `${r.cnt} article${r.cnt > 1 ? 's' : ''} sélectionné${r.cnt > 1 ? 's' : ''}` });
      setReceived('');
      setCard(null);
      return coPanelClose();
    }
    if (splitMode === 'custom') {
      const amt = parseRecv(splitEntry);
      if (!amt) {
        shake(P?.querySelector('[data-cpentry]'));
        return setPanelErr('Saisissez un montant');
      }
      if (amt > c.rem) {
        shake(P?.querySelector('[data-cpentry]'));
        return setPanelErr(`Le montant dépasse le reste dû (${fmt(c.rem)} DT)`);
      }
      setTarget({ kind: 'custom', amt, label: `Montant libre · ${fmt(amt)} DT` });
      setReceived('');
      setCard(null);
      return coPanelClose();
    }
    const e2 = eq ?? { n: splitN, amts: payParts(c.rem, splitN), paid: Array<boolean>(splitN).fill(false), locked: false };
    const i = e2.amts.findIndex((a, k) => !e2.paid[k] && a > 0);
    coSplitPick(Math.max(0, i));
  };

  // --- discount ---
  const coOpenDisc = () => {
    if (done) return;
    if (c.paid > 0 || pays.length > 0) {
      shake(coRef.current?.querySelector('[data-coval]'));
      return notifyToast('Remise impossible après un premier paiement');
    }
    const d = order.discount;
    setDiscKind(d ? d.kind : 'pct');
    setDiscEntry(d ? (d.kind === 'pct' ? pctLabel(d.value) : fmt(d.value)) : '');
    setDiscReason(d ? d.reason : null);
    coPanelOpen('disc');
  };

  const applyDiscount = useCallback(
    async (d: DiscCalc, reason: string, token: string | null) => {
      const r = await call('checkout.discount', {
        operationId: newOperationId(),
        orderId: order.id,
        expectedVersion: order.version,
        kind: discKind,
        value: d.pct ? d.value : d.amt,
        reason,
        approvalToken: token,
      });
      setLatest(r.order);
      setPlanN(null);
      setTarget(null);
      setReceived('');
      return r.order;
    },
    [order.id, order.version, discKind],
  );

  const coDiscOk = () => {
    const P = panelRef.current;
    const d = discCalc(c.gross, discKind, discEntry);
    if (d.err) {
      shake(P?.querySelector('[data-cpentry]'));
      return setPanelErr(d.err);
    }
    if (!discReason) {
      shake(P?.querySelector('[data-dreason]'));
      return setPanelErr('Choisissez un motif');
    }
    const reason = discReason;
    const done = (next: SharedOrder) => {
      coPanelClose();
      const by = first(next.discount?.approvedByName ?? next.discount?.operatorName ?? operator?.name);
      notifyToast(`Remise de ${fmt(next.discountMinor ?? d.amt)} DT validée par ${by}`, 'ok');
    };
    if (!staffRequired) {
      // No branch staff: the gateway refuses (a discount must be attributed to a person); its message is shown.
      void applyDiscount(d, reason, null).then(done, (e: unknown) => setPanelErr(errText(e)));
      return;
    }
    const own = hasPermission(operator, 'discount');
    setPin({
      mode: own ? 'confirm' : 'auth',
      title: 'Remise',
      onSubmit: async (code) => {
        try {
          const approval = await call('operator.authorize', { pin: code, action: 'discount', orderId: order.id });
          try {
            const next = await applyDiscount(d, reason, approval.token);
            later(() => done(next), 380);
            return { ok: true, message: own ? `Identité confirmée · ${first(approval.approverName)}` : `Accès autorisé · ${first(approval.approverName)}` };
          } catch (e) {
            setPanelErr(errText(e));
            return { ok: true, message: `Autorisé par ${first(approval.approverName)}` };
          }
        } catch (e) {
          return pinFailure(e);
        }
      },
    });
  };

  const coDiscRemove = async () => {
    if (!order.discount) return;
    if (c.paid > 0 || pays.length > 0) return notifyToast('Remise verrouillée après un premier paiement');
    try {
      const r = await call('checkout.discount', {
        operationId: newOperationId(),
        orderId: order.id,
        expectedVersion: order.version,
        kind: null,
        value: 0,
        reason: null,
        approvalToken: null,
      });
      setLatest(r.order);
      setPlanN(null);
      setTarget(null);
      notifyToast('Remise retirée');
    } catch (e) {
      reportGatewayError(e);
    }
  };

  // --- receipt (printed from the gateway's order by the host; a printer failure never touches the payment) ---
  const waitForJob = useCallback(async (jobId: string): Promise<PrintJob | null> => {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const jobs = await call('print.jobs.list', {});
      const job = jobs.find((j) => j.id === jobId);
      if (job && (job.status === 'sent' || job.status === 'failed' || job.status === 'uncertain' || (job.attempts > 0 && job.lastError))) return job;
      await new Promise((r) => setTimeout(r, 400));
    }
    return null;
  }, []);

  const coRcptPrint = useCallback(async () => {
    const pd = paidOrder;
    if (!pd || receipt.st === 'printing') return;
    const r = receipt;
    setReceipt({ ...r, st: 'printing' });
    try {
      let jobId: string;
      if (r.retry && r.jobId) {
        jobId = (await call('print.jobs.retry', { jobId: r.jobId })).id;
      } else {
        const res = await call('checkout.receipt', { orderId: pd.id, confirmDuplicate: r.n > 0 });
        jobId = res.jobs[0]!.id;
      }
      const job = await waitForJob(jobId);
      if (job?.status === 'sent') {
        setReceipt({ st: 'ok', n: r.n + 1, msg: '', jobId, retry: false });
        notifyToast(r.n ? 'Duplicata imprimé' : 'Reçu imprimé', 'ok');
        return;
      }
      const printer = job?.lastPrinter ?? job?.destinationName ?? 'Imprimante tickets';
      const msg = !job
        ? 'L’impression n’a pas été confirmée. Le paiement reste validé · vérifiez l’imprimante puis réessayez.'
        : job.status === 'uncertain'
          ? `Résultat incertain sur « ${printer} ». Le paiement reste validé · vérifiez le ticket avant de réimprimer.`
          : !job.lastPrinter
            ? 'Aucune imprimante active pour les tickets. Le paiement reste validé · activez-en une dans Impression.'
            : `« ${printer} » ne répond pas. Le paiement reste validé · vérifiez l’imprimante puis réessayez.`;
      // A failed (never sent) job is retried as is; an uncertain one can only be reprinted as a duplicate.
      setReceipt({ st: 'err', n: job?.status === 'uncertain' ? r.n + 1 : r.n, msg, jobId, retry: !!job && job.status !== 'uncertain' });
    } catch (e) {
      logToHost('warn', 'Receipt print failed', errText(e));
      setReceipt({ ...r, st: 'err', msg: `${errText(e)} Le paiement reste validé.` });
    }
  }, [paidOrder, receipt, waitForJob, notifyToast]);

  // --- physical keyboard ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pin) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        return closeCo();
      }
      if (done) {
        if (e.key === 'Enter') {
          e.preventDefault();
          void coRcptPrint();
        }
        return;
      }
      if (/^[0-9]$/.test(e.key)) coKey(e.key);
      else if (e.key === ',' || e.key === '.') coKey(',');
      else if (e.key === 'Backspace') coKey('⌫');
      else if (e.key === 'Delete') coKey('C');
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (panel === 'split') coSplitOk();
        else if (panel === 'disc') coDiscOk();
        else if (card?.st === 'pending') void coCardAccepted();
        else void coValidate();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // --- the design's didUpdateCheckout animations ---
  const lastRem = useRef<number | null>(null);
  useEffect(() => {
    const R = coRef.current;
    if (!R || done) return;
    if (lastRem.current != null && lastRem.current !== c.rem)
      R.querySelector('[data-coamt]')?.animate?.([{ transform: 'translateY(-10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: E });
    lastRem.current = c.rem;
  }, [c.rem, done]);
  useEffect(() => {
    coRef.current?.querySelector('[data-cochg]')?.animate?.([{ transform: 'translateY(4px)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: E });
  }, [received]);
  const firstMethod = useRef(true);
  useEffect(() => {
    if (firstMethod.current) {
      firstMethod.current = false;
      return;
    }
    coRef.current?.querySelector('[data-cobody]')?.animate?.([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: E });
  }, [method]);
  const lastPays = useRef(pays.length);
  useEffect(() => {
    if (pays.length > lastPays.current) {
      const last = pays[pays.length - 1]!;
      later(() => {
        coRef.current
          ?.querySelector(`[data-copay="${last.id}"]`)
          ?.animate?.([{ opacity: 0, transform: 'translateX(-14px)', background: 'var(--okSoft)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: E });
      }, 30);
    }
    lastPays.current = pays.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pays.length]);
  useEffect(() => {
    if (!chgNow) return;
    coRef.current
      ?.querySelector('[data-chgnow]')
      ?.animate?.([{ opacity: 0, transform: 'translateY(-8px) scale(.97)' }, { opacity: 1, transform: 'scale(1.02)', offset: 0.6 }, { opacity: 1, transform: 'none' }], {
        duration: 460,
        easing: E,
      });
  }, [chgNow]);
  useEffect(() => {
    if (!target || target.kind === 'all') return;
    coRef.current?.querySelector('[data-cotarget]')?.animate?.([{ opacity: 0, transform: 'translateY(-6px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: E });
  }, [target?.label]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastCard = useRef<CardState | null>(null);
  useEffect(() => {
    const R = coRef.current;
    const prev = lastCard.current;
    lastCard.current = card;
    if (!R || !card || (prev && prev.st === card.st)) return;
    R.querySelector('[data-cardic]')?.animate?.([{ transform: 'scale(.6)' }, { transform: 'scale(1.1)', offset: 0.6 }, { transform: 'none' }], { duration: 420, easing: E });
    if (!prev) R.querySelector('[data-cocard]')?.animate?.([{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: E });
    if (card.st === 'pending')
      R.querySelector('[data-pulse]')?.animate?.([{ transform: 'scale(.62)', opacity: 0.5 }, { transform: 'scale(1.5)', opacity: 0 }], {
        duration: 1700,
        iterations: Infinity,
        easing: 'ease-out',
      });
    if ((card.st === 'declined' || card.st === 'cut') && prev && (prev.st === 'pending' || prev.st === 'recording')) shake(R.querySelector('[data-cardic]'));
  }, [card]);
  useEffect(() => {
    const R = coRef.current;
    if (!R || !done) return;
    R.querySelector('[data-checkpath]')?.animate?.([{ strokeDashoffset: 24 }, { strokeDashoffset: 24, offset: 0.35 }, { strokeDashoffset: 0 }], {
      duration: 700,
      easing: 'cubic-bezier(.4,0,.2,1)',
    });
    R.querySelector('[data-dochg]')?.animate?.([{ opacity: 0, transform: 'translateY(12px) scale(.96)' }, { opacity: 0, offset: 0.4 }, { opacity: 1, transform: 'none' }], {
      duration: 700,
      easing: E,
    });
    R.querySelector('[data-paperco]')?.animate?.([{ opacity: 0, transform: 'translateY(-40px)' }, { opacity: 1, transform: 'none' }], {
      duration: 640,
      delay: 200,
      easing: E,
      fill: 'backwards',
    });
  }, [done]);
  const lastRcpt = useRef(receipt.st);
  useEffect(() => {
    const R = coRef.current;
    if (!R || lastRcpt.current === receipt.st) return;
    lastRcpt.current = receipt.st;
    if (receipt.st === 'printing')
      R.querySelector('[data-paperco]')?.animate?.(
        [{ transform: 'none' }, { transform: 'translateY(-12px)', offset: 0.3 }, { transform: 'translateY(4px)', offset: 0.7 }, { transform: 'none' }],
        { duration: 1300, easing: 'ease-in-out' },
      );
    if (receipt.st === 'err') R.querySelector('[data-prerr]')?.animate?.([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: E });
  }, [receipt.st]);

  // ------------------------------------------------------------------ view model (the design's checkoutVals)
  const cash = method === 'cash';
  const isCard = method === 'card';
  const entryV = received ? parseRecv(received) : null;
  const cardOn = isCard && !!card;
  const discLbl = order.discount ? discountLabel(order.discount) : '';

  let infoTitle = '';
  let info = '';
  let infoColor = 'var(--ink2)';
  let infoDT = true;
  let entryLabel: string;
  let entryHint = '';
  let entryRing = 'none';
  let entry: string;
  let entryColor: string;
  if (cash) {
    const recv = entryV ?? t.amt;
    const ch = recv - t.amt;
    entryLabel = 'Reçu du client';
    entryHint = entryV == null ? 'Montant exact par défaut' : '';
    entry = fmt(recv);
    entryColor = entryV == null ? 'var(--ink3)' : 'var(--ink)';
    if (ch < 0) {
      infoTitle = 'Manque';
      info = fmt(-ch);
      infoColor = 'var(--dangerInk)';
      entryRing = 'inset 0 0 0 2px var(--danger)';
    } else {
      infoTitle = 'À rendre';
      info = fmt(ch);
      infoColor = ch > 0 ? 'var(--ok)' : 'var(--ink2)';
    }
  } else {
    const amt = entryV ?? t.amt;
    entryLabel = 'Montant à débiter';
    entryHint = entryV == null ? (t.kind === 'all' ? 'Reste dû par défaut' : 'Part sélectionnée') : '';
    entry = fmt(amt);
    entryColor = entryV == null ? 'var(--ink3)' : 'var(--ink)';
    if (amt > c.rem) {
      infoTitle = 'Dépasse le reste dû de';
      info = fmt(amt - c.rem);
      infoColor = 'var(--dangerInk)';
      entryRing = 'inset 0 0 0 2px var(--danger)';
    } else if (amt < c.rem) {
      infoTitle = 'Restera à payer';
      info = fmt(c.rem - amt);
    } else {
      infoTitle = 'Solde l’addition';
      info = '✓';
      infoDT = false;
      infoColor = 'var(--ok)';
    }
  }

  const quickOn = { bg: 'var(--accentSoft)', color: 'var(--accentInk)', sh: 'inset 0 0 0 1.5px var(--accent)' };
  const quickOff = { bg: 'var(--raised)', color: 'var(--ink)', sh: 'var(--shTile)' };
  const coQuick = cash
    ? cashQuick(t.amt).map((v, i) => ({
        key: `q${i}`,
        label: i === 0 ? 'Exact' : `${fmtShort(v)} DT`,
        sub: i === 0 ? fmt(v) : `rendu ${fmt(v - t.amt)}`,
        ...(entryV === v ? quickOn : quickOff),
        tap: () => setReceived(v % 1000 === 0 ? String(v / 1000) : fmt(v)),
      }))
    : (() => {
        const opts: [number, string][] = [
          [c.rem, 'Reste dû'],
          [Math.round(c.rem / 2), 'Moitié'],
          [Math.round(c.rem / 3), 'Un tiers'],
        ];
        if (t.kind !== 'all') opts.unshift([t.amt, 'Part']);
        return opts.slice(0, 3).map(([v, l], i) => ({
          key: `q${i}`,
          label: l,
          sub: `${fmt(v)} DT`,
          ...((entryV ?? t.amt) === v ? quickOn : quickOff),
          tap: () => setReceived(fmt(v)),
        }));
      })();

  const cardSt = card?.st ?? 'idle';
  const cardView: [string, string, string, string, string] = (() => {
    switch (cardSt) {
      case 'pending':
        return ['En attente du TPE…', `${fmt(card?.amt ?? 0)} DT à saisir sur le terminal de paiement · présentez la carte, puis confirmez ici le résultat du TPE.`, 'var(--accent)', 'var(--onAccent)', 'M3 5.5h18v13H3zM3 10h18'];
      case 'recording':
        return ['Enregistrement…', `${fmt(card?.amt ?? 0)} DT · enregistrement du paiement sur la passerelle.`, 'var(--accent)', 'var(--onAccent)', 'M3 5.5h18v13H3zM3 10h18'];
      case 'ok':
        return ['Paiement accepté', `${fmt(card?.amt ?? 0)} DT débités · paiement enregistré`, 'var(--ok)', '#FFF9F3', 'M5 12.5l4.5 4.5L19 7.5'];
      case 'declined':
        return ['Carte refusée', 'Aucun débit n’a été effectué. Proposez une autre carte ou un autre moyen de paiement.', 'var(--danger)', '#FFF9F3', 'M6 6l12 12M18 6L6 18'];
      case 'cut':
        return card?.error
          ? ['Paiement non enregistré', `${card.error} Si le TPE a débité la carte, réessayez l’enregistrement : il n’est jamais compté deux fois.`, 'var(--accentSoft)', 'var(--accentInk)', 'M12 3.5l9 16H3zM12 10v4M12 17h.01']
          : ['Liaison TPE interrompue', `${card?.aborted ? 'Paiement interrompu depuis la caisse.' : 'La connexion au terminal a été perdue.'} Aucun débit enregistré · vérifiez le ticket TPE avant de relancer.`, 'var(--accentSoft)', 'var(--accentInk)', 'M12 3.5l9 16H3zM12 10v4M12 17h.01'];
      default:
        return ['', '', 'var(--accent)', 'var(--onAccent)', ''];
    }
  })();

  let valLabel: string;
  let valAmt: string;
  let valOk = true;
  let valSpin = false;
  if (cash) {
    const recv = entryV ?? t.amt;
    valLabel = entryV == null ? 'Encaisser · montant exact' : 'Encaisser';
    valAmt = `${fmt(t.amt)} DT`;
    valOk = recv >= t.amt && t.amt > 0;
  } else {
    const amt = entryV ?? t.amt;
    valAmt = `${fmt(amt)} DT`;
    valOk = amt > 0 && amt <= c.rem;
    if (cardSt === 'pending' || cardSt === 'recording') {
      valLabel = 'En attente du TPE';
      valSpin = true;
      valOk = false;
    } else if (cardSt === 'ok') {
      valLabel = 'Paiement accepté';
      valOk = false;
    } else if (cardSt === 'declined' || cardSt === 'cut') valLabel = card?.error ? 'Réessayer l’enregistrement' : 'Réessayer le paiement';
    else valLabel = 'Lancer le paiement carte';
    if (card && card.st !== 'idle' as string) valAmt = `${fmt(card.amt)} DT`;
  }
  if (busy && cash) {
    valSpin = true;
    valOk = false;
  }
  const valTap = () => {
    if (isCard && card?.st === 'cut' && card.error) return void coCardAccepted();
    if (isCard && (card?.st === 'declined' || card?.st === 'cut')) setCard(null);
    void coValidate();
  };

  const parts = eq
    ? eq.amts.map((a, i) => {
        const pd = eq.paid[i]!;
        const on = target?.kind === 'part' && target.part === i;
        return {
          i,
          amt: fmt(a),
          mark: pd ? '✓' : String(i + 1),
          on,
          bg: on ? 'var(--accentSoft)' : pd ? 'var(--okSoft)' : 'var(--sunken)',
          color: on ? 'var(--accentInk)' : pd ? 'var(--ok)' : 'var(--ink)',
          ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
          dotBg: pd ? 'var(--ok)' : on ? 'var(--accent)' : 'var(--raised)',
          dotColor: pd || on ? '#FFF9F3' : 'var(--ink)',
          tap: () => {
            if (pd) return notifyToast(`Part ${i + 1} déjà payée`);
            setTarget({ kind: 'part', part: i, amt: a, label: `Part ${i + 1} sur ${eq.n}` });
            setReceived('');
            setCard(null);
          },
        };
      })
    : [];

  const splitActive = !!eq || Object.keys(units).length > 0 || t.kind !== 'all';
  const dueLabel = t.kind !== 'all' ? 'À encaisser pour cette part' : c.paid ? 'Reste à payer' : 'Montant dû';
  const dueSub = [
    t.kind !== 'all' ? `Reste total ${fmt(c.rem)} DT` : '',
    c.paid ? `${fmt(c.paid)} DT déjà payés sur ${fmt(c.net)}` : c.disc ? `Après remise de ${fmt(c.disc)} DT` : `${order.itemCount} articles`,
  ]
    .filter(Boolean)
    .join(' · ');

  const lines = order.lines.map((l) => {
    const pu = Math.min(l.quantity, units[l.productId] ?? 0);
    return {
      id: l.productId,
      qty: l.quantity,
      name: l.name,
      total: fmt(l.lineTotalMinor),
      hasPaid: pu > 0,
      paid: pu >= l.quantity ? 'Payé' : `${pu}/${l.quantity} payé${pu > 1 ? 's' : ''}`,
      op: pu >= l.quantity ? 0.5 : 1,
    };
  });

  const payRows = pays.map((p) => ({
    id: p.id,
    name: METHOD_NAMES[p.method],
    icon: METHOD_ICONS[p.method],
    amt: fmt(p.amountMinor),
    sub: [hhmm(p.at), p.label, p.changeMinor ? `rendu ${fmt(p.changeMinor)}` : '', p.operatorName ? first(p.operatorName) : p.terminalName].filter(Boolean).join(' · '),
  }));

  // ------------------------------------------------------------------ render
  const S = rect;
  return (
    <div className="pos-design" style={{ position: 'fixed', inset: 0, zIndex: 50 }} data-testid="checkout" data-order-id={order.id} data-order-version={order.version}>
      <div onClick={closeCo} style={{ position: 'absolute', inset: 0, background: 'var(--scrim)', opacity: scrim ? 1 : 0, transition: 'opacity 260ms ease' }} />
      <div
        ref={coRef}
        role="dialog"
        aria-modal="true"
        aria-label="Encaissement"
        style={{
          position: 'absolute',
          left: S.x,
          top: S.y,
          width: S.w,
          height: S.h,
          borderRadius: 28,
          background: 'var(--surface)',
          boxShadow: 'var(--shSheet)',
          overflow: 'hidden',
          transformOrigin: '0 0',
          display: 'flex',
          userSelect: 'none',
        }}
      >
        <div ref={innerRef} style={{ position: 'relative', display: 'flex', flex: 1, minWidth: 0 }}>
          {/* ---------------- left column: the order ---------------- */}
          <div style={{ width: 372, flex: 'none', background: 'var(--canvas)', padding: '26px 24px 22px 28px', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <span style={kicker}>Encaissement</span>
            <span style={{ marginTop: 6, fontFamily: 'var(--serif)', fontSize: 32, lineHeight: 1, letterSpacing: '-0.015em', fontVariantNumeric: 'tabular-nums lining-nums' }}>
              N° {pad(order.number)}
            </span>
            <span style={{ marginTop: 6, fontSize: 13, color: 'var(--ink2)', ...ellipsis }}>{ctx}</span>
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', marginTop: 18, display: 'flex', flexDirection: 'column', gap: 11, paddingRight: 4 }}>
              {lines.map((r) => (
                <div
                  key={r.id}
                  data-testid="co-line"
                  style={{ display: 'grid', gridTemplateColumns: '30px minmax(0, 1fr) auto', gap: 8, fontSize: 14, opacity: r.op, transition: 'opacity 260ms ease' }}
                >
                  <span style={{ color: 'var(--ink2)', fontVariantNumeric: 'tabular-nums' }}>{r.qty}×</span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <span style={{ fontWeight: 500 }}>{r.name}</span>
                    {r.hasPaid && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, color: 'var(--ok)' }}>
                        <Svg size={12} width={3} d={['M5 12.5l4.5 4.5L19 7.5']} />
                        {r.paid}
                      </span>
                    )}
                  </span>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{r.total}</span>
                </div>
              ))}
            </div>
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1.5px dashed var(--line)', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ink2)' }}>
                <span>Sous-total</span>
                <span style={tnum}>{fmt(c.gross)}</span>
              </div>
              {c.disc > 0 && (
                <div data-codisc="1" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, color: 'var(--accentInk)', fontWeight: 500 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span style={ellipsis}>{discLbl}</span>
                    {c.disc > 0 && c.paid === 0 && pays.length === 0 && (
                      <button
                        type="button"
                        onClick={() => void coDiscRemove()}
                        aria-label="Retirer la remise"
                        className="pos-press-bg-accent"
                        style={{ width: 26, height: 26, borderRadius: 9, display: 'grid', placeItems: 'center', flex: 'none' }}
                      >
                        <Svg size={12} width={2.6} d={['M6 6l12 12M18 6L6 18']} />
                      </button>
                    )}
                  </span>
                  <span style={{ ...tnum, whiteSpace: 'nowrap' }}>− {fmt(c.disc)}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 16, fontWeight: 600, marginTop: 2 }}>
                <span>Total TTC</span>
                <span style={tnum} data-testid="co-net">
                  {fmt(c.net)} DT
                </span>
              </div>
            </div>
            {payRows.length > 0 && (
              <div data-copays="1" style={{ marginTop: 14, paddingTop: 12, borderTop: '1.5px dashed var(--line)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={kicker}>Paiements enregistrés</span>
                {payRows.map((p) => (
                  <div key={p.id} data-copay={p.id} data-testid="co-payment" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ width: 30, height: 30, borderRadius: 10, flex: 'none', background: 'var(--okSoft)', color: 'var(--ok)', display: 'grid', placeItems: 'center' }}>
                      <Svg size={15} width={1.9} d={p.icon} />
                    </span>
                    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span style={{ fontSize: 13.5, fontWeight: 600 }}>{p.name}</span>
                      <span style={{ fontSize: 11.5, color: 'var(--ink2)', ...ellipsis }}>{p.sub}</span>
                    </span>
                    <span style={{ fontSize: 14, fontWeight: 600, ...tnum }}>{p.amt}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, fontWeight: 600, color: 'var(--ok)', paddingTop: 2 }}>
                  <span>Déjà payé</span>
                  <span style={tnum}>{fmt(c.paid)} DT</span>
                </div>
              </div>
            )}
          </div>

          {/* ---------------- right column: what to collect ---------------- */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', padding: '22px 24px 22px 32px', position: 'relative' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, minWidth: 0 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink2)' }}>{dueLabel}</span>
                <span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <span
                    data-coamt="1"
                    data-testid="co-due"
                    style={{ fontFamily: 'var(--serif)', fontSize: 66, lineHeight: 0.9, letterSpacing: '-0.035em', fontVariantNumeric: 'tabular-nums lining-nums', color: 'var(--ink)' }}
                  >
                    {fmt(t.amt)}
                  </span>
                  <span style={{ fontSize: 18, fontWeight: 600, color: 'var(--ink2)' }}>DT</span>
                </span>
                <span style={{ fontSize: 13, color: 'var(--ink2)', ...ellipsis }}>{dueSub}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
                <button
                  type="button"
                  onClick={coOpenDisc}
                  data-testid="co-discount"
                  className="pos-press"
                  style={{
                    ...headBtn,
                    background: c.disc ? 'var(--accentSoft)' : 'var(--sunken)',
                    color: c.disc ? 'var(--accentInk)' : 'var(--ink)',
                    opacity: c.paid || pays.length ? 0.45 : 1,
                  }}
                >
                  <Svg size={17} width={1.9} style={{ flex: 'none' }} d={['M18.5 5.5l-13 13', 'M7.5 5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5zM16.5 14a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z']} />
                  Remise
                </button>
                <button
                  type="button"
                  onClick={coOpenSplit}
                  data-testid="co-split"
                  className="pos-press"
                  style={{ ...headBtn, background: splitActive ? 'var(--accentSoft)' : 'var(--sunken)', color: splitActive ? 'var(--accentInk)' : 'var(--ink)' }}
                >
                  <Svg size={17} width={1.9} style={{ flex: 'none' }} d={['M12 3.5v17', 'M4 7.5h5M4 12h5M4 16.5h5M15 7.5h5M15 12h5M15 16.5h5']} />
                  Partager
                </button>
                <button
                  type="button"
                  onClick={closeCo}
                  aria-label="Fermer"
                  data-testid="co-close"
                  className="pos-press-92"
                  style={{ width: 52, height: 52, borderRadius: 17, background: 'var(--sunken)', display: 'grid', placeItems: 'center' }}
                >
                  <Svg size={18} width={2} d={['M6 6l12 12M18 6L6 18']} />
                </button>
              </div>
            </div>
            {parts.length > 0 && (
              <div data-coparts="1" style={{ display: 'flex', gap: 6, marginTop: 14, overflowX: 'auto' }}>
                {parts.map((p) => (
                  <button
                    type="button"
                    key={p.i}
                    onClick={p.tap}
                    aria-pressed={p.on}
                    data-testid="co-part"
                    className="pos-press"
                    style={{
                      flex: 'none',
                      height: 46,
                      padding: '0 14px 0 11px',
                      borderRadius: 15,
                      background: p.bg,
                      color: p.color,
                      boxShadow: p.ring,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 13.5,
                      fontWeight: 600,
                      whiteSpace: 'nowrap',
                      transition: 'background-color 200ms ease, box-shadow 200ms ease',
                    }}
                  >
                    <span style={{ width: 20, height: 20, borderRadius: '50%', background: p.dotBg, color: p.dotColor, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700 }}>
                      {p.mark}
                    </span>
                    <span style={tnum}>{p.amt}</span>
                  </button>
                ))}
              </div>
            )}
            {t.kind !== 'all' && t.kind !== 'part' && (
              <div
                data-cotarget="1"
                style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, height: 46, padding: '0 6px 0 16px', borderRadius: 15, background: 'var(--accentSoft)', color: 'var(--accentInk)' }}
              >
                <Svg size={16} width={2} style={{ flex: 'none' }} d={['M12 3.5v17M4 12h5M15 12h5']} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, ...ellipsis }}>{t.label}</span>
                <button
                  type="button"
                  onClick={() => {
                    setTarget(null);
                    setReceived('');
                  }}
                  className="pos-press-bg-surface"
                  style={{ height: 36, padding: '0 12px', borderRadius: 11, fontSize: 13, fontWeight: 600 }}
                >
                  Tout le reste
                </button>
              </div>
            )}
            {chgNow && (
              <div
                data-chgnow="1"
                role="alert"
                data-testid="co-change-now"
                style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 12, minHeight: 60, padding: '8px 8px 8px 18px', borderRadius: 18, background: 'var(--okSoft)', color: 'var(--ok)' }}
              >
                <Svg size={20} width={1.9} style={{ flex: 'none' }} d={METHOD_ICONS.cash} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 600 }}>Rendre maintenant au client</span>
                <span style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
                  <span style={{ fontFamily: 'var(--serif)', fontSize: 32, lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums lining-nums' }}>{fmt(chgNow.amt)}</span>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>DT</span>
                </span>
                <button
                  type="button"
                  onClick={() => setChgNow(null)}
                  className="pos-press"
                  style={{ height: 44, padding: '0 16px', borderRadius: 14, background: 'var(--surface)', color: 'var(--ink)', fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  Rendu
                </button>
              </div>
            )}
            <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: `repeat(${METHODS.length}, minmax(0, 1fr))`, height: 56, padding: 4, borderRadius: 18, background: 'var(--sunken)', marginTop: 16 }}>
              <span
                style={{
                  position: 'absolute',
                  top: 4,
                  bottom: 4,
                  left: `calc(4px + ${METHODS.indexOf(method)} * (100% - 8px) / ${METHODS.length})`,
                  width: `calc((100% - 8px) / ${METHODS.length})`,
                  borderRadius: 14,
                  background: 'var(--raised)',
                  boxShadow: 'var(--shTile)',
                  transition: 'left 360ms cubic-bezier(.3,.9,.25,1)',
                }}
              />
              {METHODS.map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => coSetMethod(m)}
                  aria-pressed={m === method}
                  data-testid={`co-method-${m}`}
                  style={{
                    position: 'relative',
                    minWidth: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    fontSize: 14,
                    fontWeight: 600,
                    color: m === method ? 'var(--ink)' : 'var(--ink2)',
                    whiteSpace: 'nowrap',
                    transition: 'color 200ms ease',
                  }}
                >
                  <Svg size={19} width={1.8} style={{ flex: 'none' }} d={METHOD_ICONS[m]} />
                  {m === 'card' ? 'Carte' : METHOD_NAMES[m]}
                </button>
              ))}
            </div>
            <div data-cobody="1" style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 312px', gap: 22, marginTop: 16 }}>
              <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
                <div data-recvbox="1" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink2)' }}>{entryLabel}</span>
                  <div
                    style={{
                      height: 78,
                      borderRadius: 20,
                      background: 'var(--sunken)',
                      boxShadow: entryRing,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: '0 10px 0 20px',
                      overflow: 'hidden',
                      transition: 'box-shadow 200ms ease',
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 500, color: 'var(--ink2)', ...ellipsis }}>{entryHint}</span>
                    <span data-recv="1" data-testid="co-entry" style={{ fontFamily: 'var(--serif)', fontSize: 42, lineHeight: 1, letterSpacing: '-0.02em', color: entryColor, fontVariantNumeric: 'tabular-nums lining-nums' }}>
                      {entry}
                    </span>
                    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink2)' }}>DT</span>
                    {!!received && !cardOn && (
                      <button
                        type="button"
                        onClick={() => setReceived('')}
                        aria-label="Effacer le montant"
                        className="pos-press-bg-canvas"
                        style={{ width: 44, height: 44, borderRadius: 14, display: 'grid', placeItems: 'center', color: 'var(--ink2)', marginLeft: 4 }}
                      >
                        <Svg size={15} width={2.4} d={['M6 6l12 12M18 6L6 18']} />
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', padding: '0 4px', minHeight: 36 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: infoColor }}>{infoTitle}</span>
                  <span style={{ display: 'flex', alignItems: 'baseline', gap: 5, color: infoColor }}>
                    <span data-cochg="1" data-testid="co-info" style={{ fontFamily: 'var(--serif)', fontSize: 32, lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums lining-nums' }}>
                      {info}
                    </span>
                    {infoDT && <span style={{ fontSize: 13, fontWeight: 600 }}>DT</span>}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 'auto' }}>
                  {coQuick.map((b) => (
                    <button
                      type="button"
                      key={b.key}
                      onClick={b.tap}
                      className="pos-press-95"
                      style={{
                        height: 58,
                        borderRadius: 17,
                        background: b.bg,
                        color: b.color,
                        boxShadow: b.sh,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 1,
                        fontSize: 15,
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                        transition: 'background-color 160ms ease, transform 120ms ease',
                      }}
                    >
                      <span>{b.label}</span>
                      <span style={{ fontSize: 11, fontWeight: 500, opacity: 0.8 }}>{b.sub}</span>
                    </button>
                  ))}
                </div>
                {cardOn && card && (
                  <div
                    data-cocard="1"
                    data-testid="co-card"
                    data-card-state={card.st}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: 22,
                      background: 'var(--surface)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 12,
                      textAlign: 'center',
                      padding: '10px 20px',
                    }}
                  >
                    <div style={{ position: 'relative', width: 118, height: 118, display: 'grid', placeItems: 'center' }}>
                      {cardSt === 'pending' && <span data-pulse="1" style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: 'var(--accent)', opacity: 0.3 }} />}
                      <span
                        data-cardic="1"
                        style={{
                          position: 'relative',
                          width: 78,
                          height: 78,
                          borderRadius: '50%',
                          background: cardView[2],
                          color: cardView[3],
                          display: 'grid',
                          placeItems: 'center',
                          transition: 'background-color 300ms ease',
                        }}
                      >
                        <Svg size={32} width={2} d={[cardView[4]]} />
                      </span>
                    </div>
                    <span style={{ fontFamily: 'var(--serif)', fontSize: 29, lineHeight: 1.1, letterSpacing: '-0.015em' }}>{cardView[0]}</span>
                    <span style={{ fontSize: 14, lineHeight: 1.45, color: 'var(--ink2)', maxWidth: 380, textWrap: 'pretty' }}>{cardView[1]}</span>
                    {cardSt === 'pending' && (
                      <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                        <button type="button" onClick={() => void coCardAccepted()} data-testid="co-card-accepted" className="pos-press" style={{ ...cardBtn, background: 'var(--accent)', color: 'var(--onAccent)' }}>
                          Paiement accepté
                        </button>
                        <button type="button" onClick={coCardDeclined} data-testid="co-card-declined" className="pos-press" style={cardBtn}>
                          Carte refusée
                        </button>
                        <button type="button" onClick={coCardAbort} className="pos-press" style={cardBtn}>
                          Interrompre
                        </button>
                      </div>
                    )}
                    {(cardSt === 'declined' || cardSt === 'cut') && (
                      <button type="button" onClick={coCardReset} className="pos-press" style={{ ...cardBtn, marginTop: 6 }}>
                        Changer de moyen ou de montant
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gridAutoRows: 'minmax(0, 1fr)',
                  gap: 8,
                  opacity: cardOn ? 0.35 : 1,
                  pointerEvents: cardOn ? 'none' : 'auto',
                  transition: 'opacity 220ms ease',
                }}
              >
                {KEYS.map((k) => (
                  <button
                    type="button"
                    key={k}
                    onClick={() => coKey(k)}
                    aria-label={k === '⌫' ? 'Effacer' : k === ',' ? 'Virgule' : k}
                    className="pos-press-93"
                    style={{
                      borderRadius: 18,
                      background: 'var(--raised)',
                      boxShadow: 'var(--shTile)',
                      fontSize: 25,
                      fontWeight: 500,
                      display: 'grid',
                      placeItems: 'center',
                      fontVariantNumeric: 'tabular-nums',
                      transition: 'transform 90ms ease',
                    }}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button
                type="button"
                onClick={closeCo}
                className="pos-press-97"
                style={{ height: 66, padding: '0 28px', borderRadius: 20, background: 'var(--sunken)', fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                Retour
              </button>
              <button
                type="button"
                data-coval="1"
                data-testid="co-validate"
                onClick={valTap}
                aria-disabled={!valOk}
                className="pos-press-98"
                style={{
                  flex: 1,
                  height: 66,
                  borderRadius: 20,
                  background: valOk ? 'var(--accent)' : valSpin ? 'var(--accentSoft)' : 'var(--sunken)',
                  color: valOk ? 'var(--onAccent)' : valSpin ? 'var(--accentInk)' : 'var(--ink2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '0 24px',
                  fontSize: 16.5,
                  fontWeight: 600,
                  boxShadow: valOk ? '0 12px 26px -14px var(--accent)' : 'none',
                  transition: 'background-color 220ms ease, color 220ms ease, transform 140ms ease',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {valSpin && <Spinner size={17} />}
                  {valLabel}
                </span>
                <span style={tnum}>{valAmt}</span>
              </button>
            </div>
          </div>

          {/* ---------------- side panel: split / discount ---------------- */}
          <SidePanel
            panelRef={panelRef}
            panel={panel}
            fade={panelFade}
            err={panelErr}
            order={order}
            plan={eq}
            splitMode={splitMode}
            splitN={splitN}
            sel={sel}
            splitEntry={splitEntry}
            discKind={discKind}
            discEntry={discEntry}
            discReason={discReason}
            onClose={coPanelClose}
            onKey={coKey}
            onSplitMode={(m) => {
              const lk = splitLocked(order, m);
              if (lk) return notifyToast(lk);
              setSplitMode(m);
              setPanelErr(null);
            }}
            onSplitN={coSplitN}
            onPick={coSplitPick}
            onSel={(id, d, left) => {
              setSel((s) => ({ ...s, [id]: Math.max(0, Math.min(left, (s[id] ?? 0) + d)) }));
              setPanelErr(null);
            }}
            onSplitEntry={(v) => {
              setSplitEntry(v);
              setPanelErr(null);
            }}
            onDiscKind={(k) => {
              setDiscKind(k);
              setDiscEntry('');
              setPanelErr(null);
            }}
            onDiscEntry={(v) => {
              setDiscEntry(v);
              setPanelErr(null);
            }}
            onDiscReason={(r) => {
              setDiscReason(r);
              setPanelErr(null);
            }}
            onSplitOk={coSplitOk}
            onDiscOk={coDiscOk}
          />

          {done && paidOrder && (
            <DonePanel order={paidOrder} ctx={ctx} receipt={receipt} businessName={props.branchName} onPrint={() => void coRcptPrint()} onMenu={closeCo} onNew={closeCo} />
          )}
        </div>
      </div>

      {/* the design's toast (dock colours, top centre) */}
      <div
        role="status"
        data-testid="co-toast"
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
          boxShadow: '0 20px 44px -18px rgba(20,12,6,0.55)',
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ width: 24, height: 24, borderRadius: '50%', background: toast?.tone === 'ok' ? 'var(--ok)' : 'var(--accent)', display: 'grid', placeItems: 'center', flex: 'none' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'var(--dock)', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <span style={{ fontSize: 14, fontWeight: 500 }}>{toast?.msg}</span>
      </div>

      {pin && (
        <PinDialog
          kicker={pin.mode === 'confirm' ? 'Opération sensible' : 'Autorisation requise'}
          title={pin.title}
          reason={
            pin.mode === 'confirm'
              ? 'Chaque remise se confirme par code PIN, même pendant une session ouverte.'
              : 'Ce module demande la permission « Remises ». Un responsable autorisé peut ouvrir l’accès avec son code PIN.'
          }
          head={pin.mode === 'confirm' ? 'Confirmez avec votre code PIN' : 'Code PIN du responsable'}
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

// ------------------------------------------------------------------ side panel

interface SidePanelProps {
  panelRef: React.RefObject<HTMLElement | null>;
  panel: Panel | null;
  fade: boolean;
  err: string | null;
  order: SharedOrder;
  plan: ReturnType<typeof payEqual>;
  splitMode: SplitMode;
  splitN: number;
  sel: Record<string, number>;
  splitEntry: string;
  discKind: 'pct' | 'amount';
  discEntry: string;
  discReason: string | null;
  onClose: () => void;
  onKey: (k: string) => void;
  onSplitMode: (m: SplitMode) => void;
  onSplitN: (d: number) => void;
  onPick: (i: number) => void;
  onSel: (id: string, d: number, left: number) => void;
  onSplitEntry: (v: string) => void;
  onDiscKind: (k: 'pct' | 'amount') => void;
  onDiscEntry: (v: string) => void;
  onDiscReason: (r: string) => void;
  onSplitOk: () => void;
  onDiscOk: () => void;
}

function SidePanel(p: SidePanelProps) {
  const { panel, order } = p;
  const open = !!panel && !p.fade;
  const c = payCalc(order);
  const units = unitsPaid(order.payments);
  const okOn = { okBg: 'var(--accent)', okColor: 'var(--onAccent)', okSh: '0 12px 26px -14px var(--accent)' };
  const okOff = { okBg: 'var(--sunken)', okColor: 'var(--ink2)', okSh: 'none' };

  let kickerText = '';
  let title = '';
  let segs: { id: string; label: string; on: boolean; lock: boolean; tap: () => void }[] = [];
  let ok = '';
  let okAmt = '';
  let okTap: () => void = () => undefined;
  let okStyle = okOn;
  let okLock = false;
  let msg: { text: string; tone: 'info' | 'err'; icon: string } | null = null;
  let body: React.ReactNode = null;

  const pad = (entry: string, entryColor: string, ring: string, unit: string, quick: { label: string; on: boolean; tap: () => void }[]) => (
    <div data-cps="1" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ height: 78, borderRadius: 20, background: 'var(--sunken)', boxShadow: ring, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 7, padding: '0 20px', transition: 'box-shadow 200ms ease' }}>
        <span data-cpentry="1" data-testid="cp-entry" style={{ fontFamily: 'var(--serif)', fontSize: 42, lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums lining-nums', color: entryColor }}>
          {entry}
        </span>
        <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink2)' }}>{unit}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
        {quick.map((b) => (
          <button
            type="button"
            key={b.label}
            onClick={b.tap}
            className="pos-press-95"
            style={{
              height: 48,
              borderRadius: 15,
              background: b.on ? 'var(--accentSoft)' : 'var(--sunken)',
              color: b.on ? 'var(--accentInk)' : 'var(--ink)',
              fontSize: 14,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'background-color 160ms ease',
            }}
          >
            {b.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
        {KEYS.map((k) => (
          <button
            type="button"
            key={k}
            onClick={() => p.onKey(k)}
            aria-label={k === '⌫' ? 'Effacer' : k === ',' ? 'Virgule' : k}
            className="pos-press-94"
            style={{ height: 54, borderRadius: 15, background: 'var(--raised)', boxShadow: 'var(--shTile)', fontSize: 21, fontWeight: 500, display: 'grid', placeItems: 'center', fontVariantNumeric: 'tabular-nums' }}
          >
            {k}
          </button>
        ))}
      </div>
    </div>
  );

  if (panel === 'split') {
    const modes: [SplitMode, string][] = [
      ['equal', 'Parts égales'],
      ['items', 'Par articles'],
      ['custom', 'Montant libre'],
    ];
    kickerText = 'Partager l’addition';
    title = `Reste ${fmt(c.rem)} DT`;
    segs = modes.map(([id, label]) => ({ id, label, on: id === p.splitMode, lock: !!splitLocked(order, id), tap: () => p.onSplitMode(id) }));
    if (p.splitMode === 'equal') {
      const locked = order.splitParts != null;
      const e2 = p.plan ?? { n: p.splitN, amts: payParts(c.rem, p.splitN), paid: Array<boolean>(p.splitN).fill(false), locked: false };
      const nextI = e2.amts.findIndex((a, i) => !e2.paid[i] && a > 0);
      ok = nextI >= 0 ? `Encaisser la part ${nextI + 1}` : 'Parts réglées';
      okAmt = nextI >= 0 ? `${fmt(e2.amts[nextI]!)} DT` : '';
      okTap = p.onSplitOk;
      body = (
        <>
          <div data-cps="1" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>Nombre de parts</span>
              <span style={{ fontSize: 12.5, color: 'var(--ink2)' }}>
                {locked ? 'Verrouillé · une part est déjà payée' : `Au millime près · total ${fmt(e2.amts.reduce((a, b) => a + b, 0))} DT`}
              </span>
            </span>
            <div style={{ display: 'flex', alignItems: 'center', height: 56, borderRadius: 18, background: 'var(--sunken)', flex: 'none', opacity: locked ? 0.45 : 1 }}>
              <button type="button" onClick={() => p.onSplitN(-1)} aria-label="Une part de moins" className="pos-press-90" style={stepBtn}>
                <Svg size={18} width={2.2} d={['M5 12h14']} />
              </button>
              <span data-testid="cp-parts" style={{ width: 36, textAlign: 'center', fontSize: 20, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {e2.n}
              </span>
              <button type="button" onClick={() => p.onSplitN(1)} aria-label="Une part de plus" className="pos-press-90" style={stepBtn}>
                <Svg size={18} width={2.2} d={['M12 5v14M5 12h14']} />
              </button>
            </div>
          </div>
          <div data-cps="2" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {e2.amts.map((a, i) => {
              const pd = e2.paid[i];
              return (
                <button
                  type="button"
                  key={i}
                  onClick={() => p.onPick(i)}
                  className="pos-press-985"
                  style={{ display: 'flex', alignItems: 'center', gap: 14, minHeight: 64, padding: '0 14px 0 12px', borderRadius: 18, background: pd ? 'var(--okSoft)' : 'var(--sunken)', textAlign: 'left', transition: 'background-color 200ms ease' }}
                >
                  <span
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 12,
                      flex: 'none',
                      background: pd ? 'var(--ok)' : 'var(--raised)',
                      color: pd ? '#FFF9F3' : 'var(--ink)',
                      display: 'grid',
                      placeItems: 'center',
                      fontSize: 14,
                      fontWeight: 700,
                    }}
                  >
                    {pd ? '✓' : i + 1}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 15, fontWeight: 600 }}>Part {i + 1}</span>
                    <span style={{ fontSize: 12.5, color: pd ? 'var(--ok)' : 'var(--ink2)' }}>{pd ? 'Payée' : i === nextI ? 'Prochaine à encaisser' : 'À payer'}</span>
                  </span>
                  <span style={{ fontSize: 17, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{fmt(a)}</span>
                </button>
              );
            })}
          </div>
        </>
      );
    } else if (p.splitMode === 'items') {
      const r = itemsAmount(order, p.sel);
      ok = r.cnt ? `Encaisser ${r.cnt} article${r.cnt > 1 ? 's' : ''}` : 'Choisissez des articles';
      okAmt = r.cnt ? `${fmt(r.amt)} DT` : '';
      okTap = p.onSplitOk;
      okStyle = r.cnt ? okOn : okOff;
      body = (
        <>
          <div data-cps="1" style={{ display: 'flex', flexDirection: 'column' }}>
            {order.lines.map((l) => {
              const pu = Math.min(l.quantity, units[l.productId] ?? 0);
              const left = l.quantity - pu;
              const q = Math.min(left, p.sel[l.productId] ?? 0);
              return (
                <div key={l.productId} data-testid="cp-item" style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 66, boxShadow: '0 1px 0 var(--line)', opacity: left ? 1 : 0.5 }}>
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 14.5, fontWeight: 600, ...ellipsis }}>
                      {l.quantity}× {l.name}
                    </span>
                    <span style={{ fontSize: 12.5, color: left ? 'var(--ink2)' : 'var(--ok)' }}>{left ? `${fmt(l.unitPriceMinor)} DT l’unité · ${left} à payer` : 'Entièrement payé'}</span>
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', height: 50, borderRadius: 16, background: q ? 'var(--accentSoft)' : 'var(--sunken)', flex: 'none', transition: 'background-color 200ms ease' }}>
                    <button type="button" onClick={() => p.onSel(l.productId, -1, left)} aria-label="Retirer une unité" className="pos-press-90" style={{ ...stepBtn50, opacity: q > 0 ? 1 : 0.3 }}>
                      <Svg size={16} width={2.2} d={['M5 12h14']} />
                    </button>
                    <span style={{ minWidth: 44, textAlign: 'center', fontSize: 15, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: q ? 'var(--accentInk)' : 'var(--ink2)' }}>
                      {q}/{left}
                    </span>
                    <button type="button" onClick={() => p.onSel(l.productId, 1, left)} aria-label="Ajouter une unité" data-testid="cp-item-plus" className="pos-press-90" style={{ ...stepBtn50, opacity: q < left ? 1 : 0.3 }}>
                      <Svg size={16} width={2.2} d={['M12 5v14M5 12h14']} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <span style={{ fontSize: 12.5, lineHeight: 1.45, color: 'var(--ink2)', textWrap: 'pretty' }}>
            {c.disc ? 'La remise est répartie au prorata des articles sélectionnés. Le dernier règlement solde l’addition au millime.' : 'Touchez + pour choisir les articles réglés par ce client.'}
          </span>
        </>
      );
    } else {
      const v = parseRecv(p.splitEntry);
      const bad = v > c.rem;
      ok = 'Encaisser ce montant';
      okAmt = v ? `${fmt(v)} DT` : '';
      okTap = p.onSplitOk;
      okStyle = v && !bad ? okOn : okOff;
      body = pad(
        p.splitEntry ? fmt(v) : '0,000',
        p.splitEntry ? (bad ? 'var(--dangerInk)' : 'var(--ink)') : 'var(--ink3)',
        bad ? 'inset 0 0 0 2px var(--danger)' : 'none',
        'DT',
        (
          [
            [2, '½'],
            [3, '⅓'],
            [4, '¼'],
            [1, 'Tout'],
          ] as const
        ).map(([d, l]) => {
          const a = Math.round(c.rem / d);
          return { label: l, on: v === a && !!p.splitEntry, tap: () => p.onSplitEntry(fmt(a)) };
        }),
      );
      msg = { text: 'Chaque montant est enregistré séparément, avec le moyen de paiement choisi ensuite.', tone: 'info', icon: INFO_ICON };
    }
  } else if (panel === 'disc') {
    const pct = p.discKind === 'pct';
    const d = discCalc(c.gross, p.discKind, p.discEntry);
    const okv = !d.err && !!p.discReason;
    kickerText = 'Remise';
    title = 'Appliquer une remise';
    segs = (
      [
        ['pct', 'Pourcentage'],
        ['amount', 'Montant fixe'],
      ] as const
    ).map(([id, label]) => ({ id, label, on: p.discKind === id, lock: false, tap: () => p.onDiscKind(id) }));
    ok = 'Valider avec un code PIN';
    okAmt = d.err ? '' : `− ${fmt(d.amt)} DT`;
    okTap = p.onDiscOk;
    okLock = true;
    okStyle = okv ? okOn : okOff;
    const entry = p.discEntry ? (pct ? pctLabel(d.value) : fmt(d.amt)) : pct ? '0' : '0,000';
    body = (
      <>
        {pad(
          entry,
          p.discEntry ? (d.err ? 'var(--dangerInk)' : 'var(--ink)') : 'var(--ink3)',
          p.discEntry && d.err ? 'inset 0 0 0 2px var(--danger)' : 'none',
          pct ? '%' : 'DT',
          (pct ? [5, 10, 15, 20] : [1, 2, 5, 10]).map((v) => ({
            label: pct ? `${v} %` : `${v} DT`,
            on: !!p.discEntry && (pct ? d.value === v * 1000 : d.amt === v * 1000),
            tap: () => p.onDiscEntry(String(v)),
          })),
        )}
        <div data-cps="2" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>
            Motif <span style={{ fontWeight: 500, color: 'var(--ink2)' }}>· obligatoire</span>
          </span>
          <div data-dreason="1" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {DISCOUNT_REASONS.map((r) => {
              const on = p.discReason === r;
              return (
                <button
                  type="button"
                  key={r}
                  onClick={() => p.onDiscReason(r)}
                  aria-pressed={on}
                  className="pos-press-95"
                  style={{
                    height: 44,
                    padding: '0 15px',
                    borderRadius: 22,
                    background: on ? 'var(--accentSoft)' : 'var(--sunken)',
                    color: on ? 'var(--accentInk)' : 'var(--ink)',
                    boxShadow: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
                    fontSize: 13.5,
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'background-color 160ms ease, box-shadow 160ms ease',
                  }}
                >
                  {r}
                </button>
              );
            })}
          </div>
        </div>
        <div data-cps="3" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '14px 16px', borderRadius: 18, background: 'var(--canvas)', fontSize: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ink2)' }}>
            <span>Sous-total</span>
            <span style={tnum}>{fmt(c.gross)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--accentInk)', fontWeight: 500 }}>
            <span>{pct ? `Remise ${p.discEntry ? pctLabel(d.value) : 0} %` : 'Remise'}</span>
            <span style={tnum}>− {fmt(d.err ? 0 : d.amt)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600, fontSize: 16 }}>
            <span>Nouveau total</span>
            <span style={tnum}>{fmt(c.gross - (d.err ? 0 : d.amt))} DT</span>
          </div>
        </div>
      </>
    );
    msg = { text: 'Toute remise est validée par le code PIN d’un responsable et apparaît sur le reçu et dans l’historique.', tone: 'info', icon: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3' };
  }
  if (p.err) msg = { text: p.err, tone: 'err', icon: WARN_ICON };
  const segI = Math.max(0, segs.findIndex((x) => x.on));
  const segN = segs.length || 3;

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 4, pointerEvents: open ? 'auto' : 'none', visibility: panel ? 'visible' : 'hidden' }}>
      <div onClick={p.onClose} style={{ position: 'absolute', inset: 0, background: 'var(--scrim)', opacity: open ? 1 : 0, transition: 'opacity 240ms ease' }} />
      <aside
        ref={p.panelRef}
        aria-label={title}
        data-testid="co-panel"
        data-panel={panel ?? ''}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 500, background: 'var(--surface)', boxShadow: 'var(--shSheet)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <div data-cps="h" style={{ flex: 'none', display: 'flex', alignItems: 'flex-start', gap: 12, padding: '22px 16px 12px 24px' }}>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={kicker}>{kickerText}</span>
            <span style={{ fontFamily: 'var(--serif)', fontSize: 30, lineHeight: 1.05, letterSpacing: '-0.015em' }}>{title}</span>
          </div>
          <button type="button" onClick={p.onClose} aria-label="Fermer" className="pos-press-92" style={{ width: 48, height: 48, borderRadius: 16, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none' }}>
            <Svg size={18} width={2} d={['M6 6l12 12M18 6L6 18']} />
          </button>
        </div>
        <div style={{ flex: 'none', padding: '4px 24px 0' }}>
          <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: `repeat(${segN}, minmax(0, 1fr))`, height: 52, padding: 4, borderRadius: 17, background: 'var(--sunken)' }}>
            <span
              style={{
                position: 'absolute',
                top: 4,
                bottom: 4,
                left: `calc(4px + ${segI} * (100% - 8px) / ${segN})`,
                width: `calc((100% - 8px) / ${segN})`,
                borderRadius: 13,
                background: 'var(--raised)',
                boxShadow: 'var(--shTile)',
                transition: 'left 360ms cubic-bezier(.3,.9,.25,1)',
              }}
            />
            {segs.map((o) => (
              <button
                type="button"
                key={o.id}
                onClick={o.tap}
                aria-pressed={o.on}
                data-testid={`cp-seg-${o.id}`}
                style={{
                  position: 'relative',
                  borderRadius: 13,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  fontSize: 14,
                  fontWeight: 600,
                  color: o.on ? 'var(--ink)' : 'var(--ink2)',
                  opacity: o.lock ? 0.5 : 1,
                  whiteSpace: 'nowrap',
                  transition: 'color 200ms ease',
                }}
              >
                {o.lock && <Svg size={13} width={2.2} style={{ flex: 'none' }} d={[LOCK_ICON]} />}
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 24px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {body}
          {msg && (
            <div
              data-testid="cp-msg"
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'flex-start',
                padding: '12px 14px',
                borderRadius: 16,
                background: msg.tone === 'err' ? 'var(--dangerSoft)' : 'var(--sunken)',
                color: msg.tone === 'err' ? 'var(--dangerInk)' : 'var(--ink2)',
                fontSize: 13,
                lineHeight: 1.45,
              }}
            >
              <Svg size={16} width={2.1} style={{ flex: 'none', marginTop: 1 }} d={[msg.icon]} />
              <span style={{ textWrap: 'pretty' }}>{msg.text}</span>
            </div>
          )}
        </div>
        <div style={{ flex: 'none', display: 'flex', gap: 10, padding: '12px 16px 16px', boxShadow: '0 -1px 0 var(--line)' }}>
          <button
            type="button"
            onClick={p.onClose}
            className="pos-press-97"
            style={{ height: 62, padding: '0 22px', borderRadius: 19, background: 'var(--sunken)', fontSize: 15, fontWeight: 600, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            Annuler
          </button>
          <button
            type="button"
            data-cpok="1"
            data-testid="cp-ok"
            onClick={okTap}
            className="pos-press-98"
            style={{
              flex: 1,
              height: 62,
              borderRadius: 19,
              background: okStyle.okBg,
              color: okStyle.okColor,
              boxShadow: okStyle.okSh,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '0 20px',
              fontSize: 15.5,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              transition: 'background-color 200ms ease, color 200ms ease',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {okLock && <Svg size={16} width={2.2} style={{ flex: 'none' }} d={[LOCK_ICON]} />}
              {ok}
            </span>
            <span style={tnum}>{okAmt}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------ done screen + customer receipt

function DonePanel({
  order,
  ctx,
  receipt,
  businessName,
  onPrint,
  onMenu,
  onNew,
}: {
  order: SharedOrder;
  ctx: string;
  receipt: Receipt;
  businessName: string;
  onPrint: () => void;
  onMenu: () => void;
  onNew: () => void;
}) {
  const P = order.payments ?? [];
  const last = P[P.length - 1];
  const methods = [...new Set(P.map((p) => p.method))].map((m) => METHOD_NAMES[m]);
  const earlyChange = P.slice(0, -1).reduce((a, p) => a + p.changeMinor, 0);
  const totalChange = P.reduce((a, p) => a + p.changeMinor, 0);
  const net = order.netMinor ?? order.totalMinor;
  const sub = `${fmt(net)} DT encaissés · ${methods.join(' et ')}${earlyChange ? ` · ${fmt(earlyChange)} DT déjà rendus pendant le partage` : ''}`;
  const server = first(last?.operatorName);
  const r = receipt;
  const prLabel = r.st === 'printing' ? 'Impression…' : r.st === 'err' ? 'Réessayer l’impression' : r.n ? 'Réimprimer · duplicata' : 'Imprimer le reçu';
  const prBg = r.st === 'err' ? 'var(--dangerSoft)' : r.n ? 'var(--sunken)' : 'var(--accent)';
  const prColor = r.st === 'err' ? 'var(--dangerInk)' : r.n ? 'var(--ink)' : 'var(--onAccent)';
  const at = order.paidAt ?? order.updatedAt;

  return (
    <div data-successpanel="1" data-testid="co-done" style={{ position: 'absolute', inset: 0, zIndex: 6, background: 'var(--surface)', display: 'flex' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 40, textAlign: 'center' }}>
        <span data-success="1" style={{ width: 108, height: 108, borderRadius: '50%', background: 'var(--okSoft)', color: 'var(--ok)', display: 'grid', placeItems: 'center' }}>
          <svg width="48" height="48" viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
            <path data-checkpath="1" d="M5 12.5l4.5 4.5L19 7.5" style={{ strokeDasharray: 24, strokeDashoffset: 0 }} />
          </svg>
        </span>
        <span style={{ fontFamily: 'var(--serif)', fontSize: 46, lineHeight: 1, letterSpacing: '-0.025em', marginTop: 10 }}>Paiement validé</span>
        <span style={{ fontSize: 15, color: 'var(--ink2)' }}>{sub}</span>
        {(last?.changeMinor ?? 0) > 0 && (
          <div data-dochg="1" data-testid="co-done-change" style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 10, padding: '16px 26px', borderRadius: 22, background: 'var(--okSoft)', color: 'var(--ok)' }}>
            <span style={{ fontSize: 15, fontWeight: 600 }}>À rendre</span>
            <span style={{ fontFamily: 'var(--serif)', fontSize: 48, lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums lining-nums' }}>{fmt(last!.changeMinor)}</span>
            <span style={{ fontSize: 15, fontWeight: 600 }}>DT</span>
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12, width: '100%', maxWidth: 420 }}>
          {P.length > 1 &&
            P.map((p, i) => (
              <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 14, padding: '8px 2px', boxShadow: '0 1px 0 var(--line)' }}>
                <span style={{ color: 'var(--ink2)', ...ellipsis }}>
                  {METHOD_NAMES[p.method]}
                  {p.label ? ` · ${p.label}` : ''}
                  {p.changeMinor && i < P.length - 1 ? ` · rendu ${fmt(p.changeMinor)}` : ''}
                </span>
                <span style={{ fontWeight: 600, ...tnum }}>{fmt(p.amountMinor)} DT</span>
              </div>
            ))}
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 24, width: '100%', maxWidth: 470 }}>
          <button
            type="button"
            onClick={onMenu}
            className="pos-press-97"
            style={{ flex: 1, height: 66, borderRadius: 20, background: 'var(--sunken)', fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            Menu principal
          </button>
          <button
            type="button"
            onClick={onNew}
            data-testid="co-new-order"
            className="pos-press-97"
            style={{
              flex: 1.3,
              height: 66,
              borderRadius: 20,
              background: 'var(--accent)',
              color: 'var(--onAccent)',
              fontSize: 15.5,
              fontWeight: 600,
              boxShadow: '0 12px 26px -14px var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            Nouvelle commande
          </button>
        </div>
      </div>
      <div style={{ width: 420, flex: 'none', background: 'var(--canvas)', display: 'flex', flexDirection: 'column', padding: '24px 26px 22px', minHeight: 0 }}>
        <span style={kicker}>Reçu client</span>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', marginTop: 12, padding: '4px 4px 12px' }}>
          <div data-paperco="1" data-testid="co-receipt" style={{ display: 'flex', flexDirection: 'column', filter: 'drop-shadow(0 14px 22px rgba(60,35,10,0.16))' }}>
            <div style={{ position: 'relative', borderRadius: '8px 8px 0 0', background: 'var(--raised)', padding: '20px 20px 14px', display: 'flex', flexDirection: 'column' }}>
              {r.n >= 2 && (
                <span
                  style={{
                    position: 'absolute',
                    top: 14,
                    right: 12,
                    padding: '3px 8px',
                    borderRadius: 6,
                    boxShadow: 'inset 0 0 0 1.5px var(--accentInk)',
                    color: 'var(--accentInk)',
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: '.14em',
                    transform: 'rotate(6deg)',
                  }}
                >
                  DUPLICATA
                </span>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, textAlign: 'center' }}>
                <span style={{ fontFamily: 'var(--serif)', fontSize: 21, lineHeight: 1.1 }}>{businessName}</span>
              </div>
              <span style={{ margin: '12px 0 10px', borderTop: '1.5px dashed var(--line)' }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 11.5, color: 'var(--ink2)' }}>
                <span>
                  N° {pad(order.number)} · {hhmm(at)}
                </span>
                <span style={ellipsis}>
                  {ctx}
                  {server ? ` · ${server}` : ''}
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 10 }}>
                {order.lines.map((l) => (
                  <div key={l.productId} style={{ display: 'flex', gap: 8, fontSize: 12.5 }}>
                    <span style={{ width: 22, flex: 'none', color: 'var(--ink2)', fontVariantNumeric: 'tabular-nums' }}>{l.quantity}×</span>
                    <span style={{ flex: 1, minWidth: 0 }}>{l.name}</span>
                    <span style={tnum}>{fmt(l.lineTotalMinor)}</span>
                  </div>
                ))}
              </div>
              <span style={{ margin: '12px 0 10px', borderTop: '1.5px dashed var(--line)' }} />
              {order.discount && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ink2)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>{discountLabel(order.discount)}</span>
                    <span style={tnum}>− {fmt(order.discountMinor ?? 0)}</span>
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 8, fontSize: 16, fontWeight: 600 }}>
                <span>Total TTC</span>
                <span style={tnum}>{fmt(net)} DT</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 8, fontSize: 11.5, color: 'var(--ink2)' }}>
                {P.map((p) => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span>
                      {METHOD_NAMES[p.method]}
                      {p.method === 'cash' && p.tenderedMinor !== p.amountMinor ? ` · reçu ${fmt(p.tenderedMinor)}` : ''}
                    </span>
                    <span style={tnum}>{fmt(p.amountMinor)}</span>
                  </div>
                ))}
                {totalChange > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span>Rendu</span>
                    <span style={tnum}>{fmt(totalChange)}</span>
                  </div>
                )}
              </div>
              <span style={{ marginTop: 12, textAlign: 'center', fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 14, lineHeight: 1.3 }}>Merci de votre visite</span>
            </div>
            <span
              style={{
                height: 10,
                background: 'var(--raised)',
                WebkitMaskImage: 'radial-gradient(circle at 6px 10px, transparent 5px, #000 5.5px)',
                WebkitMaskSize: '12px 10px',
                maskImage: 'radial-gradient(circle at 6px 10px, transparent 5px, #000 5.5px)',
                maskSize: '12px 10px',
              }}
            />
          </div>
        </div>
        {r.st === 'err' && (
          <div
            data-prerr="1"
            data-testid="co-print-error"
            style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '12px 14px', marginBottom: 10, borderRadius: 16, background: 'var(--dangerSoft)', color: 'var(--dangerInk)', fontSize: 13, lineHeight: 1.45 }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" style={{ flex: 'none', marginTop: 1, fill: 'none', stroke: 'currentColor', strokeWidth: 2.1, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
              <path d="M12 3.5l9 16H3z" />
              <path d="M12 10v4M12 17h.01" />
            </svg>
            <span style={{ textWrap: 'pretty' }}>{r.msg}</span>
          </div>
        )}
        <button
          type="button"
          onClick={onPrint}
          data-testid="co-print"
          data-receipt-state={r.st}
          data-receipt-copies={r.n}
          className="pos-press-98"
          style={{
            height: 62,
            borderRadius: 19,
            background: prBg,
            color: prColor,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 9,
            fontSize: 15,
            fontWeight: 600,
            whiteSpace: 'nowrap',
            transition: 'background-color 220ms ease, color 220ms ease',
          }}
        >
          {r.st === 'printing' ? (
            <Spinner size={16} />
          ) : (
            <Svg size={18} width={1.9} style={{ flex: 'none' }} d={['M7 8.5V4h10v4.5', 'M6.5 17H4.5A1.5 1.5 0 0 1 3 15.5V10a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 10v5.5a1.5 1.5 0 0 1-1.5 1.5h-2', 'M7 13.5h10V20H7z']} />
          )}
          {prLabel}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ small pieces

const INFO_ICON = 'M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17zM12 11v5M12 8h.01';
const WARN_ICON = 'M12 3.5l9 16H3zM12 10v4M12 17h.01';
const LOCK_ICON = 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3';

const kicker: CSSProperties = { fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' };
const ellipsis: CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const tnum: CSSProperties = { fontVariantNumeric: 'tabular-nums' };
const headBtn: CSSProperties = { height: 52, padding: '0 16px 0 13px', borderRadius: 17, display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600 };
const cardBtn: CSSProperties = { height: 48, padding: '0 18px', borderRadius: 15, background: 'var(--sunken)', fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center' };
const stepBtn: CSSProperties = { width: 56, height: 56, display: 'grid', placeItems: 'center' };
const stepBtn50: CSSProperties = { width: 50, height: 50, display: 'grid', placeItems: 'center' };

function Svg({ size, width, d, style }: { size: number; width: number; d: readonly string[]; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: width, strokeLinecap: 'round', strokeLinejoin: 'round', ...style }}>
      {d.filter(Boolean).map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}

function Spinner({ size }: { size: number }) {
  return (
    <span
      style={{ width: size, height: size, borderRadius: '50%', flex: 'none', border: '2px solid currentColor', borderRightColor: 'transparent', animation: 'dyspin .8s linear infinite' }}
    />
  );
}
