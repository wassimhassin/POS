/** The design's switch (Produits rows, editor options): 30×18 track, white knob sliding with a spring. */
export function Track({ on }: { on: boolean }) {
  return (
    <span style={{ position: 'relative', width: 30, height: 18, borderRadius: 9, flex: 'none', background: on ? 'var(--accent)' : 'var(--line-2)', transition: 'background .25s' }}>
      <span style={{ position: 'absolute', top: 2, left: on ? 14 : 2, width: 14, height: 14, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.25)', transition: 'left .35s cubic-bezier(.3,1.5,.5,1)' }} />
    </span>
  );
}

/** A labelled option row of the editor (the design's branch rows: name, sub-line, switch). */
export function OptionRow({ label, sub, on, onToggle, testid }: { label: string; sub: string; on: boolean; onToggle: () => void; testid: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      data-testid={testid}
      className="hov"
      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: '12px 14px', borderRadius: 12, textAlign: 'left' }}
    >
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{label}</span>
        <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.45 }}>{sub}</span>
      </span>
      <Track on={on} />
    </button>
  );
}
