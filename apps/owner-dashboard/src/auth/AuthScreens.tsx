import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, type LoginResult, type TotpSetup } from '../api';
import { qrMatrix, qrPath } from '../qrcode';
import { codeBody, groupKey, type InviteKind } from './route';

/**
 * Owner Dashboard authentication and onboarding screens. They all use the approved sign-in screen's composition
 * (Phase 2.2C): centred 400 px column, the "p" mark, an Instrument Serif title with one italic word, a short lead, the
 * dashboard's fields, the solid 46 px button and the inline error line, entering with the dashboard's `rise` motion.
 * Every message is in plain French; a token is never displayed or logged.
 */

// ------------------------------------------------------------------ building blocks

export function Center({ children }: { children: ReactNode }) {
  return <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24 }}>{children}</div>;
}

export function Spinner() {
  return (
    <Center>
      <span className="ms" role="status" aria-label="Chargement" style={{ fontSize: 28, color: 'var(--accent)', animation: 'spin 1.2s linear infinite' }}>
        progress_activity
      </span>
    </Center>
  );
}

const COLUMN = { width: 'min(400px, 100%)', display: 'flex', flexDirection: 'column', gap: 14, animation: 'rise .5s cubic-bezier(.22,1,.36,1) both' } as const;

function Frame({ title, em, after, lead, children, onSubmit, testid, icon }: { title: string; em: string; after?: string; lead: ReactNode; children?: ReactNode; onSubmit?: (e: FormEvent) => void; testid: string; icon?: { name: string; color: string } }) {
  const body = (
    <>
      {icon ? (
        <span style={{ width: 44, height: 44, borderRadius: 13, background: `color-mix(in oklab, ${icon.color} 14%, transparent)`, color: icon.color, display: 'grid', placeItems: 'center' }}>
          <span className="ms" style={{ fontSize: 24 }}>{icon.name}</span>
        </span>
      ) : (
        <span style={{ width: 44, height: 44, borderRadius: 13, background: 'var(--solid)', color: 'var(--solid-ink)', display: 'grid', placeItems: 'center', fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', fontSize: 26 }}>p</span>
      )}
      <h1 style={{ margin: '6px 0 0', fontFamily: "'Instrument Serif', serif", fontWeight: 400, fontSize: 40, lineHeight: 1 }}>
        {title} <em>{em}</em>
        {after ? ' ' + after : ''}
      </h1>
      <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.5 }}>{lead}</p>
      {children}
    </>
  );
  return (
    <Center>
      {onSubmit ? (
        <form onSubmit={onSubmit} style={COLUMN} data-testid={testid} noValidate>
          {body}
        </form>
      ) : (
        <div style={COLUMN} data-testid={testid}>
          {body}
        </div>
      )}
    </Center>
  );
}

function Alert({ children, tone = 'neg' }: { children: ReactNode; tone?: 'neg' | 'pos' }) {
  return (
    <div role={tone === 'neg' ? 'alert' : 'status'} data-testid={tone === 'neg' ? 'auth-error' : 'auth-info'} style={{ fontSize: 13, color: tone === 'neg' ? 'var(--neg)' : 'var(--pos)', display: 'flex', gap: 6, alignItems: 'flex-start', lineHeight: 1.45, animation: 'rise .3s ease both' }}>
      <span className="ms" style={{ fontSize: 16, marginTop: 1 }}>{tone === 'neg' ? 'error' : 'check_circle'}</span>
      <span style={{ minWidth: 0 }}>{children}</span>
    </div>
  );
}

function Primary({ children, busy, busyText = 'Vérification…', testid, onClick, disabled, type = 'submit' }: { children: ReactNode; busy?: boolean; busyText?: string; testid: string; onClick?: () => void; disabled?: boolean; type?: 'submit' | 'button' }) {
  return (
    <button type={type} onClick={onClick} disabled={busy || disabled} data-testid={testid} style={{ height: 46, borderRadius: 14, background: 'var(--solid)', color: 'var(--solid-ink)', fontSize: 14, fontWeight: 600, opacity: disabled && !busy ? 0.5 : 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      {busy && <span className="ms" style={{ fontSize: 18, animation: 'spin 1s linear infinite' }}>progress_activity</span>}
      {busy ? busyText : children}
    </button>
  );
}

/** Quiet text actions under the main button ("Mot de passe oublié ?", "Créer un compte"…). */
function Links({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '6px 16px', fontSize: 13 }}>{children}</div>;
}

function LinkBtn({ children, onClick, testid, busy }: { children: ReactNode; onClick: () => void; testid: string; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} data-testid={testid} style={{ minHeight: 40, padding: 0, color: 'var(--ink-2)', fontWeight: 500, fontSize: 13, textDecoration: 'underline', textDecorationColor: 'var(--line-2)', textUnderlineOffset: 3 }}>
      {children}
    </button>
  );
}

