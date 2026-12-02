// End-to-end (Phase 2.4A, doc 22; cash session opened first since 2.4B): payments and checkout on a real POS desktop terminal through its branch gateway,
// synchronized to the cloud.
//
//   throwaway PostgreSQL → cloud → owner (API, password + TOTP) → cashier and manager staff (PINs returned once)
//   → gateway linked (cloud catalog adopted, staff synchronized) → POS paired, cashier signs in
//   → shared order 2× espresso + 1× tea (8,000) sent to preparation, then "Encaisser" opens the approved checkout
//   → 10 % discount (Fidélité): the cashier lacks the permission, the manager's PIN validates it (net 7,200)
//   → split in 2 equal parts: part 1 by card (manual TPE confirmation), part 2 in cash with 5,000 received (change 1,400)
//   → done screen; the receipt cannot print (no printer configured): the payment stays recorded and the error is shown
//   → refund of 1,000 in cash with a reason and the manager's PIN → payment history attributed in the order panel
//   → a partially paid order cannot be cancelled before a refund (refund_required); overpayment refused
//   → the gateway's financial records are immutable; the cloud receives the payments, the discount and the refund.
//
// Screenshots: only the POS WebView (CDP Page.captureScreenshot), never the desktop. Set E2E_SHOTS=<dir> to keep them.
// Requires a Debug build (scripts/build.ps1), local PostgreSQL binaries. Usage: node tests/e2e/checkout.mjs

import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
process.removeAllListeners('warning');
const { DatabaseSync } = await import('node:sqlite');
import {
  assert,
  assertEqual,
  bridge,
  cloudExe,
  desktopExe,
  fill,
  gatewayCli,
  gatewayExe,
  log,
  randomPort,
  runTest,
  sleep,
  startPostgres,
  waitForTcp,
  waitUntil,
} from './lib.mjs';

const posExe = desktopExe('Debug', process.argv[2]);
const gwExe = gatewayExe('Debug');
const clExe = cloudExe('Debug');
const gwPort = 7600 + Math.floor(Math.random() * 300);
const cloudPort = gwPort + 400;
const posPort = randomPort();
const origin = `https://127.0.0.1:${cloudPort}`;
const PASSWORD = 'correct horse battery staple';
const shotDir = process.env.E2E_SHOTS ?? null;

const $ = (cdp, js) => cdp.evaluate(js);
const click = (cdp, selector) => $(cdp, `document.querySelector(${JSON.stringify(selector)}).click()`);
const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
const text = (cdp, selector) => $(cdp, `document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
const state = (cdp) => $(cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state`);
/** Clicks the button with this exact text inside a container. */
const clickText = (cdp, container, label) =>
  $(cdp, `(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${container} button`)})].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) throw new Error('button not found: ' + ${JSON.stringify(label)}); b.click(); })()`);
/** Physical keyboard input (the checkout listens on window keydown). */
const key = (cdp, k) => $(cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`);

async function shot(cdp, name) {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }); // the app's WebView only
  writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from(data, 'base64'));
}

/** Minimal cookie-jar HTTPS client for the owner's API calls (same as staff-dashboard.mjs). */
function cloudClient() {
  const jar = new Map();
  const request = (method, url, body) =>
    new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const req = https.request(
        `${origin}${url}`,
        {
          method,
          rejectUnauthorized: false, // the cloud's throwaway development certificate, on loopback
          headers: {
            Accept: 'application/json',
            ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
            ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
          },
        },
        (res) => {
          for (const c of res.headers['set-cookie'] ?? []) {
            const [pair] = c.split(';');
            const i = pair.indexOf('=');
            const value = pair.slice(i + 1);
            if (value) jar.set(pair.slice(0, i), value);
            else jar.delete(pair.slice(0, i));
          }
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : null, raw: body }));
        },
      );
      req.on('error', reject);
      req.setTimeout(15_000, () => req.destroy(new Error('timeout')));
      if (data) req.write(data);
      req.end();
    });
  return async (method, url, body, expected = [200, 201, 202, 204]) => {
    const res = await request(method, url, body);
    if (!expected.includes(res.status)) throw new Error(`${method} ${url}: ${res.status} ${res.raw.slice(0, 200)}`);
    return res.body;
  };
}

