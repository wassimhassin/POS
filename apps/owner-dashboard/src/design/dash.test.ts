import { describe, expect, it } from 'vitest';
import { periodOf } from './context';
import { addDays, chg, delta, diffDays, dt, parseP, tnd } from './dash';

// Phase 2.4H (doc 29): the dashboard's period and money arithmetic (branch-local days, TND with 3 decimals).
const sp = (s: string) => s.replace(/[  ]/g, ' ');

describe('periods on branch-local days', () => {
  it('compares today with the same weekday last week', () => {
    const p = periodOf('today', '2026-12-04', '', '');
    expect([p.from, p.to, p.prevFrom, p.prevTo, p.kind]).toEqual(['2026-12-04', '2026-12-04', '2026-11-27', '2026-11-27', 'hour']);
  });
  it('compares 7 days with the 7 days before, without overlap', () => {
    const p = periodOf('7d', '2026-12-04', '', '');
    expect([p.from, p.to, p.prevFrom, p.prevTo, p.kind]).toEqual(['2026-11-28', '2026-12-04', '2026-11-21', '2026-11-27', 'day']);
    expect(diffDays(p.to, p.from)).toBe(diffDays(p.prevTo, p.prevFrom));
  });
  it('compares the month to date with the same days of the previous month', () => {
    const p = periodOf('month', '2026-12-04', '', '');
    expect([p.from, p.to, p.prevFrom, p.prevTo]).toEqual(['2026-12-01', '2026-12-04', '2026-11-01', '2026-11-04']);
  });
  it('clamps a long month-to-date into the previous month (31 March → February)', () => {
    const p = periodOf('month', '2027-03-31', '', '');
    expect([p.from, p.to]).toEqual(['2027-03-01', '2027-03-31']);
    expect(p.prevTo < p.from).toBe(true);
    expect(diffDays(p.prevTo, p.prevFrom)).toBe(30);
  });
  it('compares a custom range with the same number of days just before; weeks beyond 35 days', () => {
    const p = periodOf('custom', '2026-12-04', '2026-09-01', '2026-11-30');
    expect([p.prevTo, p.prevFrom]).toEqual(['2026-08-31', addDays('2026-08-31', -90)]);
    expect(p.kind).toBe('week');
  });
});

describe('money', () => {
  it('formats millimes as DT with 3 decimals', () => {
    expect(sp(dt(1284500))).toBe('1 284,500');
    expect(sp(dt(5))).toBe('0,005');
    expect(sp(tnd(0))).toBe('0,000');
  });
  it('parses prices to millimes without float drift', () => {
    expect(parseP('4,5')).toBe(4500);
    expect(parseP('0.105')).toBe(105);
    expect(parseP('12,345')).toBe(12345);
    expect(parseP('1,2345')).toBeNaN();
    expect(parseP('abc')).toBeNaN();
  });
  it('computes evolutions only against a non-zero previous value', () => {
    expect(chg(110, 100)).toBeCloseTo(10);
    expect(chg(5, 0)).toBeNull();
    expect(delta(null).txt).toBe('—');
    expect(sp(delta(-12.34).txt)).toBe('−12,3 %');
    expect(delta(-5, true).c).toBe('var(--pos)');
  });
});
