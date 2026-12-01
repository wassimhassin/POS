import { useState } from 'react';
import type { SharedOrder } from '../bridge/contracts';
import { formatMoney } from '../lib/money';
import { CANCEL_REASONS, validReason } from './operator';

interface Props {
  order: SharedOrder;
  /** The signed-in operator may cancel alone; otherwise a manager's PIN is asked next. */
  needsApproval: boolean;
  busy: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

/** Phase 2.2C: reason for cancelling a shared order (sensitive action, design sheet style). */
export function CancelOrderDialog({ order, needsApproval, busy, onConfirm, onClose }: Props) {
  const [reason, setReason] = useState('');
  const ok = validReason(reason) && !busy;

  return (
    <div className="pos-design fixed inset-0 z-[55] grid place-items-center p-4" data-testid="cancel-dialog">
      <div aria-hidden="true" onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'var(--scrim)', animation: 'pos-fade-in 260ms ease' }} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-title"
        style={{
          position: 'relative',
          width: 'min(560px, 100%)',
          borderRadius: 28,
          background: 'var(--surface)',
          boxShadow: 'var(--shSheet)',
          padding: '28px 28px 24px',
          animation: 'pos-sheet-in 360ms cubic-bezier(.2,.9,.25,1)',
        }}
      >
        <span style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' }}>Opération sensible</span>
        <h2 id="cancel-title" style={{ margin: '10px 0 0', fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 32, lineHeight: 1.05, letterSpacing: '-0.02em' }}>
          Annuler la commande n°{order.number}
        </h2>
        <p style={{ margin: '8px 0 0', fontSize: 14, color: 'var(--ink2)' }}>
          {order.itemCount} article(s) · {formatMoney(order.totalMinor, order.currency)}
          {order.status === 'submitted' ? ' · déjà envoyée en préparation : prévenez la cuisine et le bar.' : ''}
        </p>

        <div style={{ marginTop: 18, display: 'flex', flexWrap: 'wrap', gap: 8 }} role="group" aria-label="Motif">
          {CANCEL_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setReason(r)}
              aria-pressed={reason === r}
              className="active:scale-[.96]"
              style={{
                height: 44,
                padding: '0 16px',
                borderRadius: 22,
                fontSize: 14,
                fontWeight: 500,
                background: reason === r ? 'var(--ink)' : 'var(--raised)',
                color: reason === r ? 'var(--canvas)' : 'var(--ink)',
                boxShadow: reason === r ? 'none' : 'var(--shTile)',
                transition: 'background-color 160ms ease, color 160ms ease',
              }}
            >
              {r}
            </button>
          ))}
        </div>
        <label style={{ display: 'block', marginTop: 14 }}>
          <span style={{ fontSize: 12.5, color: 'var(--ink2)' }}>Motif (obligatoire)</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, 200))}
            data-testid="cancel-reason"
            placeholder="Précisez le motif…"
            style={{ marginTop: 6, width: '100%', height: 48, borderRadius: 14, background: 'var(--sunken)', padding: '0 14px', fontSize: 15, outline: 'none' }}
          />
        </label>
        {needsApproval && (
          <p style={{ margin: '12px 0 0', fontSize: 13, color: 'var(--ink2)' }}>Un responsable devra saisir son code PIN pour autoriser l'annulation.</p>
        )}

        <div style={{ marginTop: 22, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            onClick={onClose}
            className="active:scale-[.96]"
            style={{ height: 52, padding: '0 22px', borderRadius: 26, background: 'var(--sunken)', fontSize: 15, fontWeight: 600 }}
          >
            Retour
          </button>
          <button
            type="button"
            disabled={!ok}
            onClick={() => onConfirm(reason.trim())}
            data-testid="cancel-confirm"
            className="active:scale-[.96]"
            style={{ height: 52, padding: '0 22px', borderRadius: 26, background: 'var(--danger)', color: 'var(--onAccent)', fontSize: 15, fontWeight: 600, opacity: ok ? 1 : 0.4 }}
          >
            {needsApproval ? 'Demander l’autorisation' : 'Annuler la commande'}
          </button>
        </div>
      </div>
    </div>
  );
}
