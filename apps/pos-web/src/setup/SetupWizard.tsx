import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { call, logToHost } from '../bridge/bridge';
import type {
  ActivationResult,
  BranchStatus,
  DiscoveredGateway,
  LocalGatewayState,
  PairResult,
  PaperWidthMm,
  PrintDestination,
  PrinterInfo,
  SetupState,
} from '../bridge/contracts';
import { useGateway } from '../gateway/useGateway';
import {
  activationDescription,
  canFinish,
  formatCode,
  gatewayUrl,
  isCompleteCode,
  normalizeCode,
  type Role,
  STEPS,
  syncItems,
  syncPercent,
  validTerminalName,
} from './setup';

/**
 * Phase 2.3 (doc 21): the first-run wizard of the approved Windows POS design ("Configuration initiale"), wired to the
 * real installation: activation of the gateway on this PC with a cloud activation code (main till) or proof-verified
 * pairing with the branch's main till (secondary), terminal name, printers with a test page, then the real first
 * synchronization. In business mode it cannot be dismissed; the PIN lock screen follows.
 */
export function SetupWizard({ initial, onDone }: { initial: SetupState; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [role, setRole] = useState<Role | null>(initial.role);
  const [local, setLocal] = useState<LocalGatewayState | null>(null);
  const [activation, setActivation] = useState<ActivationResult | null>(null);
  const [paired, setPaired] = useState<PairResult | null>(
    initial.paired && initial.role ? { branchName: initial.branchName ?? '', terminalName: initial.terminalName ?? '', role: initial.role } : null,
  );
  const { snapshot } = useGateway();
  const [status, setStatus] = useState<BranchStatus | null>(null);
  const [resumed, setResumed] = useState(false);

  // Resume an interrupted installation where it stopped (the till is already paired, or its gateway already activated).
  useEffect(() => {
    if (resumed) return;
    setResumed(true);
    if (initial.paired) setStep(4);
  }, [initial.paired, resumed]);

  // Real diagnostics: the gateway of this PC (main till) and the branch as the paired gateway sees it.
  const connected = snapshot?.status.state === 'connected';
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (role !== 'secondary') {
        try {
          const l = await call('setup.localGateway', {}, 8_000);
          if (!stop) setLocal(l);
        } catch (e) {
          logToHost('warn', 'Local gateway probe failed', e instanceof Error ? e.message : String(e));
        }
      }
      if (connected) {
        try {
          const s = await call('gateway.branchStatus', {});
          if (!stop) setStatus(s);
        } catch {
          /* retried on the next tick */
        }
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 3_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [role, connected]);

  const isPaired = !!paired || initial.paired || (snapshot?.status.state ?? 'not_configured') !== 'not_configured';
  const activated = local?.state === 'ready';

  const canNext = useMemo(() => {
    switch (step) {
      case 0:
        return role !== null;
      case 1:
        return role === 'main' ? activated || isPaired : isPaired;
      case 2:
        return true;
      case 3:
        return isPaired;
      case 4:
        return true;
      default:
        return false;
    }
  }, [step, role, activated, isPaired]);

  const lockWhy = [
    role === null ? 'Choisissez le type d’installation.' : '',
    role === 'main' ? 'Activez la passerelle de ce poste pour continuer.' : 'Appairez cette caisse pour continuer.',
    '',
    'Enregistrez la caisse pour continuer.',
    '',
    '',
  ][step];

  const desc = step === 1 && role ? activationDescription(role) : STEPS[step]!.desc;

  return (
    <section
      className="pos-design"
      aria-label="Configuration initiale"
      data-testid="setup-wizard"
      data-step={step}
      style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'var(--canvas)', display: 'flex', flexDirection: 'column' }}
    >
      <header style={{ height: 84, flex: 'none', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto minmax(0,1fr)', alignItems: 'center', gap: 20, padding: '0 28px 0 44px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, minWidth: 0 }}>
          <span style={{ fontFamily: 'var(--serif)', fontSize: 25, letterSpacing: '-0.015em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {status?.businessName ?? activation?.businessName ?? 'PosSaaS'}
          </span>
          <span style={{ fontSize: 12.5, fontWeight: 600, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--ink2)' }}>Caisse</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <nav aria-label="Progression" style={{ display: 'flex', gap: 6 }}>
            {STEPS.map((s, i) => (
              <span key={s.kicker} aria-label={`Étape ${i + 1} : ${s.kicker}`} style={{ width: 58, height: 28, display: 'flex', alignItems: 'center', opacity: i <= step ? 1 : 0.55 }}>
                <span style={{ position: 'relative', width: '100%', height: 5, borderRadius: 3, background: 'var(--line)', overflow: 'hidden' }}>
                  <span
                    style={{
                      position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 3,
                      width: i < step ? '100%' : i === step ? '50%' : '0%',
                      background: i < step ? 'var(--ok)' : 'var(--accent)',
                      transition: 'width 520ms cubic-bezier(.3,.9,.25,1)',
                    }}
                  />
                </span>
              </span>
            ))}
          </nav>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink2)' }}>
            Étape {step + 1} sur {STEPS.length} · {STEPS[step]!.kicker}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
          <span
            data-testid="build-label"
            style={{ display: 'flex', alignItems: 'center', gap: 7, height: 32, padding: '0 12px', borderRadius: 11, background: 'var(--accentSoft)', color: 'var(--accentInk)', fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap' }}
          >
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--accent)' }} />
            Version {initial.version}
            {initial.mode === 'development' ? ' · développement' : ''}
          </span>
          {initial.mode === 'development' && (
            <button type="button" onClick={onDone} style={{ ...btn, height: 48, padding: '0 16px', borderRadius: 16, background: 'var(--sunken)', fontSize: 13.5 }}>
              Quitter l’assistant
            </button>
          )}
        </div>
      </header>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 44, padding: '8px 28px 0 44px' }}>
        <aside style={{ width: 380, flex: 'none', display: 'flex', flexDirection: 'column', padding: '26px 0 22px' }}>
          <span style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--accentInk)' }}>{STEPS[step]!.kicker}</span>
          <h1 style={{ margin: '12px 0 0', fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 46, lineHeight: 1.02, letterSpacing: '-0.03em' }}>{STEPS[step]!.title}</h1>
          <p style={{ margin: '16px 0 0', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink2)' }}>{desc}</p>
          <span style={{ flex: 1 }} />
          <Diagnostics role={role} local={local} snapshot={snapshot} status={status} />
        </aside>

        <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: 'auto', marginTop: 18, borderRadius: '28px 28px 0 0', background: 'var(--surface)', padding: '30px 32px' }}>
          {step === 0 && <WelcomeStep role={role} onRole={setRole} locked={isPaired} />}
          {step === 1 && role === 'main' && (
            <ActivationStep defaultCloudUrl={initial.defaultCloudUrl} local={local} result={activation} onActivated={setActivation} isPaired={isPaired} />
          )}
          {step === 1 && role === 'secondary' && <SecondaryPairStep paired={paired} onPaired={setPaired} />}
          {step === 2 && <EstablishmentStep activation={activation} status={status} paired={paired} snapshotBranch={snapshot?.status.branchName ?? null} />}
          {step === 3 && <TerminalStep role={role} paired={paired} onPaired={setPaired} />}
          {step === 4 && <PrintersStep />}
          {step === 5 && <FinalStep role={role} paired={paired} status={status} onDone={onDone} onEdit={setStep} />}
        </div>
      </div>

      {step < 5 && (
        <footer style={{ height: 88, flex: 'none', display: 'flex', alignItems: 'center', gap: 16, padding: '0 28px 0 44px', background: 'var(--surface)', boxShadow: '0 -1px 0 var(--line)' }}>
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            data-testid="setup-back"
            style={{ ...btn, height: 58, padding: '0 22px', borderRadius: 19, background: 'var(--sunken)', opacity: step === 0 ? 0.4 : 1 }}
          >
            Retour
          </button>
          <span style={{ flex: 1, textAlign: 'right', fontSize: 13.5, color: 'var(--ink2)' }}>{canNext ? '' : lockWhy}</span>
          <button
            type="button"
            disabled={!canNext}
            onClick={() => setStep((s) => s + 1)}
            data-testid="setup-next"
            style={{ ...btn, height: 62, padding: '0 30px', borderRadius: 20, background: canNext ? 'var(--accent)' : 'var(--sunken)', color: canNext ? 'var(--onAccent)' : 'var(--ink3)', fontSize: 16 }}
          >
            Continuer
          </button>
        </footer>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ shared bits

const btn: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9, fontWeight: 600, fontSize: 15, whiteSpace: 'nowrap', border: 0, cursor: 'pointer', touchAction: 'manipulation' };

const input: CSSProperties = { width: '100%', height: 66, borderRadius: 18, background: 'var(--raised)', boxShadow: 'inset 0 0 0 1px var(--line)', padding: '0 18px', fontSize: 16, fontWeight: 500, border: 0, outline: 'none', color: 'var(--ink)', userSelect: 'text' };

function Spinner({ size = 16 }: { size?: number }) {
  return <span aria-hidden style={{ width: size, height: size, borderRadius: '50%', border: '2px solid currentColor', borderRightColor: 'transparent', animation: 'dyspin .8s linear infinite', flex: 'none' }} />;
}

function Label({ children }: { children: ReactNode }) {
  return <span style={{ fontSize: 15.5, fontWeight: 600 }}>{children}</span>;
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" data-testid="setup-error" style={{ padding: '14px 18px', borderRadius: 18, background: 'var(--dangerSoft)', color: 'var(--dangerInk)', fontSize: 14, fontWeight: 500, lineHeight: 1.45 }}>
      {children}
    </div>
  );
}

