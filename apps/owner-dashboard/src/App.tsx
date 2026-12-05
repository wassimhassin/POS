import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type LoginResult, type Me } from './api';
import { Shell } from './Shell';

type Session =
  | { kind: 'loading' }
  | { kind: 'signed_out'; mfa: boolean }
  | { kind: 'signed_in'; me: Me };

export function App() {
  const [session, setSession] = useState<Session>({ kind: 'loading' });

  const loadMe = useCallback(async () => {
    try {
      setSession({ kind: 'signed_in', me: await api<Me>('GET', '/v1/me') });
    } catch (e) {
      setSession({ kind: 'signed_out', mfa: false });
      if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 403)) console.warn(e);
    }
  }, []);

  useEffect(() => void loadMe(), [loadMe]);

  if (session.kind === 'loading') return <Center><span className="ms" style={{ fontSize: 28, color: 'var(--accent)', animation: 'spin 1.2s linear infinite' }}>progress_activity</span></Center>;
  if (session.kind === 'signed_out') return <SignIn mfa={session.mfa} onMfa={() => setSession({ kind: 'signed_out', mfa: true })} onSignedIn={() => void loadMe()} />;
  return <Shell me={session.me} onSignedOut={() => setSession({ kind: 'signed_out', mfa: false })} />;
}

function Center({ children }: { children: React.ReactNode }) {
  return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>{children}</div>;
}

function SignIn({ mfa, onMfa, onSignedIn }: { mfa: boolean; onMfa: () => void; onSignedIn: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!mfa) {
        const r = await api<LoginResult>('POST', '/v1/auth/login', { email, password });
        if (r.status === 'mfa_required') {
          setPassword('');
          onMfa();
        } else onSignedIn();
      } else {
        const trimmed = code.replace(/\s/g, '');
        await api<LoginResult>('POST', '/v1/auth/login/mfa', /^\d{6}$/.test(trimmed) ? { code: trimmed, recoveryCode: null } : { code: null, recoveryCode: code.trim() });
        onSignedIn();
      }
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? (mfa ? 'Code incorrect ou expiré.' : 'Adresse e-mail ou mot de passe incorrect.') : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Center>
      <form onSubmit={(e) => void submit(e)} style={{ width: 'min(400px, 100%)', display: 'flex', flexDirection: 'column', gap: 14, animation: 'rise .5s cubic-bezier(.22,1,.36,1) both' }} data-testid="sign-in">
        <span style={{ width: 44, height: 44, borderRadius: 13, background: 'var(--solid)', color: 'var(--solid-ink)', display: 'grid', placeItems: 'center', fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', fontSize: 26 }}>p</span>
        <h1 style={{ margin: '6px 0 0', fontFamily: "'Instrument Serif', serif", fontWeight: 400, fontSize: 40, lineHeight: 1 }}>
          {mfa ? (
            <>
              Code de <em>sécurité</em>
            </>
          ) : (
            <>
              Bon <em>retour</em>
            </>
          )}
        </h1>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.5 }}>
          {mfa ? 'Saisissez le code à 6 chiffres de votre application d’authentification (ou un code de secours).' : 'Connectez-vous pour gérer votre carte et vos établissements.'}
        </p>
        {!mfa ? (
          <>
            <input className="field" type="email" autoComplete="username" placeholder="Adresse e-mail" value={email} onChange={(e) => setEmail(e.target.value)} required data-testid="sign-in-email" />
            <input className="field" type="password" autoComplete="current-password" placeholder="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required data-testid="sign-in-password" />
          </>
        ) : (
          <input className="field" inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus data-testid="sign-in-code" style={{ fontSize: 20, letterSpacing: '.2em', textAlign: 'center' }} />
        )}
        {error && (
          <div role="alert" style={{ fontSize: 13, color: 'var(--neg)', display: 'flex', gap: 6, alignItems: 'center' }}>
            <span className="ms" style={{ fontSize: 16 }}>error</span>
            {error}
          </div>
        )}
        <button type="submit" disabled={busy} data-testid="sign-in-submit" style={{ height: 46, borderRadius: 14, background: 'var(--solid)', color: 'var(--solid-ink)', fontSize: 14, fontWeight: 600 }}>
          {busy ? 'Vérification…' : mfa ? 'Valider' : 'Se connecter'}
        </button>
      </form>
    </Center>
  );
}
