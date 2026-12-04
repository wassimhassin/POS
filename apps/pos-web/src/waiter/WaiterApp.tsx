import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type OperatorInfo, type Product, QR_REJECT_REASONS, type QrRequestInfo, type QrRequestsSnapshot, type SharedOrder, type StockAvailability } from '../bridge/contracts';
import { fmt } from '../checkout/checkoutMath';
import { useTheme } from '../lib/theme';
import {
  addProduct,
  bump,
  categories,
  correctLine,
  duration,
  MAX_COVERS,
  MAX_NOTE,
  pad,
  plural,
  rebase,
  searchProducts,
  setLine,
  type Till,
  tillFromOrder,
  totals,
} from '../pos/posModel';
import { joinNote, noteSet, splitNote } from '../pos/settingsVm';
import { initials, type PinOutcome, roleLabel } from '../staff/operator';
import { PinDialog } from '../staff/PinDialog';
import { isOffline, operationId, subscribe, type WaiterCatalog, WaiterError, waiterApi, type WaiterSession, type WaiterState } from './waiterApi';
import {
  type Draft,
  followed,
  formatCode,
  freeze,
  loadDrafts,
  newDraft,
  newlyReady,
  placeOf,
  PREP_LABEL,
  prepOf,
  putDraft,
  readyKeys,
  saveDrafts,
  STATION_NAME,
  type TableCard,
  tableCards,
} from './waiterModel';

/**
 * Phase 2.4E (doc 26): the waiter app, served by the branch gateway to phones and tablets on the LAN. Built from the
 * approved POS design system (tokens, both themes, Newsreader/Geist, product tiles, table states, segmented controls,
 * dock, sheets, easing) and the owner dashboard's mobile tab bar. Nothing is shown as sent before the gateway confirms.
 */

const E = 'cubic-bezier(.2,.9,.25,1)';
const css = (s: CSSProperties) => s;
const money = (m: number) => `${fmt(m)} DT`;
const RETRY_MS = 4000;
const POLL_MS = 20_000;

export const IC = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  back: 'M15 5l-7 7 7 7',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.2-4.2',
  close: 'M6 6l12 12M18 6L6 18',
  floor: 'M4 5h16v14H4zM4 12h16M12 5v14',
  bag: 'M6 8h12l-1 12H7zM9 8V6.5a3 3 0 0 1 6 0V8',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5a2 2 0 0 0 4 0',
  lock: 'M5.5 11h13v9.5h-13zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  swap: 'M4 8.5h13.5M14 5l3.5 3.5L14 12M20 15.5H6.5M10 12l-3.5 3.5L10 19',
  unlink: 'M9.5 14.5l5-5M8 11l-2 2a3.5 3.5 0 0 0 5 5l2-2M16 13l2-2a3.5 3.5 0 0 0-5-5l-2 2M4 4l16 16',
  receipt: 'M6 3.5h12v17l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3zM9 8h6M9 11.5h6M9 15h4',
  send: 'M4 12l16-7.5-6 15.5-2.5-6.5z',
  edit: 'M5 19h4L19 9l-4-4L5 15zM13.5 6.5l4 4',
};