function OkCard({ title, sub, rows }: { title: string; sub: string; rows: [string, string][] }) {
  return (
    <div data-testid="setup-ok" style={{ display: 'flex', gap: 18, alignItems: 'flex-start', padding: '20px 22px', borderRadius: 22, background: 'var(--okSoft)' }}>
      <span style={{ width: 52, height: 52, borderRadius: '50%', flex: 'none', background: 'var(--ok)', color: '#FFF9F3', display: 'grid', placeItems: 'center' }}>
        <Check />
      </span>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 17, fontWeight: 600, color: 'var(--ok)' }}>{title}</span>
          <span style={{ fontSize: 13, color: 'var(--ink2)' }}>{sub}</span>
        </span>
        {rows.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '10px 18px' }}>
            {rows.map(([k, v]) => (
              <span key={k} style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                <span style={{ fontSize: 12, color: 'var(--ink2)' }}>{k}</span>
                <span style={{ fontSize: 14.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>{v}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Check({ size = 24, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ fill: 'none', stroke: color, strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ------------------------------------------------------------------ left rail diagnostics (real state only)

function Diagnostics({ role, local, snapshot, status }: { role: Role | null; local: LocalGatewayState | null; snapshot: ReturnType<typeof useGateway>['snapshot']; status: BranchStatus | null }) {
  const gw = snapshot?.status;
  const rows: { k: string; st: string; sub: string; dot: string; color: string }[] = [];
  if (role !== 'secondary') {
    const s = local?.state;
    rows.push({
      k: 'Passerelle de ce poste',
      st: s === 'ready' ? 'Active' : s === 'setup' ? 'À activer' : s === 'absent' ? 'Introuvable' : 'Vérification…',
      sub: s === 'absent' ? 'Service PosSaaSGateway arrêté ou absent' : local?.fingerprint ? `Certificat ${local.fingerprint.slice(0, 16)}…` : '—',
      dot: s === 'ready' ? 'var(--ok)' : s === 'absent' ? 'var(--dangerInk)' : 'var(--accent)',
      color: s === 'ready' ? 'var(--ok)' : s === 'absent' ? 'var(--dangerInk)' : 'var(--accentInk)',
    });
  }
  const connected = gw?.state === 'connected';
  rows.push({
    k: 'Liaison caisse',
    st: !gw || gw.state === 'not_configured' ? 'Non appairée' : connected ? 'Connectée' : gw.state === 'offline' ? 'Hors ligne' : 'Connexion…',
    sub: gw?.gatewayUrl ? `${gw.branchName ?? ''} · ${gw.gatewayUrl}` : 'Aucune passerelle associée',
    dot: connected ? 'var(--ok)' : gw?.state === 'offline' ? 'var(--dangerInk)' : 'var(--ink3)',
    color: connected ? 'var(--ok)' : gw?.state === 'offline' ? 'var(--dangerInk)' : 'var(--ink2)',
  });
  rows.push({
    k: 'Cloud',
    st: !status ? '—' : status.cloudLinked && status.cloudLastSuccessAt ? 'Synchronisé' : status.cloudLinked ? 'En attente' : 'Non lié',
    sub: status?.cloudLastError ?? (status?.cloudLastSuccessAt ? `Dernier échange ${new Date(status.cloudLastSuccessAt).toLocaleTimeString('fr-FR')}` : 'Via la passerelle de l’établissement'),
    dot: status?.cloudLastSuccessAt ? 'var(--ok)' : status?.cloudLastError ? 'var(--dangerInk)' : 'var(--ink3)',
    color: status?.cloudLastSuccessAt ? 'var(--ok)' : 'var(--ink2)',
  });
  return (
    <div data-testid="setup-diagnostics" style={{ display: 'flex', flexDirection: 'column', borderRadius: 20, background: 'var(--surface)', padding: '4px 16px' }}>
      {rows.map((n) => (
        <div key={n.k} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 60, boxShadow: '0 1px 0 var(--line)' }}>
          <span style={{ width: 9, height: 9, borderRadius: '50%', flex: 'none', background: n.dot }} />
          <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{n.k}</span>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: n.color }}>{n.st}</span>
            </span>
            <span style={{ fontSize: 12, color: 'var(--ink2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.sub}</span>
          </span>
        </div>
      ))}
      <span style={{ padding: '9px 0 8px', fontSize: 11.5, color: 'var(--ink3)' }}>Diagnostic en direct · actualisé toutes les 3 s</span>
    </div>
  );
}

// ------------------------------------------------------------------ step 1: welcome

const MAIN_ICON = 'M4 6h16v10H4zM8 20h8M12 16v4';
const SECONDARY_ICON = 'M7 4h10v16H7zM11 17h2';

function WelcomeStep({ role, onRole, locked }: { role: Role | null; onRole: (r: Role) => void; locked: boolean }) {
  const langs = [
    { label: 'Français', sub: 'Langue de la caisse', on: true },
    { label: 'العربية', sub: 'Bientôt disponible', on: false },
    { label: 'English', sub: 'Bientôt disponible', on: false },
  ];
  const modes: { id: Role; title: string; desc: string; ic: string }[] = [
    { id: 'main', title: 'Caisse principale', desc: 'Ce poste héberge la passerelle de l’établissement (installée avec la caisse) et se connecte au cloud.', ic: MAIN_ICON },
    { id: 'secondary', title: 'Caisse secondaire', desc: 'Un poste supplémentaire qui se connecte à la caisse principale sur le réseau local.', ic: SECONDARY_ICON },
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 30, maxWidth: 720 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Label>Langue</Label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 10 }}>
          {langs.map((l) => (
            <button
              key={l.label}
              type="button"
              disabled={!l.on}
              aria-pressed={l.on}
              style={{
                ...btn, height: 76, borderRadius: 20, flexDirection: 'column', alignItems: 'flex-start', gap: 3, padding: '0 18px',
                background: l.on ? 'var(--accentSoft)' : 'var(--raised)', color: l.on ? 'var(--accentInk)' : 'var(--ink3)',
                boxShadow: l.on ? 'inset 0 0 0 2px var(--accent)' : 'inset 0 0 0 1px var(--line)', cursor: l.on ? 'default' : 'not-allowed',
              }}
            >
              <span style={{ fontSize: 17 }}>{l.label}</span>
              <span style={{ fontSize: 12, fontWeight: 500, opacity: 0.85 }}>{l.sub}</span>
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Label>Type d’installation</Label>
        {modes.map((m) => {
          const on = role === m.id;
          return (
            <button
              key={m.id}
              type="button"
              disabled={locked && !on}
              onClick={() => onRole(m.id)}
              data-testid={`role-${m.id}`}
              aria-pressed={on}
              style={{
                ...btn, justifyContent: 'flex-start', gap: 16, minHeight: 86, padding: '14px 20px', borderRadius: 22, textAlign: 'left', whiteSpace: 'normal',
                background: on ? 'var(--raised)' : 'transparent', boxShadow: on ? 'inset 0 0 0 2px var(--accent), var(--shTile)' : 'inset 0 0 0 1px var(--line)',
                opacity: locked && !on ? 0.45 : 1,
              }}
            >
              <span style={{ width: 48, height: 48, borderRadius: 15, flex: 'none', background: 'var(--canvas)', display: 'grid', placeItems: 'center' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }}>
                  <path d={m.ic} />
                </svg>
              </span>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontSize: 16, color: 'var(--ink)' }}>{m.title}</span>
                <span style={{ fontSize: 13.5, fontWeight: 400, color: 'var(--ink2)' }}>{m.desc}</span>
              </span>
              <span style={{ width: 24, height: 24, borderRadius: '50%', flex: 'none', boxShadow: on ? 'inset 0 0 0 7px var(--accent)' : 'inset 0 0 0 2px var(--line)' }} />
            </button>
          );
        })}
        {locked && <span style={{ fontSize: 13, color: 'var(--ink2)' }}>Cette caisse est déjà appairée : son type ne peut plus être modifié.</span>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ step 2 (main): activation of the gateway on this PC

type Phase = { label: string; state: 'wait' | 'run' | 'done' };

function Phases({ phases }: { phases: Phase[] }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '8px 20px', borderRadius: 22, background: 'var(--canvas)' }}>
      {phases.map((f) => (
        <div key={f.label} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 50, fontSize: 14, fontWeight: 500, color: f.state === 'wait' ? 'var(--ink3)' : 'var(--ink)' }}>
          <span style={{ width: 20, height: 20, flex: 'none', display: 'grid', placeItems: 'center', color: 'var(--accent)' }}>
            {f.state === 'done' && <Check size={18} color="var(--ok)" />}
            {f.state === 'run' && <Spinner />}
            {f.state === 'wait' && <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--ink3)' }} />}
          </span>
          {f.label}
        </div>
      ))}
    </div>
  );
}

function ActivationStep({
  defaultCloudUrl,
  local,
  result,
  onActivated,
  isPaired,
}: {
  defaultCloudUrl: string | null;
  local: LocalGatewayState | null;
  result: ActivationResult | null;
  onActivated: (r: ActivationResult) => void;
  isPaired: boolean;
}) {
  const [code, setCode] = useState('');
  const [cloudUrl, setCloudUrl] = useState(defaultCloudUrl ?? '');
  const [cloudPin, setCloudPin] = useState('');
  const [advanced, setAdvanced] = useState(!defaultCloudUrl);
  const [phase, setPhase] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const busy = phase >= 0;

  const go = useCallback(async () => {
    setError(null);
    if (!isCompleteCode(code)) {
      setError('Le code d’activation comporte 20 caractères (lettres et chiffres).');
      return;
    }
    if (!/^https:\/\/[^/\s]+\/?$/i.test(cloudUrl.trim())) {
      setError('Adresse du cloud invalide : https://… attendu (Options avancées).');
      return;
    }
    setPhase(0);
    const timer = setTimeout(() => setPhase(1), 600);
    try {
      const r = await call('setup.main.activate', { cloudUrl: cloudUrl.trim(), code: normalizeCode(code), cloudPin: cloudPin.trim() || null }, 90_000);
      onActivated(r);
      setPhase(3);
    } catch (e) {
      setError(message(e));
      setPhase(-1);
    } finally {
      clearTimeout(timer);
    }
  }, [code, cloudUrl, cloudPin, onActivated]);

  if (result || (local?.state === 'ready' && !busy)) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 720 }}>
        <OkCard
          title={result ? 'Passerelle activée' : 'Passerelle déjà activée'}
          sub={result ? 'Code vérifié par le cloud · ce poste sert l’établissement' : isPaired ? 'Cette caisse est appairée à la passerelle de ce poste.' : 'La passerelle de ce poste sert déjà un établissement.'}
          rows={result ? [['Organisation', result.organizationName], ['Enseigne', result.businessName], ['Établissement', result.branchName], ['Certificat', `${result.fingerprint.slice(0, 16)}…`]] : []}
        />
      </div>
    );
  }

  const phases: Phase[] = ['Connexion au service passerelle', 'Vérification du code auprès du cloud', 'Démarrage de la passerelle'].map((label, i) => ({
    label,
    state: phase > i ? 'done' : phase === i ? 'run' : 'wait',
  }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 720 }}>
      {local?.state === 'absent' && (
        <Alert>Le service passerelle (PosSaaSGateway) ne répond pas sur ce poste. Redémarrez le poste ou réinstallez la caisse ; une caisse secondaire n’en a pas besoin.</Alert>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Label>Code d’activation</Label>
        <div style={{ display: 'flex', gap: 10 }}>
          <input
            value={formatCode(code)}
            onChange={(e) => setCode(normalizeCode(e.target.value))}
            disabled={busy}
            placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
            aria-label="Code d’activation"
            data-testid="activation-code"
            autoComplete="off"
            spellCheck={false}
            style={{ ...input, flex: 1, minWidth: 0, height: 72, borderRadius: 20, padding: '0 22px', fontFamily: 'var(--serif)', fontSize: 28, letterSpacing: '.06em' }}
          />
          <button
            type="button"
            onClick={() => void go()}
            disabled={busy || local?.state !== 'setup'}
            data-testid="activate"
            style={{ ...btn, height: 72, padding: '0 26px', borderRadius: 20, fontSize: 15.5, background: busy || local?.state !== 'setup' ? 'var(--sunken)' : 'var(--ink)', color: busy || local?.state !== 'setup' ? 'var(--ink3)' : 'var(--raised)' }}
          >
            {busy && <Spinner />}
            {busy ? 'Activation…' : 'Activer'}
          </button>
        </div>
        <button type="button" onClick={() => setAdvanced((a) => !a)} style={{ ...btn, justifyContent: 'flex-start', height: 44, background: 'transparent', color: 'var(--ink2)', fontSize: 13.5, padding: 0 }}>
          {advanced ? '▾' : '▸'} Options avancées
        </button>
        {advanced && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10 }}>
            <input value={cloudUrl} onChange={(e) => setCloudUrl(e.target.value)} disabled={busy} placeholder="https://cloud.exemple.tn" aria-label="Adresse du cloud" data-testid="cloud-url" style={input} />
            <input value={cloudPin} onChange={(e) => setCloudPin(e.target.value)} disabled={busy} placeholder="Empreinte du certificat (facultatif)" aria-label="Empreinte du certificat du cloud" data-testid="cloud-pin" style={{ ...input, fontSize: 13 }} />
          </div>
        )}
      </div>
      {error && <Alert>{error}</Alert>}
      {busy && <Phases phases={phases} />}
    </div>
  );
}

