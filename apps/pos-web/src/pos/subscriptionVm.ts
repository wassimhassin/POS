import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { call } from '../bridge/bridge';
import type { TillLicense } from '../bridge/contracts';
import type { QrBindings } from './qrVm';

/**
 * Phase 2.5 (doc 30): the subscription on the till, with the approved design's own network components (nwVals,
 * nwNotify, nwGuardSub): the status pill ("Abonnement expiré", "Période de grâce"), the notification card on every state
 * change ("Renouvellement dans … jours", "Utilisation hors ligne autorisée", "Abonnement expiré", "Abonnement actif") and the
 * alert dialog "Prise de commande suspendue" when an item is added while sales are suspended (then a short card, as the
 * design does within 20 s). The state comes from the gateway's signed license (bridge license.get, every minute); the
 * gateway enforces it whatever the UI shows.
 */

const E = 'cubic-bezier(.2,.9,.25,1)';
const I = {
  shield: 'M12 3l7 3v5.5c0 4.3-3 7.7-7 9.5-4-1.8-7-5.2-7-9.5V6z',
  warn: 'M12 3.5l9 16H3zM12 10v4M12 17h.01',
  ok: 'M5 12.5l4.5 4.5L19 7.5',
  info: 'M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17zM12 11v5M12 8h.01',
};
const TONE = {
  ok: ['var(--okSoft)', 'var(--ok)', I.ok],
  warn: ['var(--accentSoft)', 'var(--accentInk)', I.warn],
  err: ['var(--dangerSoft)', 'var(--dangerInk)', I.warn],
  info: ['var(--sunken)', 'var(--ink)', I.info],
} as const;
type Tone = keyof typeof TONE;
type Note = { key: string; tone: Tone; title: string; msg: string; sticky: boolean };
type Block = { kicker: string; title: string; body: string; kept: string };

const BLOCKED = new Set(['expired', 'suspended', 'unlicensed', 'invalid']);

export function useLicense(connected: boolean): TillLicense | null {
  const [lic, setLic] = useState<TillLicense | null>(null);
  useEffect(() => {
    if (!connected) return;
    let alive = true;
    const load = () =>
      call('license.get', {}, 8000)
        .then((l) => alive && setLic(l))
        .catch(() => undefined); // gateway unreachable: the last state stays (the pill says the gateway is down)
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [connected]);
  return lic;
}

/** The pill of the design's nwVals for subscription states (null: not a subscription state). */
export function licensePill(lic: TillLicense | null) {
  if (!lic) return null;
  if (BLOCKED.has(lic.state)) return { label: lic.label, icon: I.shield, bg: 'var(--dangerSoft)', color: 'var(--dangerInk)', dot: 'var(--danger)', spin: false };
  if (lic.state === 'grace') return { label: lic.label, icon: I.shield, bg: 'var(--accentSoft)', color: 'var(--accentInk)', dot: 'var(--accent)', spin: false };
  if (lic.state === 'renew') return { label: '', icon: 'M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.6 4.5 4.5 0 0 0 7 18.5z', bg: 'var(--sunken)', color: 'var(--ink2)', dot: 'var(--accent)', spin: false };
  return null;
}

export function useSubscriptionOverlay(lic: TillLicense | null, qr: QrBindings) {
  const noteRef = useRef<HTMLDivElement | null>(null);
  const blockRef = useRef<HTMLDivElement | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [block, setBlock] = useState<Block | null>(null);
  const prev = useRef<string | null>(null);
  const lastBlock = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const notify = useCallback((n: Note) => {
    clearTimeout(timer.current);
    setNote(n);
    if (!n.sticky) timer.current = setTimeout(() => setNote((c) => (c?.key === n.key ? null : c)), 4800);
  }, []);

  // nwNotify on every state change (the design's componentDidUpdate on n.sub).
  useEffect(() => {
    if (!lic) return;
    const was = prev.current;
    prev.current = lic.state;
    if (was === lic.state) return;
    if (lic.state === 'renew') notify({ key: 'sub', tone: 'info', title: 'Renouvellement proche', msg: `${lic.detail}.`, sticky: false });
    else if (lic.state === 'grace')
      notify({ key: 'sub', tone: 'warn', title: lic.detail.startsWith('Paiement') ? 'Paiement de l’abonnement attendu' : 'Utilisation hors ligne autorisée', msg: `${lic.detail}.`, sticky: false });
    else if (BLOCKED.has(lic.state))
      notify({ key: 'sub', tone: 'err', title: lic.label, msg: 'Prise de commande suspendue. Historique, rapports et clôture restent accessibles selon vos droits.', sticky: true });
    else if (lic.state === 'ok' && was && was !== 'pending') notify({ key: 'sub', tone: 'ok', title: 'Abonnement actif', msg: `${lic.detail}.`, sticky: false });
  }, [lic, notify]);

  useLayoutEffect(() => {
    if (note) noteRef.current?.animate([{ opacity: 0, transform: 'translateY(-10px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: E });
  }, [note]);
  useLayoutEffect(() => {
    if (block)
      blockRef.current?.animate([{ opacity: 0, transform: 'translateY(-50%) translateY(18px) scale(.96)' }, { opacity: 1, transform: 'translateY(-50%)' }], {
        duration: 360,
        easing: 'cubic-bezier(.2,.9,.22,1)',
      });
  }, [block]);

  /** nwGuardSub: true when the sale is refused (dialog, then a short card within 20 s). */
  const guardSale = useCallback(() => {
    if (!lic || lic.canSell) return false;
    if (Date.now() - lastBlock.current > 20_000) {
      lastBlock.current = Date.now();
      setBlock({
        kicker: lic.label,
        title: 'Prise de commande suspendue',
        body: `${lic.detail}. Renouvelez l’abonnement depuis votre espace client pour reprendre les ventes.`,
        kept: 'Aucune donnée n’est supprimée : commandes ouvertes, historique, rapports et clôture de caisse restent accessibles selon vos droits.',
      });
    } else notify({ key: 'sub-exp', tone: 'err', title: lic.label, msg: 'Ajout d’articles indisponible jusqu’au renouvellement.', sticky: false });
    return true;
  }, [lic, notify]);

  const close = useCallback(() => setBlock(null), []);
  useEffect(() => {
    if (!block) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), close());
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [block, close]);

  // The design shows one card and one dialog at a time: the subscription's take precedence over a QR card.
  const t = note ? TONE[note.tone] : null;
  const bindings: QrBindings = { ...qr };
  if (note && t) {
    Object.assign(bindings, {
      nwNoteVis: true,
      nwNoteRef: noteRef,
      nwNoteBg: t[0],
      nwNoteColor: t[1],
      nwNoteIcon: t[2],
      nwNoteTitle: note.title,
      nwNoteMsg: note.msg,
      nwNoteActs: [],
      nwNoteClose: () => setNote(null),
    });
  }
  if (block) {
    const b = TONE.err;
    Object.assign(bindings, {
      nwBlockVis: 'visible',
      nwBlockPE: 'auto',
      nwBlockScrim: 1,
      nwBlockRef: blockRef,
      nwbk: {
        ...qr.nwbk,
        kicker: block.kicker,
        title: block.title,
        body: block.body,
        kept: block.kept,
        pri: 'Compris',
        priTap: close,
        hasSec: false,
        sec: '',
        secTap: undefined,
        kColor: b[1],
        icon: I.shield,
        iBg: b[0],
        hasReasons: false,
        reasons: [],
      },
    });
  }
  return { bindings, guardSale, state: lic?.state ?? null, testState: note ? `${note.key}:${note.tone}` : '' };
}
