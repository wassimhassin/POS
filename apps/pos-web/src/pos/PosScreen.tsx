import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { BridgeError, call, logToHost } from '../bridge/bridge';
import type { OperationResult, PrintDestination, Product, SharedOrder, StaffPermission } from '../bridge/contracts';
import { Checkout } from '../checkout/Checkout';
import { ConfirmDialog, type ConfirmRequest } from '../components/ConfirmDialog';
import { GatewaySetupDialog } from '../gateway/GatewaySetupDialog';
import { canMutate, catalogChanged, newOperationId } from '../gateway/shared';
import { useGateway } from '../gateway/useGateway';
import { useTheme } from '../lib/theme';
import { attentionCount, isDuplicateConfirmationRequired } from '../printing/jobs';
import { PrintPanel } from '../printing/PrintPanel';
import { usePrintJobs } from '../printing/usePrintJobs';
import { Register } from '../register/Register';
import { BusinessLock, businessLocked } from '../setup/BusinessLock';
import { hasPermission, type PinOutcome, pinFailure } from '../staff/operator';
import { PinDialog } from '../staff/PinDialog';
import { useStaff } from '../staff/StaffLayer';
import {
  addProduct,
  bump,
  correctLine,
  categories,
  clampT,
  clearUnsent,
  emptyTill,
  floorId,
  freeSpot,
  FSH,
  isActive,
  maxCap,
  MAX_COVERS,
  pad,
  parseTill,
  type Plan,
  type PlanTable,
  planDiff,
  rebase,
  removeUnsent,
  saveRequest,
  snap,
  type Till,
  tillFromOrder,
  toPlan,
  fromPlan,
} from './posModel';
import { settingsVals } from './settingsVm';
import { useSettingsCtl } from './useSettingsCtl';
import { buildPosVm, CLOUD_MODS, initialUi, MODS, occupancy, prepOf, type PosActions, type PosRefs, type PosUi, type PosVM, tillState } from './posVm';
import { PosView, PosViewCss } from './PosView';
import { useQrOverlay } from './qrVm';
import { useLicense, useSubscriptionOverlay } from './subscriptionVm';
import { stockTile, useStockCtl } from './useStockCtl';
import './pos.css';

/**
 * Phase 2.4C (doc 24): the approved POS design's sales screens — main menu, order view (product grid + ticket),
 * "Tables & Salle" and "Commandes & Historique" — on real gateway data. The ticket being edited lives on this till
 * (persisted, survives a restart or an outage) and is saved to the gateway, which owns the shared order, the floor,
 * permissions and every concurrency rule (versions, idempotent operation ids).
 */

type Notify = (tone: 'ok' | 'warning' | 'danger', text: string) => void;
interface PinAsk {
  title: string;
  reason: string;
  head: string;
  onSubmit: (pin: string) => Promise<PinOutcome>;
}
interface Grant {
  perm: StaffPermission;
  by: string;
  until: number;
}
const GRANT_MS = 10 * 60_000;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const errCode = (e: unknown) => (e instanceof BridgeError ? e.code : '');
const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? '';
const clone = (p: Plan): Plan => ({ revision: p.revision, spaces: p.spaces.map((s) => ({ ...s })), tables: p.tables.map((t) => ({ ...t })) });

function dayStart(offset: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
}

