import type { ChangeEvent, RefObject } from 'react';
import type { BranchPrinter, PaperWidthMm, PrinterConnection, PrinterDestination, PrintersSnapshot, Product } from '../bridge/contracts';
import { fmt } from '../checkout/checkoutMath';
import { MAX_NOTE, norm } from './posModel';

/**
 * Phase 2.4D (doc 25): the approved design's "Paramètres › Imprimantes" section, its printer sheet and the order view's
 * customize sheet ("Instructions spéciales"), as a view model. It mirrors the design's settingsVals / prRows / pf and the
 * sheet values; every change is a gateway operation (PosScreen). Only the Imprimantes section is live in this phase:
 * the other settings sections stay in the owner dashboard (reported deviation).
 */

export interface PrinterForm {
  mode: 'new' | 'edit';
  id: string | null;
  version: number | null;
  name: string;
  model: string;
  conn: PrinterConnection;
  addr: string;
  port: string;
  dests: PrinterDestination[];
  on: boolean;
  width: PaperWidthMm;
  copies: number;
  cut: boolean;
  adv: boolean;
  errors: Partial<Record<'name' | 'dests' | 'addr' | 'port', string>>;
  discard: boolean;
  orig: string;
  busy: boolean;
}

export interface SheetState {
  pid: string;
  chips: string[];
  text: string;
  qty: number;
  edit: boolean;
  /** Units already sent: the quantity cannot go below (a correction goes through the ticket's − button). */
  sent: number;
}

export type PrTest = 'conn' | 'run' | 'ok' | 'err';

export interface SettingsUi {
  stOpen: boolean;
  prOpen: boolean;
  prScrim: boolean;
  pr: PrinterForm | null;
  prTest: Record<string, PrTest>;
  prFlash: string | null;
  shOpen: boolean;
  shScrim: boolean;
  sheet: SheetState | null;
}

export const initialSettingsUi = (): SettingsUi => ({
  stOpen: false,
  prOpen: false,
  prScrim: false,
  pr: null,
  prTest: {},
  prFlash: null,
  shOpen: false,
  shScrim: false,
  sheet: null,
});

export interface SettingsData {
  printers: PrintersSnapshot | null;
  terminalId: string | null;
  branchName: string;
  termName: string;
  canManage: boolean;
  accessBy: string | null;
  catalog: ReadonlyMap<string, Product>;
  catName: (p: Product) => string;
}

export interface SettingsActions {
  setS: (p: Partial<SettingsUi> | ((s: SettingsUi) => Partial<SettingsUi> | null)) => void;
  prNew: () => void;
  prOpen: (id: string) => void;
  closePr: (force?: boolean) => void;
  prSave: () => void;
  prDel: () => void;
  prToggle: (id: string) => void;
  prTestRun: (id: string) => void;
  sheetConfirm: () => void;
  sheetRemove: () => void;
  closeSheet: (toCart?: boolean) => void;
}

export interface SettingsRefs {
  stRef: RefObject<HTMLElement | null>;
  stPaneRef: RefObject<HTMLDivElement | null>;
  prRef: RefObject<HTMLElement | null>;
  prBodyRef: RefObject<HTMLDivElement | null>;
  sheetRef: RefObject<HTMLDivElement | null>;
  sheetInnerRef: RefObject<HTMLDivElement | null>;
}

// ------------------------------------------------------------------ constants of the design

