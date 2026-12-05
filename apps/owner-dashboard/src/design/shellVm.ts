import type { MouseEvent, ReactNode } from 'react';
import type { Business } from '../api';
import type { BusinessStatus, DialogSpec } from './context';
import { clock, iniOf, popOf, type Ui } from './dash';

/** Phase 2.4H (doc 29): the design's shell values (renderVals: navigation, selectors, sync, notifications, profile, dialog, toast). */

export const NAV: { label: string; items: [string, string, string][] }[] = [
  { label: 'Mon activité', items: [['overview', 'Vue d’ensemble', 'space_dashboard'], ['sales', 'Ventes', 'receipt_long'], ['products', 'Produits', 'coffee'], ['stock', 'Stocks', 'inventory_2']] },
  { label: 'Mon entreprise', items: [['team', 'Équipe', 'group'], ['places', 'Établissements', 'storefront'], ['reports', 'Rapports', 'description']] },
  { label: 'Compte', items: [['billing', 'Abonnement', 'workspace_premium'], ['settings', 'Paramètres', 'settings']] },
];
export const ROLE_LABEL: Record<string, string> = { owner: 'Propriétaire', admin: 'Administrateur', manager: 'Manager', viewer: 'Lecture seule' };

export interface NotificationInfo {
  id: string;
  kind: string;
  title: string;
  body: string;
  businessId: string | null;
  branchId: string | null;
  productId: string | null;
  createdAt: string;
  read: boolean;
}

export interface ShellArgs {
  ui: Ui;
  mobileNav: boolean;
  nav: string;
  collapsed: boolean;
  open: string | null;
  orgs: { id: string; name: string }[];
  orgId: string;
  businesses: Business[];
  business: Business;
  branchId: string | null;
  status: BusinessStatus | null;
  syncing: boolean;
  notifs: NotificationInfo[];
  unread: number;
  email: string;
  /** Phase 2.5: the subscription banner's tone (badge on Abonnement). */
  billingTone: 'info' | 'warn' | 'err' | null;
  role: string;
  theme: 'light' | 'dark';
  toast: { text: string; icon: string; on: boolean };
  dlg: DialogSpec | null;
  dlgOn: boolean;
  page: ReactNode;
  go: (nav: string) => void;
  setOpen: (k: string | null) => void;
  pickOrg: (id: string) => void;
  pickBiz: (id: string) => void;
  pickBranch: (id: string | null) => void;
  setMobileNav: (on: boolean) => void;
  setCollapsed: (on: boolean) => void;
  toggleTheme: (e?: MouseEvent) => void;
  syncNow: () => void;
  readAll: () => void;
  openNotif: (n: NotificationInfo) => void;
  closeDialog: () => void;
  signOut: () => void;
  toastMsg: (t: string, icon?: string) => void;
}

const mark = (n: string) => (n.trim()[0] ?? '?').toUpperCase();
const ago = (iso: string) => {
  const d = new Date(iso);
  const t = new Date();
  return d.toDateString() === t.toDateString() ? clock(iso) : d.toLocaleDateString('fr-FR', { weekday: 'short' });
};

