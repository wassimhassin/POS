// End-to-end: Owner Dashboard authentication and onboarding (mailed links under /app/auth/…).
//
//   owner   - an owner invitation (CLI) is opened in a browser: the token leaves the address bar, the invitee creates an
//             account (password rules shown inline), verifies the address from the mailed link (a second use is refused),
//             signs in, must enable two-step verification (QR + key, a wrong code refused), keeps the recovery codes, and
//             the invitation is accepted: the dashboard opens as owner. Re-opening the used invitation is refused.
//   member  - the owner invites a manager from the dashboard's API; the member's journey ends in the dashboard with the
//             manager role. Then the password is forgotten: the reset link (single use, expired links refused) sets a new
//             password, every session is closed, sign-in requires the second factor.
//   tokens  - malformed, missing, unknown and expired links, an unknown address for "Mot de passe oublié" (same answer).
//   layout  - every screen at 1024×768, 1280×800, 1366×768, 1440×900, 1920×1080, tablets and phones, light and dark: no
//             horizontal scroll, nothing clipped or off-screen, 40 px touch targets on phones; the approved sign-in
//             composition (serif title, 46 px button, rise motion) on each screen; the saved theme applies before sign-in.
//
// Requires a Debug build of the cloud (scripts/build.ps1), local PostgreSQL binaries and Microsoft Edge.
// Usage: node tests/e2e/auth-onboarding.mjs   (E2E_SHOTS=<dir> for page screenshots; E2E_CLOUD_EXE to use another cloud build)

import { $, assert, assertEqual, base32, click, DESKTOPS, execFileSync, exists, launchEdge, log, mkdirSync, newPage, openSync, path, PHONES, randomBytes, readdirSync, readFileSync, runTest, shot, shotDir, sleep, spawn, spkiOf, TABLETS, totp, typeInto, viewport, waitForTcp, waitUntil, startPostgres, cloudExe } from './branchkit.mjs';
import { repoRoot } from './lib.mjs';

const port = 9100 + Math.floor(Math.random() * 600);
const origin = `https://127.0.0.1:${port}`;
const exe = process.env.E2E_CLOUD_EXE ?? cloudExe('Debug');
const PASSWORD = 'Un-mot-de-passe-solide-2026';
const NEW_PASSWORD = 'Encore-plus-solide-2026!';

