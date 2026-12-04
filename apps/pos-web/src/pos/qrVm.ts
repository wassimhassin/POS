import { type ChangeEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BridgeError, call } from '../bridge/bridge';
import type { QrDecisionResult, QrRequestInfo, QrRequestsSnapshot } from '../bridge/contracts';
import { fmt } from '../checkout/checkoutMath';
import { pad } from './posModel';
import { OD_REASONS } from './posVm';

/**
 * Phase 2.4F (doc 27): customer QR requests on the till, shown with the approved design's own network components: the
 * notification card (nwNote: a new request, "Accepter et envoyer" / "Refuser") and the alert dialog (nwBlock: refusal with
 * the cancellation dialog's reason chips, or why an acceptance was refused). Decisions are gateway operations (bridge
 * qr.accept / qr.reject) attributed to the signed-in operator; nothing is shown accepted before the gateway confirms.
 */

const E = 'cubic-bezier(.2,.9,.25,1)';
const I = {
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5a2 2 0 0 0 4 0',
  warn: 'M12 3.5l9 16H3zM12 10v4M12 17h.01',
};
const TONE = {
  warn: ['var(--accentSoft)', 'var(--accentInk)', I.bell],
  err: ['var(--dangerSoft)', 'var(--dangerInk)', I.warn],
} as const;
/** A dismissed card comes back after this delay while the request is still waiting. */
const SNOOZE_MS = 120_000;

type Block =
  | { kind: 'reject'; id: string; reason: string | null; note: string }
  | { kind: 'error'; title: string; body: string; kept: string };

export interface QrBindings {
  qrPending: number;
  nwNoteVis: boolean;
  nwNoteRef: RefObject<HTMLDivElement | null>;
  nwNoteBg: string;
  nwNoteColor: string;
  nwNoteIcon: string;
  nwNoteTitle: string;
  nwNoteMsg: string;
  nwNoteActs: { label: string; tap: () => void }[];
  nwNoteClose: () => void;
  nwBlockVis: string;
  nwBlockPE: string;
  nwBlockScrim: number;
  nwBlockRef: RefObject<HTMLDivElement | null>;
  nwbk: {
    kicker: string;
    title: string;
    body: string;
    kept: string;
    pri: string;
    priTap: (() => void) | undefined;
    hasSec: boolean;
    sec: string;
    secTap: (() => void) | undefined;
    kColor: string;
    icon: string;
    iBg: string;
    hasReasons: boolean;
    reasons: { label: string; on: boolean; bg: string; color: string; ring: string; ckW: string; tap: () => void }[];
    note: string;
    notePh: string;
    noteChange: (e: ChangeEvent<HTMLInputElement>) => void;
    noteRing: string;
  };
}

export const qrPlace = (r: QrRequestInfo) => `Table ${r.tableNumber ?? '?'}${r.spaceName ? ` · ${r.spaceName}` : ''}`;

export const qrSummary = (r: QrRequestInfo) =>
  `${r.customerName ? `${r.customerName} · ` : ''}${r.lines.map((l) => `${l.quantity}× ${l.name}${l.note ? ` (« ${l.note} »)` : ''}`).join(', ')} · ${fmt(r.totalMinor)} DT`;

/** The refusal reason sent to the gateway (and shown to the customer): the chip, plus the optional précision. */
export function rejectReason(reason: string | null, note: string): string | null {
  const n = note.trim();
  if (!reason || (reason === 'Autre' && !n)) return null;
  return (reason === 'Autre' ? n : n ? `${reason} · ${n}` : reason).slice(0, 120);
}