function Input(props: React.InputHTMLAttributes<HTMLInputElement> & { testid: string; invalid?: boolean }) {
  const { testid, invalid, style, ...rest } = props;
  return <input className="field" data-testid={testid} aria-invalid={invalid || undefined} style={{ ...(invalid ? { borderColor: 'var(--neg)' } : null), ...style }} {...rest} />;
}

function message(err: unknown, fallback?: Partial<Record<string, string>>): string {
  if (err instanceof ApiError) return fallback?.[err.code] ?? (err.status === 429 ? 'Trop de tentatives. Patientez une minute puis réessayez.' : err.message);
  return err instanceof Error ? err.message : String(err);
}

const PASSWORD_HINT = '12 caractères au minimum, sans votre adresse e-mail.';
const LINK_DEAD = 'Ce lien n’est plus valable : il a expiré, a déjà été utilisé ou est incomplet.';

// ------------------------------------------------------------------ sign in (two steps)

export function SignIn({ mfa, onMfa, onSignedIn, onRegister, onForgot, invite }: { mfa: boolean; onMfa: () => void; onSignedIn: () => void; onRegister: () => void; onForgot: () => void; invite: InviteKind | null }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [resent, setResent] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setUnverified(false);
    setResent(false);
    try {
      if (!mfa) {
        const r = await api<LoginResult>('POST', '/v1/auth/login', { email, password });
        if (r.status === 'mfa_required') {
          setPassword('');
          onMfa();
        } else onSignedIn();
      } else {
        await api<LoginResult>('POST', '/v1/auth/login/mfa', codeBody(code));
        onSignedIn();
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'email_not_verified') setUnverified(true);
      setError(err instanceof ApiError && err.status === 401 ? (mfa ? 'Code incorrect ou expiré.' : 'Adresse e-mail ou mot de passe incorrect.') : message(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    try {
      await api('POST', '/v1/auth/resend-verification', { email });
      setResent(true);
      setError(null);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame
      key={mfa ? 'mfa' : 'password'}
      testid="sign-in"
      onSubmit={(e) => void submit(e)}
      title={mfa ? 'Code de' : 'Bon'}
      em={mfa ? 'sécurité' : 'retour'}
      lead={
        mfa
          ? 'Saisissez le code à 6 chiffres de votre application d’authentification (ou un code de secours).'
          : invite
            ? 'Connectez-vous avec l’adresse qui a reçu l’invitation pour l’accepter.'
            : 'Connectez-vous pour gérer votre carte et vos établissements.'
      }
    >
      {!mfa ? (
        <>
          <Input type="email" autoComplete="username" placeholder="Adresse e-mail" value={email} onChange={(e) => setEmail(e.target.value)} required testid="sign-in-email" />
          <Input type="password" autoComplete="current-password" placeholder="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required testid="sign-in-password" />
        </>
      ) : (
        <Input inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus testid="sign-in-code" style={{ fontSize: 20, letterSpacing: '.2em', textAlign: 'center' }} />
      )}
      {error && <Alert>{error}</Alert>}
      {resent && <Alert tone="pos">Un nouveau lien de vérification a été envoyé s’il reste valable pour cette adresse.</Alert>}
      <Primary busy={busy} testid="sign-in-submit" disabled={mfa ? !code.trim() : !email || !password}>
        {mfa ? 'Valider' : 'Se connecter'}
      </Primary>
      {!mfa && (
        <Links>
          <LinkBtn onClick={onForgot} testid="to-forgot">Mot de passe oublié ?</LinkBtn>
          {unverified ? (
            <LinkBtn onClick={() => void resend()} busy={busy} testid="resend-verification">Renvoyer l’e-mail de vérification</LinkBtn>
          ) : (
            <LinkBtn onClick={onRegister} testid="to-register">Créer un compte</LinkBtn>
          )}
        </Links>
      )}
    </Frame>
  );
}

// ------------------------------------------------------------------ registration

export function Register({ onSignIn, invite }: { onSignIn: () => void; invite: InviteKind | null }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: 'email' | 'password' | 'confirm' | null; text: string } | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError({ field: 'email', text: 'Adresse e-mail invalide.' });
    if (password.length < 12) return setError({ field: 'password', text: 'Mot de passe trop court : ' + PASSWORD_HINT });
    if (password !== confirm) return setError({ field: 'confirm', text: 'Les deux mots de passe ne correspondent pas.' });
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/v1/auth/register', { email: email.trim(), password });
      setPassword('');
      setConfirm('');
      setSent(email.trim());
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      setError({ field: code === 'invalid_email' ? 'email' : code === 'weak_password' ? 'password' : null, text: message(err) });
    } finally {
      setBusy(false);
    }
  };

  if (sent) return <CheckInbox email={sent} onSignIn={onSignIn} invite={invite} />;
  return (
    <Frame
      testid="register"
      onSubmit={(e) => void submit(e)}
      title="Créer votre"
      em="compte"
      lead={invite ? 'Utilisez l’adresse qui a reçu l’invitation. Vous vérifierez ensuite l’adresse puis activerez la validation en deux étapes.' : 'Une adresse e-mail et un mot de passe. Vous recevrez un lien pour vérifier l’adresse.'}
    >
      <Input type="email" autoComplete="email" placeholder="Adresse e-mail" value={email} onChange={(e) => (setEmail(e.target.value), setError(null))} required invalid={error?.field === 'email'} testid="register-email" />
      <Input type="password" autoComplete="new-password" placeholder="Mot de passe" value={password} onChange={(e) => (setPassword(e.target.value), setError(null))} required invalid={error?.field === 'password'} testid="register-password" aria-describedby="pw-hint" />
      <Input type="password" autoComplete="new-password" placeholder="Confirmer le mot de passe" value={confirm} onChange={(e) => (setConfirm(e.target.value), setError(null))} required invalid={error?.field === 'confirm'} testid="register-confirm" />
      <span id="pw-hint" style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: -4 }}>{PASSWORD_HINT}</span>
      {error && <Alert>{error.text}</Alert>}
      <Primary busy={busy} busyText="Création…" testid="register-submit" disabled={!email || !password || !confirm}>
        Créer le compte
      </Primary>
      <Links>
        <LinkBtn onClick={onSignIn} testid="to-sign-in">J’ai déjà un compte</LinkBtn>
      </Links>
    </Frame>
  );
}

