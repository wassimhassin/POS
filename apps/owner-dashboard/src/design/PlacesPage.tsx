import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Business } from '../api';
import { QrCodes } from '../QrCodes';
import type { BranchStatus, Ctx } from './context';
import { clock, dShort, plu } from './dash';
import { Btn, Dot, Empty, Field, Head, Icon, inputStyle, Note, Page, Pill, Row, Section, Seg, Switch } from './kit';

/**
 * Phase 2.4H (doc 29): "Établissements" — business and branches (create, rename, archive, restore), each branch's main
 * till (gateway activation and replacement), its tills and waiter phones as reported by the gateway, connectivity and
 * data freshness, reporting time zone, oversell policy, and the QR ordering module (Phase 2.4F) in its own tab.
 */

const ZONES: [string, string][] = [
  ['Africa/Tunis', 'Tunisie (Africa/Tunis)'],
  ['Africa/Algiers', 'Algérie (Africa/Algiers)'],
  ['Africa/Casablanca', 'Maroc (Africa/Casablanca)'],
  ['Africa/Tripoli', 'Libye (Africa/Tripoli)'],
  ['Europe/Paris', 'France (Europe/Paris)'],
  ['UTC', 'UTC'],
];
interface ActivationCode {
  code: string;
  expiresAt: string;
  branchId: string;
  branchName: string;
  replace: boolean;
}
export const groupCode = (code: string) => (code.replace(/[^A-Za-z0-9]/g, '').match(/.{1,5}/g) ?? []).join('-');

export function connectivity(b: BranchStatus) {
  if (b.archived) return { label: 'Archivé', c: 'var(--ink-3)', bg: 'var(--hover)', sub: 'Historique conservé · aucune nouvelle opération' };
  if (!b.gatewayActive) return { label: 'Aucune caisse', c: 'var(--ink-3)', bg: 'var(--hover)', sub: 'Activez la caisse principale pour commencer à vendre' };
  if (b.heldSince) return { label: 'Synchronisation suspendue', c: 'var(--neg)', bg: 'var(--neg-soft)', sub: 'Données retenues par la caisse depuis ' + clock(b.heldSince) };
  if (!b.online) return { label: 'Déconnecté', c: 'var(--warn)', bg: 'var(--warn-soft)', sub: 'Dernier contact ' + when(b.lastContactAt) + ' · chiffres arrêtés à ' + clock(b.lastEventAt ?? b.lastContactAt) };
  return { label: 'En ligne', c: 'var(--pos)', bg: 'var(--pos-soft)', sub: 'Synchronisé ' + when(b.lastContactAt) };
}
export function when(iso: string | null | undefined) {
  if (!iso) return 'jamais';
  const d = new Date(iso);
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  return d.toDateString() === new Date().toDateString() ? 'à ' + clock(iso) : 'le ' + dShort(iso.slice(0, 10)) + ' à ' + clock(iso);
}

