// End-to-end (Phase 2.5, doc 30): subscriptions and the branch license, split into independent lightweight scenarios
// (E2E_SUBSCRIPTION_SCENARIO=dashboard|pos; one per run, each starts and releases its own processes):
//
//   dashboard - the Owner Dashboard's Abonnement module: trial state, plan choice (Pro, annual, an extra branch, the
//               installation package) with the live estimate, the request sent; the platform (CLI) applies it, invoices and
//               confirms a manual payment: the module shows "Actif", the paid invoice. Then the period ends: the banner on
//               every page and "Expiré"; the layouts at desktop, tablet and phone sizes in both themes (no horizontal scroll).
//   pos       - the till with the design's subscription states: the subscription expires (CLI), the gateway's next signed
//               license stops new sales: the pill says "Abonnement expiré", a product tap opens "Prise de commande suspendue",
//               the gateway refuses the sale; renewed, sales resume. The only scenario that starts the till app.
//
// Requires a Debug build (scripts/build.ps1), local PostgreSQL binaries and Microsoft Edge.
// Usage: E2E_SUBSCRIPTION_SCENARIO=dashboard node tests/e2e/subscription.mjs   (E2E_SHOTS=<dir> for page screenshots)

import { $, assert, assertEqual, browserFor, click, DESKTOPS, EDGE, exists, log, newPage, origin, PHONES, runTest, setup, shot, sleep, TABLETS, viewport, waitUntil } from './branchkit.mjs';
import { posModule, posTap } from './lib.mjs';

const has = (cdp, s) => $(cdp, `document.body.innerText.includes(${JSON.stringify(s)})`);
const admin = (ctx, ...args) => ctx.cloudCli(...args, '--operator', 'e2e');
const licenseOf = (ctx) => {
  const p = ctx.gwValue('SELECT payload FROM license_state WHERE id = 1');
  return p ? JSON.parse(Buffer.from(p, 'base64').toString('utf8')) : null;
};
const iso = (ms) => new Date(Date.now() + ms).toISOString();

