import { useCallback, useEffect, useRef, useState } from 'react';
import { initials, type PinOutcome, pressKey, roleLabel } from './operator';

/**
 * Phase 2.2C: the PIN dialog of the approved POS design (760×560 sheet, canvas side panel with serif title, 4 masked
 * slots, 3×4 keypad, shake on error, green on success). Physical keyboards are accepted. The PIN never leaves this
 * component except through onSubmit; it is never logged or kept after submission.
 */
export interface PinDialogProps {
  kicker: string;
  title: string;
  reason: string;
  head: string;
  headSub: string;
  icon: 'lock' | 'swap' | 'shield';
  operatorLabel: string;
  operator: { name: string; role: string } | null;
  pinLength: number;
  canCancel: boolean;
  onSubmit: (pin: string) => Promise<PinOutcome>;
  onCancel?: () => void;
  onDone?: () => void;
}

const ICONS = {
  lock: ['M5.5 11h13v9.5h-13z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3', 'M12 14.8v2.4'],
  swap: ['M4 8.5h13.5M14 5l3.5 3.5L14 12', 'M20 15.5H6.5M10 12l-3.5 3.5L10 19', ''],
  shield: ['M12 3l7 3v5.5c0 4.3-3 7.7-7 9.5-4-1.8-7-5.2-7-9.5V6z', 'M9 12l2 2 4-4', ''],
} as const;

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'] as const;

type Status = 'idle' | 'busy' | 'err' | 'ok';

