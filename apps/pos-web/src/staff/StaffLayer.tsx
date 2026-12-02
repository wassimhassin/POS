import { useCallback, useEffect, useState } from 'react';
import { call, logToHost } from '../bridge/bridge';
import type { GatewaySnapshot, SharedOrder } from '../bridge/contracts';
import { newOperationId, orderTitle } from '../gateway/shared';
import { CancelOrderDialog } from './CancelOrderDialog';
import { RefundDialog } from '../checkout/RefundDialog';
import { fmt } from '../checkout/checkoutMath';
import type { PaymentMethod } from '../bridge/contracts';
import { AUTO_LOCK_MS, hasPermission, isLocked, type PinOutcome, pinFailure } from './operator';
import { PinDialog } from './PinDialog';

type Notify = (tone: 'ok' | 'warning' | 'danger', text: string) => void;

/**
 * Phase 2.2C (doc 20): the till's staff flows over the gateway snapshot.
 *  - Lock screen whenever the branch has staff and nobody is signed in (also after a revocation pushed by the gateway).
 *  - Change of operator, manual lock, automatic lock after inactivity (the order in progress is kept).
 *  - Cancellation of a shared order: reason, then a manager's PIN when the operator lacks orders.cancel.
 */
export function useStaff(gateway: GatewaySnapshot | null, notify: Notify) {
  const operator = gateway?.operator ?? null;
  const current = operator?.current ?? null;
  const connected = gateway?.status.state === 'connected';
  const [switching, setSwitching] = useState(false);
  const [unlocking, setUnlocking] = useState(false); // keeps the lock dialog for its success animation
  const [cancel, setCancel] = useState<{ order: SharedOrder; step: 'reason' | 'approve'; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refund, setRefund] = useState<{ order: SharedOrder; step: 'form' | 'approve'; method: PaymentMethod; amount: number; reason: string } | null>(null);

  const lock = useCallback(async (reason: 'lock' | 'logout' = 'lock') => {
    try {
      await call('operator.lock', { reason });
    } catch (e) {
      logToHost('warn', 'Till lock failed', e instanceof Error ? e.message : String(e));
    }
  }, []);

  // Automatic lock after inactivity while someone is signed in.
  useEffect(() => {
    if (!current) return;
    let timer = setTimeout(() => void lock(), AUTO_LOCK_MS);
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void lock(), AUTO_LOCK_MS);
    };
    window.addEventListener('pointerdown', reset, { passive: true });
    window.addEventListener('keydown', reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [current, lock]);

  const signIn = useCallback(async (pin: string): Promise<PinOutcome> => {
    try {
      const snapshot = await call('operator.login', { pin });
      const name = snapshot.operator.current?.name ?? '';
      return { ok: true, message: `Bienvenue, ${name.split(' ')[0]}` };
    } catch (e) {
      return pinFailure(e);
    }
  }, []);

  const cancelOrder = useCallback(
    async (order: SharedOrder, reason: string, approvalToken: string | null) => {
      const r = await call('shared.cancel', { operationId: newOperationId(), orderId: order.id, expectedVersion: order.version, reason, approvalToken });
      notify('ok', `${orderTitle(r.order)} annulée${r.order.cancelApprovedByName ? ` (autorisée par ${r.order.cancelApprovedByName})` : ''}.`);
    },
    [notify],
  );

  const requestCancel = useCallback((order: SharedOrder) => setCancel({ order, step: 'reason', reason: '' }), []);

  const confirmReason = useCallback(
    async (reason: string) => {
      if (!cancel) return;
      if (hasPermission(current, 'orders.cancel')) {
        setBusy(true);
        try {
          await cancelOrder(cancel.order, reason, null);
          setCancel(null);
        } catch (e) {
          notify('danger', e instanceof Error ? e.message : String(e));
        } finally {
          setBusy(false);
        }
        return;
      }
      setCancel({ ...cancel, step: 'approve', reason });
    },
    [cancel, current, cancelOrder, notify],
  );

  const approve = useCallback(
    async (pin: string): Promise<PinOutcome> => {
      if (!cancel) return { ok: false, message: 'Aucune annulation en cours.', locked: false };
      try {
        const approval = await call('operator.authorize', { pin, action: 'orders.cancel', orderId: cancel.order.id });
        try {
          await cancelOrder(cancel.order, cancel.reason, approval.token);
        } catch (e) {
          // Authorized, but the cancellation itself was refused (e.g. the order changed): reported, dialog closes.
          notify('danger', e instanceof Error ? e.message : String(e));
          return { ok: true, message: `Autorisé par ${approval.approverName}` };
        }
        return { ok: true, message: `Annulation autorisée · ${approval.approverName.split(' ')[0]}` };
      } catch (e) {
        return pinFailure(e);
      }
    },
    [cancel, cancelOrder, notify],
  );

  // Phase 2.4A: refunds always need a PIN (the operator's own with the refunds permission, otherwise a manager's).
  const requestRefund = useCallback((order: SharedOrder) => setRefund({ order, step: 'form', method: 'cash', amount: 0, reason: '' }), []);

  const approveRefund = useCallback(
    async (pin: string): Promise<PinOutcome> => {
      if (!refund) return { ok: false, message: 'Aucun remboursement en cours.', locked: false };
      try {
        const approval = await call('operator.authorize', { pin, action: 'refunds', orderId: refund.order.id });
        try {
          const latest = gateway?.orders.find((o) => o.id === refund.order.id) ?? refund.order;
          const r = await call('checkout.refund', {
            operationId: newOperationId(),
            orderId: latest.id,
            expectedVersion: latest.version,
            method: refund.method,
            amountMinor: refund.amount,
            reason: refund.reason,
            approvalToken: approval.token,
          });
          notify('ok', `${orderTitle(r.order)} : ${fmt(refund.amount)} DT remboursés (autorisé par ${approval.approverName}).`);
        } catch (e) {
          notify('danger', e instanceof Error ? e.message : String(e));
          return { ok: true, message: `Autorisé par ${approval.approverName}` };
        }
        return { ok: true, message: `Remboursement autorisé · ${approval.approverName.split(' ')[0]}` };
      } catch (e) {
        return pinFailure(e);
      }
    },
    [refund, gateway?.orders, notify],
  );

  const locked = isLocked(operator, connected);
  const required = !!operator?.required;
  useEffect(() => {
    if (locked) {
      setSwitching(false);
      setCancel(null);
      setRefund(null);
      setUnlocking(true);
    } else if (!required || !connected) {
      setUnlocking(false); // staff removed or gateway lost: no stale lock dialog
    }
  }, [locked, required, connected]);

  const now = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const terminal = gateway?.status.terminalName ?? 'Caisse';
  const branch = gateway?.status.branchName ?? '';

  const layer = (
    <>
      {(locked || unlocking) && !switching && (
        <PinDialog
          kicker={`${terminal} · ${now}`}
          title="Caisse verrouillée"
          reason="La commande en cours est conservée. Saisissez votre code PIN pour reprendre le service."
          head="Code PIN"
          headSub={branch ? `Personnel de la succursale ${branch}` : 'Personnel de la succursale'}
          icon="lock"
          operatorLabel="Dernier opérateur"
          operator={null}
          pinLength={operator?.pinLength ?? 4}
          canCancel={false}
          onSubmit={signIn}
          onDone={() => setUnlocking(false)}
        />
      )}
      {switching && (
        <PinDialog
          kicker="Session"
          title="Changer d’opérateur"
          reason={`La session de ${current?.name.split(' ')[0] ?? 'l’opérateur actuel'} sera fermée. La commande en cours est conservée.`}
          head="Code PIN du nouvel opérateur"
          headSub="Le code identifie votre compte"
          icon="swap"
          operatorLabel="Opérateur actuel"
          operator={current}
          pinLength={operator?.pinLength ?? 4}
          canCancel
          onSubmit={signIn}
          onCancel={() => setSwitching(false)}
          onDone={() => setSwitching(false)}
        />
      )}
      {cancel?.step === 'reason' && (
        <CancelOrderDialog
          order={cancel.order}
          needsApproval={!hasPermission(current, 'orders.cancel')}
          busy={busy}
          onConfirm={(reason) => void confirmReason(reason)}
          onClose={() => setCancel(null)}
        />
      )}
      {cancel?.step === 'approve' && (
        <PinDialog
          kicker="Autorisation requise"
          title={`Annulation n°${cancel.order.number}`}
          reason={`Motif : ${cancel.reason}. Un responsable autorisé valide l’annulation avec son code PIN (usage unique).`}
          head="Code PIN d’un responsable"
          headSub="Autorisation à usage unique"
          icon="shield"
          operatorLabel="Demandée par"
          operator={current}
          pinLength={operator?.pinLength ?? 4}
          canCancel
          onSubmit={approve}
          onCancel={() => setCancel(null)}
          onDone={() => setCancel(null)}
        />
      )}
      {refund?.step === 'form' && (
        <RefundDialog
          order={gateway?.orders.find((o) => o.id === refund.order.id) ?? refund.order}
          needsApproval={!hasPermission(current, 'refunds')}
          busy={busy}
          onConfirm={(method, amount, reason) => setRefund({ ...refund, step: 'approve', method, amount, reason })}
          onClose={() => setRefund(null)}
        />
      )}
      {refund?.step === 'approve' && (
        <PinDialog
          kicker={hasPermission(current, 'refunds') ? 'Opération sensible' : 'Autorisation requise'}
          title={`Remboursement n°${refund.order.number}`}
          reason={`${fmt(refund.amount)} DT · motif : ${refund.reason}. Chaque remboursement se confirme par code PIN et apparaît dans l’historique.`}
          head={hasPermission(current, 'refunds') ? 'Confirmez avec votre code PIN' : 'Code PIN d’un responsable'}
          headSub="Confirmation à usage unique"
          icon="shield"
          operatorLabel="Demandé par"
          operator={current}
          pinLength={operator?.pinLength ?? 4}
          canCancel
          onSubmit={approveRefund}
          onCancel={() => setRefund(null)}
          onDone={() => setRefund(null)}
        />
      )}
    </>
  );

  return { operator, current, locked, layer, lock, startSwitch: () => setSwitching(true), requestCancel, requestRefund };
}
