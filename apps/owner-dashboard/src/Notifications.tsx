import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Track } from './Switch';

interface NotificationInfo {
  id: string;
  kind: 'stock_low' | 'stock_out';
  title: string;
  body: string;
  businessId: string | null;
  branchId: string | null;
  productId: string | null;
  createdAt: string;
  read: boolean;
}

interface NotificationList {
  items: NotificationInfo[];
  unread: number;
}

const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};

/**
 * Phase 2.4G (doc 28): the design's header notifications (bell, unread badge, popover with "Tout marquer comme lu"),
 * on the cloud's in-app notifications (stock alerts). The member's email choice for critical alerts sits at the foot of
 * the popover (opt-in; the design has no dedicated settings screen yet).
 */
export function Notifications({ organizationId, mobile, onOpenStock }: { organizationId: string; mobile: boolean; onOpenStock: () => void }) {
  const base = `/v1/organizations/${organizationId}`;
  const [list, setList] = useState<NotificationList | null>(null);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState<boolean | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setList(await api<NotificationList>('GET', `${base}/notifications`));
    } catch {
      // offline: the last list stays
    }
  }, [base]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!open) return;
    void load();
    if (email === null) void api<{ stockEmail: boolean }>('GET', `${base}/notification-preferences`).then((p) => setEmail(p.stockEmail)).catch(() => undefined);
    const outside = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', outside);
    window.addEventListener('keydown', esc);
    return () => (document.removeEventListener('mousedown', outside), window.removeEventListener('keydown', esc));
  }, [open, load, base, email]);

  const read = async (ids: string[] | null) => {
    try {
      setList(await api<NotificationList>('POST', `${base}/notifications/read`, { ids }));
    } catch {
      // retried at the next opening
    }
  };
  const toggleEmail = async () => {
    const next = !email;
    setEmail(next);
    try {
      setEmail((await api<{ stockEmail: boolean }>('PUT', `${base}/notification-preferences`, { stockEmail: next })).stockEmail);
    } catch {
      setEmail(!next);
    }
  };

  return (
    <div ref={root} data-pop="notif" style={{ position: 'relative' }} data-testid="notifications">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Notifications"
        data-testid="notif-bell"
        className="hov-line"
        style={{ position: 'relative', width: 38, height: 38, borderRadius: '50%', background: 'var(--surface)', border: '1px solid var(--line)', display: 'grid', placeItems: 'center' }}
      >
        <span className="ms" style={{ fontSize: 19 }}>notifications</span>
        {!!list?.unread && (
          <span data-testid="notif-unread" style={{ position: 'absolute', top: -3, right: -3, minWidth: 17, height: 17, padding: '0 4px', borderRadius: 9, background: 'var(--accent)', color: 'var(--accent-ink)', fontSize: 10, fontWeight: 700, display: 'grid', placeItems: 'center', boxShadow: '0 0 0 2px var(--bg)' }}>
            {list.unread}
          </span>
        )}
      </button>
      <div
        data-testid="notif-pop"
        style={{
          position: 'absolute', top: 'calc(100% + 8px)', right: mobile ? -10 : 0, width: 390, maxWidth: 'calc(100vw - 32px)', zIndex: 60, background: 'var(--pop)', border: '1px solid var(--line)',
          borderRadius: 20, boxShadow: 'var(--shadow-pop)', padding: 8, opacity: open ? 1 : 0, transform: open ? 'translateY(0) scale(1)' : 'translateY(-6px) scale(.985)', pointerEvents: open ? 'auto' : 'none',
          transformOrigin: 'top right', transition: 'opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 12px 8px' }}>
          <span style={{ fontFamily: "'Instrument Serif', serif", fontSize: 24, lineHeight: 1.1 }}>Notifications</span>
          <button onClick={() => void read(null)} data-testid="notif-read-all" style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--accent)' }}>
            Tout marquer comme lu
          </button>
        </div>
        <div style={{ maxHeight: 'min(420px, 60vh)', overflowY: 'auto' }}>
          {!list?.items.length && <div style={{ padding: '18px 12px', fontSize: 13, color: 'var(--ink-3)' }}>Aucune notification pour le moment.</div>}
          {list?.items.map((n) => (
            <button
              key={n.id}
              data-testid="notif-item"
              data-kind={n.kind}
              onClick={() => {
                setOpen(false);
                if (!n.read) void read([n.id]);
                onOpenStock();
              }}
              className="hov"
              style={{ width: '100%', display: 'flex', gap: 12, alignItems: 'flex-start', padding: 12, borderRadius: 14, textAlign: 'left' }}
            >
              <span style={{ width: 34, height: 34, borderRadius: 10, flex: 'none', display: 'grid', placeItems: 'center', background: 'var(--hover)', color: n.kind === 'stock_out' ? 'var(--neg)' : 'var(--warn)' }}>
                <span className="ms" style={{ fontSize: 18 }}>{n.kind === 'stock_out' ? 'production_quantity_limits' : 'inventory_2'}</span>
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 13.5, fontWeight: n.read ? 500 : 600 }}>{n.title}</span>
                <span style={{ display: 'block', fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.4 }}>{n.body}</span>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, flex: 'none' }}>
                <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{when(n.createdAt)}</span>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--accent)', opacity: n.read ? 0 : 1 }} />
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={!!email}
          onClick={() => void toggleEmail()}
          data-testid="notif-email"
          className="hov"
          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px', marginTop: 4, borderTop: '1px solid var(--line)', borderRadius: '0 0 14px 14px', textAlign: 'left' }}
        >
          <span className="ms" style={{ fontSize: 18, color: 'var(--ink-3)' }}>mail</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>Ruptures de stock par e-mail</span>
            <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>Un e-mail dès qu’un produit suivi n’a plus de stock.</span>
          </span>
          <Track on={!!email} />
        </button>
      </div>
    </div>
  );
}