export function PinDialog(props: PinDialogProps) {
  const { pinLength, onSubmit, onCancel, onDone, canCancel } = props;
  const [buffer, setBuffer] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState<{ text: string; tone: 'muted' | 'danger' | 'ok' }>({
    text: 'Saisie masquée · clavier physique accepté',
    tone: 'muted',
  });
  const [locked, setLocked] = useState(false);
  const dotsRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const shake = () =>
    dotsRef.current?.animate?.(
      [{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }],
      { duration: 340, easing: 'ease-out' },
    );

  const submit = useCallback(
    async (pin: string) => {
      setStatus('busy');
      const outcome = await onSubmit(pin);
      if (outcome.ok) {
        setStatus('ok');
        setMessage({ text: outcome.message, tone: 'ok' });
        timer.current = setTimeout(() => onDone?.(), 380);
        return;
      }
      setStatus('err');
      setLocked(outcome.locked);
      setMessage({ text: outcome.message, tone: 'danger' });
      shake();
      timer.current = setTimeout(() => {
        setBuffer('');
        setStatus('idle');
      }, 520);
    },
    [onSubmit, onDone],
  );

  const press = useCallback(
    (key: string) => {
      if (status !== 'idle') return;
      setBuffer((current) => {
        const next = pressKey(current, key, pinLength);
        if (next.length === pinLength && current.length !== pinLength) {
          clearTimeout(timer.current);
          timer.current = setTimeout(() => void submit(next), 150);
        }
        if (next !== current && locked) setLocked(false);
        return next;
      });
    },
    [status, pinLength, submit, locked],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && canCancel && onCancel) {
        onCancel();
        return;
      }
      if (/^\d$/.test(e.key) || e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        press(e.key);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press, canCancel, onCancel]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const dotColor = status === 'err' ? 'var(--danger)' : status === 'ok' ? 'var(--ok)' : 'var(--ink)';
  const ring = (i: number) =>
    status === 'err'
      ? 'inset 0 0 0 1.5px var(--danger)'
      : status === 'ok'
        ? 'inset 0 0 0 1.5px var(--ok)'
        : i === buffer.length
          ? 'inset 0 0 0 1.5px var(--accent)'
          : 'none';
  const msgColor = message.tone === 'danger' ? 'var(--dangerInk)' : message.tone === 'ok' ? 'var(--ok)' : 'var(--ink2)';
  const [d1, d2, d3] = ICONS[props.icon];

  return (
    <div className="pos-design fixed inset-0 z-[60] grid place-items-center p-4" data-testid="pin-dialog" data-pin-title={props.title}>
      <div
        aria-hidden="true"
        onClick={canCancel ? onCancel : undefined}
        style={{ position: 'absolute', inset: 0, background: 'var(--scrim)', animation: 'pos-fade-in 260ms ease' }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        className="pin-sheet"
        style={{
          position: 'relative',
          width: 'min(760px, 100%)',
          height: 'min(560px, 100%)',
          borderRadius: 28,
          background: 'var(--surface)',
          boxShadow: 'var(--shSheet)',
          overflow: 'hidden',
          display: 'flex',
          animation: 'pos-sheet-in 360ms cubic-bezier(.2,.9,.25,1)',
        }}
      >
        {/* Phase 2.4E: "pin-side" / "pin-pad" let the waiter app's phone layout (waiter.css, < 720 px) fold the side panel. */}
        <div className="pin-side" style={{ width: 300, flex: 'none', background: 'var(--canvas)', padding: '30px 26px 26px 28px', display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' }}>{props.kicker}</span>
          <span style={{ marginTop: 20, width: 60, height: 60, borderRadius: 20, background: 'var(--sunken)', display: 'grid', placeItems: 'center' }}>
            <svg width="26" height="26" viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
              <path d={d1} />
              <path d={d2} />
              {d3 && <path d={d3} />}
            </svg>
          </span>
          <h2 style={{ margin: '18px 0 0', fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 36, lineHeight: 1.04, letterSpacing: '-0.02em', textWrap: 'balance' }}>
            {props.title}
          </h2>
          <p style={{ margin: '10px 0 0', fontSize: 14, lineHeight: 1.45, color: 'var(--ink2)', textWrap: 'pretty' }}>{props.reason}</p>
          <div style={{ marginTop: 14, display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 12.5, lineHeight: 1.4, color: 'var(--ink2)' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" style={{ flex: 'none', marginTop: 1, fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
              <path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.7 4.7 0 0 0 7 18.5z" />
            </svg>
            <span>Les administrateurs se connectent par e-mail et mot de passe sur la console cloud, jamais par code PIN sur la caisse.</span>
          </div>
          {props.operator && (
            <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--ink2)' }}>{props.operatorLabel}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                <span
                  style={{ width: 42, height: 42, borderRadius: '50%', background: 'var(--ink)', color: 'var(--canvas)', display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 600, flex: 'none' }}
                >
                  {initials(props.operator.name)}
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, gap: 1 }}>
                  <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{props.operator.name}</span>
                  <span style={{ fontSize: 12.5, color: 'var(--ink2)' }}>{roleLabel(props.operator.role)}</span>
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="pin-pad" style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', padding: '22px 22px 22px 30px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, minHeight: 48 }}>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 3, paddingTop: 4 }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>{props.head}</span>
              <span style={{ fontSize: 12.5, color: 'var(--ink2)' }}>{props.headSub}</span>
            </span>
            {canCancel && (
              <button
                type="button"
                onClick={onCancel}
                aria-label="Annuler"
                data-testid="pin-cancel"
                className="active:scale-[.92]"
                style={{ width: 48, height: 48, borderRadius: 16, background: 'var(--sunken)', display: 'grid', placeItems: 'center', flex: 'none' }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }}>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </div>

          <div
            ref={dotsRef}
            role="status"
            aria-label={`${buffer.length} chiffre${buffer.length > 1 ? 's' : ''} saisi${buffer.length > 1 ? 's' : ''} sur ${pinLength}`}
            data-testid="pin-dots"
            data-filled={buffer.length}
            style={{ marginTop: 28, display: 'flex', justifyContent: 'center', gap: 12 }}
          >
            {Array.from({ length: pinLength }, (_, i) => (
              <span
                key={i}
                style={{ width: 64, height: 72, borderRadius: 21, background: 'var(--sunken)', boxShadow: ring(i), display: 'grid', placeItems: 'center', transition: 'box-shadow 180ms ease' }}
              >
                <span
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: '50%',
                    background: dotColor,
                    opacity: i < buffer.length ? 1 : 0,
                    transform: `scale(${i < buffer.length ? 1 : 0.3})`,
                    transition: 'opacity 140ms ease, transform 260ms cubic-bezier(.3,1.5,.5,1), background-color 200ms ease',
                  }}
                />
              </span>
            ))}
          </div>
          <span
            data-testid="pin-message"
            data-tone={message.tone}
            style={{ marginTop: 14, minHeight: 20, textAlign: 'center', fontSize: 13.5, fontWeight: 500, color: msgColor, transition: 'color 200ms ease' }}
          >
            {message.text}
          </span>

          <div
            style={{
              marginTop: 'auto',
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gridAutoRows: 64,
              gap: 10,
              opacity: locked || status === 'busy' ? 0.4 : 1,
              transition: 'opacity 200ms ease',
            }}
          >
            {KEYS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => press(k)}
                aria-label={k === '⌫' ? 'Effacer un chiffre' : k === 'C' ? 'Tout effacer' : k}
                data-testid={`pin-key-${k === '⌫' ? 'back' : k === 'C' ? 'clear' : k}`}
                className="active:scale-[.93]"
                style={{
                  borderRadius: 18,
                  background: 'var(--raised)',
                  boxShadow: 'var(--shTile)',
                  fontSize: k === 'C' ? 14 : 26,
                  fontWeight: 500,
                  color: k === 'C' ? 'var(--ink2)' : 'var(--ink)',
                  display: 'grid',
                  placeItems: 'center',
                  fontVariantNumeric: 'tabular-nums',
                  transition: 'transform 100ms ease',
                }}
              >
                {k === 'C' ? 'Effacer' : k}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
