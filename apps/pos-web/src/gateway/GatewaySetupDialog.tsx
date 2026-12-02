import { useState, type FormEvent } from 'react';
import { call } from '../bridge/bridge';
import type { EnrollmentCode, GatewayStatus } from '../bridge/contracts';
import { formatCode } from '../setup/setup';
import { presentStatus } from './shared';

interface Props {
  status: GatewayStatus | null;
  onClose: () => void;
  onEnrolled: (message: string) => void;
  onUnpaired: (message: string) => void;
}

const input = 'mt-1 h-12 w-full rounded-xl border border-line bg-surface px-3 font-mono text-base';

/**
 * Pairing: the administrator runs « Pos.Gateway enroll --name … » on the gateway PC, which prints a
 * one-time code and the certificate fingerprint. Both are typed here; nothing secret is stored in the app.
 */
export function GatewaySetupDialog({ status, onClose, onEnrolled, onUnpaired }: Props) {
  const [url, setUrl] = useState('https://');
  const [fingerprint, setFingerprint] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const paired = status !== null && status.state !== 'not_configured';
  const p = presentStatus(status);
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [discardPending, setDiscardPending] = useState(false);
  const pending = status?.pendingOperations ?? 0;
  const [newName, setNewName] = useState('Caisse 2');
  const [issued, setIssued] = useState<EnrollmentCode | null>(null);

  // Phase 2.3: one-time pairing code for a new till of the branch (entered in that till's setup wizard).
  const addTerminal = async () => {
    setBusy(true);
    setError(null);
    try {
      setIssued(await call('terminal.enrollCode', { name: newName.trim() }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // Replacement or reassignment of this till: forget the pairing AND this till's identity (a new one is created at
  // the next pairing). The administrator revokes the old identity on the gateway (« replace-terminal »).
  const unpair = async () => {
    setBusy(true);
    setError(null);
    try {
      await call('gateway.unpair', { confirm: true, discardPending });
      onUnpaired('Poste dissocié : révoquez son ancienne identité sur la passerelle, puis appairez-le à nouveau.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await call('gateway.enroll', { url: url.trim(), fingerprint: fingerprint.trim(), code: code.trim() });
      onEnrolled(`Poste appairé : ${r.terminalName} · ${r.branchName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/40 p-6" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="gw-title" className="w-full max-w-xl rounded-2xl bg-panel p-6 shadow-xl" data-testid="gateway-dialog">
        <h2 id="gw-title" className="text-xl font-bold">
          Passerelle de la succursale
        </h2>
        <dl className="mt-4 grid grid-cols-[140px_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-ink-muted">État</dt>
          <dd className="font-semibold">{p.label}</dd>
          {p.detail && (
            <>
              <dt className="text-ink-muted">Détail</dt>
              <dd>{p.detail}</dd>
            </>
          )}
          <dt className="text-ink-muted">Identité du poste</dt>
          <dd className="font-mono text-xs break-all" data-testid="terminal-id">
            {status?.terminalId ?? '—'}
          </dd>
          {paired && (
            <>
              <dt className="text-ink-muted">Adresse</dt>
              <dd className="font-mono text-xs">{status?.gatewayUrl}</dd>
            </>
          )}
        </dl>

        {!paired && (
          <form className="mt-5 flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
            <label className="text-sm font-semibold">
              Adresse de la passerelle
              <input className={input} value={url} onChange={(e) => setUrl(e.target.value)} data-testid="gw-url" autoComplete="off" />
            </label>
            <label className="text-sm font-semibold">
              Empreinte du certificat (SHA-256)
              <input className={input} value={fingerprint} onChange={(e) => setFingerprint(e.target.value)} data-testid="gw-fingerprint" autoComplete="off" />
            </label>
            <label className="text-sm font-semibold">
              Code d'appairage (usage unique)
              <input className={input} value={code} onChange={(e) => setCode(e.target.value)} data-testid="gw-code" autoComplete="off" />
            </label>
            {error && (
              <p className="text-sm font-semibold text-danger" role="alert" data-testid="gw-error">
                {error}
              </p>
            )}
            <button type="submit" disabled={busy} className="h-12 rounded-xl bg-brand font-semibold text-white disabled:opacity-50" data-testid="gw-enroll">
              {busy ? 'Appairage…' : 'Appairer ce poste'}
            </button>
          </form>
        )}

        {paired && status?.state === 'connected' && (
          <div className="mt-5 flex flex-col gap-3 rounded-xl border border-line p-4" data-testid="gw-add-terminal">
            <span className="text-sm font-semibold">Ajouter une caisse</span>
            {issued ? (
              <div className="flex flex-col gap-1">
                <span className="text-sm text-ink-muted">Code d'appairage pour « {issued.terminalName} » (usage unique, expire à {new Date(issued.expiresAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}) :</span>
                <span className="font-mono text-2xl font-bold tracking-wider select-text" data-testid="gw-new-code">
                  {formatCode(issued.code)}
                </span>
                <span className="text-sm text-ink-muted">Saisissez-le dans l'assistant d'installation de la nouvelle caisse (Caisse secondaire).</span>
              </div>
            ) : (
              <div className="flex gap-2">
                <input className={input} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} aria-label="Nom de la nouvelle caisse" data-testid="gw-new-name" />
                <button type="button" disabled={busy} onClick={() => void addTerminal()} className="mt-1 h-12 shrink-0 rounded-xl bg-brand px-4 font-semibold text-white disabled:opacity-50" data-testid="gw-new-code-issue">
                  Générer un code
                </button>
              </div>
            )}
            {error && !confirmUnpair && (
              <p className="text-sm font-semibold text-danger" role="alert">
                {error}
              </p>
            )}
          </div>
        )}

        {paired && (
          <div className="mt-5 rounded-xl border border-line p-4" data-testid="gw-unpair-section">
            {!confirmUnpair ? (
              <button type="button" onClick={() => setConfirmUnpair(true)} className="h-12 rounded-xl border border-danger px-4 font-semibold text-danger" data-testid="gw-unpair">
                Dissocier ce poste…
              </button>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-sm">
                  Ce poste oubliera la passerelle et son identité. Les commandes partagées restent sur la passerelle.
                </p>
                {pending > 0 && (
                  <label className="flex items-center gap-2 text-sm font-semibold text-danger">
                    <input type="checkbox" checked={discardPending} onChange={(e) => setDiscardPending(e.target.checked)} data-testid="gw-discard-pending" />
                    Abandonner {pending} opération(s) sans réponse de la passerelle (elles ont peut-être été appliquées)
                  </label>
                )}
                {error && (
                  <p className="text-sm font-semibold text-danger" role="alert" data-testid="gw-error">
                    {error}
                  </p>
                )}
                <button type="button" disabled={busy || (pending > 0 && !discardPending)} onClick={() => void unpair()} className="h-12 rounded-xl bg-danger font-semibold text-white disabled:opacity-50" data-testid="gw-unpair-confirm">
                  Confirmer la dissociation
                </button>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <button type="button" onClick={onClose} className="h-12 rounded-xl border border-line bg-surface px-6 font-semibold" data-testid="gw-close">
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