const DEST_ICONS: Record<string, [string, string]> = {
  kitchen: ['M5 10.5h14v4a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5z', 'M3 10.5h18M10 6.5h4'],
  bar: ['M4 9.5h12.5v4.5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z', 'M16.5 11h1.5a2.5 2.5 0 0 1 0 5h-1.8'],
  counter: ['M4 18h16', 'M6 18a6 6 0 0 1 12 0M12 9.5V7M10.5 7h3'],
};
export const PRD: [PrinterDestination, string, string, string][] = [
  ['ticket', 'Ticket', 'M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z', 'M9 8h6M9 11.5h6'],
  ['kitchen', 'Cuisine', ...DEST_ICONS.kitchen!],
  ['bar', 'Bar', ...DEST_ICONS.bar!],
  ['counter', 'Comptoir', ...DEST_ICONS.counter!],
];
const PRDMAP = Object.fromEntries(PRD.map((x) => [x[0], x[1]])) as Record<PrinterDestination, string>;
const CONN: [PrinterConnection, string][] = [
  ['usb', 'USB'],
  ['lan', 'Réseau'],
  ['bt', 'Bluetooth'],
];
const CONNMAP = Object.fromEntries(CONN) as Record<PrinterConnection, string>;
const PRINTERS_NAV = {
  id: 'printers',
  name: 'Imprimantes',
  d: ['M7 8.5V4h10v4.5', 'M6.5 17H4.5A1.5 1.5 0 0 1 3 15.5V10a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 10v5.5a1.5 1.5 0 0 1-1.5 1.5h-2', 'M7 13.5h10V20H7z'],
};
const SCD = {
  branch: 'M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11zM12 12.2a2.2 2.2 0 1 0 0-4.4a2.2 2.2 0 1 0 0 4.4z',
  term: 'M3.5 4.5h17v11h-17zM9 19.5h6M12 15.5v4',
};
/** The design's suggested instructions per family (NOTES); the catalog category name picks the set. */
const NOTES: [RegExp, string[]][] = [
  [/caf/i, ['Bien chaud', 'Tiède', 'Dans un verre', 'Mousse épaisse']],
  [/th[ée]/i, ['Bien chaud', 'Très léger', 'Avec la commande']],
  [/jus|boisson|smooth/i, ['Paille', 'Sans menthe', 'Servir en dernier']],
  [/p[âa]tis|dessert|viennois/i, ['Réchauffer', 'Emballer', 'Couper en deux']],
];
const FOOD_NOTES = ['Sans piment', 'Sauce à part', 'Sans oignon', 'Allergie gluten'];
export const noteSet = (catName: string) => NOTES.find(([k]) => k.test(catName))?.[1] ?? FOOD_NOTES;

/** Splits a saved note back into the design's chips and the free text ("Sans oignon, Sauce à part, bien cuit"). */
export function splitNote(note: string, chips: string[]): { chips: string[]; text: string } {
  const parts = note
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const on = parts.filter((x) => chips.includes(x));
  return { chips: on, text: parts.filter((x) => !chips.includes(x)).join(', ') };
}
export const joinNote = (chips: string[], text: string) => [...chips, text.trim()].filter(Boolean).join(', ').slice(0, MAX_NOTE);

// ------------------------------------------------------------------ printer form

export const prSig = (f: PrinterForm) =>
  JSON.stringify([f.name.trim(), f.model.trim(), f.conn, f.addr.trim(), f.port.trim(), f.dests.slice().sort(), f.on, f.width, f.copies, f.cut]);

export function formOf(p: BranchPrinter | null): PrinterForm {
  const f: PrinterForm = p
    ? {
        mode: 'edit',
        id: p.id,
        version: p.version,
        name: p.name,
        model: p.model ?? '',
        conn: p.connection,
        addr: p.address,
        port: p.port ? String(p.port) : '',
        dests: p.destinations.slice(),
        on: p.enabled,
        width: p.paperWidthMm,
        copies: p.copies,
        cut: p.cut,
        adv: false,
        errors: {},
        discard: false,
        orig: '',
        busy: false,
      }
    : {
        mode: 'new',
        id: null,
        version: null,
        name: '',
        model: '',
        conn: 'lan',
        addr: '',
        port: '9100',
        dests: [],
        on: true,
        width: 80,
        copies: 1,
        cut: true,
        adv: true,
        errors: {},
        discard: false,
        orig: '',
        busy: false,
      };
  f.orig = prSig(f);
  return f;
}

/** The design's prSave checks (the gateway validates again and stays authoritative). */
export function validateForm(f: PrinterForm, printers: BranchPrinter[]): PrinterForm['errors'] {
  const e: PrinterForm['errors'] = {};
  const t = (v: string) => v.trim();
  if (!t(f.name)) e.name = 'Donnez un nom à l’imprimante';
  else if (printers.some((p) => p.id !== f.id && norm(p.name.trim()) === norm(t(f.name)))) e.name = 'Une imprimante porte déjà ce nom';
  if (!f.dests.length) e.dests = 'Choisissez au moins une destination';
  if (f.conn === 'lan') {
    if (!/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(t(f.addr))) e.addr = 'Adresse IP invalide · ex. 192.168.1.40';
    const pn = parseInt(f.port, 10);
    if (!(pn > 0 && pn < 65536)) e.port = 'Port entre 1 et 65535';
  } else if (f.conn === 'usb') {
    if (!/^USB\d{3}$/i.test(t(f.addr))) e.addr = 'Port USB invalide · ex. USB001';
  } else if (!/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(t(f.addr))) e.addr = 'Adresse MAC invalide';
  return e;
}