export function PosScreen({ products: initialProducts, business, onUnpaired }: { products: Product[]; business: boolean; onUnpaired: () => void }) {
  const [products, setProducts] = useState(initialProducts);
  const catalog = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const cats = useMemo(() => categories(products), [products]);
  const { theme, toggle: toggleTheme } = useTheme();
  const { snapshot: gateway } = useGateway();
  const gwRef = useRef(gateway);
  gwRef.current = gateway;
  const license = useLicense(!!gateway && gateway.status.state === 'connected'); // Phase 2.5 (doc 30)
  const connected = canMutate(gateway?.status ?? null);

  // ------------------------------------------------------------ UI state, toast
  const [ui, setUi] = useState<PosUi>(initialUi);
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const set = useCallback((p: Partial<PosUi> | ((u: PosUi) => Partial<PosUi> | null)) => {
    setUi((u) => {
      const patch = typeof p === 'function' ? p(u) : p;
      return patch ? { ...u, ...patch } : u;
    });
  }, []);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const toast = useCallback(
    (msg: string, tone: 'ok' | 'info' = 'info', action?: { label: string; fn: () => void }) => {
      clearTimeout(toastTimer.current);
      const id = Date.now();
      set({ toast: { msg, tone, action, id, show: true } });
      toastTimer.current = setTimeout(() => set((u) => (u.toast?.id === id ? { toast: { ...u.toast, show: false } } : null)), action ? 4500 : 2600);
    },
    [set],
  );
  const notify = useCallback<Notify>((tone, text) => toast(text, tone === 'ok' ? 'ok' : 'info'), [toast]);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);

  // ------------------------------------------------------------ staff, printing, dialogs
  const staff = useStaff(gateway, notify);
  const staffRequired = !!gateway?.operator.required;
  const pinLength = gateway?.operator.pinLength ?? 4;
  const operator = staff.current;
  const { jobs, refresh: refreshJobs } = usePrintJobs();
  const printAlerts = gateway?.printers?.alerts ?? [];
  const printAttention = attentionCount(jobs) + printAlerts.length;
  const [panelOpen, setPanelOpen] = useState(false);
  const [gatewayDialog, setGatewayDialog] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [pin, setPin] = useState<PinAsk | null>(null);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [checkout, setCheckout] = useState<{ order: SharedOrder; origin: HTMLElement | null } | null>(null);
  const checkoutOrder = checkout ? (gateway?.orders.find((o) => o.id === checkout.order.id) ?? checkout.order) : null;
  const [stations, setStations] = useState<ReadonlyMap<string, string>>(new Map());
  const loadStations = useCallback(() => {
    call('print.destinations.list', {})
      .then((list: PrintDestination[]) => setStations(new Map(list.filter((d) => d.kind === 'station').map((d) => [d.id, d.name]))))
      .catch(() => undefined);
  }, []);
  useEffect(loadStations, [loadStations]);

  const can = useCallback(
    (perm: StaffPermission) => !staffRequired || hasPermission(operator, perm) || grants.some((g) => g.perm === perm && g.until > Date.now()),
    [staffRequired, operator, grants],
  );
  useEffect(() => setGrants([]), [operator?.id]);

  // Live catalog and gateway notices (unchanged behaviour of Phase 2.2B / 1.3).
  const seenCatalog = useRef<number | null | undefined>(undefined);
  const catalogRevision = gateway ? gateway.catalogRevision : undefined;
  useEffect(() => {
    if (catalogRevision === undefined || !catalogChanged(seenCatalog.current, catalogRevision)) return;
    const first = seenCatalog.current === undefined;
    seenCatalog.current = catalogRevision;
    call('products.list', {})
      .then((list) => {
        setProducts(list);
        if (!first) toast('Carte mise à jour depuis le cloud', 'ok');
      })
      .catch((e: unknown) => logToHost('warn', 'Product reload failed', errMsg(e)));
  }, [catalogRevision, toast]);
  const lastNotice = useRef(0);
  useEffect(() => {
    const fresh = gateway?.notices.filter((n) => n.id > lastNotice.current) ?? [];
    if (fresh.length === 0) return;
    lastNotice.current = Math.max(...fresh.map((n) => n.id));
    notify(fresh[fresh.length - 1]!.tone, fresh[fresh.length - 1]!.message);
  }, [gateway?.notices, notify]);

  // ------------------------------------------------------------ the till's ticket
  const [till, setTillState] = useState<Till>(() => emptyTill());
  const tillRef = useRef(till);
  const [tillLoaded, setTillLoaded] = useState(false);
  const [persisted, setPersisted] = useState<Till | null>(null);
  const setTill = useCallback((t: Till | ((t: Till) => Till | null)) => {
    const next = typeof t === 'function' ? t(tillRef.current) : t;
    if (!next || next === tillRef.current) return;
    tillRef.current = next;
    setTillState(next);
  }, []);
  useEffect(() => {
    call('till.state.load', {})
      .then((r) => {
        const t = parseTill(r.json);
        if (t) setTill(t);
      })
      .catch(() => undefined)
      .finally(() => setTillLoaded(true));
  }, [setTill]);
  // Persist every change locally (debounced): the ticket survives a restart and a gateway outage.
  useEffect(() => {
    if (!tillLoaded) return;
    const h = setTimeout(() => {
      const t = tillRef.current;
      const empty = !t.orderId && !t.lines.length && !t.tableId;
      call('till.state.save', { json: empty ? null : JSON.stringify(t) })
        .then(() => setPersisted(t))
        .catch(() => undefined);
    }, 300);
    return () => clearTimeout(h);
  }, [till, tillLoaded]);

  const locked = staff.locked;
  const guard = useCallback(
    (needGateway = true): boolean => {
      if (locked) {
        toast('Caisse verrouillée · identifiez-vous avec votre code PIN');
        return false;
      }
      if (needGateway && !canMutate(gwRef.current?.status ?? null)) {
        toast('Passerelle indisponible · réessayez dans un instant');
        return false;
      }
      return true;
    },
    [locked, toast],
  );

  /** Saves are serialized; a save adopts the gateway's order and keeps the edits made meanwhile. */
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const failedTill = useRef<Till | null>(null);
  const saveTill = useCallback(
    (send: boolean, token: string | null = null): Promise<SharedOrder | null> => {
      const run = async (): Promise<SharedOrder | null> => {
        let attempt = 0;
        for (;;) {
          const t = tillRef.current;
          if (!t.orderId && !t.lines.length) return null;
          if (!send && !t.dirty && t.orderId) return gwRef.current?.orders.find((o) => o.id === t.orderId) ?? null;
          const req = saveRequest(t, send, token);
          try {
            const r: OperationResult = await call('order.save', { operationId: newOperationId(), ...req });
            const cur = tillRef.current;
            const next = cur === t ? tillFromOrder(r.order) : rebase({ ...cur, base: Object.fromEntries(req.lines.map((l) => [l.productId, l.quantity])) }, r.order);
            if (r.order.status === 'discarded') setTill(emptyTill());
            else setTill({ ...next, openedAt: r.order.createdAt });
            failedTill.current = null;
            return r.order;
          } catch (e) {
            const code = errCode(e);
            const latest = t.orderId ? gwRef.current?.orders.find((o) => o.id === t.orderId) : undefined;
            if (code === 'version_conflict' && latest && attempt++ < 2) {
              if (!isActive(latest)) {
                setTill(emptyTill());
                toast(`La commande n° ${pad(latest.number)} a été clôturée sur un autre poste`);
                return null;
              }
              setTill(rebase(tillRef.current, latest));
              continue;
            }
            failedTill.current = tillRef.current;
            throw e;
          }
        }
      };
      const p = saveChain.current.then(run, run);
      saveChain.current = p.catch(() => undefined);
      return p;
    },
    [setTill, toast],
  );

  // Autosave to the gateway (other tills see the ticket, the table shows as occupied).
  useEffect(() => {
    if (!till.dirty || !connected || locked || failedTill.current === till) return;
    if (!till.orderId && !till.lines.length) return;
    if (till.mode === 'dine_in' && !till.tableId && !till.orderId) return; // a table is chosen first
    const h = setTimeout(() => {
      saveTill(false).catch((e: unknown) => toast(errMsg(e)));
    }, 1200);
    return () => clearTimeout(h);
  }, [till, connected, locked, saveTill, toast]);

  // Adopt the gateway's changes to this ticket (another till, a payment, a merge, a cancellation).
  useEffect(() => {
    const t = tillRef.current;
    if (!t.orderId || !gateway) return;
    const o = gateway.orders.find((x) => x.id === t.orderId);
    if (!o) return;
    if (o.status === 'merged' && o.mergedIntoId) {
      const target = gateway.orders.find((x) => x.id === o.mergedIntoId);
      setTill(target && isActive(target) ? tillFromOrder(target) : emptyTill());
      return;
    }
    if (!isActive(o)) {
      setTill(emptyTill());
      if (!checkout && o.status !== 'paid') toast(`Commande n° ${pad(o.number)} ${o.status === 'cancelled' ? 'annulée' : 'clôturée'}`);
      return;
    }
    if (!t.dirty && o.version !== t.version) setTill(tillFromOrder(o));
  }, [gateway, setTill, toast, checkout]);

  // ------------------------------------------------------------ floor plan & history
  const plan = useMemo(() => toPlan(gateway?.floor), [gateway?.floor]);
  const planRef = useRef(plan);
  planRef.current = plan;
  const [history, setHistory] = useState<{ paid: SharedOrder[]; cancelled: SharedOrder[]; more: boolean }>({ paid: [], cancelled: [], more: false });
  const historySeq = useRef(0);
  const loadHistory = useCallback(() => {
    const u = uiRef.current;
    const range =
      u.odDate === 'today'
        ? { from: dayStart(0), to: null }
        : u.odDate === 'yesterday'
          ? { from: dayStart(-1), to: dayStart(0) }
          : u.odDate === 'week'
            ? { from: dayStart(-6), to: null }
            : { from: null, to: null };
    const q = u.odQ.trim() || null;
    const mode = u.odType === 'all' ? null : u.odType;
    const seq = ++historySeq.current;
    const ask = (status: string) =>
      call('order.history', { q, status, mode, from: range.from?.toISOString() ?? null, to: range.to?.toISOString() ?? null, limit: 100, before: null });
    Promise.all([ask('paid'), ask('cancelled')])
      .then(([p, c]) => {
        if (seq === historySeq.current) setHistory({ paid: p.orders, cancelled: c.orders, more: p.more || c.more });
      })
      .catch(() => undefined);
  }, []);
  const inOrders = ui.view === 'orders' && !ui.menuOpen;
  const liveOrders = gateway?.orders; // any change (payment, cancellation, refund on any till) refreshes the history
  useEffect(() => {
    if (!inOrders) return;
    const h = setTimeout(loadHistory, 250);
    return () => clearTimeout(h);
  }, [inOrders, ui.odDate, ui.odQ, ui.odType, liveOrders, loadHistory]);

  // ------------------------------------------------------------ refs & measurements
  const refs: PosRefs = {
    stageRef: useRef<HTMLDivElement>(null),
    gridRef: useRef<HTMLDivElement>(null),
    gridScrollRef: useRef<HTMLDivElement>(null),
    dockRef: useRef<HTMLElement>(null),
    listRef: useRef<HTMLDivElement>(null),
    totalRef: useRef<HTMLSpanElement>(null),
    payBtnRef: useRef<HTMLButtonElement>(null),
    floorRef: useRef<HTMLDivElement>(null),
    flRef: useRef<HTMLElement>(null),
    flBoxRef: useRef<HTMLDivElement>(null),
    flPlanRef: useRef<HTMLDivElement>(null),
    flGhostRef: useRef<HTMLSpanElement>(null),
    flDrRef: useRef<HTMLElement>(null),
    flInsRef: useRef<HTMLDivElement>(null),
    flCfRef: useRef<HTMLDivElement>(null),
    odRef: useRef<HTMLElement>(null),
    odListRef: useRef<HTMLDivElement>(null),
    odDrRef: useRef<HTMLElement>(null),
    odBodyRef: useRef<HTMLDivElement>(null),
    odRpRef: useRef<HTMLDivElement>(null),
    odCxRef: useRef<HTMLDivElement>(null),
    menuRef: useRef<HTMLElement>(null),
    phRef: useRef<HTMLElement>(null),
  };
  const [mainW, setMainW] = useState(938);
  useEffect(() => {
    const grid = refs.gridScrollRef.current;
    const box = refs.flBoxRef.current;
    const ro = new ResizeObserver(() => {
      if (grid) setMainW(Math.round(grid.clientWidth));
      if (box) set((u) => (u.flBox?.w === box.clientWidth && u.flBox?.h === box.clientHeight ? null : { flBox: { w: box.clientWidth, h: box.clientHeight } }));
    });
    if (grid) ro.observe(grid);
    if (box) ro.observe(box);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rectIn = (el: Element) => {
    const s = refs.stageRef.current!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
  };
  /** The design's add-to-ticket flight (a dot from the tile to the total). */
  const fly = (el: HTMLElement) => {
    const stage = refs.stageRef.current;
    const tgt = refs.totalRef.current;
    if (!stage || !tgt || typeof el.animate !== 'function') return;
    const a = rectIn(el);
    const b = rectIn(tgt);
    const x0 = a.x + a.w / 2 - 9;
    const y0 = a.y + a.h / 2 - 9;
    const x1 = b.x + b.w - 30;
    const y1 = b.y + b.h / 2 - 9;
    const lift = Math.min(y0, y1) - 80;
    const outer = document.createElement('div');
    const dot = document.createElement('div');
    outer.style.cssText = 'position:absolute;left:0;top:0;z-index:70;pointer-events:none;';
    dot.style.cssText = 'width:18px;height:18px;border-radius:50%;background:var(--accent);box-shadow:0 8px 16px -6px rgba(60,30,10,.5)';
    outer.appendChild(dot);
    stage.appendChild(outer);
    outer.animate([{ transform: `translateX(${x0}px)` }, { transform: `translateX(${x1}px)` }], { duration: 540, easing: 'cubic-bezier(.35,0,.6,1)', fill: 'forwards' });
    dot.animate(
      [
        { transform: `translateY(${y0}px) scale(.3)`, opacity: 0, easing: 'cubic-bezier(.2,.7,.35,1)' },
        { transform: `translateY(${lift}px) scale(1)`, opacity: 1, offset: 0.42, easing: 'cubic-bezier(.6,0,.85,.55)' },
        { transform: `translateY(${y1}px) scale(.45)`, opacity: 0.85 },
      ],
      { duration: 540, fill: 'forwards' },
    ).onfinish = () => outer.remove();
  };
  const shake = (el: Element | null | undefined) => {
    if (el && typeof (el as HTMLElement).animate === 'function')
      (el as HTMLElement).animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(0)' }],
        { duration: 320, easing: 'ease-out' },
      );
  };

  // ------------------------------------------------------------ PIN helpers
  const askPin = useCallback(
    (title: string, perm: StaffPermission, orderId: string | null, then: (token: string, approver: string) => Promise<void> | void, reason?: string) => {
      setPin({
        title,
        head: perm === 'orders.cancel' ? 'Code PIN' : 'Code PIN du responsable',
        reason: reason ?? 'Cette action demande une autorisation. Un responsable autorisé peut valider avec son code PIN.',
        onSubmit: async (code) => {
          try {
            const approval = await call('operator.authorize', { pin: code, action: perm, orderId });
            setTimeout(() => void then(approval.token, approval.approverName), 380);
            return { ok: true, message: `Autorisé · ${firstName(approval.approverName)}` };
          } catch (e) {
            return pinFailure(e);
          }
        },
      });
    },
    [],
  );

  // ------------------------------------------------------------ Phase 2.4D: Paramètres › Imprimantes, customize sheet
  const catName = useCallback((p: Product) => cats.find((c) => c.id === p.category)?.name ?? p.category, [cats]);
  const ctl = useSettingsCtl({ printers: gateway?.printers ?? null, catalog, catName, tillRef, setTill, toast, shake, can, askPin, guard, errMsg });

  // ------------------------------------------------------------ checkout
  const openCheckoutFor = useCallback(
    async (order: SharedOrder, origin: HTMLElement | null) => {
      try {
        const current = await call('cash.current', {});
        if (!current.session) {
          toast('Ouvrez la caisse de ce terminal avant d’encaisser (fond de caisse)');
          setRegisterOpen(true);
          return;
        }
      } catch {
        // Unknown (gateway unreachable): the checkout shows the gateway state, and the gateway decides.
      }
      setCheckout({ order, origin });
    },
    [toast],
  );

  const reprint = useCallback(
    async (order: SharedOrder, confirmDuplicate: boolean): Promise<void> => {
      try {
        await call('checkout.receipt', { orderId: order.id, confirmDuplicate });
        toast(confirmDuplicate ? 'Duplicata envoyé à l’imprimante' : 'Reçu envoyé à l’imprimante', 'ok');
        await refreshJobs();
      } catch (e) {
        if (isDuplicateConfirmationRequired(e)) return reprint(order, true);
        toast(errMsg(e));
      }
    },
    [toast, refreshJobs],
  );

  // ------------------------------------------------------------ floor editing
  const flToken = useRef<{ token: string; by: string } | null>(null);
  const editT = (id: string, fn: (t: PlanTable) => PlanTable) =>
    set((u) => (u.flDraft ? { flDraft: { ...u.flDraft, tables: u.flDraft.tables.map((t) => (t.id === id ? clampT(fn(t)) : t)) }, flSaved: false } : null));
  const enterEdit = () => set({ flMode: 'edit', flDraft: clone(planRef.current), flSel: null, flPick: null, flSaved: false, flLeave: false, flNum: null });
  const exitEdit = () => set({ flMode: 'service', flDraft: null, flSel: null, flLeave: false, flSaved: false, flNum: null, flConfirm: null });
  const validDraft = (d: Plan): string | null => {
    if (d.spaces.some((s) => !s.name.trim())) return 'Chaque espace doit avoir un nom';
    const nums = d.tables.map((t) => t.n);
    if (new Set(nums).size !== nums.length) return 'Deux tables portent le même numéro';
    return null;
  };
  const saveFloor = async (leave: boolean): Promise<void> => {
    const d = uiRef.current.flDraft;
    if (!d || !guard()) return;
    const bad = validDraft(d);
    if (bad) return toast(bad);
    const needApproval = staffRequired && !hasPermission(operator, 'reports');
    const doSave = async (token: string | null) => {
      try {
        const saved = await call('floor.save', { operationId: newOperationId(), expectedRevision: planRef.current.revision, ...fromPlan(d), approvalToken: token });
        flToken.current = null;
        const p = toPlan(saved);
        if (leave) exitEdit();
        else set({ flDraft: clone(p), flSaved: true, flLeave: false });
        toast('Plan de salle enregistré · visible sur toutes les caisses', 'ok');
      } catch (e) {
        const code = errCode(e);
        flToken.current = null;
        if (code === 'floor_conflict' || code === 'version_conflict') toast('Le plan a été modifié sur un autre poste · vos changements restent à enregistrer à nouveau');
        else if (code === 'approval_invalid' || code === 'approval_required' || code === 'forbidden') {
          askPin('Enregistrer le plan de salle', 'reports', null, (tk) => doSave(tk));
        } else toast(errMsg(e));
      }
    };
    if (!needApproval) return doSave(null);
    if (flToken.current) return doSave(flToken.current.token);
    askPin('Enregistrer le plan de salle', 'reports', null, (tk) => doSave(tk));
  };

  // ------------------------------------------------------------ floor drag (edit mode)
  const vmRef = useRef<ReturnType<typeof buildPosVm> | null>(null);
  const drag = useRef<{ id: string; kind: 'move' | 'size'; x0: number; y0: number; t0: PlanTable; moved: boolean } | null>(null);
  const startDrag = (id: string, kind: 'move' | 'size', e: RPointerEvent<HTMLElement>) => {
    const u = uiRef.current;
    if (u.flMode !== 'edit' || !u.flDraft || u.flPick) return;
    const t0 = u.flDraft.tables.find((t) => t.id === id);
    if (!t0) return;
    e.stopPropagation();
    drag.current = { id, kind, x0: e.clientX, y0: e.clientY, t0, moved: false };
    const k = vmRef.current?.fl.k ?? 1;
    const move = (ev: PointerEvent) => {
      const g = drag.current;
      if (!g) return;
      const dx = (ev.clientX - g.x0) / k;
      const dy = (ev.clientY - g.y0) / k;
      if (!g.moved && Math.hypot(dx, dy) < 4) return;
      g.moved = true;
      if (g.kind === 'move') editT(id, (t) => ({ ...t, x: Math.round(g.t0.x + dx), y: Math.round(g.t0.y + dy) }));
      else {
        const F = FSH[g.t0.shape];
        const w = Math.max(F.min, Math.min(F.max, Math.round(g.t0.w + dx)));
        const h = g.t0.shape === 'rect' ? Math.max(F.min, Math.min(F.max, Math.round(g.t0.h + dy))) : w;
        editT(id, (t) => {
          const n = { ...t, w, h };
          return { ...n, cap: Math.min(t.cap, maxCap(n)) };
        });
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const g = drag.current;
      drag.current = null;
      if (!g) return;
      if (g.moved) {
        editT(id, (t) => (g.kind === 'move' ? { ...t, x: snap(t.x), y: snap(t.y) } : { ...t, w: snap(t.w), h: snap(t.h) }));
        suppressTap.current = Date.now() + 250;
      }
      set({ flSel: id, flNum: null });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const suppressTap = useRef(0);

  // ------------------------------------------------------------ actions
  const activeOcc = () => occupancy({ orders: gwRef.current?.orders ?? [], till: tillRef.current, catalog, operator });

  /** Puts another order (or a fresh one) on this till; the current ticket is saved first (it stays on its table). */
  const switchTo = async (next: Till): Promise<boolean> => {
    const t = tillRef.current;
    const st = tillState(t);
    if (st === 'unassigned' || st === 'other') {
      toast(`La commande n° ${pad(t.number)} est en cours · encaissez-la ou videz-la d’abord`);
      return false;
    }
    if (st === 'parkable' && (t.dirty || !t.orderId)) {
      if (!guard()) return false;
      try {
        await saveTill(false);
      } catch (e) {
        toast(errMsg(e));
        return false;
      }
    }
    setTill(next);
    return true;
  };

  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (e) {
      toast(errMsg(e));
      return undefined;
    }
  };

  /**
   * Phase 2.4D: takes back one unit already sent to preparation. The send carries the correction ("CORRECTION" ticket
   * at the station); it needs orders.cancel or a manager's PIN, and the branch staff configured (gateway rule).
   */
  const correctSent = (id: string) => {
    const t = tillRef.current;
    const l = t.lines.find((x) => x.productId === id);
    if (!l || !t.orderId || !guard()) return;
    if (!staffRequired) return toast('Retirer un article envoyé demande l’équipe de la branche (codes PIN) · configurez-la dans le tableau de bord');
    const go = (token: string | null) => {
      const next = correctLine(tillRef.current, id, Math.min(l.quantity, l.sent) - 1);
      if (!next) return;
      setTill(next);
      void run(async () => {
        try {
          await saveTill(true, token);
          toast(`Correction envoyée · ${l.name} −1`, 'ok');
          void refreshJobs();
        } catch (e) {
          const o = gwRef.current?.orders.find((x) => x.id === t.orderId);
          if (o) setTill(tillFromOrder(o));
          throw e;
        }
      });
    };
    if (hasPermission(operator, 'orders.cancel')) return go(null);
    askPin(`Retirer ${l.name}`, 'orders.cancel', t.orderId, (token) => go(token), 'Cet article est déjà parti en préparation : un bon de correction sera imprimé. Un responsable doit valider avec son code PIN.');
  };

  const a: PosActions = {
    set,
    toast,
    toggleTheme,
    networkTap: () => (connected && printAttention > 0 ? setPanelOpen(true) : setGatewayDialog(true)),
    switchOperator: () => staff.startSwitch(),
    lock: () => void staff.lock(),
    openMenu: () => set({ menuOpen: true }),
    toggleMenu: () => set((u) => ({ menuOpen: !u.menuOpen, menuPick: null })),
    revokeGrant: (perm) => setGrants((g) => g.filter((x) => x.perm !== perm)),
    openModule: (id, el) => {
      const m = MODS.find((x) => x.id === id);
      if (!m) return;
      const go = () => {
        set({ menuPick: id });
        if (id === 'cloture') {
          setRegisterOpen(true);
          return;
        }
        if (id === 'params') {
          // The printer registry lives on the gateway; a till without one keeps its local print queue panel (Phase 1.2).
          if (!connected) {
            set({ menuOpen: false });
            setPanelOpen(true);
            return;
          }
          set({ view: 'settings', menuOpen: false, odDrOpen: false, odScrim: false });
          setTimeout(ctl.animateIn, 0);
          return;
        }
        if (CLOUD_MODS.has(id)) return set({ view: 'ph', phMod: id, phVia: 'Tableau de bord du propriétaire', menuOpen: false });
        if (id === 'produits') return set({ view: 'stock', menuOpen: false, odDrOpen: false, odScrim: false }); // Phase 2.4G: Gestion des stocks
        set({ view: id === 'tables' ? 'floor' : id === 'commandes' ? 'orders' : 'order', menuOpen: false, odDrOpen: false, odScrim: false, flSel: null, flPick: null });
      };
      if (m.perm && !can(m.perm)) {
        shake(el);
        askPin(m.name, m.perm, null, (_t, by) => {
          setGrants((g) => [...g.filter((x) => x.perm !== m.perm), { perm: m.perm!, by, until: Date.now() + GRANT_MS }]);
          go();
        });
        return;
      }
      go();
    },

    // ---------------- order view
    tileTap: (p, el) => {
      if (ctl.suppressed() || !guard(false)) return;
      if (sub.guardSale()) return shake(el); // Phase 2.5: sales suspended (the gateway refuses them too)
      if (p.unavailable) {
        shake(el);
        return toast(`${p.name} · épuisé pour aujourd’hui`);
      }
      const l = tillRef.current.lines.find((x) => x.productId === p.id);
      // Phase 2.4G (design skTile): no sale beyond the branch stock when the oversell policy is on (the gateway checks too).
      const sk = stockTiles.get(p.id);
      if (sk?.tracked && gateway?.stock?.blockOversell !== false && (sk.out || sk.full)) {
        shake(el);
        return toast(sk.out ? `${p.name} · rupture de stock` : `${p.name} · plus que ${Math.max(0, sk.left + (l?.quantity ?? 0))} en stock, déjà dans la commande`);
      }
      if (l && l.quantity >= 99) {
        shake(el);
        return toast(`${p.name} · quantité maximale atteinte`);
      }
      setTill((t) => addProduct(t, p));
      fly(el);
    },
    bump: (id, d) => {
      if (!guard(false)) return;
      const n = bump(tillRef.current, id, d);
      if (!n) {
        if (d < 0) return toast('Article déjà envoyé en préparation', 'info', { label: 'Retirer 1', fn: () => correctSent(id) });
        return;
      }
      setTill(n);
    },
    tileDown: (p, el) => ctl.tileDown(p, el),
    tileUp: () => ctl.tileUp(),
    removeLine: (id) => {
      if (!guard(false)) return;
      const n = removeUnsent(tillRef.current, id);
      if (!n) return toast('Article déjà envoyé en préparation', 'info', { label: 'Retirer 1', fn: () => correctSent(id) });
      setTill(n);
      set({ expanded: null });
    },
    editLine: (id) => ctl.openSheet(id, refs.listRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`) ?? null, true),
    lineDown: () => undefined,
    setMode: (m) => {
      if (!guard(false)) return;
      setTill((t) => (t.mode === m ? null : { ...t, mode: m, dirty: true }));
      if (m === 'dine_in' && !tillRef.current.tableId) set({ tablesOpen: true });
      else set({ tablesOpen: false });
    },
    setCovers: (n) => setTill((t) => (n < 1 || n > MAX_COVERS ? null : { ...t, covers: n, dirty: true })),
    setCustomer: (v) => setTill((t) => ({ ...t, customerName: v, dirty: true })),
    pickTable: (tableId) => {
      if (!guard(false)) return;
      const t = tillRef.current;
      if (t.tableId === tableId && t.mode === 'dine_in') return set({ tablesOpen: false });
      const o = activeOcc().get(tableId);
      const tb = planRef.current.tables.find((x) => x.id === tableId);
      if (o && !o.cur) return toast(`Table ${tb?.n ?? ''} occupée · reprenez-la depuis Tables & Salle`);
      if (t.orderId && t.tableId && t.mode === 'dine_in') {
        // A saved order changes table through a transfer (the gateway moves the order and frees the old table).
        if (!guard()) return;
        void run(async () => {
          const saved = await saveTill(false);
          const cur = saved ?? gwRef.current?.orders.find((x) => x.id === t.orderId);
          if (!cur) return;
          const r = await call('order.transfer', { operationId: newOperationId(), orderId: cur.id, expectedVersion: cur.version, tableId });
          setTill(tillFromOrder(r.order));
          set({ tablesOpen: false });
          toast(`Commande transférée · table ${tb?.n ?? ''}`, 'ok');
        });
        return;
      }
      setTill({ ...t, mode: 'dine_in', tableId, dirty: true });
      set({ tablesOpen: false });
    },
    clearOrder: () => {
      if (!guard(false)) return;
      const t = tillRef.current;
      if (!t.lines.length && !t.orderId) return;
      if (t.lines.some((l) => l.sent > 0)) {
        setTill(clearUnsent(t));
        return toast('Articles non envoyés retirés · les articles envoyés restent sur la commande');
      }
      if (t.orderId) {
        if (!guard()) return;
        void run(async () => {
          const o = gwRef.current?.orders.find((x) => x.id === t.orderId);
          if (o && isActive(o)) await call('order.discard', { operationId: newOperationId(), orderId: o.id, expectedVersion: o.version });
          setTill(emptyTill());
          toast('Commande vidée', 'ok');
        });
        return;
      }
      setTill(emptyTill());
      toast('Commande vidée', 'info', { label: 'Annuler', fn: () => setTill({ ...t, dirty: true }) });
    },
    send: () => {
      const t = tillRef.current;
      if (!t.lines.length) return;
      if (!t.lines.some((l) => l.quantity > l.sent)) return toast('Tout est déjà parti en préparation');
      if (t.mode === 'dine_in' && !t.tableId) {
        set({ tablesOpen: true });
        return toast('Choisissez une table avant l’envoi en cuisine');
      }
      if (!guard()) return;
      const fresh = t.lines.reduce((s, l) => s + Math.max(0, l.quantity - l.sent), 0);
      void run(async () => {
        const o = await saveTill(true);
        if (!o) return;
        set({ sendFlash: true });
        setTimeout(() => set({ sendFlash: false }), 1600);
        toast(`Bon envoyé · ${fresh} article${fresh > 1 ? 's' : ''}`, 'ok');
        void refreshJobs();
      });
    },
    openCheckout: (el) => {
      const t = tillRef.current;
      if (!t.lines.length) return;
      if (t.mode === 'dine_in' && !t.tableId) {
        set({ tablesOpen: true });
        return toast('Choisissez une table pour cette commande');
      }
      if (!guard()) return;
      void run(async () => {
        const o = await saveTill(false);
        if (o) await openCheckoutFor(o, el);
      });
    },

    // ---------------- floor
    flTap: (id) => {
      if (Date.now() < suppressTap.current) return;
      const u = uiRef.current;
      if (u.flMode === 'edit') return set({ flSel: id, flNum: null });
      if (u.flPick) {
        const pk = u.flPick;
        if (id === pk.from) return set({ flPick: null, flSel: id });
        const o = activeOcc().get(id);
        if (pk.kind === 'transfer' && o) return toast('Choisissez une table libre');
        if (pk.kind === 'merge' && !o) return toast('Choisissez une table occupée');
        return set({ flConfirm: { kind: pk.kind, from: pk.from, to: id } });
      }
      set((x) => ({ flSel: x.flSel === id ? null : id, flCov: 2 }));
    },
    flDown: (id, e) => startDrag(id, 'move', e),
    flRzDown: (id, e) => startDrag(id, 'size', e),
    flNew: (id) => {
      if (!guard(false)) return;
      const t = tillRef.current;
      const cov = uiRef.current.flCov;
      if (tillState(t) === 'unassigned') {
        setTill({ ...t, tableId: id, covers: cov, dirty: true });
        set({ view: 'order', flSel: null });
        return;
      }
      void switchTo({ ...emptyTill(), mode: 'dine_in', tableId: id, covers: cov }).then((ok) => ok && set({ view: 'order', flSel: null }));
    },
    flResume: (id) => {
      const o = activeOcc().get(id);
      if (!o) return;
      if (o.cur) return set({ view: 'order', flSel: null });
      if (!o.order) return;
      void switchTo(tillFromOrder(o.order)).then((ok) => ok && set({ view: 'order', flSel: null }));
    },
    flBill: () => {
      const id = uiRef.current.flSel;
      const o = id ? activeOcc().get(id) : undefined;
      if (!o || !guard()) return;
      void run(async () => {
        const order = o.cur ? ((await saveTill(false)) ?? o.order) : o.order;
        if (!order) return toast('Enregistrez d’abord la commande');
        const r = await call('order.bill', { operationId: newOperationId(), orderId: order.id, expectedVersion: order.version, requested: !order.billRequestedAt });
        toast(r.order.billRequestedAt ? 'Addition demandée' : 'Demande d’addition retirée', 'ok');
      });
    },
    flStartPick: (kind) => {
      const id = uiRef.current.flSel;
      if (!id) return;
      set({ flPick: { kind, from: id }, flSel: null });
    },
    flConfirmYes: () => {
      const c = uiRef.current.flConfirm;
      if (!c) return;
      if (c.kind === 'delSpace') {
        set((u) => {
          if (!u.flDraft) return null;
          const spaces = u.flDraft.spaces.filter((s) => s.id !== c.space);
          return { flDraft: { ...u.flDraft, spaces, tables: u.flDraft.tables.filter((t) => t.space !== c.space) }, flZone: spaces[0]?.id ?? null, flConfirm: null, flSel: null };
        });
        return;
      }
      if (!guard()) return;
      const occ = activeOcc();
      const src = occ.get(c.from!);
      const dst = occ.get(c.to!);
      if (!src) return set({ flConfirm: null, flPick: null });
      void run(async () => {
        const srcOrder = src.cur ? ((await saveTill(false)) ?? src.order) : src.order;
        if (!srcOrder) {
          if (c.kind === 'transfer' && src.cur) setTill((t) => ({ ...t, tableId: c.to!, dirty: true }));
          return;
        }
        if (c.kind === 'transfer') {
          const r = await call('order.transfer', { operationId: newOperationId(), orderId: srcOrder.id, expectedVersion: srcOrder.version, tableId: c.to! });
          if (src.cur) setTill(tillFromOrder(r.order));
          toast(`Commande n° ${pad(r.order.number)} transférée`, 'ok');
        } else {
          const tgt = dst?.cur ? ((await saveTill(false)) ?? dst.order) : dst?.order;
          if (!tgt) return toast('La table de destination n’a pas de commande enregistrée');
          const r = await call('order.merge', { operationId: newOperationId(), orderId: srcOrder.id, expectedVersion: srcOrder.version, targetOrderId: tgt.id, targetExpectedVersion: tgt.version });
          if (src.cur || dst?.cur) setTill(tillFromOrder(r.order));
          toast(`Tables fusionnées · commande n° ${pad(r.order.number)}`, 'ok');
        }
      }).finally(() => set({ flConfirm: null, flPick: null, flSel: c.to ?? null }));
    },
    flToEdit: () => {
      const u = uiRef.current;
      if (u.flMode === 'edit') return;
      if (!guard()) return;
      if (!staffRequired || hasPermission(operator, 'reports')) return enterEdit();
      askPin(
        'Configurer le plan de salle',
        'reports',
        null,
        (token, by) => {
          flToken.current = { token, by };
          enterEdit();
        },
        'La configuration du plan demande la permission « Rapports ». Un responsable autorisé peut valider avec son code PIN.',
      );
    },
    flExitEdit: () => {
      const u = uiRef.current;
      if (u.flDraft && planDiff(planRef.current, u.flDraft) > 0) return set({ flLeave: true, flSel: null });
      exitEdit();
    },
    flSave: () => void saveFloor(false),
    flCancelDraft: () => set({ flDraft: clone(planRef.current), flSel: null, flNum: null, flSaved: false }),
    flDiscardLeave: () => exitEdit(),
    flSaveLeave: () => void saveFloor(true),
    flAddTable: (shape) => {
      const u = uiRef.current;
      const d = u.flDraft;
      if (!d) return;
      const space = d.spaces.some((s) => s.id === u.flZone) ? u.flZone! : d.spaces[0]!.id;
      const F = FSH[shape];
      const spot = freeSpot(d, space, F.w, F.h, null);
      const n = Math.max(0, ...d.tables.map((t) => t.n)) + 1;
      const t: PlanTable = { id: floorId('t'), n, space, shape, x: spot.x, y: spot.y, w: F.w, h: F.h, cap: F.cap };
      set({ flDraft: { ...d, tables: [...d.tables, t] }, flSel: t.id, flSaved: false });
      toast(`Table ${n} ajoutée`, 'ok');
    },
    flDup: (id) => {
      const d = uiRef.current.flDraft;
      const src = d?.tables.find((t) => t.id === id);
      if (!d || !src) return;
      const spot = freeSpot(d, src.space, src.w, src.h, { x: src.x, y: src.y });
      const n = Math.max(0, ...d.tables.map((t) => t.n)) + 1;
      const t: PlanTable = { ...src, id: floorId('t'), n, x: spot.x, y: spot.y };
      set({ flDraft: { ...d, tables: [...d.tables, t] }, flSel: t.id, flSaved: false });
    },
    flDel: (id) => {
      const d = uiRef.current.flDraft;
      if (!d) return;
      if (activeOcc().get(id)) return toast('Commande en cours · la table ne peut pas être supprimée');
      const t = d.tables.find((x) => x.id === id);
      set({ flDraft: { ...d, tables: d.tables.filter((x) => x.id !== id) }, flSel: null, flSaved: false });
      toast(`Table ${t?.n ?? ''} retirée du plan`, 'info', { label: 'Annuler', fn: () => set((u) => (u.flDraft && t ? { flDraft: { ...u.flDraft, tables: [...u.flDraft.tables, t] } } : null)) });
    },
    flEditT: editT,
    flSetShape: (id, shape) =>
      editT(id, (t) => {
        if (t.shape === shape) return t;
        const F = FSH[shape];
        const n = { ...t, shape, w: F.w, h: F.h };
        return { ...n, cap: Math.min(Math.max(t.cap, 1), maxCap(n)) };
      }),
    flResize: (id, dw, dh) =>
      editT(id, (t) => {
        const F = FSH[t.shape];
        const w = Math.max(F.min, Math.min(F.max, t.w + dw));
        const h = t.shape === 'rect' ? Math.max(F.min, Math.min(F.max, t.h + dh)) : w;
        const n = { ...t, w, h };
        return { ...n, cap: Math.min(t.cap, maxCap(n)) };
      }),
    flRotate: (id) => editT(id, (t) => (t.shape === 'rect' ? { ...t, w: t.h, h: t.w } : t)),
    flNudge: (id, dx, dy) => editT(id, (t) => ({ ...t, x: t.x + dx, y: t.y + dy })),
    flMoveSpace: (id, space) =>
      set((u) => {
        const d = u.flDraft;
        const t = d?.tables.find((x) => x.id === id);
        if (!d || !t || t.space === space) return null;
        const spot = freeSpot(d, space, t.w, t.h, null);
        return { flDraft: { ...d, tables: d.tables.map((x) => (x.id === id ? { ...x, space, ...spot } : x)) }, flZone: space, flSaved: false };
      }),
    flNumChange: (id, raw) => {
      const d = uiRef.current.flDraft;
      if (!d) return;
      const v = raw.replace(/\D/g, '').slice(0, 3);
      const n = Number(v);
      const err = !v || n < 1 ? 'Numéro requis' : d.tables.some((t) => t.id !== id && t.n === n) ? `La table ${n} existe déjà` : '';
      if (err) return set({ flNum: { id, v, err } });
      set({ flNum: null });
      editT(id, (t) => ({ ...t, n }));
    },
    flAddSpace: () => {
      const u = uiRef.current;
      if (u.flMode !== 'edit' || !u.flDraft) return toast('Passez en configuration pour ajouter un espace');
      const d = u.flDraft;
      if (d.spaces.length >= 8) return toast('8 espaces au maximum');
      const s = { id: floorId('s'), name: `Espace ${d.spaces.length + 1}` };
      set({ flDraft: { ...d, spaces: [...d.spaces, s] }, flZone: s.id, flSel: null, flSaved: false });
    },
    flSpaceName: (id, v) => set((u) => (u.flDraft ? { flDraft: { ...u.flDraft, spaces: u.flDraft.spaces.map((s) => (s.id === id ? { ...s, name: v } : s)) }, flSaved: false } : null)),
    flSpaceMove: (dir) =>
      set((u) => {
        const d = u.flDraft;
        if (!d) return null;
        const i = d.spaces.findIndex((s) => s.id === u.flZone);
        const at = i < 0 ? 0 : i;
        const j = at + dir;
        if (j < 0 || j >= d.spaces.length) return null;
        const spaces = d.spaces.slice();
        [spaces[at], spaces[j]] = [spaces[j]!, spaces[at]!];
        return { flDraft: { ...d, spaces }, flSaved: false };
      }),
    flSpaceDel: () => {
      const u = uiRef.current;
      const d = u.flDraft;
      if (!d) return;
      const sp = d.spaces.find((s) => s.id === u.flZone) ?? d.spaces[0]!;
      if (d.spaces.length < 2) return toast('Le plan doit garder au moins un espace');
      const occ = activeOcc();
      if (d.tables.some((t) => t.space === sp.id && occ.get(t.id))) return toast('Des tables de cet espace sont en service');
      set({ flConfirm: { kind: 'delSpace', space: sp.id } });
    },

    // ---------------- orders
    odOpen: (key) => set({ odSel: key, odDrOpen: true, odScrim: true, odPop: null }),
    odClose: () => set({ odDrOpen: false, odScrim: false }),
    odResume: (pay) => {
      const vm = vmRef.current;
      const key = uiRef.current.odSel;
      if (!vm || !key) return;
      const t = tillRef.current;
      const sel = key === 'cur' || key === t.orderId;
      const order = sel ? null : (gwRef.current?.orders.find((o) => o.id === key) ?? null);
      const after = () => {
        set({ view: 'order', odDrOpen: false, odScrim: false });
        if (pay) setTimeout(() => a.openCheckout(refs.payBtnRef.current), 120);
      };
      if (sel) return after();
      if (!order || !isActive(order)) return;
      void switchTo(tillFromOrder(order)).then((ok) => ok && after());
    },
    odSend: () => a.send(),
    odStep: () => {
      const key = uiRef.current.odSel;
      const o = key ? (gwRef.current?.orders.find((x) => x.id === key) ?? null) : null;
      if (!o || !isActive(o) || !guard()) return;
      const next = prepOf(o) === 'ready' ? 'served' : 'ready';
      void run(async () => {
        await call('prep.order', { operationId: newOperationId(), orderId: o.id, status: next });
        toast(next === 'ready' ? `Commande n° ${pad(o.number)} prête à servir` : `Commande n° ${pad(o.number)} servie`, 'ok');
      });
    },
    odPrint: (fromModal) => {
      const u = uiRef.current;
      const key = fromModal ? u.odRp : u.odSel;
      if (!key) return;
      const o = key === 'cur' ? null : ((gwRef.current?.orders.find((x) => x.id === key) ?? [...history.paid, ...history.cancelled].find((x) => x.id === key)) ?? null);
      if (!fromModal) return set({ odRp: key });
      if (!o) return set({ odRp: null });
      if (isActive(o)) {
        // Phase 2.4D: the provisional bill is printed on the ticket printer, then the table shows "addition demandée".
        if (!guard() || u.odPrint) return;
        set({ odPrint: true });
        void run(async () => {
          await call('print.bill', { orderId: o.id });
          const latest = gwRef.current?.orders.find((x) => x.id === o.id) ?? o;
          if (!latest.billRequestedAt)
            await call('order.bill', { operationId: newOperationId(), orderId: latest.id, expectedVersion: latest.version, requested: true });
          toast(`Addition n° ${pad(o.number)} imprimée`, 'ok');
        }).finally(() => set({ odPrint: false, odRp: null }));
        return;
      }
      if (o.status !== 'paid') return set({ odRp: null });
      set({ odPrint: true });
      void reprint(o, true).finally(() => set({ odPrint: false, odRp: null }));
    },
    odRefund: () => {
      const key = uiRef.current.odSel;
      const o = key ? (history.paid.find((x) => x.id === key) ?? gwRef.current?.orders.find((x) => x.id === key)) : undefined;
      if (!o || !guard()) return;
      staff.requestRefund(o); // the Phase 2.4A refund dialog: amount, method, reason and a PIN
    },
    odCancelYes: () => {
      const u = uiRef.current;
      const c = u.odCx;
      if (!c) return;
      if (!c.reason) return shake(refs.odCxRef.current?.querySelector('[data-reasons]') ?? refs.odCxRef.current);
      if (c.reason === 'Autre' && !c.note.trim()) return toast('Précisez le motif');
      const o = gwRef.current?.orders.find((x) => x.id === c.id) ?? null;
      if (!o || !isActive(o) || !guard()) return set({ odCx: null });
      const reason = c.note.trim() ? `${c.reason} · ${c.note.trim()}` : c.reason;
      const sent = o.lines.some((l) => (l.sentQuantity ?? 0) > 0);
      const own = !staffRequired || hasPermission(operator, 'orders.cancel');
      const doCancel = async (token: string | null) => {
        const latest = gwRef.current?.orders.find((x) => x.id === o.id) ?? o;
        await run(async () => {
          await call('shared.cancel', { operationId: newOperationId(), orderId: latest.id, expectedVersion: latest.version, reason, approvalToken: token });
          if (tillRef.current.orderId === latest.id) setTill(emptyTill());
          toast(`Commande n° ${pad(latest.number)} annulée`, 'ok');
        });
        set({ odCx: null, odDrOpen: false, odScrim: false });
      };
      if (staffRequired && (!own || sent)) {
        set({ odCx: null });
        askPin(`Annuler la commande n° ${pad(o.number)}`, 'orders.cancel', o.id, (token) => doCancel(token), sent ? 'Des articles ont déjà été envoyés en préparation : l’annulation demande un code PIN autorisé.' : undefined);
        return;
      }
      void doCancel(null);
    },
  };

  // ------------------------------------------------------------ keyboard (the design's shortcuts)
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const u = uiRef.current;
    if (pin || checkout || registerOpen || panelOpen || gatewayDialog || confirm || locked) return;
    if (e.key === 'Escape' && ctl.escape()) return;
    const typing = (e.target as HTMLElement | null)?.tagName === 'INPUT';
    if (e.key === 'Escape') {
      if (u.odCx) return set({ odCx: null });
      if (u.odRp) return set({ odRp: null });
      if (u.flConfirm) return set({ flConfirm: null });
      if (u.odPop) return set({ odPop: null });
      if (u.odDrOpen) return set({ odDrOpen: false, odScrim: false });
      if (u.flPick) return set({ flPick: null });
      if (u.flSel) return set({ flSel: null, flNum: null });
      if (u.searchOpen) return set({ searchOpen: false, search: '' });
      if (u.tablesOpen) return set({ tablesOpen: false });
      return set((x) => ({ menuOpen: !x.menuOpen }));
    }
    if (typing) return;
    if (u.menuOpen && /^[1-8]$/.test(e.key)) {
      const m = MODS[Number(e.key) - 1];
      if (m) a.openModule(m.id, null);
      return;
    }
    if (u.view === 'floor' && u.flMode === 'edit' && u.flSel && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const d = { ArrowUp: [0, -20], ArrowDown: [0, 20], ArrowLeft: [-20, 0], ArrowRight: [20, 0] }[e.key] as [number, number] | undefined;
      if (d) a.flNudge(u.flSel, d[0], d[1]);
      return;
    }
    if (u.view === 'order' && !u.menuOpen && u.searchOpen) {
      if (e.key === 'Backspace') set((x) => ({ search: x.search.slice(0, -1) }));
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) set((x) => ({ search: (x.search + e.key).slice(0, 24) }));
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // ------------------------------------------------------------ render
  // Phase 2.4G: per tracked product, what is left beyond the other orders' reservations and this ticket (design skTile).
  const stockTiles = useMemo(() => {
    const m = new Map<string, ReturnType<typeof stockTile>>();
    const own = till.orderId ? gateway?.orders.find((o) => o.id === till.orderId) : undefined;
    for (const x of gateway?.stock?.items ?? []) {
      if (x.tracked) m.set(x.productId, stockTile(x, till.lines.find((l) => l.productId === x.productId)?.quantity ?? 0, own?.lines.find((l) => l.productId === x.productId)?.quantity ?? 0));
    }
    return m;
  }, [gateway?.stock, gateway?.orders, till]);
  const qr = useQrOverlay(gateway?.qr, toast); // Phase 2.4F: customer QR requests (design notification + alert dialog)
  const sub = useSubscriptionOverlay(license, qr); // Phase 2.5: subscription states (pill, card, "Prise de commande suspendue")
  const stockCtl = useStockCtl({
    snapshot: gateway?.stock,
    cats,
    now,
    inView: ui.view === 'stock' && !ui.menuOpen,
    branchName: gateway?.status.branchName ?? '',
    operatorFirst: operator?.name.split(' ')[0] ?? '—',
    can,
    askPin,
    toast,
    shake,
    back: () => set({ menuOpen: true }),
  });
  const vm: PosVM = {
    ...sub.bindings,
    ...stockCtl,
    ...buildPosVm(
    {
      now,
      theme,
      products,
      catalog,
      cats,
      orders: gateway?.orders ?? [],
      history,
      plan,
      till,
      operator,
      staffRequired,
      connected,
      gwState: gateway?.status.state ?? 'not_configured',
      pending: gateway?.status.pendingOperations ?? 0,
      printAttention,
      bizName: gateway?.status.branchName ?? 'POS',
      termName: gateway?.status.terminalName ?? 'Caisse',
      branchName: gateway?.status.branchName ?? '',
      stations,
      mainW,
      grants,
      canEditFloor: true,
      stockTiles,
      license,
    },
    ui,
    a,
    refs,
    settingsVals(
      {
        printers: gateway?.printers ?? null,
        terminalId: gateway?.status.terminalId ?? null,
        branchName: gateway?.status.branchName ?? '',
        termName: gateway?.status.terminalName ?? 'Caisse',
        canManage: can('reports'),
        accessBy: grants.find((g) => g.perm === 'reports' && g.until > Date.now())?.by ?? null,
        catalog,
        catName,
      },
      { ...ctl.s, stOpen: ui.view === 'settings' && !ui.menuOpen },
      ctl.actions,
      ctl.refs,
      () => toast('Lecture seule pour votre rôle'),
    ),
  ),
  };
  vmRef.current = vm;
  const tillOrder = till.orderId ? (gateway?.orders.find((o) => o.id === till.orderId) ?? null) : null;
  const style = useMemo(() => <style>{PosViewCss}</style>, []);

  return (
    <div
      className="pos-design"
      style={{ position: 'fixed', inset: 0 }}
      data-testid="pos"
      data-view={ui.menuOpen ? 'menu' : ui.view}
      data-order={till.orderId ?? ''}
      data-order-no={till.number ?? ''}
      data-dirty={till.dirty ? '1' : '0'}
      data-save-status={persisted === till ? 'saved' : 'pending'}
      data-order-status={tillOrder?.status ?? ''}
      data-order-version={tillOrder?.version ?? ''}
      data-products={products.length}
      data-operator={operator?.name ?? ''}
      data-fl-mode={ui.flMode}
    >
      {style}
      <PosView vm={vm} />
      {gatewayDialog && (
        <GatewaySetupDialog
          status={gateway?.status ?? null}
          onClose={() => setGatewayDialog(false)}
          onEnrolled={(message) => {
            setGatewayDialog(false);
            toast(message, 'ok');
          }}
          onUnpaired={(message) => {
            setGatewayDialog(false);
            toast(message, 'ok');
            if (business) onUnpaired();
          }}
        />
      )}
      {panelOpen && (
        <PrintPanel
          products={products}
          jobs={jobs}
          refreshJobs={refreshJobs}
          requestConfirm={(request) => setConfirm({ ...request, onConfirm: () => (setConfirm(null), request.onConfirm()) })}
          notify={notify}
          onRoutingChanged={(productId, stationId) => setProducts((all) => all.map((p) => (p.id === productId ? { ...p, stationId } : p)))}
          onClose={() => {
            setPanelOpen(false);
            loadStations();
          }}
          alerts={printAlerts}
          stationName={(id) => stations.get(id) ?? id}
        />
      )}
      {confirm && <ConfirmDialog request={confirm} onCancel={() => setConfirm(null)} />}
      {checkout && checkoutOrder && (
        <Checkout
          order={checkoutOrder}
          origin={checkout.origin}
          operator={operator}
          staffRequired={staffRequired}
          pinLength={pinLength}
          connected={connected}
          terminalName={gateway?.status.terminalName ?? 'Caisse'}
          branchName={gateway?.status.branchName ?? ''}
          onClose={() => setCheckout(null)}
          onNewOrder={() => {
            setCheckout(null);
            if (tillRef.current.orderId === checkout.order.id) setTill(emptyTill());
            set({ view: 'order', menuOpen: false });
          }}
          onCashSessionRequired={() => {
            setCheckout(null);
            setRegisterOpen(true);
          }}
        />
      )}
      <Register
        open={registerOpen}
        snapshot={gateway}
        operator={operator}
        staffRequired={staffRequired}
        pinLength={pinLength}
        bizName={gateway?.status.branchName ?? 'POS'}
        onClose={() => setRegisterOpen(false)}
        onSwitchOperator={staff.startSwitch}
        onNetwork={() => setGatewayDialog(true)}
        onPrinted={() => void refreshJobs()}
      />
      {pin && (
        <PinDialog
          kicker="Autorisation requise"
          title={pin.title}
          reason={pin.reason}
          head={pin.head}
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
      {staff.layer}
      {business && businessLocked(gateway) && <BusinessLock snapshot={gateway} />}
    </div>
  );
}
