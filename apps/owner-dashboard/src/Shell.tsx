import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { api, type Business, type Me, type Organization } from './api';
import { Stock } from './stock/Stock';
import { AccountPages } from './design/AccountPagesIndex';
import type { Access, BusinessStatus, Ctx, DialogSpec, Range } from './design/context';
import { periodOf } from './design/context';
import { iso, uiOf } from './design/dash';
import { Empty, Section } from './design/kit';
import { OverviewView, OverviewViewCss } from './design/OverviewView';
import { periodControls, useOverviewVm } from './design/overviewVm';
import { PlacesPage } from './design/PlacesPage';
import { ProductsView, ProductsViewCss } from './design/ProductsView';
import { useProductsVm } from './design/productsVm';
import { SalesView, SalesViewCss } from './design/SalesView';
import { useSalesVm } from './design/salesVm';
import { ShellView, ShellViewCss } from './design/ShellView';
import { type NotificationInfo, shellValues } from './design/shellVm';
import { TeamView, TeamViewCss } from './design/TeamView';
import { SubscriptionBanner, type SubscriptionView } from './design/BillingPage';
import { useTeamVm } from './design/teamVm';

/**
 * Phase 2.4H (doc 29): the approved Owner Dashboard shell (generated ShellView: sidebar, top bar with organisation /
 * business / branch selectors, sync status, notifications, profile, mobile drawer and tab bar, dialog, toast) around the
 * nine modules, on the real API. Selection, period and data freshness are shared by the modules through Ctx.
 */

const CSS = [ShellViewCss, OverviewViewCss, SalesViewCss, ProductsViewCss, TeamViewCss].join('\n');
const PERMS_OF: Record<string, string> = { overview: 'sales.read', sales: 'sales.read', reports: 'sales.read', products: 'catalog.read', team: 'staff.read', stock: 'catalog.read' };