function prStatus(p: BranchPrinter, t: PrTest | undefined): [string, string, string, string] {
  if (t === 'conn') return ['Connexion…', 'var(--ink3)', 'var(--ink2)', 'transparent'];
  if (!p.enabled) return ['Désactivée', 'var(--ink3)', 'var(--ink2)', 'transparent'];
  if (p.health === 'error') return ['Injoignable', 'var(--danger)', 'var(--dangerInk)', 'var(--dangerSoft)'];
  if (p.health === 'unknown') return ['Non vérifiée', 'var(--ink3)', 'var(--ink2)', 'transparent'];
  return ['Connectée', 'var(--ok)', 'var(--ink)', 'var(--okSoft)'];
}

// ------------------------------------------------------------------ view model

export function settingsVals(d: SettingsData, s: SettingsUi, a: SettingsActions, refs: SettingsRefs, toastRo: () => void) {
  const inS = s.stOpen;
  const prs = d.printers?.printers ?? [];
  const prOn = prs.filter((p) => p.enabled).length;
  const can = d.canManage;
  const onPrs = prs.filter((p) => p.enabled && p.health !== 'error');
  const missing = PRD.filter(([id]) => id !== 'ticket' && !onPrs.some((p) => p.destinations.includes(id))).map((x) => x[1]);
  const fieldOf = (
    k: string,
    label: string,
    val: string,
    err: string | undefined,
    on: (e: ChangeEvent<HTMLInputElement>) => void,
    o: { ph?: string; wide?: boolean } = {},
  ) => ({
    k,
    label,
    val,
    ph: o.ph ?? '',
    span: o.wide ? 'span 2' : 'span 1',
    ro: false,
    color: 'var(--ink)',
    bg: 'var(--sunken)',
    sh: err ? 'inset 0 0 0 2px var(--danger)' : 'none',
    hasErr: !!err,
    err: err ?? '',
    on,
  });
  const seg = <V extends string | number>(opts: [V, string][], cur: V, pick: (v: V) => void) => {
    const i = opts.findIndex((x) => x[0] === cur);
    return {
      i: Math.max(0, i),
      thOp: i >= 0 ? 1 : 0,
      bg: 'var(--sunken)',
      ring: 'none',
      opts: opts.map(([v, label]) => ({ label, on: v === cur, color: v === cur ? 'var(--ink)' : 'var(--ink2)', tap: () => pick(v) })),
    };
  };

  const prRows = prs.map((p) => {
    const t = s.prTest[p.id];
    const [stLabel, dot, stColor, halo] = prStatus(p, t);
    const host = p.connection !== 'lan' && p.hostTerminalName ? `sur ${p.hostTerminalName}` : '';
    return {
      id: p.id,
      name: p.name,
      sub: [p.model, CONNMAP[p.connection], p.connection === 'lan' ? `${p.address}${p.port && p.port !== 9100 ? ':' + p.port : ''}` : p.address, host].filter(Boolean).join(' · '),
      aria: `${p.name}, ${stLabel}. Modifier`,
      dests: p.destinations.length ? p.destinations.map((x) => ({ label: PRDMAP[x] })) : [{ label: 'Aucune' }],
      destColor: p.enabled ? 'var(--ink)' : 'var(--ink2)',
      nameColor: p.enabled ? 'var(--ink)' : 'var(--ink2)',
      stLabel,
      dot,
      stColor,
      halo,
      bg: s.prFlash === p.id ? 'var(--accentSoft)' : 'transparent',
      on: p.enabled,
      track: p.enabled ? 'var(--accent)' : 'var(--ink3)',
      knobX: p.enabled ? '22px' : '0px',
      onAria: `${p.enabled ? 'Désactiver' : 'Activer'} ${p.name}`,
      tIdle: !t || t === 'conn',
      tRun: t === 'run',
      tOk: t === 'ok',
      tErr: t === 'err',
      testLabel: t === 'run' ? 'Impression…' : t === 'ok' ? 'Imprimé' : t === 'err' ? 'Échec' : 'Tester',
      testBg: t === 'ok' ? 'var(--okSoft)' : t === 'err' ? 'var(--dangerSoft)' : 'var(--sunken)',
      testColor: t === 'ok' ? 'var(--ok)' : t === 'err' ? 'var(--dangerInk)' : p.enabled ? 'var(--ink)' : 'var(--ink3)',
      testAria: `Imprimer une page de test sur ${p.name}`,
      test: (e?: { stopPropagation: () => void }) => {
        e?.stopPropagation();
        a.prTestRun(p.id);
      },
      toggle: (e?: { stopPropagation: () => void }) => {
        e?.stopPropagation();
        a.prToggle(p.id);
      },
      open: () => a.prOpen(p.id),
    };
  });

  const f = s.pr ?? formOf(null);
  const fe = f.errors;
  const set = (patch: Partial<PrinterForm>) =>
    a.setS((st) => {
      if (!st.pr) return null;
      const errors = { ...st.pr.errors };
      for (const k of Object.keys(patch)) delete errors[k as keyof typeof errors];
      return { pr: { ...st.pr, ...patch, errors, discard: false } };
    });
  const others = prs.filter((p) => p.id !== f.id && p.enabled);
  const overlap = others.filter((p) => p.destinations.some((x) => f.dests.includes(x))).map((p) => p.name);
  const addrF =
    f.conn === 'lan'
      ? [
          fieldOf('addr', 'Adresse IP', f.addr, fe.addr, (e) => set({ addr: e.target.value.slice(0, 15) }), { ph: '192.168.1.40' }),
          fieldOf('port', 'Port', f.port, fe.port, (e) => set({ port: e.target.value.replace(/\D/g, '').slice(0, 5) }), { ph: '9100' }),
        ]
      : [
          fieldOf('addr', f.conn === 'bt' ? 'Adresse Bluetooth' : 'Port USB', f.addr, fe.addr, (e) => set({ addr: e.target.value.slice(0, 17) }), {
            wide: true,
            ph: f.conn === 'bt' ? '00:1B:7F:3A:22:C1' : 'USB001',
          }),
        ];
  addrF.push(fieldOf('model', 'Modèle', f.model, undefined, (e) => set({ model: e.target.value.slice(0, 32) }), { wide: true, ph: 'Ex. Epson TM-T20III' }));
  const pf = {
    kicker: f.mode === 'new' ? 'Nouvelle imprimante' : 'Imprimante',
    title: f.name.trim() || (f.mode === 'new' ? 'Sans nom' : 'Imprimante'),
    titleColor: f.name.trim() ? 'var(--ink)' : 'var(--ink3)',
    dests: PRD.map(([k, label, d1, d2]) => {
      const on = f.dests.includes(k);
      return {
        label,
        d1,
        d2,
        on,
        bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
        color: on ? 'var(--accentInk)' : 'var(--ink)',
        ring: on ? 'inset 0 0 0 1.5px var(--accent)' : fe.dests ? 'inset 0 0 0 1.5px var(--danger)' : 'none',
        ckS: on ? 1 : 0.4,
        ckOp: on ? 1 : 0,
        tap: () => set({ dests: on ? f.dests.filter((x) => x !== k) : [...f.dests, k] }),
      };
    }),
    destTag: f.dests.length ? `${f.dests.length} sélectionnée${f.dests.length > 1 ? 's' : ''}` : 'Obligatoire',
    destMsg:
      fe.dests ||
      (f.dests.length
        ? `Imprime : ${f.dests.map((x) => PRDMAP[x]).join(', ')}${overlap.length ? ` · aussi sur ${overlap.join(', ')}` : ''}`
        : 'Touchez une ou plusieurs destinations'),
    destMsgColor: fe.dests ? 'var(--dangerInk)' : 'var(--ink2)',
    connHint: {
      usb: `Branchée directement sur ce terminal (${d.termName}).`,
      lan: 'Sur le réseau local de la branche · adresse IP fixe recommandée.',
      bt: 'Appairée en Bluetooth avec ce terminal · idéale pour une imprimante mobile.',
    }[f.conn],
    on: f.on,
    onTitle: f.on ? 'Imprimante active' : 'Imprimante désactivée',
    onSub: f.on ? 'Reçoit les bons de ses destinations' : 'Aucun bon ne lui est envoyé',
    onTrack: f.on ? 'var(--accent)' : 'var(--ink3)',
    onKnob: f.on ? '22px' : '0px',
    adv: f.adv,
    advRot: f.adv ? '180deg' : '0deg',
    advSub:
      fe.addr || fe.port
        ? 'Adresse à corriger'
        : `${CONNMAP[f.conn]}${f.addr ? ' · ' + f.addr : ''} · ${f.width} mm · ${f.copies} copie${f.copies > 1 ? 's' : ''}`,
    advSubColor: fe.addr || fe.port ? 'var(--dangerInk)' : 'var(--ink2)',
    copies: f.copies,
    decOp: f.copies > 1 ? 1 : 0.35,
    incOp: f.copies < 3 ? 1 : 0.35,
    cut: f.cut,
    cutTrack: f.cut ? 'var(--accent)' : 'var(--ink3)',
    cutKnob: f.cut ? '22px' : '0px',
    canDel: f.mode === 'edit',
    normal: !f.discard,
    discard: f.discard,
    saveLabel: f.busy ? 'Enregistrement…' : f.mode === 'new' ? 'Ajouter l’imprimante' : 'Enregistrer',
  };

  const sheet = sheetVals(d, s, a);
  return {
    stRef: refs.stRef,
    stPaneRef: refs.stPaneRef,
    prRef: refs.prRef,
    prBodyRef: refs.prBodyRef,
    stOp: inS ? 1 : 0,
    stX: inS ? '0px' : '28px',
    stPE: inS ? 'auto' : 'none',
    stVis: inS ? 'visible' : 'hidden',
    stTrans: inS
      ? 'opacity 260ms ease, transform 400ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 0s'
      : 'opacity 220ms ease, transform 340ms cubic-bezier(.2,.9,.25,1), visibility 0s linear 340ms',
    stSubtitle: `${d.branchName} · ${d.termName} · ${can ? (d.accessBy ? `accès accordé par ${d.accessBy}` : 'accès manager') : 'lecture seule'}`,
    stNav: [PRINTERS_NAV].map((x) => ({ id: x.id, name: x.name, d1: x.d[0], d2: x.d[1] ?? '', d3: x.d[2] ?? '', cur: 'page' as const, color: 'var(--ink)', dotOp: 0, dotS: 0.3, tap: () => undefined })),
    stThumbY: 0,
    stScopes: [
      { name: 'Branche', sub: d.branchName, d: SCD.branch },
      { name: 'Terminal', sub: d.termName, d: SCD.term },
    ],
    stAccessNote: can
      ? 'Accès manager · les imprimantes de la branche sont modifiables. Les autres réglages se gèrent depuis le tableau de bord du propriétaire.'
      : 'Lecture seule · un responsable peut valider les modifications avec son code PIN.',
    stHead: { name: 'Imprimantes', sub: `${prs.length} configurée${prs.length > 1 ? 's' : ''} · ${prOn} active${prOn > 1 ? 's' : ''}` },
    stIs: { general: false, site: false, printers: true, tickets: false, payments: false, appearance: false, security: false, sync: false },
    prNew: a.prNew,
    prNewOp: can ? 1 : 0.45,
    prRows,
    prWarn: prs.length > 0 && missing.length > 0,
    prWarnMsg: `Aucune imprimante active pour : ${missing.join(', ')}. Les bons concernés restent à l’écran cuisine (KDS) ou en attente.`,
    prPE: s.prScrim ? 'auto' : 'none',
    prVis: s.prOpen ? 'visible' : 'hidden',
    prScrim: s.prScrim ? 1 : 0,
    closePr: () => a.closePr(),
    prSave: a.prSave,
    prDel: a.prDel,
    pf,
    pfName: [fieldOf('name', 'Nom de l’imprimante', f.name, fe.name, (e) => set({ name: e.target.value.slice(0, 28) }), { ph: 'Ex. Cuisine, Bar, Terrasse' })],
    pfConn: seg(CONN, f.conn, (v) => set({ conn: v, addr: v === f.conn ? f.addr : v === 'usb' ? 'USB001' : '', port: v === 'lan' ? f.port || '9100' : '' })),
    pfAddr: addrF,
    pfWidth: seg<number>(
      [
        [58, '58 mm'],
        [80, '80 mm'],
      ],
      f.width,
      (v) => set({ width: v as PaperWidthMm }),
    ),
    pfOnTog: () => set({ on: !f.on }),
    pfAdvTog: () => a.setS((st) => (st.pr ? { pr: { ...st.pr, adv: !st.pr.adv } } : null)),
    pfCopDec: () => set({ copies: Math.max(1, f.copies - 1) }),
    pfCopInc: () => set({ copies: Math.min(3, f.copies + 1) }),
    pfCutTog: () => set({ cut: !f.cut }),
    pfKeep: () => a.setS((st) => (st.pr ? { pr: { ...st.pr, discard: false } } : null)),
    pfDiscard: () => a.closePr(true),
    stRo: toastRo,
    ...sheet,
    sheetRef: refs.sheetRef,
    sheetInnerRef: refs.sheetInnerRef,
  };
}

