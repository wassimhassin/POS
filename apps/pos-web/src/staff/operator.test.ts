import { describe, expect, it } from 'vitest';
import { BridgeError } from '../bridge/bridge';
import type { OperatorInfo, OperatorState } from '../bridge/contracts';
import { catalogChanged } from '../gateway/shared';
import { hasPermission, initials, isLocked, pinFailure, pressKey, roleLabel, validReason } from './operator';

const lina: OperatorInfo = { id: 's1', name: 'Lina Ben Salah', role: 'serveur', permissions: ['orders'] };
const state = (required: boolean, current: OperatorInfo | null): OperatorState => ({ required, pinLength: 4, current, known: true });

describe('staff PIN helpers', () => {
  it('masks input to the PIN length and supports erase / clear', () => {
    let b = '';
    for (const k of ['1', '2', 'x', '3', '4', '5']) b = pressKey(b, k, 4);
    expect(b).toBe('1234');
    expect(pressKey(b, '⌫', 4)).toBe('123');
    expect(pressKey(b, 'Backspace', 4)).toBe('123');
    expect(pressKey(b, 'C', 4)).toBe('');
    expect(pressKey('', '⌫', 4)).toBe('');
  });

  it('locks the till only when the branch has staff, nobody is signed in and the gateway is connected', () => {
    expect(isLocked(state(true, null), true)).toBe(true);
    expect(isLocked(state(true, lina), true)).toBe(false);
    expect(isLocked(state(false, null), true)).toBe(false);
    expect(isLocked(state(true, null), false)).toBe(false);
    expect(isLocked(null, true)).toBe(false);
  });

  it('checks permissions and presents operators', () => {
    expect(hasPermission(lina, 'orders')).toBe(true);
    expect(hasPermission(lina, 'orders.cancel')).toBe(false);
    expect(hasPermission(null, 'orders')).toBe(false);
    expect(initials('Lina Ben Salah')).toBe('LS');
    expect(initials('sami')).toBe('SA');
    expect(roleLabel('manager')).toBe('Manager');
  });

  it('maps gateway rejections to dialog outcomes', () => {
    expect(pinFailure(new BridgeError('pin_locked', 'Trop d’essais'))).toEqual({ ok: false, message: 'Trop d’essais', locked: true });
    expect(pinFailure(new BridgeError('pin_invalid', 'Code incorrect.'))).toMatchObject({ ok: false, locked: false });
    expect(pinFailure(new BridgeError('gateway_unavailable', 'x')).ok).toBe(false);
  });

  it('requires a cancellation reason of at most 200 characters', () => {
    expect(validReason('  ')).toBe(false);
    expect(validReason('Client parti')).toBe(true);
    expect(validReason('x'.repeat(201))).toBe(false);
  });

  it('reloads the product grid on the first snapshot and on every new catalog revision', () => {
    expect(catalogChanged(undefined, null)).toBe(true);
    expect(catalogChanged(null, null)).toBe(false);
    expect(catalogChanged(null, 3)).toBe(true);
    expect(catalogChanged(3, 3)).toBe(false);
    expect(catalogChanged(3, 4)).toBe(true);
  });
});
