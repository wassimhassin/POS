import { describe, expect, it } from 'vitest';
import type { BranchStatus, GatewaySnapshot } from '../bridge/contracts';
import { businessLocked } from './BusinessLock';
import { canFinish, formatCode, gatewayUrl, isCompleteCode, normalizeCode, syncItems, syncPercent, validTerminalName } from './setup';

const snapshot = (state: string, op: Partial<GatewaySnapshot['operator']> = {}): GatewaySnapshot =>
  ({
    status: { state, terminalId: 't', terminalName: 'Caisse 1', branchName: 'Centre', gatewayUrl: 'https://127.0.0.1:7443/', lastError: null, since: '', pendingOperations: 0 },
    orders: [],
    notices: [],
    catalogRevision: null,
    operator: { required: false, pinLength: 4, current: null, known: false, ...op },
  }) as GatewaySnapshot;

const status = (over: Partial<BranchStatus> = {}): BranchStatus => ({
  branchName: 'Centre',
  businessName: 'Café',
  organizationName: 'Org',
  cloudLinked: true,
  cloudLastSuccessAt: '2026-12-02T10:00:00Z',
  cloudLastError: null,
  cloudPending: 0,
  catalogMode: 'cloud',
  catalogRevision: 3,
  activeProducts: 12,
  staffRevision: 2,
  staffMembers: 2,
  activeTerminals: 1,
  ...over,
});

describe('setup wizard helpers', () => {
  it('normalizes and groups one-time codes (no look-alike characters)', () => {
    expect(normalizeCode('abcde-fghjk mnpqr stvwx')).toBe('ABCDEFGHJKMNPQRSTVWX');
    expect(normalizeCode('IL0O1U')).toBe('');
    expect(formatCode('ABCDEFGHJKMNPQRSTVWX99')).toBe('ABCDE-FGHJK-MNPQR-STVWX');
    expect(isCompleteCode('ABCDE-FGHJK-MNPQR-STVWX')).toBe(true);
    expect(isCompleteCode('ABCDE')).toBe(false);
  });

  it('builds the gateway URL from an address typed by the operator', () => {
    expect(gatewayUrl('192.168.1.20')).toBe('https://192.168.1.20:7443/');
    expect(gatewayUrl('192.168.1.20:8443')).toBe('https://192.168.1.20:8443/');
    expect(gatewayUrl('https://caisse-1:7443/')).toBe('https://caisse-1:7443/');
    expect(gatewayUrl('http://192.168.1.20')).toBeNull();
    expect(gatewayUrl('192.168.1.20/x')).toBeNull();
    expect(gatewayUrl('')).toBeNull();
  });

  it('validates terminal names', () => {
    expect(validTerminalName(' Caisse 1 ')).toBe(true);
    expect(validTerminalName('  ')).toBe(false);
    expect(validTerminalName('x'.repeat(41))).toBe(false);
  });

  it('finishes only once connected with the cloud catalog and the staff list (possibly empty)', () => {
    expect(canFinish(syncItems(snapshot('connecting'), null))).toBe(false);
    expect(canFinish(syncItems(snapshot('connected'), status({ catalogMode: 'local', catalogRevision: null })))).toBe(false);
    expect(canFinish(syncItems(snapshot('connected'), status({ staffRevision: null })))).toBe(false);
    const empty = syncItems(snapshot('connected'), status({ staffMembers: 0 }));
    expect(empty.find((i) => i.key === 'staff')!.state).toBe('warn');
    expect(canFinish(empty)).toBe(true);
    const all = syncItems(snapshot('connected'), status());
    expect(canFinish(all)).toBe(true);
    expect(syncPercent(all)).toBe(100);
  });
});

describe('business lock', () => {
  it('locks an offline till unless an operator is signed in or the gateway confirmed there is no staff', () => {
    expect(businessLocked(null)).toBe(true);
    expect(businessLocked(snapshot('offline'))).toBe(true); // never heard from the gateway since start
    expect(businessLocked(snapshot('offline', { known: true, required: true }))).toBe(true);
    expect(businessLocked(snapshot('offline', { known: true, required: false }))).toBe(false);
    expect(businessLocked(snapshot('offline', { known: true, required: true, current: { id: 's', name: 'A', role: 'manager', permissions: [] } }))).toBe(false);
    expect(businessLocked(snapshot('connected', { known: true, required: true }))).toBe(false); // PIN screen instead
  });
});
