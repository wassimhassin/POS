import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Me } from '../api';
import type { Ctx } from './context';
import { clock, dShort, nf0, plu, tnd } from './dash';
import { downloadReport } from './download';
import { Btn, Dot, Empty, Field, Head, Icon, inputStyle, Note, Page, Pill, Row, Section, Seg, Skel, Switch } from './kit';
import type { Overview } from './overviewVm';

/** Phase 2.4H (doc 29): Rapports, Abonnement and Paramètres, built from the design's drawn patterns (kit.tsx). */

const m = (minor: number) => tnd((minor || 0) / 1000);

// ============================================================================================== Rapports

interface CashSession {
  id: string;
  branchId: string;
  branchName: string;
  number: number;
  status: 'open' | 'closed';
  terminal: string | null;
  openedAt: string;
  openedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
  floatMinor: number;
  expectedMinor: number | null;
  countedMinor: number | null;
  differenceMinor: number | null;
  diffReason: string | null;
  approvedBy: string | null;
  cashInMinor: number;
  cashOutMinor: number;
}

const REPORTS: [string, string, string, string][] = [
  ['orders', 'receipt_long', 'Commandes', 'Une ligne par ticket : brut, remise, remboursement, net, paiement'],
  ['products', 'coffee', 'Produits vendus', 'Quantités et chiffre d’affaires par produit et catégorie'],
  ['payments', 'payments', 'Encaissements', 'Une ligne par paiement : espèces, carte, rendu'],
  ['discounts', 'sell', 'Remises', 'Commandes remisées, motif, montant et validation'],
  ['cancellations', 'cancel', 'Annulations', 'Commandes annulées avant paiement, motif et validation'],
  ['refunds', 'undo', 'Remboursements', 'Remboursements, motif, mode et validation'],
  ['cash-sessions', 'point_of_sale', 'Sessions de caisse', 'Fond, entrées et sorties, attendu, compté, écart'],
];

