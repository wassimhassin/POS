import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import type { Ctx } from './context';
import { dShort, nf0, plu, tnd } from './dash';
import { Btn, Dot, Empty, Field, Head, Icon, inputStyle, Note, Page, Pill, Row, Section, Seg, Skel } from './kit';

/**
 * Phase 2.5 (doc 30): "Abonnement" — the plan, its state and period, limits and usage, features, add-ons; owners also
 * see the invoices (manual payment instructions) and ask for a plan, interval, quantity or add-on change, which the
 * platform invoices and activates once paid. The design names this module ("Votre formule, les établissements inclus et
 * vos factures"); it is built from the drawn screens' blocks (kit.tsx), like the other undrawn modules.
 */

export interface Limit {
  key: string;
  label: string;
  used: number;
  max: number;
}
interface AddonView {
  code: string;
  name: string;
  description: string;
  kind: 'one_time' | 'monthly';
  priceMinor: number;
  quantity: number;
}
interface InvoiceView {
  id: string;
  number: number;
  kind: string;
  status: 'issued' | 'paid' | 'void';
  currency: string;
  totalMinor: number;
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  paymentMethod: string | null;
  paymentReference: string | null;
  lines: { label: string; quantity: number; unitMinor: number; totalMinor: number }[];
  instructions: string;
}
interface PlanOffer {
  code: string;
  name: string;
  description: string;
  monthlyMinor: number;
  annualMinor: number;
  includedBusinesses: number;
  includedBranches: number;
  terminalsPerBranch: number;
  waiterPhonesPerBranch: number;
  maxBusinesses: number;
  maxBranches: number;
  extraBusinessMonthlyMinor: number;
  extraBranchMonthlyMinor: number;
  extraTerminalMonthlyMinor: number;
  features: string[];
  current: boolean;
}
interface RequestView {
  id: string;
  planCode: string;
  interval: 'month' | 'year';
  extraBusinesses: number;
  extraBranches: number;
  extraTerminalsPerBranch: number;
  addons: { code: string; quantity: number }[];
  note: string | null;
  status: string;
  createdAt: string;
  estimateMinor: number;
}
export interface SubscriptionView {
  status: 'trial' | 'active' | 'grace' | 'expired' | 'suspended' | 'cancelled';
  statusLabel: string;
  planCode: string;
  planName: string;
  interval: 'month' | 'year';
  currency: string;
  periodPriceMinor: number;
  periodStart: string;
  periodEnd: string;
  validUntil: string;
  daysLeft: number;
  paymentGraceDays: number;
  offlineGraceHours: number;
  suspendedReason: string | null;
  warning: { tone: 'info' | 'warn' | 'err'; title: string; body: string } | null;
  limits: Limit[];
  features: { key: string; label: string; included: boolean }[];
  extraBusinesses: number;
  extraBranches: number;
  extraTerminalsPerBranch: number;
  addons: AddonView[];
  invoices: InvoiceView[];
  plans: PlanOffer[];
  addonOffers: AddonView[];
  openRequest: RequestView | null;
  canManage: boolean;
  paymentInstructions: string;
}

const m = (minor: number) => tnd(minor / 1000);
export const STATE_TONE: Record<string, [string, string]> = {
  trial: ['var(--accent)', 'var(--accent-soft)'],
  active: ['var(--pos)', 'var(--pos-soft)'],
  grace: ['var(--warn)', 'var(--warn-soft)'],
  expired: ['var(--neg)', 'var(--neg-soft)'],
  suspended: ['var(--neg)', 'var(--neg-soft)'],
  cancelled: ['var(--ink-3)', 'var(--hover)'],
};
const TONE: Record<string, [string, string, string]> = { info: ['var(--accent)', 'var(--accent-soft)', 'info'], warn: ['var(--warn)', 'var(--warn-soft)', 'schedule'], err: ['var(--neg)', 'var(--neg-soft)', 'block'] };
const METHOD: Record<string, string> = { transfer: 'Virement', cash: 'Espèces', cheque: 'Chèque', card_terminal: 'Carte (TPE)' };