const SCENARIOS = {
  async dashboard(session) {
    const ctx = await setup(session);
    await browserFor(ctx);
    const d = await newPage(ctx.browser, 'owner');
    await d.send('Network.setCookie', { name: '__Host-pos_session', value: ctx.api.jar.get('__Host-pos_session'), url: origin, path: '/', secure: true, httpOnly: true, sameSite: 'Strict' });
    await viewport(d, 1366, 768, false);
    await d.send('Page.navigate', { url: `${origin}/app/` });
    await waitUntil(() => exists(d, '[data-testid="nav-billing"]'), 'dashboard: signed in');
    await click(d, '[data-testid="nav-billing"]');
    await waitUntil(() => exists(d, '[data-testid="billing-state"]'), 'Abonnement module');
    assertEqual(await $(d, `document.querySelector('[data-testid="billing-state"]').textContent`), 'Essai', 'trial state');
    await shot(d, 'billing-trial-1366x768-light');

    // Pro, annual, one extra branch, the installation package: the estimate follows.
    await click(d, '[data-testid="plan-pro"]');
    await click(d, '[data-testid="billing-interval-year"]');
    await click(d, '[data-testid="extra-branches-plus"]');
    await click(d, '[data-testid="addon-installation-plus"]');
    await waitUntil(async () => (await $(d, `document.querySelector('[data-testid="billing-estimate"]').textContent`)).replace(/\s/g, '').startsWith('1730,000'), 'estimate 1 730,000 DT');
    await click(d, '[data-testid="billing-request"]');
    await waitUntil(() => has(d, 'Votre conseiller la traite'), 'request sent');
    const request = ctx.sql(`SELECT id FROM subscription_requests WHERE organization_id = '${ctx.orgId}' AND status = 'open'`).trim();
    assert(request.length === 36, 'request stored');

    // The platform applies it and confirms the transfer: active.
    admin(ctx, 'request-apply', '--org', ctx.orgId, '--request', request);
    admin(ctx, 'payment-confirm', '--org', ctx.orgId, '--invoice', '1', '--method', 'transfer', '--reference', 'VIR-E2E', '--amount-minor', '1580000');
    await click(d, '[data-testid="nav-overview"]');
    await click(d, '[data-testid="nav-billing"]');
    await waitUntil(async () => (await $(d, `document.querySelector('[data-testid="billing-state"]')?.textContent`)) === 'Actif', 'active after the payment');
    await waitUntil(() => exists(d, '[data-testid="invoice-1"]'), 'invoice listed');
    assert(await has(d, 'Réglée'), 'paid invoice');
    await waitUntil(() => licenseOf(ctx)?.plan === 'pro', 'the branch received the Pro license', 45_000);
    await shot(d, 'billing-active-1366x768-light');

    // The period ends: the banner on every page, "Expiré" in the module.
    admin(ctx, 'subscription-set', '--org', ctx.orgId, '--period-end', iso(-60_000), '--grace-days', '0');
    await click(d, '[data-testid="nav-overview"]');
    await d.send('Page.reload');
    await waitUntil(() => exists(d, '[data-testid="subscription-banner"][data-tone="err"]'), 'expiry banner on Vue d’ensemble', 30_000);
    await shot(d, 'billing-banner-overview-1366x768-light');
    await click(d, '[data-testid="nav-billing"]');
    await waitUntil(async () => (await $(d, `document.querySelector('[data-testid="billing-state"]')?.textContent`)) === 'Expiré', 'expired state');

    await waitUntil(() => $(d, `document.fonts.ready.then(() => document.fonts.check('24px "Material Symbols Rounded"'))`), 'web fonts loaded', 30_000);
    const problems = [];
    for (const theme of ['light', 'dark']) {
      await $(d, `document.documentElement.dataset.theme = '${theme}'`);
      for (const [w, h] of [...DESKTOPS, ...TABLETS, ...PHONES]) {
        await viewport(d, w, h, w < 900);
        await sleep(900);
        if (await $(d, 'document.documentElement.scrollWidth > innerWidth + 1')) problems.push(`billing @ ${w}×${h} ${theme}`);
        if ([1366, 820, 390].includes(w)) await shot(d, `billing-expired-${w}x${h}-${theme}`);
      }
    }
    for (const p of problems) log(`layout: ${p}`);
    assertEqual(problems.length, 0, 'Abonnement: no horizontal scroll at any size');
  },

  async pos(session) {
    const ctx = await setup(session, { till: true });
    const { pos, P } = ctx;
    await posModule(pos.cdp, 'caisse');
    await waitUntil(() => licenseOf(ctx)?.status === 'trial', 'trial license on the gateway', 45_000);

    admin(ctx, 'subscription-set', '--org', ctx.orgId, '--period-end', iso(-60_000));
    await waitUntil(() => licenseOf(ctx)?.status === 'expired', 'expired license on the gateway', 45_000);
    await waitUntil(async () => (await $(pos.cdp, `document.querySelector('[data-testid="gateway-status"]').getAttribute('aria-label')`)).includes('Abonnement expiré'), 'pill: Abonnement expiré', 90_000);
    await sleep(600);
    await posTap(pos.cdp, P.espresso);
    await waitUntil(() => $(pos.cdp, `[...document.querySelectorAll('[role="alertdialog"]')].some((x) => x.getAttribute('aria-label') === 'Prise de commande suspendue' && getComputedStyle(x).visibility !== 'hidden')`),
      'dialog: Prise de commande suspendue');
    await sleep(400);
    if (process.env.E2E_SHOTS) {
      const { data } = await pos.cdp.send('Page.captureScreenshot', { format: 'png' });
      (await import('node:fs')).writeFileSync((await import('node:path')).join(process.env.E2E_SHOTS, 'pos-subscription-expired.png'), Buffer.from(data, 'base64'));
    }
    assertEqual(Number(ctx.gwValue("SELECT COUNT(*) FROM shared_orders WHERE status = 'open'")), 0, 'no order created while expired');

    // Renewed: the next license restores sales.
    admin(ctx, 'subscription-set', '--org', ctx.orgId, '--period-end', iso(30 * 86_400_000));
    await waitUntil(() => licenseOf(ctx)?.status === 'trial', 'renewed license', 45_000);
    await waitUntil(async () => !(await $(pos.cdp, `document.querySelector('[data-testid="gateway-status"]').getAttribute('aria-label')`)).includes('Abonnement expiré'), 'pill back to normal', 90_000);
  },
};

const name = process.env.E2E_SUBSCRIPTION_SCENARIO ?? 'dashboard';
assert(SCENARIOS[name], `known scenario "${name}" (${Object.keys(SCENARIOS).join(', ')})`);
await runTest(`subscription-${name}`, async (session) => {
  assert(EDGE, 'Microsoft Edge installed');
  await SCENARIOS[name](session);
});