function base32(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let acc = 0;
  const out = [];
  for (const c of value.replace(/=+$/, '')) {
    acc = (acc << 5) | alphabet.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((acc >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totp(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', secret).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function typePin(cdp, pin) {
  await waitUntil(() => $(cdp, `document.querySelector('[data-testid="pin-dots"]')?.dataset.filled === '0'`), 'PIN keypad ready');
  await sleep(100);
  for (const d of pin) {
    await click(cdp, `[data-testid="pin-key-${d}"]`);
    await sleep(60);
  }
}

await runTest('checkout', async (session) => {
  const dir = session.dataDir;
  const gwDir = path.join(dir, 'gateway');
  const pg = await startPostgres(dir);
  const mailDir = path.join(dir, 'mail');
  mkdirSync(mailDir, { recursive: true });
  const cloudEnv = {
    ...process.env,
    POS_CLOUD_DB: pg.app,
    POS_CLOUD_MIGRATION_DB: pg.owner,
    POS_CLOUD_ADMIN_DB: pg.platform,
    POS_CLOUD_CERT_PASSWORD: randomBytes(18).toString('base64url'),
    POS_CLOUD_PUBLIC_ORIGIN: origin,
    POS_CLOUD_MAIL_DIR: mailDir,
    POS_CLOUD_DATA_KEYS: `e2e1:${randomBytes(32).toString('base64')}`,
  };
  const cloudCli = (...args) => {
    const out = execFileSync(clExe, args, { encoding: 'utf8', env: cloudEnv });
    return Object.fromEntries(out.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  };
  const mailToken = (email, link) =>
    waitUntil(() => {
      for (const f of readdirSync(mailDir).filter((n) => n.endsWith('.eml')).sort().reverse()) {
        const body = readFileSync(path.join(mailDir, f), 'utf8');
        if (!body.toLowerCase().includes(`to: ${email}\r\n`)) continue;
        const m = new RegExp(`${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${link}#token=([A-Za-z0-9_-]+)`).exec(body);
        if (m) return m[1];
      }
      return null;
    }, `mail ${link}`);
  const gwDb = (readOnly = true) => new DatabaseSync(path.join(gwDir, 'gateway.db'), { readOnly });
  const gw = (sql, ...params) => {
    const conn = gwDb();
    try {
      return conn.prepare(sql).all(...params);
    } finally {
      conn.close();
    }
  };
  const gwValue = (sql, ...params) => Object.values(gw(sql, ...params)[0] ?? { v: null })[0];

  const children = [];
  try {
    // --- Cloud, tenant, catalog ---
    assert(cloudCli('migrate').schema.includes('CloudPayments'), 'cloud schema migrated (payments)');
    pg.grantApp();
    pg.grantPlatform(execFileSync(clExe, ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env: cloudEnv }));
    const certPin = cloudCli('dev-cert', '--out', path.join(dir, 'cloud.pfx'), '--host', '127.0.0.1').sha256;
    const branchId = crypto.randomUUID();
    gatewayCli(gwExe, gwDir, 'init', '--branch-id', branchId, '--branch-name', 'Succursale E2E');
    const orgId = cloudCli('org-create', '--name', 'Groupe E2E').organization_id;
    const businessId = cloudCli('business-create', '--org', orgId, '--name', 'Café E2E', '--currency', 'TND').business_id;
    cloudCli('branch-create', '--business', businessId, '--name', 'Succursale E2E', '--id', branchId);
    const drinks = crypto.randomUUID();
    const [espresso, tea] = [crypto.randomUUID(), crypto.randomUUID()];
    pg.psql(`
      INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${drinks}', 'Boissons chaudes', 0, 1, now());
      INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, sku, price_minor, currency, destination, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${espresso}', '${drinks}', 'Caf' || chr(233) || ' express', NULL, 2500, 'TND', 'bar', 0, 1, now()),
        ('${orgId}', '${businessId}', '${tea}', '${drinks}', 'Th' || chr(233) || ' ' || chr(224) || ' la menthe', NULL, 3000, 'TND', 'bar', 1, 1, now());`);

    const cloudLog = path.join(dir, 'cloud.log');
    const cloudOut = openSync(cloudLog, 'w');
    const cloud = spawn(clExe, ['run', '--listen', origin, '--certificate', path.join(dir, 'cloud.pfx')], { env: cloudEnv, stdio: ['ignore', cloudOut, cloudOut] });
    session.spawned.push(cloud);
    children.push(cloud);
    await waitForTcp(cloudPort, 'cloud listening');

    // --- Owner (API) and staff ---
    const api = cloudClient();
    const email = `owner.${randomBytes(4).toString('hex')}@example.tn`;
    await api('POST', '/v1/auth/register', { email, password: PASSWORD });
    await api('POST', '/v1/auth/verify-email', { token: await mailToken(email, '/auth/verify-email') });
    await api('POST', '/v1/auth/login', { email, password: PASSWORD });
    const setup = await api('POST', '/v1/me/mfa/totp');
    await api('POST', '/v1/me/mfa/totp/confirm', { code: totp(base32(setup.sharedKey), Math.floor(Date.now() / 30_000)) });
    cloudCli('owner-invite', '--org', orgId, '--email', email);
    await api('POST', '/v1/auth/onboarding/accept', { token: await mailToken(email, '/auth/accept-invite') });
    const staffUrl = `/v1/organizations/${orgId}/businesses/${businessId}/staff`;
    const nour = await api('POST', staffUrl, { displayName: 'Nour Haddad', role: 'caissier', branchIds: [branchId] }); // orders, payments
    const sami = await api('POST', staffUrl, { displayName: 'Sami Trabelsi', role: 'manager', branchIds: [branchId] });
    log('Owner and staff ready');

    // --- Gateway linked, POS paired, cashier signed in ---
    const gateway = spawn(gwExe, ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`, '--sync-max-backoff', '2', '--sync-timeout', '5', '--catalog-poll', '1'], { stdio: 'ignore' });
    session.spawned.push(gateway);
    children.push(gateway);
    await waitForTcp(gwPort, 'gateway listening');
    gatewayCli(gwExe, gwDir, 'cloud-link', '--url', origin, '--code', cloudCli('gateway-code', '--branch', branchId).code, '--pin', certPin);
    await waitUntil(() => gwValue('SELECT staged_revision FROM catalog_state') >= 3, 'cloud catalog staged', 45_000);
    gatewayCli(gwExe, gwDir, 'catalog-adopt');
    await waitUntil(() => gwValue('SELECT COUNT(*) FROM staff_members') === 2, 'staff synchronized to the gateway', 45_000);

    const pos = await session.launch(posExe, posPort);
    const pairing = gatewayCli(gwExe, gwDir, 'enroll', '--name', 'Caisse E2E');
    await click(pos.cdp, '[data-testid="gateway-status"]');
    await fill(pos.cdp, 'gw-url', `https://127.0.0.1:${gwPort}`);
    await fill(pos.cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(pairing)[1]);
    await fill(pos.cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(pairing)[1]);
    await click(pos.cdp, '[data-testid="gw-enroll"]');
    await waitUntil(async () => (await state(pos.cdp)) === 'connected', 'POS connected to the gateway');
    await waitUntil(() => $(pos.cdp, `document.querySelectorAll('[data-testid="product-card"]').length === 2`), 'POS grid shows the cloud catalog');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'till locked');
    await typePin(pos.cdp, nour.pin);
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'cashier signed in');

    // Phase 2.4B: no payment outside a cash session; the cashier opens this till's session (float 50,000) first.
    const opened = await bridge(pos.cdp, 'cash.open', { operationId: crypto.randomUUID(), floatMinor: 50_000, note: null });
    assert(opened.ok, `cash session opened: ${JSON.stringify(opened.error ?? null)}`);

    // --- Order: 2 espresso + 1 tea = 8,000, sent to preparation ---
    await click(pos.cdp, '[data-testid="mode-shared"]');
    await click(pos.cdp, '[data-testid="shared-new"]');
    const orderId = await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="shared-order"]')?.dataset.orderId`), 'order created');
    for (const p of [espresso, espresso, tea]) {
      const before = await $(pos.cdp, `document.querySelector('[data-testid="shared-order"]').dataset.version`);
      await click(pos.cdp, `[data-testid="product-card"][data-product-id="${p}"]`);
      await waitUntil(async () => (await $(pos.cdp, `document.querySelector('[data-testid="shared-order"]').dataset.version`)) !== before, 'item added');
    }
    await click(pos.cdp, '[data-testid="shared-submit"]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="shared-order"]')?.dataset.status === 'submitted'`), 'sent to preparation');
    assert((await text(pos.cdp, '[data-testid="shared-pay"]')).includes('8,000'), 'sent order still payable: Encaisser 8,000 DT');

    // --- Checkout ---
    await click(pos.cdp, '[data-testid="shared-pay"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="checkout"]'), 'checkout opened');
    await sleep(500); // FLIP opening (420 ms)
    assertEqual(await text(pos.cdp, '[data-testid="co-due"]'), '8,000', 'amount due');
    assertEqual((await $(pos.cdp, `document.querySelectorAll('[data-testid="co-line"]').length`)), 2, 'order lines listed');
    await shot(pos.cdp, '01-checkout');

    // Discount 10 % (Fidélité): the cashier lacks the permission → the manager's PIN.
    await click(pos.cdp, '[data-testid="co-discount"]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="co-panel"]').dataset.panel === 'disc'`), 'discount panel');
    await sleep(450);
    await clickText(pos.cdp, '[data-testid="co-panel"]', '10 %');
    await clickText(pos.cdp, '[data-testid="co-panel"]', 'Fidélité');
    await shot(pos.cdp, '02-discount');
    await click(pos.cdp, '[data-testid="cp-ok"]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-dialog"]')?.dataset.pinTitle === 'Remise'`), 'discount asks for a PIN');
    await typePin(pos.cdp, nour.pin);
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-message"]')?.dataset.tone === 'danger'`), 'the cashier cannot validate a discount');
    await typePin(pos.cdp, sami.pin);
    await waitUntil(async () => (await text(pos.cdp, '[data-testid="co-net"]')) === '7,200 DT', 'discount applied: net 7,200', 20_000);
    assertEqual(
      gw('SELECT discount_kind AS k, discount_value AS v, discount_reason AS r, discount_approved_by_id AS a FROM shared_orders WHERE id = ?', orderId)[0],
      { k: 'pct', v: 10000, r: 'Fidélité', a: sami.member.id },
      'gateway: discount recorded with its approver',
    );

    // Split in 2 equal parts → part 1 (3,600) by card, confirmed manually.
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'PIN dialog closed');
    await sleep(400);
    await click(pos.cdp, '[data-testid="co-split"]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="co-panel"]').dataset.panel === 'split'`), 'split panel');
    await sleep(450);
    assertEqual(await text(pos.cdp, '[data-testid="cp-parts"]'), '2', 'two parts by default');
    await shot(pos.cdp, '03-split');
    await click(pos.cdp, '[data-testid="cp-ok"]');
    await waitUntil(async () => (await text(pos.cdp, '[data-testid="co-due"]')) === '3,600', 'part 1 targeted: 3,600');
    await sleep(350);
    await click(pos.cdp, '[data-testid="co-method-card"]');
    await click(pos.cdp, '[data-testid="co-validate"]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="co-card"]')?.dataset.cardState === 'pending'`), 'waiting for the payment terminal');
    await shot(pos.cdp, '04-card');
    await click(pos.cdp, '[data-testid="co-card-accepted"]');
    await waitUntil(() => $(pos.cdp, `document.querySelectorAll('[data-testid="co-payment"]').length === 1`), 'card payment recorded', 20_000);
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="co-card"]')), 'card confirmation closed');

    // Part 2 (3,600) in cash, 5,000 received on the physical keyboard → change 1,400.
    await waitUntil(async () => (await text(pos.cdp, '[data-testid="co-due"]')) === '3,600', 'part 2 targeted');
    await click(pos.cdp, '[data-testid="co-method-cash"]');
    await key(pos.cdp, '5');
    await waitUntil(async () => (await text(pos.cdp, '[data-testid="co-info"]')) === '1,400', 'change shown: 1,400');
    await key(pos.cdp, 'Enter');
    try {
      await waitUntil(() => exists(pos.cdp, '[data-testid="co-done"]'), 'Paiement validé', 20_000);
    } catch (e) {
      await shot(pos.cdp, '05-failed');
      log(`toast: ${await text(pos.cdp, '[data-testid="co-toast"]')} · payments: ${JSON.stringify(gw('SELECT seq, method, amount_minor, part_index FROM order_payments WHERE order_id = ?', orderId))} · paid_at: ${gwValue('SELECT paid_at FROM shared_orders WHERE id = ?', orderId)}`);
      throw e;
    }
    await sleep(900);
    assert((await text(pos.cdp, '[data-testid="co-done-change"]')).includes('1,400'), 'done screen: change to give back');
    await shot(pos.cdp, '05-done');

    const payments = gw('SELECT seq, method, amount_minor AS a, tendered_minor AS t, change_minor AS c, part_index AS p, operator_id AS o FROM order_payments WHERE order_id = ? ORDER BY seq', orderId);
    assertEqual(payments, [
      { seq: 1, method: 'card', a: 3600, t: 3600, c: 0, p: 0, o: nour.member.id },
      { seq: 2, method: 'cash', a: 3600, t: 5000, c: 1400, p: 1, o: nour.member.id },
    ], 'gateway: two payments, attributed, exact amounts');
    assert(gwValue('SELECT paid_at FROM shared_orders WHERE id = ?', orderId), 'gateway: order settled');

    // Receipt: no printer is configured → the error is shown, the payment stays recorded.
    await click(pos.cdp, '[data-testid="co-print"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="co-print-error"]'), 'print failure reported', 30_000);
    assert((await text(pos.cdp, '[data-testid="co-print-error"]')).includes('Le paiement reste validé'), 'payment stays valid after a printer failure');
    assertEqual(gwValue('SELECT COUNT(*) FROM order_payments WHERE order_id = ?', orderId), 2, 'printer failure did not touch the payments');
    await shot(pos.cdp, '06-print-error');

    // Back to the order panel: payment history and refund.
    await key(pos.cdp, 'Escape');
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="checkout"]')), 'checkout closed');
    await $(pos.cdp, `document.querySelector('[data-testid="shared-submitted-row"][data-order-id="${orderId}"]').click()`);
    await waitUntil(() => $(pos.cdp, `document.querySelectorAll('[data-testid="shared-payment"]').length === 2`), 'payment history in the order panel');
    assert((await text(pos.cdp, '[data-testid="shared-discount"]')).includes('Sami Trabelsi'), 'discount approver shown');
    assert((await text(pos.cdp, '[data-testid="shared-payment"]')).includes('Nour Haddad'), 'payments attributed to the cashier');

    await click(pos.cdp, '[data-testid="shared-refund-open"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="refund-dialog"]'), 'refund dialog');
    await click(pos.cdp, '[data-testid="refund-method-cash"]');
    await $(pos.cdp, `document.querySelector('[data-testid="refund-dialog"] button[aria-label="1"]').click()`);
    await clickText(pos.cdp, '[data-testid="refund-dialog"]', 'Réclamation client');
    assertEqual(await text(pos.cdp, '[data-testid="refund-amount"]'), '1,000', 'refund amount');
    await shot(pos.cdp, '07-refund');
    await click(pos.cdp, '[data-testid="refund-confirm"]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-dialog"]')?.dataset.pinTitle?.startsWith('Remboursement')`), 'refund asks for a PIN');
    await typePin(pos.cdp, sami.pin);
    await waitUntil(() => exists(pos.cdp, '[data-testid="shared-refund"]'), 'refund recorded and shown', 20_000);
    assertEqual(
      gw('SELECT method AS m, amount_minor AS a, reason AS r, approved_by_id AS by FROM order_refunds WHERE order_id = ?', orderId),
      [{ m: 'cash', a: 1000, r: 'Réclamation client', by: sami.member.id }],
      'gateway: refund with reason and approver',
    );

    // --- A partially paid order: no cancellation before a refund; no overpayment ---
    const ok = async (type, payload) => {
      const res = await bridge(pos.cdp, type, payload);
      if (!res.ok) throw new Error(`${type}: ${res.error.code} ${res.error.message}`);
      return res.result;
    };
    let second = (await ok('shared.create', { operationId: crypto.randomUUID(), label: null })).order;
    second = (await ok('shared.addItem', { operationId: crypto.randomUUID(), orderId: second.id, productId: tea, quantity: 1 })).order;
    const over = await bridge(pos.cdp, 'checkout.pay', { operationId: crypto.randomUUID(), orderId: second.id, expectedVersion: second.version, method: 'card', amountMinor: 3001, tenderedMinor: null, allocation: null, partIndex: null, partCount: null, items: null });
    assertEqual(over.ok ? 'accepted' : over.error.code, 'amount_exceeds_due', 'overpayment refused');
    second = (await ok('checkout.pay', { operationId: crypto.randomUUID(), orderId: second.id, expectedVersion: second.version, method: 'card', amountMinor: 1000, tenderedMinor: null, allocation: null, partIndex: null, partCount: null, items: null })).order;
    assertEqual([second.paidMinor, second.dueMinor, second.status], [1000, 2000, 'open'], 'partial payment: 2,000 left');
    const approval = await ok('operator.authorize', { pin: sami.pin, action: 'orders.cancel', orderId: second.id });
    const cancel = await bridge(pos.cdp, 'shared.cancel', { operationId: crypto.randomUUID(), orderId: second.id, expectedVersion: second.version, reason: 'Client parti', approvalToken: approval.token });
    assertEqual(cancel.ok ? 'accepted' : cancel.error.code, 'refund_required', 'cancelling a paid order requires a refund first');

    // --- Immutable financial records on the gateway ---
    const conn = gwDb(false);
    try {
      let refused = null;
      try {
        conn.prepare('UPDATE order_payments SET amount_minor = 1 WHERE order_id = ?').run(orderId);
      } catch (e) {
        refused = e.message;
      }
      assert(refused?.includes('financial_record_immutable'), 'gateway refuses changing a payment', refused ?? 'accepted');
    } finally {
      conn.close();
    }

    // --- Cloud: payments, discount and refund synchronized ---
    await waitUntil(() => gwValue('SELECT acked_sequence FROM sync_state') === gwValue('SELECT MAX(sequence) FROM sync_outbox'), 'gateway outbox acknowledged', 45_000).catch((e) => {
      const lines = readFileSync(cloudLog, 'utf8').split(/\r?\n/);
      const at = lines.findIndex((l) => /fail|exception/i.test(l));
      log(`cloud log: ${at < 0 ? '(no error)' : lines.slice(at, at + 12).join(' | ')}`);
      log(`sync: ${JSON.stringify(gw('SELECT acked_sequence, last_error, blocked_sequence FROM sync_state'))} · blocked: ${JSON.stringify(gw('SELECT o.type, o.payload FROM sync_outbox o JOIN sync_state s ON o.sequence = s.blocked_sequence'))}`);
      throw e;
    });
    await waitUntil(
      () => pg.psql(`SELECT status || '/' || net_minor || '/' || paid_minor || '/' || refunded_minor || '/' || discount_minor FROM orders WHERE id = '${orderId}'`) === 'paid/7200/7200/1000/800',
      'cloud: settlement synchronized',
      45_000,
    );
    assertEqual(Number(pg.psql(`SELECT COUNT(*) FROM order_payments WHERE order_id = '${orderId}'`)), 2, 'cloud: two payments');
    assertEqual(pg.psql(`SELECT approved_by_id FROM order_refunds WHERE order_id = '${orderId}'`), sami.member.id, 'cloud: refund approver');
    assertEqual(gwValue('PRAGMA integrity_check'), 'ok', 'gateway SQLite intact');

    await session.stop(pos, { force: false });
    const errors = session.logEntries().filter((e) => e.level === 'Error' || e.level === 'Critical');
    assertEqual(errors.map((e) => e.message), [], 'POS logs: no errors');
    const posLogs = session.logEntries().map((e) => JSON.stringify(e)).join('\n');
    assert(!/"pin"\s*:\s*"\d/.test(posLogs) && !posLogs.includes(sami.pin + '"'), 'POS logs: no PIN value');
  } finally {
    for (const child of children) {
      try {
        if (child.exitCode === null) execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
      } catch {
        /* already gone */
      }
    }
    try {
      pg.stop();
    } catch (e) {
      console.warn(`[e2e] could not stop PostgreSQL: ${e.message}`);
    }
  }
});
