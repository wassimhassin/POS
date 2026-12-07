import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Me } from './api';
import { Shell } from './Shell';
import { ForgotPassword, INVITE_DEAD, InviteAccepted, InviteFailed, InviteIntro, RecoveryCodes, Register, ResetPassword, SignIn, Spinner, TwoStepSetup, VerifyEmail } from './auth/AuthScreens';
import { clearInvite, pathOf, readInvite, routeOf, saveInvite, tokenOf, type AuthRoute, type InviteKind, type PendingInvite } from './auth/route';

/**
 * Entry point: the authentication and onboarding journey (links mailed by the cloud open /app/auth/…), then the
 * dashboard. Order after any sign-in: a pending invitation needs enabled two-step verification and is then accepted;
 * a member without two-step verification must enable it (the API only allows enrolment until then); then the shell.
 */
type View =
  | { kind: 'loading' }
  | { kind: 'sign-in'; mfa: boolean }
  | { kind: 'register' }
  | { kind: 'forgot' }
  | { kind: 'verify'; token: string | null }
  | { kind: 'reset'; token: string | null }
  | { kind: 'invite-intro'; invite: InviteKind }
  | { kind: 'two-step'; reason: 'invite' | 'role' }
  | { kind: 'recovery'; codes: string[] }
  | { kind: 'invite-accepted'; invite: InviteKind }
  | { kind: 'invite-failed'; text: string; retry: boolean; me: Me | null }
  | { kind: 'shell'; me: Me };

