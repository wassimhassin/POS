import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PrepStatus, PrepTicket } from '../bridge/contracts';
import { useTheme } from '../lib/theme';
import { KdsError, kdsApi, type KdsSession, subscribe } from './kdsApi';
import { clock, delay, elapsedMs, formatCode, type Lane, laneOf, nextStep, place, previousStep, sortTickets, STATUS_LABEL, stationName } from './kdsModel';

/**
 * Phase 2.4D (doc 25): the kitchen display (KDS), served by the branch gateway to any browser on the LAN. Built from
 * the approved POS design system: its tokens and both themes, Newsreader/Geist, the header chrome (mark, connection
 * pill, clock, theme switch), segmented controls with a sliding thumb, the card shadows and the design's easing.
 */

const E = 'cubic-bezier(.2,.9,.25,1)';
const STATION_KEY = 'kds.station';
const css = (s: CSSProperties) => s;

const IC = {
  cloud: 'M7 18.5h10.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.6 9.2 4.7 4.7 0 0 0 7 18.5z',
  off: 'M3 3l18 18M8.5 8.6A4.7 4.7 0 0 0 7 18.5h10.5c.5 0 1-.1 1.4-.25M20.6 15.3a4 4 0 0 0-2.5-4.75A5.5 5.5 0 0 0 10.2 6.6',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  exit: 'M14 4.5h4.5v15H14M10 16l4-4-4-4M14 12H3.5',
};

function Icon({ d, size = 18, w = 1.9 }: { d: string; size?: number; w?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ flex: 'none', fill: 'none', stroke: 'currentColor', strokeWidth: w, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
      {d.split('M').filter(Boolean).map((p, i) => (
        <path key={i} d={'M' + p} />
      ))}
    </svg>
  );
}

function readStation(): string | null {
  try {
    return localStorage.getItem(STATION_KEY);
  } catch {
    return null;
  }
}

