import type { ChangeEvent, MouseEvent, RefObject } from 'react';
import { licensePill } from './subscriptionVm';
import type { OperatorInfo, OrderMode, PrepStatus, Product, SharedOrder, StaffPermission } from '../bridge/contracts';
import { fmt, METHOD_NAMES } from '../checkout/checkoutMath';
import type { settingsVals } from './settingsVm';
import { NW_ICONS } from '../register/registerVm';
import { initials, roleLabel } from '../staff/operator';
import {
  type Category,
  DESIGN_MODE,
  duration,
  FSH,
  hhmm,
  isActive,
  maxCap,
  MAX_COVERS,
  MODE_LABEL,
  norm,
  orderContext,
  pad,
  period,
  PH,
  type Plan,
  type PlanTable,
  planDiff,
  PW,
  radius,
  searchProducts,
  seats,
  type Till,
  totals,
  unitOf,
} from './posModel';

/**
 * Phase 2.4C (doc 24): the view model of the approved POS design's order view, "Tables & Salle", "Commandes &
 * Historique", main menu and toast, computed from the gateway snapshot and this till's order. It mirrors the design's
 * renderVals / floorVals / ordersVals / navVals; every action is a real gateway operation (see PosScreen).
 */

export type View = 'order' | 'floor' | 'orders' | 'ph' | 'settings' | 'stock';
export type OdTab = 'open' | 'prep' | 'done' | 'cancel';
export type OdDate = 'today' | 'yesterday' | 'week' | 'all';
export type Toast = { msg: string; tone: 'ok' | 'info'; action?: { label: string; fn: () => void }; id: number; show: boolean };

export interface PosUi {
  view: View;
  menuOpen: boolean;
  menuPick: string | null;
  phMod: string | null;
  phVia: string;
  cat: string | null;
  search: string;
  searchOpen: boolean;
  expanded: string | null;
  tablesOpen: boolean;
  zone: string | null;
  pickup: number;
  sendFlash: boolean;
  flMode: 'service' | 'edit';
  flDraft: Plan | null;
  flZone: string | null;
  flSel: string | null;
  flPick: { kind: 'transfer' | 'merge'; from: string } | null;
  flConfirm: { kind: 'transfer' | 'merge' | 'delSpace'; from?: string; to?: string; space?: string } | null;
  flLeave: boolean;
  flSaved: boolean;
  flCov: number;
  flBox: { w: number; h: number } | null;
  flNum: { id: string; v: string; err: string } | null;
  odTab: OdTab;
  odQ: string;
  odDate: OdDate;
  odEmp: string;
  odType: 'all' | OrderMode;
  odPop: 'date' | 'emp' | 'type' | null;
  odSel: string | null;
  odDrOpen: boolean;
  odScrim: boolean;
  odRp: string | null;
  odCx: { id: string; reason: string | null; note: string } | null;
  odPrint: boolean;
  toast: Toast | null;
}

export const initialUi = (): PosUi => ({
  view: 'order',
  menuOpen: true,
  menuPick: null,
  phMod: null,
  phVia: '',
  cat: null,
  search: '',
  searchOpen: false,
  expanded: null,
  tablesOpen: false,
  zone: null,
  pickup: 0,
  sendFlash: false,
  flMode: 'service',
  flDraft: null,
  flZone: null,
  flSel: null,
  flPick: null,
  flConfirm: null,
  flLeave: false,
  flSaved: false,
  flCov: 2,
  flBox: null,
  flNum: null,
  odTab: 'open',
  odQ: '',
  odDate: 'today',
  odEmp: 'all',
  odType: 'all',
  odPop: null,
  odSel: null,
  odDrOpen: false,
  odScrim: false,
  odRp: null,
  odCx: null,
  odPrint: false,
  toast: null,
});

export interface PosData {
  now: Date;
  theme: 'light' | 'dark';
  products: Product[];
  catalog: ReadonlyMap<string, Product>;
  cats: Category[];
  orders: SharedOrder[];
  history: { paid: SharedOrder[]; cancelled: SharedOrder[]; more: boolean };
  plan: Plan;
  till: Till;
  operator: OperatorInfo | null;
  staffRequired: boolean;
  connected: boolean;
  /** The gateway connection state (test hook on the network indicator, like the former badge). */
  gwState: string;
  pending: number;
  printAttention: number;
  bizName: string;
  termName: string;
  branchName: string;
  stations: ReadonlyMap<string, string>;
  /** Width of the order view's product area (the design's 5 columns at the reference resolution). */
  mainW: number;
  grants: { perm: StaffPermission; by: string; until: number }[];
  canEditFloor: boolean;
  /** Phase 2.4G: the order view's tile stock (design skTile), per product id; absent = not tracked. */
  stockTiles?: ReadonlyMap<string, import('./useStockCtl').StockTile>;
  /** Phase 2.5: the branch's subscription (gateway's signed license). */
  license?: import('../bridge/contracts').TillLicense | null;
}

type Tap = (e?: MouseEvent<HTMLElement>) => void;
type Change = (e: ChangeEvent<HTMLInputElement>) => void;
type Patch = Partial<PosUi> | ((u: PosUi) => Partial<PosUi> | null);

export interface PosActions {
  set: (p: Patch) => void;
  toast: (msg: string, tone?: 'ok' | 'info', action?: { label: string; fn: () => void }) => void;
  toggleTheme: () => void;
  networkTap: () => void;
  switchOperator: Tap;
  lock: () => void;
  openMenu: () => void;
  toggleMenu: () => void;
  openModule: (id: string, el: HTMLElement | null) => void;
  revokeGrant: (perm: StaffPermission) => void;
  // order view
  tileTap: (p: Product, el: HTMLElement) => void;
  tileDown: (p: Product, el: HTMLElement) => void;
  tileUp: () => void;
  bump: (productId: string, d: number) => void;
  removeLine: (productId: string) => void;
  editLine: (productId: string) => void;
  lineDown: (productId: string, e: React.PointerEvent<HTMLElement>) => void;
  setMode: (m: OrderMode) => void;
  setCovers: (n: number) => void;
  setCustomer: (v: string) => void;
  pickTable: (tableId: string) => void;
  clearOrder: () => void;
  send: () => void;
  openCheckout: (el: HTMLElement | null) => void;
  // floor
  flTap: (id: string) => void;
  flDown: (id: string, e: React.PointerEvent<HTMLElement>) => void;
  flRzDown: (id: string, e: React.PointerEvent<HTMLElement>) => void;
  flNew: (id: string) => void;
  flResume: (id: string) => void;
  flBill: () => void;
  flStartPick: (kind: 'transfer' | 'merge') => void;
  flConfirmYes: Tap;
  flToEdit: Tap;
  flExitEdit: () => void;
  flSave: () => void;
  flCancelDraft: () => void;
  flDiscardLeave: () => void;
  flSaveLeave: () => void;
  flAddTable: (shape: PlanTable['shape']) => void;
  flDup: (id: string) => void;
  flDel: (id: string) => void;
  flEditT: (id: string, fn: (t: PlanTable) => PlanTable) => void;
  flSetShape: (id: string, shape: PlanTable['shape']) => void;
  flResize: (id: string, dw: number, dh: number) => void;
  flRotate: (id: string) => void;
  flNudge: (id: string, dx: number, dy: number) => void;
  flMoveSpace: (id: string, space: string) => void;
  flNumChange: (id: string, raw: string) => void;
  flAddSpace: () => void;
  flSpaceName: (id: string, v: string) => void;
  flSpaceMove: (dir: number) => void;
  flSpaceDel: () => void;
  // orders
  odOpen: (id: string) => void;
  odClose: () => void;
  odResume: (pay: boolean) => void;
  odSend: () => void;
  odStep: () => void;
  odPrint: (fromModal: boolean) => void;
  odCancelYes: Tap;
  odRefund: () => void;
}

export interface PosRefs {
  stageRef: RefObject<HTMLDivElement | null>;
  gridRef: RefObject<HTMLDivElement | null>;
  gridScrollRef: RefObject<HTMLDivElement | null>;
  dockRef: RefObject<HTMLElement | null>;
  listRef: RefObject<HTMLDivElement | null>;
  totalRef: RefObject<HTMLSpanElement | null>;
  payBtnRef: RefObject<HTMLButtonElement | null>;
  floorRef: RefObject<HTMLDivElement | null>;
  flRef: RefObject<HTMLElement | null>;
  flBoxRef: RefObject<HTMLDivElement | null>;
  flPlanRef: RefObject<HTMLDivElement | null>;
  flGhostRef: RefObject<HTMLSpanElement | null>;
  flDrRef: RefObject<HTMLElement | null>;
  flInsRef: RefObject<HTMLDivElement | null>;
  flCfRef: RefObject<HTMLDivElement | null>;
  odRef: RefObject<HTMLElement | null>;
  odListRef: RefObject<HTMLDivElement | null>;
  odDrRef: RefObject<HTMLElement | null>;
  odBodyRef: RefObject<HTMLDivElement | null>;
  odRpRef: RefObject<HTMLDivElement | null>;
  odCxRef: RefObject<HTMLDivElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  phRef: RefObject<HTMLElement | null>;
}

// ------------------------------------------------------------------ constants of the design

const ICONS: Record<string, string[]> = {
  caisse: ['M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z', 'M9 8h6M9 11.5h6', 'M9 15h3.5'],
  tables: ['M12 7.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9z', 'M12 2.5v2.2M12 19.3v2.2', 'M2.5 12h2.2M19.3 12h2.2'],
  commandes: ['M9 6.5h11M9 12h11M9 17.5h11', 'M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01', ''],
  produits: ['M4 9.5h12.5v4.5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z', 'M16.5 11h1.5a2.5 2.5 0 0 1 0 5h-1.8', 'M8.5 3.5c-.9 1 .9 2.1 0 3.2M12.5 3.5c-.9 1 .9 2.1 0 3.2'],
  users: ['M9 5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 1 1 0-7z', 'M2.8 19.5c.7-3.3 3.2-5 6.2-5s5.5 1.7 6.2 5', 'M15.5 5.2a3.4 3.4 0 0 1 0 6.6M17.6 14.7c2 .6 3.3 2.2 3.7 4.8'],
  cloture: ['M3.5 11h17v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z', 'M5.5 11l1.6-6.5h9.8l1.6 6.5', 'M10 15.5h4'],
  rapports: ['M4 20.5h16', 'M7.5 16.5v-4', 'M12 16.5V7.5M16.5 16.5v-6.5'],
  params: ['M4 7h8.5M17.5 7H20M4 17h2.5M11.5 17H20', 'M15 4.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z', 'M9 14.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z'],
};
const IC = {
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  dot: 'M12 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6z',
};

export interface Module {
  id: string;
  name: string;
  desc: string;
  perm: StaffPermission | null;
  hue: number;
}
export const MODS: Module[] = [
  { id: 'caisse', name: 'Caisse', desc: 'Prise de commande et encaissement', perm: 'orders', hue: 38 },
  { id: 'tables', name: 'Tables & Salle', desc: 'Plan de salle, couverts et additions', perm: 'orders', hue: 160 },
  { id: 'commandes', name: 'Commandes', desc: 'Tickets en cours et historique du service', perm: 'orders', hue: 82 },
  { id: 'produits', name: 'Produits & Catégories', desc: 'Carte, prix et disponibilités', perm: null, hue: 12 },
  { id: 'users', name: 'Utilisateurs', desc: 'Comptes, rôles et permissions', perm: null, hue: 52 },
  { id: 'cloture', name: 'Clôture de caisse', desc: 'Comptage du tiroir et ticket Z', perm: null, hue: 128 },
  { id: 'rapports', name: 'Rapports', desc: 'Ventes du jour et de la semaine', perm: null, hue: 100 },
  { id: 'params', name: 'Paramètres', desc: 'Imprimantes et routage des bons', perm: null, hue: 28 },
];
/** Modules managed from the Owner Dashboard (cloud): the till shows the design's "Module à venir" screen. */
export const CLOUD_MODS = new Set(['users', 'rapports']); // Phase 2.4G: 'produits' opens the design's stock screen

const ODTABS: [OdTab, string][] = [
  ['open', 'En cours'],
  ['prep', 'En préparation'],
  ['done', 'Terminées'],
  ['cancel', 'Annulées'],
];
export const OD_REASONS = ['Erreur de saisie', 'Client parti', 'Commande en double', 'Produit indisponible', 'Autre'];
const ODIC: Record<string, string> = {
  takeaway: 'M6 8h12l-1 12H7zM9 8V6a3 3 0 0 1 6 0v2',
  counter: 'M3.5 11h17v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM5.5 11l1.6-6.5h9.8l1.6 6.5',
};
const DEST = [
  { k: /bar/i, d1: 'M4 9.5h12.5v4.5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z', d2: 'M16.5 11h1.5a2.5 2.5 0 0 1 0 5h-1.8' },
  { k: /cuis|kitch/i, d1: 'M5 10.5h14v4a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5z', d2: 'M3 10.5h18M10 6.5h4' },
  { k: /./, d1: 'M4 18h16', d2: 'M6 18a6 6 0 0 1 12 0M12 9.5V7M10.5 7h3' },
];
const destIcon = (name: string) => DEST.find((d) => d.k.test(name)) ?? DEST[2]!;

