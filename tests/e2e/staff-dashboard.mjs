// End-to-end (Phase 2.2C, doc 20): Owner Dashboard → cloud catalog → live POS grid, and staff PIN sign-in on a real
// POS desktop terminal through its branch gateway.
//
//   throwaway PostgreSQL → cloud (dashboard served under /app) → owner account (password + TOTP) through the API
//   → staff created in the cloud (PINs returned once) → gateway linked: catalog adopted, staff synchronized
//   → POS paired through its UI: the till is locked; the waiter unlocks it with her PIN on the keypad
//   → the owner signs in to the Owner Dashboard in a real browser (Edge, headless) with MFA and changes a price
//   → the POS product grid shows the new price live (no restart)
//   → a shared order taken by the waiter is attributed to her; her cancellation needs the manager's PIN
//   → lock, wrong PIN refused, unlock; deactivation in the cloud revokes her session on the till.
//
// Requires a Debug build (scripts/build.ps1: POS UI, Owner Dashboard, .NET), local PostgreSQL binaries and Microsoft Edge.
// Usage: node tests/e2e/staff-dashboard.mjs

import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
process.removeAllListeners('warning');
const { DatabaseSync } = await import('node:sqlite');
import {
  assert,
  assertEqual,
  Cdp,
  cloudExe,
  desktopExe,
  fill,
  gatewayCli,
  gatewayExe,
  log,
  posCounterSale,
  posModule,
  posOpenOrder,
  posSend,
  posState,
  posTileText,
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
const edgePort = posPort + 600;
const origin = `https://127.0.0.1:${cloudPort}`;
const PASSWORD = 'correct horse battery staple';
const EDGE = [
  path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find((p) => existsSync(p));

const $ = (cdp, js) => cdp.evaluate(js);
const click = (cdp, selector) => $(cdp, `document.querySelector(${JSON.stringify(selector)}).click()`);
const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
const state = (cdp) => $(cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state`);

/** Minimal cookie-jar HTTPS client for the owner's API calls (no Origin header: a same-site, non-browser client). */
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
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null, raw: text }));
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

// RFC 6238 (independent of the server's implementation).
function base32(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out = [];
  for (const c of text.replace(/=+$/, '')) {
    value = (value << 5) | alphabet.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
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
const currentStep = () => Math.floor(Date.now() / 30_000);
/** A code for a step after `used` (TOTP codes are single use). */
async function freshTotp(secret, used) {
  while (currentStep() <= used) await sleep(500);
  const step = currentStep();
  return { code: totp(secret, step), step };
}

async function typePin(cdp, pin) {
  // The keypad ignores keys while it checks a code or shows a refusal (it then clears itself).
  await waitUntil(() => $(cdp, `document.querySelector('[data-testid="pin-dots"]')?.dataset.filled === '0'`), 'PIN keypad ready');
  await sleep(100);
  for (const d of pin) {
    await click(cdp, `[data-testid="pin-key-${d}"]`);
    await sleep(60);
  }
}

await runTest('staff-dashboard', async (session) => {
  assert(!!EDGE, 'Microsoft Edge installed (drives the Owner Dashboard)');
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
    POS_CLOUD_PUBLIC_ORIGIN: origin, // the dashboard is served by the API itself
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
        const text = readFileSync(path.join(mailDir, f), 'utf8');
        if (!text.toLowerCase().includes(`to: ${email}\r\n`)) continue;
        const m = new RegExp(`${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${link}#token=([A-Za-z0-9_-]+)`).exec(text);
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

  const children = [];
  let edgeCdp;
  try {
    // --- Cloud: tenant, business (TND), branch, catalog ---
    assert(cloudCli('migrate').schema.includes('CloudStaff'), 'cloud schema migrated (staff)');
    pg.grantApp();
    pg.grantPlatform(execFileSync(clExe, ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env: cloudEnv }));
    const pin = cloudCli('dev-cert', '--out', path.join(dir, 'cloud.pfx'), '--host', '127.0.0.1').sha256;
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

    const cloud = spawn(clExe, ['run', '--listen', origin, '--certificate', path.join(dir, 'cloud.pfx')], { env: cloudEnv, stdio: 'ignore' });
    session.spawned.push(cloud);
    children.push(cloud);
    await waitForTcp(cloudPort, 'cloud listening');

    // --- Owner account through the API: verified e-mail, TOTP, owner of the organization ---
    const api = cloudClient();
    const email = `owner.${randomBytes(4).toString('hex')}@example.tn`;
    await api('POST', '/v1/auth/register', { email, password: PASSWORD });
    await api('POST', '/v1/auth/verify-email', { token: await mailToken(email, '/app/auth/verify-email') });
    await api('POST', '/v1/auth/login', { email, password: PASSWORD });
    const setup = await api('POST', '/v1/me/mfa/totp');
    const secret = base32(setup.sharedKey);
    let used = currentStep() - 1;
    const confirm = await freshTotp(secret, used);
    used = confirm.step;
    await api('POST', '/v1/me/mfa/totp/confirm', { code: confirm.code });
    cloudCli('owner-invite', '--org', orgId, '--email', email);
    await api('POST', '/v1/auth/onboarding/accept', { token: await mailToken(email, '/app/auth/accept-invite') });
    log('Owner account ready (password + TOTP)');

    // --- Staff in the cloud: PINs returned once ---
    const staffUrl = `/v1/organizations/${orgId}/businesses/${businessId}/staff`;
    const lina = await api('POST', staffUrl, { displayName: 'Lina Ben Salah', role: 'serveur', branchIds: [branchId] });
    const sami = await api('POST', staffUrl, { displayName: 'Sami Trabelsi', role: 'manager', branchIds: [branchId] });
    assert(/^\d{4}$/.test(lina.pin) && /^\d{4}$/.test(sami.pin) && lina.pin !== sami.pin, 'two distinct 4-digit PINs issued');
    const listed = await api('GET', staffUrl);
    assert(!JSON.stringify(listed).includes('"pin"'), 'list carries no PIN field');

    // --- Gateway linked: cloud catalog adopted, staff synchronized ---
    const gateway = spawn(gwExe, ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`, '--sync-max-backoff', '2', '--sync-timeout', '5', '--catalog-poll', '1'], { stdio: 'ignore' });
    session.spawned.push(gateway);
    children.push(gateway);
    await waitForTcp(gwPort, 'gateway listening');
    gatewayCli(gwExe, gwDir, 'cloud-link', '--url', origin, '--code', cloudCli('gateway-code', '--branch', branchId).code, '--pin', pin);
    await waitUntil(() => gwValue('SELECT staged_revision FROM catalog_state') >= 3, 'cloud catalog staged', 45_000);
    gatewayCli(gwExe, gwDir, 'catalog-adopt');
    await waitUntil(() => gwValue("SELECT COUNT(*) FROM catalog_state WHERE mode = 'cloud'") === 1, 'cloud catalog adopted', 30_000);
    await waitUntil(() => gwValue('SELECT COUNT(*) FROM staff_members') === 2, 'staff synchronized to the gateway', 30_000);
    const stored = JSON.stringify(gw('SELECT * FROM staff_members'));
    assert(!stored.includes(`"${lina.pin}"`) && !stored.includes(`"${sami.pin}"`), 'gateway stores verifiers, not PINs');

    // --- POS paired through its UI: locked until a PIN is entered ---
    const pos = await session.launch(posExe, posPort);
    const pairing = gatewayCli(gwExe, gwDir, 'enroll', '--name', 'Caisse E2E');
    await click(pos.cdp, '[data-testid="gateway-status"]');
    await fill(pos.cdp, 'gw-url', `https://127.0.0.1:${gwPort}`);
    await fill(pos.cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(pairing)[1]);
    await fill(pos.cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(pairing)[1]);
    await click(pos.cdp, '[data-testid="gw-enroll"]');
    await waitUntil(async () => (await state(pos.cdp)) === 'connected', 'POS connected to the gateway');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pos"]').dataset.products === '2'`), 'POS grid shows the cloud catalog');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'till locked: PIN dialog shown');

    await typePin(pos.cdp, '1111');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-message"]')?.dataset.tone === 'danger'`), 'wrong PIN refused on the keypad');
    await typePin(pos.cdp, lina.pin);
    await waitUntil(async () => (await posState(pos.cdp)).operator, 'operator signed in');
    assertEqual((await posState(pos.cdp)).operator, 'Lina Ben Salah', 'operator chip');
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'PIN dialog closed');

    // --- Owner Dashboard in a real browser: sign-in with MFA, price change ---
    const edge = spawn(EDGE, [`--remote-debugging-port=${edgePort}`, `--user-data-dir=${path.join(dir, 'edge')}`, '--headless=new', '--no-first-run',
      '--no-default-browser-check', '--ignore-certificate-errors', '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore' });
    session.spawned.push(edge);
    children.push(edge);
    const target = await waitUntil(async () => {
      const list = await (await fetch(`http://127.0.0.1:${edgePort}/json/list`)).json();
      return list.find((t) => t.type === 'page');
    }, 'Edge page target');
    edgeCdp = await Cdp.connect(target.webSocketDebuggerUrl);
    await edgeCdp.send('Page.navigate', { url: `${origin}/app/` });
    await waitUntil(() => exists(edgeCdp, '[data-testid="sign-in"]'), 'dashboard: sign-in page');
    await fill(edgeCdp, 'sign-in-email', email);
    await fill(edgeCdp, 'sign-in-password', PASSWORD);
    await click(edgeCdp, '[data-testid="sign-in-submit"]');
    await waitUntil(() => exists(edgeCdp, '[data-testid="sign-in-code"]'), 'dashboard: MFA step');
    const second = await freshTotp(secret, used);
    used = second.step;
    await fill(edgeCdp, 'sign-in-code', second.code);
    await click(edgeCdp, '[data-testid="sign-in-submit"]');
    // Phase 2.4H: the dashboard opens on "Vue d'ensemble"; Produits is in the sidebar.
    await waitUntil(() => exists(edgeCdp, '[data-testid="nav-products"]'), 'dashboard: signed in');
    await click(edgeCdp, '[data-testid="nav-products"]');
    await waitUntil(() => $(edgeCdp, `document.querySelectorAll('[data-testid="product-row"]').length === 2`), 'dashboard: products listed from the catalog API');
    const cookieJs = await $(edgeCdp, 'document.cookie');
    assert(!cookieJs.includes('pos_session'), 'session cookie not readable by scripts (HttpOnly)');

    await click(edgeCdp, `[data-product="Café express"]`);
    await waitUntil(() => $(edgeCdp, `document.querySelector('[data-testid="product-editor"]')?.dataset.open === '1'`), 'dashboard: editor opened');
    await fill(edgeCdp, 'editor-price', '3,2');
    await click(edgeCdp, '[data-testid="editor-save"]');
    await waitUntil(() => $(edgeCdp, `(document.querySelector('[data-testid="toast"]')?.textContent ?? '').includes('enregistré')`), 'dashboard: saved');
    assertEqual(Number(pg.psql(`SELECT price_minor FROM catalog_products WHERE id = '${espresso}'`)), 3200, 'cloud: price changed from the dashboard');

    // --- Live grid refresh on the POS ---
    await posModule(pos.cdp, 'caisse');
    await waitUntil(
      async () => ((await posTileText(pos.cdp, espresso)) ?? '').includes('3,200'),
      'POS grid shows the new price live',
      45_000,
    );

    // --- Shared order attributed to the operator; cancellation needs the manager ---
    // Phase 2.4C: a counter sale on the approved order view, sent to preparation.
    const orderId = await posCounterSale(pos.cdp, [espresso]);
    await posSend(pos.cdp);
    assertEqual(
      gw('SELECT created_by_operator_id AS c, submitted_by_operator_id AS s FROM shared_orders WHERE id = ?', orderId)[0],
      { c: lina.member.id, s: lina.member.id },
      'gateway: order attributed to the waiter',
    );
    assertEqual(
      gwValue('SELECT unit_price_minor FROM shared_order_lines WHERE order_id = ?', orderId),
      3200,
      'order priced with the price set in the dashboard',
    );

    // "Commandes & Historique": the order's drawer → cancel with a reason → manager PIN (items were sent).
    await posOpenOrder(pos.cdp, orderId, 'En préparation');
    await waitUntil(() => exists(pos.cdp, '[data-odcancel]'), 'UI: cancel action offered');
    await click(pos.cdp, '[data-odcancel]');
    await waitUntil(() => exists(pos.cdp, '[data-reason="Client parti"]'), 'UI: cancel dialog');
    await click(pos.cdp, '[data-reason="Client parti"]');
    await click(pos.cdp, '[data-cxok]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-dialog"]')?.dataset.pinTitle?.startsWith('Annuler la commande')`), 'UI: manager authorization requested');
    await typePin(pos.cdp, lina.pin);
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-message"]')?.dataset.tone === 'danger'`), 'the waiter cannot authorize her own cancellation');
    await typePin(pos.cdp, sami.pin);
    await waitUntil(() => gwValue('SELECT cancelled_at IS NOT NULL FROM shared_orders WHERE id = ?', orderId) === 1, 'UI: order cancelled', 20_000).catch(async (e) => {
      log(`toast: ${await $(pos.cdp, `document.querySelector('[data-testid="pos"] [role="status"]')?.textContent`)} · pin: ${await $(pos.cdp, `document.querySelector('[data-testid="pin-message"]')?.textContent`)}`);
      throw e;
    });
    await posOpenOrder(pos.cdp, orderId, 'Annulées');
    assertEqual(
      gw('SELECT cancelled_by_operator_id AS by, cancel_approved_by_id AS approver, cancel_reason AS reason FROM shared_orders WHERE id = ?', orderId)[0],
      { by: lina.member.id, approver: sami.member.id, reason: 'Client parti' },
      'gateway: cancellation attributed and approved',
    );
    await waitUntil(
      () => pg.psql(`SELECT cancelled_by_operator_id || '/' || cancel_approved_by_id FROM orders WHERE id = '${orderId}'`) === `${lina.member.id}/${sami.member.id}`,
      'cloud: cancellation synchronized with its attribution',
      45_000,
    );

    // --- Lock, unlock, revocation ---
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'approval dialog closed');
    await $(pos.cdp, `(() => { const r = document.querySelector('[data-testid="pos"]'); if (r.dataset.view !== 'menu') r.querySelector('button[aria-label$="menu principal"]').click(); })()`);
    await waitUntil(async () => (await posState(pos.cdp)).view === 'menu', 'main menu');
    await click(pos.cdp, '[data-testid="operator-lock"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'till locked by the operator');
    await typePin(pos.cdp, lina.pin);
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'unlocked with her PIN');

    await api('POST', `${staffUrl}/${lina.member.id}/deactivate`, { expectedVersion: lina.member.version });
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'deactivation in the cloud locks her till', 45_000);
    await typePin(pos.cdp, lina.pin);
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-message"]')?.dataset.tone === 'danger'`), 'deactivated PIN refused');
    assertEqual(gwValue('PRAGMA integrity_check'), 'ok', 'gateway SQLite intact');

    await session.stop(pos, { force: false });
    const errors = session.logEntries().filter((e) => e.level === 'Error' || e.level === 'Critical');
    assertEqual(errors.map((e) => e.message), [], 'POS logs: no errors');
    const posLogs = session.logEntries().map((e) => JSON.stringify(e)).join('\n');
    assert(!/"pin"\s*:\s*"\d/.test(posLogs), 'POS logs: no PIN value');
  } finally {
    edgeCdp?.close();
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