export function PlacesPage({ ctx, onBusinessesChanged }: { ctx: Ctx; onBusinessesChanged: () => void }) {
  const { ui, business, status } = ctx;
  const org = `/v1/organizations/${ctx.orgId}`;
  const [tab, setTab] = useState<'branches' | 'qr' | 'business'>('branches');
  const [issued, setIssued] = useState<ActivationCode | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [policy, setPolicy] = useState<Record<string, { block: boolean; pending: boolean }>>({});
  const [edit, setEdit] = useState<{ id: string; name: string; err?: string } | null>(null);
  const [adding, setAdding] = useState<{ name: string; err?: string } | null>(null);
  const canBranches = ctx.can('branches.manage');
  const canArchive = ctx.can('branches.archive');

  const loadPolicy = useCallback(async () => {
    try {
      const o = await api<{ branches: { id: string; blockOversell: boolean; pendingCommands: number }[] }>('GET', `${org}/businesses/${business.id}/stock`);
      setPolicy(Object.fromEntries(o.branches.map((b) => [b.id, { block: b.blockOversell, pending: b.pendingCommands > 0 }])));
    } catch {
      // no stock module data yet: the default (block) is shown
    }
  }, [org, business.id]);
  useEffect(() => void loadPolicy(), [loadPolicy]);

  const fail = (e: unknown) => ctx.toast(e instanceof Error ? e.message : 'Action impossible', 'error');
  const run = async (key: string, f: () => Promise<unknown>, ok: string, icon = 'check_circle') => {
    setBusy(key);
    try {
      await f();
      ctx.toast(ok, icon);
      ctx.refreshStatus();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const activate = (b: BranchStatus) => {
    const go = () =>
      run('act-' + b.id, async () => setIssued(await api<ActivationCode>('POST', `${org}/branches/${b.id}/activation-code`, { replace: b.gatewayActive })), 'Code d’activation créé pour ' + b.name, 'key');
    if (!b.gatewayActive) return void go();
    ctx.dialog({
      icon: 'swap_horiz', tone: 'warn', title: 'Remplacer la caisse principale de ' + b.name + ' ?',
      body: 'Le code permettra d’installer une nouvelle caisse principale. À son activation, l’ancienne cessera de se synchroniser : utilisez-le seulement si la caisse actuelle est remplacée ou hors service.',
      actions: [
        { label: 'Annuler', run: ctx.closeDialog },
        { label: 'Créer le code', kind: 'solid', run: () => (ctx.closeDialog(), void go()) },
      ],
    });
  };
  const setBlock = (b: BranchStatus, block: boolean) =>
    run(
      'pol-' + b.id,
      async () => {
        await api('POST', `${org}/businesses/${business.id}/branches/${b.id}/stock/commands`, { kind: 'policy', blockOversell: block });
        setPolicy((p) => ({ ...p, [b.id]: { block, pending: true } }));
        setTimeout(() => void loadPolicy(), 4000);
      },
      block ? `${b.name} : vente bloquée au-delà du stock disponible` : `${b.name} : vente autorisée même sans stock (alertes conservées)`,
      'inventory_2',
    );
  const setZone = (b: BranchStatus, timeZone: string) =>
    run('tz-' + b.id, () => api('PUT', `${org}/branches/${b.id}/settings`, { expectedVersion: b.version, timeZone }), `${b.name} : rapports à l’heure de ${timeZone}`, 'schedule');
  const rename = async () => {
    if (!edit) return;
    const b = status?.branches.find((x) => x.id === edit.id);
    const name = edit.name.trim().replace(/\s+/g, ' ');
    if (!b) return;
    if (name.length < 2 || name.length > 80) return setEdit({ ...edit, err: 'Entre 2 et 80 caractères.' });
    await run('ren-' + b.id, () => api('PATCH', `${org}/branches/${b.id}`, { name, expectedVersion: b.version }), 'Établissement renommé « ' + name + ' »', 'edit');
    setEdit(null);
  };
  const add = async () => {
    if (!adding) return;
    const name = adding.name.trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 80) return setAdding({ ...adding, err: 'Entre 2 et 80 caractères.' });
    if (status?.branches.some((b) => b.name.toLowerCase() === name.toLowerCase())) return setAdding({ ...adding, err: 'Un établissement porte déjà ce nom.' });
    await run('add', () => api('POST', `${org}/businesses/${business.id}/branches`, { name }), 'Établissement « ' + name + ' » créé · activez sa caisse principale', 'storefront');
    setAdding(null);
  };
  const archive = (b: BranchStatus) =>
    b.archived
      ? void run('arc-' + b.id, () => api('POST', `${org}/branches/${b.id}/restore`, { expectedVersion: b.version }), b.name + ' restauré', 'unarchive')
      : ctx.dialog({
          icon: 'archive', tone: 'neg', title: 'Archiver ' + b.name + ' ?',
          body: 'L’historique des ventes est conservé. La caisse principale garde les nouvelles opérations sans les synchroniser tant que l’établissement est archivé. Vous pourrez le restaurer.',
          actions: [
            { label: 'Annuler', run: ctx.closeDialog },
            { label: 'Archiver', kind: 'neg', run: () => (ctx.closeDialog(), void run('arc-' + b.id, () => api('POST', `${org}/branches/${b.id}/archive`, { expectedVersion: b.version }), b.name + ' archivé', 'archive')) },
          ],
        });

  // Phase 2.5 (doc 30): a lost or replaced device stops working on the branch with its next license (signed by the cloud).
  const revokeDevice = (b: BranchStatus, t: BranchStatus['terminals'][number]) =>
    ctx.dialog({
      icon: 'phonelink_erase', tone: 'neg', title: `Révoquer « ${t.name} » ?`,
      body: `${t.kind === 'waiter' ? 'Ce téléphone serveur' : 'Cette caisse'} ne pourra plus se connecter à ${b.name}. La révocation est transmise à la caisse principale avec sa prochaine licence${b.online ? ' (dans quelques minutes)' : ', dès sa reconnexion'}. Les ventes déjà enregistrées sont conservées.`,
      actions: [
        { label: 'Annuler', run: ctx.closeDialog },
        {
          label: 'Révoquer', kind: 'neg',
          run: () => (ctx.closeDialog(), void run('rv-' + t.id, () => api('POST', `${org}/branches/${b.id}/terminals/${t.id}/revoke`), `« ${t.name} » révoqué · appliqué par ${b.name} à sa prochaine licence`, 'phonelink_erase')),
        },
      ],
    });

  const list = status?.branches ?? [];
  const active = list.filter((b) => !b.archived);
  const online = active.filter((b) => b.gatewayActive && b.online).length;
  return (
    <Page ui={ui} testid="places-page">
      <Head
        ui={ui}
        eyebrow={'Établissements · ' + business.name}
        title="Vos"
        em="établissements"
        sub={
          status
            ? `${plu(active.length, 'établissement')} · ${online} en ligne${active.length - online ? ` · ${active.length - online} hors ligne ou sans caisse` : ''}. Chaque établissement a une caisse principale qui héberge la passerelle locale et se synchronise avec le cloud.`
            : 'Chargement…'
        }
        actions={
          <>
            <Seg value={tab} onPick={setTab} options={[['branches', 'Établissements'], ['qr', 'Commande QR'], ['business', 'Entreprise']]} testid="places-tabs" />
            {tab === 'branches' && canBranches && (
              <Btn kind="solid" icon="add" onClick={() => setAdding({ name: '' })} testid="branch-add">
                Nouvel établissement
              </Btn>
            )}
          </>
        }
      />

      {issued && (
        <Section ui={ui} testid="activation-code">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>
              Code d’activation · {issued.branchName}
              {issued.replace ? ' · remplace la caisse principale actuelle' : ''}
            </span>
            <span data-testid="activation-code-value" style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontSize: ui.mobile ? 24 : 30, fontWeight: 600, letterSpacing: '.06em', userSelect: 'all', overflowWrap: 'anywhere' }}>
              {groupCode(issued.code)}
            </span>
            <span style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 }}>
              Saisissez-le dans l’assistant d’installation de la caisse principale (étape Activation). Usage unique, valable jusqu’à {clock(issued.expiresAt)}. Il ne sera plus affiché.
            </span>
            <div>
              <Btn onClick={() => setIssued(null)}>J’ai noté le code</Btn>
            </div>
          </div>
        </Section>
      )}

      {tab === 'qr' && <QrCodes organizationId={ctx.orgId} business={business} notify={(t) => ctx.toast(t, 'qr_code_2')} />}
      {tab === 'business' && <BusinessTab ctx={ctx} onChanged={onBusinessesChanged} />}

      {tab === 'branches' && adding && (
        <Section ui={ui} title="Nouvel établissement" sub="Il partage la carte et l’équipe de l’entreprise. Vous activerez ensuite sa caisse principale.">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ flex: '1 1 260px' }}>
              <Field label="Nom" error={adding.err}>
                <input autoFocus value={adding.name} onChange={(e) => setAdding({ name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && void add()} placeholder="ex. La Marsa" style={inputStyle(!!adding.err)} data-testid="branch-add-name" />
              </Field>
            </div>
            <div style={{ display: 'flex', gap: 8, paddingTop: 26 }}>
              <Btn onClick={() => setAdding(null)}>Annuler</Btn>
              <Btn kind="solid" icon="check" onClick={() => void add()} busy={busy === 'add'} testid="branch-add-save">
                Créer
              </Btn>
            </div>
          </div>
        </Section>
      )}

      {tab === 'branches' &&
        (!status ? (
          <Section ui={ui}>
            <div className="sk" style={{ height: 120, borderRadius: 16 }} />
          </Section>
        ) : list.length === 0 ? (
          <Section ui={ui}>
            <Empty icon="storefront" title="Aucun établissement" body="Créez votre premier établissement pour activer sa caisse." cta={canBranches ? 'Nouvel établissement' : undefined} run={() => setAdding({ name: '' })} />
          </Section>
        ) : (
          [...active, ...list.filter((b) => b.archived)].map((b, i) => {
            const cn = connectivity(b);
            const pol = policy[b.id];
            const tills = b.terminals.filter((t) => t.kind === 'till');
            const phones = b.terminals.filter((t) => t.kind === 'waiter');
            return (
              <Section
                key={b.id}
                ui={ui}
                delay={0.04 * i}
                testid={`branch-${b.id}`}
                title={
                  edit?.id === b.id ? (
                    <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input autoFocus value={edit.name} onChange={(e) => setEdit({ id: b.id, name: e.target.value })} onKeyDown={(e) => (e.key === 'Enter' ? void rename() : e.key === 'Escape' && setEdit(null))} style={{ ...inputStyle(!!edit.err), width: 260, maxWidth: '100%' }} aria-label="Nom de l’établissement" />
                      <Btn kind="solid" icon="check" onClick={() => void rename()} busy={busy === 'ren-' + b.id}>
                        Renommer
                      </Btn>
                      <Btn kind="ghost" onClick={() => setEdit(null)}>
                        Annuler
                      </Btn>
                    </span>
                  ) : (
                    b.name
                  )
                }
                sub={edit?.id === b.id && edit.err ? <span style={{ color: 'var(--neg)' }}>{edit.err}</span> : cn.sub}
                right={
                  <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Pill c={cn.c} bg={cn.bg}>
                      <Dot c={cn.c} />
                      {cn.label}
                    </Pill>
                    {canBranches && !b.archived && edit?.id !== b.id && (
                      <Btn kind="ghost" icon="edit" onClick={() => setEdit({ id: b.id, name: b.name })}>
                        Renommer
                      </Btn>
                    )}
                    {canArchive && (
                      <Btn kind="ghost" icon={b.archived ? 'unarchive' : 'archive'} onClick={() => archive(b)} busy={busy === 'arc-' + b.id} testid={`branch-archive-${b.id}`}>
                        {b.archived ? 'Restaurer' : 'Archiver'}
                      </Btn>
                    )}
                  </span>
                }
              >
                {!b.archived && (
                  <div>
                    <Row
                      first
                      icon="dns"
                      title="Caisse principale"
                      sub={b.gatewayActive ? `Active depuis le ${dShort((b.gatewayRegisteredAt ?? '').slice(0, 10))} · dernier contact ${when(b.lastContactAt)}` : 'Aucune caisse principale : générez un code et saisissez-le dans l’assistant d’installation.'}
                      subC={b.gatewayActive && !b.online ? 'var(--warn)' : undefined}
                      right={
                        canBranches && (
                          <Btn kind={b.gatewayActive ? 'line' : 'solid'} icon={b.gatewayActive ? 'swap_horiz' : 'key'} onClick={() => activate(b)} busy={busy === 'act-' + b.id} testid={`activate-${b.id}`}>
                            {b.gatewayActive ? 'Remplacer' : 'Activer une caisse'}
                          </Btn>
                        )
                      }
                    />
                    <Row
                      icon="point_of_sale"
                      title={plu(tills.filter((t) => t.status === 'active').length, 'caisse') + (phones.length ? ' · ' + plu(phones.filter((t) => t.status === 'active').length, 'téléphone serveur') : '')}
                      sub={
                        b.terminals.length ? (
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                            {b.terminals.map((t) => (
                              <span key={t.id} data-testid={`terminal-${t.id}`} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                                <Dot c={t.status === 'revoked' ? 'var(--ink-3)' : b.online ? 'var(--pos)' : 'var(--warn)'} />
                                <span style={{ color: 'var(--ink-2)', fontWeight: 500 }}>{t.name}</span>
                                <span>
                                  {t.kind === 'waiter' ? 'Téléphone serveur' : 'Caisse'} · {t.status === 'revoked' ? 'retiré' : 'vu ' + when(t.lastSeenAt)}
                                </span>
                                {t.status === 'active' && canBranches && (
                                  <button data-testid={`revoke-${t.id}`} onClick={() => revokeDevice(b, t)} style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--neg)', padding: '4px 0' }}>
                                    Révoquer
                                  </button>
                                )}
                              </span>
                            ))}
                          </span>
                        ) : b.gatewayActive ? (
                          'La liste des appareils arrive avec la prochaine synchronisation de la caisse principale.'
                        ) : (
                          'Aucun appareil'
                        )
                      }
                    />
                    <Row
                      icon="schedule"
                      title="Fuseau horaire des rapports"
                      sub={`Les journées de ventes de ${b.name} commencent à minuit, heure locale. Aujourd’hui là-bas : ${dShort(b.today)}.`}
                      right={
                        <select
                          value={b.timeZone}
                          disabled={!canBranches || busy === 'tz-' + b.id}
                          onChange={(e) => void setZone(b, e.target.value)}
                          aria-label={'Fuseau horaire de ' + b.name}
                          data-testid={`tz-${b.id}`}
                          style={{ ...inputStyle(), width: 'auto', maxWidth: '100%', height: 42 }}
                        >
                          {(ZONES.some(([z]) => z === b.timeZone) ? ZONES : [[b.timeZone, b.timeZone] as [string, string], ...ZONES]).map(([z, l]) => (
                            <option key={z} value={z}>
                              {l}
                            </option>
                          ))}
                        </select>
                      }
                    />
                    <Row
                      icon="inventory_2"
                      title="Bloquer la vente au-delà du stock"
                      sub={(pol?.block ?? true ? 'Un produit suivi ne peut pas être commandé au-delà de sa quantité disponible (caisses, serveurs, QR).' : 'Les ventes restent possibles sans stock ; les alertes de stock faible et de rupture sont conservées.') + (pol?.pending || b.pendingStockCommands ? ' · en attente de la caisse principale' : '')}
                      subC={pol?.pending || b.pendingStockCommands ? 'var(--warn)' : undefined}
                      right={<Switch on={pol?.block ?? true} onToggle={() => void setBlock(b, !(pol?.block ?? true))} label="Bloquer la vente au-delà du stock" disabled={!ctx.can('catalog.manage') || busy === 'pol-' + b.id} testid={`oversell-${b.id}`} />}
                    />
                    <Row
                      icon="table_restaurant"
                      title={plu(b.tables, 'table') + ' · commande QR ' + (b.qrEnabled ? 'activée' : 'désactivée')}
                      sub={b.openCashSessions ? plu(b.openCashSessions, 'caisse') + ' ouverte' + (b.openCashSessions > 1 ? 's' : '') + ' en ce moment' : 'Aucune session de caisse ouverte'}
                      right={
                        <Btn kind="ghost" icon="qr_code_2" onClick={() => setTab('qr')}>
                          Codes QR
                        </Btn>
                      }
                    />
                  </div>
                )}
              </Section>
            );
          })
        ))}
      {tab === 'branches' && status && (
        <Note icon="cloud_sync">
          État au {clock(status.at)} · une caisse principale est « en ligne » lorsqu’elle a contacté le cloud depuis moins de 2 minutes. Hors ligne, les caisses continuent de vendre et envoient leurs données à la reconnexion.
        </Note>
      )}
    </Page>
  );
}

