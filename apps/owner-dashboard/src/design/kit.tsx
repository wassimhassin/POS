import type { CSSProperties, ReactNode } from 'react';
import type { Ui } from './dash';

/**
 * Phase 2.4H (doc 29): building blocks for the screens the approved design names but does not draw (Établissements,
 * Rapports, Abonnement, Paramètres), taken verbatim from its drawn screens: page head (eyebrow, serif title with an italic
 * word, lead), surface sections (24 px radius, ui.tp padding), list rows with hairlines, switches, segmented controls,
 * pill buttons, field labels and inputs, entrance animation `rise`.
 */

const MS: CSSProperties = { fontFamily: "'Material Symbols Rounded'", fontWeight: 300, lineHeight: 1 };
export const Icon = ({ name, size = 18, color, style }: { name: string; size?: number; color?: string; style?: CSSProperties }) => (
  <span aria-hidden style={{ ...MS, fontSize: size, color, ...style }}>
    {name}
  </span>
);

export function Page({ ui, children, testid }: { ui: Ui; children: ReactNode; testid?: string }) {
  return (
    <div data-testid={testid} style={{ display: 'flex', flexDirection: 'column', gap: ui.gap, animation: 'rise .5s cubic-bezier(.22,1,.36,1) both' }}>
      {children}
    </div>
  );
}