export function shellValues(a: ShellArgs) {
  const { ui, open, status } = a;
  const col = !ui.mobile && a.collapsed;
  const tog = (k: string) => () => a.setOpen(open === k ? null : k);
  const branches = status?.branches.filter((b) => !b.archived) ?? [];
  const off = branches.filter((b) => b.gatewayActive && !b.online);
  const stockN = status?.alerts.filter((x) => x.type === 'stock').length ?? 0;
  const badges: Record<string, { n: number; bg: string }> = {
    stock: { n: stockN, bg: 'var(--warn)' },
    places: { n: off.length, bg: 'var(--neg)' },
    billing: { n: a.billingTone === 'err' || a.billingTone === 'warn' ? 1 : 0, bg: a.billingTone === 'err' ? 'var(--neg)' : 'var(--warn)' },
  };
  const navGroups = NAV.map((g) => ({
    label: g.label,
    items: g.items.map(([id, label, icon]) => {
      const on = a.nav === id;
      const bd = badges[id];
      return {
        tid: 'nav-' + id, label, icon, bg: on ? 'var(--surface-2)' : 'transparent', color: on ? 'var(--ink)' : 'var(--ink-2)', shadow: on ? 'var(--shadow-sm)' : 'none', fw: on ? 600 : 450, fill: on ? 1 : 0,
        badge: bd && bd.n && !col ? String(bd.n) : null, dot: !!(bd && bd.n && col), badgeBg: bd ? bd.bg : '', go: () => a.go(id),
      };
    }),
  }));
  const tabBar: { tid: string; label: string; icon: string; color: string; fill: number; fw: number; dot: boolean; go: () => void }[] = (
    [
      ['overview', 'Accueil', 'space_dashboard'],
      ['sales', 'Ventes', 'receipt_long'],
      ['products', 'Produits', 'coffee'],
      ['stock', 'Stocks', 'inventory_2'],
    ] as [string, string, string][]
  )
    .map(([id, label, icon]) => {
      const on = a.nav === id;
      return { tid: 'tab-' + id, label, icon, color: on ? 'var(--ink)' : 'var(--ink-3)', fill: on ? 1 : 0, fw: on ? 600 : 500, dot: id === 'stock' && stockN > 0, go: () => (a.go(id), window.scrollTo(0, 0)) };
    })
    .concat([{ tid: 'tab-menu', label: 'Menu', icon: 'menu', color: 'var(--ink-3)', fill: 0, fw: 500, dot: off.length > 0, go: () => a.setMobileNav(true) }]);

  const orgList = a.orgs.map((o) => ({ name: o.name, mark: mark(o.name), sub: o.id === a.orgId ? `${a.businesses.length} entreprise${a.businesses.length > 1 ? 's' : ''}` : 'Organisation', bg: o.id === a.orgId ? 'var(--hover)' : 'transparent', check: o.id === a.orgId ? 1 : 0, pick: () => a.pickOrg(o.id) }));
  const bizList = a.businesses.map((b) => ({ name: b.name, mark: mark(b.name), sub: (b.currency ?? '—') + (b.id === a.business.id ? ' · ' + (branches.length > 1 ? branches.length + ' établissements' : 'établissement unique') : ''), bg: b.id === a.business.id ? 'var(--hover)' : 'transparent', check: b.id === a.business.id ? 1 : 0, pick: () => a.pickBiz(b.id) }));
  const stDot = (b: (typeof branches)[number]) => (!b.gatewayActive ? 'var(--ink-3)' : b.online ? 'var(--pos)' : 'var(--warn)');
  const nT = (b: (typeof branches)[number]) => b.terminals.filter((t) => t.status === 'active' && t.kind === 'till').length;
  const stTxt = (b: (typeof branches)[number]) => (!b.gatewayActive ? 'Aucune caisse activée' : b.online ? `${nT(b)} caisse${nT(b) > 1 ? 's' : ''} connectée${nT(b) > 1 ? 's' : ''}` : 'Caisse déconnectée · chiffres à ' + clock(b.lastEventAt ?? b.lastContactAt));
  const branchList = [{ name: 'Tous les établissements', sub: branches.length + ' établissements · vue consolidée', dot: 'var(--ink)', fw: 600, bg: !a.branchId ? 'var(--hover)' : 'transparent', check: !a.branchId ? 1 : 0, pick: () => a.pickBranch(null) }].concat(
    branches.map((b) => ({ name: b.name, sub: stTxt(b), dot: stDot(b), fw: 500, bg: a.branchId === b.id ? 'var(--hover)' : 'transparent', check: a.branchId === b.id ? 1 : 0, pick: () => a.pickBranch(b.id) })),
  );
  const cur = a.branchId ? branches.find((b) => b.id === a.branchId) : undefined;
  const sel = cur ? [cur] : branches;
  const anyOff = sel.some((b) => b.gatewayActive && !b.online);
  const lastAt = status?.at;
  const min = lastAt ? Math.max(0, Math.floor((Date.now() - new Date(lastAt).getTime()) / 60000)) : 0;
  const offSel = sel.filter((b) => b.gatewayActive && !b.online);
  const sync = {
    color: a.syncing ? 'var(--accent)' : anyOff ? 'var(--warn)' : 'var(--pos)',
    title: a.syncing ? 'Mise à jour…' : anyOff ? `${offSel.length} caisse${offSel.length > 1 ? 's' : ''} déconnectée${offSel.length > 1 ? 's' : ''}` : 'À jour',
    when: a.syncing ? 'en cours' : anyOff ? offSel.map((b) => b.name).join(', ') : min < 1 ? 'à l’instant' : `il y a ${min} min`,
    at: lastAt ? 'aujourd’hui ' + clock(lastAt) : '—', spin: a.syncing ? 'spin 1s linear infinite' : 'none', btn: a.syncing ? 'Mise à jour…' : 'Mettre à jour maintenant',
    rows: branches.map((b) => ({
      name: b.name,
      sub: !b.gatewayActive ? 'Caisse principale pas encore activée' : b.online ? 'À jour à ' + clock(b.lastContactAt) + (b.pendingStockCommands ? ' · ' + b.pendingStockCommands + ' modification(s) de stock en cours' : '') : 'Déconnectée depuis ' + clock(b.lastContactAt) + ' · ventes en attente de synchronisation',
      subColor: b.gatewayActive && !b.online ? 'var(--warn)' : 'var(--ink-3)', color: stDot(b),
      terms: `${b.online ? nT(b) : 0}/${nT(b)}`,
    })),
  };
  const notif = {
    unread: a.unread || null,
    items: a.notifs.map((n) => ({ kind: n.kind, icon: n.kind === 'stock_out' ? 'remove_shopping_cart' : n.kind === 'stock_low' ? 'inventory_2' : n.kind === 'billing' ? 'workspace_premium' : 'notifications', title: n.title, body: n.body, time: ago(n.createdAt), fw: n.read ? 500 : 600, dot: n.read ? 0 : 1, open: () => a.openNotif(n) })),
  };
  const name = a.email.split('@')[0]!.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const profileItems = [
    { tid: 'profile-account', icon: 'person', label: 'Mon compte', hint: '', color: 'var(--ink)', run: () => a.go('settings') },
    { tid: 'profile-prefs', icon: 'tune', label: 'Préférences', hint: '', color: 'var(--ink)', run: () => a.go('settings') },
    { tid: 'profile-theme', icon: a.theme === 'light' ? 'dark_mode' : 'light_mode', label: a.theme === 'light' ? 'Thème sombre' : 'Thème clair', hint: '', color: 'var(--ink)', run: (e?: MouseEvent) => a.toggleTheme(e) },
    { tid: 'profile-lang', icon: 'translate', label: 'Langue', hint: 'Français', color: 'var(--ink)', run: () => (a.setOpen(null), a.toastMsg('Le tableau de bord est disponible en français', 'translate')) },
    { tid: 'sign-out', icon: 'logout', label: 'Se déconnecter', hint: '', color: 'var(--neg)', run: () => a.signOut() },
  ];
  const D = a.dlg ?? { icon: 'info', title: '', body: '', actions: [] };
  const tone = { neg: ['var(--neg)', 'var(--neg-soft)'], warn: ['var(--warn)', 'var(--warn-soft)'] }[D.tone ?? ''] ?? ['var(--ink-2)', 'var(--hover)'];
  const dl = {
    op: a.dlgOn ? 1 : 0, pe: a.dlgOn ? 'auto' : 'none', sc: a.dlgOn ? 1 : 0.94, icon: D.icon || 'info', title: D.title, body: D.body, c: tone[0], tint: tone[1],
    actions: D.actions.map((x) => ({
      label: x.label, run: x.run, bg: x.kind === 'neg' ? 'var(--neg)' : x.kind === 'solid' ? 'var(--solid)' : 'transparent', color: x.kind === 'neg' ? '#fff' : x.kind === 'solid' ? 'var(--solid-ink)' : 'var(--ink)',
      border: x.kind === 'neg' ? 'var(--neg)' : x.kind === 'solid' ? 'var(--solid)' : 'var(--line-2)',
    })),
  };
  const org = a.orgs.find((o) => o.id === a.orgId);
  return {
    ui, page: a.page, sbOpen: !ui.mobile || a.mobileNav ? '1' : '0',
    p: { org: popOf(open, 'org'), biz: popOf(open, 'biz'), branch: popOf(open, 'branch'), sync: popOf(open, 'sync'), notif: popOf(open, 'notif'), profile: popOf(open, 'profile') },
    org: { name: org?.name ?? '…', mark: mark(org?.name ?? '?'), sub: 'Organisation · ' + a.businesses.length + (a.businesses.length > 1 ? ' entreprises' : ' entreprise') },
    orgList, navGroups,
    biz: { name: a.business.name, mark: mark(a.business.name), kindLine: (a.business.currency ?? '') + (ui.mobile ? '' : ' · ' + (branches.length > 1 ? branches.length + ' établissements' : branches.length + ' établissement')) },
    bizList, multiBranch: branches.length > 1, singleBiz: branches.length <= 1, soloName: branches[0]?.name ?? a.business.name, branchList,
    branchLabel: cur ? cur.name : 'Tous les établissements', branchCount: cur ? (cur.online ? 'en ligne' : cur.gatewayActive ? 'hors ligne' : '—') : String(branches.length),
    sync, notif, profileItems, themeIcon: a.theme === 'light' ? 'dark_mode' : 'light_mode', themeRot: a.theme === 'light' ? 0 : -180,
    collapseIcon: ui.mobile ? 'close' : col ? 'left_panel_open' : 'left_panel_close', collapseLabel: ui.mobile ? 'Fermer le menu' : col ? 'Déplier le menu' : 'Réduire le menu',
    me: { initials: iniOf(name) || '?', name, role: ROLE_LABEL[a.role] ?? a.role, email: a.email },
    dl, toast: { text: a.toast.text, icon: a.toast.icon, op: a.toast.on ? 1 : 0, y: a.toast.on ? 0 : 16 }, tabBar,
    toggleOrg: tog('org'), toggleBiz: tog('biz'), toggleBranch: tog('branch'), toggleSync: tog('sync'), toggleNotif: tog('notif'), toggleProfile: tog('profile'),
    openMobileNav: () => a.setMobileNav(true), closeMobileNav: () => a.setMobileNav(false),
    toggleCollapse: () => (ui.mobile ? a.setMobileNav(false) : (a.setCollapsed(!a.collapsed), a.setOpen(null))),
    toggleTheme: (e?: MouseEvent) => a.toggleTheme(e), syncNow: a.syncNow, readAll: a.readAll, dlgClose: a.closeDialog,
  };
}
export type ShellVM = ReturnType<typeof shellValues>;