function BusinessTab({ ctx, onChanged }: { ctx: Ctx; onChanged: () => void }) {
  const { ui, business, businesses } = ctx;
  const org = `/v1/organizations/${ctx.orgId}`;
  const [name, setName] = useState(business.name);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [full, setFull] = useState<(Business & { version: number }) | null>(null);
  const [newBiz, setNewBiz] = useState<string | null>(null);
  const can = ctx.can('businesses.manage');
  useEffect(() => {
    setName(business.name);
    api<Business & { version: number }>('GET', `${org}/businesses/${business.id}`).then(setFull).catch(() => undefined);
  }, [org, business]);
  const save = async () => {
    const n = name.trim().replace(/\s+/g, ' ');
    if (n.length < 2 || n.length > 80) return setErr('Entre 2 et 80 caractères.');
    if (!full) return;
    setBusy('name');
    try {
      await api('PATCH', `${org}/businesses/${business.id}`, { name: n, expectedVersion: full.version });
      ctx.toast('Entreprise renommée « ' + n + ' »', 'edit');
      onChanged();
    } catch (e) {
      ctx.toast(e instanceof ApiError ? e.message : 'Action impossible', 'error');
    } finally {
      setBusy(null);
    }
  };
  const create = async () => {
    const n = (newBiz ?? '').trim().replace(/\s+/g, ' ');
    if (n.length < 2 || n.length > 80) return ctx.toast('Nom : entre 2 et 80 caractères', 'error');
    setBusy('new');
    try {
      await api('POST', `${org}/businesses`, { name: n, currency: 'TND' });
      ctx.toast('Entreprise « ' + n + ' » créée', 'add_business');
      setNewBiz(null);
      onChanged();
    } catch (e) {
      ctx.toast(e instanceof ApiError ? e.message : 'Action impossible', 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <Section ui={ui} title="Entreprise" sub="Le nom apparaît sur le tableau de bord, les reçus et les exports.">
        <div style={{ display: 'grid', gridTemplateColumns: ui.edCols, gap: 14 }}>
          <Field label="Nom de l’entreprise" error={err}>
            <input value={name} disabled={!can} onChange={(e) => (setName(e.target.value), setErr(''))} style={inputStyle(!!err)} data-testid="business-name" />
          </Field>
          <Field label="Devise" hint="Fixée à la création">
            <input value={business.currency ?? 'Non définie'} disabled style={inputStyle()} />
          </Field>
        </div>
        {can && (
          <div style={{ marginTop: 14 }}>
            <Btn kind="solid" icon="check" onClick={() => void save()} busy={busy === 'name'} disabled={name.trim() === business.name}>
              Enregistrer
            </Btn>
          </div>
        )}
      </Section>
      <Section
        ui={ui}
        title="Entreprises de l’organisation"
        sub="Chaque entreprise a sa propre carte, son équipe et ses établissements."
        right={
          can && newBiz === null ? (
            <Btn icon="add_business" onClick={() => setNewBiz('')}>
              Nouvelle entreprise
            </Btn>
          ) : undefined
        }
      >
        {newBiz !== null && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <input autoFocus value={newBiz} onChange={(e) => setNewBiz(e.target.value)} placeholder="Nom de la nouvelle entreprise" style={{ ...inputStyle(), flex: '1 1 240px', width: 'auto' }} />
            <Btn onClick={() => setNewBiz(null)}>Annuler</Btn>
            <Btn kind="solid" icon="check" onClick={() => void create()} busy={busy === 'new'}>
              Créer
            </Btn>
          </div>
        )}
        {businesses.map((b, i) => (
          <Row key={b.id} first={i === 0} icon="domain" title={b.name} sub={(b.currency ?? '—') + (b.id === business.id ? ' · sélectionnée' : '')} right={b.id === business.id ? <Icon name="check" color="var(--accent)" /> : undefined} />
        ))}
      </Section>
    </>
  );
}
