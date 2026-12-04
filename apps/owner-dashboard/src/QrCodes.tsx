import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, type Business } from './api';
import { qrMatrix, qrPath } from './qrcode';
import { OptionRow } from './Switch';

interface Branch {
  id: string;
  name: string;
  status: string;
}

export interface QrTable {
  tableId: string;
  number: number;
  spaceName: string;
  codeId: string | null;
  url: string | null;
  createdAt: string | null;
}

export interface QrBranch {
  branchId: string;
  branchName: string;
  settings: { enabled: boolean; mode: 'approval' | 'auto'; version: number };
  gatewaySeenAt: string | null;
  gatewayOnline: boolean;
  tables: QrTable[];
}

interface Props {
  organizationId: string;
  business: Business;
  notify: (text: string) => void;
}

const MODES: { id: 'approval' | 'auto'; label: string }[] = [
  { id: 'approval', label: 'Validation par l’équipe' },
  { id: 'auto', label: 'Acceptation automatique' },
];

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/**
 * Phase 2.4F (doc 27): customer QR ordering per establishment — opening it, the approval mode (staff by default), and
 * each table's code: issue, replace (the old code and its customers' sessions stop at once), disable, print. There is no
 * approved screen for it: it is built from the dashboard's own patterns (page heading, cards, switch rows, segmented
 * control, list rows, toasts).
 */
