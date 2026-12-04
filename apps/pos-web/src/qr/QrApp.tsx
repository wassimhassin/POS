import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Product } from '../bridge/contracts';
import { fmt } from '../checkout/checkoutMath';
import { useTheme } from '../lib/theme';
import { categories, plural, searchProducts } from '../pos/posModel';
import { Empty, IC, Icon, Mark, Pill, Primary, Sheet, Stepper, ThemeButton, Tile, TotalRow } from '../waiter/WaiterApp';
import { isOffline, QrError, qrApi, type QrMenu, type QrOrderInfo, type QrSessionState } from './qrApi';
import {
  addToCart,
  type Cart,
  cartTotals,
  emptyCart,
  loadCart,
  loadPending,
  MAX_NAME,
  MAX_NOTE,
  MAX_QTY,
  type Pending,
  placeOf,
  pruneCart,
  saveCart,
  savePending,
  setCartLine,
  STATUS_LABEL,
  STATUS_TONE,
  statusText,
  stepOf,
  STEPS,
  toRequest,
  unavailableText,
} from './qrModel';

/**
 * Phase 2.4F (doc 27): the customer QR ordering page, served by the cloud under /q/ (public HTTPS, no account). Built
 * from the approved POS design system exactly as the waiter app is (its primitives are reused: header mark, product
 * tiles, category chips, dock, sheets, pills, stepper, toast; both themes; Newsreader/Geist). Mobile-first; tablets get
 * the side cart. Prices are the cloud's; nothing is shown accepted before the restaurant confirms.
 */

const css = (s: CSSProperties) => s;
const RETRY_MS = 4000;
const POLL_MS = 5000;
const CODE_PATH = /^\/q\/([A-Za-z0-9_-]{22})\/?$/;

const newOperationId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16));

type Fatal = { title: string; text: string };

