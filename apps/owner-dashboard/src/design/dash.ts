import type { ChangeEvent } from 'react';

/**
 * Phase 2.4H (doc 29): the approved Owner Dashboard design's formatting helpers and visual rules (its nf/tnd/delta/seg/pop
 * functions), shared by the module view models that feed the generated views. Amounts are minor units (millimes) in the
 * API and DT with 3 decimals on screen, exactly as the design writes them ("1 284,500").
 */

export const nf3 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
export const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** DT value (already divided) with 3 decimals. */
export const tnd = (v: number) => nf3.format(v || 0);
/** Minor units → "1 284,500". */
export const dt = (minor: number) => nf3.format((minor || 0) / 1000);
export const plu = (n: number, w: string) => `${nf0.format(n)} ${w}${n > 1 ? 's' : ''}`;
export const norm = (v: unknown) =>
  String(v ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
export const chg = (c: number, p: number) => (p > 0 ? ((c - p) / p) * 100 : null);
export function delta(d: number | null, inv = false) {
  if (d == null) return { txt: '—', c: 'var(--ink-3)', bg: 'var(--hover)', icon: 'remove' };
  const up = d >= 0;
  const good = inv ? !up : up;
  return { txt: (up ? '+' : '−') + nf1.format(Math.abs(d)) + ' %', c: good ? 'var(--pos)' : 'var(--neg)', bg: good ? 'var(--pos-soft)' : 'var(--neg-soft)', icon: up ? 'arrow_upward' : 'arrow_downward' };
}
export const seg = (active: boolean) => ({ bg: active ? 'var(--surface-2)' : 'transparent', color: active ? 'var(--ink)' : 'var(--ink-2)', shadow: active ? 'var(--shadow-sm)' : 'none', fw: active ? 600 : 500 });
export const popOf = (open: string | null, k: string) => {
  const o = open === k;
  return { op: o ? 1 : 0, tf: o ? 'translateY(0) scale(1)' : 'translateY(-6px) scale(.985)', pe: o ? 'auto' : 'none' };
};
/** Initials of a name (first and last word), the design's iniOf. */
export const iniOf = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .filter((_c, i, a) => i === 0 || i === a.length - 1)
    .join('')
    .toUpperCase()
    .slice(0, 2);
/** "2,5" / "2.500" → minor units, NaN when invalid (the design's parseP). */
export const parseP = (v: unknown) => {
  const s = String(v ?? '')
    .replace(/\s/g, '')
    .replace(',', '.');
  if (!s || !/^\d+(\.\d{0,3})?$/.test(s)) return NaN;
  return Math.round(parseFloat(s) * 1000);
};

// ------------------------------------------------------------------ dates (branch-local days from the server's "today")

export const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const MONTHSL = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const DOWS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
export const DOWL = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
/** A local calendar day (no time zone arithmetic: the server says which day is "today" at the branches). */
export const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
};
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (isoDay: string, n: number) => {
  const d = day(isoDay);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
export const diffDays = (a: string, b: string) => Math.round((day(a).getTime() - day(b).getTime()) / 864e5);
export const dLong = (isoDay: string) => {
  const d = day(isoDay);
  return `${DOWS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};
export const dShort = (isoDay: string) => {
  const d = day(isoDay);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};
export const dayLabel = (isoDay: string, today: string) => {
  const o = diffDays(today, isoDay);
  return o === 0 ? 'Aujourd’hui' : o === 1 ? 'Hier' : dLong(isoDay);
};
/** "2026-12-04T14:05:00" (branch-local) → "14:05". */
export const hhmm = (local: string) => local.slice(11, 16);
/** An instant (UTC ISO) shown in the browser's clock, for freshness ("à jour à 14:05"). */
export const clock = (instant: string | null | undefined) =>
  instant ? new Date(instant).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—';

export type Change = (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;

/** The design's empty / error states. */
export const emp = (icon: string, title: string, body: string, cta?: string, run?: () => void) => ({ show: true, icon, title, body, cta: cta ?? '', hasCta: !!cta, run: run ?? (() => undefined) });
export const noState = { show: false, icon: '', title: '', body: '', cta: '', hasCta: false, run: () => undefined };

/** The design's responsive values (ui.*): phone below 720 px, tablet below 1100 px. */
export function uiOf(vw: number, collapsed: boolean, mobileNav: boolean) {
  const mobile = vw < 720;
  const tablet = vw < 1100 && !mobile;
  const col = mobile ? false : collapsed;
  return {
    mobile,
    tablet,
    notMobile: !mobile,
    wide: vw >= 1180,
    sbW: mobile ? 284 : col ? 76 : 256,
    sbPos: mobile ? 'fixed' : 'sticky',
    sbTf: mobile && !mobileNav ? 'translateX(-100%)' : 'none',
    lblOp: col ? 0 : 1,
    mBackOp: mobile && mobileNav ? 1 : 0,
    mBackPe: mobile && mobileNav ? 'auto' : 'none',
    topPad: mobile ? '10px 12px' : tablet ? '12px 28px' : '12px 40px',
    mainPad: mobile ? '24px 16px 112px' : tablet ? '32px 28px 56px' : '40px 40px 64px',
    gap: mobile ? 24 : 32,
    h1: mobile ? 44 : tablet ? 54 : 62,
    heroSize: mobile ? 60 : tablet ? 76 : 88,
    heroSk: mobile ? 56 : 80,
    kpiSize: mobile ? 40 : 48,
    heroPr: mobile ? '0' : '40px',
    kpiPad: mobile ? '20px 0 0' : '4px 32px',
    kpiBL: mobile ? 'none' : '1px solid var(--line)',
    pp: mobile ? '20px' : '28px',
    chartH: mobile ? 230 : 300,
    alertMin: mobile ? 320 : 300,
    brOrder: mobile ? 10 : 0,
    brBasis: mobile ? '100%' : 'auto',
    brW: mobile ? '100%' : 'auto',
    bizFlex: mobile ? '1 1 120px' : '0 1 auto', // design: '1 1 0' (the name collapsed beside the top bar's spacer on phones)
    syncPad: mobile ? '0 14px' : '0 14px 0 12px',
    deskFlex: mobile ? 'none' : 'flex',
    notifRight: mobile ? '-90px' : '0',
    // 1100–1320 px with the expanded sidebar: the design's fixed columns are a few pixels wider than the card; values fit their content.
    perfCols: mobile ? 'minmax(0,1fr) auto' : vw >= 1100 && vw < 1320 && !col ? 'minmax(0,1.2fr) minmax(60px,1.2fr) auto auto' : 'minmax(140px,1.2fr) minmax(90px,1.5fr) 118px 96px',
    perfBarDisp: mobile ? 'none' : 'block',
    perfBarFlex: mobile ? 'none' : 'flex',
    perfExtraDisp: mobile ? 'none' : 'block',
    txCols: mobile ? 'minmax(0,.8fr) minmax(0,1fr) auto' : '84px minmax(0,1fr) 52px 128px 108px 96px',
    txCell: mobile ? 'none' : 'block',
    txCellFlex: mobile ? 'none' : 'flex',
    sCols: tablet ? '136px 96px minmax(0,1fr) minmax(0,1fr) 112px 104px' : '150px 104px minmax(0,1.1fr) minmax(0,.95fr) minmax(0,1.15fr) 116px 112px',
    sEmpD: tablet ? 'none' : 'block',
    sEmpF: tablet ? 'none' : 'flex',
    odW: 'min(600px,100vw)',
    odPad: mobile ? '22px 18px' : '28px',
    sNet: mobile ? 54 : tablet ? 62 : 72,
    searchW: mobile ? '100%' : '320px',
    tp: mobile ? '18px 16px' : '26px 28px',
    sumBL: mobile ? 'none' : '1px solid var(--line)',
    sumPad: mobile ? '22px 0 0' : '4px 32px',
    sBodyMt: mobile ? '18px' : '0',
    segFlex: mobile ? '0 1 auto' : 'none',
    segOx: mobile ? 'auto' : 'visible',
    ordFlex: tablet ? '1 1 100%' : '1 1 220px',
    ordPad: mobile ? '22px 0 0' : tablet ? '20px 0 0' : '4px 32px',
    ordBL: tablet || mobile ? 'none' : '1px solid var(--line)',
    decFlex: tablet || mobile ? '1 1 100%' : '1.25 1 300px',
    decPad: mobile ? '22px 0 0' : tablet ? '20px 0 0' : '4px 0 4px 32px',
    decBL: tablet || mobile ? 'none' : '1px solid var(--line)',
    decBT: tablet ? '1px solid var(--line)' : 'none',
    odCols: mobile ? '1fr 1fr' : '1fr 1fr 1fr',
    alertOrder: mobile ? -1 : 0,
    toastB: mobile ? 92 : 28,
    prCols: mobile ? '44px minmax(0,1fr) auto' : tablet ? '44px minmax(0,1fr) 110px 132px 34px' : '44px minmax(0,1fr) 170px 120px 140px 34px',
    prCatD: mobile || tablet ? 'none' : 'block',
    prPriceD: mobile ? 'none' : 'block',
    prMenuD: mobile ? 'none' : 'block',
    prSwLbl: mobile ? 'none' : 'inline',
    prChipWrap: mobile ? 'nowrap' : 'wrap',
    prChipOx: mobile ? 'auto' : 'visible',
    prSearchFlex: mobile ? '1 1 100%' : '0 1 340px',
    edW: 'min(560px,100vw)',
    edCols: mobile ? '1fr' : '1fr 1fr',
    tmCols: mobile ? '40px minmax(0,1fr) auto' : tablet ? '40px minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr) 140px' : '40px minmax(0,1.4fr) minmax(0,1fr) minmax(0,1fr) 210px 150px',
    tmBrD: mobile ? 'none' : 'block',
    tmAccD: mobile || tablet ? 'none' : 'flex',
    tmStJ: mobile ? 'flex-end' : 'flex-start',
    tmStLbl: mobile ? 'none' : 'inline',
    pmLs: mobile ? '0' : '.08em',
    pmFs: mobile ? '10px' : '11px',
    rlCols: mobile ? '1fr' : 'repeat(3,minmax(0,1fr))',
    pmCols: mobile ? 'minmax(0,1fr) 64px 64px 64px' : 'minmax(0,1fr) 96px 96px 96px',
    rwCols: mobile ? '1fr' : tablet ? 'minmax(0,170px) minmax(0,1fr)' : 'minmax(0,180px) minmax(0,1fr) minmax(0,250px)',
  };
}
export type Ui = ReturnType<typeof uiOf>;