const first = (name: string) => name.trim().split(/\s+/)[0] ?? '';
const tint = (h: number) => `oklch(var(--tL) calc(var(--tC) * 2.6) ${h})`;
const paths = (arr: string[] | undefined) => ({ d1: arr?.[0] ?? '', d2: arr?.[1] ?? '', d3: arr?.[2] ?? '' });
const ring = (c: string) => `0 0 0 3px var(--sunken), 0 0 0 5.5px ${c}`;
const dayDiff = (iso: string, now: Date) => {
  const a = new Date(iso);
  const b = new Date(now);
  a.setHours(0, 0, 0, 0);
  b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
};
export function when(iso: string, now: Date): string {
  const d = dayDiff(iso, now);
  const hm = hhmm(new Date(iso));
  if (d === 0) return hm;
  if (d === 1) return `Hier · ${hm}`;
  return `${new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })} · ${hm}`;
}
export const serverOf = (o: SharedOrder) => first(o.createdByOperatorName ?? '') || '';

/** An order as the floor and the orders screen see it: the gateway's, or this till's ticket with its local edits. */
export interface Occ {
  cur: boolean;
  order: SharedOrder | null;
  orderNo: number | null;
  lines: { productId: string; name: string; qty: number; unit: number; sent: number; sentAt: string | null; note?: string; stationId: string | null }[];
  covers: number;
  ts: string;
  server: string;
  bill: boolean;
}

export function tillLines(t: Till, catalog: ReadonlyMap<string, Product>, order: SharedOrder | null): Occ['lines'] {
  return t.lines.map((l) => ({
    productId: l.productId,
    name: l.name || catalog.get(l.productId)?.name || 'Article',
    qty: l.quantity,
    unit: unitOf(l, catalog),
    sent: l.sent,
    sentAt: l.sentAt,
    note: l.note ?? '',
    stationId: order?.lines.find((x) => x.productId === l.productId)?.stationId ?? catalog.get(l.productId)?.stationId ?? null,
  }));
}
export const orderLines = (o: SharedOrder): Occ['lines'] =>
  o.lines.map((l) => ({ productId: l.productId, name: l.name, qty: l.quantity, unit: l.unitPriceMinor, sent: l.sentQuantity ?? 0, sentAt: l.sentAt ?? null, note: l.note ?? '', stationId: l.stationId }));
const linesTotal = (ls: Occ['lines']) => ls.reduce((a, l) => a + l.unit * l.qty, 0);

/** The current ticket's situation, for the design's parking rules (flCurState). */
export function tillState(t: Till): 'empty' | 'parkable' | 'unassigned' | 'other' {
  if (!t.lines.length) return 'empty';
  if (t.mode === 'dine_in' && t.tableId) return 'parkable';
  return t.mode === 'dine_in' ? 'unassigned' : 'other';
}

export function occupancy(d: Pick<PosData, 'orders' | 'till' | 'catalog' | 'operator'>): Map<string, Occ> {
  const m = new Map<string, Occ>();
  const t = d.till;
  for (const o of d.orders) {
    if (!isActive(o) || !o.tableId || o.id === t.orderId) continue;
    m.set(o.tableId, { cur: false, order: o, orderNo: o.number, lines: orderLines(o), covers: o.covers ?? 1, ts: o.createdAt, server: serverOf(o), bill: !!o.billRequestedAt });
  }
  if (t.mode === 'dine_in' && t.tableId && (t.lines.length || t.orderId)) {
    const o = t.orderId ? (d.orders.find((x) => x.id === t.orderId) ?? null) : null;
    m.set(t.tableId, {
      cur: true,
      order: o,
      orderNo: t.number,
      lines: tillLines(t, d.catalog, o),
      covers: t.covers,
      ts: t.openedAt,
      server: o ? serverOf(o) : first(d.operator?.name ?? ''),
      bill: !!o?.billRequestedAt,
    });
  }
  return m;
}

// ------------------------------------------------------------------ the view model

