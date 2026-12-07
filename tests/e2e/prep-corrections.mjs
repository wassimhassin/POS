// End-to-end (Phase 2.4D, doc 25): corrections and cancellations of items already sent to preparation, with the
// branch staff synchronized from the cloud (a cashier without the right, a manager who approves with a PIN).
//
//   throwaway PostgreSQL → cloud → owner (password + TOTP) → cashier and manager (PINs) → gateway linked (catalog with a
//   kitchen dish and a bar drink, staff synchronized) → printer registry changed only with the manager's approval
//   → POS paired, cashier signs in → order sent: the kitchen ticket names the cashier → the cashier takes back a pizza
//   already sent: the till asks for a PIN, the manager validates, a CORRECTION ticket is printed and shown on the KDS,
//   the correction is recorded (immutable) with both names → the order is cancelled with a reason and the manager's
//   PIN: ANNULATION tickets for every station (printed in the kitchen, display-only at the bar).
//
// Requires a Debug build (scripts/build.ps1) and local PostgreSQL binaries. Usage: node tests/e2e/prep-corrections.mjs

import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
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
  posCounterSale,
  posOpenOrder,
  posQty,
  posSend,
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
const click = (cdp, selector) => $(cdp, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('missing ' + ${JSON.stringify(selector)}); e.click(); })()`);
const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
const state = (cdp) => $(cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state`);

async function shot(cdp, name) {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }); // the app's WebView only
  writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from(data, 'base64'));
}

/** Minimal cookie-jar HTTPS client (cloud owner API, kitchen display API). */
function httpsClient(base, extraHeaders = {}) {
  const jar = new Map();
  return (method, url, body, expected = [200, 201, 202, 204]) =>
    new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const req = https.request(
        `${base}${url}`,
        {
          method,
          rejectUnauthorized: false, // throwaway development certificates, on loopback
          headers: {
            Accept: 'application/json',
            ...extraHeaders,
            ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
            ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
          },
        },
        (res) => {
          for (const c of res.headers['set-cookie'] ?? []) {
            const [pair] = c.split(';');
            const i = pair.indexOf('=');
            if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1));
            else jar.delete(pair.slice(0, i));
          }
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => {
            if (!expected.includes(res.statusCode)) return reject(new Error(`${method} ${url}: ${res.statusCode} ${text.slice(0, 200)}`));
            resolve(text ? JSON.parse(text) : null);
          });
        },
      );
      req.on('error', reject);
      req.setTimeout(15_000, () => req.destroy(new Error('timeout')));
      if (data) req.write(data);
      req.end();
    });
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

