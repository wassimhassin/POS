import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, isHosted, logToHost } from './bridge/bridge';
import type { DraftOrder, Product, SetupState } from './bridge/contracts';
import { addProduct, type Cart, cartFromDraft, setQuantity, viewCart } from './cart/cart';
import { useDraftSync } from './cart/useDraftSync';
import { CartPanel } from './components/CartPanel';
import { FullScreenMessage } from './components/ErrorBoundary';
import { ProductCard } from './components/ProductCard';
import { SaveStatusBadge } from './components/SaveStatusBadge';
import { ConfirmDialog, type ConfirmRequest } from './components/ConfirmDialog';
import { attentionCount, isDuplicateConfirmationRequired } from './printing/jobs';
import { PrintPanel } from './printing/PrintPanel';
import { usePrintJobs } from './printing/usePrintJobs';
import { GatewayBadge } from './gateway/GatewayBadge';
import { GatewaySetupDialog } from './gateway/GatewaySetupDialog';
import { reportError, SharedOrdersPanel } from './gateway/SharedOrdersPanel';
import { canMutate, newOperationId } from './gateway/shared';
import { useGateway } from './gateway/useGateway';
import { OperatorChip } from './staff/OperatorChip';
import { useStaff } from './staff/StaffLayer';
import { Checkout } from './checkout/Checkout';
import type { SharedOrder } from './bridge/contracts';
import { catalogChanged } from './gateway/shared';
import { SetupWizard } from './setup/SetupWizard';
import { BusinessLock, businessLocked } from './setup/BusinessLock';
import { Register } from './register/Register';
import { useTheme } from './lib/theme';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'setup'; setup: SetupState }
  | { kind: 'ready'; products: Product[]; draft: DraftOrder | null; setup: SetupState };

export function App() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  const load = useCallback(() => {
    if (!isHosted()) {
      setState({ kind: 'error', message: "Ce prototype doit être lancé dans l'application Windows POS." });
      return;
    }
    setState({ kind: 'loading' });
    // Phase 2.3: a till installed by Setup.exe (business mode) runs the setup wizard until it is paired and set up.
    call('setup.state', {})
      .then(async (setup) => {
        if (setup.mode === 'business' && !setup.completed) {
          setState({ kind: 'setup', setup });
          return;
        }
        const [products, draft] = await Promise.all([call('products.list', {}), call('draft.load', {})]);
        setState({ kind: 'ready', products, draft, setup });
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e);
        logToHost('error', 'Initial load failed', message);
        setState({ kind: 'error', message });
      });
  }, []);

  useEffect(load, [load]);

  if (state.kind === 'loading') return <FullScreenMessage title="Chargement…" body="Lecture du catalogue local." />;
  if (state.kind === 'error')
    return <FullScreenMessage title="Impossible de charger le POS" body={state.message} action={{ label: 'Réessayer', onClick: load }} />;
  if (state.kind === 'setup') return <SetupWizard initial={state.setup} onDone={load} />;
  return <PosScreen products={state.products} initialDraft={state.draft} business={state.setup.mode === 'business'} onUnpaired={load} />;
}

/** Phase 2.4B: the approved Light/Dark switch (the design's moon/sun button), shared with the register screen. */
function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      data-testid="theme-toggle"
      aria-label={theme === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair'}
      className="pos-press-90"
      style={{ width: 46, height: 46, borderRadius: 23, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none', transition: 'transform 160ms ease' }}
    >
      {theme === 'light' ? (
        <span style={{ width: 18, height: 18, borderRadius: '50%', boxShadow: 'inset 5px -3px 0 0 var(--ink)', transform: 'rotate(-15deg)' }} />
      ) : (
        <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--ink)', boxShadow: '0 0 0 3px var(--sunken), 0 0 0 5px var(--ink)' }} />
      )}
    </button>
  );
}

type Notice = { tone: 'ok' | 'warning' | 'danger'; text: string } | null;

const NOTICE_TONE = { ok: 'bg-success', warning: 'bg-warning', danger: 'bg-danger' } as const;

