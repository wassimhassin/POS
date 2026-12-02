import { useCallback, useEffect, useState } from 'react';
import { api, type Business } from './api';

interface StaffInfo {
  id: string;
  displayName: string;
  role: string;
  permissions: string[];
  branchIds: string[];
  pinSet: boolean;
  version: number;
  status: string;
}

interface StaffWithPin {
  member: StaffInfo;
  pin: string;
}

interface Props {
  organizationId: string;
  business: Business;
  notify: (text: string) => void;
}

export const ROLES: Record<string, string> = { caissier: 'Caissier', serveur: 'Serveur', manager: 'Manager' };

/**
 * Phase 2.3 (doc 20/21): the branch team, minimal. Adding a member or resetting a PIN shows the generated PIN once (the
 * manager hands it over); the tills receive the team through their gateway. Role permissions are the standard set.
 */
export function Team({ organizationId, business, notify }: Props) {
  const base = `/v1/organizations/${organizationId}/businesses/${business.id}/staff`;
  const [members, setMembers] = useState<StaffInfo[] | null>(null);
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [role, setRole] = useState('caissier');
  const [pin, setPin] = useState<{ name: string; pin: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [list, branches] = await Promise.all([
        api<StaffInfo[]>('GET', base),
        api<{ id: string; status: string }[]>('GET', `/v1/organizations/${organizationId}/businesses/${business.id}/branches`),
      ]);
      setMembers(list);
      setBranchIds(branches.filter((b) => b.status === 'active').map((b) => b.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [base, organizationId, business.id]);

  useEffect(() => void refresh(), [refresh]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      const created = await api<StaffWithPin>('POST', base, { displayName: name.trim(), role, branchIds });
      setPin({ name: created.member.displayName, pin: created.pin });
      setName('');
      notify(`${created.member.displayName} ajouté(e) à l’équipe.`);
    });

  const resetPin = (m: StaffInfo) =>
    run(async () => {
      const r = await api<StaffWithPin>('POST', `${base}/${m.id}/reset-pin`, { expectedVersion: m.version });
      setPin({ name: r.member.displayName, pin: r.pin });
    });

  const deactivate = (m: StaffInfo) =>
    run(async () => {
      await api('POST', `${base}/${m.id}/deactivate`, { expectedVersion: m.version });
      notify(`${m.displayName} désactivé(e) : son code ne fonctionne plus.`);
    });

  return (
    <section aria-labelledby="team-title">
      <h1 id="team-title" style={{ margin: 0, fontFamily: "'Instrument Serif', serif", fontWeight: 400, fontSize: 40, letterSpacing: '-0.01em' }}>
        Équipe
      </h1>
      <p style={{ margin: '6px 0 24px', color: 'var(--ink-2)', fontSize: 14.5 }}>
        Chaque membre s’identifie sur les caisses avec son code PIN personnel, attribué automatiquement. Les caisses reçoivent l’équipe par la passerelle.
      </p>
      {error && (
        <p role="alert" style={{ color: 'var(--neg)' }}>
          {error}
        </p>
      )}

      {pin && (
        <div data-testid="staff-pin" style={{ marginBottom: 20, padding: 22, borderRadius: 18, background: 'var(--surface)', boxShadow: 'var(--shadow-pop)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>Code PIN de {pin.name}</span>
          <span data-testid="staff-pin-value" style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 34, fontWeight: 600, letterSpacing: '.3em' }}>
            {pin.pin}
          </span>
          <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>Remettez-le à la personne. Il ne sera plus affiché.</span>
          <button onClick={() => setPin(null)} className="hov" style={{ alignSelf: 'flex-start', height: 38, padding: '0 14px', borderRadius: 11, fontSize: 13.5, fontWeight: 500, border: '1px solid var(--line-2)' }}>
            Fermer
          </button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginBottom: 18, flexWrap: 'wrap' }}>
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom (ex. Lina Ben Salah)" aria-label="Nom" data-testid="staff-name" style={{ flex: 1, minWidth: 220 }} />
        <select className="field" value={role} onChange={(e) => setRole(e.target.value)} aria-label="Rôle" data-testid="staff-role" style={{ width: 160 }}>
          {Object.entries(ROLES).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <button
          disabled={busy || !name.trim() || branchIds.length === 0}
          onClick={() => void add()}
          data-testid="staff-add"
          style={{ height: 44, padding: '0 18px', borderRadius: 12, fontSize: 14, fontWeight: 600, background: 'var(--solid)', color: 'var(--solid-ink)' }}
        >
          Ajouter
        </button>
      </div>

      {!members ? (
        <div className="sk" style={{ height: 72, borderRadius: 16 }} />
      ) : members.length === 0 ? (
        <p style={{ color: 'var(--ink-2)' }}>Aucun membre pour l’instant.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', borderRadius: 18, background: 'var(--surface)', boxShadow: 'var(--shadow-sm)' }}>
          {members.map((m, i) => (
            <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 20px', borderTop: i ? '1px solid var(--line)' : 'none', opacity: m.status === 'active' ? 1 : 0.55 }}>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>{m.displayName}</span>
                <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>
                  {ROLES[m.role] ?? m.role} · {m.status === 'active' ? (m.pinSet ? 'code PIN attribué' : 'sans code PIN') : 'désactivé'}
                </span>
              </span>
              {m.status === 'active' && (
                <>
                  <button disabled={busy} onClick={() => void resetPin(m)} className="hov" style={{ height: 38, padding: '0 12px', borderRadius: 11, fontSize: 13.5, border: '1px solid var(--line-2)' }}>
                    Nouveau code
                  </button>
                  <button disabled={busy} onClick={() => void deactivate(m)} className="hov" style={{ height: 38, padding: '0 12px', borderRadius: 11, fontSize: 13.5, color: 'var(--neg)' }}>
                    Désactiver
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
