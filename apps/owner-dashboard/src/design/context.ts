import type { Business } from '../api';
import { addDays, diffDays, dLong, dShort, DOWL, MONTHSL, type Ui } from './dash';
import type { periodControls } from './overviewVm';

/** Phase 2.4H: what the shell shares with every module (selection, period, freshness, access, feedback). */

export interface TerminalStatus {
  id: string;
  name: string;
  kind: 'till' | 'waiter';
  status: 'active' | 'revoked';
  enrolledAt: string;
  lastSeenAt: string | null;
}
export interface BranchStatus {
  id: string;
  name: string;
  timeZone: string;
  today: string;
  archived: boolean;
  gatewayActive: boolean;
  gatewayRegisteredAt: string | null;
  lastContactAt: string | null;
  lastEventAt: string | null;
  online: boolean;
  heldSince: string | null;
  pendingStockCommands: number;
  openCashSessions: number;
  tables: number;
  qrEnabled: boolean;
  terminals: TerminalStatus[];
  version: number;
}
export interface DashboardAlert {
  id: string;
  type: 'offline' | 'cash' | 'stock';
  severity: 'crit' | 'warn' | 'info';
  branchId: string;
  icon: string;
  title: string;
  meta: string;
  at: string;
  description: string;
  rows: { key: string; value: string }[];
  productId: string | null;
}
export interface BusinessStatus {
  businessId: string;
  today: string;
  timeZone: string;
  branches: BranchStatus[];
  alerts: DashboardAlert[];
  at: string;
}
export interface Access {
  organizationId: string;
  role: 'owner' | 'admin' | 'manager' | 'viewer';
  scope: { kind: string; businessId: string | null; branchId: string | null };
  permissions: string[];
}

export type Range = 'today' | 'yesterday' | '7d' | 'month' | 'custom';
export interface Period {
  range: Range;
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  kind: 'hour' | 'day' | 'week';
  chip: string;
  cmp: string;
  ghost: string;
  curL: string;
  sub: string;
  lbl: string;
}

/** The design's period specs (spec()), on branch-local days: today vs same weekday last week, 7 days vs the 7 before, month vs previous month. */
export function periodOf(range: Range, today: string, cFrom: string, cTo: string): Period {
  const wk = (d: string) => DOWL[new Date(d + 'T00:00:00Z').getUTCDay()]!;
  if (range === 'today' || range === 'yesterday') {
    const d = range === 'today' ? today : addDays(today, -1);
    const p = addDays(d, -7);
    return { range, from: d, to: d, prevFrom: p, prevTo: p, kind: 'hour', chip: range === 'today' ? 'Aujourd’hui' : 'Hier', cmp: range === 'today' ? `comparé à ${wk(p)} dernier, même heure` : `comparé à ${wk(p)} précédent`, ghost: dLong(p), curL: range === 'today' ? 'Aujourd’hui' : 'Hier', sub: `Par heure, comparé à ${dLong(p)}`, lbl: range === 'today' ? 'aujourd’hui' : 'hier' };
  }
  if (range === '7d') {
    const f = addDays(today, -6);
    return { range, from: f, to: today, prevFrom: addDays(today, -13), prevTo: addDays(today, -7), kind: 'day', chip: '7 jours', cmp: 'comparé aux 7 jours précédents', ghost: `${dShort(addDays(today, -13))} – ${dShort(addDays(today, -7))}`, curL: `${dShort(f)} – ${dShort(today)}`, sub: 'Par jour, comparé aux 7 jours précédents', lbl: 'sur 7 jours' };
  }
  if (range === 'month') {
    const f = today.slice(0, 8) + '01';
    const n = diffDays(today, f) + 1;
    const m = new Date(f + 'T00:00:00Z');
    m.setUTCMonth(m.getUTCMonth() - 1);
    let pf = m.toISOString().slice(0, 10);
    let pt = addDays(pf, n - 1);
    if (pt >= f) {
      pt = addDays(f, -1);
      pf = addDays(pt, -(n - 1));
    }
    const name = MONTHSL[new Date(f + 'T00:00:00Z').getUTCMonth()]!;
    const prevName = MONTHSL[m.getUTCMonth()]!;
    return { range, from: f, to: today, prevFrom: pf, prevTo: pt, kind: n === 1 ? 'hour' : 'day', chip: name[0]!.toUpperCase() + name.slice(1), cmp: `comparé à ${prevName}`, ghost: `${dShort(pf)} – ${dShort(pt)}`, curL: name[0]!.toUpperCase() + name.slice(1), sub: `Par jour, comparé à ${prevName}`, lbl: `en ${name}` };
  }
  const n = diffDays(cTo, cFrom) + 1;
  const pt = addDays(cFrom, -1);
  const pf = addDays(pt, -(n - 1));
  const lab = `${dShort(cFrom)} – ${dShort(cTo)}`;
  return { range, from: cFrom, to: cTo, prevFrom: pf, prevTo: pt, kind: n === 1 ? 'hour' : n <= 35 ? 'day' : 'week', chip: lab, cmp: 'comparé à la période précédente', ghost: `${dShort(pf)} – ${dShort(pt)}`, curL: lab, sub: (n === 1 ? 'Par heure' : n <= 35 ? 'Par jour' : 'Par semaine') + ', comparé à la période précédente', lbl: 'du ' + lab };
}

export type DialogSpec = { icon: string; tone?: string; title: string; body: string; actions: { label: string; kind?: 'solid' | 'neg'; run: () => void }[] };

export interface Ctx {
  orgId: string;
  business: Business;
  businesses: Business[];
  branchId: string | null;
  setBranch: (id: string | null) => void;
  status: BusinessStatus | null;
  refreshStatus: () => void;
  today: string;
  period: Period;
  access: Access;
  can: (permission: string) => boolean;
  ui: Ui;
  open: string | null;
  setOpen: (k: string | null) => void;
  toast: (text: string, icon?: string) => void;
  dialog: (d: DialogSpec) => void;
  closeDialog: () => void;
  go: (nav: string, extra?: { salesFilter?: { operator?: string } }) => void;
  /** Shared period controls of the design (the same in Vue d'ensemble and Ventes). */
  periodVm: ReturnType<typeof periodControls>;
  salesFilter: { operator?: string } | null;
}

export const branchName = (ctx: Ctx, id: string) => ctx.status?.branches.find((b) => b.id === id)?.name ?? '';
