import { describe, expect, it } from 'vitest';
import type { CashReport, CashSession } from '../bridge/contracts';
import { parseRecv } from '../checkout/checkoutMath';
import { css } from '../lib/css';
import {
  compRows,
  compTotal,
  countRequest,
  countTotal,
  daysAgo,
  emptyCount,
  filterHistory,
  keyEdit,
  signed,
  stepPieces,
  zReport,
} from './registerMath';
import { buildRegisterVm, initialUi, type RegisterActions } from './registerVm';

const report = (over: Partial<CashReport> = {}): CashReport => ({
  ordersCount: 2,
  salesMinor: 42_005,
  cashSalesMinor: 34_672,
  cashPayments: 3,
  cardSalesMinor: 7_333,
  cardPayments: 1,
  refundsMinor: 0,
  cashRefundsMinor: 0,
  discountMinor: 0,
  cancelledCount: 0,
  cancelledMinor: 0,
  insMinor: 20_000,
  outsMinor: 25_000,
  partialOrders: 1,
  partialMinor: 4_005,
  partialCashMinor: 4_005,
  pendingOrders: 1,
  ...over,
});

const session = (over: Partial<CashSession> = {}): CashSession => ({
  id: 's1',
  code: 'Z-0001',
  number: 1,
  terminalId: 't1',
  terminalName: 'Caisse A',
  status: 'open',
  version: 4,
  floatMinor: 150_000,
  openNote: null,
  openedAt: '2026-12-02T08:00:00Z',
  openedByName: 'Amira Ben Salah',
  closedAt: null,
  closedByName: null,
  movements: [],
  report: report(),
  masked: false,
  expectedMinor: 179_672,
  countedMinor: null,
  diffMinor: null,
  balanced: null,
  countMode: null,
  counts: null,
  diffReason: null,
  approvedByName: null,
  recounts: 0,
  lastCount: null,
  ...over,
});

describe('register math (millimes)', () => {
  it('counts denominations exactly and sends only counted pieces', () => {
    const ct = { ...emptyCount(), counts: { b50: '2', b10: '1', p2: '4', p500: '1', p100: '3', p20: '' } };
    expect(countTotal(ct, parseRecv)).toBe(118_800);
    expect(countRequest(ct, parseRecv)).toEqual({ mode: 'denom', counts: { b50: 2, b10: 1, p2: 4, p500: 1, p100: 3 }, countedMinor: null });
    expect(countRequest(emptyCount(), parseRecv).counts).toEqual({ b20: 0 }); // an empty drawer is a count
    const manual = { ...emptyCount(), mode: 'manual' as const, manual: '119,8' };
    expect(countTotal(manual, parseRecv)).toBe(119_800);
    expect(countRequest(manual, parseRecv)).toEqual({ mode: 'manual', counts: null, countedMinor: 119_800 });
  });

  it('edits piece counts as the design does (4 digits, no comma, 0..9999)', () => {
    expect(keyEdit('', '7', true)).toBe('7');
    expect(keyEdit('9999', '1', true)).toBe('9999');
    expect(keyEdit('12', ',', true)).toBe('12');
    expect(keyEdit('12', '⌫', true)).toBe('1');
    expect(stepPieces('9999', 1)).toBe('9999');
    expect(stepPieces('1', -1)).toBe('');
    expect(stepPieces(undefined, 1)).toBe('1');
  });

  it('breaks the expected cash down so that it adds up to the gateway figure', () => {
    const s = session();
    expect(compTotal(s)).toBe(s.expectedMinor);
    expect(compRows(s).map((r) => [r.k, r.v])).toEqual([
      ['Fond de caisse', '150,000'],
      ['Ventes en espèces', '+ 30,667'],
      ['Espèces partielles', '+ 4,005'],
      ['Entrées', '+ 20,000'],
      ['Sorties', '− 25,000'],
    ]);
    const refunded = session({ report: report({ cashRefundsMinor: 1_500 }), expectedMinor: 178_172 });
    expect(compTotal(refunded)).toBe(refunded.expectedMinor);
    expect(compRows(refunded).some((r) => r.k === 'Remboursements espèces' && r.v === '− 1,500')).toBe(true);
    expect(signed(-200)).toBe('−0,200');
    expect(signed(0)).toBe('0,000');
  });

  it('never shows the expected amount or the difference in a blind report', () => {
    const closed = session({ status: 'closed', closedAt: '2026-12-02T16:00:00Z', countedMinor: 179_472, expectedMinor: 179_672, diffMinor: -200, diffReason: 'Erreur de rendu' });
    const mgr = zReport(closed, 'Café', 'Centre', { blind: false, dup: false }).secs.flatMap((s) => s.rows.map((r) => r.k));
    expect(mgr).toContain('Attendu');
    expect(mgr).toContain('Écart');
    const masked = session({ ...closed, masked: true, expectedMinor: null, diffMinor: null, balanced: false });
    const blind = zReport(masked, 'Café', 'Centre', { blind: true, dup: true });
    const keys = blind.secs.flatMap((s) => s.rows.map((r) => r.k));
    expect(keys).not.toContain('Attendu');
    expect(keys).not.toContain('Écart');
    expect(blind.doc).toBe('RAPPORT DE CLÔTURE · Z-0001');
    expect(blind.dup).toBe(true);
  });

  it('filters the history by date window, terminal, operator and text', () => {
    const now = new Date('2026-12-02T12:00:00');
    const all = [
      session({ id: 'a', code: 'Z-0003', openedAt: '2026-12-02T08:00:00' }),
      session({ id: 'b', code: 'Z-0002', terminalName: 'Caisse B', openedAt: '2026-11-29T08:00:00', openedByName: 'Youssef' }),
      session({ id: 'c', code: 'Z-0001', openedAt: '2026-10-01T08:00:00' }),
    ];
    const f = { q: '', date: 'all' as const, term: 'all', op: 'all' };
    expect(daysAgo('2026-12-01T23:59:00', now)).toBe(1);
    expect(filterHistory(all, { ...f, date: 'today' }, now).map((x) => x.id)).toEqual(['a']);
    expect(filterHistory(all, { ...f, date: 'week' }, now).map((x) => x.id)).toEqual(['a', 'b']);
    expect(filterHistory(all, { ...f, term: 'Caisse B' }, now).map((x) => x.id)).toEqual(['b']);
    expect(filterHistory(all, { ...f, op: 'Youssef' }, now).map((x) => x.id)).toEqual(['b']);
    expect(filterHistory(all, { ...f, q: 'z-0001' }, now).map((x) => x.id)).toEqual(['c']);
  });
});

