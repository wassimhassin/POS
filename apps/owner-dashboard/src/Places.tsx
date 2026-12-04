import { useCallback, useEffect, useState } from 'react';
import { api, type Business } from './api';
import { OptionRow } from './Switch';

interface Branch {
  id: string;
  name: string;
  status: string;
}

interface BranchGateway {
  branchId: string;
  active: boolean;
  registeredAt: string | null;
  lastSeenAt: string | null;
}

interface ActivationCode {
  code: string;
  expiresAt: string;
  branchId: string;
  branchName: string;
  replace: boolean;
}

interface Props {
  organizationId: string;
  business: Business;
  notify: (text: string) => void;
}

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

/** Groups of five, as typed in the till's setup wizard. */
export const groupCode = (code: string) => (code.replace(/[^A-Za-z0-9]/g, '').match(/.{1,5}/g) ?? []).join('-');

/**
 * Phase 2.3 (doc 21): the establishment's points of sale and their main till. "Activer une caisse" issues the one-time
 * activation code typed in the setup wizard of the PC that becomes the branch's main till (60 minutes, shown once).
 */
export function Places({ organizationId, business, notify }: Props) {
  const [branches, setBranches] = useState<(Branch & { gateway: BranchGateway | null })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<ActivationCode | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Phase 2.4G: each branch's oversell policy (applied by its gateway; "en attente" until it reports back).
  const [policy, setPolicy] = useState<Record<string, { block: boolean; pending: boolean }>>({});
  const loadPolicy = useCallback(async () => {
    try {
      const o = await api<{ branches: { id: string; blockOversell: boolean; pendingCommands: number }[] }>('GET', `/v1/organizations/${organizationId}/businesses/${business.id}/stock`);
      setPolicy(Object.fromEntries(o.branches.map((b) => [b.id, { block: b.blockOversell, pending: b.pendingCommands > 0 }])));
    } catch {
      // no stock yet: the default (block) is shown
    }
  }, [organizationId, business.id]);
  useEffect(() => void loadPolicy(), [loadPolicy]);
  const setBlock = async (branch: Branch, block: boolean) => {
    try {
      await api('POST', `/v1/organizations/${organizationId}/businesses/${business.id}/branches/${branch.id}/stock/commands`, { kind: 'policy', blockOversell: block });
      setPolicy((p) => ({ ...p, [branch.id]: { block, pending: true } }));
      notify(block ? `${branch.name} : vente bloquée au-delà du stock disponible.` : `${branch.name} : vente autorisée même sans stock (alertes conservées).`);
      setTimeout(() => void loadPolicy(), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const refresh = useCallback(async () => {
    try {
      const list = (await api<Branch[]>('GET', `/v1/organizations/${organizationId}/businesses/${business.id}/branches`)).filter((b) => b.status === 'active');
      const withGateways = await Promise.all(
        list.map(async (b) => ({ ...b, gateway: await api<BranchGateway>('GET', `/v1/organizations/${organizationId}/branches/${b.id}/gateway`).catch(() => null) })),
      );
      setBranches(withGateways);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [organizationId, business.id]);

  useEffect(() => void refresh(), [refresh]);

  const activate = async (branch: Branch, replace: boolean) => {
    setBusy(branch.id);
    setError(null);
    try {
      setIssued(await api<ActivationCode>('POST', `/v1/organizations/${organizationId}/branches/${branch.id}/activation-code`, { replace }));
      notify(`Code d’activation créé pour ${branch.name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="places-title">
      <h1 id="places-title" style={{ margin: 0, fontFamily: "'Instrument Serif', serif", fontWeight: 400, fontSize: 40, letterSpacing: '-0.01em' }}>
        Établissements
      </h1>
      <p style={{ margin: '6px 0 24px', color: 'var(--ink-2)', fontSize: 14.5 }}>
        Chaque point de vente a une caisse principale, qui héberge la passerelle locale et se synchronise avec le cloud. Les autres caisses s’y connectent sur le réseau local.
      </p>
      {error && (
        <p role="alert" style={{ color: 'var(--neg)' }}>
          {error}
        </p>
      )}

      {issued && (
        <div data-testid="activation-code" style={{ marginBottom: 20, padding: 22, borderRadius: 18, background: 'var(--surface)', boxShadow: 'var(--shadow-pop)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>
            Code d’activation · {issued.branchName}
            {issued.replace ? ' · remplace la caisse principale actuelle' : ''}
          </span>
          <span data-testid="activation-code-value" style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 30, fontWeight: 600, letterSpacing: '.06em', userSelect: 'all' }}>
            {groupCode(issued.code)}
          </span>
          <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>
            Saisissez-le dans l’assistant d’installation de la caisse principale (étape Activation). Usage unique, valable jusqu’à {fmt(issued.expiresAt)}. Il ne sera plus affiché.
          </span>
          <button onClick={() => setIssued(null)} className="hov" style={{ alignSelf: 'flex-start', height: 38, padding: '0 14px', borderRadius: 11, fontSize: 13.5, fontWeight: 500, border: '1px solid var(--line-2)' }}>
            J’ai noté le code
          </button>
        </div>
      )}

      {!branches ? (
        <div className="sk" style={{ height: 72, borderRadius: 16 }} />
      ) : branches.length === 0 ? (
        <p style={{ color: 'var(--ink-2)' }}>Aucun point de vente actif.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', borderRadius: 18, background: 'var(--surface)', boxShadow: 'var(--shadow-sm)' }}>
          {branches.map((b, i) => (
            <div key={b.id} style={{ borderTop: i ? '1px solid var(--line)' : 'none' }}>
            <div data-testid={`branch-${b.id}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, padding: '16px 20px' }}>
              <span className="ms" style={{ fontSize: 22, color: 'var(--ink-3)' }}>
                storefront
              </span>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>{b.name}</span>
                <span style={{ fontSize: 13, color: b.gateway?.active ? 'var(--pos)' : 'var(--ink-3)' }}>
                  {b.gateway?.active ? `Caisse principale active · dernier contact ${fmt(b.gateway.lastSeenAt)}` : 'Aucune caisse principale'}
                </span>
              </span>
              <button
                disabled={busy === b.id}
                onClick={() => void activate(b, !!b.gateway?.active)}
                data-testid={`activate-${b.id}`}
                style={{ height: 40, padding: '0 16px', borderRadius: 12, fontSize: 13.5, fontWeight: 600, background: b.gateway?.active ? 'transparent' : 'var(--solid)', color: b.gateway?.active ? 'var(--ink)' : 'var(--solid-ink)', border: b.gateway?.active ? '1px solid var(--line-2)' : 0 }}
              >
                {b.gateway?.active ? 'Remplacer la caisse principale' : 'Activer une caisse'}
              </button>
            </div>
            <div style={{ padding: '0 6px 8px 44px' }}>
              <OptionRow
                label="Bloquer la vente au-delà du stock"
                sub={(policy[b.id]?.block ?? true ? 'Un produit suivi ne peut pas être commandé au-delà de sa quantité disponible (caisses, serveurs, QR).' : 'Les ventes restent possibles sans stock ; les alertes de stock faible et de rupture sont conservées.') + (policy[b.id]?.pending ? ' · en attente de la caisse principale' : '')}
                on={policy[b.id]?.block ?? true}
                onToggle={() => void setBlock(b, !(policy[b.id]?.block ?? true))}
                testid={`oversell-${b.id}`}
              />
            </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
