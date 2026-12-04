import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Business } from '../api';
import { useStockVm } from './stockVm';
import { StockView, StockViewCss } from './StockView';

interface Props {
  organizationId: string;
  business: Business;
  notify: (text: string) => void;
}

type Dlg = { icon: string; tone?: string; title: string; body: string; actions: { label: string; kind?: 'solid' | 'neg'; run: () => void }[] };

/**
 * Phase 2.4G (doc 28): "Vos stocks" — the approved design's stock screen (generated StockView: list, KPIs, filters,
 * inventory, history and the product drawer) on the cloud stock API, with the design's confirmation dialog.
 */
export function Stock({ organizationId, business, notify }: Props) {
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [dlgOn, setDlgOn] = useState(false);
  const dialog = useCallback((d: Dlg) => {
    setDlg(d);
    requestAnimationFrame(() => setDlgOn(true));
  }, []);
  const closeDialog = useCallback(() => setDlgOn(false), []);
  const vm = useStockVm({ organizationId, business, notify, dialog, closeDialog });
  const style = useMemo(() => <style>{StockViewCss}</style>, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (dlgOn) closeDialog();
      else vm.escape();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dlgOn, closeDialog, vm]);

  const tone = { neg: ['var(--neg)', 'var(--neg-soft)'], warn: ['var(--warn)', 'var(--warn-soft)'] }[dlg?.tone ?? ''] ?? ['var(--ink-2)', 'var(--hover)'];
  return (
    <div data-testid="stock-page">
      {style}
      <StockView vm={vm} />
      <div onClick={closeDialog} style={{ position: 'fixed', inset: 0, zIndex: 110, background: 'rgba(20,16,12,.4)', opacity: dlgOn ? 1 : 0, pointerEvents: dlgOn ? 'auto' : 'none', transition: 'opacity .3s' }} />
      <div
        role="dialog"
        aria-label={dlg?.title}
        data-testid="stock-dialog"
        style={{
          position: 'fixed', left: '50%', top: '50%', zIndex: 111, width: 'min(430px,calc(100vw - 32px))', transform: `translate(-50%,-50%) scale(${dlgOn ? 1 : 0.94})`,
          opacity: dlgOn ? 1 : 0, pointerEvents: dlgOn ? 'auto' : 'none', transition: 'opacity .25s ease,transform .4s cubic-bezier(.2,.9,.3,1.15)', background: 'var(--pop)',
          borderRadius: 24, boxShadow: 'var(--shadow-pop)', padding: 28,
        }}
      >
        <span style={{ width: 48, height: 48, borderRadius: 15, display: 'grid', placeItems: 'center', background: tone[1], color: tone[0] }}>
          <span style={{ fontFamily: "'Material Symbols Rounded'", fontWeight: 300, fontSize: 24, lineHeight: 1 }}>{dlg?.icon ?? 'info'}</span>
        </span>
        <div style={{ marginTop: 18, fontFamily: "'Instrument Serif',serif", fontSize: 30, lineHeight: 1.08, textWrap: 'pretty' }}>{dlg?.title}</div>
        <p style={{ margin: '10px 0 0', fontSize: 14, lineHeight: 1.55, color: 'var(--ink-2)', textWrap: 'pretty' }}>{dlg?.body}</p>
        <div style={{ display: 'flex', gap: 10, marginTop: 24, flexWrap: 'wrap' }}>
          {(dlg?.actions ?? []).map((a) => (
            <button
              key={a.label}
              onClick={a.run}
              style={{
                flex: '1 1 140px', height: 46, borderRadius: 14, fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap',
                background: a.kind === 'neg' ? 'var(--neg)' : a.kind === 'solid' ? 'var(--solid)' : 'transparent',
                color: a.kind === 'neg' ? '#fff' : a.kind === 'solid' ? 'var(--solid-ink)' : 'var(--ink)',
                border: `1px solid ${a.kind === 'neg' ? 'var(--neg)' : a.kind === 'solid' ? 'var(--solid)' : 'var(--line-2)'}`,
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
