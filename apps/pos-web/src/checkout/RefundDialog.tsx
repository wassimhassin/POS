import { useState } from 'react';
import type { PaymentMethod, SharedOrder } from '../bridge/contracts';
import { validReason } from '../staff/operator';
import { fmt, METHOD_NAMES, parseRecv, payEdit } from './checkoutMath';

export const REFUND_REASONS = ['Erreur d’encaissement', 'Produit non servi', 'Réclamation client', 'Double paiement'] as const;

/** Refundable amount per method: paid minus already refunded with that method. */
export function refundable(order: SharedOrder): Record<PaymentMethod, number> {
  const r: Record<PaymentMethod, number> = { cash: 0, card: 0 };
  for (const p of order.payments ?? []) r[p.method] += p.amountMinor;
  for (const x of order.refunds ?? []) r[x.method] -= x.amountMinor;
  return r;
}

interface Props {
  order: SharedOrder;
  needsApproval: boolean;
  busy: boolean;
  onConfirm: (method: PaymentMethod, amountMinor: number, reason: string) => void;
  onClose: () => void;
}

/**
 * Phase 2.4A (doc 22): refund of a payment. The approved design has no refund screen; this sheet reuses the approved
 * sensitive-operation sheet (CancelOrderDialog: kicker, serif title, reason chips, mandatory reason) and the checkout's
 * method segment and amount keypad. A manager's PIN always follows (single-use approval, recorded in the history).
 */
export function RefundDialog({ order, needsApproval, busy, onConfirm, onClose }: Props) {
  const max = refundable(order);
  const methods = (['cash', 'card'] as const).filter((m) => max[m] > 0);
  const [method, setMethod] = useState<PaymentMethod>(methods[0] ?? 'cash');
  const [entry, setEntry] = useState('');
  const [reason, setReason] = useState('');
  const amount = entry ? parseRecv(entry) : max[method];
  const tooMuch = amount > max[method];
  const ok = validReason(reason) && amount > 0 && !tooMuch && !busy;

  return (
    <div className="pos-design fixed inset-0 z-[55] grid place-items-center p-4" data-testid="refund-dialog">
      <div aria-hidden="true" onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'var(--scrim)', animation: 'pos-fade-in 260ms ease' }} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="refund-title"
        style={{
          position: 'relative',
          width: 'min(600px, 100%)',
          maxHeight: '100%',
          overflowY: 'auto',
          borderRadius: 28,
          background: 'var(--surface)',
          boxShadow: 'var(--shSheet)',
          padding: '28px 28px 24px',
          animation: 'pos-sheet-in 360ms cubic-bezier(.2,.9,.25,1)',
        }}
      >
        <span style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--ink2)' }}>Opération sensible</span>
        <h2 id="refund-title" style={{ margin: '10px 0 0', fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 32, lineHeight: 1.05, letterSpacing: '-0.02em' }}>
          Rembourser la commande n°{order.number}
        </h2>
        <p style={{ margin: '8px 0 0', fontSize: 14, color: 'var(--ink2)' }}>
          {fmt(order.paidMinor ?? 0)} DT payés{order.refundedMinor ? ` · ${fmt(order.refundedMinor)} DT déjà remboursés` : ''}
        </p>

        <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', height: 52, padding: 4, borderRadius: 17, background: 'var(--sunken)', marginTop: 18 }}>
          <span
            style={{
              position: 'absolute',
              top: 4,
              bottom: 4,
              left: `calc(4px + ${method === 'cash' ? 0 : 1} * (100% - 8px) / 2)`,
              width: 'calc((100% - 8px) / 2)',
              borderRadius: 13,
              background: 'var(--raised)',
              boxShadow: 'var(--shTile)',
              transition: 'left 360ms cubic-bezier(.3,.9,.25,1)',
            }}
          />
          {(['cash', 'card'] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={max[m] <= 0}
              onClick={() => {
                setMethod(m);
                setEntry('');
              }}
              aria-pressed={m === method}
              data-testid={`refund-method-${m}`}
              style={{ position: 'relative', fontSize: 14, fontWeight: 600, color: m === method ? 'var(--ink)' : 'var(--ink2)', opacity: max[m] > 0 ? 1 : 0.4 }}
            >
              {METHOD_NAMES[m]} · {fmt(max[m])}
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 220px', gap: 16, marginTop: 14 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink2)' }}>Montant remboursé</span>
            <div
              style={{
                height: 70,
                borderRadius: 20,
                background: 'var(--sunken)',
                boxShadow: tooMuch ? 'inset 0 0 0 2px var(--danger)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                gap: 7,
                padding: '0 18px',
              }}
            >
              <span data-testid="refund-amount" style={{ fontFamily: 'var(--serif)', fontSize: 38, lineHeight: 1, color: entry ? 'var(--ink)' : 'var(--ink3)', fontVariantNumeric: 'tabular-nums lining-nums' }}>
                {fmt(amount)}
              </span>
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink2)' }}>DT</span>
            </div>
            <span style={{ fontSize: 12.5, color: tooMuch ? 'var(--dangerInk)' : 'var(--ink2)' }}>
              {tooMuch ? `Maximum ${fmt(max[method])} DT en ${METHOD_NAMES[method].toLowerCase()}` : entry ? 'Remboursement partiel' : 'Tout le montant payé par ce moyen'}
            </span>
            <span style={{ fontSize: 12.5, color: 'var(--ink2)', marginTop: 6 }}>Motif (obligatoire)</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Motif">
              {REFUND_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  aria-pressed={reason === r}
                  className="pos-press-95"
                  style={{
                    height: 40,
                    padding: '0 14px',
                    borderRadius: 20,
                    fontSize: 13.5,
                    fontWeight: 500,
                    background: reason === r ? 'var(--ink)' : 'var(--raised)',
                    color: reason === r ? 'var(--canvas)' : 'var(--ink)',
                    boxShadow: reason === r ? 'none' : 'var(--shTile)',
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, 200))}
              data-testid="refund-reason"
              placeholder="Précisez le motif…"
              style={{ width: '100%', height: 46, borderRadius: 14, background: 'var(--sunken)', padding: '0 14px', fontSize: 15, outline: 'none' }}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gridAutoRows: 52, gap: 6, alignContent: 'end' }}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'].map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setEntry((v) => payEdit(v, k))}
                aria-label={k === '⌫' ? 'Effacer' : k === ',' ? 'Virgule' : k}
                className="pos-press-94"
                style={{ borderRadius: 15, background: 'var(--raised)', boxShadow: 'var(--shTile)', fontSize: 21, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}
              >
                {k}
              </button>
            ))}
          </div>
        </div>
        {needsApproval && <p style={{ margin: '14px 0 0', fontSize: 13, color: 'var(--ink2)' }}>Un responsable devra saisir son code PIN pour autoriser le remboursement.</p>}

        <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" onClick={onClose} className="pos-press" style={{ height: 52, padding: '0 22px', borderRadius: 26, background: 'var(--sunken)', fontSize: 15, fontWeight: 600 }}>
            Retour
          </button>
          <button
            type="button"
            disabled={!ok}
            onClick={() => onConfirm(method, amount, reason.trim())}
            data-testid="refund-confirm"
            className="pos-press"
            style={{ height: 52, padding: '0 22px', borderRadius: 26, background: 'var(--danger)', color: 'var(--onAccent)', fontSize: 15, fontWeight: 600, opacity: ok ? 1 : 0.4 }}
          >
            Rembourser {fmt(amount)} DT
          </button>
        </div>
      </div>
    </div>
  );
}
