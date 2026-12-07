import { describe, expect, it } from 'vitest';
import { clearInvite, codeBody, groupKey, pathOf, readInvite, routeOf, saveInvite, tokenOf } from './route';

const T = 'A'.repeat(43);

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe('auth routes', () => {
  it('maps mailed link paths under /app/auth', () => {
    expect(routeOf('/app/auth/accept-invite')).toBe('accept-invite');
    expect(routeOf('/app/auth/join/')).toBe('join');
    expect(routeOf('/app/auth/verify-email')).toBe('verify-email');
    expect(routeOf('/app/auth/reset-password')).toBe('reset-password');
    expect(routeOf('/app/auth/forgot-password')).toBe('forgot-password');
    expect(routeOf('/app/')).toBeNull();
    expect(routeOf('/auth/join')).toBeNull();
    expect(routeOf('/app/auth/unknown')).toBeNull();
    expect(pathOf('register')).toBe('/app/auth/register');
    expect(pathOf(null)).toBe('/app/');
  });

  it('accepts only well-formed fragment tokens', () => {
    expect(tokenOf('#token=' + T)).toBe(T);
    expect(tokenOf('#token=abc')).toBeNull();
    expect(tokenOf('#token=' + T + '&x=1')).toBeNull();
    expect(tokenOf('#token=' + 'A'.repeat(39) + '<')).toBeNull();
    expect(tokenOf('')).toBeNull();
  });

  it('keeps a pending invitation at most 72 hours', () => {
    const s = memory();
    const now = 1_000_000_000_000;
    saveInvite(s, { kind: 'member', token: T, savedAt: now });
    expect(readInvite(s, now + 3600_000)).toEqual({ kind: 'member', token: T, savedAt: now });
    expect(readInvite(s, now + 72 * 3600_000)).toBeNull();
    expect(s.m.size).toBe(0); // expired entries are removed
    saveInvite(s, { kind: 'owner', token: T, savedAt: now });
    clearInvite(s);
    expect(readInvite(s, now)).toBeNull();
    s.setItem('pos-owner-invite', '{"kind":"admin","token":"x","savedAt":1}');
    expect(readInvite(s, now)).toBeNull();
    expect(readInvite(null, now)).toBeNull();
  });

  it('formats keys and reads code fields', () => {
    expect(groupKey('ABCDEFGHIJKLMNOP')).toBe('ABCD EFGH IJKL MNOP');
    expect(codeBody(' 123 456 ')).toEqual({ code: '123456', recoveryCode: null });
    expect(codeBody('abcd-efgh-ijkl-mnop')).toEqual({ code: null, recoveryCode: 'abcd-efgh-ijkl-mnop' });
  });
});