export function useQrOverlay(qr: QrRequestsSnapshot | null | undefined, say: (msg: string, tone?: 'ok' | 'info') => void): QrBindings {
  const noteRef = useRef<HTMLDivElement | null>(null);
  const blockRef = useRef<HTMLDivElement | null>(null);
  const [snoozed, setSnoozed] = useState<Record<string, number>>({});
  const [block, setBlock] = useState<Block | null>(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);

  const pending = (qr?.requests ?? []).filter((r) => r.status === 'pending').sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  const now = Date.now();
  const shown = pending.find((r) => (snoozed[r.id] ?? 0) <= now) ?? null;
  const blocked = block?.kind === 'reject' ? (pending.find((r) => r.id === block.id) ?? null) : null;

  // A snoozed card reappears on time; a refusal dialog closes when someone else decided meanwhile.
  useEffect(() => {
    const next = Math.min(...Object.values(snoozed).filter((t) => t > Date.now()), Infinity);
    if (!Number.isFinite(next)) return;
    const t = setTimeout(() => tick((n) => n + 1), next - Date.now() + 50);
    return () => clearTimeout(t);
  }, [snoozed]);
  useEffect(() => {
    if (block?.kind === 'reject' && !blocked) setBlock(null);
  }, [block, blocked]);

  // The design's entrances (nwNotify: 340 ms; nwBlockOpen: 360 ms).
  const shownId = shown?.id ?? null;
  useLayoutEffect(() => {
    // A previous card's exit (fill: forwards) must not keep the next one hidden.
    noteRef.current?.getAnimations?.().forEach((x) => x.cancel());
    if (shownId) noteRef.current?.animate([{ opacity: 0, transform: 'translateY(-10px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: E });
  }, [shownId]);
  const blockKey = block ? (block.kind === 'reject' ? block.id : block.title) : null;
  useLayoutEffect(() => {
    if (blockKey)
      blockRef.current?.animate([{ opacity: 0, transform: 'translateY(-50%) translateY(18px) scale(.96)' }, { opacity: 1, transform: 'translateY(-50%)' }], {
        duration: 360,
        easing: 'cubic-bezier(.2,.9,.22,1)',
      });
  }, [blockKey]);
  useEffect(() => {
    if (!block) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setBlock(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [block]);

  const failed = useCallback((e: unknown, what: string) => {
    const msg = e instanceof BridgeError || e instanceof Error ? e.message : String(e);
    setBlock({ kind: 'error', title: what, body: msg, kept: 'La demande reste en attente sur toutes les caisses et les téléphones : vous pouvez la refuser avec un motif.' });
  }, []);

  const accept = useCallback(
    async (r: QrRequestInfo) => {
      if (busy) return;
      setBusy(true);
      try {
        const res: QrDecisionResult = await call('qr.accept', { requestId: r.id });
        say(`Commande client acceptée · ${qrPlace(r)}${res.request.orderNumber ? ` · n° ${pad(res.request.orderNumber)}` : ''} · envoyée en préparation`, 'ok');
      } catch (e) {
        failed(e, 'Acceptation impossible');
      } finally {
        setBusy(false);
      }
    },
    [busy, failed, say],
  );

  const reject = useCallback(async () => {
    if (block?.kind !== 'reject' || !blocked || busy) return;
    const why = rejectReason(block.reason, block.note);
    if (!why) {
      say(block.reason === 'Autre' ? 'Précisez le motif du refus' : 'Choisissez un motif');
      return;
    }
    setBusy(true);
    try {
      await call('qr.reject', { requestId: blocked.id, reason: why });
      setBlock(null);
      say(`Commande client refusée · ${qrPlace(blocked)}`, 'ok');
    } catch (e) {
      failed(e, 'Refus impossible');
    } finally {
      setBusy(false);
    }
  }, [block, blocked, busy, failed, say]);

  const tone = TONE.warn;
  const bt = TONE.err;
  const empty: QrBindings['nwbk'] = {
    kicker: '', title: '', body: '', kept: '', pri: '', priTap: undefined, hasSec: false, sec: '', secTap: undefined,
    kColor: 'var(--ink)', icon: '', iBg: 'var(--sunken)', hasReasons: false, reasons: [], note: '', notePh: '', noteChange: () => undefined, noteRing: 'none',
  };
  let nwbk = empty;
  if (block?.kind === 'error') {
    nwbk = { ...empty, kicker: 'Commande client · QR', title: block.title, body: block.body, kept: block.kept, pri: 'Compris', priTap: () => setBlock(null), kColor: bt[1], icon: bt[2], iBg: bt[0] };
  } else if (block?.kind === 'reject' && blocked) {
    const b = block;
    nwbk = {
      ...empty,
      kicker: `Refuser · ${qrPlace(blocked)}`,
      title: 'Refuser la commande client ?',
      body: qrSummary(blocked),
      kept: 'Le motif est affiché au client sur son téléphone. Rien n’est envoyé en préparation ni ajouté à la table.',
      pri: busy ? 'Refus…' : 'Refuser la commande',
      priTap: () => void reject(),
      hasSec: true,
      sec: 'Retour',
      secTap: () => setBlock(null),
      kColor: bt[1],
      icon: bt[2],
      iBg: bt[0],
      hasReasons: true,
      reasons: OD_REASONS.map((label) => {
        const on = b.reason === label;
        return {
          label,
          on,
          bg: on ? 'var(--dangerSoft)' : 'var(--sunken)',
          color: on ? 'var(--dangerInk)' : 'var(--ink)',
          ring: on ? 'inset 0 0 0 1.5px var(--danger)' : 'none',
          ckW: on ? '16px' : '0px',
          tap: () => setBlock((x) => (x?.kind === 'reject' ? { ...x, reason: label } : x)),
        };
      }),
      note: b.note,
      notePh: b.reason === 'Autre' ? 'Précisez le motif (obligatoire)' : 'Précision facultative',
      noteChange: (e) => {
        const v = e.target.value.slice(0, 100);
        setBlock((x) => (x?.kind === 'reject' ? { ...x, note: v } : x));
      },
      noteRing: b.reason === 'Autre' && !b.note.trim() ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
    };
  }

  const more = pending.length - 1;
  return {
    qrPending: pending.length,
    nwNoteVis: !!shown && !block,
    nwNoteRef: noteRef,
    nwNoteBg: tone[0],
    nwNoteColor: tone[1],
    nwNoteIcon: tone[2],
    nwNoteTitle: shown ? `Commande client · ${qrPlace(shown)}${more > 0 ? ` · +${more} en attente` : ''}` : '',
    nwNoteMsg: shown ? qrSummary(shown) : '',
    nwNoteActs: shown
      ? [
          { label: busy ? 'Envoi…' : 'Accepter et envoyer', tap: () => void accept(shown) },
          { label: 'Refuser', tap: () => setBlock({ kind: 'reject', id: shown.id, reason: null, note: '' }) },
        ]
      : [],
    nwNoteClose: () => {
      if (!shown) return;
      const el = noteRef.current;
      const id = shown.id;
      const done = () => setSnoozed((s) => ({ ...s, [id]: Date.now() + SNOOZE_MS }));
      if (!el) return done();
      const a = el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-8px)' }], { duration: 220, easing: 'ease-in', fill: 'forwards' });
      a.onfinish = done;
    },
    nwBlockVis: block && (block.kind === 'error' || blocked) ? 'visible' : 'hidden',
    nwBlockPE: block && (block.kind === 'error' || blocked) ? 'auto' : 'none',
    nwBlockScrim: block && (block.kind === 'error' || blocked) ? 1 : 0,
    nwBlockRef: blockRef,
    nwbk,
  };
}