// ------------------------------------------------------------------ step 2 (secondary): proof-verified pairing over the LAN

function SecondaryPairStep({ paired, onPaired }: { paired: PairResult | null; onPaired: (r: PairResult) => void }) {
  const [found, setFound] = useState<DiscoveredGateway[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(async () => {
    setSearching(true);
    setError(null);
    try {
      const list = await call('setup.discover', {});
      setFound(list);
      if (list.length === 1) setAddress(list[0]!.url);
    } catch (e) {
      setError(message(e));
    } finally {
      setSearching(false);
    }
  }, []);

  const pair = useCallback(async () => {
    setError(null);
    const url = gatewayUrl(address);
    if (!url) {
      setError('Adresse invalide : saisissez l’adresse IP de la caisse principale (ex. 192.168.1.20).');
      return;
    }
    if (!isCompleteCode(code)) {
      setError('Le code d’appairage comporte 20 caractères.');
      return;
    }
    setBusy(true);
    try {
      onPaired(await call('setup.secondary.pair', { url, code: normalizeCode(code) }, 60_000));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, [address, code, onPaired]);

  if (paired) {
    return (
      <div style={{ maxWidth: 720 }}>
        <OkCard title="Caisse appairée" sub="Passerelle vérifiée avec le code à usage unique" rows={[['Établissement', paired.branchName], ['Caisse', paired.terminalName]]} />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 720 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 20, borderRadius: 22, background: 'var(--raised)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>
        <Label>Réseau local</Label>
        <button
          type="button"
          onClick={() => void search()}
          disabled={searching || busy}
          data-testid="discover"
          style={{ ...btn, height: 52, borderRadius: 16, background: 'var(--sunken)', color: 'var(--ink)' }}
        >
          {searching && <Spinner />}
          {searching ? 'Recherche…' : 'Rechercher la caisse principale'}
        </button>
        {found && found.length === 0 && <span style={{ fontSize: 13, color: 'var(--ink2)' }}>Aucune caisse principale trouvée : saisissez son adresse ci-dessous.</span>}
        {found?.map((g) => (
          <button
            key={g.url}
            type="button"
            onClick={() => setAddress(g.url)}
            aria-pressed={address === g.url}
            style={{ ...btn, justifyContent: 'space-between', minHeight: 60, padding: '0 18px', borderRadius: 16, background: address === g.url ? 'var(--accentSoft)' : 'var(--surface)', boxShadow: address === g.url ? 'inset 0 0 0 2px var(--accent)' : 'none' }}
          >
            <span>{g.branchName}</span>
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink2)' }}>{g.address}</span>
          </button>
        ))}
        <input value={address} onChange={(e) => setAddress(e.target.value)} disabled={busy} placeholder="Adresse de la caisse principale (ex. 192.168.1.20)" aria-label="Adresse de la caisse principale" data-testid="gateway-address" style={input} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Label>Code d’appairage</Label>
        <input
          value={formatCode(code)}
          onChange={(e) => setCode(normalizeCode(e.target.value))}
          disabled={busy}
          placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
          aria-label="Code d’appairage"
          data-testid="pairing-code"
          autoComplete="off"
          spellCheck={false}
          style={{ ...input, height: 72, borderRadius: 20, padding: '0 22px', fontFamily: 'var(--serif)', fontSize: 28, letterSpacing: '.06em' }}
        />
        <span style={{ fontSize: 12.5, color: 'var(--ink2)' }}>Affiché sur la caisse principale : Passerelle › Ajouter une caisse. Valable 15 minutes.</span>
      </div>
      {error && <Alert>{error}</Alert>}
      <button
        type="button"
        onClick={() => void pair()}
        disabled={busy}
        data-testid="pair"
        style={{ ...btn, alignSelf: 'flex-start', height: 56, padding: '0 26px', borderRadius: 18, background: busy ? 'var(--sunken)' : 'var(--ink)', color: busy ? 'var(--ink3)' : 'var(--raised)' }}
      >
        {busy && <Spinner />}
        {busy ? 'Vérification de la passerelle…' : 'Appairer cette caisse'}
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ step 3: establishment

function EstablishmentStep({ activation, status, paired, snapshotBranch }: { activation: ActivationResult | null; status: BranchStatus | null; paired: PairResult | null; snapshotBranch: string | null }) {
  const org = status?.organizationName ?? activation?.organizationName ?? null;
  const business = status?.businessName ?? activation?.businessName ?? null;
  const branch = status?.branchName ?? activation?.branchName ?? paired?.branchName ?? snapshotBranch;
  return (
    <div style={{ display: 'flex', gap: 22, maxWidth: 900, alignItems: 'flex-start' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Label>Point de vente</Label>
        <div
          data-testid="establishment"
          style={{ display: 'flex', alignItems: 'center', gap: 14, minHeight: 68, padding: '0 20px', borderRadius: 20, background: 'var(--raised)', boxShadow: 'inset 0 0 0 2px var(--accent)' }}
        >
          <span style={{ width: 22, height: 22, borderRadius: '50%', boxShadow: 'inset 0 0 0 7px var(--accent)', flex: 'none' }} />
          <span style={{ flex: 1, fontSize: 16, fontWeight: 600 }}>{branch ?? 'Établissement en cours de lecture…'}</span>
          <span style={{ fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 9, background: 'var(--accentSoft)', color: 'var(--accentInk)' }}>Code d’activation</span>
        </div>
        <span style={{ fontSize: 13, color: 'var(--ink2)', lineHeight: 1.5 }}>
          L’établissement est déterminé par le code d’activation, généré pour un point de vente précis dans le tableau de bord. Pour un autre point de vente, générez un autre code.
        </span>
      </div>
      <div style={{ width: 300, flex: 'none', display: 'flex', flexDirection: 'column', gap: 10, padding: 20, borderRadius: 22, background: 'var(--canvas)' }}>
        {(
          [
            ['Organisation', org],
            ['Enseigne', business],
            ['Établissement', branch],
          ] as const
        ).map(([k, v]) => (
          <span key={k} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <span style={{ fontSize: 12, color: 'var(--ink2)' }}>{k}</span>
            <span style={{ fontSize: 15, fontWeight: 600 }}>{v ?? '—'}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ step 4: terminal name and registration

function TerminalStep({ role, paired, onPaired }: { role: Role | null; paired: PairResult | null; onPaired: (r: PairResult) => void }) {
  const [name, setName] = useState('Caisse 1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const register = useCallback(async () => {
    setError(null);
    if (!validTerminalName(name)) {
      setError('Nom de caisse : 1 à 40 caractères.');
      return;
    }
    setBusy(true);
    try {
      onPaired(await call('setup.main.register', { name: name.trim() }, 60_000));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, [name, onPaired]);

  if (paired) {
    return (
      <div style={{ maxWidth: 720 }}>
        <OkCard title="Caisse enregistrée" sub={role === 'secondary' ? 'Nom choisi sur la caisse principale' : 'Appairée à la passerelle de ce poste'} rows={[['Caisse', paired.terminalName], ['Établissement', paired.branchName]]} />
      </div>
    );
  }
  if (role !== 'main') return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 720 }}>
      <Label>Nom de la caisse</Label>
      <input value={name} onChange={(e) => setName(e.target.value)} disabled={busy} maxLength={40} aria-label="Nom de la caisse" data-testid="terminal-name" style={input} />
      {error && <Alert>{error}</Alert>}
      <button
        type="button"
        onClick={() => void register()}
        disabled={busy}
        data-testid="register"
        style={{ ...btn, alignSelf: 'flex-start', height: 56, padding: '0 26px', borderRadius: 18, background: busy ? 'var(--sunken)' : 'var(--ink)', color: busy ? 'var(--ink3)' : 'var(--raised)' }}
      >
        {busy && <Spinner />}
        {busy ? 'Enregistrement…' : 'Enregistrer la caisse'}
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ step 5: printers

function PrintersStep() {
  const [printers, setPrinters] = useState<PrinterInfo[] | null>(null);
  const [destinations, setDestinations] = useState<PrintDestination[]>([]);
  const [results, setResults] = useState<Record<string, { tone: 'ok' | 'danger'; text: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);

  const detect = useCallback(async () => {
    setDetecting(true);
    setError(null);
    try {
      const [p, d] = await Promise.all([call('printers.list', {}), call('print.destinations.list', {})]);
      setPrinters(p);
      setDestinations(d);
    } catch (e) {
      setError(message(e));
    } finally {
      setDetecting(false);
    }
  }, []);

  useEffect(() => void detect(), [detect]);

  const update = useCallback(async (d: PrintDestination, printerName: string | null, paperWidthMm: PaperWidthMm) => {
    try {
      const updated = await call('print.destinations.update', { id: d.id, printerName, paperWidthMm });
      setDestinations((all) => all.map((x) => (x.id === d.id ? updated : x)));
    } catch (e) {
      setError(message(e));
    }
  }, []);

  const test = useCallback(async (d: PrintDestination) => {
    if (!d.printerName) return;
    setResults((r) => ({ ...r, [d.id]: { tone: 'ok', text: 'Envoi…' } }));
    try {
      const r = await call('print.test', { printerName: d.printerName, paperWidthMm: d.paperWidthMm, destinationName: d.name }, 30_000);
      setResults((all) => ({
        ...all,
        [d.id]: r.outcome === 'sent' ? { tone: 'ok', text: 'Envoyé à l’imprimante : vérifiez le ticket.' } : { tone: 'danger', text: r.error ?? 'Échec de l’envoi.' },
      }));
    } catch (e) {
      setResults((all) => ({ ...all, [d.id]: { tone: 'danger', text: message(e) } }));
    }
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 820 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button type="button" onClick={() => void detect()} disabled={detecting} data-testid="detect-printers" style={{ ...btn, height: 54, padding: '0 22px', borderRadius: 17, background: 'var(--ink)', color: 'var(--raised)' }}>
          {detecting && <Spinner />}
          Détecter les imprimantes
        </button>
        <span style={{ fontSize: 13, color: 'var(--ink2)' }}>
          {printers === null ? '' : printers.length === 0 ? 'Aucune imprimante Windows installée : vous pourrez les configurer plus tard (Impression).' : `${printers.length} imprimante(s) Windows`}
        </span>
      </div>
      {error && <Alert>{error}</Alert>}
      {destinations.map((d) => {
        const result = results[d.id];
        return (
          <div key={d.id} data-testid={`destination-${d.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 18, borderRadius: 22, background: 'var(--raised)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', background: d.printerName ? 'var(--ok)' : 'var(--ink3)' }} />
              <span style={{ flex: 1, fontSize: 16, fontWeight: 600 }}>{d.name}</span>
              <button
                type="button"
                disabled={!d.printerName}
                onClick={() => void test(d)}
                data-testid={`test-${d.id}`}
                style={{ ...btn, height: 48, padding: '0 18px', borderRadius: 15, background: d.printerName ? 'var(--accentSoft)' : 'var(--sunken)', color: d.printerName ? 'var(--accentInk)' : 'var(--ink3)', fontSize: 14 }}
              >
                Imprimer un test
              </button>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <select
                value={d.printerName ?? ''}
                onChange={(e) => void update(d, e.target.value || null, d.paperWidthMm)}
                aria-label={`Imprimante ${d.name}`}
                style={{ ...input, flex: 1, minWidth: 240, height: 52, borderRadius: 15, fontSize: 15 }}
              >
                <option value="">Aucune imprimante</option>
                {printers?.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                    {p.isAvailable ? '' : ` (${p.status})`}
                  </option>
                ))}
              </select>
              {([58, 80] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={d.paperWidthMm === w}
                  onClick={() => void update(d, d.printerName, w)}
                  style={{ ...btn, height: 52, padding: '0 18px', borderRadius: 15, fontSize: 14, background: d.paperWidthMm === w ? 'var(--accentSoft)' : 'var(--surface)', color: d.paperWidthMm === w ? 'var(--accentInk)' : 'var(--ink2)', boxShadow: d.paperWidthMm === w ? 'inset 0 0 0 2px var(--accent)' : 'inset 0 0 0 1px var(--line)' }}
                >
                  {w} mm
                </button>
              ))}
            </div>
            {result && <span style={{ fontSize: 13, fontWeight: 500, color: result.tone === 'ok' ? 'var(--ok)' : 'var(--dangerInk)' }}>{result.text}</span>}
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ step 6: summary and first synchronization

function FinalStep({ role, paired, status, onDone, onEdit }: { role: Role | null; paired: PairResult | null; status: BranchStatus | null; onDone: () => void; onEdit: (step: number) => void }) {
  const { snapshot } = useGateway();
  const items = syncItems(snapshot, status);
  const percent = syncPercent(items);
  const ready = canFinish(items);
  const [finishing, setFinishing] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = useCallback(async () => {
    setFinishing(true);
    setError(null);
    try {
      await call('setup.complete', {});
      setDone(true);
      setTimeout(onDone, 1_400);
    } catch (e) {
      setError(message(e));
      setFinishing(false);
    }
  }, [onDone]);

  if (done) {
    return (
      <div data-testid="setup-done" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, padding: '60px 0' }}>
        <span style={{ width: 88, height: 88, borderRadius: '50%', boxShadow: 'inset 0 0 0 3px var(--accent)', display: 'grid', placeItems: 'center' }}>
          <Check size={38} color="var(--accent)" />
        </span>
        <span style={{ fontFamily: 'var(--serif)', fontSize: 34 }}>La caisse est prête.</span>
        <span style={{ fontSize: 15, color: 'var(--ink2)' }}>Identifiez-vous avec votre code PIN pour commencer.</span>
      </div>
    );
  }

  const summary: [string, string, number][] = [
    ['Type', role === 'main' ? 'Caisse principale (passerelle sur ce poste)' : 'Caisse secondaire', 0],
    ['Établissement', status?.branchName ?? paired?.branchName ?? '—', 2],
    ['Caisse', paired?.terminalName ?? snapshot?.status.terminalName ?? '—', 3],
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 820 }}>
      <div style={{ display: 'flex', flexDirection: 'column', borderRadius: 22, background: 'var(--raised)', boxShadow: 'inset 0 0 0 1px var(--line)', padding: '4px 20px' }}>
        {summary.map(([k, v, s]) => (
          <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 58, boxShadow: '0 1px 0 var(--line)' }}>
            <span style={{ width: 130, fontSize: 13, color: 'var(--ink2)' }}>{k}</span>
            <span style={{ flex: 1, fontSize: 15, fontWeight: 600 }}>{v}</span>
            <button type="button" onClick={() => onEdit(s)} style={{ ...btn, height: 40, padding: '0 12px', borderRadius: 12, background: 'transparent', color: 'var(--accentInk)', fontSize: 13.5 }}>
              Voir
            </button>
          </div>
        ))}
      </div>

      <div data-testid="sync-card" data-ready={ready} style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 20, borderRadius: 22, background: 'var(--canvas)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <Label>Première synchronisation</Label>
          <span style={{ fontFamily: 'var(--serif)', fontSize: 28 }}>{percent} %</span>
        </div>
        {items.map((i) => (
          <div key={i.key} data-testid={`sync-${i.key}`} data-state={i.state} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 46 }}>
            <span style={{ width: 20, height: 20, flex: 'none', display: 'grid', placeItems: 'center', color: 'var(--accent)' }}>
              {i.state === 'done' && <Check size={18} color="var(--ok)" />}
              {i.state === 'run' && <Spinner />}
              {i.state === 'wait' && <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--ink3)' }} />}
              {i.state === 'warn' && <span style={{ fontWeight: 700, color: 'var(--accentInk)' }}>!</span>}
            </span>
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span style={{ fontSize: 14.5, fontWeight: 600 }}>{i.label}</span>
              <span style={{ fontSize: 12.5, color: i.state === 'warn' ? 'var(--accentInk)' : 'var(--ink2)' }}>{i.detail}</span>
            </span>
          </div>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      <button
        type="button"
        disabled={!ready || finishing}
        onClick={() => void finish()}
        data-testid="setup-finish"
        style={{ ...btn, alignSelf: 'flex-end', height: 62, padding: '0 30px', borderRadius: 20, fontSize: 16, background: ready ? 'var(--accent)' : 'var(--sunken)', color: ready ? 'var(--onAccent)' : 'var(--ink3)' }}
      >
        {finishing && <Spinner />}
        {ready ? 'Terminer l’installation' : 'Synchronisation en cours…'}
      </button>
    </div>
  );
}