function sheetVals(d: SettingsData, s: SettingsUi, a: SettingsActions) {
  const sh0 = s.sheet;
  const p = sh0 ? d.catalog.get(sh0.pid) : undefined;
  type Chip = { label: string; on: boolean; bg: string; color: string; ring: string; tap: () => void };
  type Opt = Chip & { delta: string; hasDelta: boolean; deltaColor: string };
  // Modifier groups (the design's "Personnaliser") are not in the cloud catalog yet: the sheet keeps its markup, empty.
  type Group = { id: string; name: string; tag: string; tagColor: string; opts: Opt[] };
  let sh = { name: '', desc: '', cat: '', base: '', bg: 'var(--canvas)', groups: [] as Group[], chips: [] as Chip[], text: '', qty: 1, total: '', cta: '', ctaOp: 1, isEdit: false, headline: '' };
  if (sh0 && p) {
    const cat = d.catName(p);
    const chips = noteSet(cat).map((label) => {
      const on = sh0.chips.includes(label);
      return {
        label,
        on,
        bg: on ? 'var(--accentSoft)' : 'var(--sunken)',
        color: on ? 'var(--accentInk)' : 'var(--ink)',
        ring: on ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
        tap: () => a.setS((st) => (st.sheet ? { sheet: { ...st.sheet, chips: on ? st.sheet.chips.filter((x) => x !== label) : [...st.sheet.chips, label] } } : null)),
      };
    });
    sh = {
      name: p.name,
      desc: sh0.sent ? `${sh0.sent} déjà envoyé${sh0.sent > 1 ? 's' : ''} en préparation · une nouvelle instruction part avec le prochain envoi.` : '',
      cat,
      base: fmt(p.priceMinor),
      bg: 'var(--canvas)',
      groups: [],
      chips,
      text: sh0.text,
      qty: sh0.qty,
      total: fmt(p.priceMinor * sh0.qty),
      cta: sh0.edit ? 'Mettre à jour' : 'Ajouter au ticket',
      ctaOp: 1,
      isEdit: sh0.edit,
      headline: sh0.edit ? 'Modifier l’article' : 'Instructions',
    };
  }
  const qty = (dq: number) => () =>
    a.setS((st) => (st.sheet ? { sheet: { ...st.sheet, qty: Math.max(Math.max(1, st.sheet.sent), Math.min(99, st.sheet.qty + dq)) } } : null));
  return {
    shPE: s.shScrim ? 'auto' : 'none',
    shVis: s.shOpen ? 'visible' : 'hidden',
    shScrim: s.shScrim ? 1 : 0,
    closeSheet: () => a.closeSheet(),
    sh,
    sheetConfirm: a.sheetConfirm,
    sheetDec: qty(-1),
    sheetInc: qty(1),
    sheetText: (e: ChangeEvent<HTMLInputElement>) => {
      const v = e.target.value.slice(0, MAX_NOTE);
      a.setS((st) => (st.sheet ? { sheet: { ...st.sheet, text: v } } : null));
    },
    sheetRemove: a.sheetRemove,
  };
}
