import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Business, type LoginResult, type Me, type Organization } from './api';
import { Products } from './Products';
import { Places } from './Places';
import { QrCodes } from './QrCodes';
import { Team } from './Team';

type Session =
  | { kind: 'loading' }
  | { kind: 'signed_out'; mfa: boolean }
  | { kind: 'signed_in'; me: Me };

/** Navigation of the design. Only Produits is connected in this phase; the others are announced, not faked. */
const NAV: { label: string; items: { id: string; label: string; icon: string; ready: boolean }[] }[] = [
  { label: 'Pilotage', items: [{ id: 'overview', label: 'Vue d’ensemble', icon: 'space_dashboard', ready: false }, { id: 'sales', label: 'Ventes', icon: 'receipt_long', ready: false }] },
  {
    label: 'Gestion',
    items: [
      { id: 'products', label: 'Produits', icon: 'restaurant_menu', ready: true },
      { id: 'stock', label: 'Stocks', icon: 'inventory_2', ready: false },
      { id: 'team', label: 'Équipe', icon: 'group', ready: true },
      { id: 'places', label: 'Établissements', icon: 'storefront', ready: true },
      { id: 'qr', label: 'Commande QR', icon: 'qr_code_2', ready: true },
    ],
  },
  {
    label: 'Compte',
    items: [
      { id: 'reports', label: 'Rapports', icon: 'description', ready: false },
      { id: 'billing', label: 'Abonnement', icon: 'credit_card', ready: false },
      { id: 'settings', label: 'Paramètres', icon: 'settings', ready: false },
    ],
  },
];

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

function Shell({ me, onSignedOut }: { me: Me; onSignedOut: () => void }) {
  const [orgId, setOrgId] = useState(me.memberships[0]?.organizationId ?? null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [businesses, setBusinesses] = useState<Business[] | null>(null);
  const [businessId, setBusinessId] = useState<string | null>(null);
  const [page, setPage] = useState<'products' | 'team' | 'places' | 'qr'>('products');
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!orgId) return;
    setBusinesses(null);
    Promise.all([api<Organization>('GET', `/v1/organizations/${orgId}`), api<Business[]>('GET', `/v1/organizations/${orgId}/businesses`)])
      .then(([o, list]) => {
        setOrg(o);
        const active = list.filter((b) => b.status === 'active');
        setBusinesses(active);
        setBusinessId((current) => (current && active.some((b) => b.id === current) ? current : (active[0]?.id ?? null)));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [orgId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const signOut = async () => {
    try {
      await api('POST', '/v1/auth/logout');
    } finally {
      onSignedOut();
    }
  };

  const business = businesses?.find((b) => b.id === businessId) ?? null;

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <aside style={{ position: 'sticky', top: 0, alignSelf: 'flex-start', height: '100vh', width: 260, flex: 'none', borderRight: '1px solid var(--line)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '14px 12px 6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 8 }}>
            <span style={{ width: 36, height: 36, flex: 'none', borderRadius: 11, background: 'var(--solid)', color: 'var(--solid-ink)', display: 'grid', placeItems: 'center', fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', fontSize: 23, paddingBottom: 3 }}>
              {(org?.name ?? '?').trim()[0]?.toUpperCase()}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{org?.name ?? '…'}</span>
              {me.memberships.length > 1 ? (
                <select value={orgId ?? ''} onChange={(e) => setOrgId(e.target.value)} aria-label="Organisation" style={{ fontSize: 12, color: 'var(--ink-3)', border: 0, background: 'transparent', padding: 0 }}>
                  {me.memberships.map((m) => (
                    <option key={m.organizationId} value={m.organizationId}>
                      {m.organizationId.slice(0, 8)}…
                    </option>
                  ))}
                </select>
              ) : (
                <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 1 }}>{me.email}</span>
              )}
            </span>
          </div>
          {businesses && businesses.length > 1 && (
            <select className="field" value={businessId ?? ''} onChange={(e) => setBusinessId(e.target.value)} aria-label="Établissement" style={{ marginTop: 6, height: 38, fontSize: 13 }}>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <nav style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 12px' }} aria-label="Navigation principale">
          {NAV.map((g) => (
            <div key={g.label} style={{ paddingTop: 10 }}>
              <div style={{ height: 28, padding: '0 16px', display: 'flex', alignItems: 'center', fontSize: 11, fontWeight: 500, letterSpacing: '.09em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>{g.label}</div>
              {g.items.map((it) => {
                const on = it.id === page;
                return (
                  <button
                    key={it.id}
                    disabled={!it.ready}
                    data-testid={`nav-${it.id}`}
                    onClick={() => setPage(it.id as typeof page)}
                    title={it.ready ? it.label : `${it.label} · bientôt disponible`}
                    style={{
                      width: '100%', height: 40, display: 'flex', alignItems: 'center', gap: 14, padding: '0 16px', borderRadius: 12, textAlign: 'left',
                      background: on ? 'var(--surface)' : 'transparent', boxShadow: on ? 'var(--shadow-sm)' : 'none', color: on ? 'var(--ink)' : 'var(--ink-2)',
                      opacity: it.ready ? 1 : 0.55,
                    }}
                  >
                    <span className="ms" style={{ fontSize: 20, fontVariationSettings: `'FILL' ${on ? 1 : 0}` }}>{it.icon}</span>
                    <span style={{ flex: 1, fontSize: 14, fontWeight: on ? 600 : 500 }}>{it.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div style={{ padding: 12, borderTop: '1px solid var(--line)', display: 'flex', gap: 6 }}>
          <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="hov" aria-label="Changer de thème" style={{ width: 40, height: 40, borderRadius: 12, display: 'grid', placeItems: 'center' }}>
            <span className="ms" style={{ fontSize: 20 }}>{theme === 'dark' ? 'light_mode' : 'dark_mode'}</span>
          </button>
          <button onClick={() => void signOut()} className="hov" data-testid="sign-out" style={{ flex: 1, height: 40, borderRadius: 12, display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px', fontSize: 13.5, color: 'var(--ink-2)' }}>
            <span className="ms" style={{ fontSize: 20 }}>logout</span>Se déconnecter
          </button>
        </div>
      </aside>
      <main style={{ flex: 1, minWidth: 0, padding: 'clamp(20px, 4vw, 48px)', maxWidth: 1200 }}>
        {error && <p role="alert" style={{ color: 'var(--neg)' }}>{error}</p>}
        {!orgId && <p style={{ color: 'var(--ink-2)' }}>Votre compte n’est rattaché à aucune organisation.</p>}
        {businesses && businesses.length === 0 && <p style={{ color: 'var(--ink-2)' }}>Aucun établissement actif dans cette organisation.</p>}
        {orgId && business && page === 'products' && <Products key={business.id} organizationId={orgId} business={business} notify={setToast} />}
        {orgId && business && page === 'team' && <Team key={business.id} organizationId={orgId} business={business} notify={setToast} />}
        {orgId && business && page === 'places' && <Places key={business.id} organizationId={orgId} business={business} notify={setToast} />}
        {orgId && business && page === 'qr' && <QrCodes key={business.id} organizationId={orgId} business={business} notify={setToast} />}
      </main>
      {toast && (
        <div role="status" data-testid="toast" style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', maxWidth: 'min(560px, calc(100% - 32px))', padding: '12px 18px', borderRadius: 14, background: 'var(--solid)', color: 'var(--solid-ink)', fontSize: 13.5, boxShadow: 'var(--shadow-pop)', animation: 'rise .35s ease both', zIndex: 90 }}>
          {toast}
        </div>
      )}
    </div>
  );
}