export function buildPosVm(d: PosData, u: PosUi, a: PosActions, refs: PosRefs, st: SettingsVals) {
  const now = d.now;
  const t = d.till;
  const T = totals(t, d.catalog, 0);
  const term = d.termName;
  const opName = d.operator?.name ?? term;
  const mo = u.menuOpen;
  const planSaved = d.plan;
  const occ = occupancy(d);
  const tableOf = (id: string | null) => (id ? (planSaved.tables.find((x) => x.id === id) ?? null) : null);
  const spaceName = (id: string) => planSaved.spaces.find((s) => s.id === id)?.name ?? '';
  const curTable = t.mode === 'dine_in' ? tableOf(t.tableId) : null;
  const curOrder = t.orderId ? (d.orders.find((o) => o.id === t.orderId) ?? null) : null;

  // ------------------------------------------------------------ header (shared chrome)
  const lp = licensePill(d.license ?? null); // Phase 2.5: the design's subscription states in the pill
  const nw = !d.connected
    ? { label: 'Gateway indisponible', icon: NW_ICONS.gw, bg: 'var(--dangerSoft)', color: 'var(--dangerInk)', dot: 'var(--danger)', spin: false }
    : lp && d.license && !d.license.canSell
      ? lp
      : d.printAttention > 0
      ? { label: `Impression · ${d.printAttention} à vérifier`, icon: 'M7 8.5V4h10v4.5M7 16.5H4.5v-6a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v6H17M7 13.5h10V20H7z', bg: 'var(--accentSoft)', color: 'var(--accentInk)', dot: 'var(--accent)', spin: false }
      : d.pending > 0
        ? { label: `Synchronisation · ${d.pending} en attente`, icon: NW_ICONS.sync, bg: 'var(--sunken)', color: 'var(--ink)', dot: 'var(--accent)', spin: true }
        : (lp ?? { label: '', icon: NW_ICONS.cloud, bg: 'var(--sunken)', color: 'var(--ink2)', dot: 'var(--ok)', spin: false });
  const header = {
    bizName: d.bizName,
    bizMark: (d.bizName.trim()[0] ?? '·').toLowerCase(),
    termName: term,
    termLabel: `${term} · ${period(now)}`,
    toggleMenu: a.toggleMenu,
    openMenu: a.openMenu,
    menuOpen: mo,
    menuHidden: !mo,
    menuAria: mo ? 'Fermer le menu principal' : 'Ouvrir le menu principal',
    logoBg: mo ? 'var(--sunken)' : 'transparent',
    nwTap: a.networkTap,
    nwState: d.gwState,
    nwAria: `État de la connexion : ${nw.label || 'tout fonctionne'}`,
    nwPopOpen: false,
    nwPadR: nw.label ? '16px' : '14px',
    nwBg: nw.bg,
    nwColor: nw.color,
    nwSpin: nw.spin ? 'dyspin 1.4s linear infinite' : 'none',
    nwIcon: nw.icon,
    nwDot: nw.dot,
    nwHasLabel: !!nw.label,
    nwLabel: nw.label,
    clock: hhmm(now),
    dateLabel: now.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }),
    toggleTheme: a.toggleTheme,
    themeLabel: d.theme === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair',
    isLight: d.theme === 'light',
    isDark: d.theme === 'dark',
    openSwitch: a.switchOperator,
    chipAria: `Opérateur : ${opName}. Changer d’opérateur`,
    sesInitials: initials(opName),
    sesFirst: first(opName),
    sesRole: d.operator ? roleLabel(d.operator.role) : 'Terminal',
  };

  // ------------------------------------------------------------ order view
  const cat = d.cats.find((c) => c.id === u.cat) ?? d.cats[0] ?? { id: '', name: 'Carte', hue: 60 };
  const q = u.search.trim();
  const counts = new Map(t.lines.map((l) => [l.productId, l.quantity]));
  const list = u.searchOpen ? (q ? searchProducts(d.products, q) : d.products.filter((p) => counts.has(p.id)).slice(0, 12)) : d.products.filter((p) => p.category === cat.id);
  const hueOf = (p: Product) => {
    const c = d.cats.find((x) => x.id === p.category);
    const idx = d.products.indexOf(p);
    return (c?.hue ?? 60) + (((idx * 7) % 5) - 2) * 5;
  };
  const tiles = list.map((p) => {
    const c = d.cats.find((x) => x.id === p.category);
    const n = counts.get(p.id) ?? 0;
    return {
      id: p.id,
      name: p.name,
      desc: u.searchOpen ? (c?.name ?? '') : '',
      price: fmt(p.priceMinor),
      sig: false,
      reg: true,
      bg: `oklch(var(--tL) var(--tC) ${hueOf(p)})`,
      sigBg: '',
      req: false,
      out: !!p.unavailable || !!d.stockTiles?.get(p.id)?.out, // Phase 2.4F "En vente" switch; Phase 2.4G stock (design: !p.avail || sk.out)
      skLow: !p.unavailable && !!d.stockTiles?.get(p.id)?.low,
      skTxt: d.stockTiles?.get(p.id)?.tracked ? d.stockTiles.get(p.id)!.txt : '',
      op: p.unavailable || d.stockTiles?.get(p.id)?.out ? 0.5 : 1,
      inCart: n > 0,
      count: n,
      aria: `${p.name}, ${fmt(p.priceMinor)} dinars`,
      tap: (e: MouseEvent<HTMLElement>) => a.tileTap(p, e.currentTarget),
      down: (e: React.PointerEvent<HTMLElement>) => a.tileDown(p, e.currentTarget),
      up: a.tileUp,
    };
  });
  const ac = d.cats;
  const cats = ac.map((c) => {
    const on = c.id === cat.id && !u.searchOpen && u.view === 'order';
    return { id: c.id, name: c.name, on, color: on ? 'var(--onAccent)' : 'var(--dockInk2)', dot: on ? 'var(--onAccent)' : `oklch(0.74 0.1 ${c.hue})`, tap: () => a.set({ cat: c.id, searchOpen: false, search: '', view: 'order' }) };
  });
  const key = (label: string, tap: () => void, o: { flex?: number; bg?: string; color?: string; size?: string; aria?: string } = {}) => ({
    label,
    tap,
    flex: o.flex ?? 1,
    bg: o.bg ?? 'var(--dockKey)',
    color: o.color ?? 'var(--dockInk)',
    size: o.size ?? '19px',
    aria: o.aria ?? label,
  });
  const ch = (c: string) => key(c, () => a.set((x) => ({ search: (x.search + c).slice(0, 24) })));
  const kbRows = [
    { keys: 'azertyuiop'.split('').map(ch) },
    { keys: 'qsdfghjklm'.split('').map(ch) },
    { keys: [...'wxcvbn'.split('').map(ch), ch("'"), key('⌫', () => a.set((x) => ({ search: x.search.slice(0, -1) })), { flex: 2.2, aria: 'Effacer un caractère' })] },
    {
      keys: [
        key('Fermer', () => a.set({ searchOpen: false, search: '' }), { flex: 1.7, size: '14.5px' }),
        key('espace', () => a.set((x) => ({ search: (x.search + ' ').slice(0, 24) })), { flex: 5, size: '14.5px', color: 'var(--dockInk2)' }),
        key('Effacer', () => a.set({ search: '' }), { flex: 1.7, size: '14.5px', bg: 'var(--accent)', color: 'var(--onAccent)' }),
      ],
    },
  ];
  const ticketLines = tillLines(t, d.catalog, curOrder);
  const lines = ticketLines.map((l) => {
    const exp = u.expanded === l.productId;
    const allSent = l.sent >= l.qty;
    return {
      id: l.productId,
      qty: l.qty,
      name: l.name,
      mods: l.sent && !allSent ? `${l.sent} envoyé${l.sent > 1 ? 's' : ''} · ${l.qty - l.sent} nouveau${l.qty - l.sent > 1 ? 'x' : ''}` : '',
      hasMods: !!l.sent && !allSent,
      note: l.note ? `« ${l.note} »` : '',
      hasNote: !!l.note,
      total: fmt(l.unit * l.qty),
      status: allSent ? `Envoyé ${l.sentAt ? hhmm(new Date(l.sentAt)) : ''}`.trim() : l.sent ? 'Modifié' : 'Nouveau',
      statusColor: allSent ? 'var(--ok)' : 'var(--accentInk)',
      expanded: exp,
      bg: exp ? 'var(--raised)' : 'var(--surface)',
      shadow: exp ? 'var(--shRaised)' : 'none',
      down: (e: React.PointerEvent<HTMLElement>) => a.lineDown(l.productId, e),
      tap: () => a.set((x) => ({ expanded: x.expanded === l.productId ? null : l.productId })),
      inc: (e: MouseEvent) => {
        e.stopPropagation();
        a.bump(l.productId, 1);
      },
      dec: (e: MouseEvent) => {
        e.stopPropagation();
        a.bump(l.productId, -1);
      },
      edit: (e: MouseEvent) => {
        e.stopPropagation();
        a.editLine(l.productId);
      },
      del: (e: MouseEvent) => {
        e.stopPropagation();
        a.removeLine(l.productId);
      },
    };
  });
  const dm = DESIGN_MODE[t.mode];
  const mi = ['surplace', 'emporter', 'comptoir'].indexOf(dm);
  const modes = (
    [
      ['dine_in', 'Sur place'],
      ['takeaway', 'À emporter'],
      ['counter', 'Comptoir'],
    ] as [OrderMode, string][]
  ).map(([id, label]) => ({ id, label, on: id === t.mode, color: id === t.mode ? 'var(--ink)' : 'var(--ink2)', tap: () => a.setMode(id) }));
  const pk = [0, 15, 30, 45][u.pickup] ?? 0;
  const freshStations = [...new Set(ticketLines.filter((l) => l.qty > l.sent && l.stationId).map((l) => d.stations.get(l.stationId!) ?? ''))].filter(Boolean);

  // quick plan (the design's "Plan de salle" over the product grid)
  const zones0 = planSaved.spaces;
  const pz = zones0.some((z) => z.id === u.zone) ? u.zone! : (curTable?.space ?? zones0[0]!.id);
  const zi = Math.max(0, zones0.findIndex((z) => z.id === pz));
  const zones = zones0.map((z) => {
    const free = planSaved.tables.filter((x) => x.space === z.id && !occ.has(x.id)).length;
    return { id: z.id, name: z.name, info: `${free} libres`, on: z.id === pz, color: z.id === pz ? 'var(--ink)' : 'var(--ink2)', tap: () => a.set({ zone: z.id }) };
  });
  const qTables: { n: number; x: number; y: number; w: number; h: number; r: string; bg: string; color: string; sub: string; subColor: string; shadow: string; aria: string; tap: () => void }[] = [];
  const qSeats: { x: number; y: number; w: number; h: number; rot: number; bg: string }[] = [];
  planSaved.tables
    .filter((x) => x.space === pz)
    .forEach((tb) => {
      const o = occ.get(tb.id);
      const mine = t.mode === 'dine_in' && t.tableId === tb.id;
      let bg = 'var(--raised)';
      let color = 'var(--ink)';
      let sub = `${tb.cap} pl.`;
      let subColor = 'var(--ink2)';
      let shadow = 'var(--shTile)';
      let aria = `Table ${tb.n}, libre, ${tb.cap} places`;
      if (mine) {
        bg = 'var(--accent)';
        color = 'var(--onAccent)';
        sub = 'Actuelle';
        subColor = 'var(--onAccent)';
        shadow = '0 14px 30px -14px var(--accent)';
        aria = `Table ${tb.n}, cette commande`;
      } else if (o) {
        bg = 'var(--accentSoft)';
        color = 'var(--accentInk)';
        sub = duration(o.ts, now.getTime());
        subColor = 'var(--accentInk)';
        shadow = 'none';
        aria = `Table ${tb.n}, occupée`;
      }
      qTables.push({ n: tb.n, x: tb.x, y: tb.y, w: tb.w, h: tb.h, r: radius(tb), bg, color, sub, subColor, shadow, aria, tap: () => a.pickTable(tb.id) });
      const sc = mine ? 'var(--accent)' : 'var(--seat)';
      seats(tb).forEach((c) => qSeats.push({ x: tb.x + c.x, y: tb.y + c.y, w: c.w, h: c.h, rot: c.rot, bg: sc }));
    });
  const tdBoxW = Math.max(200, d.mainW - 50);
  const tdK = Math.min(1, tdBoxW / PW, 1.3);

  const order = {
    title: u.searchOpen ? 'Recherche' : cat.name,
    subtitle: u.searchOpen
      ? q
        ? `${list.length} résultat${list.length > 1 ? 's' : ''} pour « ${q} »`
        : 'déjà sur le ticket'
      : `${list.length} produit${list.length > 1 ? 's' : ''}`,
    hint: u.searchOpen ? 'Accents facultatifs' : 'Touchez pour ajouter',
    tiles,
    cols: d.mainW >= 900 ? 5 : d.mainW >= 700 ? 4 : 3,
    rowH: 124,
    gridGap: 12,
    prevent: (e: MouseEvent) => e.preventDefault(),
    noResults: u.searchOpen && !!q && list.length === 0,
    gridPad: u.searchOpen ? 290 : 112,
    cats,
    dockY: u.searchOpen || u.view !== 'order' ? '120px' : '0px',
    dockOp: !u.searchOpen ? 1 : 0,
    dockI: Math.max(0, ac.findIndex((c) => c.id === cat.id)),
    dockN: Math.max(1, ac.length),
    dockSub: 12 + 2 * Math.max(0, ac.length - 1),
    dockRight: '20px',
    kbRows,
    kbY: u.searchOpen ? '0px' : 'calc(100% + 40px)',
    openSearch: () => {
      if (!u.searchOpen) a.set({ searchOpen: true });
    },
    closeSearch: (e?: MouseEvent) => {
      e?.stopPropagation();
      a.set({ searchOpen: false, search: '' });
    },
    searchOpen: u.searchOpen,
    search: u.search,
    hasQuery: !!u.search,
    showPlaceholder: !u.search,
    searchBg: u.searchOpen ? 'var(--raised)' : 'var(--sunken)',
    searchShadow: u.searchOpen ? 'var(--shRaised)' : 'none',
    tdOp: u.tablesOpen ? 1 : 0,
    tdX: u.tablesOpen ? '0px' : '-36px',
    tdPE: u.tablesOpen ? 'auto' : 'none',
    tdK: Math.round(tdK * 1000) / 1000,
    orderNoStr: pad(t.number),
    covers: t.covers,
    coversDec: () => a.setCovers(t.covers - 1),
    coversInc: () => a.setCovers(t.covers + 1),
    closeTables: () => a.set({ tablesOpen: false }),
    zones,
    zoneThumb: `calc(4px + ${zi} * (100% - 8px) / ${zones0.length})`,
    zoneN: zones0.length,
    zoneW: Math.min(640, 157 * zones0.length),
    decor: [] as { x: number; y: number; w: number; h: number; r: string; bg: string; lx: string; ly: string; lt: string; wm: string; label: string }[],
    seats: qSeats,
    tables: qTables,
    lines,
    isEmpty: t.lines.length === 0,
    modes,
    modeThumb: `calc(4px + ${mi} * (100% - 8px) / 3)`,
    isSurplace: t.mode === 'dine_in',
    isEmporter: t.mode === 'takeaway',
    isComptoir: t.mode === 'counter',
    openTables: () => a.set({ tablesOpen: true, zone: curTable?.space ?? u.zone }),
    tableNum: curTable ? String(curTable.n) : '+',
    tableNumBg: curTable ? 'var(--accent)' : 'var(--accentSoft)',
    tableNumColor: curTable ? 'var(--onAccent)' : 'var(--accentInk)',
    tableTitle: curTable ? `Table ${curTable.n}` : 'Choisir une table',
    tableSub: curTable
      ? `${spaceName(curTable.space)} · ${t.covers} couvert${t.covers > 1 ? 's' : ''} · depuis ${hhmm(new Date(t.openedAt))}`
      : 'Requise pour l’envoi en cuisine',
    tableAction: curTable ? 'Changer' : 'Plan',
    custName: t.customerName,
    onCustName: ((e) => a.setCustomer(e.target.value.slice(0, 60))) as Change,
    cyclePickup: () => a.set((x) => ({ pickup: (x.pickup + 1) % 4 })),
    pickupLabel: pk === 0 ? 'Dès que prêt' : hhmm(new Date(now.getTime() + pk * 60000)),
    counterNo: t.number ? String(t.number % 100).padStart(2, '0') : '—',
    clearOrder: a.clearOrder,
    clearOp: t.lines.length ? 1 : 0.4,
    itemsLabel: `${T.items} article${T.items > 1 ? 's' : ''}`,
    taxLabel: 'taxes',
    tva: fmt(T.tva),
    total: fmt(T.total),
    send: a.send,
    sendBg: u.sendFlash ? 'var(--okSoft)' : 'var(--sunken)',
    sendColor: u.sendFlash ? 'var(--ok)' : 'var(--ink)',
    sendOp: u.sendFlash || T.fresh ? 1 : 0.5,
    sendLabel: u.sendFlash ? 'Envoyé' : 'Envoyer',
    sendHasCount: !u.sendFlash && T.fresh > 0,
    sendCount: T.fresh,
    sendSub: u.sendFlash ? 'Bon transmis' : T.fresh ? freshStations.join(' · ') || 'En préparation' : 'Tout est parti',
    openCo: (e?: MouseEvent<HTMLElement>) => a.openCheckout(e?.currentTarget ?? null),
    payOp: t.lines.length ? 1 : 0.45,
  };

  return {
    ...refs,
    ...header,
    ...order,
    ...floorVals(d, u, a, occ, refs),
    ...ordersVals(d, u, a, occ),
    ...menuVals(d, u, a, T.items, T.total),
    ...st,
    toastY: u.toast?.show ? '0px' : '-14px',
    toastOp: u.toast?.show ? 1 : 0,
    toastPE: u.toast?.show ? 'auto' : 'none',
    toastDot: u.toast?.tone === 'ok' ? 'var(--ok)' : 'var(--accent)',
    toastMsg: u.toast?.msg ?? '',
    toastHasAction: !!u.toast?.action,
    toastActionLabel: u.toast?.action?.label ?? '',
    toastAction: () => {
      const f = u.toast?.action?.fn;
      a.set((x) => (x.toast ? { toast: { ...x.toast, show: false } } : null));
      f?.();
    },
    toastPadR: u.toast?.action ? 7 : 20,
    toastLeft: mo || u.view === 'ph' ? '50%' : u.view === 'order' ? 'calc((100% - var(--ov-aside, 380px)) / 2)' : '50%',
  };
}

// ------------------------------------------------------------------ Tables & Salle (floorVals)