export function Icon({ d, size = 18, w = 1.9 }: { d: string; size?: number; w?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flex: 'none', fill: 'none', stroke: 'currentColor', strokeWidth: w, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
      {d.split('M').filter(Boolean).map((p, i) => (
        <path key={i} d={'M' + p} />
      ))}
    </svg>
  );
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ------------------------------------------------------------------ root

export function WaiterApp() {
  const { theme, toggle } = useTheme();
  const [session, setSession] = useState<WaiterSession | null | undefined>(undefined);
  const [bootError, setBootError] = useState('');
  const [toast, setToast] = useState<{ msg: string; ok: boolean; id: number } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((msg: string, ok = false) => {
    clearTimeout(toastTimer.current);
    const id = Date.now();
    setToast({ msg, ok, id });
    toastTimer.current = setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 3400);
  }, []);

  const loadSession = useCallback(() => {
    waiterApi
      .session()
      .then((s) => (setSession(s), setBootError('')))
      .catch((e: unknown) => {
        if (e instanceof WaiterError && e.status === 401) setSession(null);
        else {
          setBootError(messageOf(e));
          setSession((prev) => prev);
        }
      });
  }, []);
  useEffect(loadSession, [loadSession]);
  // Not reachable at start: try again until the gateway answers.
  useEffect(() => {
    if (session !== undefined || !bootError) return;
    const t = setInterval(loadSession, RETRY_MS);
    return () => clearInterval(t);
  }, [session, bootError, loadSession]);

  const unpaired = useCallback(() => {
    setSession(null);
    say('Ce téléphone n’est plus associé à la caisse.');
  }, [say]);
  const setOperator = useCallback((op: OperatorInfo | null) => setSession((s) => (s ? { ...s, operator: op } : s)), []);

  return (
    <div className="pos-design wt-root" data-testid="waiter" data-paired={session ? '1' : '0'} data-operator={session?.operator ? '1' : '0'} data-theme={theme}>
      {session === undefined ? (
        <Boot error={bootError} />
      ) : session === null ? (
        <Pairing onPaired={(s) => (setSession(s), say(`Téléphone associé · ${s.deviceName}`, true))} theme={theme} toggleTheme={toggle} />
      ) : !session.staffRequired ? (
        <Blocked session={session} />
      ) : !session.operator ? (
        <SignIn session={session} onSignedIn={setOperator} onUnpaired={unpaired} />
      ) : (
        <Service key={session.operator.id} session={session} operator={session.operator} onLocked={() => setOperator(null)} onUnpaired={unpaired} say={say} theme={theme} toggleTheme={toggle} />
      )}
      <div
        role="status"
        aria-live="polite"
        data-testid="waiter-toast"
        className="wt-toast"
        style={css({
          transform: `translate(-50%, ${toast ? '0px' : '-14px'})`,
          opacity: toast ? 1 : 0,
        })}
      >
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
    <div style={css({ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center', color: 'var(--ink2)', fontSize: 14 })}>
      <span style={css({ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 })}>
        <span style={css({ width: 26, height: 26, borderRadius: '50%', border: '2.5px solid var(--sunken)', borderTopColor: 'var(--accent)', animation: 'dyspin 900ms linear infinite' })} />
        {error || 'Connexion à la caisse…'}
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ shared chrome

export function ThemeButton({ theme, toggle }: { theme: string; toggle: () => void }) {
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Passer au thème clair' : 'Passer au thème sombre'}
      data-testid="waiter-theme"
      className="pos-press-90"
      style={css({ width: 44, height: 44, borderRadius: 22, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none', transition: 'transform 160ms ease' })}
    >
      {theme === 'dark' ? (
        <span style={css({ width: 10, height: 10, borderRadius: '50%', background: 'var(--ink)', boxShadow: '0 0 0 3px var(--sunken), 0 0 0 5px var(--ink)' })} />
      ) : (
        <span style={css({ width: 18, height: 18, borderRadius: '50%', boxShadow: 'inset 5px -3px 0 0 var(--ink)', transform: 'rotate(-15deg)' })} />
      )}
    </button>
  );
}

export function Mark({ name, sub }: { name: string; sub: string }) {
  return (
    <div style={css({ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 auto', minWidth: 0 })}>
      <span style={css({ width: 36, height: 36, borderRadius: 12, background: 'var(--ink)', color: 'var(--canvas)', display: 'grid', placeItems: 'center', fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 24, lineHeight: 1, paddingBottom: 4, flex: 'none' })}>
        {(name.trim()[0] ?? 's').toLowerCase()}
      </span>
      <span style={css({ display: 'flex', flexDirection: 'column', lineHeight: 1.15, minWidth: 0 })}>
        <span style={css({ fontSize: 15, fontWeight: 600, letterSpacing: '-0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{name}</span>
        <span style={css({ fontSize: 12, color: 'var(--ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{sub}</span>
      </span>
    </div>
  );
}

/** The design's segmented control: a sunken track and a raised thumb that slides (360 ms). */
export function Segmented<V extends string>({ opts, cur, pick, label, testid }: { opts: [V, string][]; cur: V; pick: (v: V) => void; label: string; testid: string }) {
  const i = Math.max(0, opts.findIndex((o) => o[0] === cur));
  return (
    <div
      role="tablist"
      aria-label={label}
      data-testid={testid}
      style={css({ position: 'relative', display: 'grid', gridTemplateColumns: `repeat(${opts.length}, minmax(0, 1fr))`, height: 48, borderRadius: 16, background: 'var(--sunken)', padding: 4, minWidth: 0 })}
    >
      <span
        aria-hidden="true"
        style={css({
          position: 'absolute',
          top: 4,
          bottom: 4,
          left: `calc(4px + ${i} * (100% - 8px) / ${opts.length})`,
          width: `calc((100% - 8px) / ${opts.length})`,
          borderRadius: 12,
          background: 'var(--raised)',
          boxShadow: 'var(--shTile)',
          transition: 'left 360ms cubic-bezier(.3,.9,.25,1)',
        })}
      />
      {opts.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={v === cur}
          data-value={v}
          onClick={() => pick(v)}
          style={css({ position: 'relative', fontSize: 14, fontWeight: 600, padding: '0 10px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: v === cur ? 'var(--ink)' : 'var(--ink2)', transition: 'color 200ms ease' })}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** A bottom sheet (phones) / centred sheet (tablets) with the design's scrim and sheet animation. */
export function Sheet({ title, kicker, onClose, children, footer, testid }: { title: string; kicker?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; testid: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="wt-sheet-wrap" data-testid={testid}>
      <div aria-hidden="true" onClick={onClose} style={css({ position: 'absolute', inset: 0, background: 'var(--scrim)', animation: 'pos-fade-in 260ms ease' })} />
      <div role="dialog" aria-modal="true" aria-label={title} className="wt-sheet">
        <div style={css({ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '18px 16px 10px 20px' })}>
          <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 })}>
            {kicker && <span style={css({ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' })}>{kicker}</span>}
            <span style={css({ fontFamily: 'var(--serif)', fontSize: 27, lineHeight: 1.08, letterSpacing: '-0.02em', overflowWrap: 'anywhere' })}>{title}</span>
          </span>
          <button type="button" onClick={onClose} aria-label="Fermer" data-testid={`${testid}-close`} className="pos-press-92" style={css({ width: 44, height: 44, borderRadius: 15, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none' })}>
            <Icon d={IC.close} size={17} w={2} />
          </button>
        </div>
        <div style={css({ overflowY: 'auto', minHeight: 0, flex: '1 1 auto', padding: footer ? '4px 20px 10px' : '4px 20px calc(18px + env(safe-area-inset-bottom))' })}>{children}</div>
        {/* The total and the send button never scroll away (short screens, phones held sideways). */}
        {footer && <div style={css({ flex: 'none', padding: '10px 20px calc(16px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--line)' })}>{footer}</div>}
      </div>
    </div>
  );
}

export function Primary({ children, onClick, disabled, testid, tone = 'accent' }: { children: ReactNode; onClick: () => void; disabled?: boolean; testid: string; tone?: 'accent' | 'ink' | 'sunken' | 'danger' }) {
  const bg = tone === 'accent' ? 'var(--accent)' : tone === 'ink' ? 'var(--ink)' : tone === 'danger' ? 'var(--dangerSoft)' : 'var(--sunken)';
  const color = tone === 'accent' ? 'var(--onAccent)' : tone === 'ink' ? 'var(--canvas)' : tone === 'danger' ? 'var(--dangerInk)' : 'var(--ink)';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testid}
      className="pos-press-98"
      style={css({
        height: 56,
        width: '100%',
        borderRadius: 18,
        background: bg,
        color,
        fontSize: 15.5,
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 9,
        padding: '0 16px',
        boxShadow: tone === 'accent' && !disabled ? '0 12px 26px -14px var(--accent)' : 'none',
        opacity: disabled ? 0.45 : 1,
        transition: 'transform 140ms ease, opacity 200ms ease',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      })}
    >
      {children}
    </button>
  );
}

export function Pill({ text, tone }: { text: string; tone: 'ok' | 'accent' | 'muted' | 'ink' | 'danger' }) {
  const s = {
    ok: ['var(--okSoft)', 'var(--ok)'],
    accent: ['var(--accentSoft)', 'var(--accentInk)'],
    muted: ['var(--sunken)', 'var(--ink2)'],
    ink: ['var(--ink)', 'var(--canvas)'],
    danger: ['var(--dangerSoft)', 'var(--dangerInk)'],
  }[tone];
  return (
    <span style={css({ display: 'inline-flex', alignItems: 'center', gap: 6, height: 26, padding: '0 10px', borderRadius: 13, background: s[0], color: s[1], fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', flex: 'none' })}>
      <span style={css({ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' })} />
      {text}
    </span>
  );
}

const prepTone = (s: ReturnType<typeof prepOf>): 'ok' | 'accent' | 'muted' => (s === 'ready' ? 'ok' : s === 'served' || s === null ? 'muted' : 'accent');

// ------------------------------------------------------------------ pairing & sign-in

function Pairing({ onPaired, theme, toggleTheme }: { onPaired: (s: WaiterSession) => void; theme: string; toggleTheme: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    boxRef.current?.animate([{ opacity: 0, transform: 'translateY(18px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: E });
  }, []);
  const submit = async () => {
    if (busy) return;
    if (code.replace('-', '').length !== 8) {
      setErr('Le code compte 8 caractères · ex. 7KQ2-XM4D');
      boxRef.current?.querySelector('label')?.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], { duration: 320 });
      return;
    }
    setBusy(true);
    try {
      onPaired(await waiterApi.pair(code));
    } catch (e) {
      setErr(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="wt-screen">
      <header className="wt-header">
        <Mark name="Application serveur" sub="Non associé" />
        <ThemeButton theme={theme} toggle={toggleTheme} />
      </header>
      <div style={css({ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center', padding: 16, overflowY: 'auto' })}>
        <div ref={boxRef} data-testid="waiter-pair" style={css({ width: 'min(460px, 100%)', borderRadius: 28, background: 'var(--surface)', boxShadow: 'var(--shSheet)', padding: '26px 22px 20px', display: 'flex', flexDirection: 'column', gap: 14 })}>
          <span style={css({ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' })}>Prise de commande</span>
          <h1 style={css({ margin: 0, fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 34, lineHeight: 1.04, letterSpacing: '-0.02em' })}>Associer ce téléphone</h1>
          <p style={css({ margin: 0, fontSize: 14, lineHeight: 1.5, color: 'var(--ink2)' })}>
            Saisissez le code à usage unique donné par le responsable. Il est valable 10 minutes ; ensuite, chaque serveur se connecte avec son code PIN.
          </p>
          <label style={css({ position: 'relative', display: 'flex', flexDirection: 'column' })}>
            <input
              value={code}
              onChange={(e) => (setCode(formatCode(e.target.value)), setErr(''))}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              inputMode="text"
              aria-label="Code d’appairage"
              data-testid="waiter-code"
              placeholder="XXXX-XXXX"
              style={css({
                width: '100%',
                height: 68,
                borderRadius: 19,
                background: 'var(--sunken)',
                boxShadow: err ? 'inset 0 0 0 2px var(--danger)' : 'none',
                padding: '24px 16px 0',
                fontSize: 23,
                fontWeight: 600,
                letterSpacing: '.18em',
                fontVariantNumeric: 'tabular-nums',
                color: 'var(--ink)',
                outline: 'none',
                userSelect: 'text',
              })}
            />
            <span style={css({ position: 'absolute', left: 16, top: 11, fontSize: 12, color: 'var(--ink2)', pointerEvents: 'none' })}>Code d’appairage</span>
          </label>
          <span data-testid="waiter-pair-error" style={css({ minHeight: 18, fontSize: 12.5, color: err ? 'var(--dangerInk)' : 'var(--ink2)', padding: '0 6px' })}>
            {err || 'Le code est créé sur le PC de la caisse (« waiter-pair »).'}
          </span>
          <Primary onClick={() => void submit()} testid="waiter-pair-submit" disabled={busy}>
            {busy ? 'Association…' : 'Associer le téléphone'}
          </Primary>
        </div>
      </div>
    </div>
  );
}

function Blocked({ session }: { session: WaiterSession }) {
  return (
    <div className="wt-screen" data-testid="waiter-blocked" style={css({ display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' })}>
      <div style={css({ maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 10 })}>
        <span style={css({ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' })}>{session.branchName}</span>
        <h1 style={css({ margin: 0, fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 32, lineHeight: 1.06 })}>Équipe requise</h1>
        <p style={css({ margin: 0, color: 'var(--ink2)', fontSize: 14, lineHeight: 1.5 })}>
          L’application serveur fonctionne avec les codes PIN de l’équipe. Créez les serveurs dans le tableau de bord, puis rouvrez cette page.
        </p>
      </div>
    </div>
  );
}

function pinOutcome(e: unknown): PinOutcome {
  if (e instanceof WaiterError) {
    if (e.code === 'pin_locked') return { ok: false, message: e.message, locked: true };
    if (e.status === 0) return { ok: false, message: 'Caisse injoignable : le code ne peut pas être vérifié.', locked: false };
    if (e.code === 'rate_limited') return { ok: false, message: 'Trop d’essais · patientez une minute.', locked: true };
    return { ok: false, message: e.message || 'Code non reconnu', locked: false };
  }
  return { ok: false, message: messageOf(e), locked: false };
}

function SignIn({ session, onSignedIn, onUnpaired }: { session: WaiterSession; onSignedIn: (op: OperatorInfo) => void; onUnpaired: () => void }) {
  const signed = useRef<OperatorInfo | null>(null);
  // A locked phone still notices it was revoked (back to pairing without waiting for a PIN).
  useEffect(() => {
    const t = setInterval(() => {
      waiterApi.session().catch((e: unknown) => e instanceof WaiterError && e.status === 401 && onUnpaired());
    }, 15_000);
    return () => clearInterval(t);
  }, [onUnpaired]);
  return (
    <div className="wt-screen wt-pin" data-testid="waiter-signin">
      <PinDialog
        kicker={session.branchName}
        title="Qui prend la commande ?"
        reason="Saisissez votre code PIN pour ouvrir votre service sur ce téléphone."
        head="Code serveur"
        headSub={session.deviceName}
        icon="lock"
        operatorLabel=""
        operator={null}
        pinLength={session.pinLength}
        canCancel={false}
        onSubmit={async (pin) => {
          try {
            const op = await waiterApi.login(pin);
            signed.current = op;
            return { ok: true, message: `Bonjour ${op.name}` };
          } catch (e) {
            if (e instanceof WaiterError && e.status === 401) onUnpaired();
            return pinOutcome(e);
          }
        }}
        onDone={() => signed.current && onSignedIn(signed.current)}
      />
    </div>
  );
}

// ------------------------------------------------------------------ service (signed in)

type Tab = 'salle' | 'emporter' | 'suivi';

interface ServiceProps {
  session: WaiterSession;
  operator: OperatorInfo;
  onLocked: () => void;
  onUnpaired: () => void;
  say: (m: string, ok?: boolean) => void;
  theme: string;
  toggleTheme: () => void;
}

function Service({ session, operator, onLocked, onUnpaired, say, theme, toggleTheme }: ServiceProps) {
  const [tab, setTab] = useState<Tab>('salle');
  const [state, setState] = useState<WaiterState | null>(null);
  const [catalog, setCatalog] = useState<WaiterCatalog | null>(null);
  const [live, setLive] = useState(false);
  const [reachable, setReachable] = useState(true);
  const [drafts, setDrafts] = useState<Draft[]>(() => loadDrafts(operator.id));
  const [current, setCurrent] = useState<Draft | null>(null);
  // One order screen per opening: its key survives the ticket becoming an order (no remount, sheets stay open).
  const [opened, setOpened] = useState(0);
  const open = useCallback((d: Draft) => {
    setOpened((n) => n + 1);
    setCurrent(d);
  }, []);
  const [menu, setMenu] = useState(false);
  const [space, setSpace] = useState<string>('');
  const [, tick] = useState(0);
  const seen = useRef<Set<string> | null>(null);
  const inflight = useRef(new Set<string>());
  const skew = useRef(0);
  const localSeq = useRef(0);
  /** Order id → gateway position of its confirmation: an older state cannot tell that order is gone. */
  const confirmedAt = useRef(new Map<string, number>());
  // Phase 2.4F: customer QR requests (announced by the "qr" event, decided here or on a till).
  const [qr, setQr] = useState<QrRequestsSnapshot | null>(null);
  const [qrOpen, setQrOpen] = useState<string | null>(null);
  // Phase 2.4G: stock of tracked products (the gateway refuses an order beyond it when the oversell policy is on).
  const [stock, setStock] = useState<StockAvailability | null>(null);
  const qrSeen = useRef<Set<string> | null>(null);

  // ---- persistence: every change of a draft is written before anything is sent
  const commitDrafts = useCallback(
    (fn: (l: Draft[]) => Draft[]) =>
      setDrafts((l) => {
        const next = fn(l);
        saveDrafts(operator.id, next);
        return next;
      }),
    [operator.id],
  );
  const putCurrent = useCallback(
    (d: Draft | null, previousKey?: string) => {
      setCurrent(d);
      if (d) commitDrafts((l) => putDraft(previousKey && previousKey !== d.key ? l.filter((x) => x.key !== previousKey) : l, d));
    },
    [commitDrafts],
  );

  // ---- session failures
  const handleAuth = useCallback(
    (e: unknown) => {
      if (!(e instanceof WaiterError)) return false;
      if (e.status === 401) {
        onUnpaired();
        return true;
      }
      if (e.code === 'operator_required') {
        onLocked();
        say('Session verrouillée · saisissez votre code PIN.');
        return true;
      }
      return false;
    },
    [onLocked, onUnpaired, say],
  );

  // ---- live state
  const loading = useRef(false);
  const again = useRef(false);
  const reload = useCallback(async () => {
    if (loading.current) {
      again.current = true;
      return;
    }
    loading.current = true;
    try {
      do {
        again.current = false;
        const s = await waiterApi.state();
        skew.current = Date.parse(s.serverTime) - Date.now();
        setState(s);
        setReachable(true);
        const keys = readyKeys(s.orders);
        if (seen.current) {
          const fresh = newlyReady(seen.current, s.orders);
          if (fresh.length) {
            const o = s.orders.find((x) => x.id === fresh[0]!.orderId);
            say(`Prête · ${o ? placeOf(o) : 'commande'} · ${fresh.map((f) => STATION_NAME[f.station] ?? f.station).join(', ')}`, true);
            try {
              navigator.vibrate?.([90, 70, 90]);
            } catch {
              // no vibration on this device
            }
          }
        }
        seen.current = new Set(keys);
      } while (again.current);
    } catch (e) {
      if (!handleAuth(e)) setReachable(!isOffline(e));
    } finally {
      loading.current = false;
    }
  }, [handleAuth, say]);

  const loadCatalog = useCallback(async () => {
    try {
      setCatalog(await waiterApi.catalog());
    } catch (e) {
      handleAuth(e);
    }
  }, [handleAuth]);

  const loadQr = useCallback(async () => {
    try {
      const q = await waiterApi.qr();
      setQr(q);
      const pending = q.requests.filter((r) => r.status === 'pending');
      if (qrSeen.current) {
        const fresh = pending.filter((r) => !qrSeen.current!.has(r.id));
        if (fresh.length) {
          say(`Commande client · ${qrPlace(fresh[0]!)} · ${plural(fresh[0]!.itemCount, 'article')}`, true);
          try {
            navigator.vibrate?.([60, 50, 60, 50, 60]);
          } catch {
            // no vibration on this device
          }
        }
      }
      qrSeen.current = new Set(pending.map((r) => r.id));
    } catch (e) {
      handleAuth(e);
    }
  }, [handleAuth, say]);

  const loadStock = useCallback(async () => {
    try {
      setStock(await waiterApi.stock());
    } catch (e) {
      handleAuth(e);
    }
  }, [handleAuth]);

  useEffect(() => {
    void reload();
    void loadCatalog();
    void loadQr();
    void loadStock();
    const stop = subscribe(
      (name) => {
        if (name === 'catalog') void loadCatalog();
        else if (name === 'qr') void loadQr();
        else if (name === 'stock') void loadStock();
        else {
          void reload();
          if (name === 'hello') void loadQr();
          if (name === 'hello' || name === 'orders') void loadStock();
        }
      },
      (on) => {
        setLive(on);
        if (on) setReachable(true);
      },
    );
    const poll = setInterval(() => (void reload(), void loadQr(), void loadStock()), POLL_MS);
    const clock = setInterval(() => tick((n) => n + 1), 30_000);
    return () => (stop(), clearInterval(poll), clearInterval(clock));
  }, [reload, loadCatalog, loadQr, loadStock]);

  const acceptQr = async (r: QrRequestInfo) => {
    try {
      const res = await waiterApi.qrAccept(r.id);
      say(`Acceptée · ${qrPlace(r)}${res.request.orderNumber ? ` · N° ${pad(res.request.orderNumber)}` : ''} · envoyée en préparation`, true);
      setQrOpen(null);
      void reload();
    } catch (e) {
      if (!handleAuth(e)) say(messageOf(e));
    } finally {
      void loadQr();
    }
  };
  const rejectQr = async (r: QrRequestInfo, reason: string) => {
    try {
      await waiterApi.qrReject(r.id, reason);
      say(`Refusée · ${qrPlace(r)} · ${reason}`, true);
      setQrOpen(null);
    } catch (e) {
      if (!handleAuth(e)) say(messageOf(e));
    } finally {
      void loadQr();
    }
  };

  // ---- inactivity lock (the gateway also locks a phone left idle for 15 minutes)
  const lock = useCallback(async () => {
    try {
      await waiterApi.lock();
    } catch {
      // offline: the screen locks anyway; the gateway's idle lock ends the session
    }
    onLocked();
  }, [onLocked]);
  useEffect(() => {
    const ms = Math.max(60, session.lockAfterSeconds) * 1000;
    let last = Date.now();
    let timer = setTimeout(() => void lock(), ms);
    const bump = () => {
      last = Date.now();
      clearTimeout(timer);
      timer = setTimeout(() => void lock(), ms);
    };
    const visible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > ms) void lock();
    };
    // Any touch, key or click (keyboard-activated buttons only fire "click") counts as activity.
    const kinds = ['pointerdown', 'keydown', 'click'] as const;
    for (const k of kinds) window.addEventListener(k, bump, { passive: true, capture: true });
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(timer);
      for (const k of kinds) window.removeEventListener(k, bump, { capture: true });
      document.removeEventListener('visibilitychange', visible);
    };
  }, [lock, session.lockAfterSeconds]);

  // ---- submissions: frozen, resent unchanged until the gateway answers
  const settle = useCallback(
    (key: string, next: Draft) => {
      commitDrafts((l) => putDraft(l.filter((x) => x.key !== key), next));
      setCurrent((c) => (c && c.key === key ? next : c));
    },
    [commitDrafts],
  );

  const deliver = useCallback(
    async (d: Draft) => {
      if (!d.pending || inflight.current.has(d.key)) return;
      inflight.current.add(d.key);
      const send = d.pending.send;
      try {
        const res = await waiterApi.save(d.pending);
        const till = tillFromOrder(res.order);
        const clean: Draft = { key: res.order.id, till, pending: null, updatedAt: new Date().toISOString() };
        confirmedAt.current.set(res.order.id, res.position);
        commitDrafts((l) => l.filter((x) => x.key !== d.key));
        setCurrent((c) => (c && c.key === d.key ? clean : c));
        setReachable(true);
        say(send ? `Envoyé · ${placeOf(res.order)} · N° ${pad(res.order.number)}` : `Enregistré · ${placeOf(res.order)}`, true);
        void reload();
      } catch (e) {
        if (handleAuth(e)) return;
        if (isOffline(e)) {
          setReachable(false);
          return; // kept: resent with the same operation id
        }
        const code = e instanceof WaiterError ? e.code : '';
        if (code === 'version_conflict' || code === 'table_occupied' || code === 'order_already_submitted') {
          // Someone else changed the order (or opened this table): keep this phone's additions on top of theirs.
          try {
            let server: SharedOrder | undefined;
            if (d.till.orderId) server = await waiterApi.order(d.till.orderId);
            else {
              const s = await waiterApi.state();
              setState(s);
              server = s.orders.find((o) => o.mode === 'dine_in' && o.tableId === d.till.tableId && (o.status === 'open' || o.status === 'submitted'));
            }
            if (server && (server.status === 'open' || server.status === 'submitted')) {
              const merged: Draft = { key: server.id, till: rebase(d.till, server), pending: null, updatedAt: new Date().toISOString() };
              settle(d.key, merged);
              setCurrent((c) => (c && (c.key === d.key || c.key === server!.id) ? merged : c));
              say('Commande modifiée sur une autre caisse · vos ajouts sont conservés, vérifiez puis renvoyez.');
              return;
            }
          } catch {
            // fall through: keep the draft, ask to retry
          }
        }
        settle(d.key, { ...d, pending: null });
        say(messageOf(e));
      } finally {
        inflight.current.delete(d.key);
      }
    },
    [commitDrafts, handleAuth, reload, say, settle],
  );

  // Retry pending submissions (on a timer, and as soon as the gateway is back).
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  useEffect(() => {
    const run = () => draftsRef.current.filter((d) => d.pending).forEach((d) => void deliver(d));
    run();
    const t = setInterval(run, RETRY_MS);
    return () => clearInterval(t);
  }, [deliver, live, reachable]);

  const submit = useCallback(
    (send: boolean, approvalToken: string | null = null) => {
      if (!current || current.pending) return;
      const frozen = freeze({ ...current, updatedAt: new Date().toISOString() }, send, operationId(), approvalToken);
      putCurrent(frozen);
      void deliver(frozen);
    },
    [current, deliver, putCurrent],
  );

  // ---- keep an open, untouched order in step with the gateway; close it when it is paid or cancelled elsewhere
  useEffect(() => {
    if (!state || !current?.till.orderId) return;
    const server = state.orders.find((o) => o.id === current.till.orderId);
    if (!server) {
      if (state.position >= (confirmedAt.current.get(current.till.orderId) ?? 0) && !current.till.dirty && !current.pending) {
        setCurrent(null);
        say('Commande clôturée sur la caisse.');
      }
      return;
    }
    if (!current.till.dirty && !current.pending && server.version > (current.till.version ?? 0)) setCurrent({ ...current, till: tillFromOrder(server) });
  }, [state, current, say]);

  // ---- opening tickets
  const openTable = (t: TableCard) => {
    const existing = t.order ? drafts.find((d) => d.key === t.order!.id) : drafts.find((d) => d.till.tableId === t.id && !d.till.orderId);
    if (existing) return open(existing);
    if (t.order) return open({ key: t.order.id, till: tillFromOrder(t.order), pending: null, updatedAt: new Date().toISOString() });
    open(newDraft('dine_in', t.id, Math.min(2, Math.max(1, t.capacity)), `${Date.now().toString(36)}${localSeq.current++}`));
  };
  const openOrder = (o: SharedOrder) => open(drafts.find((d) => d.key === o.id) ?? { key: o.id, till: tillFromOrder(o), pending: null, updatedAt: new Date().toISOString() });
  const newTakeaway = () => open(newDraft('takeaway', null, 1, `${Date.now().toString(36)}${localSeq.current++}`));

  const markServed = async (o: SharedOrder) => {
    try {
      await waiterApi.served(o.id);
      say(`Servie · ${placeOf(o)}`, true);
      void reload();
    } catch (e) {
      if (!handleAuth(e)) say(messageOf(e));
    }
  };

  // ---- derived
  const orders = useMemo(() => state?.orders ?? [], [state]);
  const spaces = state?.floor.spaces.length ? state.floor.spaces : [{ id: 'salle', name: 'Salle' }];
  const curSpace = spaces.some((s) => s.id === space) ? space : spaces[0]!.id;
  const tables = useMemo(() => tableCards(state?.floor ?? null, orders, drafts), [state, orders, drafts]);
  const follow = useMemo(() => followed(orders), [orders]);
  const readyCount = follow.filter((o) => prepOf(o) === 'ready').length;
  const takeaway = orders.filter((o) => o.mode !== 'dine_in');
  const takeawayDrafts = drafts.filter((d) => !d.till.orderId && d.till.mode !== 'dine_in');
  const pendingCount = drafts.filter((d) => d.pending).length;
  const qrPending = (qr?.requests ?? []).filter((r) => r.status === 'pending');
  const qrDone = (qr?.requests ?? []).filter((r) => r.status !== 'pending').slice(0, 6);
  const qrCurrent = qrOpen ? (qr?.requests ?? []).find((r) => r.id === qrOpen) ?? null : null;
  const now = Date.now() + skew.current;
  const online = reachable && live;

  return (
    <div className="wt-screen" data-testid="waiter-service" data-online={online ? '1' : '0'} data-pending={pendingCount}>
      <header className="wt-header">
        <Mark name={session.branchName} sub={`${operator.name} · ${roleLabel(operator.role)}`} />
        <span data-testid="waiter-live" data-live={online ? '1' : '0'} className="wt-live" style={css({ background: online ? 'var(--sunken)' : 'var(--dangerSoft)', color: online ? 'var(--ink2)' : 'var(--dangerInk)' })}>
          <span style={css({ width: 7, height: 7, borderRadius: '50%', background: online ? 'var(--ok)' : 'var(--danger)', flex: 'none' })} />
          <span className="wt-live-label">{online ? (pendingCount ? `${pendingCount} en attente` : 'En direct') : 'Hors ligne'}</span>
        </span>
        <ThemeButton theme={theme} toggle={toggleTheme} />
        <button
          type="button"
          onClick={() => setMenu(true)}
          aria-label={`${operator.name} · verrouiller ou changer de serveur`}
          data-testid="waiter-operator"
          className="pos-press-90"
          style={css({ width: 44, height: 44, borderRadius: 22, background: 'var(--ink)', color: 'var(--canvas)', display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 600, flex: 'none' })}
        >
          {initials(operator.name)}
        </button>
      </header>

      {!online && (
        <div data-testid="waiter-offline" className="wt-banner">
          {pendingCount
            ? `Caisse injoignable · ${plural(pendingCount, 'envoi')} en attente, renvoyé${pendingCount > 1 ? 's' : ''} automatiquement. Rien n’est perdu.`
            : 'Caisse injoignable · vos saisies sont conservées sur ce téléphone.'}
        </div>
      )}

      <main className="wt-main" data-testid={`waiter-tab-${tab}`}>
        {tab === 'salle' && (
          <>
            <TitleRow title="Salle" sub={`${tables.filter((t) => t.state === 'free').length} libres · ${tables.filter((t) => t.state !== 'free').length} occupées`} />
            {spaces.length > 1 && (
              <div style={css({ marginBottom: 14 })}>
                <Segmented opts={spaces.map((s) => [s.id, s.name] as [string, string])} cur={curSpace} pick={setSpace} label="Espaces" testid="waiter-spaces" />
              </div>
            )}
            {!state ? (
              <Empty text="Chargement du plan de salle…" />
            ) : tables.length === 0 ? (
              <Empty text="Aucune table n’est définie : le plan de salle se crée sur la caisse (Tables & Salle)." />
            ) : (
              <div className="wt-tables" data-testid="waiter-tables">
                {tables
                  .filter((t) => t.spaceId === curSpace || !spaces.some((s) => s.id === t.spaceId))
                  .map((t) => (
                    <TableButton key={t.id} t={t} now={now} onTap={() => openTable(t)} />
                  ))}
              </div>
            )}
          </>
        )}

        {tab === 'emporter' && (
          <>
            <TitleRow title="À emporter" sub={`${takeaway.length} en cours`} />
            <Primary onClick={newTakeaway} testid="waiter-new-takeaway">
              <Icon d={IC.plus} size={18} w={2.2} /> Nouvelle commande à emporter
            </Primary>
            <div className="wt-cards" style={css({ marginTop: 14 })}>
              {takeawayDrafts.map((d) => (
                <OrderCard key={d.key} title={d.till.customerName ? `À emporter · ${d.till.customerName}` : 'À emporter'} sub="Brouillon non envoyé" right={<Pill text={d.pending ? 'Envoi…' : 'Brouillon'} tone="accent" />} onTap={() => open(d)} testid="waiter-draft-card" />
              ))}
              {takeaway.map((o) => (
                <OrderCard
                  key={o.id}
                  title={placeOf(o)}
                  sub={`N° ${pad(o.number)} · ${plural(o.itemCount, 'article')} · ${money(o.totalMinor)}`}
                  right={<Pill text={prepOf(o) ? PREP_LABEL[prepOf(o)!] : 'Non envoyée'} tone={prepTone(prepOf(o))} />}
                  onTap={() => openOrder(o)}
                  testid="waiter-takeaway-card"
                />
              ))}
              {!takeaway.length && !takeawayDrafts.length && <Empty text="Aucune commande à emporter en cours." />}
            </div>
          </>
        )}

        {tab === 'suivi' && (
          <>
            <TitleRow title="Suivi" sub={readyCount ? `${plural(readyCount, 'commande')} prête${readyCount > 1 ? 's' : ''}` : 'Préparations en cours'} />
            {(qr?.enabled || qrPending.length > 0 || qrDone.length > 0) && (
              <section data-testid="waiter-qr" data-pending={qrPending.length} style={css({ marginBottom: 18 })}>
                <div style={css({ display: 'flex', alignItems: 'center', gap: 10, margin: '2px 2px 10px' })}>
                  <span style={css({ flex: 1, fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' })}>Commandes clients · QR</span>
                  {qr && <Pill text={qr.cloudOnline ? (qr.mode === 'auto' ? 'Acceptation auto' : 'Validation') : 'QR indisponible'} tone={qr.cloudOnline ? 'muted' : 'danger'} />}
                </div>
                <div className="wt-cards">
                  {qrPending.map((r) => (
                    <OrderCard
                      key={r.id}
                      title={`${qrPlace(r)}${r.customerName ? ` · ${r.customerName}` : ''}`}
                      sub={`${plural(r.itemCount, 'article')} · ${money(r.totalMinor)} · il y a ${duration(r.receivedAt, now)}`}
                      right={<Pill text={QR_LABEL[r.status]} tone="accent" />}
                      onTap={() => setQrOpen(r.id)}
                      testid="waiter-qr-card"
                    />
                  ))}
                  {qrDone.map((r) => (
                    <OrderCard
                      key={r.id}
                      title={`${qrPlace(r)}${r.customerName ? ` · ${r.customerName}` : ''}`}
                      sub={r.status === 'rejected' ? `Refusée · ${r.reason ?? ''}` : `${r.orderNumber ? `N° ${pad(r.orderNumber)} · ` : ''}${r.decidedByName ?? ''}`}
                      right={<Pill text={QR_LABEL[r.status]} tone={r.status === 'rejected' || r.status === 'cancelled' ? 'muted' : r.status === 'ready' ? 'ok' : 'muted'} />}
                      onTap={() => setQrOpen(r.id)}
                      testid="waiter-qr-done"
                    />
                  ))}
                  {!qrPending.length && !qrDone.length && <Empty text="Aucune commande client pour le moment." />}
                </div>
              </section>
            )}
            <div className="wt-cards" data-testid="waiter-follow">
              {follow.map((o) => (
                <FollowCard key={o.id} o={o} now={now} onOpen={() => openOrder(o)} onServed={() => void markServed(o)} />
              ))}
              {!follow.length && <Empty text="Rien en préparation pour le moment." />}
            </div>
          </>
        )}
      </main>

      <nav className="wt-tabbar" aria-label="Navigation">
        {(
          [
            ['salle', 'Salle', IC.floor, 0],
            ['emporter', 'À emporter', IC.bag, takeawayDrafts.length],
            ['suivi', 'Suivi', IC.bell, readyCount + qrPending.length],
          ] as [Tab, string, string, number][]
        ).map(([id, label, icon, badge]) => (
          <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined} data-testid={`waiter-nav-${id}`} className="wt-tab" data-on={tab === id ? '1' : '0'}>
            <span style={css({ position: 'relative', display: 'grid' })}>
              <Icon d={icon} size={21} w={tab === id ? 2.1 : 1.8} />
              {badge > 0 && (
                <span data-testid={`waiter-badge-${id}`} style={css({ position: 'absolute', top: -6, right: -11, minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9, background: id === 'suivi' && !qrPending.length ? 'var(--ok)' : 'var(--accent)', color: 'var(--canvas)', fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center' })}>
                  {badge}
                </span>
              )}
            </span>
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {current && (
        <OrderScreen
          key={opened}
          draft={current}
          catalog={catalog}
          stock={stock}
          state={state}
          operator={operator}
          online={online}
          onChange={(till) => putCurrent({ ...current, till, updatedAt: new Date().toISOString() })}
          onSubmit={submit}
          onClose={() => setCurrent(null)}
          onDiscard={() => {
            commitDrafts((l) => l.filter((x) => x.key !== current.key));
            setCurrent(null);
          }}
          onBill={async (print, opId) => {
            const o = state?.orders.find((x) => x.id === current.till.orderId);
            if (!o) return;
            try {
              const r = await waiterApi.bill(o, opId, print);
              say(r.printed ? `Addition imprimée · ${r.printerName ?? ''}`.trim() : print ? 'Addition demandée · aucune imprimante réseau : la caisse l’imprimera.' : 'Addition demandée à la caisse.', true);
              void reload();
              return true;
            } catch (e) {
              if (!handleAuth(e)) say(messageOf(e));
              if (e instanceof WaiterError && e.code === 'version_conflict') void reload();
              return false;
            }
          }}
          say={say}
        />
      )}

      {qrCurrent && <QrSheet key={qrCurrent.id} r={qrCurrent} onClose={() => setQrOpen(null)} onAccept={() => acceptQr(qrCurrent)} onReject={(why) => rejectQr(qrCurrent, why)} />}

      {menu && (
        <Sheet title={operator.name} kicker={`${roleLabel(operator.role)} · ${session.deviceName}`} onClose={() => setMenu(false)} testid="waiter-menu">
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 10 })}>
            <Primary tone="ink" testid="waiter-switch" onClick={() => (setMenu(false), void lock())}>
              <Icon d={IC.swap} /> Changer de serveur
            </Primary>
            <Primary tone="sunken" testid="waiter-lock" onClick={() => (setMenu(false), void lock())}>
              <Icon d={IC.lock} /> Verrouiller
            </Primary>
            <UnpairButton
              onConfirm={async () => {
                try {
                  await waiterApi.unpair();
                } catch {
                  // already revoked or offline: forget it here anyway
                }
                setMenu(false);
                onUnpaired();
              }}
            />
            <p style={css({ margin: '4px 2px 0', fontSize: 12.5, lineHeight: 1.45, color: 'var(--ink2)' })}>
              Vos brouillons restent sur ce téléphone et réapparaissent à votre prochaine connexion. Verrouillage automatique après {Math.round(session.lockAfterSeconds / 60)} minutes d’inactivité.
            </p>
          </div>
        </Sheet>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ customer QR requests (Phase 2.4F)

const QR_LABEL: Record<QrRequestInfo['status'], string> = {
  pending: 'À valider',
  accepted: 'Acceptée',
  rejected: 'Refusée',
  preparing: 'En préparation',
  ready: 'Prête',
  served: 'Servie',
  cancelled: 'Annulée',
};

const qrPlace = (r: QrRequestInfo) => `Table ${r.tableNumber ?? '?'}${r.spaceName ? ` · ${r.spaceName}` : ''}`;

/** A customer's request: what they asked (with their notes), then accept (sent at once) or refuse with the design's reasons. */
function QrSheet({ r, onClose, onAccept, onReject }: { r: QrRequestInfo; onClose: () => void; onAccept: () => Promise<void>; onReject: (reason: string) => Promise<void> }) {
  const [step, setStep] = useState<'view' | 'reject'>('view');
  const [busy, setBusy] = useState(false);
  const [other, setOther] = useState('');
  const run = async (f: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await f();
    } finally {
      setBusy(false);
    }
  };
  const pending = r.status === 'pending';
  const footer = !pending ? undefined : step === 'view' ? (
    <>
      <TotalRow total={r.totalMinor} items={r.itemCount} />
      <div style={css({ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.6fr)', gap: 10, marginTop: 10 })}>
        <Primary tone="danger" testid="waiter-qr-reject" disabled={busy} onClick={() => setStep('reject')}>
          <Icon d={IC.close} /> Refuser
        </Primary>
        <Primary testid="waiter-qr-accept" disabled={busy} onClick={() => void run(onAccept)}>
          <Icon d={IC.send} /> {busy ? 'Envoi…' : 'Accepter et envoyer'}
        </Primary>
      </div>
    </>
  ) : (
    <div style={css({ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.6fr)', gap: 10 })}>
      <Primary tone="sunken" testid="waiter-qr-reject-back" disabled={busy} onClick={() => setStep('view')}>
        <Icon d={IC.back} /> Retour
      </Primary>
      <Primary tone="danger" testid="waiter-qr-reject-other" disabled={busy || !other.trim()} onClick={() => void run(() => onReject(other.trim()))}>
        Refuser · Autre motif
      </Primary>
    </div>
  );
  return (
    <Sheet title={qrPlace(r)} kicker={`Commande client${r.customerName ? ` · ${r.customerName}` : ''}`} onClose={onClose} testid="waiter-qr-sheet" footer={footer}>
      {step === 'view' ? (
        <div style={css({ display: 'flex', flexDirection: 'column', gap: 2 })} data-testid="waiter-qr-lines">
          {!pending && (
            <div style={css({ marginBottom: 10 })}>
              <Pill text={QR_LABEL[r.status]} tone={r.status === 'rejected' ? 'danger' : r.status === 'ready' ? 'ok' : 'muted'} />
              <p style={css({ margin: '8px 2px 0', fontSize: 13, color: 'var(--ink2)', lineHeight: 1.45 })}>
                {r.status === 'rejected'
                  ? `Refusée${r.decidedByName ? ` par ${r.decidedByName}` : ''} · ${r.reason ?? ''}`
                  : `${r.decidedVia === 'auto' ? 'Acceptée automatiquement' : `Acceptée${r.decidedByName ? ` par ${r.decidedByName}` : ''}`}${r.orderNumber ? ` · commande N° ${pad(r.orderNumber)}` : ''}`}
              </p>
            </div>
          )}
          {r.lines.map((l) => (
            <div key={l.productId} style={css({ display: 'flex', alignItems: 'baseline', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--line)' })}>
              <span style={css({ fontFamily: 'var(--serif)', fontSize: 20, minWidth: 30 })}>{l.quantity}×</span>
              <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 })}>
                <span style={css({ fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' })}>{l.name}</span>
                {l.note && <span style={css({ fontSize: 13, color: 'var(--accentInk)', fontStyle: 'italic', overflowWrap: 'anywhere' })}>« {l.note} »</span>}
              </span>
              <span style={css({ fontSize: 13.5, color: 'var(--ink2)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' })}>{money(l.unitPriceMinor * l.quantity)}</span>
            </div>
          ))}
          {pending && <p style={css({ margin: '10px 2px 0', fontSize: 12.5, color: 'var(--ink2)', lineHeight: 1.45 })}>Accepter ajoute ces articles à la commande de la table et les envoie en préparation (prix de la caisse).</p>}
        </div>
      ) : (
        <div style={css({ display: 'flex', flexDirection: 'column', gap: 10 })} data-testid="waiter-qr-reasons">
          <p style={css({ margin: '0 2px 4px', fontSize: 13, color: 'var(--ink2)' })}>Le motif est affiché au client.</p>
          {QR_REJECT_REASONS.map((why) => (
            <Primary key={why} tone="sunken" testid="waiter-qr-reason" disabled={busy} onClick={() => void run(() => onReject(why))}>
              {why}
            </Primary>
          ))}
          <input
            value={other}
            maxLength={120}
            onChange={(e) => setOther(e.target.value)}
            placeholder="Autre motif…"
            aria-label="Autre motif"
            data-testid="waiter-qr-reason-text"
            style={css({ height: 52, borderRadius: 16, background: 'var(--sunken)', padding: '0 16px', fontSize: 15, color: 'var(--ink)', outline: 'none' })}
          />
        </div>
      )}
    </Sheet>
  );
}

function UnpairButton({ onConfirm }: { onConfirm: () => Promise<void> }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Primary tone="danger" testid="waiter-unpair" onClick={() => (armed ? void onConfirm() : setArmed(true))}>
      <Icon d={IC.unlink} /> {armed ? 'Confirmer la dissociation' : 'Dissocier ce téléphone'}
    </Primary>
  );
}

function TitleRow({ title, sub }: { title: string; sub: string }) {
  return (
    <div style={css({ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, margin: '2px 2px 14px' })}>
      <h1 style={css({ margin: 0, fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 34, lineHeight: 1.02, letterSpacing: '-0.02em' })}>{title}</h1>
      <span style={css({ fontSize: 13, color: 'var(--ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{sub}</span>
    </div>
  );
}

export function Empty({ text }: { text: string }) {
  return <div style={css({ padding: '28px 12px', textAlign: 'center', color: 'var(--ink2)', fontSize: 14, lineHeight: 1.5 })}>{text}</div>;
}

/** The design's table states: free (raised), occupied (accent soft), bill requested (ink), plus "ready" (ok soft). */
function TableButton({ t, now, onTap }: { t: TableCard; now: number; onTap: () => void }) {
  const look = {
    free: { bg: 'var(--raised)', color: 'var(--ink)', subColor: 'var(--ink2)', shadow: 'var(--shTile)' },
    busy: { bg: 'var(--accentSoft)', color: 'var(--accentInk)', subColor: 'var(--accentInk)', shadow: 'none' },
    ready: { bg: 'var(--okSoft)', color: 'var(--ok)', subColor: 'var(--ok)', shadow: 'none' },
    bill: { bg: 'var(--ink)', color: 'var(--canvas)', subColor: 'var(--canvas)', shadow: 'none' },
  }[t.state];
  const sub = t.state === 'free' ? `${t.capacity} pl.` : t.state === 'bill' ? 'Addition' : t.state === 'ready' ? 'Prête' : duration(t.order!.createdAt, now);
  const label = { free: 'libre', busy: 'occupée', ready: 'commande prête', bill: 'addition demandée' }[t.state];
  return (
    <button
      type="button"
      onClick={onTap}
      data-table={t.number}
      data-state={t.state}
      aria-label={`Table ${t.number}, ${label}${t.order ? `, ${fmt(t.order.totalMinor)} dinars` : ''}`}
      className={`pos-press-95 wt-table wt-table-${t.shape}`}
      style={css({ background: look.bg, color: look.color, boxShadow: look.shadow })}
    >
      {t.draft && <span aria-hidden="true" title="Brouillon" style={css({ position: 'absolute', top: 9, right: 9, width: 9, height: 9, borderRadius: '50%', background: 'var(--accent)', boxShadow: '0 0 0 2px var(--raised)' })} />}
      <span style={css({ fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 })}>{t.number}</span>
      <span style={css({ fontSize: 11.5, fontWeight: 500, color: look.subColor, whiteSpace: 'nowrap' })}>{sub}</span>
      {t.order && t.state !== 'bill' && <span style={css({ fontSize: 11, fontWeight: 600, color: look.subColor, opacity: 0.85, fontVariantNumeric: 'tabular-nums' })}>{fmt(t.order.totalMinor)}</span>}
    </button>
  );
}

function OrderCard({ title, sub, right, onTap, testid }: { title: string; sub: string; right: ReactNode; onTap: () => void; testid: string }) {
  return (
    <button type="button" onClick={onTap} data-testid={testid} className="pos-press-985 wt-card" style={css({ display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' })}>
      <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 })}>
        <span style={css({ fontSize: 15.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{title}</span>
        <span style={css({ fontSize: 12.5, color: 'var(--ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{sub}</span>
      </span>
      {right}
    </button>
  );
}

function FollowCard({ o, now, onOpen, onServed }: { o: SharedOrder; now: number; onOpen: () => void; onServed: () => void }) {
  const status = prepOf(o);
  const ready = status === 'ready';
  return (
    <div className="wt-card" data-testid="waiter-follow-card" data-order={o.number} data-status={status ?? ''} style={css({ display: 'flex', flexDirection: 'column', gap: 10, boxShadow: ready ? '0 0 0 2px var(--ok), var(--shTile)' : 'var(--shTile)' })}>
      <button type="button" onClick={onOpen} style={css({ display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' })}>
        <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 })}>
          <span style={css({ fontSize: 15.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{placeOf(o)}</span>
          <span style={css({ fontSize: 12.5, color: 'var(--ink2)' })}>
            N° {pad(o.number)} · envoyée il y a {duration(o.lastSentAt ?? o.createdAt, now)}
          </span>
        </span>
        <Pill text={status ? PREP_LABEL[status] : '—'} tone={prepTone(status)} />
      </button>
      <div style={css({ display: 'flex', flexWrap: 'wrap', gap: 6 })}>
        {(o.prep ?? [])
          .filter((s) => s.status !== 'cancelled')
          .map((s) => (
            <span key={s.stationId} data-station={s.stationId} data-status={s.status} style={css({ display: 'inline-flex', gap: 6, alignItems: 'center', height: 30, padding: '0 11px', borderRadius: 11, background: s.status === 'ready' ? 'var(--okSoft)' : 'var(--sunken)', color: s.status === 'ready' ? 'var(--ok)' : 'var(--ink2)', fontSize: 12.5, fontWeight: 600 })}>
              {STATION_NAME[s.stationId] ?? s.stationId} · {PREP_LABEL[s.status]}
            </span>
          ))}
      </div>
      {ready && (
        <Primary tone="ink" testid="waiter-served" onClick={onServed}>
          <Icon d={IC.check} /> Marquer servie
        </Primary>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ order screen

interface OrderProps {
  draft: Draft;
  catalog: WaiterCatalog | null;
  stock: StockAvailability | null;
  state: WaiterState | null;
  operator: OperatorInfo;
  online: boolean;
  onChange: (t: Till) => void;
  onSubmit: (send: boolean, approvalToken?: string | null) => void;
  onClose: () => void;
  onDiscard: () => void;
  onBill: (print: boolean, opId: string) => Promise<boolean | undefined>;
  say: (m: string, ok?: boolean) => void;
}

function OrderScreen({ draft, catalog, stock, state, operator, online, onChange, onSubmit, onClose, onDiscard, onBill, say }: OrderProps) {
  const t = draft.till;
  const frozen = !!draft.pending;
  const products = useMemo(() => catalog?.products ?? [], [catalog]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const cats = useMemo(() => categories(products), [products]);
  const hue = useMemo(() => new Map(cats.map((c) => [c.id, c.hue])), [cats]);
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [cart, setCart] = useState(false);
  const [edit, setEdit] = useState<Product | null>(null);
  const [bill, setBill] = useState<string | null>(null);
  const [billBusy, setBillBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    rootRef.current?.animate([{ transform: 'translateX(28px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 340, easing: E });
  }, []);

  const server = state?.orders.find((o) => o.id === t.orderId) ?? null;
  const table = state?.floor.tables.find((x) => x.id === t.tableId) ?? null;
  const curCat = cats.some((c) => c.id === cat) ? cat : (cats[0]?.id ?? '');
  const shown = q.trim() ? searchProducts(products, q) : products.filter((p) => p.category === curCat);
  const sums = totals(t, byId, 0);
  const canCorrect = operator.permissions.includes('orders.cancel');
  const title = t.mode === 'dine_in' ? (table ? `Table ${table.number}` : 'Sur place') : t.customerName.trim() ? `À emporter · ${t.customerName.trim()}` : 'À emporter';
  const sub = t.orderId ? `N° ${pad(t.number)} · ${t.mode === 'dine_in' ? plural(t.covers, 'couvert') : 'à emporter'}` : 'Nouvelle commande';
  const status = server ? prepOf(server) : null;

  const change = (next: Till | null, refused?: string) => {
    if (frozen) return say('Envoi en cours · attendez la confirmation de la caisse.');
    if (next) onChange(next);
    else if (refused) say(refused);
  };
  // Phase 2.4F: a product switched off in the cloud catalog shows "Épuisé" and cannot be added (the design's rule).
  // Phase 2.4G: what is left of a tracked product beyond the other orders and this ticket (the design's "Reste N").
  const savedLines = t.orderId ? state?.orders.find((o) => o.id === t.orderId)?.lines : undefined;
  const left = (id: string) => {
    const x = stock?.items.find((i) => i.productId === id);
    if (!x?.tracked) return null;
    return x.quantity - (x.reserved - (savedLines?.find((l) => l.productId === id)?.quantity ?? 0)) - (t.lines.find((l) => l.productId === id)?.quantity ?? 0);
  };
  const add = (p: Product) => {
    if (p.unavailable) return say(`${p.name} · épuisé pour aujourd’hui`);
    const n = left(p.id);
    if (n !== null && n <= 0 && stock?.blockOversell !== false) return say(n + (t.lines.find((l) => l.productId === p.id)?.quantity ?? 0) <= 0 ? `${p.name} · rupture de stock` : `${p.name} · plus de stock au-delà de cette commande`);
    change(addProduct(t, p));
  };
  const step = (productId: string, d: number) => {
    const next = bump(t, productId, d);
    if (next || d > 0) return change(next);
    const l = t.lines.find((x) => x.productId === productId);
    if (l && canCorrect) return change(correctLine(t, productId, l.quantity - 1));
    change(null, 'Déjà envoyé en préparation · une correction se fait avec un responsable sur la caisse.');
  };
  const fresh = sums.fresh;
  const sendLabel = frozen ? (online ? 'Envoi…' : 'En attente de la caisse…') : fresh > 0 ? `Envoyer · ${plural(fresh, 'article')}` : 'Enregistrer';
  const canSend = !frozen && t.dirty && t.lines.some((l) => l.quantity > 0) && (t.mode !== 'dine_in' || !!t.tableId);
  const sendNow = () => onSubmit(fresh > 0);

  const cartBody = (
    <CartBody
      t={t}
      byId={byId}
      frozen={frozen}
      server={server}
      onStep={step}
      onEdit={(p) => setEdit(p)}
      onCovers={(c) => change({ ...t, covers: c, dirty: true })}
      onCustomer={(name) => change({ ...t, customerName: name.slice(0, 40), dirty: true })}
    />
  );
  const actions = (
    <div style={css({ display: 'flex', flexDirection: 'column', gap: 9 })}>
      <Primary onClick={sendNow} disabled={!canSend} testid="waiter-send">
        {frozen ? <span style={css({ width: 16, height: 16, borderRadius: '50%', border: '2px solid currentColor', borderTopColor: 'transparent', animation: 'dyspin 800ms linear infinite' })} /> : <Icon d={IC.send} />}
        {sendLabel}
      </Primary>
      {server && (
        <Primary
          tone="sunken"
          testid="waiter-bill"
          disabled={frozen || t.dirty}
          onClick={() => setBill(operationId())}
        >
          <Icon d={IC.receipt} /> {server.billRequestedAt ? 'Addition demandée · réimprimer' : 'Addition'}
        </Primary>
      )}
      {!t.orderId && t.dirty && !frozen && (
        <button type="button" data-testid="waiter-discard" onClick={onDiscard} style={css({ height: 40, fontSize: 13.5, fontWeight: 600, color: 'var(--dangerInk)' })}>
          Abandonner ce brouillon
        </button>
      )}
      {frozen && (
        <span data-testid="waiter-pending" style={css({ fontSize: 12.5, lineHeight: 1.4, color: 'var(--ink2)', textAlign: 'center' })}>
          Pas encore confirmé par la caisse · renvoyé automatiquement, sans doublon.
        </span>
      )}
    </div>
  );

  return (
    <div ref={rootRef} className="wt-order" data-testid="waiter-order" data-order-id={t.orderId ?? ''} data-frozen={frozen ? '1' : '0'} data-dirty={t.dirty ? '1' : '0'}>
      <header className="wt-header">
        <button type="button" onClick={onClose} aria-label="Retour" data-testid="waiter-back" className="pos-press-90" style={css({ width: 44, height: 44, borderRadius: 15, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none' })}>
          <Icon d={IC.back} size={19} w={2.1} />
        </button>
        <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', lineHeight: 1.15 })}>
          <span data-testid="waiter-order-title" style={css({ fontSize: 16.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{title}</span>
          <span style={css({ fontSize: 12, color: 'var(--ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{sub}</span>
        </span>
        {status && <Pill text={PREP_LABEL[status]} tone={prepTone(status)} />}
      </header>

      <div className="wt-order-body">
        <section className="wt-products">
          <div style={css({ display: 'flex', gap: 8, padding: '2px 14px 10px' })}>
            <label style={css({ position: 'relative', flex: 1, minWidth: 0 })}>
              <span style={css({ position: 'absolute', left: 14, top: 13, color: 'var(--ink2)', pointerEvents: 'none' })}>
                <Icon d={IC.search} size={18} />
              </span>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Rechercher un produit"
                aria-label="Rechercher un produit"
                data-testid="waiter-search"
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
          {!q.trim() && (
            <div className="wt-cats" role="tablist" aria-label="Catégories" data-testid="waiter-cats">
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
          <div className="wt-grid" data-testid="waiter-products">
            {!catalog && <Empty text="Chargement de la carte…" />}
            {catalog && !shown.length && <Empty text={q ? 'Aucun produit ne correspond.' : 'Aucun produit dans cette catégorie.'} />}
            {shown.map((p) => {
              const count = t.lines.find((l) => l.productId === p.id)?.quantity ?? 0;
              return (
                <Tile key={p.id} p={p} hue={hue.get(p.category) ?? 52} count={count} left={left(p.id)} onTap={() => add(p)} onLong={() => !frozen && setEdit(p)} />
              );
            })}
          </div>
        </section>

        <aside className="wt-cart-side" data-testid="waiter-cart-side">
          <div style={css({ padding: '4px 16px 0', fontFamily: 'var(--serif)', fontSize: 24, letterSpacing: '-0.02em' })}>Commande</div>
          <div style={css({ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 16px' })}>{cartBody}</div>
          <div style={css({ padding: '10px 16px 16px', borderTop: '1px solid var(--line)' })}>
            <TotalRow total={sums.total} items={sums.items} />
            {actions}
          </div>
        </aside>
      </div>

      <button type="button" className="wt-cartbar pos-press-985" data-testid="waiter-cartbar" onClick={() => setCart(true)} aria-label="Voir la commande">
        <span style={css({ minWidth: 30, height: 30, padding: '0 8px', borderRadius: 15, background: 'var(--accent)', color: 'var(--onAccent)', fontSize: 14, fontWeight: 700, display: 'grid', placeItems: 'center', fontVariantNumeric: 'tabular-nums' })}>{sums.items}</span>
        <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', lineHeight: 1.15 })}>
          <span style={css({ fontSize: 15, fontWeight: 600 })}>{frozen ? 'Envoi en attente…' : fresh > 0 ? `${plural(fresh, 'nouvel article')}` : 'Commande'}</span>
          <span style={css({ fontSize: 12, color: 'var(--dockInk2)' })}>{frozen ? 'Confirmation de la caisse' : 'Voir et envoyer'}</span>
        </span>
        <span style={css({ fontSize: 17, fontWeight: 600, fontVariantNumeric: 'tabular-nums' })}>{fmt(sums.total)}</span>
        <span style={css({ fontSize: 11, color: 'var(--dockInk2)' })}>DT</span>
      </button>

      {cart && (
        <Sheet
          title={title}
          kicker={sub}
          onClose={() => setCart(false)}
          testid="waiter-cart"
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

      {edit && (
        <CustomizeSheet
          p={edit}
          line={t.lines.find((l) => l.productId === edit.id) ?? null}
          onClose={() => setEdit(null)}
          onSave={(qty, note) => {
            const next = setLine(t, edit, qty, note);
            change(next, 'Impossible de descendre sous la quantité déjà envoyée.');
            if (next) setEdit(null);
          }}
        />
      )}

      {bill && server && (
        <Sheet title="Addition" kicker={`${placeOf(server)} · ${money(server.netMinor ?? server.totalMinor)}`} onClose={() => setBill(null)} testid="waiter-bill-sheet">
          <p style={css({ margin: '0 0 14px', fontSize: 14, lineHeight: 1.5, color: 'var(--ink2)' })}>
            L’addition provisoire s’imprime sur l’imprimante ticket réseau de la caisse. Le paiement se fait à la caisse.
          </p>
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 10 })}>
            <Primary
              testid="waiter-bill-print"
              disabled={billBusy}
              onClick={async () => {
                setBillBusy(true);
                const ok = await onBill(true, bill);
                setBillBusy(false);
                if (ok) setBill(null);
              }}
            >
              <Icon d={IC.receipt} /> {billBusy ? 'Envoi…' : 'Imprimer l’addition'}
            </Primary>
            {!server.billRequestedAt && (
              <Primary
                tone="sunken"
                testid="waiter-bill-request"
                disabled={billBusy}
                onClick={async () => {
                  setBillBusy(true);
                  const ok = await onBill(false, bill);
                  setBillBusy(false);
                  if (ok) setBill(null);
                }}
              >
                Signaler seulement à la caisse
              </Primary>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}

export function TotalRow({ total, items }: { total: number; items: number }) {
  return (
    <div style={css({ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: '0 2px 12px' })}>
      <span style={css({ fontSize: 13.5, color: 'var(--ink2)' })}>{plural(items, 'article')}</span>
      <span data-testid="waiter-total" style={css({ display: 'flex', alignItems: 'baseline', gap: 4 })}>
        <span style={css({ fontSize: 24, fontWeight: 600, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' })}>{fmt(total)}</span>
        <span style={css({ fontSize: 12, fontWeight: 500, color: 'var(--ink2)' })}>DT</span>
      </span>
    </div>
  );
}

/** The POS product tile (approved design): hue-tinted card, two-line name, price + DT, accent count badge. */
export function Tile({ p, hue, count, left = null, onTap, onLong }: { p: Product; hue: number; count: number; left?: number | null; onTap: () => void; onLong: () => void }) {
  const out = !!p.unavailable || (left !== null && left + count <= 0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const longFired = useRef(false);
  const down = () => {
    longFired.current = false;
    timer.current = setTimeout(() => {
      longFired.current = true;
      onLong();
    }, 480);
  };
  const up = () => clearTimeout(timer.current);
  return (
    <div
      role="button"
      tabIndex={0}
      data-tile={p.id}
      data-name={p.name}
      aria-label={`${p.name}, ${fmt(p.priceMinor)} dinars${count ? `, ${count} dans la commande` : ''}`}
      onClick={() => !longFired.current && onTap()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onTap())}
      onPointerDown={down}
      onPointerUp={up}
      onPointerLeave={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
      className="pos-press wt-tile"
      data-out={out ? '1' : undefined}
      data-left={left ?? undefined}
      style={css({ background: `oklch(var(--tL) var(--tC) ${hue})`, opacity: out ? 0.5 : 1 })}
    >
      <span style={css({ fontSize: 15, fontWeight: 600, letterSpacing: '-0.012em', lineHeight: 1.22, paddingRight: 28, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' })}>{p.name}</span>
      <span style={css({ marginTop: 'auto', display: 'flex', alignItems: 'baseline', gap: 3 })}>
        <span style={css({ fontSize: 16.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em' })}>{fmt(p.priceMinor)}</span>
        <span style={css({ fontSize: 11, fontWeight: 500, color: 'var(--ink2)' })}>DT</span>
        {out ? (
          <span style={css({ marginLeft: 'auto', fontSize: 11.5, fontWeight: 600, color: 'var(--ink2)', letterSpacing: '.01em' })}>Épuisé</span>
        ) : (
          left !== null && <span style={css({ marginLeft: 'auto', fontSize: 11.5, fontWeight: 600, color: left <= 3 ? 'var(--accentInk)' : 'var(--ink2)', letterSpacing: '.01em' })}>Reste {Math.max(0, left)}</span>
        )}
      </span>
      {count > 0 && (
        <span data-badge={p.id} style={css({ position: 'absolute', top: 10, right: 10, minWidth: 26, height: 26, padding: '0 7px', borderRadius: 13, background: 'var(--accent)', color: 'var(--onAccent)', fontSize: 13, fontWeight: 600, display: 'grid', placeItems: 'center', fontVariantNumeric: 'tabular-nums' })}>
          {count}
        </span>
      )}
    </div>
  );
}

export function Stepper({ value, onMinus, onPlus, disabled, label }: { value: number; onMinus: () => void; onPlus: () => void; disabled?: boolean; label: string }) {
  const btn = css({ width: 40, height: 40, borderRadius: 13, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none', opacity: disabled ? 0.45 : 1 });
  return (
    <span style={css({ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' })}>
      <button type="button" aria-label={`Retirer · ${label}`} onClick={onMinus} disabled={disabled} className="pos-press-90" style={btn}>
        <Icon d={IC.minus} size={16} w={2.3} />
      </button>
      <span style={css({ minWidth: 28, textAlign: 'center', fontSize: 16, fontWeight: 600, fontVariantNumeric: 'tabular-nums' })}>{value}</span>
      <button type="button" aria-label={`Ajouter · ${label}`} onClick={onPlus} disabled={disabled} className="pos-press-90" style={btn}>
        <Icon d={IC.plus} size={16} w={2.3} />
      </button>
    </span>
  );
}

interface CartProps {
  t: Till;
  byId: ReadonlyMap<string, Product>;
  frozen: boolean;
  server: SharedOrder | null;
  onStep: (productId: string, d: number) => void;
  onEdit: (p: Product) => void;
  onCovers: (c: number) => void;
  onCustomer: (name: string) => void;
}

function CartBody({ t, byId, frozen, server, onStep, onEdit, onCovers, onCustomer }: CartProps) {
  return (
    <div style={css({ display: 'flex', flexDirection: 'column', gap: 10 })} data-testid="waiter-cart-lines">
      {t.mode === 'dine_in' ? (
        <div style={css({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '4px 2px' })}>
          <span style={css({ fontSize: 14, color: 'var(--ink2)' })}>Couverts</span>
          <Stepper value={t.covers} label="couvert" disabled={frozen} onMinus={() => t.covers > 1 && onCovers(t.covers - 1)} onPlus={() => t.covers < MAX_COVERS && onCovers(t.covers + 1)} />
        </div>
      ) : (
        <input
          value={t.customerName}
          onChange={(e) => onCustomer(e.target.value)}
          disabled={frozen}
          placeholder="Nom du client (facultatif)"
          aria-label="Nom du client"
          data-testid="waiter-customer"
          style={css({ height: 46, borderRadius: 15, background: 'var(--sunken)', padding: '0 14px', fontSize: 15, color: 'var(--ink)', outline: 'none', userSelect: 'text' })}
        />
      )}
      {!t.lines.length && <Empty text="Touchez un produit pour l’ajouter. Appui long : quantité et instructions." />}
      {t.lines.map((l) => {
        const p = byId.get(l.productId);
        const unit = l.unitPriceMinor ?? p?.priceMinor ?? 0;
        const fresh = Math.max(0, l.quantity - l.sent);
        const voided = server?.lines.find((x) => x.productId === l.productId)?.voidedQuantity ?? 0;
        return (
          <div key={l.productId} data-line={l.productId} data-qty={l.quantity} data-sent={l.sent} style={css({ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', borderRadius: 18, background: 'var(--raised)', boxShadow: 'var(--shTile)' })}>
            <div style={css({ display: 'flex', alignItems: 'center', gap: 10 })}>
              <button type="button" disabled={!p || frozen} onClick={() => p && onEdit(p)} style={css({ flex: 1, minWidth: 0, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 2 })}>
                <span style={css({ fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{l.name}</span>
                <span style={css({ fontSize: 12.5, color: 'var(--ink2)', fontVariantNumeric: 'tabular-nums' })}>
                  {fmt(unit * l.quantity)} DT
                  {l.sent > 0 && ` · ${l.sent} envoyé${l.sent > 1 ? 's' : ''}`}
                  {fresh > 0 && l.sent > 0 && ` · ${fresh} nouveau${fresh > 1 ? 'x' : ''}`}
                  {voided > 0 && ` · ${voided} corrigé${voided > 1 ? 's' : ''}`}
                </span>
              </button>
              <Stepper value={l.quantity} label={l.name} disabled={frozen} onMinus={() => onStep(l.productId, -1)} onPlus={() => onStep(l.productId, 1)} />
            </div>
            {(l.note || (p && !frozen)) && (
              <button type="button" disabled={!p || frozen} onClick={() => p && onEdit(p)} data-testid="waiter-line-note" style={css({ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: l.note ? 'var(--accentInk)' : 'var(--ink3)', textAlign: 'left', minHeight: 24 })}>
                <Icon d={IC.edit} size={14} w={1.9} />
                <span style={css({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>{l.note || 'Ajouter une instruction'}</span>
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The design's "Instructions spéciales": quantity, the category's chips and a free note (80 characters). */
function CustomizeSheet({ p, line, onClose, onSave }: { p: Product; line: Till['lines'][number] | null; onClose: () => void; onSave: (qty: number, note: string) => void }) {
  const chips = noteSet(p.category);
  const initial = splitNote(line?.note ?? '', chips);
  const [qty, setQty] = useState(line?.quantity ?? 1);
  const [on, setOn] = useState<string[]>(initial.chips);
  const [text, setText] = useState(initial.text);
  const note = joinNote(on, text);
  return (
    <Sheet title={p.name} kicker={`${fmt(p.priceMinor)} DT · ${p.category}`} onClose={onClose} testid="waiter-customize">
      <div style={css({ display: 'flex', flexDirection: 'column', gap: 14 })}>
        <div style={css({ display: 'flex', alignItems: 'center', justifyContent: 'space-between' })}>
          <span style={css({ fontSize: 14, color: 'var(--ink2)' })}>
            Quantité{line && line.sent > 0 ? ` · ${line.sent} déjà envoyé${line.sent > 1 ? 's' : ''}` : ''}
          </span>
          <Stepper value={qty} label={p.name} onMinus={() => setQty((n) => Math.max(Math.max(1, line?.sent ?? 0), n - 1))} onPlus={() => setQty((n) => Math.min(99, n + 1))} />
        </div>
        <span style={css({ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' })}>Instructions spéciales</span>
        <div style={css({ display: 'flex', flexWrap: 'wrap', gap: 8 })}>
          {chips.map((c) => {
            const sel = on.includes(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={sel}
                onClick={() => setOn((l) => (sel ? l.filter((x) => x !== c) : [...l, c]))}
                className="pos-press-95"
                style={css({ height: 40, padding: '0 14px', borderRadius: 14, background: sel ? 'var(--accentSoft)' : 'var(--sunken)', color: sel ? 'var(--accentInk)' : 'var(--ink)', boxShadow: sel ? 'inset 0 0 0 1.5px var(--accent)' : 'none', fontSize: 14, fontWeight: 600, transition: 'background-color 180ms ease, box-shadow 180ms ease' })}
              >
                {c}
              </button>
            );
          })}
        </div>
        <input
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, MAX_NOTE))}
          placeholder="Autre instruction (ex. bien cuit)"
          aria-label="Autre instruction"
          data-testid="waiter-note-text"
          maxLength={MAX_NOTE}
          style={css({ height: 48, borderRadius: 15, background: 'var(--sunken)', padding: '0 14px', fontSize: 15, color: 'var(--ink)', outline: 'none', userSelect: 'text' })}
        />
        <span style={css({ fontSize: 12, color: 'var(--ink3)', textAlign: 'right' })}>
          {note.length}/{MAX_NOTE}
        </span>
        <Primary testid="waiter-customize-save" onClick={() => onSave(qty, note)}>
          <Icon d={IC.check} /> Valider · {fmt(p.priceMinor * qty)} DT
        </Primary>
      </div>
    </Sheet>
  );
}