export function QrCodes({ organizationId, business, notify }: Props) {
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [info, setInfo] = useState<QrBranch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/v1/organizations/${organizationId}/businesses/${business.id}/branches`;

  useEffect(() => {
    api<Branch[]>('GET', base)
      .then((list) => {
        const active = list.filter((b) => b.status === 'active');
        setBranches(active);
        setBranchId((cur) => (cur && active.some((b) => b.id === cur) ? cur : (active[0]?.id ?? null)));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [base]);

  const load = useCallback(async () => {
    if (!branchId) return;
    try {
      setInfo(await api<QrBranch>('GET', `${base}/${branchId}/qr`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [base, branchId]);
  useEffect(() => {
    setInfo(null);
    void load();
  }, [load]);
  // Presence of the main till changes on its own: refreshed while the page is open.
  useEffect(() => {
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const run = async (key: string, method: 'POST' | 'PUT', path: string, body: unknown, done: string) => {
    if (!branchId) return;
    setBusy(key);
    try {
      setInfo(await api<QrBranch>(method, `${base}/${branchId}/qr${path}`, body));
      notify(done);
    } catch (e) {
      notify(e instanceof ApiError && e.code === 'version_conflict' ? 'Réglages modifiés entre-temps · rechargés.' : e instanceof Error ? e.message : String(e));
      void load();
    } finally {
      setBusy(null);
    }
  };

  const settings = (enabled: boolean, mode: 'approval' | 'auto', done: string) =>
    info && run('settings', 'PUT', '/settings', { expectedVersion: info.settings.version, enabled, mode }, done);

  const withCode = info?.tables.filter((t) => t.url) ?? [];
  const missing = (info?.tables.length ?? 0) - withCode.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, animation: 'rise .5s cubic-bezier(.22,1,.36,1) both' }} data-testid="qr-page">
      <section className="qr-noprint" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24 }}>
        <div style={{ minWidth: 0, flex: '1 1 420px' }}>
          <div style={{ fontSize: 12, fontWeight: 500, letterSpacing: '.09em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>Commande QR · {business.name}</div>
          <h1 style={{ margin: '12px 0 0', fontFamily: "'Instrument Serif', serif", fontWeight: 400, fontSize: 'clamp(40px, 6vw, 56px)', lineHeight: 1, letterSpacing: '-.015em' }}>
            Commande à <em style={{ fontStyle: 'italic' }}>table</em>
          </h1>
          <p style={{ margin: '14px 0 0', maxWidth: 640, fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', textWrap: 'pretty' }}>
            Vos clients scannent le QR code de leur table, consultent la carte et commandent depuis leur téléphone, sans compte. Le paiement reste au serveur ou à la caisse.
          </p>
        </div>
        {branches && branches.length > 1 && (
          <select className="field" value={branchId ?? ''} onChange={(e) => setBranchId(e.target.value)} aria-label="Point de vente" data-testid="qr-branch" style={{ width: 'auto', minWidth: 220, height: 42 }}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </section>

      {error && (
        <p role="alert" className="qr-noprint" style={{ margin: 0, color: 'var(--neg)' }}>
          {error}
        </p>
      )}
      {branches && branches.length === 0 && <p style={{ color: 'var(--ink-2)' }}>Aucun point de vente actif.</p>}
      {!info && !error && branches?.length !== 0 && <div className="sk qr-noprint" style={{ height: 160, borderRadius: 24 }} />}

      {info && (
        <>
          <section className="qr-noprint" style={{ background: 'var(--surface)', borderRadius: 24, padding: '10px 14px 16px', boxShadow: 'var(--shadow-sm)', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <OptionRow
              label="Commande QR ouverte"
              sub={info.settings.enabled ? 'Les clients peuvent commander depuis leur table.' : 'Les QR codes affichent la carte mais aucune commande n’est possible.'}
              on={info.settings.enabled}
              onToggle={() => void settings(!info.settings.enabled, info.settings.mode, info.settings.enabled ? 'Commande QR fermée.' : 'Commande QR ouverte.')}
              testid="qr-enabled"
            />
            <div style={{ padding: '6px 14px 0' }}>
              <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink-2)', marginBottom: 8 }}>Commandes reçues</div>
              <div role="radiogroup" aria-label="Validation des commandes" data-testid="qr-mode" style={{ display: 'flex', padding: 4, borderRadius: 14, background: 'var(--track)', maxWidth: 520 }}>
                {MODES.map((m) => {
                  const on = info.settings.mode === m.id;
                  return (
                    <button
                      key={m.id}
                      role="radio"
                      aria-checked={on}
                      data-value={m.id}
                      disabled={busy === 'settings'}
                      onClick={() => !on && void settings(info.settings.enabled, m.id, m.id === 'auto' ? 'Les commandes valides partent directement en préparation.' : 'Chaque commande est validée par l’équipe.')}
                      style={{
                        flex: 1, minWidth: 0, height: 38, padding: '0 10px', borderRadius: 10, fontSize: 13, fontWeight: on ? 600 : 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        background: on ? 'var(--surface)' : 'transparent', boxShadow: on ? 'var(--shadow-sm)' : 'none', color: on ? 'var(--ink)' : 'var(--ink-2)', transition: 'background .2s, box-shadow .2s, color .2s',
                      }}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <p style={{ margin: '10px 0 0', fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-3)', maxWidth: 640 }}>
                {info.settings.mode === 'approval'
                  ? 'Recommandé : un serveur ou la caisse accepte ou refuse chaque commande (avec un motif affiché au client).'
                  : 'Les commandes valides sont envoyées en cuisine dès leur arrivée, attribuées à « Commande QR client ».'}
              </p>
            </div>
            <div data-testid="qr-gateway" data-online={info.gatewayOnline ? '1' : '0'} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px 0', fontSize: 12.5, color: info.gatewayOnline ? 'var(--pos)' : 'var(--warn)' }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'currentColor', flex: 'none' }} />
              {info.gatewayOnline
                ? `Caisse principale en ligne · commandes transmises en direct`
                : `Caisse principale injoignable${info.gatewaySeenAt ? ` depuis ${when(info.gatewaySeenAt)}` : ''} · les clients ne peuvent pas commander`}
            </div>
          </section>

          <section className="qr-noprint" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <span style={{ fontFamily: "'Instrument Serif', serif", fontSize: 28, lineHeight: 1.1, flex: '1 1 auto' }}>
              Tables <span style={{ fontFamily: "'Geist', sans-serif", fontSize: 13, color: 'var(--ink-3)' }}>{withCode.length}/{info.tables.length} avec QR code</span>
            </span>
            {missing > 0 && (
              <button onClick={() => void run('generate', 'POST', '/codes', undefined, `${missing} QR code${missing > 1 ? 's' : ''} créé${missing > 1 ? 's' : ''}.`)} disabled={busy !== null} data-testid="qr-generate"
                style={{ height: 42, display: 'flex', alignItems: 'center', gap: 8, padding: '0 16px', borderRadius: 14, background: 'var(--solid)', color: 'var(--solid-ink)', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}>
                <span className="ms" style={{ fontSize: 18 }}>qr_code_2</span>Créer les QR codes manquants
              </button>
            )}
            <button onClick={() => window.print()} disabled={!withCode.length} data-testid="qr-print" className="hov"
              style={{ height: 42, display: 'flex', alignItems: 'center', gap: 8, padding: '0 16px', borderRadius: 14, border: '1px solid var(--line-2)', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}>
              <span className="ms" style={{ fontSize: 18 }}>print</span>Imprimer les QR codes
            </button>
          </section>

          {!info.tables.length ? (
            <div className="qr-noprint" style={{ minHeight: 200, borderRadius: 18, border: '1px dashed var(--line-2)', display: 'grid', placeItems: 'center', textAlign: 'center', padding: 28, color: 'var(--ink-2)', fontSize: 13.5, lineHeight: 1.55 }}>
              Aucune table : le plan de salle se crée sur la caisse (Tables &amp; Salle), puis il est synchronisé ici.
            </div>
          ) : (
            <div className="qr-grid qr-noprint" data-testid="qr-tables">
              {info.tables.map((t) => (
                <TableCard key={t.tableId} t={t} busy={busy} onRotate={() => void run(`r-${t.tableId}`, 'POST', `/tables/${encodeURIComponent(t.tableId)}/rotate`, undefined, t.url ? `Table ${t.number} : nouveau QR code, l’ancien ne fonctionne plus.` : `Table ${t.number} : QR code créé.`)}
                  onRevoke={() => void run(`v-${t.tableId}`, 'POST', `/tables/${encodeURIComponent(t.tableId)}/revoke`, undefined, `Table ${t.number} : QR code désactivé.`)} />
              ))}
            </div>
          )}

          <PrintSheet business={business.name} branch={info.branchName} tables={withCode} />
        </>
      )}
    </div>
  );
}

function QrSvg({ url, size, label }: { url: string; size: number; label: string }) {
  const { path, n } = useMemo(() => {
    const m = qrMatrix(url);
    return { path: qrPath(m), n: m.size + 8 };
  }, [url]);
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" style={{ display: 'block', borderRadius: 10, background: '#fff', flex: 'none' }}>
      <path d={path} fill="#1C1916" />
    </svg>
  );
}

function TableCard({ t, busy, onRotate, onRevoke }: { t: QrTable; busy: string | null; onRotate: () => void; onRevoke: () => void }) {
  return (
    <div data-testid="qr-table" data-table={t.number} data-has-code={t.url ? '1' : '0'} data-url={t.url ?? ''} style={{ background: 'var(--surface)', borderRadius: 20, boxShadow: 'var(--shadow-sm)', padding: 16, display: 'flex', gap: 14, alignItems: 'center', minWidth: 0 }}>
      {t.url ? (
        <QrSvg url={t.url} size={92} label={`QR code de la table ${t.number}`} />
      ) : (
        <span style={{ width: 92, height: 92, borderRadius: 10, border: '1px dashed var(--line-2)', display: 'grid', placeItems: 'center', color: 'var(--ink-3)', flex: 'none' }}>
          <span className="ms" style={{ fontSize: 30 }}>qr_code_2</span>
        </span>
      )}
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontFamily: "'Instrument Serif', serif", fontSize: 26, lineHeight: 1 }}>Table {t.number}</span>
        <span style={{ fontSize: 12, color: 'var(--ink-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {t.spaceName || 'Salle'} · {t.url ? `code du ${when(t.createdAt)}` : 'sans QR code'}
        </span>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          <button onClick={onRotate} disabled={busy !== null} data-testid="qr-rotate" className="hov" style={{ height: 32, padding: '0 12px', borderRadius: 999, border: '1px solid var(--line-2)', fontSize: 12.5, fontWeight: 500, whiteSpace: 'nowrap' }}>
            {t.url ? 'Nouveau code' : 'Créer le code'}
          </button>
          {t.url && (
            <button onClick={onRevoke} disabled={busy !== null} data-testid="qr-revoke" className="hov" style={{ height: 32, padding: '0 12px', borderRadius: 999, fontSize: 12.5, fontWeight: 500, color: 'var(--neg)', whiteSpace: 'nowrap' }}>
              Désactiver
            </button>
          )}
        </span>
      </span>
    </div>
  );
}

/** What is printed: one card per table (A4, three columns), nothing else of the page. */
function PrintSheet({ business, branch, tables }: { business: string; branch: string; tables: QrTable[] }) {
  return (
    <div className="qr-print" aria-hidden="true">
      {tables.map((t) => (
        <div key={t.tableId} className="qr-print-card">
          <div style={{ fontFamily: "'Instrument Serif', serif", fontSize: 30, lineHeight: 1 }}>Table {t.number}</div>
          <QrSvg url={t.url!} size={190} label={`QR code de la table ${t.number}`} />
          <div style={{ fontSize: 13, fontWeight: 600 }}>Scannez pour commander</div>
          <div style={{ fontSize: 11, color: '#574E45' }}>
            {business} · {branch}
          </div>
        </div>
      ))}
    </div>
  );
}