export function Shell({ me, onSignedOut }: { me: Me; onSignedOut: () => void }) {
  const [orgId, setOrgId] = useState(me.memberships[0]?.organizationId ?? null);
  const [orgs, setOrgs] = useState<{ id: string; name: string }[]>([]);
  const [businesses, setBusinesses] = useState<Business[] | null>(null);
  const [businessId, setBusinessId] = useState<string | null>(null);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [status, setStatus] = useState<BusinessStatus | null>(null);
  const [nav, setNav] = useState('overview');
  const [salesFilter, setSalesFilter] = useState<{ operator?: string } | null>(null);
  const [vw, setVw] = useState(() => window.innerWidth);
  const [mobileNav, setMobileNav] = useState(false);
  // The design's collapsed sidebar (76 px) by default below 1100 px, so tablets and small laptops keep the drawn layouts' width;
  // the member's own choice (Réduire / Déplier) then wins.
  const [collapsedPref, setCollapsed] = useState<boolean | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));
  const [toast, setToast] = useState({ text: '', icon: 'check_circle', on: false });
  const [dlg, setDlg] = useState<DialogSpec | null>(null);
  const [dlgOn, setDlgOn] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notifs, setNotifs] = useState<{ items: NotificationInfo[]; unread: number }>({ items: [], unread: 0 });
  const [range, setRange] = useState<Range>('today');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [draft, setDraft] = useState({ from: '', to: '' });
  const [reloadKey, setReloadKey] = useState(0);
  const [subscription, setSubscription] = useState<SubscriptionView | null>(null); // Phase 2.5: banner and badge
  const [error, setError] = useState<string | null>(null);
  const escRef = useRef<() => boolean>(() => false);
  const toastT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const org = orgId ? `/v1/organizations/${orgId}` : '';

  // ------------------------------------------------------------ environment
  useEffect(() => {
    const on = () => setVw(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const collapsed = collapsedPref ?? vw < 1100;
  const ui = useMemo(() => uiOf(vw, collapsed, mobileNav), [vw, collapsed, mobileNav]);
  useEffect(() => {
    if (!ui.mobile) setMobileNav(false);
  }, [ui.mobile]);
  useEffect(() => {
    const down = (e: globalThis.MouseEvent) => open && !(e.target as Element).closest?.('[data-pop]') && setOpen(null);
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [open]);
  const closeDialog = useCallback(() => setDlgOn(false), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (dlgOn) return closeDialog();
      if (open) return setOpen(null);
      if (escRef.current()) return;
      if (mobileNav) setMobileNav(false);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [dlgOn, open, mobileNav, closeDialog]);

  const toastMsg = useCallback((text: string, icon = 'check_circle') => {
    clearTimeout(toastT.current);
    setToast({ text, icon, on: true });
    toastT.current = setTimeout(() => setToast((t) => ({ ...t, on: false })), 3800);
  }, []);
  const dialog = useCallback((d: DialogSpec) => {
    setDlg(d);
    setOpen(null);
    requestAnimationFrame(() => setDlgOn(true));
  }, []);
  const setTheme = useCallback((next: 'light' | 'dark', e?: MouseEvent) => {
    try {
      localStorage.setItem('pos-owner-theme', next);
    } catch {
      // private mode: the theme is not remembered
    }
    const apply = () => {
      document.documentElement.dataset.theme = next;
      setThemeState(next);
    };
    const doc = document as Document & { startViewTransition?: (f: () => void) => { ready: Promise<void> } };
    if (!doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
    const x = e?.clientX ?? innerWidth - 80;
    const y = e?.clientY ?? 30;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    doc
      .startViewTransition(apply)
      .ready.then(() => document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] }, { duration: 650, easing: 'cubic-bezier(.4,0,.2,1)', pseudoElement: '::view-transition-new(root)' }))
      .catch(() => undefined);
  }, []);

  // ------------------------------------------------------------ data
  useEffect(() => {
    void Promise.all(me.memberships.map((m) => api<Organization>('GET', `/v1/organizations/${m.organizationId}`).catch(() => ({ id: m.organizationId, name: 'Organisation' }))))
      .then((list) => setOrgs(list.map((o) => ({ id: o.id, name: o.name }))));
  }, [me]);
  const loadBusinesses = useCallback(async () => {
    if (!org) return;
    try {
      const [list, acc] = await Promise.all([api<Business[]>('GET', `${org}/businesses`), api<Access>('GET', `${org}/access`)]);
      const active = list.filter((b) => b.status === 'active');
      setAccess(acc);
      setBusinesses(active);
      const forced = acc.scope.businessId;
      setBusinessId((cur) => (forced && active.some((b) => b.id === forced) ? forced : cur && active.some((b) => b.id === cur) ? cur : (active[0]?.id ?? null)));
      if (acc.scope.branchId) setBranchId(acc.scope.branchId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [org]);
  useEffect(() => {
    setBusinesses(null);
    setStatus(null);
    setBranchId(null);
    void loadBusinesses();
  }, [loadBusinesses]);
  const loadStatus = useCallback(async () => {
    if (!org || !businessId) return;
    try {
      setStatus(await api<BusinessStatus>('GET', `${org}/businesses/${businessId}/status`));
    } catch {
      // offline: the last status stays, its timestamp shows its age
    }
  }, [org, businessId]);
  useEffect(() => {
    setStatus(null);
    void loadStatus();
    const t = setInterval(() => void loadStatus(), 30_000);
    return () => clearInterval(t);
  }, [loadStatus]);
  const loadSubscription = useCallback(async () => {
    if (!org) return;
    try {
      setSubscription(await api<SubscriptionView>('GET', `${org}/subscription`));
    } catch {
      // keep the last state
    }
  }, [org]);
  useEffect(() => {
    setSubscription(null);
    void loadSubscription();
    const t = setInterval(() => void loadSubscription(), 300_000);
    return () => clearInterval(t);
  }, [loadSubscription]);
  const loadNotifs = useCallback(async () => {
    if (!org) return;
    try {
      setNotifs(await api<{ items: NotificationInfo[]; unread: number }>('GET', `${org}/notifications`));
    } catch {
      // keep the last list
    }
  }, [org]);
  useEffect(() => {
    void loadNotifs();
    const t = setInterval(() => void loadNotifs(), 30_000);
    return () => clearInterval(t);
  }, [loadNotifs]);

  const signOut = useCallback(async () => {
    try {
      await api('POST', '/v1/auth/logout');
    } finally {
      onSignedOut();
    }
  }, [onSignedOut]);

  const business = businesses?.find((b) => b.id === businessId) ?? null;
  const today = status?.today ?? iso(new Date());
  const period = useMemo(() => periodOf(range, today, custom.from || today, custom.to || today), [range, today, custom]);
  const go = useCallback(
    (to: string, extra?: { salesFilter?: { operator?: string } }) => {
      const [id, r] = to.split(':');
      setNav(id!);
      if (r) setRange(r as Range);
      setSalesFilter(extra?.salesFilter ?? null);
      setMobileNav(false);
      setOpen(null);
      window.scrollTo(0, 0);
    },
    [],
  );
  const periodVm = periodControls(range, setRange, period.chip, open, setOpen, today, draft, setDraft, (from, to) => (setCustom({ from, to }), setRange('custom')));
  useEffect(() => {
    if (open === 'custom') setDraft({ from: custom.from || period.from, to: custom.to || period.to });
    // only when the popover opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const can = useCallback((p: string) => !!access?.permissions.includes(p), [access]);
  const ctx: Ctx | null =
    orgId && business && access
      ? {
          orgId, business, businesses: businesses ?? [], branchId, setBranch: (id) => (setBranchId(access.scope.branchId ?? id), setOpen(null)), status, refreshStatus: () => void loadStatus(),
          today, period, access, can, ui, open, setOpen, toast: toastMsg, dialog, closeDialog, go, periodVm, salesFilter,
        }
      : null;
  escRef.current = () => false;

  let page: React.ReactNode = null;
  if (!orgId) page = <Notice title="Aucune organisation" body="Votre compte n’est rattaché à aucune organisation." />;
  else if (error) page = <Notice title="Tableau de bord indisponible" body={error} />;
  else if (businesses && !businesses.length) page = <Notice title="Aucune entreprise active" body="Cette organisation n’a pas encore d’entreprise active." />;
  else if (!ctx) page = <div className="sk" style={{ height: 240, borderRadius: 24 }} />;
  else if (PERMS_OF[nav] && !can(PERMS_OF[nav]!)) page = <Notice title="Accès réservé" body="Votre rôle ne permet pas d’ouvrir ce module. Demandez l’accès au propriétaire de l’organisation." />;
  else {
    const k = `${business!.id}:${reloadKey}`;
    page =
      nav === 'overview' ? <OverviewModule key={k} ctx={ctx} first={me.email.split('@')[0]!.split(/[._-]/)[0]!.replace(/^\w/, (c) => c.toUpperCase())} esc={escRef} />
      : nav === 'sales' ? <SalesModule key={k + JSON.stringify(salesFilter)} ctx={ctx} esc={escRef} />
      : nav === 'products' ? <ProductsModule key={k} ctx={ctx} esc={escRef} />
      : nav === 'stock' ? <Stock key={k} organizationId={orgId} business={business!} notify={(t) => toastMsg(t, 'inventory_2')} />
      : nav === 'team' ? <TeamModule key={k} ctx={ctx} meId={me.id} esc={escRef} />
      : nav === 'places' ? <PlacesPage key={k} ctx={ctx} onBusinessesChanged={() => (void loadBusinesses(), void loadStatus())} />
      : <AccountPages key={k} nav={nav} ctx={ctx} me={me} theme={theme} setTheme={(t) => setTheme(t)} onSignedOut={onSignedOut} onBillingChanged={() => void loadSubscription()} />;
    // Phase 2.5 (doc 30): renewal, payment grace, expiry or suspension: said on every page (the module shows it itself).
    if (subscription?.warning && nav !== 'billing')
      page = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: ui.gap }}>
          <SubscriptionBanner warning={subscription.warning} onOpen={() => go('billing')} />
          {page}
        </div>
      );
  }

  const vm = shellValues({
    ui, mobileNav, nav, collapsed, open, orgs, orgId: orgId ?? '', businesses: businesses ?? [], business: business ?? { id: '', name: '…', status: 'active', currency: null }, branchId, status, syncing,
    notifs: notifs.items, unread: notifs.unread, email: me.email, billingTone: subscription?.warning?.tone ?? null, role: access?.role ?? '', theme, toast, dlg, dlgOn, page,
    go, setOpen, setMobileNav, setCollapsed, toastMsg, closeDialog,
    pickOrg: (id) => (setOrgId(id), setOpen(null), setNav('overview')),
    pickBiz: (id) => (access?.scope.businessId ? toastMsg('Votre accès est limité à une entreprise', 'lock') : (setBusinessId(id), setBranchId(null)), setOpen(null)),
    pickBranch: (id) => (access?.scope.branchId ? toastMsg('Votre accès est limité à un établissement', 'lock') : setBranchId(id), setOpen(null)),
    toggleTheme: (e) => (setOpen(null), setTheme(theme === 'light' ? 'dark' : 'light', e)),
    syncNow: () => {
      if (syncing) return;
      setSyncing(true);
      void Promise.all([loadStatus(), loadNotifs()]).then(() => {
        setReloadKey((n) => n + 1);
        setSyncing(false);
        const off = status?.branches.filter((b) => !b.archived && b.gatewayActive && !b.online) ?? [];
        toastMsg(off.length ? 'Mise à jour terminée · ' + off.map((b) => b.name).join(', ') + ' reste déconnecté' : 'Toutes les données sont à jour', off.length ? 'sync_problem' : 'cloud_done');
      });
    },
    readAll: () => void api<{ items: NotificationInfo[]; unread: number }>('POST', `${org}/notifications/read`, { ids: null }).then(setNotifs).catch(() => undefined),
    openNotif: (n) => {
      setOpen(null);
      if (!n.read) void api<{ items: NotificationInfo[]; unread: number }>('POST', `${org}/notifications/read`, { ids: [n.id] }).then(setNotifs).catch(() => undefined);
      if (n.kind.startsWith('stock')) go('stock');
      else if (n.kind === 'billing') go('billing');
    },
    signOut: () => void signOut(),
  });

  return (
    <>
      <style>{CSS}</style>
      <ShellView vm={vm} />
    </>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  const ui = uiOf(window.innerWidth, false, false);
  return (
    <Section ui={ui}>
      <Empty icon="info" title={title} body={body} />
    </Section>
  );
}

type Esc = React.MutableRefObject<() => boolean>;
function OverviewModule({ ctx, first, esc }: { ctx: Ctx; first: string; esc: Esc }) {
  const vm = useOverviewVm(ctx, first);
  esc.current = vm.escape;
  return (
    <div data-testid="overview-page">
      <OverviewView vm={vm} />
    </div>
  );
}
function SalesModule({ ctx, esc }: { ctx: Ctx; esc: Esc }) {
  const vm = useSalesVm(ctx);
  esc.current = vm.escape;
  return (
    <div data-testid="sales-page">
      <SalesView vm={vm} />
    </div>
  );
}
function ProductsModule({ ctx, esc }: { ctx: Ctx; esc: Esc }) {
  const vm = useProductsVm(ctx);
  esc.current = vm.escape;
  return (
    <div data-testid="products-page">
      <ProductsView vm={vm} />
    </div>
  );
}
function TeamModule({ ctx, meId, esc }: { ctx: Ctx; meId: string; esc: Esc }) {
  const vm = useTeamVm(ctx, meId);
  esc.current = vm.escape;
  return (
    <div data-testid="team-page">
      <TeamView vm={vm} />
    </div>
  );
}