const URL_OF: Partial<Record<View['kind'], AuthRoute>> = { 'sign-in': 'sign-in', register: 'register', forgot: 'forgot-password', 'two-step': 'two-step' };

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function App() {
  const [view, setViewState] = useState<View>({ kind: 'loading' });
  const invite = useRef<PendingInvite | null>(null);

  /** Shows a view and keeps the address bar on its route (no history entry for intermediate states). */
  const setView = useCallback((next: View, push = false) => {
    setViewState(next);
    const route = next.kind === 'shell' ? null : URL_OF[next.kind];
    const path = next.kind === 'shell' ? pathOf(null) : route ? pathOf(route) : location.pathname;
    if (path !== location.pathname || location.hash) history[push ? 'pushState' : 'replaceState'](null, '', path);
  }, []);

  const pending = useCallback(() => (invite.current ??= readInvite(storage())), []);
  const dropInvite = useCallback(() => {
    invite.current = null;
    clearInvite(storage());
  }, []);

  const signedOut = useCallback(() => {
    const p = pending();
    setView(p ? { kind: 'invite-intro', invite: p.kind } : { kind: 'sign-in', mfa: false });
  }, [pending, setView]);

  const accept = useCallback(
    async (p: PendingInvite, me: Me) => {
      setView({ kind: 'loading' });
      try {
        await api('POST', p.kind === 'owner' ? '/v1/auth/onboarding/accept' : '/v1/invitations/accept', { token: p.token });
        dropInvite();
        setView({ kind: 'invite-accepted', invite: p.kind });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'mfa_required') return setView({ kind: 'two-step', reason: 'invite' });
        if (e instanceof ApiError && e.code === 'invalid_token') {
          dropInvite();
          return setView({ kind: 'invite-failed', text: INVITE_DEAD, retry: false, me });
        }
        setView({ kind: 'invite-failed', text: e instanceof Error ? e.message : String(e), retry: true, me });
      }
    },
    [dropInvite, setView],
  );

  /** Where a session leads: invitation, mandatory two-step verification, or the dashboard. */
  const resolve = useCallback(async () => {
    setViewState({ kind: 'loading' });
    let me: Me;
    try {
      me = await api<Me>('GET', '/v1/me');
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 403)) console.warn(e);
      return signedOut();
    }
    const p = pending();
    if (p) return me.mfaEnabled ? void (await accept(p, me)) : setView({ kind: 'two-step', reason: 'invite' });
    if (me.mfaRequired && !me.mfaEnabled) return setView({ kind: 'two-step', reason: 'role' });
    setView({ kind: 'shell', me });
  }, [accept, pending, setView, signedOut]);

  const signOut = useCallback(async () => {
    try {
      await api('POST', '/v1/auth/logout');
    } catch {
      // already signed out
    }
    setView({ kind: 'sign-in', mfa: false });
  }, [setView]);

  // First load: a mailed link's token is read once and removed from the address bar.
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const route = routeOf(location.pathname);
    const token = tokenOf(location.hash);
    if (location.hash) history.replaceState(null, '', location.pathname);
    if ((route === 'accept-invite' || route === 'join') && token) {
      const p: PendingInvite = { kind: route === 'join' ? 'member' : 'owner', token, savedAt: Date.now() };
      invite.current = p;
      saveInvite(storage(), p);
    }
    if (route === 'verify-email') return setViewState({ kind: 'verify', token });
    if (route === 'reset-password') return setViewState({ kind: 'reset', token });
    if (route === 'register') return setViewState({ kind: 'register' });
    if (route === 'forgot-password') return setViewState({ kind: 'forgot' });
    if ((route === 'accept-invite' || route === 'join') && !token && !pending()) {
      return setViewState({ kind: 'invite-failed', text: INVITE_DEAD, retry: false, me: null });
    }
    void resolve();
  }, [pending, resolve]);

  // Back / forward between the public screens.
  useEffect(() => {
    const onPop = () => {
      const route = routeOf(location.pathname);
      if (route === 'register') setViewState({ kind: 'register' });
      else if (route === 'forgot-password') setViewState({ kind: 'forgot' });
      else if (route === 'sign-in') setViewState({ kind: 'sign-in', mfa: false });
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  const inviteKind = (invite.current ?? null)?.kind ?? null;
  const toSignIn = () => setView({ kind: 'sign-in', mfa: false }, true);
  const toRegister = () => setView({ kind: 'register' }, true);
  const toForgot = () => setView({ kind: 'forgot' }, true);

  switch (view.kind) {
    case 'loading':
      return <Spinner />;
    case 'sign-in':
      return <SignIn mfa={view.mfa} invite={inviteKind} onMfa={() => setViewState({ kind: 'sign-in', mfa: true })} onSignedIn={() => void resolve()} onRegister={toRegister} onForgot={toForgot} />;
    case 'register':
      return <Register invite={inviteKind} onSignIn={toSignIn} />;
    case 'forgot':
      return <ForgotPassword onSignIn={toSignIn} />;
    case 'verify':
      return <VerifyEmail token={view.token} invite={inviteKind} onSignIn={toSignIn} />;
    case 'reset':
      return <ResetPassword token={view.token} onSignIn={toSignIn} onForgot={toForgot} />;
    case 'invite-intro':
      return <InviteIntro kind={view.invite} onRegister={toRegister} onSignIn={toSignIn} />;
    case 'two-step':
      return <TwoStepSetup reason={view.reason} onEnabled={(codes) => setView({ kind: 'recovery', codes })} onAlready={() => void resolve()} onSignOut={() => void signOut()} />;
    case 'recovery':
      return <RecoveryCodes codes={view.codes} onContinue={() => void resolve()} />;
    case 'invite-accepted':
      return <InviteAccepted kind={view.invite} onContinue={() => void resolve()} />;
    case 'invite-failed': {
      const me = view.me;
      const p = invite.current;
      return (
        <InviteFailed
          text={view.text}
          retry={view.retry && p && me ? () => void accept(p, me) : undefined}
          continueLabel={me ? 'Continuer' : 'Aller à la connexion'}
          onContinue={() => {
            dropInvite();
            if (me) void resolve();
            else toSignIn();
          }}
          onSignOut={() => {
            dropInvite();
            void signOut();
          }}
        />
      );
    }
    case 'shell':
      return <Shell me={view.me} onSignedOut={() => setView({ kind: 'sign-in', mfa: false })} />;
  }
}