export function QrApp() {
  const { theme, toggle } = useTheme();
  const [state, setState] = useState<QrSessionState | null>(null);
  const [fatal, setFatal] = useState<Fatal | null>(null);
  const [bootError, setBootError] = useState('');
  const [toast, setToast] = useState<{ msg: string; ok: boolean; id: number } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((msg: string, ok = false) => {
    clearTimeout(toastTimer.current);
    const id = Date.now();
    setToast({ msg, ok, id });
    toastTimer.current = setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 3600);
  }, []);

  const ended = useCallback((e: unknown) => {
    if (!(e instanceof QrError)) return false;
    if (e.code === 'qr_code_invalid') {
      setFatal({ title: 'QR code inactif', text: 'Ce QR code n’est plus valide · demandez à un serveur de vous aider.' });
      return true;
    }
    if (e.status === 401) {
      setFatal({ title: 'Session terminée', text: 'Votre table a été libérée ou la session a expiré · scannez à nouveau le QR code de votre table pour commander.' });
      return true;
    }
    if (e.code === 'table_unknown') {
      setFatal({ title: 'Table inconnue', text: e.message });
      return true;
    }
    return false;
  }, []);

  // ---- boot: a scanned code opens (or resumes) the session; the code then leaves the address bar
  const boot = useCallback(async () => {
    const code = CODE_PATH.exec(location.pathname)?.[1];
    try {
      const s = code ? await qrApi.scan(code) : await qrApi.session();
      if (code) history.replaceState(null, '', '/q/');
      setState(s);
      setBootError('');
    } catch (e) {
      if (ended(e)) return;
      if (!code && e instanceof QrError && e.status === 401) return;
      setBootError(e instanceof Error ? e.message : String(e));
    }
  }, [ended]);
  useEffect(() => void boot(), [boot]);
  useEffect(() => {
    if (state || fatal || !bootError) return;
    const t = setInterval(() => void boot(), RETRY_MS);
    return () => clearInterval(t);
  }, [state, fatal, bootError, boot]);

  return (
    <div className="pos-design wt-root" data-testid="qr" data-theme={theme} data-ready={state ? '1' : '0'}>
      {fatal ? (
        <Message title={fatal.title} text={fatal.text} theme={theme} toggle={toggle} testid="qr-fatal" />
      ) : !state ? (
        <Boot error={bootError} />
      ) : (
        <Ordering state={state} setState={setState} onEnded={ended} say={say} theme={theme} toggleTheme={toggle} />
      )}
      <div role="status" aria-live="polite" data-testid="qr-toast" className="wt-toast" style={css({ transform: `translate(-50%, ${toast ? '0px' : '-14px'})`, opacity: toast ? 1 : 0 })}>
        <span style={css({ width: 24, height: 24, borderRadius: '50%', background: toast?.ok ? 'var(--ok)' : 'var(--accent)', display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dock)' })}>
          <Icon d={toast?.ok ? IC.check : IC.bell} size={14} w={2.6} />
        </span>
        <span style={css({ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' })}>{toast?.msg}</span>
      </div>
    </div>
  );
}

function Boot({ error }: { error: string }) {
  return (
    <div data-testid="qr-boot" style={css({ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center', color: 'var(--ink2)', fontSize: 14 })}>
      <span style={css({ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 })}>
        <span style={css({ width: 26, height: 26, borderRadius: '50%', border: '2.5px solid var(--sunken)', borderTopColor: 'var(--accent)', animation: 'dyspin 900ms linear infinite' })} />
        {error || 'Ouverture de la carte…'}
      </span>
    </div>
  );
}

function Message({ title, text, theme, toggle, testid }: { title: string; text: string; theme: string; toggle: () => void; testid: string }) {
  return (
    <div className="wt-screen" data-testid={testid}>
      <header className="wt-header">
        <Mark name="Commande à table" sub="QR code" />
        <ThemeButton theme={theme} toggle={toggle} />
      </header>
      <main className="wt-main" style={css({ display: 'grid', placeItems: 'center' })}>
        <div style={css({ maxWidth: 420, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '0 8px', animation: 'wt-rise 420ms cubic-bezier(.2,.9,.25,1)' })}>
          <span style={css({ width: 56, height: 56, borderRadius: 18, background: 'var(--accentSoft)', color: 'var(--accentInk)', display: 'grid', placeItems: 'center' })}>
            <Icon d={IC.bell} size={24} />
          </span>
          <h1 style={css({ margin: 0, fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 32, lineHeight: 1.05, letterSpacing: '-0.02em' })}>{title}</h1>
          <p style={css({ margin: 0, fontSize: 15, lineHeight: 1.5, color: 'var(--ink2)' })}>{text}</p>
        </div>
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ ordering

interface OrderingProps {
  state: QrSessionState;
  setState: (f: (s: QrSessionState | null) => QrSessionState | null) => void;
  onEnded: (e: unknown) => boolean;
  say: (m: string, ok?: boolean) => void;
  theme: string;
  toggleTheme: () => void;
}

function Ordering({ state, setState, onEnded, say, theme, toggleTheme }: OrderingProps) {
  const session = state.session;
  const [menu, setMenu] = useState<QrMenu | null>(null);
  const [cart, setCartState] = useState<Cart>(loadCart);
  const [pending, setPending] = useState<Pending | null>(loadPending);
  const [reachable, setReachable] = useState(true);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [edit, setEdit] = useState<string | null>(null);
  const inflight = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const setCart = useCallback((f: (c: Cart) => Cart) => {
    setCartState((c) => {
      const next = f(c);
      saveCart(next);
      return next;
    });
  }, []);

  // ---- menu (server prices; reloaded when availability changes)
  const loadMenu = useCallback(async () => {
    try {
      const m = await qrApi.menu();
      setMenu(m);
      setCart((c) => {
        const { cart: kept, removed } = pruneCart(c, m);
        if (removed.length) say(`${plural(removed.length, 'article')} retiré${removed.length > 1 ? 's' : ''} du panier · plus disponible${removed.length > 1 ? 's' : ''}`);
        return kept;
      });
    } catch (e) {
      onEnded(e);
    }
  }, [onEnded, say, setCart]);
  useEffect(() => {
    void loadMenu();
    // Phase 2.4G: products sold out at the branch leave the menu (the restaurant checks the stock again on acceptance).
    const t = setInterval(() => document.visibilityState === 'visible' && void loadMenu(), 30_000);
    return () => clearInterval(t);
  }, [loadMenu]);

  // ---- live status of the table's session and of this phone's orders
  const refresh = useCallback(async () => {
    try {
      const s = await qrApi.session();
      setReachable(true);
      const prev = stateRef.current;
      if (prev.session.available !== s.session.available && s.session.available) void loadMenu();
      for (const o of s.orders) {
        const was = prev.orders.find((x) => x.id === o.id);
        if (was && was.status !== o.status && ['accepted', 'ready', 'rejected', 'expired'].includes(o.status)) {
          say(`${STATUS_LABEL[o.status]} · ${statusText(o)}`, o.status === 'accepted' || o.status === 'ready');
          try {
            navigator.vibrate?.(o.status === 'ready' ? [90, 70, 90] : 60);
          } catch {
            // no vibration here
          }
        }
      }
      setState(() => s);
    } catch (e) {
      if (!onEnded(e)) setReachable(!isOffline(e));
    }
  }, [loadMenu, onEnded, say, setState]);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && void refresh(), POLL_MS);
    const vis = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', vis);
    return () => (clearInterval(t), document.removeEventListener('visibilitychange', vis), window.removeEventListener('online', vis));
  }, [refresh]);

  // ---- submission: kept on this phone and resent unchanged (same operation id) until the cloud answers
  const deliver = useCallback(
    async (p: Pending) => {
      if (inflight.current) return;
      inflight.current = true;
      try {
        const o = await qrApi.order(p.request);
        savePending(null);
        setPending(null);
        setReachable(true);
        setCart((c) => ({ ...emptyCart(), name: c.name }));
        setState((s) => (s ? { ...s, orders: [o, ...s.orders.filter((x) => x.id !== o.id)] } : s));
        setCartOpen(false);
        setOrdersOpen(true);
        say('Commande envoyée · en attente de validation du restaurant', true);
      } catch (e) {
        if (isOffline(e)) {
          setReachable(false);
          return; // kept: resent automatically
        }
        savePending(null);
        setPending(null);
        if (onEnded(e)) return;
        if (e instanceof QrError && e.code === 'product_unavailable') void loadMenu();
        if (e instanceof QrError && e.code === 'qr_unavailable') void refresh();
        say(e instanceof Error ? e.message : String(e));
      } finally {
        inflight.current = false;
      }
    },
    [loadMenu, onEnded, refresh, say, setCart, setState],
  );
  useEffect(() => {
    if (!pending) return;
    void deliver(pending);
    const t = setInterval(() => void deliver(pending), RETRY_MS);
    return () => clearInterval(t);
  }, [pending, deliver]);

  const submit = () => {
    if (pending || !cart.lines.length) return;
    if (!session.available) {
      say('Commande en ligne indisponible · rien n’a été envoyé');
      return;
    }
    const p: Pending = { request: toRequest(cart, newOperationId()), at: Date.now() };
    savePending(p);
    setPending(p);
  };

  // ---- derived
  const products = useMemo<Product[]>(() => {
    if (!menu) return [];
    const names = new Map(menu.categories.map((c) => [c.id, c.name]));
    return menu.products.map((p) => ({ id: p.id, sku: '', name: p.name, category: names.get(p.categoryId) ?? '', priceMinor: p.priceMinor, currency: menu.currency, stationId: null }));
  }, [menu]);
  const cats = useMemo(() => categories(products), [products]);
  const hue = useMemo(() => new Map(cats.map((c) => [c.id, c.hue])), [cats]);
  const curCat = cats.some((c) => c.id === cat) ? cat : (cats[0]?.id ?? '');
  const shown = q.trim() ? searchProducts(products, q) : products.filter((p) => p.category === curCat);
  const sums = cartTotals(cart, menu);
  const live = state.orders.filter((o) => !['served', 'rejected', 'cancelled', 'expired'].includes(o.status));
  const descOf = (id: string) => menu?.products.find((p) => p.id === id)?.description ?? null;
  const editing = edit ? products.find((p) => p.id === edit) : undefined;

  const cartBody = (
    <div data-testid="qr-cart-lines" style={css({ display: 'flex', flexDirection: 'column' })}>
      {!cart.lines.length && <Empty text="Votre panier est vide · touchez un produit pour l’ajouter." />}
      {cart.lines.map((l) => {
        const p = products.find((x) => x.id === l.productId);
        if (!p) return null;
        return (
          <div key={l.productId} data-line={l.productId} style={css({ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--line)' })}>
            <button type="button" onClick={() => setEdit(l.productId)} style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left' })}>
              <span style={css({ fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' })}>{p.name}</span>
              <span style={css({ fontSize: 12.5, color: l.note ? 'var(--accentInk)' : 'var(--ink2)', fontStyle: l.note ? 'italic' : 'normal', overflowWrap: 'anywhere' })}>
                {l.note ? `« ${l.note} »` : `${fmt(p.priceMinor)} DT · ajouter une précision`}
              </span>
            </button>
            <Stepper
              value={l.quantity}
              label={p.name}
              disabled={!!pending}
              onMinus={() => setCart((c) => setCartLine(c, l.productId, l.quantity - 1))}
              onPlus={() => setCart((c) => setCartLine(c, l.productId, l.quantity + 1))}
            />
          </div>
        );
      })}
      {cart.lines.length > 0 && (
        <label style={css({ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 14 })}>
          <span style={css({ fontSize: 13, fontWeight: 600 })}>
            Votre prénom <span style={css({ fontWeight: 500, color: 'var(--ink2)' })}>· facultatif</span>
          </span>
          <input
            value={cart.name}
            maxLength={MAX_NAME}
            onChange={(e) => {
              const v = e.target.value;
              setCart((c) => ({ ...c, name: v }));
            }}
            disabled={!!pending}
            placeholder="Pour que l’équipe vous retrouve"
            data-testid="qr-name"
            autoComplete="given-name"
            style={css({ height: 50, borderRadius: 16, background: 'var(--sunken)', padding: '0 16px', fontSize: 15, color: 'var(--ink)', outline: 'none' })}
          />
        </label>
      )}
    </div>
  );

  const actions = (
    <div style={css({ display: 'flex', flexDirection: 'column', gap: 8 })}>
      <Primary testid="qr-send" disabled={!cart.lines.length || !!pending || !session.available} onClick={submit}>
        <Icon d={IC.send} /> {pending ? 'Envoi en cours…' : 'Envoyer la commande'}
      </Primary>
      <span style={css({ fontSize: 12, lineHeight: 1.45, color: 'var(--ink2)', textAlign: 'center' })}>
        {session.available ? 'Le restaurant valide votre commande · paiement auprès du serveur ou à la caisse.' : unavailableText(session)}
      </span>
    </div>
  );

  return (
    <div className="wt-order" style={css({ zIndex: 1 })} data-testid="qr-menu" data-available={session.available ? '1' : '0'} data-pending={pending ? '1' : '0'} data-online={reachable ? '1' : '0'}>
      <header className="wt-header">
        <Mark name={session.businessName} sub={`${placeOf(session)} · ${session.branchName}`} />
        <button
          type="button"
          onClick={() => setOrdersOpen(true)}
          aria-label={`Mes commandes${state.orders.length ? ` · ${state.orders.length}` : ''}`}
          data-testid="qr-orders-open"
          className="pos-press-90"
          style={css({ position: 'relative', width: 44, height: 44, borderRadius: 22, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none' })}
        >
          <Icon d={IC.receipt} size={19} />
          {live.length > 0 && (
            <span data-testid="qr-orders-badge" style={css({ position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9, background: 'var(--accent)', color: 'var(--onAccent)', fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center' })}>
              {live.length}
            </span>
          )}
        </button>
        <ThemeButton theme={theme} toggle={toggleTheme} />
      </header>

      {!session.available && (
        <div className="wt-banner" data-testid="qr-unavailable" data-reason={session.unavailable ?? ''}>
          {unavailableText(session)}
        </div>
      )}
      {pending && (
        <div className="wt-banner" data-testid="qr-sending" style={css({ background: 'var(--accentSoft)', color: 'var(--accentInk)' })}>
          {reachable ? 'Envoi de votre commande…' : 'Connexion interrompue · votre commande est conservée sur ce téléphone et renvoyée automatiquement, sans doublon.'}
        </div>
      )}

      <div className="wt-order-body">
        <section className="wt-products">
          <div style={css({ padding: '2px 16px 10px' })}>
            <h1 style={css({ margin: '0 0 10px', fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 32, lineHeight: 1.05, letterSpacing: '-0.02em' })}>La carte</h1>
            <label style={css({ position: 'relative', display: 'block' })}>
              <span style={css({ position: 'absolute', left: 14, top: 13, color: 'var(--ink2)', pointerEvents: 'none' })}>
                <Icon d={IC.search} size={18} />
              </span>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value.slice(0, 40))}
                placeholder="Rechercher un plat, une boisson…"
                aria-label="Rechercher dans la carte"
                data-testid="qr-search"
                enterKeyHint="search"
                style={css({ width: '100%', height: 44, borderRadius: 15, background: 'var(--sunken)', padding: '0 40px 0 42px', fontSize: 15, color: 'var(--ink)', outline: 'none', userSelect: 'text' })}
              />
              {q && (
                <button type="button" aria-label="Effacer la recherche" onClick={() => setQ('')} style={css({ position: 'absolute', right: 4, top: 4, width: 36, height: 36, display: 'grid', placeItems: 'center', color: 'var(--ink2)' })}>
                  <Icon d={IC.close} size={15} w={2.2} />
                </button>
              )}
            </label>
          </div>
          {!q.trim() && cats.length > 1 && (
            <div className="wt-cats" role="tablist" aria-label="Catégories" data-testid="qr-cats">
              {cats.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={c.id === curCat}
                  onClick={() => setCat(c.id)}
                  className="pos-press-95"
                  style={css({
                    flex: 'none',
                    height: 40,
                    padding: '0 15px',
                    borderRadius: 14,
                    background: c.id === curCat ? 'var(--ink)' : 'var(--raised)',
                    color: c.id === curCat ? 'var(--canvas)' : 'var(--ink)',
                    boxShadow: c.id === curCat ? 'none' : 'var(--shTile)',
                    fontSize: 14,
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    transition: 'background-color 200ms ease, color 200ms ease',
                  })}
                >
                  <span style={css({ width: 8, height: 8, borderRadius: '50%', background: `oklch(0.7 0.12 ${c.hue})` })} />
                  {c.name}
                </button>
              ))}
            </div>
          )}
          <div className="wt-grid" data-testid="qr-products">
            {!menu && <Empty text="Chargement de la carte…" />}
            {menu && !products.length && <Empty text="Aucun produit n’est proposé à la commande en ligne pour le moment." />}
            {menu && products.length > 0 && !shown.length && <Empty text={q ? 'Aucun produit ne correspond.' : 'Aucun produit dans cette catégorie.'} />}
            {shown.map((p) => (
              <Tile
                key={p.id}
                p={p}
                hue={hue.get(p.category) ?? 52}
                count={cart.lines.find((l) => l.productId === p.id)?.quantity ?? 0}
                onTap={() => (pending ? undefined : setCart((c) => addToCart(c, p.id)))}
                onLong={() => !pending && setEdit(p.id)}
              />
            ))}
          </div>
        </section>

        <aside className="wt-cart-side" data-testid="qr-cart-side">
          <div style={css({ padding: '4px 16px 0', fontFamily: 'var(--serif)', fontSize: 24, letterSpacing: '-0.02em' })}>Votre commande</div>
          <div style={css({ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 16px' })}>{cartBody}</div>
          <div style={css({ padding: '10px 16px 16px', borderTop: '1px solid var(--line)' })}>
            <TotalRow total={sums.total} items={sums.items} />
            {actions}
          </div>
        </aside>
      </div>

      {sums.items > 0 && (
        <button type="button" className="wt-cartbar pos-press-985" data-testid="qr-cartbar" onClick={() => setCartOpen(true)} aria-label="Voir le panier">
          <span style={css({ minWidth: 30, height: 30, padding: '0 8px', borderRadius: 15, background: 'var(--accent)', color: 'var(--onAccent)', fontSize: 14, fontWeight: 700, display: 'grid', placeItems: 'center', fontVariantNumeric: 'tabular-nums' })}>{sums.items}</span>
          <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', lineHeight: 1.15 })}>
            <span style={css({ fontSize: 15, fontWeight: 600 })}>{pending ? 'Envoi en cours…' : 'Votre commande'}</span>
            <span style={css({ fontSize: 12, color: 'var(--dockInk2)' })}>Voir et envoyer</span>
          </span>
          <span style={css({ fontSize: 17, fontWeight: 600, fontVariantNumeric: 'tabular-nums' })}>{fmt(sums.total)}</span>
          <span style={css({ fontSize: 11, color: 'var(--dockInk2)' })}>DT</span>
        </button>
      )}

      {cartOpen && (
        <Sheet
          title="Votre commande"
          kicker={placeOf(session)}
          onClose={() => setCartOpen(false)}
          testid="qr-cart"
          footer={
            <>
              <TotalRow total={sums.total} items={sums.items} />
              {actions}
            </>
          }
        >
          {cartBody}
        </Sheet>
      )}

      {editing && (
        <NoteSheet
          name={editing.name}
          desc={descOf(editing.id)}
          price={editing.priceMinor}
          line={cart.lines.find((l) => l.productId === editing.id) ?? null}
          onClose={() => setEdit(null)}
          onSave={(qty, note) => {
            setCart((c) => setCartLine(c, editing.id, qty, note));
            setEdit(null);
          }}
        />
      )}

      {ordersOpen && (
        <Sheet title="Mes commandes" kicker={placeOf(session)} onClose={() => setOrdersOpen(false)} testid="qr-orders">
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 12 })}>
            {!state.orders.length && <Empty text="Vous n’avez pas encore commandé depuis ce téléphone." />}
            {state.orders.map((o) => (
              <OrderStatus key={o.id} o={o} />
            ))}
            <p style={css({ margin: '2px 2px 0', fontSize: 12, lineHeight: 1.45, color: 'var(--ink2)' })}>
              Seules les commandes passées depuis ce téléphone sont affichées. Le paiement se fait auprès du serveur ou à la caisse.
            </p>
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** One of this phone's orders: what was asked, its live status and the design's progress steps. */
function OrderStatus({ o }: { o: QrOrderInfo }) {
  const step = stepOf(o.status);
  const items = o.lines.reduce((s, l) => s + l.quantity, 0);
  return (
    <div className="wt-card" data-testid="qr-order" data-status={o.status} data-order={o.id} style={css({ display: 'flex', flexDirection: 'column', gap: 10, boxShadow: o.status === 'ready' ? '0 0 0 2px var(--ok), var(--shTile)' : 'var(--shTile)' })}>
      <div style={css({ display: 'flex', alignItems: 'center', gap: 10 })}>
        <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 })}>
          <span style={css({ fontSize: 15.5, fontWeight: 600 })}>
            {new Date(o.submittedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} · {plural(items, 'article')}
          </span>
          <span style={css({ fontSize: 12.5, color: 'var(--ink2)' })}>{fmt(o.totalMinor)} DT</span>
        </span>
        <Pill text={STATUS_LABEL[o.status]} tone={STATUS_TONE[o.status]} />
      </div>
      {step >= 0 && (
        <div aria-hidden="true" style={css({ display: 'grid', gridTemplateColumns: `repeat(${STEPS.length}, minmax(0, 1fr))`, gap: 5 })}>
          {STEPS.map(([k, label], i) => (
            <span key={k} style={css({ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 })}>
              <span style={css({ height: 5, borderRadius: 3, background: i < step ? (o.status === 'ready' || o.status === 'served' ? 'var(--ok)' : 'var(--accent)') : 'var(--sunken)', transition: 'background-color 400ms ease' })} />
              <span style={css({ fontSize: 11, fontWeight: 600, color: i < step ? 'var(--ink)' : 'var(--ink3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{label}</span>
            </span>
          ))}
        </div>
      )}
      <span data-testid="qr-order-text" style={css({ fontSize: 13, lineHeight: 1.45, color: o.status === 'rejected' || o.status === 'expired' ? 'var(--dangerInk)' : 'var(--ink2)' })}>
        {statusText(o)}
      </span>
      <div style={css({ display: 'flex', flexDirection: 'column', gap: 3 })}>
        {o.lines.map((l) => (
          <span key={l.productId} style={css({ fontSize: 13, color: 'var(--ink)', overflowWrap: 'anywhere' })}>
            {l.quantity}× {l.name}
            {l.note && <span style={css({ color: 'var(--accentInk)', fontStyle: 'italic' })}> · « {l.note} »</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Quantity and a preparation note for one product (the design's "Personnaliser" remark, 80 characters). */
function NoteSheet({ name, desc, price, line, onClose, onSave }: { name: string; desc: string | null; price: number; line: { quantity: number; note: string } | null; onClose: () => void; onSave: (qty: number, note: string) => void }) {
  const [qty, setQty] = useState(line?.quantity ?? 1);
  const [note, setNote] = useState(line?.note ?? '');
  return (
    <Sheet
      title={name}
      kicker={`${fmt(price)} DT`}
      onClose={onClose}
      testid="qr-note"
      footer={
        <Primary testid="qr-note-save" onClick={() => onSave(qty, note.trim())}>
          <Icon d={IC.check} /> {line ? (qty ? 'Mettre à jour' : 'Retirer du panier') : 'Ajouter au panier'}
        </Primary>
      }
    >
      <div style={css({ display: 'flex', flexDirection: 'column', gap: 14 })}>
        {desc && <p style={css({ margin: 0, fontSize: 14, lineHeight: 1.5, color: 'var(--ink2)' })}>{desc}</p>}
        <div style={css({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 })}>
          <span style={css({ fontSize: 15, fontWeight: 600 })}>Quantité</span>
          <Stepper value={qty} label={name} onMinus={() => setQty((n) => Math.max(line ? 0 : 1, n - 1))} onPlus={() => setQty((n) => Math.min(MAX_QTY, n + 1))} />
        </div>
        <label style={css({ display: 'flex', flexDirection: 'column', gap: 6 })}>
          <span style={css({ fontSize: 13, fontWeight: 600 })}>
            Précision pour la cuisine <span style={css({ fontWeight: 500, color: 'var(--ink2)' })}>· facultatif</span>
          </span>
          <input
            value={note}
            maxLength={MAX_NOTE}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex. sans oignons, bien cuit…"
            data-testid="qr-note-text"
            style={css({ height: 50, borderRadius: 16, background: 'var(--sunken)', padding: '0 16px', fontSize: 15, color: 'var(--ink)', outline: 'none' })}
          />
          <span style={css({ fontSize: 11.5, color: 'var(--ink3)', textAlign: 'right' })}>
            {note.length}/{MAX_NOTE}
          </span>
        </label>
      </div>
    </Sheet>
  );
}