await runTest('prep-corrections', async (session) => {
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
  const gw = (sql, ...params) => {
    const conn = new DatabaseSync(path.join(gwDir, 'gateway.db'), { readOnly: true });
    try {
      return conn.prepare(sql).all(...params);
    } finally {
      conn.close();
    }
  };
  const gwValue = (sql, ...params) => Object.values(gw(sql, ...params)[0] ?? { v: null })[0];

  // The kitchen's network printer (raw ESC/POS over TCP); the bar has none (display-only station).
  const kitchenTickets = [];
  const printer = net.createServer((sock) => {
    const parts = [];
    sock.on('data', (d) => parts.push(d));
    sock.on('end', () => parts.length && kitchenTickets.push(Buffer.concat(parts).toString('latin1')));
    sock.on('error', () => undefined);
  });
  await new Promise((r) => printer.listen(0, '127.0.0.1', r));
  const printerPort = printer.address().port;

  try {
    // --- Cloud, tenant, catalog (a kitchen dish, a bar drink) ---
    cloudCli('migrate');
    pg.grantApp();
    pg.grantPlatform(execFileSync(clExe, ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env: cloudEnv }));
    const certPin = cloudCli('dev-cert', '--out', path.join(dir, 'cloud.pfx'), '--host', '127.0.0.1').sha256;
    const branchId = crypto.randomUUID();
    gatewayCli(gwExe, gwDir, 'init', '--branch-id', branchId, '--branch-name', 'Succursale E2E');
    const orgId = cloudCli('org-create', '--name', 'Groupe E2E').organization_id;
    const businessId = cloudCli('business-create', '--org', orgId, '--name', 'Café E2E', '--currency', 'TND').business_id;
    cloudCli('branch-create', '--business', businessId, '--name', 'Succursale E2E', '--id', branchId);
    const [plats, drinks, pizza, espresso] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    pg.psql(`
      INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${plats}', 'Plats', 0, 1, now()),
        ('${orgId}', '${businessId}', '${drinks}', 'Boissons chaudes', 1, 1, now());
      INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, sku, price_minor, currency, destination, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${pizza}', '${plats}', 'Pizza margherita', NULL, 14000, 'TND', 'cuisine', 0, 1, now()),
        ('${orgId}', '${businessId}', '${espresso}', '${drinks}', 'Caf' || chr(233) || ' express', NULL, 2500, 'TND', 'bar', 1, 1, now());`);
    const cloud = spawn(clExe, ['run', '--listen', origin, '--certificate', path.join(dir, 'cloud.pfx')], { env: cloudEnv, stdio: ['ignore', openSync(path.join(dir, 'cloud.log'), 'w'), 'ignore'] });
    session.spawned.push(cloud);
    await waitForTcp(cloudPort, 'cloud listening');

    const api = httpsClient(origin);
    const email = `owner.${randomBytes(4).toString('hex')}@example.tn`;
    await api('POST', '/v1/auth/register', { email, password: PASSWORD });
    await api('POST', '/v1/auth/verify-email', { token: await mailToken(email, '/app/auth/verify-email') });
    await api('POST', '/v1/auth/login', { email, password: PASSWORD });
    const setup = await api('POST', '/v1/me/mfa/totp');
    await api('POST', '/v1/me/mfa/totp/confirm', { code: totp(base32(setup.sharedKey), Math.floor(Date.now() / 30_000)) });
    cloudCli('owner-invite', '--org', orgId, '--email', email);
    await api('POST', '/v1/auth/onboarding/accept', { token: await mailToken(email, '/app/auth/accept-invite') });
    const staffUrl = `/v1/organizations/${orgId}/businesses/${businessId}/staff`;
    const nour = await api('POST', staffUrl, { displayName: 'Nour Haddad', role: 'caissier', branchIds: [branchId] });
    const sami = await api('POST', staffUrl, { displayName: 'Sami Trabelsi', role: 'manager', branchIds: [branchId] });

    // --- Gateway linked (catalog + staff), POS paired, cashier signed in ---
    const gateway = spawn(gwExe, ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`, '--sync-max-backoff', '2', '--sync-timeout', '5', '--catalog-poll', '1'], { stdio: 'ignore' });
    session.spawned.push(gateway);
    await waitForTcp(gwPort, 'gateway listening');
    gatewayCli(gwExe, gwDir, 'cloud-link', '--url', origin, '--code', cloudCli('gateway-code', '--branch', branchId).code, '--pin', certPin);
    await waitUntil(() => gwValue('SELECT staged_revision FROM catalog_state') >= 4, 'cloud catalog staged', 45_000);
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
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pos"]').dataset.products === '2'`), 'POS grid shows the cloud catalog');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'till locked');
    await typePin(pos.cdp, nour.pin);
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'cashier signed in');

    // --- The printer registry needs the "reports" permission: the cashier is refused, the manager's approval works ---
    const printerReq = (approvalToken) => ({ operationId: crypto.randomUUID(), printerId: null, expectedVersion: null, name: 'Cuisine', model: null, connection: 'lan', address: '127.0.0.1',
      port: printerPort, destinations: ['kitchen'], enabled: true, paperWidthMm: 80, copies: 1, cut: true, approvalToken });
    const refused = await bridge(pos.cdp, 'printers.save', printerReq(null));
    assert(!refused.ok && /forbidden|permission|approval/i.test(refused.error.code), `cashier cannot change printers (${refused.error?.code})`);
    const approval = await bridge(pos.cdp, 'operator.authorize', { pin: sami.pin, action: 'reports', orderId: null });
    assert(approval.ok, 'manager approval for printers');
    const saved = await bridge(pos.cdp, 'printers.save', printerReq(approval.result.token));
    assert(saved.ok, `printer saved with the manager's approval (${saved.error?.code ?? 'ok'})`);
    const audit = gw(`SELECT change, operator_name AS o FROM printer_revisions ORDER BY revision DESC LIMIT 1`)[0];
    assert(audit.change.startsWith('created') && audit.o === 'Nour Haddad', 'printer change audited (who asked)', JSON.stringify(audit));

    // --- Kitchen display (API, same cookie/CSRF rules as the browser) ---
    const code = /Code d'appairage : (\S+)/.exec(gatewayCli(gwExe, gwDir, 'kds-pair', '--name', 'Passe', '--stations', 'kitchen,bar'))[1];
    const kds = httpsClient(`https://127.0.0.1:${gwPort}`, { 'X-KDS-Request': '1', Origin: `https://127.0.0.1:${gwPort}` });
    await kds('POST', '/kds/api/pair', { code });
    const kdsTickets = async () => (await kds('GET', '/kds/api/tickets')).tickets;

    // --- Order: 2 pizzas + 1 espresso sent; the kitchen ticket names the cashier ---
    const orderId = await posCounterSale(pos.cdp, [pizza, pizza, espresso]);
    await posSend(pos.cdp);
    await waitUntil(() => kitchenTickets.length === 1, 'kitchen ticket printed');
    assert(kitchenTickets[0].includes('Par : Nour'), 'kitchen ticket: operator');
    assertEqual(gw(`SELECT operator_name AS o FROM prep_tickets WHERE order_id = ? AND station_id = 'kitchen'`, orderId)[0].o, 'Nour Haddad', 'ticket attributed to the cashier');
    await waitUntil(async () => (await kdsTickets()).filter((t) => t.orderId === orderId).length === 2, 'KDS: kitchen and bar tickets (bar is display-only)');

    // --- Correction: the cashier takes back a pizza already sent; the manager approves with a PIN ---
    await click(pos.cdp, `[data-card="${pizza}"]`);
    await sleep(250);
    await $(pos.cdp, `document.querySelector('[data-card="${pizza}"] button[aria-label="Diminuer la quantité"]').click()`);
    await waitUntil(() => $(pos.cdp, `[...document.querySelectorAll('[data-testid="pos"] [role="status"] button')].some((b) => b.textContent.includes('Retirer 1'))`), 'till: sent item, "Retirer 1" offered');
    await shot(pos.cdp, 'correction-offer');
    await $(pos.cdp, `[...document.querySelectorAll('[data-testid="pos"] [role="status"] button')].find((b) => b.textContent.includes('Retirer 1')).click()`);
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'correction asks for a PIN');
    await typePin(pos.cdp, nour.pin);
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-message"]')?.dataset.tone === 'danger'`), 'the cashier cannot approve a correction');
    await typePin(pos.cdp, sami.pin);
    await waitUntil(() => gw(`SELECT COUNT(*) AS n FROM prep_tickets WHERE order_id = ? AND kind = 'void'`, orderId)[0].n === 1, 'gateway: CORRECTION ticket (kitchen only)');
    assertEqual(gw(`SELECT quantity AS q, operator_name AS o, approved_by_name AS a FROM order_line_voids WHERE order_id = ?`, orderId), [{ q: 1, o: 'Nour Haddad', a: 'Sami Trabelsi' }], 'correction recorded with both names');
    assertEqual(gw(`SELECT quantity AS q, sent_quantity AS s, voided_quantity AS v FROM shared_order_lines WHERE order_id = ? AND product_id = ?`, orderId, pizza)[0], { q: 1, s: 1, v: 1 }, 'line: 1 left, 1 voided');
    await waitUntil(() => kitchenTickets.some((t) => t.includes('CORRECTION')), 'kitchen printer: CORRECTION ticket');
    await waitUntil(async () => (await posQty(pos.cdp, pizza)) === 1, 'till shows 1 pizza');
    await waitUntil(async () => (await kdsTickets()).some((t) => t.orderId === orderId && t.kind === 'void' && t.lines[0].quantity === 1), 'KDS: correction listed');
    let immutable = false;
    try {
      const conn = new DatabaseSync(path.join(gwDir, 'gateway.db'));
      try {
        conn.exec(`DELETE FROM order_line_voids WHERE order_id = '${orderId}'`);
      } finally {
        conn.close();
      }
    } catch {
      immutable = true;
    }
    assert(immutable, 'correction history cannot be deleted');

    // --- Cancellation with a reason and the manager's PIN: ANNULATION for every station ---
    await posOpenOrder(pos.cdp, orderId, 'En préparation');
    await waitUntil(() => exists(pos.cdp, '[data-odcancel]'), 'cancel offered');
    await click(pos.cdp, '[data-odcancel]');
    await waitUntil(() => exists(pos.cdp, '[data-reason="Client parti"]'), 'reasons');
    await click(pos.cdp, '[data-reason="Client parti"]');
    await click(pos.cdp, '[data-cxok]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'cancellation asks for a PIN');
    await typePin(pos.cdp, sami.pin);
    await waitUntil(() => gwValue(`SELECT cancelled_at FROM shared_orders WHERE id = ?`, orderId) !== null, 'gateway: order cancelled');
    assertEqual(gw(`SELECT station_id AS s FROM prep_tickets WHERE order_id = ? AND kind = 'cancel' ORDER BY s`, orderId).map((r) => r.s), ['bar', 'kitchen'], 'ANNULATION per station');
    assertEqual(gw(`SELECT COUNT(*) AS n FROM prep_tickets WHERE order_id = ? AND kind = 'order' AND status = 'cancelled'`, orderId)[0].n, 2, 'pending order tickets closed as cancelled');
    await waitUntil(() => kitchenTickets.some((t) => t.includes('ANNULATION')), 'kitchen printer: ANNULATION ticket');
    await waitUntil(async () => (await kdsTickets()).filter((t) => t.orderId === orderId && t.kind === 'cancel').length === 2, 'KDS: cancellations listed for kitchen and bar');
    assertEqual(gw(`SELECT COUNT(*) AS n FROM print_jobs WHERE order_id = ? AND status = 'sent'`, orderId)[0].n, 3, 'kitchen printed: order, correction, cancellation (once each)');

    await session.stop(pos, { force: false });
    log('corrections and cancellations done');
  } finally {
    printer.close();
    try {
      pg.stop();
    } catch {
      // already stopped
    }
  }
});