export function ReportsPage({ ctx }: { ctx: Ctx }) {
  const { ui, business, branchId, period } = ctx;
  const base = `/v1/organizations/${ctx.orgId}/businesses/${business.id}`;
  const [ov, setOv] = useState<Overview | null>(null);
  const [cash, setCash] = useState<CashSession[] | null>(null);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const canExport = ctx.can('sales.export');
  const load = useCallback(async () => {
    setErr(false);
    try {
      const q = new URLSearchParams({ from: period.from, to: period.to, prevFrom: period.prevFrom, prevTo: period.prevTo });
      const c = new URLSearchParams({ from: period.from, to: period.to });
      if (branchId) (q.set('branchId', branchId), c.set('branchId', branchId));
      const [o, s] = await Promise.all([api<Overview>('GET', `${base}/sales/overview?${q}`), api<CashSession[]>('GET', `${base}/cash-sessions?${c}`)]);
      setOv(o);
      setCash(s);
    } catch {
      setErr(true);
    }
  }, [base, branchId, period.from, period.to, period.prevFrom, period.prevTo]);
  useEffect(() => void load(), [load]);

  const download = async (kind: string) => {
    if (!canExport) return ctx.toast('Export réservé au propriétaire, aux administrateurs et aux gérants', 'lock');
    setBusy(kind);
    try {
      const p = new URLSearchParams({ from: period.from, to: period.to });
      if (branchId) p.set('branchId', branchId);
      const r = await downloadReport(`${base}/reports/${kind}?${p}`);
      ctx.toast('Export prêt · ' + r.file, 'table_view');
    } catch (e) {
      ctx.toast(e instanceof Error ? e.message : 'Export impossible', 'error');
    } finally {
      setBusy(null);
    }
  };
  const K = ov?.current;
  const cur = branchId ? ctx.status?.branches.find((b) => b.id === branchId) : undefined;
  const lines: [string, string, string?][] = K
    ? [
        ['Ventes brutes', m(K.grossMinor) + ' DT', plu(K.orders, 'commande payée')],
        ['Remises', '− ' + m(K.discountMinor) + ' DT', plu(K.discountedOrders, 'commande')],
        ['Ventes après remises', m(K.salesMinor) + ' DT', 'Ticket moyen ' + m(K.orders ? K.salesMinor / K.orders : 0) + ' DT'],
        ['Remboursements', '− ' + m(K.refundMinor) + ' DT', plu(K.refundedOrders, 'commande')],
        ['Chiffre d’affaires net', m(K.netMinor) + ' DT'],
        ['Annulations (non encaissées)', m(K.cancelledMinor) + ' DT', plu(K.cancelled, 'commande')],
      ]
    : [];
  const diffs = (cash ?? []).filter((s) => s.differenceMinor);
  return (
    <Page ui={ui} testid="reports-page">
      <Head
        ui={ui}
        eyebrow={'Rapports · ' + business.name + (cur ? ' · ' + cur.name : '')}
        title="Vos"
        em="rapports"
        sub={`Synthèse ${period.lbl} (${period.curL.toLowerCase()}), aux dates locales de chaque établissement. Montants en dinars, à 3 décimales.`}
        actions={<PeriodBar ctx={ctx} />}
      />
      {err ? (
        <Section ui={ui}>
          <Empty icon="cloud_off" title="Rapports indisponibles" body="Impossible de charger les chiffres pour le moment. Vos caisses continuent de fonctionner normalement." cta="Réessayer" run={() => void load()} />
        </Section>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: ui.wide ? 'minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1fr)', gap: ui.gap, alignItems: 'start' }}>
          <Section ui={ui} title="Synthèse des ventes" sub={ov ? 'Calculée à ' + clock(ov.at) : 'Chargement…'} testid="report-summary">
            {!K ? (
              <Skel rows={5} />
            ) : (
              <>
                {lines.map(([k, v, s], i) => (
                  <div key={k} data-testid={`sum-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '12px 0', borderTop: i ? '1px solid var(--line)' : 'none', fontWeight: i === 4 ? 600 : 400 }}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 14 }}>{k}</span>
                      {s && <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>{s}</span>}
                    </span>
                    <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: i === 4 ? 17 : 14, whiteSpace: 'nowrap' }}>{v}</span>
                  </div>
                ))}
                <div style={{ marginTop: 10, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
                  <div style={{ fontSize: 11, fontWeight: 500, letterSpacing: '.09em', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 6 }}>Encaissements</div>
                  {(ov!.payments.length ? ov!.payments : []).map((p) => (
                    <div key={p.method} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', fontSize: 13.5 }}>
                      <span>
                        {p.method === 'cash' ? 'Espèces' : p.method === 'card' ? 'Carte bancaire' : p.method} · {plu(p.count, 'paiement')}
                        {p.refundMinor ? ' · remboursé ' + m(p.refundMinor) : ''}
                      </span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{m(p.amountMinor)} DT</span>
                    </div>
                  ))}
                  {!ov!.payments.length && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Aucun encaissement sur la période.</div>}
                </div>
              </>
            )}
          </Section>
          <Section ui={ui} title="Exports CSV" sub={canExport ? 'Séparateur « ; », décimales à la virgule, compatible Excel.' : 'Réservé au propriétaire, aux administrateurs et aux gérants.'} testid="report-exports">
            {REPORTS.map(([kind, icon, title, sub], i) => (
              <Row
                key={kind}
                first={i === 0}
                icon={canExport ? icon : 'lock'}
                title={title}
                sub={sub}
                right={
                  <Btn icon="download" onClick={() => void download(kind)} busy={busy === kind} disabled={!canExport} testid={`report-${kind}`}>
                    CSV
                  </Btn>
                }
              />
            ))}
          </Section>
        </div>
      )}
      <Section ui={ui} title="Sessions de caisse" sub={cash ? plu(cash.length, 'session') + (diffs.length ? ' · ' + plu(diffs.length, 'écart') : ' · aucun écart') : 'Chargement…'} testid="cash-sessions">
        {!cash ? (
          <Skel />
        ) : !cash.length ? (
          <Empty icon="point_of_sale" title="Aucune session" body="Aucune caisse n’a été ouverte sur cette période." />
        ) : (
          cash.map((s, i) => {
            const d = s.differenceMinor ?? 0;
            return (
              <Row
                key={s.id}
                first={i === 0}
                testid={`cash-${s.id}`}
                icon={s.status === 'open' ? 'lock_open' : 'lock'}
                iconC={d ? 'var(--warn)' : undefined}
                title={`${s.branchName} · ${s.terminal ?? 'Caisse'} · session ${s.number}`}
                sub={
                  `Ouverte ${dShort(s.openedAt.slice(0, 10))} à ${s.openedAt.slice(11, 16)}${s.openedBy ? ' par ' + s.openedBy : ''}` +
                  (s.closedAt ? ` · clôturée à ${s.closedAt.slice(11, 16)}${s.closedBy ? ' par ' + s.closedBy : ''}` : ' · en cours') +
                  ` · fond ${m(s.floatMinor)} · entrées ${m(s.cashInMinor)} · sorties ${m(s.cashOutMinor)}` +
                  (s.diffReason ? ` · motif : ${s.diffReason}` : '') +
                  (s.approvedBy ? ` · validé par ${s.approvedBy}` : '')
                }
                right={
                  <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: 13 }}>
                    {s.status === 'closed' ? (
                      <>
                        <span style={{ display: 'block' }}>
                          Attendu {m(s.expectedMinor ?? 0)} · compté {m(s.countedMinor ?? 0)}
                        </span>
                        <span style={{ display: 'block', marginTop: 3, color: d ? (d < 0 ? 'var(--neg)' : 'var(--warn)') : 'var(--pos)', fontWeight: 600 }}>
                          {d ? 'Écart ' + (d > 0 ? '+' : '−') + m(Math.abs(d)) + ' DT' : 'Sans écart'}
                        </span>
                      </>
                    ) : (
                      <Pill c="var(--accent)" bg="var(--accent-soft)">
                        Ouverte
                      </Pill>
                    )}
                  </span>
                }
              />
            );
          })
        )}
      </Section>
    </Page>
  );
}

/** The design's period segmented control and custom range (shared state with Vue d'ensemble and Ventes). */
export function PeriodBar({ ctx }: { ctx: Ctx }) {
  const p = ctx.periodVm as {
    periods: { label: string; pick: () => void; bg: string; color: string; shadow: string; fw: number }[];
    customBtn: { label: string; bg: string; color: string; border: string };
    toggleCustom: () => void;
    cDraftFrom: string;
    cDraftTo: string;
    setDraftFrom: (e: React.ChangeEvent<HTMLInputElement>) => void;
    setDraftTo: (e: React.ChangeEvent<HTMLInputElement>) => void;
    applyCustom: () => void;
    customMsg: string;
    customErrColor: string;
    customOk: number;
  };
  const open = ctx.open === 'custom';
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <div style={{ display: 'inline-flex', gap: 2, padding: 3, borderRadius: 13, background: 'var(--hover)', maxWidth: '100%', overflowX: 'auto' }}>
        {p.periods.map((x) => (
          <button key={x.label} onClick={x.pick} style={{ height: 34, padding: '0 14px', borderRadius: 10, fontSize: 13, whiteSpace: 'nowrap', background: x.bg, color: x.color, boxShadow: x.shadow, fontWeight: x.fw }}>
            {x.label}
          </button>
        ))}
      </div>
      <div data-pop="custom" style={{ position: 'relative' }}>
        <button onClick={p.toggleCustom} style={{ height: 40, display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', borderRadius: 13, background: p.customBtn.bg, color: p.customBtn.color, border: `1px solid ${p.customBtn.border}`, fontSize: 13, whiteSpace: 'nowrap' }}>
          <Icon name="date_range" />
          {p.customBtn.label}
        </button>
        <div
          style={{
            position: 'absolute', top: 'calc(100% + 8px)', right: 0, width: 300, maxWidth: 'calc(100vw - 32px)', zIndex: 25, background: 'var(--pop)', border: '1px solid var(--line)', borderRadius: 20, boxShadow: 'var(--shadow-pop)', padding: 16,
            opacity: open ? 1 : 0, transform: open ? 'translateY(0) scale(1)' : 'translateY(-6px) scale(.985)', pointerEvents: open ? 'auto' : 'none', transition: 'opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1.1)', transformOrigin: 'top right',
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Field label="Du">
              <input type="date" value={p.cDraftFrom} onChange={p.setDraftFrom} style={{ ...inputStyle(), padding: '0 8px' }} />
            </Field>
            <Field label="Au">
              <input type="date" value={p.cDraftTo} onChange={p.setDraftTo} style={{ ...inputStyle(), padding: '0 8px' }} />
            </Field>
          </div>
          <div style={{ fontSize: 12, color: p.customErrColor, margin: '10px 0' }}>{p.customMsg}</div>
          <button onClick={p.applyCustom} style={{ width: '100%', height: 42, borderRadius: 13, background: 'var(--solid)', color: 'var(--solid-ink)', fontSize: 13, fontWeight: 600, opacity: p.customOk }}>
            Appliquer
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================================== Abonnement

interface Subscription {
  status: string;
  plan: string | null;
  message: string;
  usage: { key: string; label: string; value: number }[];
  features: { key: string; label: string; value: number }[];
}

export function BillingPage({ ctx }: { ctx: Ctx }) {
  const { ui } = ctx;
  const [s, setS] = useState<Subscription | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    api<Subscription>('GET', `/v1/organizations/${ctx.orgId}/subscription`)
      .then(setS)
      .catch(() => setErr(true));
  }, [ctx.orgId]);
  return (
    <Page ui={ui} testid="billing-page">
      <Head ui={ui} eyebrow="Abonnement · Organisation" title="Votre" em="abonnement" sub={s ? s.message : err ? 'Informations indisponibles pour le moment.' : 'Chargement…'} />
      <div style={{ display: 'grid', gridTemplateColumns: ui.wide ? 'minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1fr)', gap: ui.gap, alignItems: 'start' }}>
        <Section ui={ui} title="Utilisation" sub="Ce que votre organisation utilise aujourd’hui." testid="billing-usage">
          {!s ? <Skel rows={4} /> : s.usage.map((u, i) => <Row key={u.key} first={i === 0} title={u.label} right={<span style={{ fontFamily: "'Instrument Serif',serif", fontSize: 28 }}>{nf0.format(u.value)}</span>} />)}
        </Section>
        <Section ui={ui} title="Fonctionnalités" sub="Modules actifs sur votre compte." testid="billing-features">
          {!s ? (
            <Skel rows={4} />
          ) : (
            s.features.map((f, i) => (
              <Row key={f.key} first={i === 0} icon={f.value ? 'check_circle' : 'radio_button_unchecked'} iconC={f.value ? 'var(--pos)' : 'var(--ink-3)'} title={f.label} right={<span style={{ fontFamily: "'Instrument Serif',serif", fontSize: 28 }}>{nf0.format(f.value)}</span>} />
            ))
          )}
        </Section>
      </div>
      <Note icon="credit_card">La facturation, les formules et les moyens de paiement arrivent avec la prochaine étape (Phase 2.5). Aucun montant n’est prélevé d’ici là.</Note>
    </Page>
  );
}

// ============================================================================================== Paramètres

interface Session {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  current: boolean;
}
interface AuditEntry {
  id: string;
  at: string;
  event: string;
  actor: string | null;
  target: string | null;
  details: string | null;
  ip: string | null;
}

const AUDIT: Record<string, string> = {
  member_invited: 'Invitation envoyée',
  member_invitation_revoked: 'Invitation annulée',
  member_invitation_accepted: 'Invitation acceptée',
  member_changed: 'Accès modifié',
  member_revoked: 'Accès retiré',
  permission_denied: 'Action refusée',
  last_owner_protected: 'Dernier propriétaire protégé',
  branch_settings_changed: 'Paramètres d’établissement',
  catalog_product_created: 'Produit ajouté',
  catalog_product_updated: 'Produit modifié',
  catalog_product_archived: 'Produit archivé',
  staff_created: 'Employé ajouté',
  staff_updated: 'Employé modifié',
  staff_pin_reset: 'Code PIN réinitialisé',
  staff_deactivated: 'Employé désactivé',
  login_succeeded: 'Connexion',
  login_failed: 'Échec de connexion',
  password_changed: 'Mot de passe modifié',
};
const ua = (s: string | null) => (!s ? 'Navigateur inconnu' : /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : 'Navigateur') + (s && /Windows/.test(s) ? ' · Windows' : s && /Android/.test(s) ? ' · Android' : s && /iPhone|iPad/.test(s) ? ' · iOS' : s && /Mac OS/.test(s) ? ' · macOS' : '');

export function SettingsPage({ ctx, me, theme, setTheme, onSignedOut }: { ctx: Ctx; me: Me; theme: 'light' | 'dark'; setTheme: (t: 'light' | 'dark') => void; onSignedOut: () => void }) {
  const { ui } = ctx;
  const org = `/v1/organizations/${ctx.orgId}`;
  const [tab, setTab] = useState<'account' | 'notifications' | 'audit'>('account');
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [pw, setPw] = useState({ cur: '', next: '', err: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [email, setEmail] = useState<boolean | null>(null);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const canAudit = ctx.can('audit.read');
  const loadSessions = useCallback(() => api<Session[]>('GET', '/v1/me/sessions').then(setSessions).catch(() => setSessions([])), []);
  useEffect(() => void loadSessions(), [loadSessions]);
  useEffect(() => {
    if (tab === 'notifications' && email === null) void api<{ stockEmail: boolean }>('GET', `${org}/notification-preferences`).then((p) => setEmail(p.stockEmail)).catch(() => setEmail(false));
    if (tab === 'audit' && audit === null && canAudit) void api<AuditEntry[]>('GET', `${org}/audit?limit=100`).then(setAudit).catch(() => setAudit([]));
  }, [tab, email, audit, org, canAudit]);

  const changePassword = async () => {
    if (pw.next.length < 12) return setPw({ ...pw, err: 'Au moins 12 caractères.' });
    setBusy('pw');
    try {
      await api('POST', '/v1/me/password', { currentPassword: pw.cur, newPassword: pw.next });
      setPw({ cur: '', next: '', err: '' });
      ctx.toast('Mot de passe modifié · vos autres sessions ont été fermées', 'lock');
      void loadSessions();
    } catch (e) {
      setPw({ ...pw, err: e instanceof ApiError && (e.status === 400 || e.status === 401 || e.status === 403) ? e.message : 'Modification impossible pour le moment.' });
    } finally {
      setBusy(null);
    }
  };
  const revoke = async (s: Session) => {
    setBusy('s-' + s.id);
    try {
      await api('DELETE', `/v1/me/sessions/${s.id}`);
      if (s.current) return onSignedOut();
      ctx.toast('Session fermée', 'logout');
      await loadSessions();
    } catch (e) {
      ctx.toast(e instanceof Error ? e.message : 'Action impossible', 'error');
    } finally {
      setBusy(null);
    }
  };
  const revokeOthers = async () => {
    setBusy('others');
    try {
      await api('POST', '/v1/me/sessions/revoke-others');
      ctx.toast('Toutes vos autres sessions ont été fermées', 'logout');
      await loadSessions();
    } catch (e) {
      ctx.toast(e instanceof Error ? e.message : 'Action impossible', 'error');
    } finally {
      setBusy(null);
    }
  };
  const setStockEmail = async (on: boolean) => {
    setEmail(on);
    try {
      await api('PUT', `${org}/notification-preferences`, { stockEmail: on });
      ctx.toast(on ? 'Alertes de rupture envoyées par e-mail' : 'Alertes par e-mail désactivées', on ? 'mail' : 'notifications_off');
    } catch (e) {
      setEmail(!on);
      ctx.toast(e instanceof Error ? e.message : 'Action impossible', 'error');
    }
  };

  return (
    <Page ui={ui} testid="settings-page">
      <Head ui={ui} eyebrow="Paramètres · Compte" title="Vos" em="paramètres" sub={'Connecté en tant que ' + me.email + '.'} actions={<Seg value={tab} onPick={setTab} options={[['account', 'Compte et sécurité'], ['notifications', 'Notifications'], ['audit', 'Journal']]} testid="settings-tabs" />} />
      {tab === 'account' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: ui.wide ? 'minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1fr)', gap: ui.gap, alignItems: 'start' }}>
            <Section ui={ui} title="Mot de passe" sub="12 caractères au minimum. Vos autres sessions seront fermées.">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <Field label="Mot de passe actuel">
                  <input type="password" autoComplete="current-password" value={pw.cur} onChange={(e) => setPw({ ...pw, cur: e.target.value, err: '' })} style={inputStyle()} data-testid="pw-current" />
                </Field>
                <Field label="Nouveau mot de passe" error={pw.err}>
                  <input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value, err: '' })} style={inputStyle(!!pw.err)} data-testid="pw-new" />
                </Field>
                <div>
                  <Btn kind="solid" icon="lock_reset" onClick={() => void changePassword()} busy={busy === 'pw'} disabled={!pw.cur || !pw.next} testid="pw-save">
                    Changer le mot de passe
                  </Btn>
                </div>
              </div>
            </Section>
            <Section ui={ui} title="Préférences" sub="Enregistrées sur cet appareil.">
              <Row first icon={theme === 'dark' ? 'dark_mode' : 'light_mode'} title="Thème" sub={theme === 'dark' ? 'Sombre' : 'Clair'} right={<Seg value={theme} onPick={setTheme} options={[['light', 'Clair'], ['dark', 'Sombre']]} testid="pref-theme" />} />
              <Row icon="translate" title="Langue" sub="Français" right={<Pill c="var(--ink-3)" bg="var(--hover)">Seule langue disponible</Pill>} />
              <Row
                icon={me.mfaEnabled ? 'verified_user' : 'shield'}
                iconC={me.mfaEnabled ? 'var(--pos)' : 'var(--warn)'}
                title="Validation en deux étapes"
                sub={me.mfaEnabled ? 'Activée : un code de votre application vous est demandé à la connexion.' : me.mfaRequired ? 'Obligatoire pour votre rôle : activez-la depuis l’assistant de connexion.' : 'Non activée.'}
              />
            </Section>
          </div>
          <Section ui={ui} title="Sessions ouvertes" sub="Les appareils connectés à votre compte." right={sessions && sessions.length > 1 ? <Btn icon="logout" onClick={() => void revokeOthers()} busy={busy === 'others'}>Fermer les autres sessions</Btn> : undefined} testid="sessions">
            {!sessions ? (
              <Skel />
            ) : (
              sessions.map((s, i) => (
                <Row
                  key={s.id}
                  first={i === 0}
                  icon={s.current ? 'laptop_mac' : 'devices'}
                  title={ua(s.userAgent) + (s.current ? ' · cette session' : '')}
                  sub={'Ouverte le ' + dShort(s.createdAt.slice(0, 10)) + ' · active à ' + clock(s.lastSeenAt) + (s.ipAddress ? ' · ' + s.ipAddress : '')}
                  right={
                    <Btn kind={s.current ? 'neg' : 'line'} icon="logout" onClick={() => void revoke(s)} busy={busy === 's-' + s.id}>
                      {s.current ? 'Se déconnecter' : 'Fermer'}
                    </Btn>
                  }
                />
              ))
            )}
          </Section>
        </>
      )}
      {tab === 'notifications' && (
        <Section ui={ui} title="Notifications" sub="Les alertes apparaissent toujours dans la cloche du tableau de bord." testid="settings-notifications">
          <Row first icon="notifications" title="Alertes dans le tableau de bord" sub="Stock faible, rupture, caisse déconnectée, écarts de caisse." right={<Pill c="var(--pos)" bg="var(--pos-soft)">Toujours actives</Pill>} />
          <Row icon="mail" title="Ruptures de stock par e-mail" sub={'Un e-mail à ' + me.email + ' quand un produit suivi tombe à zéro.'} right={<Switch on={!!email} onToggle={() => void setStockEmail(!email)} label="Ruptures de stock par e-mail" disabled={email === null} testid="pref-stock-email" />} />
        </Section>
      )}
      {tab === 'audit' && (
        <Section ui={ui} title="Journal d’activité" sub="Les 100 dernières actions sensibles de l’organisation." testid="audit">
          {!canAudit ? (
            <Empty icon="lock" title="Accès réservé" body="Le journal est consultable par le propriétaire et les administrateurs." />
          ) : !audit ? (
            <Skel rows={5} />
          ) : !audit.length ? (
            <Empty icon="history" title="Aucune action" body="Le journal est vide pour le moment." />
          ) : (
            audit.map((a, i) => (
              <Row
                key={a.id}
                first={i === 0}
                icon={a.event.includes('denied') || a.event.includes('failed') ? 'gpp_bad' : 'history'}
                iconC={a.event.includes('denied') || a.event.includes('failed') ? 'var(--neg)' : undefined}
                title={(AUDIT[a.event] ?? a.event.replace(/_/g, ' ')) + (a.target ? ' · ' + a.target : '')}
                sub={[dShort(a.at.slice(0, 10)) + ' à ' + clock(a.at), a.actor, a.details].filter(Boolean).join(' · ')}
                right={<Dot c="var(--line-2)" />}
              />
            ))
          )}
        </Section>
      )}
    </Page>
  );
}
