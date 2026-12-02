import type { GatewaySnapshot } from '../bridge/contracts';

/**
 * Phase 2.3 (doc 21): in business mode, a till whose staff cannot be verified does not sell. While the gateway is
 * connected the PIN screen handles locking (StaffLayer); this covers the gap when it is not: nobody signed in and the
 * gateway either reported staff or never answered since the POS started (offline restart). The host enforces the same
 * rule on every sales command, so this screen is only the operator-facing side.
 */
export function businessLocked(snapshot: GatewaySnapshot | null): boolean {
  if (!snapshot) return true;
  const op = snapshot.operator;
  if (op.current) return false;
  if (snapshot.status.state === 'connected') return false; // StaffLayer shows the PIN screen when staff exists
  return op.required || !op.known;
}

export function BusinessLock({ snapshot }: { snapshot: GatewaySnapshot | null }) {
  const status = snapshot?.status;
  return (
    <div
      className="pos-design"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="blk-title"
      data-testid="business-lock"
      style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'var(--canvas)', display: 'grid', placeItems: 'center', padding: 32 }}
    >
      <div style={{ maxWidth: 560, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, textAlign: 'center' }}>
        <span style={{ width: 88, height: 88, borderRadius: '50%', boxShadow: 'inset 0 0 0 3px var(--accent)', display: 'grid', placeItems: 'center', color: 'var(--accent)' }}>
          <span aria-hidden style={{ width: 22, height: 22, borderRadius: '50%', border: '3px solid currentColor', borderRightColor: 'transparent', animation: 'dyspin .9s linear infinite' }} />
        </span>
        <h1 id="blk-title" style={{ margin: 0, fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 36, letterSpacing: '-0.02em' }}>
          Connexion à la passerelle…
        </h1>
        <p style={{ margin: 0, fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink2)' }}>
          La caisse est verrouillée tant que l’équipe ne peut pas être vérifiée. Elle se déverrouille dès que la passerelle de l’établissement répond
          {status?.gatewayUrl ? ` (${status.gatewayUrl})` : ''}.
        </p>
        {status?.lastError && <p style={{ margin: 0, fontSize: 13, color: 'var(--dangerInk)' }}>{status.lastError}</p>}
      </div>
    </div>
  );
}