function CheckInbox({ email, onSignIn, invite }: { email: string; onSignIn: () => void; invite: InviteKind | null }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'neg' | 'pos'; text: string } | null>(null);
  const resend = async () => {
    setBusy(true);
    try {
      await api('POST', '/v1/auth/resend-verification', { email });
      setNote({ tone: 'pos', text: 'Un nouveau lien a été envoyé.' });
    } catch (err) {
      setNote({ tone: 'neg', text: message(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame
      testid="check-inbox"
      icon={{ name: 'mark_email_unread', color: 'var(--accent)' }}
      title="Vérifiez votre"
      em="boîte"
      lead={
        <>
          Si cette adresse peut être utilisée, un lien de vérification a été envoyé à <strong style={{ color: 'var(--ink)', fontWeight: 600, overflowWrap: 'anywhere' }}>{email}</strong>. Il est valable 24 heures.
          {invite ? ' Ouvrez-le sur cet appareil : l’invitation vous attendra.' : ''}
        </>
      }
    >
      {note && <Alert tone={note.tone}>{note.text}</Alert>}
      <Primary type="button" onClick={onSignIn} testid="inbox-sign-in">
        Se connecter
      </Primary>
      <Links>
        <LinkBtn onClick={() => void resend()} busy={busy} testid="inbox-resend">Renvoyer le lien</LinkBtn>
      </Links>
    </Frame>
  );
}

// ------------------------------------------------------------------ e-mail verification

/** One request per token, even when React runs the effect twice in development. */
const verifications = new Map<string, Promise<void>>();

export function VerifyEmail({ token, onSignIn, invite }: { token: string | null; onSignIn: () => void; invite: InviteKind | null }) {
  const [state, setState] = useState<'busy' | 'ok' | 'dead' | { error: string }>(token ? 'busy' : 'dead');
  useEffect(() => {
    if (!token) return;
    let p = verifications.get(token);
    if (!p) verifications.set(token, (p = api('POST', '/v1/auth/verify-email', { token }).then(() => undefined)));
    let live = true;
    p.then(
      () => live && setState('ok'),
      (err) => live && setState(err instanceof ApiError && err.code === 'invalid_token' ? 'dead' : { error: message(err) }),
    );
    return () => void (live = false);
  }, [token]);

  if (state === 'busy') return <Spinner />;
  if (state === 'ok')
    return (
      <Frame testid="verify-ok" icon={{ name: 'mark_email_read', color: 'var(--pos)' }} title="Adresse" em="vérifiée" lead={invite ? 'Connectez-vous pour activer la validation en deux étapes et accepter l’invitation.' : 'Votre compte est actif. Vous pouvez vous connecter.'}>
        <Primary type="button" onClick={onSignIn} testid="verify-continue">
          Se connecter
        </Primary>
      </Frame>
    );
  return (
    <Frame testid="verify-failed" icon={{ name: 'link_off', color: 'var(--neg)' }} title="Lien" em="invalide" lead={state === 'dead' ? LINK_DEAD + ' Si votre adresse est déjà vérifiée, connectez-vous ; sinon, demandez un nouveau lien depuis la connexion.' : state.error}>
      <Primary type="button" onClick={onSignIn} testid="verify-continue">
        Aller à la connexion
      </Primary>
    </Frame>
  );
}

// ------------------------------------------------------------------ password recovery

export function ForgotPassword({ onSignIn }: { onSignIn: () => void }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Adresse e-mail invalide.');
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/v1/auth/password/forgot', { email: email.trim() });
      setSent(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  if (sent)
    return (
      <Frame testid="forgot-sent" icon={{ name: 'mark_email_unread', color: 'var(--accent)' }} title="Vérifiez votre" em="boîte" lead="Si un compte existe pour cette adresse, un lien pour choisir un nouveau mot de passe vient d’être envoyé. Il est valable 1 heure et une seule fois.">
        <Primary type="button" onClick={onSignIn} testid="forgot-sign-in">
          Retour à la connexion
        </Primary>
      </Frame>
    );
  return (
    <Frame testid="forgot" onSubmit={(e) => void submit(e)} title="Mot de passe" em="oublié" lead="Indiquez l’adresse de votre compte : nous vous enverrons un lien pour en choisir un nouveau.">
      <Input type="email" autoComplete="username" placeholder="Adresse e-mail" value={email} onChange={(e) => (setEmail(e.target.value), setError(null))} required invalid={!!error} autoFocus testid="forgot-email" />
      {error && <Alert>{error}</Alert>}
      <Primary busy={busy} busyText="Envoi…" testid="forgot-submit" disabled={!email}>
        Envoyer le lien
      </Primary>
      <Links>
        <LinkBtn onClick={onSignIn} testid="to-sign-in">Retour à la connexion</LinkBtn>
      </Links>
    </Frame>
  );
}

export function ResetPassword({ token, onSignIn, onForgot }: { token: string | null; onSignIn: () => void; onForgot: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<'form' | 'done' | 'dead'>(token ? 'form' : 'dead');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 12) return setError('Mot de passe trop court : ' + PASSWORD_HINT);
    if (password !== confirm) return setError('Les deux mots de passe ne correspondent pas.');
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/v1/auth/password/reset', { token, newPassword: password });
      setPassword('');
      setConfirm('');
      setState('done');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_token') setState('dead');
      else setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  if (state === 'done')
    return (
      <Frame testid="reset-done" icon={{ name: 'lock_reset', color: 'var(--pos)' }} title="Mot de passe" em="modifié" lead="Toutes vos sessions ont été fermées. Connectez-vous avec le nouveau mot de passe.">
        <Primary type="button" onClick={onSignIn} testid="reset-sign-in">
          Se connecter
        </Primary>
      </Frame>
    );
  if (state === 'dead')
    return (
      <Frame testid="reset-failed" icon={{ name: 'link_off', color: 'var(--neg)' }} title="Lien" em="invalide" lead={LINK_DEAD + ' Demandez un nouveau lien : il est valable 1 heure.'}>
        <Primary type="button" onClick={onForgot} testid="reset-new-link">
          Demander un nouveau lien
        </Primary>
        <Links>
          <LinkBtn onClick={onSignIn} testid="to-sign-in">Retour à la connexion</LinkBtn>
        </Links>
      </Frame>
    );
  return (
    <Frame testid="reset" onSubmit={(e) => void submit(e)} title="Nouveau" em="mot de passe" lead={PASSWORD_HINT + ' Vos autres sessions seront fermées.'}>
      <Input type="password" autoComplete="new-password" placeholder="Nouveau mot de passe" value={password} onChange={(e) => (setPassword(e.target.value), setError(null))} required autoFocus testid="reset-password" />
      <Input type="password" autoComplete="new-password" placeholder="Confirmer le mot de passe" value={confirm} onChange={(e) => (setConfirm(e.target.value), setError(null))} required testid="reset-confirm" />
      {error && <Alert>{error}</Alert>}
      <Primary busy={busy} busyText="Enregistrement…" testid="reset-submit" disabled={!password || !confirm}>
        Enregistrer
      </Primary>
    </Frame>
  );
}

// ------------------------------------------------------------------ invitations

export function InviteIntro({ kind, onRegister, onSignIn }: { kind: InviteKind; onRegister: () => void; onSignIn: () => void }) {
  return (
    <Frame
      testid="invite-intro"
      icon={{ name: 'mail', color: 'var(--accent)' }}
      title="Vous êtes"
      em="invité(e)"
      lead={(kind === 'owner' ? 'Une organisation vous attend en tant que propriétaire.' : 'Une équipe vous invite à rejoindre son organisation.') + ' Créez votre compte avec l’adresse qui a reçu l’e-mail (ou connectez-vous), vérifiez-la, puis activez la validation en deux étapes.'}
    >
      <Primary type="button" onClick={onRegister} testid="invite-register">
        Créer mon compte
      </Primary>
      <Links>
        <LinkBtn onClick={onSignIn} testid="invite-sign-in">J’ai déjà un compte</LinkBtn>
      </Links>
    </Frame>
  );
}

export function InviteAccepted({ kind, onContinue }: { kind: InviteKind; onContinue: () => void }) {
  return (
    <Frame testid="invite-accepted" icon={{ name: 'check_circle', color: 'var(--pos)' }} title="Bienvenue" em="à bord" lead={kind === 'owner' ? 'Vous êtes maintenant propriétaire de l’organisation.' : 'Vous avez rejoint l’organisation.'}>
      <Primary type="button" onClick={onContinue} testid="invite-continue">
        Accéder au tableau de bord
      </Primary>
    </Frame>
  );
}

export function InviteFailed({ text, retry, onContinue, continueLabel, onSignOut }: { text: string; retry?: () => void; onContinue: () => void; continueLabel: string; onSignOut: () => void }) {
  return (
    <Frame testid="invite-failed" icon={{ name: 'link_off', color: 'var(--neg)' }} title="Invitation" em="refusée" lead={text}>
      {retry && (
        <Primary type="button" onClick={retry} testid="invite-retry">
          Réessayer
        </Primary>
      )}
      <Primary type="button" onClick={onContinue} testid="invite-failed-continue">
        {continueLabel}
      </Primary>
      <Links>
        <LinkBtn onClick={onSignOut} testid="sign-out">Se déconnecter</LinkBtn>
      </Links>
    </Frame>
  );
}

export const INVITE_DEAD =
  'Cette invitation n’est plus valable : elle a expiré, a déjà été utilisée ou a été annulée, ou elle a été envoyée à une autre adresse que celle de ce compte. Demandez une nouvelle invitation.';

// ------------------------------------------------------------------ mandatory two-step verification

function QrSvg({ text, size = 176 }: { text: string; size?: number }) {
  const { path, n } = useMemo(() => {
    const m = qrMatrix(text);
    return { path: qrPath(m), n: m.size + 8 };
  }, [text]);
  return (
    <svg role="img" aria-label="QR code à scanner avec votre application d’authentification" width={size} height={size} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" style={{ display: 'block', borderRadius: 10, background: '#fff', flex: 'none' }} data-testid="totp-qr">
      <path d={path} fill="#1C1916" />
    </svg>
  );
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function TwoStepSetup({ reason, onEnabled, onAlready, onSignOut }: { reason: 'invite' | 'role'; onEnabled: (codes: string[]) => void; onAlready: () => void; onSignOut: () => void }) {
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const started = useRef(false);

  const start = async () => {
    setLoadError(null);
    try {
      setSetup(await api<TotpSetup>('POST', '/v1/me/mfa/totp'));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'mfa_already_enabled') onAlready();
      else setLoadError(message(err));
    }
  };
  useEffect(() => {
    if (started.current) return; // a second call would replace the secret just shown
    started.current = true;
    void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const digits = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(digits)) return setError('Saisissez les 6 chiffres affichés par l’application.');
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ codes: string[] }>('POST', '/v1/me/mfa/totp/confirm', { code: digits });
      onEnabled(r.codes);
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'invalid_code' ? 'Code incorrect. Vérifiez que l’heure de votre téléphone est automatique, puis saisissez le code suivant.' : message(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  if (!setup && !loadError) return <Spinner />;
  return (
    <Frame
      testid="two-step"
      onSubmit={setup ? (e) => void submit(e) : undefined}
      title="Validation en"
      em="deux étapes"
      lead={(reason === 'invite' ? 'Obligatoire avant d’accepter l’invitation. ' : 'Obligatoire pour votre rôle. ') + 'Scannez ce code avec une application d’authentification (Google Authenticator, Microsoft Authenticator…), puis saisissez le code à 6 chiffres.'}
    >
      {loadError ? (
        <>
          <Alert>{loadError}</Alert>
          <Primary type="button" onClick={() => void start()} testid="two-step-retry">
            Réessayer
          </Primary>
        </>
      ) : (
        setup && (
          <>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', padding: 14, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', boxShadow: 'var(--shadow-sm)' }}>
              <QrSvg text={setup.otpAuthUri} size={132} />
              <div style={{ flex: '1 1 150px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.4 }}>Ou saisissez cette clé dans l’application :</span>
                <code data-testid="totp-key" style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink)', overflowWrap: 'anywhere', userSelect: 'all' }}>
                  {groupKey(setup.sharedKey)}
                </code>
                <span>
                  <LinkBtn onClick={() => void copy(setup.sharedKey).then(setCopied)} testid="totp-copy">
                    {copied ? 'Clé copiée' : 'Copier la clé'}
                  </LinkBtn>
                </span>
              </div>
            </div>
            <Input inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" value={code} onChange={(e) => (setCode(e.target.value), setError(null))} required testid="totp-code" invalid={!!error} style={{ fontSize: 20, letterSpacing: '.2em', textAlign: 'center' }} />
            {error && <Alert>{error}</Alert>}
            <Primary busy={busy} testid="totp-submit" disabled={!code.trim()}>
              Activer
            </Primary>
          </>
        )
      )}
      <Links>
        <LinkBtn onClick={onSignOut} testid="sign-out">Se déconnecter</LinkBtn>
      </Links>
    </Frame>
  );
}

export function RecoveryCodes({ codes, onContinue }: { codes: string[]; onContinue: () => void }) {
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = 'Codes de secours PosSaaS (chacun utilisable une seule fois) :\n' + codes.join('\n') + '\n';
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'possaas-codes-de-secours.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Frame testid="recovery-codes" icon={{ name: 'verified_user', color: 'var(--pos)' }} title="Codes de" em="secours" lead="La validation en deux étapes est activée. Conservez ces codes en lieu sûr : chacun permet une connexion si vous perdez votre téléphone. Ils ne seront plus affichés.">
      <div data-testid="recovery-list" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '8px 16px', padding: 14, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', boxShadow: 'var(--shadow-sm)', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 13.5, color: 'var(--ink)' }}>
        {codes.map((c) => (
          <span key={c} style={{ whiteSpace: 'nowrap' }}>{c}</span>
        ))}
      </div>
      <Links>
        <LinkBtn onClick={() => void copy(text).then(setCopied)} testid="recovery-copy">{copied ? 'Codes copiés' : 'Copier'}</LinkBtn>
        <LinkBtn onClick={download} testid="recovery-download">Télécharger (.txt)</LinkBtn>
      </Links>
      <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13.5, color: 'var(--ink-2)', cursor: 'pointer', minHeight: 32 }}>
        <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} data-testid="recovery-kept" style={{ width: 18, height: 18, accentColor: 'var(--accent)', flex: 'none' }} />
        J’ai conservé ces codes en lieu sûr.
      </label>
      <Primary type="button" onClick={onContinue} disabled={!kept} testid="recovery-continue">
        Continuer
      </Primary>
    </Frame>
  );
}