const visible = (d, id) => exists(d, `[data-testid="${id}"]`);
const screen = (d, id, label = id) => waitUntil(() => visible(d, id), `screen ${label}`, 30_000);
const text = (d, sel) => $(d, `document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
const has = (d, s) => $(d, `document.body.innerText.includes(${JSON.stringify(s)})`);
/** Opens a link as a fresh page load, like a mailed link opening in the browser (never a same-document hash change). */
const go = async (d, url) => {
  await d.send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await d.send('Page.navigate', { url });
  await sleep(400);
};
const fill = (d, id, v) => typeInto(d, `[data-testid="${id}"]`, v);
const submit = (d, id) => click(d, `[data-testid="${id}"]`);
const step = () => Math.floor(Date.now() / 30_000);
/** A code of a step not used yet (codes are single-use per step on the server). */
async function freshCode(key, used) {
  while (step() <= used.step) await sleep(1000);
  used.step = step();
  return totp(base32(key), used.step);
}

/** The approved composition (sign-in screen): serif 40 px title, 46 px solid button, ≤ 400 px column entering with `rise`. */
const COMPOSITION = `(() => {
  const h = document.querySelector('h1'); const b = [...document.querySelectorAll('button')].find((x) => getComputedStyle(x).height === '46px');
  const col = h?.parentElement; const cs = col && getComputedStyle(col);
  return { serif: !!h && getComputedStyle(h).fontFamily.includes('Instrument Serif') && getComputedStyle(h).fontSize === '40px', button: !!b,
    column: !!cs && parseFloat(cs.width) <= 400.5 && cs.animationName === 'rise', em: !!h?.querySelector('em') };
})()`;

/** Horizontal overflow, clipped or off-screen controls, small touch targets on phones. */
const PROBLEMS = `(() => {
  const out = []; const W = innerWidth; const phone = W < 900 || innerHeight > W;
  if (document.documentElement.scrollWidth > W + 1) out.push('horizontal scroll ' + document.documentElement.scrollWidth);
  for (const e of document.querySelectorAll('button, input, h1, p, code, [data-testid="recovery-list"]')) {
    const r = e.getBoundingClientRect(); if (r.width < 1) continue;
    const label = (e.getAttribute('data-testid') || e.textContent || e.tagName).trim().slice(0, 28);
    if (r.left < -1 || r.right > W + 1) out.push('off-screen: ' + label);
    if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 2) out.push('clipped: ' + label);
    if ((e.tagName === 'H1' || e.tagName === 'P' || e.tagName === 'CODE') && e.scrollWidth > e.clientWidth + 2) out.push('text overflow: ' + label);
    if (phone && e.tagName === 'BUTTON' && r.height < 40) out.push('touch target ' + Math.round(r.height) + 'px: ' + label);
  }
  return [...new Set(out)].slice(0, 6);
})()`;

const SIZES = [...DESKTOPS, ...TABLETS, ...PHONES];
const problems = [];
async function layout(d, name, sizes = SIZES) {
  for (const theme of ['light', 'dark']) {
    await $(d, `document.documentElement.dataset.theme = '${theme}'`);
    for (const [w, h] of sizes) {
      await viewport(d, w, h);
      await sleep(250);
      const p = await $(d, PROBLEMS);
      if (p.length) problems.push(`${name} @ ${w}×${h} ${theme}: ${p.join('; ')}`);
      if ([1366, 820, 390].includes(w)) await shot(d, `${name}-${w}x${h}-${theme}`);
    }
  }
  await $(d, `document.documentElement.dataset.theme = 'light'`);
  await viewport(d, 1366, 768);
  const c = await $(d, COMPOSITION);
  assert(c.serif && c.button && c.column && c.em, `${name}: approved sign-in composition`, JSON.stringify(c));
}

runTest('auth-onboarding', async (session) => {
  try {
    await journey(session);
  } finally {
    session.stopPg?.(); // PostgreSQL is not a spawned child: released here, before the session cleanup
  }
});

async function journey(session) {
  if (shotDir) mkdirSync(shotDir, { recursive: true });
  const dir = session.dataDir;
  const pg = await startPostgres(dir);
  session.stopPg = pg.stop;
  const mailDir = path.join(dir, 'mail');
  mkdirSync(mailDir, { recursive: true });
  const env = {
    ...process.env,
    POS_CLOUD_DB: pg.app,
    POS_CLOUD_MIGRATION_DB: pg.owner,
    POS_CLOUD_ADMIN_DB: pg.platform,
    POS_CLOUD_CERT_PASSWORD: randomBytes(18).toString('base64url'),
    POS_CLOUD_PUBLIC_ORIGIN: origin,
    POS_CLOUD_MAIL_DIR: mailDir,
    POS_CLOUD_DATA_KEYS: `e2e1:${randomBytes(32).toString('base64')}`,
    POS_CLOUD_DASHBOARD_DIR: path.join(repoRoot, 'apps', 'owner-dashboard', 'dist'),
  };
  const cli = (...args) => {
    const out = execFileSync(exe, args, { encoding: 'utf8', env });
    return Object.fromEntries(out.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  };
  /** The newest mailed link of a kind for an address (the whole URL, as the user clicks it). */
  const mailLink = (email, kind, after = null) =>
    waitUntil(() => {
      for (const f of readdirSync(mailDir).filter((n) => n.endsWith('.eml')).sort().reverse()) {
        const body = readFileSync(path.join(mailDir, f), 'utf8');
        if (!body.toLowerCase().includes(`to: ${email}\r\n`)) continue;
        const m = new RegExp(`https://\\S+/auth/${kind}(#token=[A-Za-z0-9_-]+)?`).exec(body);
        if (m && m[0] !== after) return m[0];
      }
      return null;
    }, `mail ${kind} for ${email}`);

  cli('migrate');
  pg.grantApp();
  pg.grantPlatform(execFileSync(exe, ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env }));
  cli('dev-cert', '--out', path.join(dir, 'cloud.pfx'), '--host', '127.0.0.1');
  const orgId = cli('org-create', '--name', 'Maison E2E').organization_id;
  const cloud = spawn(exe, ['run', '--listen', origin, '--certificate', path.join(dir, 'cloud.pfx')], { env, stdio: ['ignore', openSync(path.join(dir, 'cloud.log'), 'w'), 'ignore'] });
  session.spawned.push(cloud);
  await waitForTcp(port, 'cloud listening');
  const browser = await launchEdge(session, [await spkiOf(port)]);

  // ------------------------------------------------------------ owner invitation → dashboard
  const owner = `owner.${randomBytes(3).toString('hex')}@example.tn`;
  cli('owner-invite', '--org', orgId, '--email', owner);
  const invite = await mailLink(owner, 'accept-invite');
  assert(invite.startsWith(`${origin}/app/auth/accept-invite#token=`), 'owner invitation link under /app/auth', invite.replace(/#token=.*/, '#token=…'));
  for (const kind of ['verify-email', 'reset-password', 'forgot-password', 'join']) {
    const src = readFileSync(path.join(repoRoot, 'apps', 'cloud-api', 'Pos.Cloud', 'Identity', kind === 'join' ? 'Membership.cs' : 'AuthService.cs'), 'utf8');
    assert(src.includes(`{CloudHost.DashboardPath}/auth/${kind}`), `${kind} link built under the dashboard path`);
  }

  const o = await newPage(browser, 'owner');
  await viewport(o, 1366, 768);
  await go(o, invite);
  await screen(o, 'invite-intro');
  assertEqual(await $(o, 'location.hash'), '', 'token removed from the address bar');
  assertEqual(await $(o, 'location.pathname'), '/app/auth/accept-invite', 'invitation route kept');
  await layout(o, 'invite-intro');

  await click(o, '[data-testid="invite-register"]');
  await screen(o, 'register');
  assertEqual(await $(o, 'location.pathname'), '/app/auth/register', 'register route');
  await fill(o, 'register-email', owner);
  await fill(o, 'register-password', 'court');
  await fill(o, 'register-confirm', 'court');
  await submit(o, 'register-submit');
  await waitUntil(() => has(o, 'Mot de passe trop court'), 'short password refused inline');
  await fill(o, 'register-password', PASSWORD);
  await fill(o, 'register-confirm', PASSWORD + 'x');
  await submit(o, 'register-submit');
  await waitUntil(() => has(o, 'ne correspondent pas'), 'confirmation mismatch refused');
  await layout(o, 'register');
  await fill(o, 'register-confirm', PASSWORD);
  await submit(o, 'register-submit');
  await screen(o, 'check-inbox');
  await layout(o, 'check-inbox');

  // Not verified yet: sign-in explains it and offers a new link.
  await click(o, '[data-testid="inbox-sign-in"]');
  await screen(o, 'sign-in');
  assert(await has(o, 'adresse qui a reçu l’invitation'), 'sign-in mentions the pending invitation');
  await fill(o, 'sign-in-email', owner);
  await fill(o, 'sign-in-password', PASSWORD);
  await submit(o, 'sign-in-submit');
  await waitUntil(() => visible(o, 'resend-verification'), 'unverified: resend offered');

  const verify = await mailLink(owner, 'verify-email');
  assert(verify.startsWith(`${origin}/app/auth/verify-email#token=`), 'verification link under /app/auth');
  await go(o, verify);
  await screen(o, 'verify-ok');
  assertEqual(await $(o, 'location.hash'), '', 'verification token removed from the address bar');
  await layout(o, 'verify-ok');
  await go(o, verify);
  await screen(o, 'verify-failed', 'verification link used twice');
  await layout(o, 'verify-failed');
  await click(o, '[data-testid="verify-continue"]');

  await screen(o, 'sign-in');
  await fill(o, 'sign-in-email', owner);
  await fill(o, 'sign-in-password', PASSWORD);
  await submit(o, 'sign-in-submit');
  await screen(o, 'two-step', 'mandatory two-step verification before the invitation');
  assertEqual(await $(o, 'location.pathname'), '/app/auth/two-step', 'two-step route');
  assert(await exists(o, '[data-testid="totp-qr"] path'), 'QR code drawn');
  const ownerKey = (await text(o, '[data-testid="totp-key"]')).replace(/\s/g, '');
  assert(/^[A-Z2-7]{16,}$/.test(ownerKey), 'shared key shown for manual entry');
  const ownerUsed = { step: 0 };
  // The dashboard is not reachable before two-step verification: the API still refuses the invitation.
  const early = await $(o, `fetch('/v1/organizations/${orgId}/access').then((r) => r.status)`);
  assert(early === 403 || early === 404, 'no organization access before acceptance', String(early));
  await fill(o, 'totp-code', '000000');
  await submit(o, 'totp-submit');
  await waitUntil(() => has(o, 'Code incorrect'), 'wrong code refused');
  await layout(o, 'two-step');
  await fill(o, 'totp-code', await freshCode(ownerKey, ownerUsed));
  await submit(o, 'totp-submit');
  await screen(o, 'recovery-codes');
  const codes = (await text(o, '[data-testid="recovery-list"]')).split(/\s+/).filter(Boolean);
  assert(codes.length >= 8 && codes.every((c) => /^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/.test(c)), 'recovery codes shown', String(codes.length));
  assert(await $(o, `document.querySelector('[data-testid="recovery-continue"]').disabled`), 'continue waits for the confirmation');
  await layout(o, 'recovery-codes');
  await click(o, '[data-testid="recovery-kept"]');
  await click(o, '[data-testid="recovery-continue"]');
  await screen(o, 'invite-accepted');
  await layout(o, 'invite-accepted');
  await click(o, '[data-testid="invite-continue"]');
  await waitUntil(() => exists(o, '[data-testid="nav-overview"]'), 'owner dashboard', 30_000);
  assertEqual(await $(o, 'location.pathname'), '/app/', 'dashboard route');
  const me = await $(o, `fetch('/v1/me').then((r) => r.json())`);
  assert(me.mfaEnabled && me.memberships.some((m) => m.organizationId === orgId && m.role === 'owner'), 'owner membership with MFA');
  assertEqual(await $(o, `localStorage.getItem('pos-owner-invite')`), null, 'accepted invitation forgotten');

  // The used invitation, opened again while signed in: refused, the dashboard stays reachable.
  await go(o, invite);
  await screen(o, 'invite-failed', 'used owner invitation');
  await layout(o, 'invite-failed');
  await click(o, '[data-testid="invite-failed-continue"]');
  await waitUntil(() => exists(o, '[data-testid="nav-overview"]'), 'back to the dashboard');

  // The saved theme applies before sign-in.
  await $(o, `localStorage.setItem('pos-owner-theme', 'dark')`);
  const anon = await newPage(browser, 'anonymous');
  await $(anon, `localStorage.setItem('pos-owner-theme', 'dark')`).catch(() => {}); // about:blank has no storage; set after load
  await go(anon, `${origin}/app/`);
  await screen(anon, 'sign-in');
  await $(anon, `localStorage.setItem('pos-owner-theme', 'dark')`);
  await anon.send('Page.reload');
  await screen(anon, 'sign-in');
  assertEqual(await $(anon, 'document.documentElement.dataset.theme'), 'dark', 'saved dark theme on the sign-in screen');
  await $(anon, `localStorage.removeItem('pos-owner-theme')`);
  await layout(anon, 'sign-in');
  await click(anon, '[data-testid="to-forgot"]');
  await screen(anon, 'forgot');
  await layout(anon, 'forgot');

  // ------------------------------------------------------------ tokens: malformed, missing, unknown, enumeration
  await go(anon, `${origin}/app/auth/verify-email#token=abc`);
  await screen(anon, 'verify-failed', 'malformed verification token');
  await go(anon, `${origin}/app/auth/verify-email#token=${'A'.repeat(43)}`);
  await screen(anon, 'verify-failed', 'unknown verification token');
  await go(anon, `${origin}/app/auth/reset-password`);
  await screen(anon, 'reset-failed', 'reset link without token');
  await layout(anon, 'reset-failed');
  await go(anon, `${origin}/app/auth/join`);
  await screen(anon, 'invite-failed', 'invitation link without token');
  await go(anon, `${origin}/app/auth/forgot-password`);
  await screen(anon, 'forgot');
  await fill(anon, 'forgot-email', `nobody.${randomBytes(3).toString('hex')}@example.tn`);
  await submit(anon, 'forgot-submit');
  await screen(anon, 'forgot-sent', 'unknown address: same answer');
  await layout(anon, 'forgot-sent');

  // ------------------------------------------------------------ member invitation → dashboard
  const member = `manager.${randomBytes(3).toString('hex')}@example.tn`;
  const created = await $(o, `fetch('/v1/organizations/${orgId}/invitations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: '${member}', role: 'manager' }) }).then((r) => r.status)`);
  assert([200, 201, 202].includes(created), 'owner invites a manager', String(created));
  const join = await mailLink(member, 'join');
  assert(join.startsWith(`${origin}/app/auth/join#token=`), 'member invitation link under /app/auth');

  const m = await newPage(browser, 'member');
  await viewport(m, 390, 844);
  await go(m, join);
  await screen(m, 'invite-intro');
  assertEqual(await $(m, 'location.hash'), '', 'member token removed from the address bar');
  await click(m, '[data-testid="invite-register"]');
  await screen(m, 'register');
  await fill(m, 'register-email', member);
  await fill(m, 'register-password', PASSWORD);
  await fill(m, 'register-confirm', PASSWORD);
  await submit(m, 'register-submit');
  await screen(m, 'check-inbox');
  await go(m, await mailLink(member, 'verify-email'));
  await screen(m, 'verify-ok');
  await click(m, '[data-testid="verify-continue"]');
  await screen(m, 'sign-in');
  await fill(m, 'sign-in-email', member);
  await fill(m, 'sign-in-password', PASSWORD);
  await submit(m, 'sign-in-submit');
  await screen(m, 'two-step');
  const memberKey = (await text(m, '[data-testid="totp-key"]')).replace(/\s/g, '');
  const memberUsed = { step: 0 };
  await fill(m, 'totp-code', await freshCode(memberKey, memberUsed));
  await submit(m, 'totp-submit');
  await screen(m, 'recovery-codes');
  await click(m, '[data-testid="recovery-kept"]');
  await click(m, '[data-testid="recovery-continue"]');
  await screen(m, 'invite-accepted');
  assert(await has(m, 'rejoint l’organisation'), 'member welcome');
  await click(m, '[data-testid="invite-continue"]');
  await waitUntil(() => exists(m, '[data-testid="nav-overview"]') , 'member dashboard', 30_000);
  const mm = await $(m, `fetch('/v1/me').then((r) => r.json())`);
  assert(mm.memberships.some((x) => x.organizationId === orgId && x.role === 'manager'), 'manager membership');

  // ------------------------------------------------------------ password recovery (single use, expiry, sessions closed)
  const m2 = await newPage(browser, 'member-2');
  await viewport(m2, 1280, 800);
  await go(m2, `${origin}/app/auth/forgot-password`);
  await screen(m2, 'forgot');
  await fill(m2, 'forgot-email', member);
  await submit(m2, 'forgot-submit');
  await screen(m2, 'forgot-sent');
  const reset = await mailLink(member, 'reset-password');
  assert(reset.startsWith(`${origin}/app/auth/reset-password#token=`), 'reset link under /app/auth');
  await go(m2, reset);
  await screen(m2, 'reset');
  assertEqual(await $(m2, 'location.hash'), '', 'reset token removed from the address bar');
  await layout(m2, 'reset');
  await fill(m2, 'reset-password', NEW_PASSWORD);
  await fill(m2, 'reset-confirm', NEW_PASSWORD + '?');
  await submit(m2, 'reset-submit');
  await waitUntil(() => has(m2, 'ne correspondent pas'), 'reset confirmation mismatch');
  await fill(m2, 'reset-confirm', NEW_PASSWORD);
  await submit(m2, 'reset-submit');
  await screen(m2, 'reset-done');
  await layout(m2, 'reset-done');
  await go(m2, reset);
  await screen(m2, 'reset', 'reset form (token checked on submit)');
  await fill(m2, 'reset-password', PASSWORD);
  await fill(m2, 'reset-confirm', PASSWORD);
  await submit(m2, 'reset-submit');
  await screen(m2, 'reset-failed', 'reset link used twice');

  // The member's other session was closed by the reset.
  const after = await $(m, `fetch('/v1/me').then((r) => r.status)`);
  assertEqual(after, 401, 'sessions closed by the password reset');

  // An expired reset link is refused.
  await go(m2, `${origin}/app/auth/forgot-password`);
  await screen(m2, 'forgot');
  await fill(m2, 'forgot-email', member);
  await submit(m2, 'forgot-submit');
  await screen(m2, 'forgot-sent');
  const reset2 = await mailLink(member, 'reset-password', reset);
  pg.psql(`UPDATE auth_tokens SET expires_at = now() - interval '1 minute' WHERE purpose = 'reset_password' AND consumed_at IS NULL`);
  await go(m2, reset2);
  await screen(m2, 'reset');
  await fill(m2, 'reset-password', PASSWORD);
  await fill(m2, 'reset-confirm', PASSWORD);
  await submit(m2, 'reset-submit');
  await screen(m2, 'reset-failed', 'expired reset link');

  // Sign-in with the new password still requires the second factor (never bypassed).
  await click(m2, '[data-testid="to-sign-in"]');
  await screen(m2, 'sign-in');
  await fill(m2, 'sign-in-email', member);
  await fill(m2, 'sign-in-password', PASSWORD);
  await submit(m2, 'sign-in-submit');
  await waitUntil(() => has(m2, 'mot de passe incorrect'), 'old password refused');
  await fill(m2, 'sign-in-password', NEW_PASSWORD);
  await submit(m2, 'sign-in-submit');
  await waitUntil(() => visible(m2, 'sign-in-code'), 'second factor asked');
  const pendingMe = await $(m2, `fetch('/v1/me').then((r) => r.status)`);
  assertEqual(pendingMe, 403, 'no account access before the second factor');
  await layout(m2, 'sign-in-code', [[1366, 768], [390, 844], [844, 390]]);
  await fill(m2, 'sign-in-code', await freshCode(memberKey, memberUsed));
  await submit(m2, 'sign-in-submit');
  await waitUntil(() => exists(m2, '[data-testid="nav-overview"]'), 'member dashboard after reset', 30_000);

  // An expired member invitation is refused (owner invites again, the invitation expires, the invitee opens it).
  const late = `late.${randomBytes(3).toString('hex')}@example.tn`;
  await $(o, `fetch('/v1/organizations/${orgId}/invitations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: '${late}', role: 'viewer' }) }).then((r) => r.status)`);
  const lateLink = await mailLink(late, 'join');
  pg.psql(`UPDATE membership_invitations SET expires_at = now() - interval '1 minute' WHERE accepted_at IS NULL`);
  await go(m2, lateLink); // signed in as the manager: a different address and an expired invitation, both refused alike
  await screen(m2, 'invite-failed', 'expired member invitation');
  await click(m2, '[data-testid="invite-failed-continue"]');
  await waitUntil(() => exists(m2, '[data-testid="nav-overview"]'), 'dashboard after a refused invitation');

  assertEqual(problems.length, 0, `layouts: no overflow, clipping or small touch target${problems.length ? '\n  ' + problems.join('\n  ') : ''}`);
  const cloudLog = readFileSync(path.join(dir, 'cloud.log'), 'utf8');
  for (const secret of [codes[0], ownerKey, PASSWORD, NEW_PASSWORD]) assert(!cloudLog.includes(secret), 'no secret in the cloud log');
  log('auth-onboarding: owner, member, recovery, tokens and layouts verified');
}