function floorVals(d: PosData, u: PosUi, a: PosActions, occOf: Map<string, Occ>, refs: PosRefs) {
  const now = d.now;
  const inF = u.view === 'floor' && !u.menuOpen;
  const edit = u.flMode === 'edit' && !!u.flDraft;
  const L = edit ? u.flDraft! : d.plan;
  const spaces = L.spaces;
  const zone = spaces.some((z) => z.id === u.flZone) ? u.flZone! : spaces[0]!.id;
  const zi = Math.max(0, spaces.findIndex((z) => z.id === zone));
  const box = u.flBox ?? { w: 1318, h: 548 };
  const pk = u.flPick;
  const selT = u.flSel ? (L.tables.find((x) => x.id === u.flSel) ?? null) : null;
  const panel = edit || (!!selT && !pk);
  const Rr = panel ? 414 : 0;
  const B = edit ? 82 : 0;
  const Tp = pk ? 74 : 0;
  const aw = box.w - Rr;
  const ah = box.h - B - Tp;
  const k = Math.max(0.5, Math.min((aw - 36) / PW, (ah - 36) / PH, 1.3));
  const tx = Math.round((aw - PW * k) / 2);
  const ty = Math.round(Tp + (ah - PH * k) / 2);
  const zt = L.tables.filter((x) => x.space === zone);
  const over = new Set<string>();
  if (edit)
    for (let i = 0; i < zt.length; i++)
      for (let j = i + 1; j < zt.length; j++) {
        const p = zt[i]!;
        const q = zt[j]!;
        const m = 18;
        if (p.x < q.x + q.w + m && q.x < p.x + p.w + m && p.y < q.y + q.h + m && q.y < p.y + p.h + m) {
          over.add(p.id);
          over.add(q.id);
        }
      }
  const elig = (x: PlanTable) => (!pk ? true : x.id === pk.from ? true : pk.kind === 'transfer' ? !occOf.get(x.id) : !!occOf.get(x.id));
  const flTables = zt.map((x) => {
    const o = occOf.get(x.id);
    const sel = u.flSel === x.id || (pk && pk.from === x.id);
    const st = o ? (o.bill ? 'bill' : 'occ') : 'free';
    let bg = 'var(--raised)';
    let color = 'var(--ink)';
    let sub = 'var(--ink2)';
    let l1 = `${x.cap} pl.`;
    let l2 = '';
    let sh = 'var(--shTile)';
    let seat = 'var(--seat)';
    let sop = 1;
    let label = 'libre';
    if (!edit) {
      if (st === 'occ' && o) {
        bg = 'var(--accentSoft)';
        color = 'var(--accentInk)';
        sub = 'var(--accentInk)';
        l1 = duration(o.ts, now.getTime());
        l2 = fmt(linesTotal(o.lines));
        sh = 'none';
        seat = 'var(--accent)';
        sop = 0.5;
        label = `occupée depuis ${l1}, ${l2} dinars`;
      } else if (st === 'bill' && o) {
        bg = 'var(--ink)';
        color = 'var(--canvas)';
        sub = 'var(--canvas)';
        l1 = 'Addition';
        l2 = fmt(linesTotal(o.lines));
        sh = '0 12px 24px -14px rgba(20,12,4,0.6)';
        seat = 'var(--ink)';
        sop = 0.45;
        label = `addition demandée, ${l2} dinars`;
      }
    } else if (o) {
      l2 = 'En service';
      sub = 'var(--accentInk)';
    }
    const rings: string[] = [];
    if (sel) rings.push(ring(pk ? 'var(--accent)' : 'var(--ink)'));
    else if (edit && over.has(x.id)) rings.push(ring('var(--danger)'));
    else if (!edit && o?.cur) rings.push(ring('var(--accent)'));
    if (sh !== 'none') rings.push(sh);
    const small = Math.min(x.w, x.h);
    return {
      id: x.id,
      n: x.n,
      x: x.x,
      y: x.y,
      w: x.w,
      h: x.h,
      r: radius(x),
      bg,
      color,
      subColor: sub,
      l1,
      l2,
      has2: !!l2 && small >= 76,
      shadow: rings.length ? rings.join(', ') : 'none',
      s: sel && !edit ? 1.05 : 1,
      fs: Math.round(Math.min(26, Math.max(18, small * 0.25))),
      op: pk && !elig(x) ? 0.3 : 1,
      sel: (sel ? 'true' : 'false') as 'true' | 'false',
      touch: edit ? 'none' : 'manipulation',
      cursor: edit ? 'grab' : 'pointer',
      aria: `Table ${x.n}, ${edit ? `${FSH[x.shape].name.toLowerCase()}, ${x.cap} places` : `${label}, ${x.cap} places`}${o?.cur ? ', commande en caisse' : ''}`,
      seats: seats(x).map((c) => ({ ...c, bg: seat, op: sop })),
      tap: (e?: MouseEvent) => {
        e?.stopPropagation();
        a.flTap(x.id);
      },
      down: (e: React.PointerEvent<HTMLElement>) => a.flDown(x.id, e),
      hasHandle: edit && u.flSel === x.id,
      rz: (e: React.PointerEvent<HTMLElement>) => a.flRzDown(x.id, e),
    };
  });
  const flTabs = spaces.map((z) => {
    const ts = L.tables.filter((x) => x.space === z.id);
    const free = ts.filter((x) => !occOf.get(x.id)).length;
    const on = z.id === zone;
    return {
      id: z.id,
      name: (z.name || '').trim() || 'Sans nom',
      info: edit ? `${ts.length} table${ts.length > 1 ? 's' : ''}` : `${free} libre${free > 1 ? 's' : ''}`,
      on,
      bg: on ? 'var(--raised)' : 'transparent',
      sh: on ? 'var(--shTile)' : 'none',
      color: on ? 'var(--ink)' : 'var(--ink2)',
      tap: () => a.set({ flZone: z.id, flSel: null, flNum: null }),
    };
  });
  const zname = (spaces[zi]?.name ?? '').trim() || 'Sans nom';
  const cst = tillState(d.till);
  const curNo = pad(d.till.number);
  const curTable = d.till.tableId ? (d.plan.tables.find((x) => x.id === d.till.tableId) ?? null) : null;
  const pkFrom = pk ? (L.tables.find((x) => x.id === pk.from) ?? null) : null;

  const dr = {
    aria: '',
    kicker: '',
    title: '',
    hasPill: false,
    pill: '',
    pillBg: '',
    pillColor: '',
    close: () => a.set({ flSel: null, flNum: null }),
    closeAria: 'Fermer',
    closeIcon: 'M6 6l12 12M18 6L6 18',
    svc: !edit,
    ins: edit,
    isRes: false,
    resName: '',
    resInfo: '',
    showCov: false,
    cov: u.flCov,
    covHint: '',
    decOp: 1,
    incOp: 1,
    isOcc: false,
    facts: [] as { k: string; v: string }[],
    items: [] as { qty: number; name: string; total: string; st: string; stColor: string }[],
    hasMore: false,
    more: '',
    total: '',
    bill: false,
    billSub: '',
    billTrack: 'var(--ink3)',
    billKnob: '0px',
    hasNote: false,
    note: '',
    noteBg: 'var(--sunken)',
    noteColor: 'var(--ink2)',
    hasSec: false,
    sec: '',
    secTap: undefined as undefined | (() => void),
    pri: '',
    priTap: undefined as undefined | (() => void),
    priBg: 'var(--accent)',
    priColor: 'var(--onAccent)',
    priSh: '0 12px 26px -14px var(--accent)',
    priIcon: IC.check,
  };
  const blocked = (why: string) =>
    Object.assign(dr, {
      hasNote: true,
      note: why,
      noteBg: 'var(--accentSoft)',
      noteColor: 'var(--accentInk)',
      hasSec: false,
      priBg: 'var(--sunken)',
      priColor: 'var(--ink)',
      priSh: 'none',
      pri: 'Aller à la caisse',
      priIcon: 'M9 6l6 6-6 6',
      priTap: () => a.set({ view: 'order', flSel: null, flPick: null }),
    });
  const otherLbl = d.till.mode === 'takeaway' ? 'à emporter' : 'au comptoir';
  if (!edit && selT) {
    const o = occOf.get(selT.id);
    Object.assign(dr, {
      aria: `Table ${selT.n}`,
      kicker: `${spaces.find((z) => z.id === selT.space)?.name ?? ''} · ${selT.cap} places`,
      title: `Table ${selT.n}`,
      hasPill: true,
      cov: u.flCov,
      decOp: u.flCov > 1 ? 1 : 0.35,
      incOp: u.flCov < MAX_COVERS ? 1 : 0.35,
      covHint: u.flCov > selT.cap ? `Au-delà des ${selT.cap} places prévues` : `${selT.cap} places à cette table`,
    });
    if (o) {
      const act = o.lines;
      const sent = act.filter((l) => l.sent >= l.qty).length;
      Object.assign(dr, {
        pill: o.bill ? 'Addition demandée' : `Occupée · ${duration(o.ts, now.getTime())}`,
        pillBg: o.bill ? 'var(--ink)' : 'var(--accentSoft)',
        pillColor: o.bill ? 'var(--canvas)' : 'var(--accentInk)',
        isOcc: true,
        facts: [
          { k: 'Commande', v: `N° ${pad(o.orderNo)}` },
          { k: 'Ouverte à', v: `${hhmm(new Date(o.ts))} · ${duration(o.ts, now.getTime())}` },
          { k: 'Couverts', v: String(o.covers) },
          { k: 'Serveur', v: o.server || '—' },
        ],
        items: act.slice(0, 5).map((l) => ({ qty: l.qty, name: l.name, total: fmt(l.unit * l.qty), st: l.sent >= l.qty ? 'Envoyé' : 'Nouveau', stColor: l.sent >= l.qty ? 'var(--ok)' : 'var(--accentInk)' })),
        hasMore: act.length > 5,
        more: `+ ${act.length - 5} autre${act.length - 5 > 1 ? 's' : ''} article${act.length - 5 > 1 ? 's' : ''}`,
        total: fmt(linesTotal(act)),
        bill: o.bill,
        billSub: o.bill ? 'Signalée en salle · prête à encaisser' : `${sent} article${sent > 1 ? 's' : ''} envoyé${sent > 1 ? 's' : ''} sur ${act.length}`,
        billTrack: o.bill ? 'var(--accent)' : 'var(--ink3)',
        billKnob: o.bill ? '22px' : '0px',
        pri: o.cur ? 'Ouvrir à la caisse' : 'Reprendre la commande',
        priIcon: 'M9 6l6 6-6 6',
        priTap: () => a.flResume(selT.id),
      });
      if (!act.length && o.cur) Object.assign(dr, { hasMore: true, more: 'Aucun article pour l’instant' });
      if (o.cur) Object.assign(dr, { hasNote: true, note: 'C’est la commande ouverte à la caisse.' });
      else if (cst === 'parkable' && curTable) Object.assign(dr, { hasNote: true, note: `La commande n° ${curNo} restera enregistrée sur la table ${curTable.n}.` });
      else if (cst === 'unassigned') blocked(`La commande n° ${curNo} en cours n’a pas de table. Attribuez-lui une table ou videz-la avant d’en reprendre une autre.`);
      else if (cst === 'other') blocked(`La commande n° ${curNo} ${otherLbl} est en cours. Encaissez-la ou videz-la avant d’en reprendre une autre.`);
    } else {
      Object.assign(dr, { showCov: true, pill: 'Libre', pillBg: 'var(--sunken)', pillColor: 'var(--ink2)', priIcon: 'M12 5v14M5 12h14', pri: 'Nouvelle commande', priTap: () => a.flNew(selT.id) });
      if (cst === 'parkable' && curTable) Object.assign(dr, { hasNote: true, note: `La commande n° ${curNo} restera enregistrée sur la table ${curTable.n}.` });
      else if (cst === 'unassigned')
        Object.assign(dr, { hasNote: true, note: `La commande n° ${curNo} en cours n’a pas encore de table : elle sera installée ici.`, pri: `Installer la n° ${curNo} ici`, priIcon: IC.check });
      else if (cst === 'other') blocked(`La commande n° ${curNo} ${otherLbl} est en cours. Encaissez-la ou videz-la avant d’ouvrir une table.`);
    }
  }
  const ins = {
    isSpace: true,
    isTable: false,
    spName: '',
    onSpName: (() => {}) as Change,
    spRing: 'none',
    spErr: false,
    shapes: [] as { name: string; cap: string; w: number; h: number; r: string; add: () => void }[],
    spLeft: () => {},
    spRight: () => {},
    leftOp: 1,
    rightOp: 1,
    spInfo: '',
    spDel: () => {},
    spDelOp: 1,
    locked: false,
    lockMsg: '',
    num: '',
    onNum: (() => {}) as Change,
    numRing: 'none',
    numHasErr: false,
    numErr: '',
    shI: 0,
    shOpts: [] as { label: string; on: boolean; color: string; tap: () => void }[],
    steps: [] as { label: string; val: string; hint: string; dec: () => void; inc: () => void; decOp: number; incOp: number; decAria: string; incAria: string }[],
    mvU: () => {},
    mvD: () => {},
    mvL: () => {},
    mvR: () => {},
    pos: '',
    rot: () => {},
    rotOp: 1,
    multiSpace: false,
    spOpts: [] as { label: string; on: boolean; bg: string; color: string; ring: string; tap: () => void }[],
    dup: () => {},
    del: () => {},
    delOp: 1,
  };
  if (edit) {
    const sp = spaces[zi]!;
    const zts = L.tables.filter((x) => x.space === sp.id);
    const seatsN = zts.reduce((s, x) => s + x.cap, 0);
    const busyN = zts.filter((x) => occOf.get(x.id)).length;
    if (selT) {
      const F = FSH[selT.shape];
      const mx = maxCap(selT);
      const used = !!occOf.get(selT.id);
      const nr = u.flNum && u.flNum.id === selT.id ? u.flNum : null;
      const shIds: PlanTable['shape'][] = ['round', 'square', 'rect'];
      Object.assign(dr, {
        aria: `Configuration de la table ${selT.n}`,
        kicker: `Configuration · ${zname}`,
        title: `Table ${nr ? nr.v || '—' : selT.n}`,
        hasPill: false,
        close: () => a.set({ flSel: null, flNum: null }),
        closeAria: 'Retour à l’espace',
        closeIcon: 'M15 6l-6 6 6 6',
      });
      const stp = (label: string, val: string, hint: string, dec: () => void, inc: () => void, dOk: boolean, iOk: boolean, a1: string, a2: string) => ({
        label,
        val,
        hint,
        dec,
        inc,
        decOp: dOk ? 1 : 0.3,
        incOp: iOk ? 1 : 0.3,
        decAria: a1,
        incAria: a2,
      });
      const steps = [
        stp(
          'Places',
          String(selT.cap),
          selT.cap >= mx ? 'Agrandissez la table pour plus de places' : `Jusqu’à ${mx} à cette taille`,
          () => a.flEditT(selT.id, (x) => ({ ...x, cap: Math.max(1, x.cap - 1) })),
          () => (selT.cap >= mx ? a.toast('Agrandissez la table pour ajouter des places') : a.flEditT(selT.id, (x) => ({ ...x, cap: x.cap + 1 }))),
          selT.cap > 1,
          selT.cap < mx,
          'Une place de moins',
          'Une place de plus',
        ),
      ];
      if (selT.shape === 'rect') {
        steps.push(stp('Longueur', String(selT.w), 'Pas de 20', () => a.flResize(selT.id, -20, 0), () => a.flResize(selT.id, 20, 0), selT.w > F.min, selT.w < F.max, 'Réduire la longueur', 'Augmenter la longueur'));
        steps.push(stp('Largeur', String(selT.h), 'Pas de 20', () => a.flResize(selT.id, 0, -20), () => a.flResize(selT.id, 0, 20), selT.h > F.min, selT.h < F.max, 'Réduire la largeur', 'Augmenter la largeur'));
      } else
        steps.push(
          stp('Taille', String(selT.w), selT.shape === 'round' ? 'Diamètre · pas de 20' : 'Côté · pas de 20', () => a.flResize(selT.id, -20, 0), () => a.flResize(selT.id, 20, 0), selT.w > F.min, selT.w < F.max, 'Réduire', 'Agrandir'),
        );
      Object.assign(ins, {
        isSpace: false,
        isTable: true,
        locked: used,
        lockMsg: 'Commande en cours · la table peut être déplacée ou redimensionnée, mais pas supprimée.',
        num: nr ? nr.v : String(selT.n),
        onNum: ((e) => a.flNumChange(selT.id, e.target.value)) as Change,
        numRing: nr ? 'inset 0 0 0 2px var(--danger)' : 'none',
        numHasErr: !!nr,
        numErr: nr ? nr.err : '',
        shI: shIds.indexOf(selT.shape),
        shOpts: shIds.map((id) => ({ label: { round: 'Ronde', square: 'Carrée', rect: 'Rectangle' }[id], on: id === selT.shape, color: id === selT.shape ? 'var(--ink)' : 'var(--ink2)', tap: () => a.flSetShape(selT.id, id) })),
        steps,
        mvU: () => a.flNudge(selT.id, 0, -20),
        mvD: () => a.flNudge(selT.id, 0, 20),
        mvL: () => a.flNudge(selT.id, -20, 0),
        mvR: () => a.flNudge(selT.id, 20, 0),
        pos: `Position ${selT.x} · ${selT.y}${over.has(selT.id) ? ' · chevauche une table' : ''}`,
        rot: () => a.flRotate(selT.id),
        rotOp: selT.shape === 'rect' ? 1 : 0.4,
        multiSpace: spaces.length > 1,
        spOpts: spaces.map((z) => {
          const on = z.id === selT.space;
          return { label: z.name || 'Sans nom', on, bg: on ? 'var(--accentSoft)' : 'var(--sunken)', color: on ? 'var(--accentInk)' : 'var(--ink)', ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none', tap: () => a.flMoveSpace(selT.id, z.id) };
        }),
        dup: () => a.flDup(selT.id),
        del: () => a.flDel(selT.id),
        delOp: used ? 0.45 : 1,
      });
    } else {
      Object.assign(dr, { aria: `Espace ${zname}`, kicker: 'Configuration · espace', title: zname, hasPill: false, close: () => a.flExitEdit(), closeAria: 'Terminer la configuration' });
      Object.assign(ins, {
        spName: sp.name,
        onSpName: ((e) => a.flSpaceName(sp.id, e.target.value.slice(0, 24))) as Change,
        spErr: !String(sp.name || '').trim(),
        spRing: !String(sp.name || '').trim() ? 'inset 0 0 0 2px var(--danger)' : 'none',
        shapes: (['round', 'square', 'rect'] as const).map((id) => {
          const F = FSH[id];
          return { name: F.name, cap: `${F.cap} places`, w: Math.round(F.w * 0.36), h: Math.round(F.h * 0.36), r: id === 'round' ? '50%' : '9px', add: () => a.flAddTable(id) };
        }),
        spLeft: () => a.flSpaceMove(-1),
        spRight: () => a.flSpaceMove(1),
        leftOp: zi > 0 ? 1 : 0.35,
        rightOp: zi < spaces.length - 1 ? 1 : 0.35,
        spInfo: `${zts.length} table${zts.length > 1 ? 's' : ''} · ${seatsN} places${busyN ? ` · ${busyN} en service` : ''}. Glissez une table pour la déplacer, la poignée pour la redimensionner.`,
        spDel: () => a.flSpaceDel(),
        spDelOp: busyN || spaces.length < 2 ? 0.45 : 1,
      });
    }
  }
  const dOpen = inF && panel;
  const fl = {
    R: Rr,
    k: Math.round(k * 1000) / 1000,
    tx,
    ty,
    gridOp: edit ? 0.55 : 0,
    empty: !zt.length,
    emptyTitle: 'Espace vide',
    emptySub: edit ? 'Ajoutez une table depuis le panneau de droite.' : 'Aucune table dans cet espace pour l’instant.',
    pickY: pk ? '0px' : '-90px',
    pickOp: pk ? 1 : 0,
    pickPE: pk ? 'auto' : 'none',
    pickIcon: pk?.kind === 'merge' ? 'M6 4.5v4a4 4 0 0 0 4 4h4a4 4 0 0 1 4 4v3M18 4.5v4a4 4 0 0 1-4 4' : 'M4 8h13M13.5 4.5L17 8l-3.5 3.5M20 16H7M10.5 12.5L7 16l3.5 3.5',
    pickTitle: pk ? (pk.kind === 'merge' ? `Fusionner la table ${pkFrom?.n ?? ''}` : `Transférer la table ${pkFrom?.n ?? ''}`) : '',
    pickSub: pk ? (pk.kind === 'merge' ? 'Touchez la table occupée qui reçoit la commande' : 'Touchez une table libre, dans n’importe quel espace') : '',
    drX: dOpen ? '0px' : '440px',
    drOp: dOpen ? 1 : 0,
    drVis: dOpen ? 'visible' : 'hidden',
    drPE: dOpen ? 'auto' : 'none',
    drTrans: dOpen
      ? 'transform 460ms cubic-bezier(.2,.9,.22,1), opacity 260ms ease, visibility 0s linear 0s'
      : 'transform 320ms cubic-bezier(.4,0,.2,1), opacity 240ms ease, visibility 0s linear 320ms',
  };
  const n = edit ? planDiff(d.plan, u.flDraft!) : 0;
  const hint = over.size ? `${over.size} tables se chevauchent dans ${zname}` : 'Glissez les tables · grille de 20 · les flèches du clavier déplacent la sélection';
  const fb = {
    y: edit && inF ? '0px' : '110px',
    op: edit && inF ? 1 : 0,
    pe: edit && inF ? 'auto' : 'none',
    idle: edit && !n && !u.flSaved && !u.flLeave,
    dirty: edit && n > 0 && !u.flLeave,
    leave: edit && n > 0 && u.flLeave,
    saved: edit && !n && u.flSaved && !u.flLeave,
    msg: `${n} modification${n > 1 ? 's' : ''} non enregistrée${n > 1 ? 's' : ''}`,
    hint,
  };
  const cf = {
    pe: 'none',
    vis: 'hidden',
    scrim: 0,
    kicker: '',
    kColor: 'var(--ink2)',
    title: '',
    hasCards: false,
    aK: '',
    aT: '',
    aS: '',
    bK: '',
    bT: '',
    bS: '',
    icon: 'M5 12h14M13 6l6 6-6 6',
    body: '',
    hasWarn: false,
    warn: '',
    ok: '',
    okBg: 'var(--accent)',
    okColor: 'var(--onAccent)',
  };
  const c = u.flConfirm;
  if (c && inF) {
    Object.assign(cf, { pe: 'auto', vis: 'visible', scrim: 1 });
    if (c.kind === 'delSpace') {
      const D = u.flDraft ?? L;
      const sp = D.spaces.find((z) => z.id === c.space) ?? { name: '' };
      const nT = D.tables.filter((x) => x.space === c.space).length;
      Object.assign(cf, {
        kicker: 'Suppression',
        kColor: 'var(--dangerInk)',
        title: `Supprimer l’espace « ${sp.name} » ?`,
        body: nT
          ? `Ses ${nT} table${nT > 1 ? 's' : ''} seront retirées du plan. Aucune n’a de commande en cours. Rien n’est définitif avant l’enregistrement du plan.`
          : 'Cet espace est vide. Rien n’est définitif avant l’enregistrement du plan.',
        ok: 'Supprimer l’espace',
        okBg: 'var(--dangerSoft)',
        okColor: 'var(--dangerInk)',
      });
    } else {
      const A = L.tables.find((x) => x.id === c.from);
      const Bt = L.tables.find((x) => x.id === c.to);
      const oa = c.from ? occOf.get(c.from) : undefined;
      const ob = c.to ? occOf.get(c.to) : undefined;
      if (A && Bt && oa) {
        const ta = linesTotal(oa.lines);
        const items = oa.lines.reduce((s, l) => s + l.qty, 0);
        const zn = (x: PlanTable) => spaces.find((z) => z.id === x.space)?.name ?? '';
        Object.assign(cf, { hasCards: true, aK: zn(A), aT: `Table ${A.n}`, aS: `N° ${pad(oa.orderNo)} · ${fmt(ta)} DT · ${oa.covers} couv.` });
        if (c.kind === 'transfer') {
          Object.assign(cf, {
            kicker: 'Transfert',
            title: `Transférer la table ${A.n} vers la table ${Bt.n} ?`,
            bK: zn(Bt),
            bT: `Table ${Bt.n}`,
            bS: `Libre · ${Bt.cap} places`,
            body: `La commande n° ${pad(oa.orderNo)}, ses ${items} article${items > 1 ? 's' : ''} et les bons déjà envoyés suivent la table. La table ${A.n} sera libérée.`,
            ok: 'Confirmer le transfert',
          });
          if (oa.covers > Bt.cap) Object.assign(cf, { hasWarn: true, warn: `La table ${Bt.n} compte ${Bt.cap} places pour ${oa.covers} couverts.` });
        } else if (ob) {
          const tb = linesTotal(ob.lines);
          Object.assign(cf, {
            kicker: 'Fusion',
            title: `Fusionner la table ${A.n} dans la table ${Bt.n} ?`,
            icon: 'M12 5v14M5 12h14',
            bK: zn(Bt),
            bT: `Table ${Bt.n}`,
            bS: `N° ${pad(ob.orderNo)} · ${fmt(tb)} DT · ${ob.covers} couv.`,
            body: `Les articles de la table ${A.n} rejoignent la commande n° ${pad(ob.orderNo)} : ${fmt(ta + tb)} DT pour ${oa.covers + ob.covers} couverts. La table ${A.n} sera libérée. Cette action ne peut pas être annulée.`,
            ok: 'Confirmer la fusion',
          });
        }
      }
    }
  }
  return {
    flOp: inF ? 1 : 0,
    flX: inF ? '0px' : '28px',
    flPE: inF ? 'auto' : 'none',
    flVis: inF ? 'visible' : 'hidden',
    flTrans: inF
      ? 'opacity 260ms ease, transform 400ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 0s'
      : 'opacity 220ms ease, transform 340ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 340ms',
    flSub: edit ? 'Configuration du plan · invisible en salle avant enregistrement' : `${period(now)} · ${d.branchName || d.termName}`,
    flModeThumb: edit ? 'calc(4px + (100% - 8px) / 2)' : '4px',
    flIsSvc: !edit,
    flIsEdit: edit,
    flSvcColor: edit ? 'var(--ink2)' : 'var(--ink)',
    flEditColor: edit ? 'var(--ink)' : 'var(--ink2)',
    flEditLocked: !d.canEditFloor,
    flToService: () => {
      if (u.flMode !== 'service') a.flExitEdit();
    },
    flToEdit: a.flToEdit,
    flAddSpace: a.flAddSpace,
    flTabs,
    flDecor: [] as { x: number; y: number; w: number; h: number; r: string; bg: string; lx: string; ly: string; lt: string; wm: string; label: string }[],
    flTables,
    flCanvasTap: () => {
      if (u.flPick) return;
      if (u.flSel) a.set({ flSel: null, flNum: null });
    },
    fl,
    fb,
    dr,
    ins,
    cf,
    flPickCancel: () => a.set((x) => ({ flPick: null, flSel: x.flPick ? x.flPick.from : null })),
    flDone: () => a.flExitEdit(),
    flCancelDraft: a.flCancelDraft,
    flSave: () => a.flSave(),
    flStay: () => a.set({ flLeave: false }),
    flDiscardLeave: a.flDiscardLeave,
    flSaveLeave: a.flSaveLeave,
    flCovDec: () => a.set((x) => ({ flCov: Math.max(1, x.flCov - 1) })),
    flCovInc: () => a.set((x) => ({ flCov: Math.min(MAX_COVERS, x.flCov + 1) })),
    flBillTog: a.flBill,
    flStartTransfer: () => a.flStartPick('transfer'),
    flStartMerge: () => a.flStartPick('merge'),
    flConfirmNo: () => a.set({ flConfirm: null }),
    flConfirmYes: a.flConfirmYes,
    flRef: refs.flRef,
  };
}

// ------------------------------------------------------------------ Commandes & Historique (ordersVals)

/** A row of the orders screen: a gateway order, or this till's ticket before its first save. */
export interface OdOrder {
  key: string;
  o: SharedOrder | null;
  no: number | null;
  ts: string;
  mode: OrderMode;
  table: number | null;
  space: string;
  cust: string;
  server: string;
  covers: number;
  lines: Occ['lines'];
  total: number;
  status: 'open' | 'prep' | 'done' | 'cancel';
  open: boolean;
  cur: boolean;
  bill: boolean;
  unsent: number;
}

export function odAll(d: PosData): OdOrder[] {
  const t = d.till;
  const out: OdOrder[] = [];
  const tableN = (id: string | null | undefined) => (id ? (d.plan.tables.find((x) => x.id === id) ?? null) : null);
  const push = (o: SharedOrder | null, cur: boolean) => {
    const lines = cur ? tillLines(t, d.catalog, o) : orderLines(o!);
    const mode = cur ? t.mode : (o!.mode ?? 'counter');
    const tb = tableN(cur ? (t.mode === 'dine_in' ? t.tableId : null) : o!.tableId);
    const unsent = lines.reduce((s, l) => s + Math.max(0, l.qty - l.sent), 0);
    const anySent = lines.some((l) => l.sent > 0);
    out.push({
      key: o ? o.id : 'cur',
      o,
      no: cur ? t.number : o!.number,
      ts: cur ? t.openedAt : o!.createdAt,
      mode,
      table: tb?.n ?? (o?.tableNumber ?? null),
      space: tb ? (d.plan.spaces.find((s) => s.id === tb.space)?.name ?? '') : (o?.spaceName ?? ''),
      cust: cur ? t.customerName : (o!.customerName ?? ''),
      server: o ? serverOf(o) : first(d.operator?.name ?? ''),
      covers: cur ? t.covers : (o!.covers ?? 1),
      lines,
      total: linesTotal(lines),
      status: anySent ? 'prep' : 'open',
      open: true,
      cur,
      bill: !!o?.billRequestedAt,
      unsent,
    });
  };
  if (!t.orderId && t.lines.length) push(null, true);
  for (const o of d.orders) if (isActive(o)) push(o, o.id === t.orderId);
  const closed = (h: SharedOrder, status: 'done' | 'cancel') => {
    const o = d.orders.find((x) => x.id === h.id) ?? h; // the live copy when the gateway still pushes it
    const lines = orderLines(o);
    out.push({
      key: o.id,
      o,
      no: o.number,
      ts: o.createdAt,
      mode: o.mode ?? 'counter',
      table: o.tableNumber ?? null,
      space: o.spaceName ?? '',
      cust: o.customerName ?? '',
      server: serverOf(o),
      covers: o.covers ?? 1,
      lines,
      total: status === 'done' ? (o.netMinor ?? o.totalMinor) : o.totalMinor,
      status,
      open: false,
      cur: false,
      bill: false,
      unsent: 0,
    });
  };
  const seen = new Set(out.map((x) => x.key));
  for (const o of d.history.paid) if (!seen.has(o.id)) closed(o, 'done');
  for (const o of d.history.cancelled) if (!seen.has(o.id)) closed(o, 'cancel');
  return out;
}

/** Phase 2.4D: the order's preparation step, the least advanced of its stations (cancelled tickets aside). */
export function prepOf(o: SharedOrder | null): PrepStatus | null {
  const st = (o?.prep ?? []).filter((p) => p.status !== 'cancelled');
  if (!st.length) return null;
  return st.reduce((a, p) => (PREP_RANK[p.status] < PREP_RANK[a] ? p.status : a), 'served' as PrepStatus);
}
const PREP_RANK: Record<PrepStatus, number> = { todo: 0, preparing: 1, ready: 2, served: 3, cancelled: 4 };
const PREP_ST: Record<PrepStatus, [string, string, string]> = {
  todo: ['À préparer', 'var(--sunken)', 'var(--ink)'],
  preparing: ['En préparation', 'var(--accentSoft)', 'var(--accentInk)'],
  ready: ['Prête', 'var(--okSoft)', 'var(--ok)'],
  served: ['Servie', 'var(--sunken)', 'var(--ink2)'],
  cancelled: ['Annulée', 'var(--dangerSoft)', 'var(--dangerInk)'],
};

function odStatus(o: OdOrder): [string, string, string] {
  if (o.status === 'cancel') return ['Annulée', 'var(--dangerSoft)', 'var(--dangerInk)'];
  if (o.status === 'done') return ['Terminée', 'var(--okSoft)', 'var(--ok)'];
  if (o.status === 'prep') return prepOf(o.o) === 'ready' ? ['Prête à servir', 'var(--okSoft)', 'var(--ok)'] : ['En préparation', 'var(--sunken)', 'var(--ink)'];
  return ['En cours', 'var(--accentSoft)', 'var(--accentInk)'];
}
function odPay(o: OdOrder): [string, string] {
  if (o.status === 'cancel') return ['Non facturée', 'var(--ink2)'];
  const methods = [...new Set((o.o?.payments ?? []).map((p) => p.method))];
  if (o.status === 'done') return [`Payée · ${methods.length > 1 ? 'Paiement mixte' : (METHOD_NAMES[methods[0] ?? 'cash'] ?? 'Espèces')}`, 'var(--ok)'];
  const paid = o.o?.paidMinor ?? 0;
  if (paid) return [`Partiellement payée · ${fmt(paid)} DT`, 'var(--accentInk)'];
  return o.bill ? ['Addition demandée', 'var(--ink)'] : ['Non payée', 'var(--ink2)'];
}
export function odMatch(o: OdOrder, q: string): boolean {
  const n = norm(q).trim();
  if (!n) return true;
  const hay = norm([pad(o.no), String(o.no ?? ''), o.table ? `table ${o.table}` : '', orderContext({ mode: o.mode, tableNumber: o.table }), o.cust, o.server, o.space, ...o.lines.map((l) => l.name)].join(' '));
  return n.split(/\s+/).every((w) => hay.includes(w) || (/^\d+$/.test(w) && (String(o.no ?? '').endsWith(w) || String(o.table) === w)));
}

function ordersVals(d: PosData, u: PosUi, a: PosActions, _occ: Map<string, Occ>) {
  const now = d.now;
  const inO = u.view === 'orders' && !u.menuOpen;
  const all = odAll(d);
  const q = u.odQ;
  const dOk = (o: OdOrder) => {
    const x = dayDiff(o.ts, now);
    return u.odDate === 'all' || (u.odDate === 'today' ? x === 0 : u.odDate === 'yesterday' ? x === 1 : x < 7);
  };
  const base = all.filter((o) => (o.open || dOk(o)) && (u.odEmp === 'all' || o.server === u.odEmp) && (u.odType === 'all' || o.mode === u.odType) && odMatch(o, q));
  const byTab = (id: OdTab) => base.filter((o) => (id === 'open' ? o.open && o.status === 'open' : id === 'prep' ? o.open && o.status === 'prep' : id === 'done' ? o.status === 'done' : o.status === 'cancel'));
  const tabI = Math.max(0, ODTABS.findIndex((x) => x[0] === u.odTab));
  const odTabs = ODTABS.map(([id, name], i) => {
    const n = byTab(id).length;
    const on = i === tabI;
    return {
      id,
      name,
      n: id === 'done' || id === 'cancel' ? (d.history.more && n >= 100 ? `${n}+` : n) : n,
      on,
      color: on ? 'var(--ink)' : 'var(--ink2)',
      cBg: on ? (id === 'cancel' ? 'var(--dangerSoft)' : 'var(--accentSoft)') : 'var(--canvas)',
      cColor: on ? (id === 'cancel' ? 'var(--dangerInk)' : 'var(--accentInk)') : 'var(--ink2)',
      tap: () => a.set({ odTab: id, odPop: null }),
    };
  });
  const list = byTab(ODTABS[tabI]![0]).sort((x, y) => Date.parse(y.ts) - Date.parse(x.ts));
  const odRows = list.map((o) => {
    const [st, stBg, stColor] = odStatus(o);
    const [pay, payColor] = odPay(o);
    const items = o.lines.reduce((s, l) => s + l.qty, 0);
    const emp = o.server || '—';
    const isT = o.mode === 'dine_in' && !!o.table;
    const ctxSub = isT
      ? `${o.space ? o.space + ' · ' : ''}${items} article${items > 1 ? 's' : ''} · ${o.covers} couv.`
      : `${o.cust ? o.cust + ' · ' : ''}${items} article${items > 1 ? 's' : ''}`;
    const ctx = orderContext({ mode: o.mode, tableNumber: o.table });
    return {
      key: o.key,
      no: pad(o.no),
      when: when(o.ts, now) + (o.open ? ` · ${duration(o.ts, now.getTime())}` : ''),
      ctx: ctx + (o.cur ? ' · en caisse' : ''),
      ctxSub,
      isTable: isT,
      noTable: !isT,
      tableN: o.table ?? '',
      icon: ODIC[o.mode] ?? ODIC.counter!,
      tagBg: o.open ? 'var(--accentSoft)' : 'var(--sunken)',
      tagColor: o.open ? 'var(--accentInk)' : 'var(--ink)',
      init: initials(emp),
      emp,
      st,
      stBg,
      stColor,
      pay,
      payColor,
      total: fmt(o.total),
      strike: o.status === 'cancel' ? 'line-through' : 'none',
      totColor: o.status === 'cancel' ? 'var(--ink2)' : 'var(--ink)',
      bg: u.odSel === o.key && u.odDrOpen ? 'var(--raised)' : 'transparent',
      aria: `Commande ${pad(o.no)}, ${ctx}, ${st}, ${fmt(o.total)} dinars`,
      open: () => a.odOpen(o.key),
    };
  });
  const emps = [...new Set(all.map((o) => o.server).filter(Boolean))].sort();
  const chip = (id: 'date' | 'emp' | 'type', label: string, on: boolean, opts: [string, string][], cur: string, set: (v: string) => Partial<PosUi>) => ({
    id,
    label,
    on,
    open: u.odPop === id,
    rot: u.odPop === id ? '180deg' : '0deg',
    bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
    color: on ? 'var(--accentInk)' : 'var(--ink)',
    ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
    tap: () => a.set((x) => ({ odPop: x.odPop === id ? null : id })),
    opts: opts.map(([v, l]) => ({
      label: l,
      on: v === cur,
      ck: v === cur ? 1 : 0,
      fw: v === cur ? 600 : 500,
      bg: v === cur ? 'var(--sunken)' : 'transparent',
      tap: () => a.set({ ...set(v), odPop: null }),
    })),
  });
  const DT: [OdDate, string][] = [
    ['today', 'Aujourd’hui'],
    ['yesterday', 'Hier'],
    ['week', '7 derniers jours'],
    ['all', 'Toutes les dates'],
  ];
  const TY: [string, string][] = [
    ['all', 'Tous les types'],
    ['dine_in', 'Sur place'],
    ['takeaway', 'À emporter'],
    ['counter', 'Comptoir'],
  ];
  const odChips = [
    chip('date', DT.find((x) => x[0] === u.odDate)![1], u.odDate !== 'today', DT, u.odDate, (v) => ({ odDate: v as OdDate })),
    chip('emp', u.odEmp === 'all' ? 'Tous les employés' : u.odEmp, u.odEmp !== 'all', [['all', 'Tous les employés'], ...emps.map((e): [string, string] => [e, e])], u.odEmp, (v) => ({ odEmp: v })),
    chip('type', TY.find((x) => x[0] === u.odType)![1], u.odType !== 'all', TY, u.odType, (v) => ({ odType: v as PosUi['odType'] })),
  ];
  const anyF = u.odDate !== 'today' || u.odEmp !== 'all' || u.odType !== 'all' || !!q.trim();
  const empT = { open: 'Aucune commande en cours', prep: 'Rien en préparation', done: 'Aucune commande terminée', cancel: 'Aucune annulation' }[ODTABS[tabI]![0]];

  const o = u.odSel ? (all.find((x) => x.key === u.odSel) ?? null) : null;
  const t = d.till;
  const blockedWhy = (x: OdOrder): string | null => {
    if (x.cur) return null;
    const cst = tillState(t);
    if (cst === 'unassigned') return `La commande n° ${pad(t.number)} ouverte à la caisse n’a pas de table. Attribuez-lui une table ou videz-la avant de reprendre celle-ci.`;
    if (cst === 'other' && !(x.mode !== 'dine_in')) return `La commande n° ${pad(t.number)} ${t.mode === 'takeaway' ? 'à emporter' : 'au comptoir'} est ouverte à la caisse. Encaissez-la ou videz-la d’abord.`;
    if (cst === 'other') return `La commande n° ${pad(t.number)} ${t.mode === 'takeaway' ? 'à emporter' : 'au comptoir'} est ouverte à la caisse. Encaissez-la ou videz-la d’abord.`;
    return null;
  };
  const od = {
    kicker: '',
    title: '',
    st: '',
    stBg: 'var(--sunken)',
    stColor: 'var(--ink)',
    pay: '',
    payColor: 'var(--ink2)',
    facts: [] as { k: string; v: string }[],
    hasNote: false,
    note: '',
    noteBg: 'var(--sunken)',
    noteColor: 'var(--ink2)',
    noteIcon: '',
    lines: [] as { qty: number; name: string; mods: string; hasMods: boolean; unit: string; total: string; hasSt: boolean; st: string; stColor: string }[],
    sub: '',
    hasDisc: false,
    discLabel: '',
    disc: '',
    total: '',
    strike: 'none',
    taxLabel: 'taxes',
    tax: fmt(0),
    hasPrep: false,
    prep: [] as { name: string; d1: string; d2: string; sub: string; st: string; bg: string; color: string; sep: string }[],
    canSend: false,
    sendLabel: '',
    canStep: false,
    stepLabel: '',
    events: [] as { time: string; label: string; sub: string; hasSub: boolean; dot: string; lineOp: number }[],
    canCancel: false,
    canRefund: false,
    prevLabel: 'Aperçu',
    prevFlex: 'none',
    isOpen: false,
    isDone: false,
    payOp: 1,
    resOp: 1,
    resLabel: 'Reprendre',
  };
  if (o) {
    const [st, stBg, stColor] = odStatus(o);
    const [pay, payColor] = odPay(o);
    const mode = MODE_LABEL[o.mode];
    const x = o.o;
    const facts = [
      { k: 'Table / type', v: o.mode === 'dine_in' ? (o.table ? `Table ${o.table}${o.space ? ' · ' + o.space : ''}` : 'Sur place') : `${mode}${o.cust ? ' · ' + o.cust : ''}` },
      { k: 'Ouverte', v: `${when(o.ts, now)}${o.open ? ' · ' + duration(o.ts, now.getTime()) : ''}` },
      { k: 'Employé', v: o.server || '—' },
      { k: 'Couverts', v: String(o.covers || 1) },
    ];
    if (!o.open && x) {
      const closedAt = o.status === 'done' ? (x.paidAt ?? x.updatedAt) : (x.cancelledAt ?? x.updatedAt);
      const methods = [...new Set((x.payments ?? []).map((p) => p.method))];
      facts.push(
        { k: o.status === 'done' ? 'Clôturée' : 'Annulée', v: when(closedAt, now) },
        {
          k: o.status === 'done' ? 'Paiement' : 'Validée par',
          v: o.status === 'done' ? (methods.length > 1 ? 'Paiement mixte' : (METHOD_NAMES[methods[0] ?? 'cash'] ?? '—')) : first(x.cancelApprovedByName ?? x.cancelledByOperatorName ?? '') || '—',
        },
      );
    }
    const evs: { t: string; l: string; sub: string }[] = [{ t: o.ts, l: 'Commande ouverte', sub: o.server }];
    if (x) {
      if (x.submittedAt) evs.push({ t: x.submittedAt, l: 'Envoyée en préparation', sub: x.rounds && x.rounds > 1 ? `${x.rounds} envois` : '' });
      if (x.lastSentAt && x.lastSentAt !== x.submittedAt && (x.rounds ?? 0) > 1) evs.push({ t: x.lastSentAt, l: `Suite n° ${x.rounds} envoyée`, sub: '' });
      if (x.billRequestedAt) evs.push({ t: x.billRequestedAt, l: 'Addition demandée', sub: '' });
      const allReady = (x.prep ?? []).filter((p) => p.status !== 'cancelled');
      const readyAt = allReady.length && allReady.every((p) => p.readyAt) ? allReady.map((p) => p.readyAt!).sort().pop()! : null;
      const servedAt = allReady.length && allReady.every((p) => p.servedAt) ? allReady.map((p) => p.servedAt!).sort().pop()! : null;
      if (readyAt) evs.push({ t: readyAt, l: 'Préparation prête', sub: '' });
      if (servedAt) evs.push({ t: servedAt, l: 'Commande servie', sub: '' });
      if (x.discount)
        evs.push({ t: x.discount.at, l: `Remise · ${x.discount.reason}`, sub: `${fmt(x.discount.amountMinor)} DT${x.discount.approvedByName ? ` · validée par ${first(x.discount.approvedByName)}` : ''}` });
      for (const r of x.refunds ?? [])
        evs.push({ t: r.at, l: `Remboursement · ${METHOD_NAMES[r.method] ?? r.method}`, sub: `${fmt(r.amountMinor)} DT · ${r.reason}${r.approvedByName ? ` · validé par ${first(r.approvedByName)}` : ''}` });
      for (const p of x.payments ?? []) evs.push({ t: p.at, l: `Encaissée · ${METHOD_NAMES[p.method] ?? p.method}`, sub: `${fmt(p.amountMinor)} DT${p.operatorName ? ' · ' + first(p.operatorName) : ''}` });
      if (x.cancelledAt)
        evs.push({ t: x.cancelledAt, l: 'Commande annulée', sub: `${x.cancelReason ?? ''}${x.cancelApprovedByName ? ` · validé par ${first(x.cancelApprovedByName)}` : ''}` });
    }
    evs.sort((p, q2) => Date.parse(p.t) - Date.parse(q2.t));
    const disc = x?.discountMinor ?? 0;
    Object.assign(od, {
      kicker: `Commande · ${mode}`,
      title: `N° ${pad(o.no)}`,
      st,
      stBg,
      stColor,
      pay,
      payColor,
      facts,
      lines: o.lines.map((l) => ({
        qty: l.qty,
        name: l.name,
        mods: o.open && l.sent && l.sent < l.qty ? `${l.sent} envoyé${l.sent > 1 ? 's' : ''}` : '',
        hasMods: o.open && !!l.sent && l.sent < l.qty,
        unit: fmt(l.unit),
        total: fmt(l.unit * l.qty),
        hasSt: o.open,
        st: l.sent >= l.qty ? `Envoyé ${l.sentAt ? hhmm(new Date(l.sentAt)) : ''}`.trim() : 'Non envoyé',
        stColor: l.sent >= l.qty ? 'var(--ok)' : 'var(--accentInk)',
      })),
      sub: fmt(linesTotal(o.lines)),
      hasDisc: !!disc,
      discLabel: x?.discount?.reason ? `Remise · ${x.discount.reason}` : 'Remise',
      disc: fmt(disc),
      total: fmt(o.total),
      strike: o.status === 'cancel' ? 'line-through' : 'none',
      events: evs.map((e, i) => ({
        time: hhmm(new Date(e.t)),
        label: e.l,
        sub: e.sub,
        hasSub: !!e.sub,
        dot: i === evs.length - 1 ? (o.status === 'cancel' ? 'var(--danger)' : o.status === 'done' ? 'var(--ok)' : 'var(--accent)') : 'var(--ink3)',
        lineOp: i === evs.length - 1 ? 0 : 1,
      })),
      isOpen: o.open,
      isDone: !o.open,
      canCancel: o.open && !!x && !(x.paidMinor ?? 0),
      canRefund: o.status === 'done' && !!x && (x.netMinor ?? x.totalMinor) - (x.refundedMinor ?? 0) > 0,
      prevLabel: o.open ? 'Addition' : 'Aperçu du reçu',
      prevFlex: o.open ? 'none' : '1',
    });
    if (o.open) {
      const dests = new Map<string, { n: number; at: string | null }>();
      for (const l of o.lines) {
        if (!l.sent) continue;
        const k = l.stationId ?? '';
        const v = dests.get(k) ?? { n: 0, at: l.sentAt };
        v.n += l.sent;
        if (l.sentAt && (!v.at || l.sentAt < v.at)) v.at = l.sentAt;
        dests.set(k, v);
      }
      const stp = new Map((x?.prep ?? []).map((p) => [p.stationId, p]));
      const prep = [...dests.entries()].map(([k, v], i) => {
        const name = k ? (d.stations.get(k) ?? 'Préparation') : 'Sans bon';
        const ic = destIcon(name);
        const ps = stp.get(k);
        const [st, bg, color] = ps ? PREP_ST[ps.status] : ['Envoyé', 'var(--accentSoft)', 'var(--accentInk)'];
        return {
          name,
          d1: ic.d1,
          d2: ic.d2,
          sub: `${v.n} article${v.n > 1 ? 's' : ''} · envoyé à ${v.at ? hhmm(new Date(v.at)) : '—'}${ps?.readyAt && ps.status !== 'todo' && ps.status !== 'preparing' ? ` · prête à ${hhmm(new Date(ps.readyAt))}` : ''}`,
          st,
          bg,
          color,
          sep: i ? '0 -1px 0 var(--line)' : 'none',
        };
      });
      if (o.unsent)
        prep.push({
          name: 'Non envoyé',
          d1: 'M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17z',
          d2: 'M12 8v4.5l3 2',
          sub: `${o.unsent} article${o.unsent > 1 ? 's' : ''} en attente${o.cur ? '' : ' · reprenez la commande pour envoyer'}`,
          st: 'En attente',
          bg: 'var(--sunken)',
          color: 'var(--ink2)',
          sep: prep.length ? '0 -1px 0 var(--line)' : 'none',
        });
      const why = blockedWhy(o);
      Object.assign(od, {
        hasPrep: prep.length > 0,
        prep,
        canSend: o.cur && o.unsent > 0,
        sendLabel: `Envoyer ${o.unsent} article${o.unsent > 1 ? 's' : ''}`,
        canStep: !!x && prepOf(x) !== null && prepOf(x) !== 'served',
        stepLabel: prepOf(x) === 'ready' ? 'Marquer servie' : 'Marquer prête',
        resLabel: o.cur ? 'Ouvrir à la caisse' : 'Reprendre',
        resOp: why ? 0.45 : 1,
        payOp: why ? 0.45 : 1,
      });
      if (why) Object.assign(od, { hasNote: true, note: why, noteBg: 'var(--accentSoft)', noteColor: 'var(--accentInk)', noteIcon: 'M12 3.5l9 16H3zM12 10v4M12 17h.01' });
      else if (o.cur) Object.assign(od, { hasNote: true, note: 'Commande actuellement ouverte à la caisse.', noteIcon: 'M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17zM12 11v5M12 8h.01' });
    } else if (o.status === 'done')
      Object.assign(od, {
        hasNote: true,
        note: `Commande clôturée · lecture seule. Toute correction passera par un remboursement, sans modifier ce ticket.${x?.refundedMinor ? ` ${fmt(x.refundedMinor)} DT remboursés.` : ''}`,
        noteIcon: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
      });
    else
      Object.assign(od, {
        hasNote: true,
        note: `Annulée par ${first(x?.cancelledByOperatorName ?? '') || '—'} · ${x?.cancelReason ?? ''}${x?.cancelApprovedByName ? ` · validé par ${first(x.cancelApprovedByName)}` : ''}. Aucun montant facturé.`,
        noteBg: 'var(--dangerSoft)',
        noteColor: 'var(--dangerInk)',
        noteIcon: 'M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17zM9 9l6 6M15 9l-6 6',
      });
  }
  const ro = u.odRp ? (all.find((x) => x.key === u.odRp) ?? null) : null;
  const rp = {
    pe: 'none',
    vis: 'hidden',
    scrim: 0,
    name: '',
    addr: '',
    fiscal: '',
    docType: '',
    dup: false,
    meta: '',
    ctx: '',
    lines: [] as { qty: number; name: string; total: string }[],
    hasDisc: false,
    discLabel: '',
    disc: '',
    ht: '',
    taxLabel: 'taxes',
    tax: fmt(0),
    total: '',
    hasPay: false,
    payLine: '',
    footer: 'Merci de votre visite',
    kicker: '',
    title: '',
    body: '',
    facts: [] as { k: string; v: string }[],
    printLabel: '',
  };
  if (ro && inO) {
    const x = ro.o;
    const dup = !ro.open && ro.status === 'done';
    const disc = x?.discountMinor ?? 0;
    const cash = (x?.payments ?? []).filter((p) => p.method === 'cash');
    Object.assign(rp, {
      pe: 'auto',
      vis: 'visible',
      scrim: 1,
      name: d.bizName,
      addr: d.branchName,
      docType: ro.open ? 'ADDITION · NOTE PROVISOIRE' : ro.status === 'cancel' ? 'COMMANDE ANNULÉE' : 'TICKET DE CAISSE',
      dup,
      meta: `N° ${pad(ro.no)} · ${when(ro.open ? now.toISOString() : (x?.paidAt ?? x?.cancelledAt ?? ro.ts), now)}`,
      ctx: orderContext({ mode: ro.mode, tableNumber: ro.table }) + (ro.server ? ` · ${ro.server}` : ''),
      lines: ro.lines.map((l) => ({ qty: l.qty, name: l.name, total: fmt(l.unit * l.qty) })),
      hasDisc: !!disc,
      discLabel: 'Remise',
      disc: fmt(disc),
      ht: fmt(ro.total),
      total: fmt(ro.total),
      hasPay: dup,
      payLine: cash.length ? `Espèces ${fmt(cash.reduce((s, p) => s + (p.tenderedMinor ?? p.amountMinor), 0))}` : (METHOD_NAMES[x?.payments?.[0]?.method ?? 'card'] ?? ''),
      kicker: ro.open ? 'Addition' : ro.status === 'cancel' ? 'Justificatif' : 'Reçu client',
      title: ro.open ? `Addition n° ${pad(ro.no)}` : dup ? 'Réimprimer le reçu' : `Commande n° ${pad(ro.no)}`,
      body: ro.open
        ? 'Note provisoire imprimée sur le ticket client, sans valeur de ticket de caisse. L’addition est marquée comme demandée sur le plan de salle.'
        : dup
          ? 'La réimpression porte la mention DUPLICATA. Le ticket d’origine et ses montants restent inchangés.'
          : 'Justificatif interne : aucun montant n’a été facturé.',
      facts: [
        { k: 'Imprimante', v: 'Ticket client' },
        { k: 'Montant', v: `${fmt(ro.total)} DT` },
      ],
      printLabel: u.odPrint ? 'Impression…' : ro.open ? 'Imprimer l’addition' : dup ? 'Imprimer le duplicata' : 'Fermer',
    });
  }
  const cxo = u.odCx ? (all.find((x) => x.key === u.odCx!.id) ?? null) : null;
  const cx = {
    pe: 'none',
    vis: 'hidden',
    scrim: 0,
    title: '',
    sub: '',
    reasons: [] as { label: string; on: boolean; bg: string; color: string; ring: string; ckW: string; tap: () => void }[],
    note: '',
    notePh: '',
    noteRing: 'none',
    hasWarn: false,
    warn: '',
    ok: 'Annuler la commande',
    okBg: 'var(--dangerSoft)',
    okColor: 'var(--dangerInk)',
  };
  if (cxo && inO && u.odCx) {
    const c = u.odCx;
    const sent = cxo.lines.reduce((s, l) => s + l.sent, 0);
    const own = !d.staffRequired || (d.operator?.permissions.includes('orders.cancel') ?? false);
    const needPin = d.staffRequired && (!own || sent > 0);
    Object.assign(cx, {
      pe: 'auto',
      vis: 'visible',
      scrim: 1,
      title: `Annuler la commande n° ${pad(cxo.no)} ?`,
      sub: `${orderContext({ mode: cxo.mode, tableNumber: cxo.table })} · ${fmt(cxo.total)} DT · ${cxo.lines.reduce((s, l) => s + l.qty, 0)} articles`,
      reasons: OD_REASONS.map((r) => {
        const on = c.reason === r;
        return {
          label: r,
          on,
          bg: on ? 'var(--dangerSoft)' : 'var(--sunken)',
          color: on ? 'var(--dangerInk)' : 'var(--ink)',
          ring: on ? 'inset 0 0 0 1.5px var(--danger)' : 'none',
          ckW: on ? '16px' : '0px',
          tap: () => a.set((x) => (x.odCx ? { odCx: { ...x.odCx, reason: r } } : null)),
        };
      }),
      note: c.note,
      notePh: c.reason === 'Autre' ? 'Précisez le motif (obligatoire)' : 'Précision facultative',
      noteRing: c.reason === 'Autre' && !c.note.trim() ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
      hasWarn: true,
      warn: !d.staffRequired
        ? 'L’annulation est réservée au personnel de la succursale (configuré dans le cloud). Une commande sans envoi se vide depuis la caisse.'
        : `${sent ? `${sent} article${sent > 1 ? 's ont' : ' a'} déjà été envoyé${sent > 1 ? 's' : ''} en préparation. ` : ''}${needPin ? (own ? 'Confirmez avec votre code PIN.' : 'Le code PIN d’un responsable sera demandé.') : 'Vous êtes autorisé à valider cette annulation.'} La commande restera visible dans « Annulées ».`,
      ok: needPin ? 'Continuer avec un code PIN' : 'Annuler la commande',
      okBg: c.reason ? 'var(--danger)' : 'var(--dangerSoft)',
      okColor: c.reason ? '#FFF9F3' : 'var(--dangerInk)',
    });
  }
  return {
    odOp: inO ? 1 : 0,
    odX: inO ? '0px' : '28px',
    odPE: inO ? 'auto' : 'none',
    odVis: inO ? 'visible' : 'hidden',
    odTrans: inO
      ? 'opacity 260ms ease, transform 400ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 0s'
      : 'opacity 220ms ease, transform 340ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 340ms',
    odSub: `${period(now)} · ${d.branchName || d.termName}`,
    odQ: q,
    odHasQ: !!q,
    odQRing: q ? 'inset 0 0 0 2px var(--accent)' : 'none',
    odOnQ: ((e) => a.set({ odQ: e.target.value.slice(0, 30) })) as Change,
    odClearQ: () => a.set({ odQ: '' }),
    odTabs,
    odTabI: tabI,
    odChips,
    odAnyF: anyF,
    odResetF: () => a.set({ odDate: 'today', odEmp: 'all', odType: 'all', odQ: '', odPop: null }),
    odPopOpen: !!u.odPop,
    odPopClose: () => a.set({ odPop: null }),
    odRows,
    odEmpty: !odRows.length,
    odEmptyT: anyF ? 'Aucun résultat' : empT,
    odEmptyS: anyF ? 'Aucune commande ne correspond à cette recherche ou à ces filtres.' : 'Les commandes apparaîtront ici au fil du service.',
    odDrPE: u.odScrim ? 'auto' : 'none',
    odDrVis: u.odDrOpen ? 'visible' : 'hidden',
    odDrScrim: u.odScrim ? 1 : 0,
    odClose: a.odClose,
    od,
    odSend: a.odSend,
    odStep: a.odStep,
    odAskCancel: () => {
      if (o?.open && o.o) a.set({ odCx: { id: o.key, reason: null, note: '' } });
      else if (o?.cur) a.toast('Ce ticket n’est pas encore enregistré · videz-le depuis la caisse');
    },
    odPreview: () => {
      if (o) a.set({ odRp: o.key });
    },
    odPay: () => a.odResume(true),
    odResume: () => a.odResume(false),
    odReprint: () => a.odPrint(false),
    odRefund: a.odRefund,
    odPrinting: u.odPrint,
    odPrintIdle: !u.odPrint,
    odPrintLabel: u.odPrint ? 'Impression…' : o?.status === 'cancel' ? 'Aperçu du justificatif' : 'Réimprimer le reçu',
    rp,
    odRcptClose: () => a.set({ odRp: null }),
    odRcptPrint: () => a.odPrint(true),
    cx,
    odCancelNo: () => a.set({ odCx: null }),
    odCancelYes: a.odCancelYes,
    odCxNote: ((e) => {
      const v = e.target.value.slice(0, 80);
      a.set((x) => (x.odCx ? { odCx: { ...x.odCx, note: v } } : null));
    }) as Change,
  };
}

// ------------------------------------------------------------------ main menu & placeholder (navVals)

function menuVals(d: PosData, u: PosUi, a: PosActions, items: number, total: number) {
  const now = d.now;
  const opName = d.operator?.name ?? d.termName;
  const t = d.till;
  const ctxShort = t.mode === 'dine_in' ? (t.tableId ? `Table ${d.plan.tables.find((x) => x.id === t.tableId)?.n ?? ''}` : 'Sur place') : MODE_LABEL[t.mode];
  const vm = u.view === 'floor' ? 'tables' : u.view === 'orders' ? 'commandes' : u.view === 'ph' ? u.phMod : u.view === 'settings' ? 'params' : 'caisse';
  const mods = MODS.map((m, i) => {
    const hero = m.id === 'caisse';
    const has = !m.perm || !d.staffRequired || (d.operator?.permissions.includes(m.perm) ?? false);
    const grant = m.perm ? d.grants.find((g) => g.perm === m.perm && g.until > now.getTime()) : undefined;
    const cur = vm === m.id;
    const picked = u.menuPick === m.id && !u.menuOpen;
    let st = '';
    let stD = '';
    let stBg = 'transparent';
    let stColor = 'var(--ink2)';
    if (!has && grant) {
      st = `Accordé par ${first(grant.by)}`;
      stD = IC.check;
      stBg = 'var(--okSoft)';
      stColor = 'var(--ok)';
    } else if (!has) {
      st = 'Code manager requis';
      stD = IC.lock;
      stBg = 'var(--accentSoft)';
      stColor = 'var(--accentInk)';
    } else if (cur) {
      st = 'Écran ouvert';
      stD = IC.dot;
      stBg = hero ? 'rgba(255,255,255,0.16)' : 'var(--sunken)';
      stColor = hero ? 'var(--onAccent)' : 'var(--ink2)';
    }
    return {
      id: m.id,
      name: m.name,
      num: String(i + 1),
      ...paths(ICONS[m.id]),
      desc: hero ? (items ? `N° ${pad(t.number)} · ${fmt(total)} DT · ${ctxShort}` : 'Nouvelle commande') : m.desc,
      bg: hero ? 'var(--accent)' : 'var(--surface)',
      color: hero ? 'var(--onAccent)' : 'var(--ink)',
      shadow: hero ? '0 18px 36px -22px var(--accent)' : 'none',
      descColor: hero ? 'var(--onAccent)' : 'var(--ink2)',
      numColor: hero ? 'var(--onAccent)' : 'var(--ink3)',
      chipBg: hero ? 'rgba(255,255,255,0.16)' : tint(m.hue),
      chipInk: hero ? 'var(--onAccent)' : 'var(--ink)',
      hasSt: !!st,
      st,
      stD,
      stBg,
      stColor,
      ring: picked ? (hero ? 'inset 0 0 0 2px var(--onAccent)' : 'inset 0 0 0 2px var(--accent)') : 'none',
      aria: `${m.name}${st ? ' · ' + st : ''} · touche ${i + 1}`,
      tap: (e: MouseEvent<HTMLElement>) => a.openModule(m.id, e.currentTarget),
    };
  });
  const PERM_NAMES: Partial<Record<StaffPermission, string>> = { orders: 'Commandes', reports: 'Rapports', payments: 'Paiements', refunds: 'Remboursements', 'orders.cancel': 'Annulation de commande', 'stock.adjust': 'Ajustements de stock' };
  const grants = d.grants
    .filter((g) => g.until > now.getTime())
    .map((g) => ({
      perm: g.perm,
      name: PERM_NAMES[g.perm] ?? g.perm,
      sub: `par ${first(g.by)} · jusqu’à ${hhmm(new Date(g.until))}`,
      aria: `Révoquer l’accès ${PERM_NAMES[g.perm] ?? g.perm}`,
      revoke: () => a.revokeGrant(g.perm),
    }));
  const phm = MODS.find((m) => m.id === u.phMod) ?? MODS[3]!;
  const inPh = u.view === 'ph' && !u.menuOpen;
  const mo = u.menuOpen;
  const hr = now.getHours();
  return {
    mOp: mo ? 1 : 0,
    mScale: mo ? 1 : 1.02,
    mVis: mo ? 'visible' : 'hidden',
    mPE: mo ? 'auto' : 'none',
    mTrans: mo
      ? 'opacity 240ms ease, transform 420ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 0s'
      : 'opacity 200ms ease, transform 320ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 320ms',
    greet: hr >= 18 ? 'Bonsoir' : 'Bonjour',
    serviceLine: `${period(now)} · ${now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`,
    sesName: opName,
    sesRoleLine: `${d.operator ? roleLabel(d.operator.role) : 'Terminal'} · ${d.branchName || d.termName}`,
    sesSince: d.operator ? 'session ouverte' : '',
    lockPos: a.lock,
    hasGrants: grants.length > 0,
    grants,
    mods,
    ph: {
      name: phm.name,
      sub: u.phVia || 'Console cloud',
      text: `${phm.desc}. Ce module se gère depuis le tableau de bord du propriétaire ; la caisse en reçoit les changements automatiquement.`,
      chipBg: tint(phm.hue),
      ...paths(ICONS[phm.id]),
    },
    phOp: inPh ? 1 : 0,
    phX: inPh ? '0px' : '28px',
    phVis: inPh ? 'visible' : 'hidden',
    phPE: inPh ? 'auto' : 'none',
    phTrans: inPh
      ? 'opacity 260ms ease, transform 400ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 0s'
      : 'opacity 220ms ease, transform 340ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 340ms',
    goCaisse: () => a.openModule('caisse', null),
  };
}

export type PosVM = ReturnType<typeof buildPosVm> & import('./qrVm').QrBindings & import('./useStockCtl').StockBindings;
export type SettingsVals = ReturnType<typeof settingsVals>;