describe('register view model', () => {
  const noop = () => {};
  const actions = new Proxy({}, { get: () => noop }) as unknown as RegisterActions;
  const refs = { rgRef: { current: null }, rgBodyRef: { current: null }, rgStepRef: { current: null }, rgMovRef: { current: null }, rgHDrRef: { current: null }, rgCfRef: { current: null }, rgHListRef: { current: null } };
  const data = (over = {}) => ({
    current: session(),
    sessions: [session()],
    orders: [],
    terminalName: 'Caisse A',
    branchName: 'Centre',
    bizName: 'Café',
    operator: null,
    manager: true,
    connected: true,
    pending: 0,
    now: new Date('2026-12-02T11:07:00Z'),
    theme: 'light' as const,
    parse: parseRecv,
    ...over,
  });

  it('shows the active session to a manager, with the exact expected cash', () => {
    const vm = buildRegisterVm(data(), { ...initialUi(), visible: true }, actions, refs);
    expect(vm.rg.showActive).toBe(true);
    expect(vm.rg.h1).toBe('Caisse ouverte');
    expect(vm.ac.canSee).toBe(true);
    expect(vm.ac.exp).toBe('179,672');
    expect(vm.ac.dur).toBe('3 h 07');
  });

  it('masks the expected cash for a cashier and asks for a manager PIN to withdraw or close', () => {
    const masked = session({ masked: true, expectedMinor: null });
    const ui = { ...initialUi(), visible: true, mov: { kind: 'out' as const, entry: '10', reason: 'Remise au coffre', note: '', err: null }, cmp: { counted: 1, expected: 2, diff: -1, recounts: 0 } };
    const vm = buildRegisterVm(data({ current: masked, sessions: [masked], manager: false }), ui, actions, refs);
    expect(vm.ac.masked).toBe(true);
    expect(vm.ac.exp).toBe('');
    expect(vm.mv.lock).toBe(true);
    expect(vm.cm.hasAuth).toBe(true);
    expect(vm.rc.ok).toBe('Valider avec un code PIN');
  });

  it('opens on the opening view without a session', () => {
    const vm = buildRegisterVm(data({ current: null, sessions: [] }), { ...initialUi(), openE: '150' }, actions, refs);
    expect(vm.rg.showOpen).toBe(true);
    expect(vm.op.okAmt).toBe('150,000 DT');
    expect(vm.op.quick.find((q) => q.label === '150 DT')?.bg).toBe('var(--accentSoft)');
  });
});

describe('css()', () => {
  it('parses design style strings, custom properties included', () => {
    expect(css('height:70px;flex:none;--x:1;font-family:\'Newsreader\',serif;')).toEqual({ height: '70px', flex: 'none', '--x': '1', fontFamily: "'Newsreader',serif" });
    expect(css('a:1')).toBe(css('a:1'));
  });
});