export function Head({ ui, eyebrow, title, em, sub, actions }: { ui: Ui; eyebrow: string; title: string; em: string; sub: ReactNode; actions?: ReactNode }) {
  return (
    <section style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24 }}>
      <div style={{ minWidth: 0, flex: '1 1 420px' }}>
        <div style={{ fontSize: 12, fontWeight: 500, letterSpacing: '.09em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>{eyebrow}</div>
        <h1 style={{ margin: '12px 0 0', fontFamily: "'Instrument Serif',serif", fontWeight: 400, fontSize: ui.h1, lineHeight: 1, letterSpacing: '-.015em' }}>
          {title} <em style={{ fontStyle: 'italic' }}>{em}</em>
        </h1>
        <p style={{ margin: '14px 0 0', maxWidth: 640, fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', textWrap: 'pretty' }}>{sub}</p>
      </div>
      {actions && <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
    </section>
  );
}

export function Section({ ui, title, sub, right, children, testid, delay = 0 }: { ui: Ui; title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; testid?: string; delay?: number }) {
  return (
    <section data-testid={testid} style={{ background: 'var(--surface)', borderRadius: 24, padding: ui.tp, minWidth: 0, animation: `rise .5s cubic-bezier(.22,1,.36,1) ${delay}s both` }}>
      {(title || right) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "'Instrument Serif',serif", fontSize: 28, lineHeight: 1.1 }}>{title}</div>
            {sub && <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 4, lineHeight: 1.45 }}>{sub}</div>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Row({ icon, iconC, title, sub, subC, right, onClick, testid, first }: { icon?: string; iconC?: string; title: ReactNode; sub?: ReactNode; subC?: string; right?: ReactNode; onClick?: () => void; testid?: string; first?: boolean }) {
  const body = (
    <>
      {icon && (
        <span style={{ width: 36, height: 36, borderRadius: 11, flex: 'none', display: 'grid', placeItems: 'center', background: 'var(--hover)', color: iconC ?? 'var(--ink-2)' }}>
          <Icon name={icon} />
        </span>
      )}
      <span style={{ flex: '1 1 200px', minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</span>
        {sub && <span style={{ display: 'block', fontSize: 12.5, color: subC ?? 'var(--ink-3)', marginTop: 3, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{sub}</span>}
      </span>
      {right}
    </>
  );
  const style: CSSProperties = { width: '100%', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '14px 0', borderTop: first ? 'none' : '1px solid var(--line)', textAlign: 'left' };
  return onClick ? (
    <button className="hov-row" data-testid={testid} onClick={onClick} style={style}>
      {body}
    </button>
  ) : (
    <div data-testid={testid} style={style}>
      {body}
    </div>
  );
}

export function Switch({ on, onToggle, label, disabled, testid }: { on: boolean; onToggle: () => void; label: string; disabled?: boolean; testid?: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} data-testid={testid} disabled={disabled} onClick={onToggle} style={{ padding: 6, margin: -6, opacity: disabled ? 0.55 : 1, cursor: disabled ? 'default' : 'pointer' }}>
      <span style={{ position: 'relative', display: 'block', width: 30, height: 18, borderRadius: 9, background: on ? 'var(--accent)' : 'var(--line-2)', transition: 'background .25s' }}>
        <span style={{ position: 'absolute', top: 2, left: on ? 14 : 2, width: 14, height: 14, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.2)', transition: 'left .3s cubic-bezier(.3,1.4,.5,1)' }} />
      </span>
    </button>
  );
}

export function Btn({ children, icon, onClick, kind = 'line', disabled, testid, busy }: { children: ReactNode; icon?: string; onClick?: () => void; kind?: 'solid' | 'line' | 'neg' | 'ghost'; disabled?: boolean; testid?: string; busy?: boolean }) {
  const s: Record<string, CSSProperties> = {
    solid: { background: 'var(--solid)', color: 'var(--solid-ink)', fontWeight: 600 },
    line: { background: 'var(--surface)', border: '1px solid var(--line-2)', fontWeight: 500 },
    neg: { background: 'transparent', border: '1px solid var(--line-2)', color: 'var(--neg)', fontWeight: 500 },
    ghost: { background: 'transparent', color: 'var(--ink-2)', fontWeight: 500 },
  };
  return (
    <button data-testid={testid} onClick={onClick} disabled={disabled || busy} style={{ height: 42, display: 'inline-flex', alignItems: 'center', gap: 8, padding: '0 14px', borderRadius: 14, fontSize: 13, whiteSpace: 'nowrap', opacity: disabled ? 0.5 : 1, ...s[kind] }}>
      {(icon || busy) && <Icon name={busy ? 'progress_activity' : icon!} style={busy ? { animation: 'spin 1s linear infinite' } : undefined} />}
      {children}
    </button>
  );
}

export function Seg<T extends string>({ value, options, onPick, testid }: { value: T; options: [T, string][]; onPick: (v: T) => void; testid?: string }) {
  return (
    <div data-testid={testid} style={{ display: 'inline-flex', gap: 2, padding: 3, borderRadius: 13, background: 'var(--hover)', maxWidth: '100%', overflowX: 'auto' }}>
      {options.map(([v, l]) => {
        const a = v === value;
        return (
          <button key={v} data-testid={testid ? `${testid}-${v}` : undefined} onClick={() => onPick(v)} style={{ height: 34, padding: '0 14px', borderRadius: 10, fontSize: 13, whiteSpace: 'nowrap', background: a ? 'var(--surface-2)' : 'transparent', color: a ? 'var(--ink)' : 'var(--ink-2)', boxShadow: a ? 'var(--shadow-sm)' : 'none', fontWeight: a ? 600 : 500 }}>
            {l}
          </button>
        );
      })}
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label style={{ display: 'block', minWidth: 0 }}>
      <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, fontSize: 12.5, fontWeight: 500, color: 'var(--ink-2)', marginBottom: 8, whiteSpace: 'nowrap' }}>
        <span>{label}</span>
        {hint && <span style={{ fontWeight: 400, color: 'var(--ink-3)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{hint}</span>}
      </span>
      {children}
      {error && (
        <span role="alert" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--neg)', marginTop: 7, animation: 'rise .3s ease both' }}>
          <Icon name="error" size={16} />
          {error}
        </span>
      )}
    </label>
  );
}

export const inputStyle = (bad = false): CSSProperties => ({
  width: '100%', height: 46, borderRadius: 12, border: `1px solid ${bad ? 'var(--neg)' : 'var(--line-2)'}`, background: 'var(--surface)', padding: '0 14px', fontSize: 14, outline: 0, color: 'var(--ink)',
});

export function Note({ icon, color = 'var(--ink-2)', bg = 'var(--hover)', children }: { icon: string; color?: string; bg?: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '13px 16px', borderRadius: 14, background: bg, fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-2)' }}>
      <Icon name={icon} color={color} />
      <span style={{ minWidth: 0 }}>{children}</span>
    </div>
  );
}

export function Pill({ children, c, bg }: { children: ReactNode; c: string; bg: string }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 24, padding: '0 10px', borderRadius: 999, fontSize: 12, fontWeight: 500, color: c, background: bg, whiteSpace: 'nowrap' }}>{children}</span>;
}

export const Dot = ({ c }: { c: string }) => <span style={{ width: 7, height: 7, borderRadius: '50%', background: c, flex: 'none' }} />;

export function Skel({ rows = 3 }: { rows?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk" style={{ height: 48, borderRadius: 14 }} />
      ))}
    </div>
  );
}

export function Empty({ icon, title, body, cta, run }: { icon: string; title: string; body: string; cta?: string; run?: () => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 10, padding: '36px 12px' }}>
      <span style={{ width: 52, height: 52, borderRadius: 16, display: 'grid', placeItems: 'center', background: 'var(--hover)', color: 'var(--ink-2)' }}>
        <Icon name={icon} size={24} />
      </span>
      <div style={{ fontFamily: "'Instrument Serif',serif", fontSize: 26, lineHeight: 1.1 }}>{title}</div>
      <p style={{ margin: 0, maxWidth: 420, fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)' }}>{body}</p>
      {cta && run && (
        <Btn kind="solid" onClick={run}>
          {cta}
        </Btn>
      )}
    </div>
  );
}