export function KdsApp() {
  const { theme, toggle } = useTheme();
  const [session, setSession] = useState<KdsSession | null | undefined>(undefined);
  const [toast, setToast] = useState<{ msg: string; ok: boolean; id: number } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((msg: string, ok = false) => {
    clearTimeout(toastTimer.current);
    const id = Date.now();
    setToast({ msg, ok, id });
    toastTimer.current = setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 3200);
  }, []);

  useEffect(() => {
    kdsApi
      .session()
      .then(setSession)
      .catch((e: unknown) => setSession(e instanceof KdsError && e.status === 401 ? null : (prev) => prev ?? null));
  }, []);

  return (
    <div className="pos-design kds-root" data-testid="kds" data-paired={session ? '1' : '0'} data-theme={theme}>
      {session === undefined ? null : session === null ? (
        <Pairing onPaired={(s) => (setSession(s), say(`Écran associé · ${s.deviceName}`, true))} theme={theme} toggleTheme={toggle} />
      ) : (
        <Board session={session} onUnpaired={() => setSession(null)} say={say} theme={theme} toggleTheme={toggle} />
      )}
      <div
        role="status"
        aria-live="polite"
        style={css({
          position: 'fixed',
          top: 78,
          left: '50%',
          zIndex: 80,
          transform: `translate(-50%, ${toast ? '0px' : '-14px'})`,
          opacity: toast ? 1 : 0,
          pointerEvents: 'none',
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
          maxWidth: 'calc(100vw - 32px)',
        })}
      >
        <span style={css({ width: 24, height: 24, borderRadius: '50%', background: toast?.ok ? 'var(--ok)' : 'var(--accent)', display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--dock)' })}>
          <Icon d={IC.check} size={14} w={3} />
        </span>
        <span style={css({ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' })}>{toast?.msg}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ shared chrome

function ThemeButton({ theme, toggle }: { theme: string; toggle: () => void }) {
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Passer au thème clair' : 'Passer au thème sombre'}
      className="pos-press-90"
      style={css({ width: 46, height: 46, borderRadius: 23, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none', transition: 'transform 160ms ease' })}
    >
      {theme === 'dark' ? (
        <span style={css({ width: 10, height: 10, borderRadius: '50%', background: 'var(--ink)', boxShadow: '0 0 0 3px var(--sunken), 0 0 0 5px var(--ink)' })} />
      ) : (
        <span style={css({ width: 18, height: 18, borderRadius: '50%', boxShadow: 'inset 5px -3px 0 0 var(--ink)', transform: 'rotate(-15deg)' })} />
      )}
    </button>
  );
}

function Mark({ name, sub }: { name: string; sub: string }) {
  return (
    <div style={css({ display: 'flex', alignItems: 'center', gap: 11, flex: 'none', minWidth: 0 })}>
      <span style={css({ width: 38, height: 38, borderRadius: 12, background: 'var(--ink)', color: 'var(--canvas)', display: 'grid', placeItems: 'center', fontFamily: "'Newsreader',serif", fontStyle: 'italic', fontSize: 25, lineHeight: 1, paddingBottom: 4, flex: 'none' })}>
        {(name.trim()[0] ?? 'k').toLowerCase()}
      </span>
      <span className="kds-mark-text" style={css({ display: 'flex', flexDirection: 'column', lineHeight: 1.15, minWidth: 0 })}>
        <span style={css({ fontSize: 15, fontWeight: 600, letterSpacing: '-0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{name}</span>
        <span style={css({ fontSize: 12, color: 'var(--ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{sub}</span>
      </span>
    </div>
  );
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** The design's segmented control: a sunken track and a raised thumb that slides (360 ms). */
function Segmented<V extends string>({ opts, cur, pick, label, testid }: { opts: [V, string][]; cur: V; pick: (v: V) => void; label: string; testid: string }) {
  const i = Math.max(0, opts.findIndex((o) => o[0] === cur));
  return (
    <div
      role="tablist"
      aria-label={label}
      data-testid={testid}
      style={css({ position: 'relative', display: 'grid', gridTemplateColumns: `repeat(${opts.length}, minmax(0, 1fr))`, height: 52, borderRadius: 17, background: 'var(--sunken)', padding: 4, minWidth: 0 })}
    >
      <span
        aria-hidden="true"
        style={css({
          position: 'absolute',
          top: 4,
          bottom: 4,
          left: `calc(4px + ${i} * (100% - 8px) / ${opts.length})`,
          width: `calc((100% - 8px) / ${opts.length})`,
          borderRadius: 13,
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
          style={css({ position: 'relative', fontSize: 14.5, fontWeight: 600, padding: '0 14px', whiteSpace: 'nowrap', color: v === cur ? 'var(--ink)' : 'var(--ink2)', transition: 'color 200ms ease' })}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ pairing

function Pairing({ onPaired, theme, toggleTheme }: { onPaired: (s: KdsSession) => void; theme: string; toggleTheme: () => void }) {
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
      onPaired(await kdsApi.pair(code));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={css({ position: 'fixed', inset: 0, background: 'var(--canvas)', display: 'flex', flexDirection: 'column' })}>
      <header className="kds-header" style={css({ height: 70, flex: 'none', display: 'flex', alignItems: 'center', gap: 14, padding: '0 18px 0 26px' })}>
        <Mark name="Écran cuisine" sub="Non associé" />
        <div style={{ flex: 1 }} />
        <ThemeButton theme={theme} toggle={toggleTheme} />
      </header>
      <div style={css({ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center', padding: 16, overflowY: 'auto' })}>
        <div ref={boxRef} data-testid="kds-pair" style={css({ width: 'min(480px, 100%)', borderRadius: 28, background: 'var(--surface)', boxShadow: 'var(--shSheet)', padding: '28px 26px 22px', display: 'flex', flexDirection: 'column', gap: 16 })}>
          <span style={css({ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' })}>Écran de préparation</span>
          <h1 style={css({ margin: 0, fontFamily: "'Newsreader',serif", fontWeight: 400, fontSize: 36, lineHeight: 1.04, letterSpacing: '-0.02em' })}>Associer cet écran</h1>
          <p style={css({ margin: 0, fontSize: 14, lineHeight: 1.5, color: 'var(--ink2)' })}>
            Saisissez le code à usage unique créé sur la passerelle de la branche. Il est valable 10 minutes et détermine les postes affichés (cuisine, bar, comptoir).
          </p>
          <label style={css({ position: 'relative', display: 'flex', flexDirection: 'column' })}>
            <input
              value={code}
              onChange={(e) => (setCode(formatCode(e.target.value)), setErr(''))}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              autoFocus
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              inputMode="text"
              aria-label="Code d’appairage"
              data-testid="kds-code"
              placeholder="XXXX-XXXX"
              style={css({
                width: '100%',
                height: 70,
                borderRadius: 19,
                background: 'var(--sunken)',
                boxShadow: err ? 'inset 0 0 0 2px var(--danger)' : 'none',
                padding: '24px 16px 0',
                fontSize: 24,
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
          <span style={css({ minHeight: 18, fontSize: 12.5, color: err ? 'var(--dangerInk)' : 'var(--ink2)', padding: '0 6px' })}>{err || 'Le code est affiché par la commande « kds-pair » de la passerelle.'}</span>
          <button
            type="button"
            onClick={() => void submit()}
            data-testid="kds-pair-submit"
            className="pos-press-98"
            style={css({ height: 60, borderRadius: 19, background: 'var(--accent)', color: 'var(--onAccent)', fontSize: 16, fontWeight: 600, boxShadow: '0 12px 26px -14px var(--accent)', opacity: busy ? 0.6 : 1, transition: 'transform 140ms ease, opacity 200ms ease' })}
          >
            {busy ? 'Association…' : 'Associer l’écran'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the board

function Board({ session, onUnpaired, say, theme, toggleTheme }: { session: KdsSession; onUnpaired: () => void; say: (m: string, ok?: boolean) => void; theme: string; toggleTheme: () => void }) {
  const [station, setStation] = useState<string>(() => {
    const s = readStation();
    return s && (s === 'all' || session.stations.includes(s)) ? s : session.stations.length > 1 ? 'all' : (session.stations[0] ?? 'all');
  });
  const [lane, setLane] = useState<Lane>('active');
  const [tickets, setTickets] = useState<PrepTicket[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [live, setLive] = useState(true);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const skew = useRef(0); // the gateway's clock minus this device's (timers stay right on a badly set tablet)
  const revision = useRef(-1);
  const now = useNow(1000) + skew.current;
  const armed = useRef(0);
  const unpaired = useRef(onUnpaired);
  unpaired.current = onUnpaired;

  const load = useCallback(async () => {
    try {
      const r = await kdsApi.tickets(null);
      skew.current = Date.parse(r.serverTime) - Date.now();
      revision.current = r.revision;
      setTickets(r.tickets);
      setLoaded(true);
      setLive(true);
    } catch (e) {
      if (e instanceof KdsError && e.status === 401) return unpaired.current();
      setLive(false);
    }
  }, []);

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = subscribe(
      (rev) => {
        if (rev === revision.current) return;
        clearTimeout(timer);
        timer = setTimeout(() => void load(), 120);
      },
      setLive,
    );
    const poll = setInterval(() => void load(), 20_000); // the safety net if events are blocked on the network
    return () => {
      stop();
      clearInterval(poll);
      clearTimeout(timer);
    };
  }, [load]);

  const pickStation = (s: string) => {
    setStation(s);
    try {
      localStorage.setItem(STATION_KEY, s);
    } catch {
      // per-device convenience
    }
  };

  const move = async (t: PrepTicket, status: PrepStatus, label: string) => {
    if (busy.has(t.id)) return;
    setBusy((b) => new Set(b).add(t.id));
    try {
      const r = await kdsApi.setStatus(t, status);
      setTickets((all) => all.map((x) => (x.id === r.id ? r : x)));
      if (label) say(label, true);
    } catch (e) {
      if (e instanceof KdsError && e.status === 401) return onUnpaired();
      say(e instanceof KdsError && e.code === 'version_conflict' ? 'Bon déjà mis à jour sur un autre écran' : e instanceof Error ? e.message : String(e));
      void load();
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(t.id);
        return n;
      });
    }
  };

  const mine = useMemo(() => tickets.filter((t) => station === 'all' || t.stationId === station), [tickets, station]);
  const counts = useMemo(() => {
    const c = { active: 0, ready: 0, done: 0 };
    for (const t of mine) c[laneOf(t)]++;
    return c;
  }, [mine]);
  const shown = useMemo(() => sortTickets(mine.filter((t) => laneOf(t) === lane)), [mine, lane]);
  const late = mine.filter((t) => delay(t, now, session.delayMinutes[t.stationId] ?? 15) === 'late').length;
  const title = station === 'all' ? 'Préparation' : stationName(station);

  // New cards slide in (the design's staggered entrance) and glow once.
  const gridRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    const g = gridRef.current;
    if (!g || !loaded) return;
    const first = seen.current === null;
    const known = seen.current ?? new Set<string>();
    let i = 0;
    g.querySelectorAll<HTMLElement>('[data-ticket]').forEach((el) => {
      const id = el.dataset.ticket!;
      if (known.has(id)) return;
      known.add(id);
      el.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: Math.min(i++, 8) * 40, easing: E, fill: 'backwards' });
      if (!first) el.animate([{ boxShadow: '0 0 0 3px var(--accent), var(--shTile)' }, { boxShadow: 'var(--shTile)' }], { duration: 1600, easing: 'ease-out' });
    });
    seen.current = known;
  }, [shown, loaded]);
  useLayoutEffect(() => {
    gridRef.current?.querySelectorAll('[data-ticket]').forEach((el, i) =>
      el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: Math.min(i, 8) * 30, easing: E, fill: 'backwards' }),
    );
  }, [lane, station]);

  const d = new Date(now);
  const stationOpts: [string, string][] = session.stations.length > 1 ? [['all', 'Tout'], ...session.stations.map((s): [string, string] => [s, stationName(s)])] : [];

  return (
    <div style={css({ position: 'fixed', inset: 0, background: 'var(--canvas)', display: 'flex', flexDirection: 'column' })} data-station={station} data-live={live ? '1' : '0'}>
      <header className="kds-header" style={css({ minHeight: 70, flex: 'none', display: 'flex', alignItems: 'center', gap: 14, padding: '0 18px 0 26px' })}>
        <Mark name={session.branchName} sub={session.deviceName} />
        <div className="kds-stations" style={css({ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'center' })}>
          {stationOpts.length > 0 && <Segmented opts={stationOpts} cur={station} pick={pickStation} label="Poste" testid="kds-stations" />}
        </div>
        <span
          data-testid="kds-live"
          style={css({ height: 46, padding: '0 16px 0 14px', borderRadius: 23, background: live ? 'var(--sunken)' : 'var(--dangerSoft)', color: live ? 'var(--ink2)' : 'var(--dangerInk)', display: 'flex', alignItems: 'center', gap: 9, flex: 'none', transition: 'background-color 320ms ease, color 320ms ease' })}
        >
          <span style={css({ position: 'relative', width: 18, height: 18, display: 'grid', placeItems: 'center' })}>
            <Icon d={live ? IC.cloud : IC.off} />
            <span style={css({ position: 'absolute', right: -3, bottom: -2, width: 8, height: 8, borderRadius: '50%', background: live ? 'var(--ok)' : 'var(--danger)', boxShadow: `0 0 0 2px ${live ? 'var(--sunken)' : 'var(--dangerSoft)'}` })} />
          </span>
          <span className="kds-live-label" style={css({ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' })}>{live ? 'En direct' : 'Reconnexion…'}</span>
        </span>
        <div className="kds-clock" style={css({ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: 1.2, marginRight: 6, flex: 'none' })}>
          <span style={css({ fontSize: 16, fontWeight: 600, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em' })}>{d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
          <span style={css({ fontSize: 12, color: 'var(--ink2)' })}>{d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        </div>
        <ThemeButton theme={theme} toggle={toggleTheme} />
        <button
          type="button"
          aria-label="Dissocier cet écran"
          title="Dissocier cet écran"
          className="pos-press-90"
          onClick={() => {
            // Two taps: dissociating needs a new pairing code from the gateway.
            if (Date.now() - armed.current > 3000) {
              armed.current = Date.now();
              return say('Touchez encore pour dissocier cet écran');
            }
            void kdsApi.logout().finally(onUnpaired);
          }}
          data-testid="kds-logout"
          style={css({ width: 46, height: 46, borderRadius: 23, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none', color: 'var(--ink2)' })}
        >
          <Icon d={IC.exit} />
        </button>
      </header>
      <div className="kds-title" style={css({ flex: 'none', display: 'flex', alignItems: 'center', gap: 16, padding: '4px 24px 14px 30px', minWidth: 0, flexWrap: 'wrap', rowGap: 10 })}>
        <span style={css({ display: 'flex', alignItems: 'baseline', gap: 14, flex: 1, minWidth: 0 })}>
          <h1 style={css({ margin: 0, fontFamily: "'Newsreader',serif", fontWeight: 400, fontSize: 42, lineHeight: 1, letterSpacing: '-0.025em', whiteSpace: 'nowrap' })}>{title}</h1>
          <span data-testid="kds-summary" style={css({ fontFamily: "'Newsreader',serif", fontStyle: 'italic', fontSize: 19, color: late ? 'var(--dangerInk)' : 'var(--ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>
            {counts.active} en cours{late ? ` · ${late} en retard` : ''}
          </span>
        </span>
        <div style={css({ width: 'min(420px, 100%)', flex: 'none' })}>
          <Segmented<Lane>
            opts={[
              ['active', `En cours · ${counts.active}`],
              ['ready', `Prêts · ${counts.ready}`],
              ['done', `Terminés · ${counts.done}`],
            ]}
            cur={lane}
            pick={setLane}
            label="Bons"
            testid="kds-lanes"
          />
        </div>
      </div>
      <div className="kds-scroll" style={css({ flex: 1, minHeight: 0, overflowY: 'auto', padding: '2px 24px 24px' })}>
        {loaded && shown.length === 0 ? (
          <div data-testid="kds-empty" style={css({ height: '100%', minHeight: 260, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 8, color: 'var(--ink2)' })}>
            <span style={css({ fontFamily: "'Newsreader',serif", fontSize: 30, color: 'var(--ink)' })}>{lane === 'active' ? 'Aucun bon en attente' : lane === 'ready' ? 'Rien à servir' : 'Aucun bon terminé récemment'}</span>
            <span style={css({ fontSize: 14 })}>{lane === 'active' ? 'Les nouveaux bons apparaissent ici dès leur envoi depuis la caisse.' : 'Les bons terminés restent 15 minutes pour pouvoir être rappelés.'}</span>
          </div>
        ) : (
          <div ref={gridRef} className="kds-grid" data-testid="kds-tickets">
            {shown.map((t) => (
              <TicketCard key={t.id} t={t} now={now} limit={session.delayMinutes[t.stationId] ?? 15} showStation={station === 'all'} busy={busy.has(t.id)} move={move} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function TicketCard({ t, now, limit, showStation, busy, move }: { t: PrepTicket; now: number; limit: number; showStation: boolean; busy: boolean; move: (t: PrepTicket, s: PrepStatus, label: string) => void }) {
  const dl = delay(t, now, limit);
  const next = nextStep(t);
  const prev = previousStep(t);
  const kind = t.kind === 'void' ? { label: 'CORRECTION', sub: 'Retirer les quantités ci-dessous' } : t.kind === 'cancel' ? { label: 'ANNULATION', sub: 'Commande annulée · ne pas préparer' } : null;
  const timerColor = dl === 'late' ? 'var(--dangerInk)' : dl === 'soon' ? 'var(--accentInk)' : t.status === 'ready' ? 'var(--ok)' : 'var(--ink)';
  const pill: Record<PrepStatus, [string, string]> = {
    todo: ['var(--sunken)', 'var(--ink)'],
    preparing: ['var(--accentSoft)', 'var(--accentInk)'],
    ready: ['var(--okSoft)', 'var(--ok)'],
    served: ['var(--sunken)', 'var(--ink2)'],
    cancelled: ['var(--dangerSoft)', 'var(--dangerInk)'],
  };
  const sign = t.kind === 'order' ? '' : '−';
  const meta = [place(t), t.spaceName && t.mode === 'dine_in' ? t.spaceName : null, t.covers && t.mode === 'dine_in' ? `${t.covers} couv.` : null].filter(Boolean).join(' · ');
  const nextLabel = next ? (next.status === 'ready' ? `N° ${t.orderNumber} prêt` : next.status === 'served' ? `N° ${t.orderNumber} servi` : '') : '';
  return (
    <article
      data-ticket={t.id}
      data-status={t.status}
      data-kind={t.kind}
      data-delay={dl}
      data-order-no={t.orderNumber}
      data-station={t.stationId}
      aria-label={`Commande ${t.orderNumber}, ${STATUS_LABEL[t.status]}`}
      style={css({
        borderRadius: 22,
        background: 'var(--surface)',
        boxShadow: dl === 'late' ? 'inset 0 0 0 2.5px var(--danger), var(--shTile)' : 'var(--shTile)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        opacity: t.status === 'served' || t.status === 'cancelled' ? 0.72 : 1,
        transition: 'box-shadow 260ms ease, opacity 220ms ease',
      })}
    >
      <div style={css({ padding: '14px 16px 10px 18px', display: 'flex', gap: 12, alignItems: 'flex-start' })}>
        <div style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 })}>
          <span style={css({ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 })}>
            <span style={css({ fontFamily: "'Newsreader',serif", fontSize: 30, lineHeight: 1.05, letterSpacing: '-0.015em', fontVariantNumeric: 'lining-nums tabular-nums' })}>N° {String(t.orderNumber).padStart(3, '0')}</span>
            {t.round > 1 && t.kind === 'order' && <span style={css({ fontSize: 12.5, fontWeight: 600, color: 'var(--accentInk)', whiteSpace: 'nowrap' })}>suite {t.round}</span>}
          </span>
          <span style={css({ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{meta}</span>
          <span style={css({ fontSize: 12.5, color: 'var(--ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>
            {[showStation ? stationName(t.stationId) : null, t.operatorName ? `par ${t.operatorName.split(' ')[0]}` : null, new Date(t.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')}
          </span>
        </div>
        <div style={css({ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, flex: 'none' })}>
          <span data-testid="kds-timer" style={css({ fontSize: 22, fontWeight: 600, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em', color: timerColor, transition: 'color 320ms ease' })}>{clock(elapsedMs(t, now))}</span>
          <span style={css({ height: 26, padding: '0 10px', borderRadius: 9, background: pill[t.status][0], color: pill[t.status][1], fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap' })}>
            {dl === 'late' ? 'En retard' : STATUS_LABEL[t.status]}
          </span>
        </div>
      </div>
      {kind && (
        <div data-banner={t.kind} style={css({ margin: '0 12px 6px', padding: '10px 14px', borderRadius: 15, background: t.kind === 'cancel' ? 'var(--danger)' : 'var(--dangerSoft)', color: t.kind === 'cancel' ? '#FFF9F3' : 'var(--dangerInk)', display: 'flex', flexDirection: 'column', gap: 2 })}>
          <span style={css({ fontSize: 15, fontWeight: 700, letterSpacing: '.12em' })}>{kind.label}</span>
          <span style={css({ fontSize: 12.5 })}>{kind.sub}</span>
        </div>
      )}
      <ul style={css({ listStyle: 'none', margin: 0, padding: '4px 16px 12px', display: 'flex', flexDirection: 'column' })}>
        {t.lines.map((l, i) => (
          <li key={i} style={css({ display: 'flex', gap: 11, alignItems: 'flex-start', padding: '8px 0', boxShadow: i ? '0 -1px 0 var(--line)' : 'none' })}>
            <span style={css({ minWidth: 36, height: 32, padding: '0 6px', borderRadius: 11, background: t.kind === 'order' ? 'var(--sunken)' : 'var(--dangerSoft)', color: t.kind === 'order' ? 'var(--ink)' : 'var(--dangerInk)', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums', flex: 'none' })}>
              {sign}
              {l.quantity}
            </span>
            <span style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 4 })}>
              <span style={css({ fontSize: 17, fontWeight: 600, lineHeight: 1.25, textDecoration: t.kind === 'cancel' ? 'line-through' : 'none' })}>{l.name}</span>
              {l.note && <span style={css({ fontFamily: "'Newsreader',serif", fontStyle: 'italic', fontSize: 16, lineHeight: 1.3, color: 'var(--accentInk)' })}>« {l.note} »</span>}
            </span>
          </li>
        ))}
      </ul>
      {(next || prev) && (
        <div style={css({ marginTop: 'auto', display: 'flex', gap: 8, padding: '0 12px 12px' })}>
          {prev && (
            <button
              type="button"
              aria-label="Revenir à l’étape précédente"
              title="Revenir à l’étape précédente"
              data-action="back"
              disabled={busy}
              onClick={() => move(t, prev, '')}
              className="pos-press-94"
              style={css({ width: 60, height: 60, borderRadius: 19, background: 'var(--sunken)', color: 'var(--ink2)', display: 'grid', placeItems: 'center', flex: 'none', transition: 'transform 120ms ease' })}
            >
              <Icon d={IC.undo} size={20} />
            </button>
          )}
          {next && (
            <button
              type="button"
              data-action={next.status}
              disabled={busy}
              onClick={() => move(t, next.status, nextLabel)}
              className="pos-press-98"
              style={css({
                flex: 1,
                height: 60,
                borderRadius: 19,
                background: next.status === 'served' && t.kind === 'order' ? 'var(--ink)' : 'var(--accent)',
                color: next.status === 'served' && t.kind === 'order' ? 'var(--canvas)' : 'var(--onAccent)',
                fontSize: 17,
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 9,
                opacity: busy ? 0.6 : 1,
                boxShadow: next.status === 'served' ? 'none' : '0 12px 26px -14px var(--accent)',
                transition: 'transform 140ms ease, opacity 200ms ease',
              })}
            >
              {next.status !== 'preparing' && <Icon d={IC.check} size={18} w={2.4} />}
              {next.label}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