function PosScreen({
  products: initialProducts,
  initialDraft,
  business,
  onUnpaired,
}: {
  products: Product[];
  initialDraft: DraftOrder | null;
  business: boolean;
  onUnpaired: () => void;
}) {
  const [products, setProducts] = useState(initialProducts);
  const catalog = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const [cart, setCart] = useState<Cart>(() => cartFromDraft(initialDraft, catalog));
  const sync = useDraftSync(initialDraft?.id ?? null);
  const { schedule } = sync;
  const view = useMemo(() => viewCart(cart, catalog), [cart, catalog]);
  const quantities = useMemo(() => new Map(cart.map((l) => [l.productId, l.quantity])), [cart]);
  const currency = products[0]?.currency ?? 'TND';

  // Persist every cart change (but not the restored initial cart). Reference check keeps this
  // idempotent under StrictMode's double effect invocation.
  const persistedCart = useRef(cart);
  useEffect(() => {
    if (cart === persistedCart.current) return;
    persistedCart.current = cart;
    schedule(cart);
  }, [cart, schedule]);

  // Functional updates: rapid taps never act on a stale cart.
  const onAdd = useCallback((id: string) => setCart((c) => addProduct(c, id)), []);
  const onDecrement = useCallback(
    (id: string) => setCart((c) => setQuantity(c, id, (c.find((l) => l.productId === id)?.quantity ?? 0) - 1)),
    [],
  );
  const onClear = useCallback(() => setCart([]), []);

  // --- Printing ---
  const { jobs, refresh: refreshJobs } = usePrintJobs();
  const attention = attentionCount(jobs);
  const [panelOpen, setPanelOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const notify = useCallback((tone: 'ok' | 'warning' | 'danger', text: string) => setNotice({ tone, text }), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 7_000);
    return () => clearTimeout(timer);
  }, [notice]);

  // --- Shared orders through the branch gateway (Phase 1.3) ---
  const { snapshot: gateway } = useGateway();
  const [mode, setMode] = useState<'local' | 'shared'>('local');
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [gatewayDialog, setGatewayDialog] = useState(false);
  const sharedOrder = gateway?.orders.find((o) => o.id === sharedId) ?? null;
  // Phase 2.4A: the checkout of a shared order (the live order from the gateway snapshot).
  const [checkout, setCheckout] = useState<{ order: SharedOrder; origin: HTMLElement | null } | null>(null);
  const checkoutOrder = checkout ? (gateway?.orders.find((o) => o.id === checkout.order.id) ?? checkout.order) : null;

  // Phase 2.2C: staff PIN (lock screen, operator, cancellation approval).
  const staff = useStaff(gateway, notify);

  // Phase 2.4B: the cash register screen (opening, movements, blind count, closing). No sale without an open session.
  const [registerOpen, setRegisterOpen] = useState(false);
  const openCheckout = useCallback(
    async (order: SharedOrder, origin: HTMLElement | null) => {
      if (staff.locked) return notify('warning', 'Caisse verrouillée : identifiez-vous avec votre code PIN.');
      try {
        const current = await call('cash.current', {});
        if (!current.session) {
          notify('warning', "Ouvrez la caisse de ce terminal avant d'encaisser (fond de caisse).");
          setRegisterOpen(true);
          return;
        }
      } catch {
        // Unknown (gateway unreachable): the checkout shows the gateway state, and the gateway decides.
      }
      setCheckout({ order, origin });
    },
    [staff.locked, notify],
  );

  // Live product grid: a cloud catalog applied on this till (pushed by the gateway) reloads the products.
  const seenCatalog = useRef<number | null | undefined>(undefined);
  const catalogRevision = gateway ? gateway.catalogRevision : undefined;
  useEffect(() => {
    if (catalogRevision === undefined || !catalogChanged(seenCatalog.current, catalogRevision)) return;
    const first = seenCatalog.current === undefined;
    seenCatalog.current = catalogRevision;
    call('products.list', {})
      .then((list) => {
        setProducts(list);
        if (!first) notify('ok', 'Carte mise à jour depuis le cloud.');
      })
      .catch((e: unknown) => logToHost('warn', 'Product reload failed', e instanceof Error ? e.message : String(e)));
  }, [catalogRevision, notify]);

  // Outcomes of operations interrupted by a disconnection, reported once.
  const lastNotice = useRef(0);
  useEffect(() => {
    const fresh = gateway?.notices.filter((n) => n.id > lastNotice.current) ?? [];
    if (fresh.length === 0) return;
    lastNotice.current = Math.max(...fresh.map((n) => n.id));
    const latest = fresh[fresh.length - 1]!;
    notify(latest.tone, latest.message);
  }, [gateway?.notices, notify]);

  const addShared = useCallback(
    (productId: string) => {
      if (!canMutate(gateway?.status ?? null)) {
        notify('danger', 'Passerelle indisponible : les commandes partagées sont bloquées.');
        return;
      }
      if (staff.locked) {
        notify('warning', 'Caisse verrouillée : identifiez-vous avec votre code PIN.');
        return;
      }
      if (!sharedOrder || sharedOrder.status !== 'open') {
        notify('warning', 'Sélectionnez ou créez une commande partagée ouverte.');
        return;
      }
      call('shared.addItem', { operationId: newOperationId(), orderId: sharedOrder.id, productId, quantity: 1 }).catch((e: unknown) =>
        reportError(e, notify),
      );
    },
    [gateway?.status, sharedOrder, notify, staff.locked],
  );

  const displayedQuantities = useMemo(
    () => (mode === 'shared' ? new Map(sharedOrder?.lines.map((l) => [l.productId, l.quantity]) ?? []) : quantities),
    [mode, sharedOrder, quantities],
  );

  const canPrint = sync.status === 'saved' && sync.savedOrderId !== null && cart.length > 0;

  const print = useCallback(
    async (command: 'print.receipt' | 'print.tickets', confirmDuplicate: boolean) => {
      const orderId = sync.savedOrderId;
      if (!orderId) return;
      const what = command === 'print.receipt' ? 'Ticket client' : 'Bons de préparation';
      try {
        const result = await call(command, { orderId, confirmDuplicate });
        const unrouted = result.unroutedItems.length > 0 ? ` Non routés : ${result.unroutedItems.join(', ')}.` : '';
        notify(unrouted ? 'warning' : 'ok', `${what} : ${result.jobs.length} ticket(s) ajouté(s) à la file d'impression.${unrouted}`);
        await refreshJobs();
      } catch (e) {
        if (isDuplicateConfirmationRequired(e)) {
          setConfirm({
            title: 'Risque de doublon',
            body: `${what} de cette commande ont déjà été envoyés à l'impression. Imprimer à nouveau produira des tickets marqués DUPLICATA / RÉIMPRESSION${
              command === 'print.tickets' ? ' : la cuisine et le bar ne doivent pas préparer deux fois' : ''
            }.`,
            confirmLabel: 'Imprimer un duplicata',
            onConfirm: () => {
              setConfirm(null);
              void print(command, true);
            },
          });
          return;
        }
        notify('danger', e instanceof Error ? e.message : String(e));
      }
    },
    [sync.savedOrderId, notify, refreshJobs],
  );

  // Phase 2.4A: reprint of a settled order's receipt (a second copy is a DUPLICATA, confirmed first).
  const reprintReceipt = useCallback(
    async (order: SharedOrder, confirmDuplicate: boolean): Promise<void> => {
      try {
        await call('checkout.receipt', { orderId: order.id, confirmDuplicate });
        notify('ok', `Reçu de la commande n°${order.number} ajouté à la file d'impression.`);
        await refreshJobs();
      } catch (e) {
        if (isDuplicateConfirmationRequired(e)) {
          setConfirm({
            title: 'Réimprimer le reçu',
            body: 'Ce reçu a déjà été imprimé. La nouvelle copie sera marquée DUPLICATA.',
            confirmLabel: 'Imprimer un duplicata',
            onConfirm: () => {
              setConfirm(null);
              void reprintReceipt(order, true);
            },
          });
          return;
        }
        notify('danger', e instanceof Error ? e.message : String(e));
      }
    },
    [notify, refreshJobs],
  );

  const requestConfirm = useCallback(
    (request: ConfirmRequest) =>
      setConfirm({
        ...request,
        onConfirm: () => {
          setConfirm(null);
          request.onConfirm();
        },
      }),
    [],
  );

  const onRoutingChanged = useCallback(
    (productId: string, stationId: string | null) =>
      setProducts((all) => all.map((p) => (p.id === productId ? { ...p, stationId } : p))),
    [],
  );

  return (
    <div className="flex h-full flex-col" data-save-status={sync.status}>
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-line bg-panel px-4 xl:px-6">
        <div className="flex min-w-0 items-center gap-3 xl:gap-4">
          <span className="text-xl font-bold text-brand">POS</span>
          <div className="flex gap-1 rounded-xl bg-surface p-1" role="group" aria-label="Mode de vente">
            {(
              [
                ['local', 'Vente directe'],
                ['shared', 'Commandes partagées'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                data-testid={`mode-${m}`}
                className={`h-10 rounded-lg px-4 text-sm font-semibold ${mode === m ? 'bg-brand text-white' : 'text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="pos-design flex shrink-0 items-center gap-2 xl:gap-4" style={{ background: 'transparent' }}>
          <button
            type="button"
            onClick={() => setRegisterOpen(true)}
            data-testid="open-register"
            aria-label="Caisse"
            className="pos-press-97"
            style={{ height: 46, padding: '0 16px', borderRadius: 23, background: 'var(--sunken)', color: 'var(--ink)', fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
              <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
            </svg>
            <span className="hidden xl:inline">Caisse</span>
          </button>
          <ThemeToggle />
          {staff.current && <OperatorChip operator={staff.current} onSwitch={staff.startSwitch} onLock={() => void staff.lock()} />}
          <GatewayBadge status={gateway?.status ?? null} onClick={() => setGatewayDialog(true)} />
          {mode === 'local' && <SaveStatusBadge status={sync.status} onRetry={sync.retry} />}
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            data-testid="open-print-panel"
            className={`flex h-11 items-center gap-2 rounded-xl px-4 font-semibold ${
              attention > 0 ? 'bg-danger text-white' : 'border border-line bg-surface'
            }`}
          >
            Impression
            {attention > 0 && (
              <span className="rounded-full bg-white px-2 text-sm text-danger" aria-label={`${attention} travaux à vérifier`}>
                {attention} à vérifier
              </span>
            )}
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-y-auto p-6" aria-label="Produits">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4" data-testid="product-grid">
            {products.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                quantityInCart={displayedQuantities.get(p.id) ?? 0}
                onAdd={mode === 'shared' ? addShared : onAdd}
              />
            ))}
          </div>
        </main>
        {mode === 'shared' ? (
          <SharedOrdersPanel
            snapshot={gateway}
            selectedId={sharedId}
            onSelect={setSharedId}
            notify={notify}
            onCancel={staff.requestCancel}
            onCheckout={(order, origin) => void openCheckout(order, origin)}
            onRefund={staff.requestRefund}
            onReprint={(order) => void reprintReceipt(order, false)}
          />
        ) : (
          <CartPanel
            view={view}
            currency={currency}
            onIncrement={onAdd}
            onDecrement={onDecrement}
            onClear={onClear}
            canPrint={canPrint}
            onPrintReceipt={() => void print('print.receipt', false)}
            onPrintTickets={() => void print('print.tickets', false)}
          />
        )}
      </div>
      {gatewayDialog && (
        <GatewaySetupDialog
          status={gateway?.status ?? null}
          onClose={() => setGatewayDialog(false)}
          onEnrolled={(message) => {
            setGatewayDialog(false);
            notify('ok', message);
          }}
          onUnpaired={(message) => {
            setGatewayDialog(false);
            notify('ok', message);
            if (business) onUnpaired(); // back to the setup wizard
          }}
        />
      )}

      {notice && (
        <div
          role="status"
          data-testid="notice"
          className={`fixed bottom-6 left-6 z-30 max-w-xl rounded-xl px-5 py-4 font-semibold text-white shadow-lg ${NOTICE_TONE[notice.tone]}`}
        >
          {notice.text}
        </div>
      )}
      {panelOpen && (
        <PrintPanel
          products={products}
          jobs={jobs}
          refreshJobs={refreshJobs}
          requestConfirm={requestConfirm}
          notify={notify}
          onRoutingChanged={onRoutingChanged}
          onClose={() => setPanelOpen(false)}
        />
      )}
      {confirm && <ConfirmDialog request={confirm} onCancel={() => setConfirm(null)} />}
      {checkout && checkoutOrder && (
        <Checkout
          order={checkoutOrder}
          origin={checkout.origin}
          operator={staff.current}
          staffRequired={!!gateway?.operator.required}
          pinLength={gateway?.operator.pinLength ?? 4}
          connected={canMutate(gateway?.status ?? null)}
          terminalName={gateway?.status.terminalName ?? 'Caisse'}
          branchName={gateway?.status.branchName ?? ''}
          onClose={() => setCheckout(null)}
          onNewOrder={() => {
            setCheckout(null);
            setSharedId(null);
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
        operator={staff.current}
        staffRequired={!!gateway?.operator.required}
        pinLength={gateway?.operator.pinLength ?? 4}
        bizName={gateway?.status.branchName ?? 'POS'}
        onClose={() => setRegisterOpen(false)}
        onSwitchOperator={staff.startSwitch}
        onNetwork={() => setGatewayDialog(true)}
        onPrinted={() => void refreshJobs()}
      />
      {staff.layer}
      {business && businessLocked(gateway) && <BusinessLock snapshot={gateway} />}
    </div>
  );
}