/** The banner the shell shows on every page while the subscription needs attention (design: renew, grace, expired). */
export function SubscriptionBanner({ warning, onOpen }: { warning: SubscriptionView['warning']; onOpen?: () => void }) {
  if (!warning) return null;
  const [c, bg, icon] = TONE[warning.tone] ?? TONE.info!;
  return (
    <div data-testid="subscription-banner" data-tone={warning.tone} style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap', padding: '14px 18px', borderRadius: 18, background: bg, animation: 'rise .4s ease both' }}>
      <Icon name={icon} size={20} color={c} style={{ marginTop: 1 }} />
      <span style={{ flex: '1 1 260px', minWidth: 0, fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink)' }}>
        <b style={{ fontWeight: 600 }}>{warning.title}.</b> <span style={{ color: 'var(--ink-2)' }}>{warning.body}</span>
      </span>
      {onOpen && (
        <button onClick={onOpen} style={{ fontSize: 13, fontWeight: 600, color: c, display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}>
          Voir l’abonnement <Icon name="arrow_forward" size={16} />
        </button>
      )}
    </div>
  );
}

export function BillingPage({ ctx, onChanged }: { ctx: Ctx; onChanged?: () => void }) {
  const { ui } = ctx;
  const base = `/v1/organizations/${ctx.orgId}/subscription`;
  const [sub, setSub] = useState<SubscriptionView | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setSub(await api<SubscriptionView>('GET', base));
      setErr(false);
    } catch {
      setErr(true);
    }
  }, [base]);
  useEffect(() => void load(), [load]);

  if (err && !sub)
    return (
      <Page ui={ui} testid="billing-page">
        <Section ui={ui}>
          <Empty icon="cloud_off" title="Abonnement indisponible" body="Impossible de charger votre abonnement pour le moment. Vos caisses continuent de fonctionner selon leur dernière licence." cta="Réessayer" run={() => void load()} />
        </Section>
      </Page>
    );
  if (!sub)
    return (
      <Page ui={ui} testid="billing-page">
        <Head ui={ui} eyebrow="Abonnement · Organisation" title="Votre" em="abonnement" sub="Chargement…" />
        <Section ui={ui}>
          <Skel rows={4} />
        </Section>
      </Page>
    );

  const [sc, sbg] = STATE_TONE[sub.status] ?? STATE_TONE.active!;
  const end = sub.status === 'grace' || sub.status === 'expired' ? sub.validUntil : sub.periodEnd;
  return (
    <Page ui={ui} testid="billing-page">
      <Head
        ui={ui}
        eyebrow="Abonnement · Organisation"
        title="Votre"
        em="abonnement"
        sub={
          sub.status === 'trial'
            ? `Période d’essai de la formule ${sub.planName} jusqu’au ${dShort(sub.periodEnd.slice(0, 10))} · ${plu(sub.daysLeft, 'jour')} restant${sub.daysLeft > 1 ? 's' : ''}.`
            : `Formule ${sub.planName}, ${sub.interval === 'year' ? 'annuelle' : 'mensuelle'} · ${m(sub.periodPriceMinor)} ${sub.currency} par ${sub.interval === 'year' ? 'an' : 'mois'}.`
        }
      />
      <SubscriptionBanner warning={sub.warning} />
      <div style={{ display: 'grid', gridTemplateColumns: ui.wide ? 'minmax(0,1.1fr) minmax(0,.9fr)' : 'minmax(0,1fr)', gap: ui.gap, alignItems: 'start' }}>
        <Section
          ui={ui}
          testid="billing-plan"
          title={sub.planName}
          sub={`${sub.interval === 'year' ? 'Annuel' : 'Mensuel'} · ${sub.status === 'expired' || sub.status === 'cancelled' ? 'terminé le' : sub.status === 'grace' ? 'paiement attendu avant le' : 'jusqu’au'} ${dShort(end.slice(0, 10))} ${end.slice(0, 4)}`}
          right={
            <Pill c={sc} bg={sbg}>
              <Dot c={sc} />
              <span data-testid="billing-state">{sub.statusLabel}</span>
            </Pill>
          }
        >
          {sub.limits.map((l, i) => (
            <LimitRow key={l.key} limit={l} first={i === 0} />
          ))}
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Note icon="wifi_off">
              Sans Internet, les caisses fonctionnent normalement jusqu’à {sub.offlineGraceHours >= 48 ? `${Math.round(sub.offlineGraceHours / 24)} jours` : `${sub.offlineGraceHours} h`} après leur dernière vérification. Après la fin de l’abonnement
              {sub.paymentGraceDays ? ` et ${plu(sub.paymentGraceDays, 'jour')} de grâce` : ''}, seules les nouvelles ventes sont suspendues : encaissement des commandes ouvertes, historique, rapports et clôture restent accessibles.
            </Note>
          </div>
        </Section>
        <Section ui={ui} title="Fonctionnalités" sub="Incluses dans votre formule." testid="billing-features">
          {sub.features.map((f, i) => (
            <Row
              key={f.key}
              first={i === 0}
              icon={f.included ? 'check_circle' : 'lock'}
              iconC={f.included ? 'var(--pos)' : 'var(--ink-3)'}
              title={f.label}
              right={<Pill c={f.included ? 'var(--pos)' : 'var(--ink-3)'} bg={f.included ? 'var(--pos-soft)' : 'var(--hover)'}>{f.included ? 'Inclus' : 'Non inclus'}</Pill>}
            />
          ))}
          {sub.addons.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 500, letterSpacing: '.09em', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 4 }}>Options</div>
              {sub.addons.map((a, i) => (
                <Row key={a.code} first={i === 0} icon="add_circle" title={`${a.name}${a.quantity > 1 ? ` × ${a.quantity}` : ''}`} sub={a.kind === 'monthly' ? `${m(a.priceMinor)} ${sub.currency} par mois` : 'Acquis'} />
              ))}
            </div>
          )}
        </Section>
      </div>
      {sub.canManage ? (
        <ChangePlan ctx={ctx} sub={sub} onDone={() => (void load(), onChanged?.())} />
      ) : (
        <Note icon="lock">Le choix de la formule et les factures sont réservés au propriétaire de l’organisation.</Note>
      )}
      {sub.canManage && (
        <Section ui={ui} title="Factures" sub={sub.invoices.length ? `${plu(sub.invoices.length, 'facture')} · réglement confirmé par votre conseiller` : 'Aucune facture pour le moment.'} testid="billing-invoices">
          {sub.invoices.length === 0 ? (
            <Empty icon="receipt_long" title="Aucune facture" body="Vos factures apparaîtront ici dès votre première demande de formule." />
          ) : (
            sub.invoices.map((inv, i) => {
              const [c, bg] = inv.status === 'paid' ? ['var(--pos)', 'var(--pos-soft)'] : inv.status === 'void' ? ['var(--ink-3)', 'var(--hover)'] : ['var(--warn)', 'var(--warn-soft)'];
              const isOpen = open === inv.id;
              return (
                <div key={inv.id} data-testid={`invoice-${inv.number}`}>
                  <Row
                    first={i === 0}
                    icon="receipt_long"
                    title={`Facture n° ${String(inv.number).padStart(5, '0')} · ${m(inv.totalMinor)} ${inv.currency}`}
                    sub={
                      (inv.kind === 'period' ? (inv.periodStart ? `Période du ${dShort(inv.periodStart.slice(0, 10))} au ${dShort(inv.periodEnd!.slice(0, 10))}` : 'Abonnement') : 'Options') +
                      ` · émise le ${dShort(inv.issuedAt.slice(0, 10))}` +
                      (inv.status === 'paid' ? ` · réglée le ${dShort(inv.paidAt!.slice(0, 10))}${inv.paymentMethod ? ` (${METHOD[inv.paymentMethod] ?? inv.paymentMethod})` : ''}` : inv.status === 'issued' ? ` · à régler avant le ${dShort(inv.dueAt.slice(0, 10))}` : '')
                    }
                    onClick={() => setOpen(isOpen ? null : inv.id)}
                    right={
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <Pill c={c} bg={bg}>
                          {inv.status === 'paid' ? 'Réglée' : inv.status === 'void' ? 'Annulée' : 'À régler'}
                        </Pill>
                        <Icon name={isOpen ? 'expand_less' : 'expand_more'} color="var(--ink-3)" />
                      </span>
                    }
                  />
                  {isOpen && (
                    <div style={{ padding: '0 0 14px 48px', animation: 'rise .3s ease both' }}>
                      {inv.lines.map((l, k) => (
                        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', fontSize: 13, color: 'var(--ink-2)' }}>
                          <span style={{ minWidth: 0 }}>
                            {l.label}
                            {l.quantity > 1 ? ` × ${l.quantity}` : ''}
                          </span>
                          <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{m(l.totalMinor)}</span>
                        </div>
                      ))}
                      {inv.status === 'issued' && (
                        <div style={{ marginTop: 8 }}>
                          <Note icon="account_balance">{inv.instructions}</Note>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </Section>
      )}
    </Page>
  );
}

function LimitRow({ limit, first }: { limit: Limit; first: boolean }) {
  const ratio = limit.max > 0 ? Math.min(1, limit.used / limit.max) : 1;
  const full = limit.used >= limit.max;
  return (
    <div data-testid={`limit-${limit.key}`} style={{ padding: '12px 0', borderTop: first ? 'none' : '1px solid var(--line)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 14 }}>
        <span>{limit.label}</span>
        <span style={{ fontVariantNumeric: 'tabular-nums', color: full ? 'var(--warn)' : 'var(--ink-2)', fontWeight: 500 }}>
          {nf0.format(limit.used)} / {nf0.format(limit.max)}
        </span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--hover)', marginTop: 8, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${ratio * 100}%`, borderRadius: 3, background: full ? 'var(--warn)' : 'var(--accent)', transition: 'width 1s cubic-bezier(.22,1,.36,1)' }} />
      </div>
    </div>
  );
}

function Stepper({ value, set, max, label, testid }: { value: number; set: (n: number) => void; max: number; label: string; testid: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} aria-label={label}>
      <button aria-label={`Moins · ${label}`} data-testid={`${testid}-minus`} onClick={() => set(Math.max(0, value - 1))} disabled={value <= 0}
        style={{ width: 40, height: 40, borderRadius: 12, border: '1px solid var(--line-2)', display: 'grid', placeItems: 'center', opacity: value <= 0 ? 0.4 : 1 }}>
        <Icon name="remove" />
      </button>
      <span style={{ minWidth: 28, textAlign: 'center', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }} data-testid={testid}>
        {value}
      </span>
      <button aria-label={`Plus · ${label}`} data-testid={`${testid}-plus`} onClick={() => set(Math.min(max, value + 1))} disabled={value >= max}
        style={{ width: 40, height: 40, borderRadius: 12, border: '1px solid var(--line-2)', display: 'grid', placeItems: 'center', opacity: value >= max ? 0.4 : 1 }}>
        <Icon name="add" />
      </button>
    </span>
  );
}

function ChangePlan({ ctx, sub, onDone }: { ctx: Ctx; sub: SubscriptionView; onDone: () => void }) {
  const { ui } = ctx;
  const base = `/v1/organizations/${ctx.orgId}/subscription/requests`;
  const initial = sub.openRequest ?? {
    planCode: sub.plans.find((p) => p.current && p.monthlyMinor > 0)?.code ?? sub.plans.find((p) => p.monthlyMinor > 0)?.code ?? sub.planCode,
    interval: sub.interval,
    extraBusinesses: sub.extraBusinesses,
    extraBranches: sub.extraBranches,
    extraTerminalsPerBranch: sub.extraTerminalsPerBranch,
    addons: [] as { code: string; quantity: number }[],
    note: '',
  };
  const [plan, setPlan] = useState(initial.planCode);
  const [interval, setInterval] = useState<'month' | 'year'>(initial.interval);
  const [biz, setBiz] = useState(initial.extraBusinesses);
  const [br, setBr] = useState(initial.extraBranches);
  const [tills, setTills] = useState(initial.extraTerminalsPerBranch);
  const [addons, setAddons] = useState<Record<string, number>>(Object.fromEntries(initial.addons.map((a) => [a.code, a.quantity])));
  const [note, setNote] = useState(initial.note ?? '');
  const [busy, setBusy] = useState(false);
  const offers = sub.plans.filter((p) => p.monthlyMinor > 0);
  const p = offers.find((x) => x.code === plan) ?? offers[0];

  const estimate = useMemo(() => {
    if (!p) return 0;
    const months = interval === 'year' ? 10 : 1;
    const branches = Math.min(p.maxBranches, p.includedBranches + br);
    let t = interval === 'year' ? p.annualMinor : p.monthlyMinor;
    t += biz * p.extraBusinessMonthlyMinor * months + br * p.extraBranchMonthlyMinor * months + tills * branches * p.extraTerminalMonthlyMinor * months;
    for (const a of sub.addonOffers) t += (addons[a.code] ?? 0) * a.priceMinor * (a.kind === 'monthly' ? months : 1);
    return t;
  }, [p, interval, biz, br, tills, addons, sub.addonOffers]);

  if (!p) return null;
  const submit = async () => {
    setBusy(true);
    try {
      await api('POST', base, {
        planCode: p.code, interval, extraBusinesses: biz, extraBranches: br, extraTerminalsPerBranch: tills,
        addons: Object.entries(addons).filter(([, q]) => q > 0).map(([code, quantity]) => ({ code, quantity })), note: note.trim() || null,
      });
      ctx.toast('Demande envoyée · votre conseiller vous adresse la facture', 'forward_to_inbox');
      onDone();
    } catch (e) {
      ctx.toast(e instanceof ApiError ? e.message : 'Demande impossible', 'error');
    } finally {
      setBusy(false);
    }
  };
  const withdraw = async () => {
    if (!sub.openRequest) return;
    setBusy(true);
    try {
      await api('DELETE', `${base}/${sub.openRequest.id}`);
      ctx.toast('Demande retirée', 'undo');
      onDone();
    } catch (e) {
      ctx.toast(e instanceof ApiError ? e.message : 'Action impossible', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      ui={ui}
      testid="billing-change"
      title={sub.status === 'trial' || sub.status === 'expired' ? 'Choisir votre formule' : 'Modifier votre formule'}
      sub="Votre conseiller vous adresse la facture ; la formule est activée dès la confirmation du paiement."
      right={<Seg value={interval} onPick={setInterval} options={[['month', 'Mensuel'], ['year', 'Annuel · 2 mois offerts']]} testid="billing-interval" />}
    >
      {sub.openRequest && (
        <div style={{ marginBottom: 14 }}>
          <Note icon="hourglass_top" color="var(--accent)" bg="var(--accent-soft)">
            Demande envoyée le {dShort(sub.openRequest.createdAt.slice(0, 10))} · {sub.plans.find((x) => x.code === sub.openRequest!.planCode)?.name ?? sub.openRequest.planCode},{' '}
            {sub.openRequest.interval === 'year' ? 'annuel' : 'mensuel'} · {m(sub.openRequest.estimateMinor)} {sub.currency} estimés. Votre conseiller la traite.{' '}
            <button onClick={() => void withdraw()} style={{ color: 'var(--accent)', fontWeight: 600 }} data-testid="billing-withdraw">
              Retirer la demande
            </button>
          </Note>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: ui.mobile ? 'minmax(0,1fr)' : `repeat(${Math.min(3, offers.length)},minmax(0,1fr))`, gap: 12 }}>
        {offers.map((o) => {
          const on = o.code === p.code;
          return (
            <button
              key={o.code}
              data-testid={`plan-${o.code}`}
              onClick={() => (setPlan(o.code), setBiz(Math.min(biz, o.maxBusinesses - o.includedBusinesses)), setBr(Math.min(br, o.maxBranches - o.includedBranches)))}
              style={{ textAlign: 'left', padding: 18, borderRadius: 18, border: `1.5px solid ${on ? 'var(--accent)' : 'var(--line)'}`, background: on ? 'var(--accent-soft)' : 'transparent', display: 'flex', flexDirection: 'column', gap: 8, transition: 'background .25s, border-color .25s' }}
            >
              <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                <span style={{ fontFamily: "'Instrument Serif',serif", fontSize: 26, lineHeight: 1 }}>{o.name}</span>
                {o.current && <Pill c="var(--ink-2)" bg="var(--hover)">Actuelle</Pill>}
              </span>
              <span style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.45 }}>{o.description}</span>
              <span style={{ fontSize: 15, fontWeight: 600 }}>
                {m(interval === 'year' ? o.annualMinor : o.monthlyMinor)} {sub.currency} <span style={{ fontWeight: 400, color: 'var(--ink-3)', fontSize: 13 }}>/ {interval === 'year' ? 'an' : 'mois'}</span>
              </span>
              <span style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5 }}>
                {plu(o.includedBranches, 'établissement')} · {plu(o.terminalsPerBranch, 'caisse')} par site{o.waiterPhonesPerBranch ? ` · ${plu(o.waiterPhonesPerBranch, 'téléphone')} serveur` : ''} · {o.features.length} fonctionnalité{o.features.length > 1 ? 's' : ''}
              </span>
            </button>
          );
        })}
      </div>
      <div style={{ marginTop: 18 }}>
        {p.maxBusinesses > p.includedBusinesses && (
          <Row first icon="domain" title="Entreprises supplémentaires" sub={`${m(p.extraBusinessMonthlyMinor)} ${sub.currency} par mois chacune · ${p.includedBusinesses} incluse${p.includedBusinesses > 1 ? 's' : ''}`}
            right={<Stepper value={biz} set={setBiz} max={p.maxBusinesses - p.includedBusinesses} label="Entreprises supplémentaires" testid="extra-businesses" />} />
        )}
        {p.maxBranches > p.includedBranches && (
          <Row first={p.maxBusinesses <= p.includedBusinesses} icon="storefront" title="Établissements supplémentaires" sub={`${m(p.extraBranchMonthlyMinor)} ${sub.currency} par mois chacun · ${p.includedBranches} inclus`}
            right={<Stepper value={br} set={setBr} max={p.maxBranches - p.includedBranches} label="Établissements supplémentaires" testid="extra-branches" />} />
        )}
        <Row icon="point_of_sale" title="Caisses supplémentaires par établissement" sub={`${m(p.extraTerminalMonthlyMinor)} ${sub.currency} par mois et par établissement · ${p.terminalsPerBranch} incluses`}
          right={<Stepper value={tills} set={setTills} max={20} label="Caisses supplémentaires" testid="extra-tills" />} />
        {sub.addonOffers.map((a) => (
          <Row key={a.code} icon={a.kind === 'monthly' ? 'support_agent' : a.code.includes('pack') || a.code.includes('imprim') ? 'devices' : 'build'} title={a.name}
            sub={`${a.description} · ${m(a.priceMinor)} ${sub.currency}${a.kind === 'monthly' ? ' par mois' : ''}`}
            right={<Stepper value={addons[a.code] ?? 0} set={(n) => setAddons((x) => ({ ...x, [a.code]: n }))} max={a.kind === 'monthly' ? 1 : 20} label={a.name} testid={`addon-${a.code}`} />} />
        ))}
      </div>
      <div style={{ marginTop: 14 }}>
        <Field label="Précision pour votre conseiller" hint="Facultatif">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} style={{ ...inputStyle(), height: 'auto', padding: '10px 14px', resize: 'vertical', fontFamily: 'inherit' }} />
        </Field>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
        <span>
          <span style={{ display: 'block', fontSize: 12.5, color: 'var(--ink-3)' }}>Estimation {interval === 'year' ? 'pour un an' : 'pour le premier mois'}</span>
          <span style={{ fontFamily: "'Instrument Serif',serif", fontSize: 32 }} data-testid="billing-estimate">
            {m(estimate)} <span style={{ fontSize: 16, fontFamily: 'inherit' }}>{sub.currency}</span>
          </span>
        </span>
        <Btn kind="solid" icon="send" onClick={() => void submit()} busy={busy} testid="billing-request">
          {sub.openRequest ? 'Mettre à jour la demande' : 'Envoyer la demande'}
        </Btn>
      </div>
      <div style={{ marginTop: 12 }}>
        <Note icon="account_balance">{sub.paymentInstructions}</Note>
      </div>
    </Section>
  );
}
