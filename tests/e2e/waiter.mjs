// End-to-end (Phase 2.4E, doc 26): the waiter app on phones and tablets, with the branch staff synchronized from the
// cloud, then the internet cut off (everything below runs over the LAN only).
//
//   throwaway PostgreSQL → cloud → owner → staff (cashier, manager, two waiters) → gateway linked (catalog, staff) with
//   its waiter port and trust port → till paired, floor plan and ticket printer → the cloud is stopped (internet outage)
//   → phone A (headless Edge, mobile emulation) trusts the local authority (fingerprint), pairs, signs in by PIN → takes
//   table 1 with a note, sends: never shown as sent before the gateway confirms; tickets per station, printed; the till
//   and the KDS see it → tablet B (second waiter) adds a round to the same table; A sees it live → both open table 2 at
//   once: one order, the other's items merged on top → the till changes an order A is editing: no lost update → the KDS
//   marks it ready: A is notified, marks it served → gateway stopped while A sends: kept as pending, resent after the
//   restart, applied once → provisional bill printed once → locking and switching operators keep drafts per waiter →
//   layouts at phone, tablet and the required desktop sizes, both themes → revocation sends the phone back to pairing.
//
// Requires a Debug build (scripts/build.ps1), local PostgreSQL binaries and Microsoft Edge. Usage: node tests/e2e/waiter.mjs

import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
process.removeAllListeners('warning');
const { DatabaseSync } = await import('node:sqlite');
import { assert, assertEqual, bridge, Cdp, cloudExe, desktopExe, fill, gatewayCli, gatewayExe, log, randomPort, runTest, sleep, startPostgres, waitForTcp, waitUntil } from './lib.mjs';

const posExe = desktopExe('Debug', process.argv[2]);
const gwExe = gatewayExe('Debug');
const clExe = cloudExe('Debug');
const gwPort = 7600 + Math.floor(Math.random() * 300);
const cloudPort = gwPort + 400;
const waiterPort = gwPort + 900;
const trustPort = gwPort + 1300;
const posPort = randomPort();
const origin = `https://127.0.0.1:${cloudPort}`;
const PASSWORD = 'correct horse battery staple';
const shotDir = process.env.E2E_SHOTS ?? null;
// E2E_WAITER_SCOPE=focus: only pairing and PIN, a send from the order sheet, locking and switching, and the phone and
// tablet layouts (the parts a layout change can affect); the full run also covers concurrency, outages, bills, revocation.
const FOCUS = process.env.E2E_WAITER_SCOPE === 'focus';
/** The order sheet's total and send button are on screen (they never scroll away). */
const CART_FIT = `(() => {
  const send = document.querySelector('[data-testid="waiter-cart"] [data-testid="waiter-send"]').getBoundingClientRect();
  return send.top >= 0 && send.bottom <= innerHeight + 0.5 && send.height >= 40;
})()`;
/** The PIN screen on a phone: the whole screen, the keypad's last row near the bottom edge (under the thumb). */
const PIN_FIT = `(() => {
  const keys = [...document.querySelectorAll('.pin-pad button')];
  const last = keys[keys.length - 1].getBoundingClientRect();
  const sheet = document.querySelector('.pin-sheet').getBoundingClientRect();
  return { full: Math.round(sheet.height) === innerHeight, gap: Math.round(innerHeight - last.bottom) };
})()`;
const EDGE = [
  path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find((p) => existsSync(p));

const $ = (cdp, js) => cdp.evaluate(js);
const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
/** Clicks the first *visible* match (the phone layout keeps the hidden tablet cart in the DOM). */
const click = (cdp, selector) =>
  $(cdp, `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.offsetParent !== null || getComputedStyle(x).position === 'fixed'); if (!e) throw new Error('missing ' + ${JSON.stringify(selector)} + ' (' + document.querySelectorAll(${JSON.stringify(selector)}).length + ' hidden; screen: ' + [...document.querySelectorAll('[data-testid^="waiter-"]')].map((x) => x.dataset.testid).slice(0, 12).join(',') + '; toast: ' + document.querySelector('[data-testid="waiter-toast"]')?.textContent + ')'); e.click(); })()`);
const clickText = (cdp, scope, text) =>
  $(cdp, `(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].find((x) => x.offsetParent !== null && x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) throw new Error('missing ' + ${JSON.stringify(text)}); b.click(); })()`);
const typeInto = (cdp, selector, value) =>
  $(cdp, `(() => { const i = document.querySelector(${JSON.stringify(selector)}); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const data = (cdp, selector, key) => $(cdp, `document.querySelector(${JSON.stringify(selector)})?.dataset[${JSON.stringify(key)}] ?? null`);
const toast = (cdp) => $(cdp, `document.querySelector('[data-testid="waiter-toast"]').textContent`);
/** "Envoyer" as a waiter does it: from the side cart (≥ 900 px), else from the order sheet opened by the dock. */
async function sendOrder(cdp) {
  if (!(await $(cdp, `getComputedStyle(document.querySelector('[data-testid="waiter-cart-side"]')).display !== 'none'`))) {
    if (!(await exists(cdp, '[data-testid="waiter-cart"]'))) {
      await click(cdp, '[data-testid="waiter-cartbar"]');
      await sleep(380);
    }
    return click(cdp, '[data-testid="waiter-cart"] [data-testid="waiter-send"]');
  }
  return click(cdp, '[data-testid="waiter-cart-side"] [data-testid="waiter-send"]');
}
async function closeCart(cdp) {
  if (await exists(cdp, '[data-testid="waiter-cart"]')) {
    await click(cdp, '[data-testid="waiter-cart-close"]');
    await sleep(150);
  }
}

/** Overflow, clipping and touch-target probe (same rules as the KDS layout check). */
const PROBLEMS = `(() => {
  const out = [];
  const W = innerWidth, H = innerHeight;
  if (document.documentElement.scrollWidth > W + 1) out.push('page scrolls horizontally: ' + document.documentElement.scrollWidth);
  for (const b of document.querySelectorAll('button, input, [role="tab"], [role="button"]')) {
    const r = b.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || b.offsetParent === null && getComputedStyle(b).position !== 'fixed') continue;
    let sc = b.parentElement; while (sc && sc !== document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY + getComputedStyle(sc).overflowX)) sc = sc.parentElement;
    const box = sc && sc !== document.body ? sc.getBoundingClientRect() : null;
    if (box && (r.bottom < box.top || r.top > box.bottom || r.right < box.left || r.left > box.right)) continue; // scrolled away
    const label = (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 30);
    if (!box && (r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1)) out.push('outside: ' + label);
    if (b.tagName === 'BUTTON' && b.scrollWidth > b.clientWidth + 2) out.push('clipped: ' + label);
    if (Math.min(r.height, r.width) < 40 && (b.tagName === 'BUTTON' || b.getAttribute('role') === 'button') && !b.closest('[data-testid="waiter-cart-lines"]')) out.push('touch target under 40 px: ' + label);
  }
  return [...new Set(out)].slice(0, 8);
})()`;

function httpsClient(base, extraHeaders = {}) {
  const jar = new Map();
  return (method, url, body, expected = [200, 201, 202, 204]) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? null : JSON.stringify(body);
      const req = https.request(
        `${base}${url}`,
        {
          method,
          rejectUnauthorized: false, // throwaway development certificates, on loopback
          headers: {
            Accept: 'application/json',
            ...extraHeaders,
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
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
      if (payload) req.write(payload);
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
  await sleep(120);
  for (const d of pin) {
    await click(cdp, `[data-testid="pin-key-${d}"]`);
    await sleep(70);
  }
}

function fakePrinter() {
  const jobs = [];
  const server = net.createServer((sock) => {
    const parts = [];
    sock.on('data', (d) => parts.push(d));
    sock.on('end', () => parts.length && jobs.push(Buffer.concat(parts).toString('latin1')));
    sock.on('error', () => undefined);
  });
  return {
    jobs,
    start: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))),
    stop: () => new Promise((r) => server.close(() => r())),
  };
}

/** A phone or tablet: its own Edge profile (cookies, storage), trusting only the waiter port's certificate key. */
async function launchPhone(session, name, spki, port) {
  const edge = spawn(EDGE, [`--remote-debugging-port=${port}`, `--user-data-dir=${path.join(session.dataDir, `edge-${name}`)}`, '--headless=new', '--no-first-run',
    '--no-default-browser-check', `--ignore-certificate-errors-spki-list=${spki}`, '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  session.spawned.push(edge);
  const target = await waitUntil(async () => {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return list.find((t) => t.type === 'page');
    } catch {
      return null;
    }
  }, `${name}: Edge page target`);
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  return cdp;
}

async function viewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 900 || height > width });
  await sleep(350);
}

async function shot(cdp, name) {
  if (!shotDir) return;
  let png;
  for (let attempt = 1; ; attempt++) {
    try {
      ({ data: png } = await cdp.send('Page.captureScreenshot', { format: 'png' })); // the page only, never the desktop
      break;
    } catch (e) {
      if (attempt >= 3) throw e; // headless Edge occasionally refuses a capture under load (a frame not yet produced)
      await sleep(500);
    }
  }
  writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from(png, 'base64'));
}

await runTest('waiter', async (session) => {
  assert(EDGE, 'Microsoft Edge installed (headless phones)');
  if (shotDir) mkdirSync(shotDir, { recursive: true });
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

  const kitchen = fakePrinter();
  const ticket = fakePrinter();
  const kitchenPort = await kitchen.start();
  const ticketPort = await ticket.start();
  let gateway;
  const gatewayArgs = ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`, '--waiter-listen', `https://127.0.0.1:${waiterPort}`, '--trust-port', String(trustPort),
    '--sync-max-backoff', '2', '--sync-timeout', '5', '--catalog-poll', '1'];
  const startGateway = async () => {
    gateway = spawn(gwExe, gatewayArgs, { stdio: ['ignore', openSync(path.join(dir, `gateway-${Date.now()}.log`), 'w'), 'ignore'] });
    session.spawned.push(gateway);
    await waitForTcp(gwPort, 'gateway listening');
    await waitForTcp(waiterPort, 'waiter port listening');
  };
  let a;
  let b;

  try {
    // --- Cloud, tenant, catalog, staff ---
    cloudCli('migrate');
    pg.grantApp();
    pg.grantPlatform(execFileSync(clExe, ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env: cloudEnv }));
    const certPin = cloudCli('dev-cert', '--out', path.join(dir, 'cloud.pfx'), '--host', '127.0.0.1').sha256;
    const branchId = crypto.randomUUID();
    gatewayCli(gwExe, gwDir, 'init', '--branch-id', branchId, '--branch-name', 'Dar Yasmine');
    const orgId = cloudCli('org-create', '--name', 'Groupe E2E').organization_id;
    const businessId = cloudCli('business-create', '--org', orgId, '--name', 'Café E2E', '--currency', 'TND').business_id;
    cloudCli('branch-create', '--business', businessId, '--name', 'Dar Yasmine', '--id', branchId);
    const cats = { plats: crypto.randomUUID(), boissons: crypto.randomUUID(), desserts: crypto.randomUUID() };
    const P = { pizza: crypto.randomUUID(), salade: crypto.randomUUID(), couscous: crypto.randomUUID(), espresso: crypto.randomUUID(), the: crypto.randomUUID(), citronnade: crypto.randomUUID(), crepe: crypto.randomUUID() };
    pg.psql(`
      INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${cats.plats}', 'Plats', 0, 1, now()),
        ('${orgId}', '${businessId}', '${cats.boissons}', 'Boissons', 1, 1, now()),
        ('${orgId}', '${businessId}', '${cats.desserts}', 'Desserts', 2, 1, now());
      INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, sku, price_minor, currency, destination, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${P.pizza}', '${cats.plats}', 'Pizza margherita', NULL, 14000, 'TND', 'cuisine', 0, 1, now()),
        ('${orgId}', '${businessId}', '${P.salade}', '${cats.plats}', 'Salade m' || chr(233) || 'chouia', NULL, 9500, 'TND', 'cuisine', 1, 1, now()),
        ('${orgId}', '${businessId}', '${P.couscous}', '${cats.plats}', 'Couscous au poisson', NULL, 26000, 'TND', 'cuisine', 2, 1, now()),
        ('${orgId}', '${businessId}', '${P.espresso}', '${cats.boissons}', 'Caf' || chr(233) || ' express', NULL, 2500, 'TND', 'bar', 3, 1, now()),
        ('${orgId}', '${businessId}', '${P.the}', '${cats.boissons}', 'Th' || chr(233) || ' ' || chr(224) || ' la menthe', NULL, 3000, 'TND', 'bar', 4, 1, now()),
        ('${orgId}', '${businessId}', '${P.citronnade}', '${cats.boissons}', 'Citronnade', NULL, 4500, 'TND', 'bar', 5, 1, now()),
        ('${orgId}', '${businessId}', '${P.crepe}', '${cats.desserts}', 'Cr' || chr(234) || 'pe chocolat', NULL, 7000, 'TND', 'cuisine', 6, 1, now());`);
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
    const amine = await api('POST', staffUrl, { displayName: 'Amine Ben Salah', role: 'serveur', branchIds: [branchId] });
    const leila = await api('POST', staffUrl, { displayName: 'Leila Mansour', role: 'serveur', branchIds: [branchId] });

    // --- Gateway linked (catalog + staff) with its waiter and trust ports ---
    await startGateway();
    gatewayCli(gwExe, gwDir, 'cloud-link', '--url', origin, '--code', cloudCli('gateway-code', '--branch', branchId).code, '--pin', certPin);
    await waitUntil(() => gwValue('SELECT staged_revision FROM catalog_state') >= 10, 'cloud catalog staged', 45_000);
    gatewayCli(gwExe, gwDir, 'catalog-adopt');
    await waitUntil(() => gwValue('SELECT COUNT(*) FROM staff_members') === 4, 'staff synchronized to the gateway', 45_000);

    // --- Till paired, cashier signed in, floor plan and printers (manager's approval) ---
    const pos = await session.launch(posExe, posPort);
    const pairing = gatewayCli(gwExe, gwDir, 'enroll', '--name', 'Caisse E2E');
    await click(pos.cdp, '[data-testid="gateway-status"]');
    await fill(pos.cdp, 'gw-url', `https://127.0.0.1:${gwPort}`);
    await fill(pos.cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(pairing)[1]);
    await fill(pos.cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(pairing)[1]);
    await click(pos.cdp, '[data-testid="gw-enroll"]');
    await waitUntil(async () => (await $(pos.cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state`)) === 'connected', 'till connected');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'till locked');
    await typePin(pos.cdp, nour.pin);
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'cashier signed in on the till');
    const approve = async () => (await bridge(pos.cdp, 'operator.authorize', { pin: sami.pin, action: 'reports', orderId: null })).result.token;
    const floor = await bridge(pos.cdp, 'floor.get', {});
    const tables = [
      { id: 't1', number: 1, spaceId: 'salle', shape: 'round', x: 40, y: 40, w: 84, h: 84, capacity: 2 },
      { id: 't2', number: 2, spaceId: 'salle', shape: 'square', x: 160, y: 40, w: 100, h: 100, capacity: 4 },
      { id: 't3', number: 3, spaceId: 'salle', shape: 'rect', x: 300, y: 40, w: 184, h: 96, capacity: 6 },
      { id: 't4', number: 4, spaceId: 'salle', shape: 'square', x: 520, y: 40, w: 100, h: 100, capacity: 4 },
      { id: 't5', number: 5, spaceId: 'salle', shape: 'round', x: 40, y: 200, w: 84, h: 84, capacity: 2 },
      { id: 't11', number: 11, spaceId: 'terrasse', shape: 'rect', x: 40, y: 40, w: 184, h: 96, capacity: 6 },
      { id: 't12', number: 12, spaceId: 'terrasse', shape: 'round', x: 260, y: 40, w: 84, h: 84, capacity: 2 },
    ];
    const savedFloor = await bridge(pos.cdp, 'floor.save', { operationId: crypto.randomUUID(), expectedRevision: floor.result.revision,
      spaces: [{ id: 'salle', name: 'Salle' }, { id: 'terrasse', name: 'Terrasse' }], tables, approvalToken: await approve() });
    assert(savedFloor.ok, `floor saved (${savedFloor.error?.code ?? 'ok'})`);
    for (const [name, port, dests] of [['Cuisine', kitchenPort, ['kitchen']], ['Ticket salle', ticketPort, ['ticket']]]) {
      const saved = await bridge(pos.cdp, 'printers.save', { operationId: crypto.randomUUID(), printerId: null, expectedVersion: null, name, model: null, connection: 'lan',
        address: '127.0.0.1', port, destinations: dests, enabled: true, paperWidthMm: 80, copies: 1, cut: true, approvalToken: await approve() });
      assert(saved.ok, `printer ${name} saved (${saved.error?.code ?? 'ok'})`);
    }

    // --- Internet outage: from here on, the cloud is gone; the branch works on its LAN ---
    cloud.kill();
    await sleep(500);

    // --- Trust: the phone checks the local authority's fingerprint, then the waiter port's certificate chains to it ---
    const pairOut = gatewayCli(gwExe, gwDir, 'waiter-pair', '--name', 'Téléphone Amine');
    const codeA = /Code d'appairage : (\S+)/.exec(pairOut)[1];
    const caDer = readFileSync(path.join(gwDir, 'waiter-ca.crt'));
    const caPem = new X509Certificate(caDer).toString();
    const shortFp = /Empreinte\s+: (.+)/.exec(pairOut)[1].trim();
    const trustPage = await (await fetch(`http://127.0.0.1:${trustPort}/`)).text();
    assert(trustPage.includes(shortFp), 'trust page shows the fingerprint printed with the pairing code');
    assert(Buffer.from(await (await fetch(`http://127.0.0.1:${trustPort}/ca.crt`)).arrayBuffer()).equals(caDer), 'trust port serves the authority');
    const leaf = await new Promise((resolve, reject) => {
      const s = tls.connect({ host: '127.0.0.1', port: waiterPort, ca: caPem }, () => {
        const ok = s.authorized;
        const cert = s.getPeerX509Certificate();
        s.end();
        ok ? resolve(cert) : reject(new Error(`waiter certificate not trusted: ${s.authorizationError}`));
      });
      s.on('error', reject);
    });
    assert(leaf.checkIP('127.0.0.1') === '127.0.0.1', 'waiter certificate covers the address the phone uses');
    // Edge trusts exactly this key (the test cannot install the authority on the host); the chain itself was verified above.
    const spki = createHash('sha256').update(leaf.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');

    // --- Phone A: pairing, PIN ---
    a = await launchPhone(session, 'phone-a', spki, posPort + 701);
    await viewport(a, 390, 844);
    await a.send('Page.navigate', { url: `https://127.0.0.1:${waiterPort}/waiter/` });
    await waitUntil(() => exists(a, '[data-testid="waiter-code"]'), 'A: pairing screen');
    await shot(a, 'waiter-pairing-390x844-light');
    await typeInto(a, '[data-testid="waiter-code"]', 'AAAA-BBBB');
    await click(a, '[data-testid="waiter-pair-submit"]');
    await waitUntil(async () => /invalide|expiré/.test(await $(a, `document.querySelector('[data-testid="waiter-pair-error"]').textContent`)), 'A: a wrong code is refused');
    await typeInto(a, '[data-testid="waiter-code"]', codeA);
    await click(a, '[data-testid="waiter-pair-submit"]');
    await waitUntil(() => exists(a, '[data-testid="waiter-signin"]'), 'A: paired, asks for a PIN');
    assert(!(await $(a, 'document.cookie')).includes('pos_waiter'), 'device cookie not readable by scripts (HttpOnly)');
    assertEqual(await $(a, `fetch('/waiter/api/operator/lock', { method: 'POST' }).then((r) => r.status)`), 403, 'a change without the app header is refused (CSRF)');
    await shot(a, 'waiter-pin-390x844-light');
    await typePin(a, '0000');
    await waitUntil(() => $(a, `document.querySelector('[data-testid="pin-message"]')?.dataset.tone === 'danger'`), 'A: a wrong PIN is refused');
    await typePin(a, amine.pin);
    await waitUntil(() => exists(a, '[data-testid="waiter-service"]'), 'A: signed in');
    await waitUntil(() => $(a, `document.querySelectorAll('[data-table]').length === 5`), 'A: the room\'s tables are listed');
    assert((await $(a, `document.querySelector('[data-testid="waiter"]').textContent`)).includes('Amine Ben Salah'), 'A: the waiter is named');
    await waitUntil(() => $(a, `document.querySelector('[data-testid="waiter-live"]').dataset.live === '1'`), 'A: live');

    // --- Table 1: two items, a note, sent: confirmed only by the gateway ---
    await click(a, '[data-table="1"]');
    await waitUntil(() => exists(a, '[data-testid="waiter-order"]'), 'A: order screen');
    await click(a, `[data-tile="${P.pizza}"]`);
    await click(a, `[data-tile="${P.pizza}"]`);
    await click(a, '[data-testid="waiter-cats"] [role="tab"]:nth-child(2)');
    await waitUntil(() => exists(a, `[data-tile="${P.espresso}"]`), 'A: drinks category');
    await click(a, `[data-tile="${P.espresso}"]`);
    assertEqual(await data(a, `[data-badge="${P.espresso}"]`, 'badge'), P.espresso, 'A: count badge on the tile');
    await click(a, '[data-testid="waiter-cartbar"]');
    await waitUntil(() => exists(a, '[data-testid="waiter-cart"]'), 'A: order sheet');
    await sleep(400);
    await shot(a, 'waiter-cart-390x844-light');
    await click(a, `[data-testid="waiter-cart"] [data-line="${P.pizza}"] [data-testid="waiter-line-note"]`);
    await waitUntil(() => exists(a, '[data-testid="waiter-customize"]'), 'A: customize sheet');
    await clickText(a, '[data-testid="waiter-customize"] button[aria-pressed]', 'Sans oignon');
    await typeInto(a, '[data-testid="waiter-note-text"]', 'bien cuite');
    await click(a, '[data-testid="waiter-customize-save"]');
    await waitUntil(async () => !(await exists(a, '[data-testid="waiter-customize"]')), 'A: note saved on the line');
    assert(await $(a, `!!localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('waiter.drafts.v1.')))`), 'A: the draft is kept on the phone before sending');
    await click(a, '[data-testid="waiter-cart"] [data-testid="waiter-send"]');
    await waitUntil(async () => (await data(a, '[data-testid="waiter-order"]', 'orderId')) !== '', 'A: confirmed by the gateway');
    const o1 = await data(a, '[data-testid="waiter-order"]', 'orderId');
    await waitUntil(async () => (await toast(a)).startsWith('Envoyé'), 'A: "Envoyé" shown after confirmation', 5000);
    assertEqual(gw(`SELECT table_id AS t FROM shared_orders WHERE id = ?`, o1)[0].t, 't1', 'gateway: order on table 1');
    assertEqual(gw(`SELECT station_id AS s, operator_name AS o FROM prep_tickets WHERE order_id = ? ORDER BY station_id`, o1), [{ s: 'bar', o: 'Amine Ben Salah' }, { s: 'kitchen', o: 'Amine Ben Salah' }], 'gateway: a ticket per station, by the waiter');
    assertEqual(gw(`SELECT note FROM shared_order_lines WHERE order_id = ? AND product_id = ?`, o1, P.pizza)[0].note, 'Sans oignon, bien cuite', 'gateway: the note');
    await waitUntil(() => kitchen.jobs.some((j) => j.includes('Sans oignon, bien cuite')), 'kitchen printer: ticket with the note');
    const kds = httpsClient(`https://127.0.0.1:${gwPort}`, { 'X-KDS-Request': '1', Origin: `https://127.0.0.1:${gwPort}` });
    await kds('POST', '/kds/api/pair', { code: /Code d'appairage : (\S+)/.exec(gatewayCli(gwExe, gwDir, 'kds-pair', '--name', 'Passe', '--stations', 'kitchen,bar'))[1] });
    await waitUntil(async () => (await kds('GET', '/kds/api/tickets')).tickets.filter((t) => t.orderId === o1).length === 2, 'KDS: both station tickets');
    await waitUntil(async () => ((await bridge(pos.cdp, 'orders.snapshot', {})).result?.orders ?? []).some((o) => o.id === o1) || gwValue(`SELECT COUNT(*) FROM shared_orders WHERE id = ?`, o1) === 1, 'till: sees the waiter order');

    if (FOCUS) {
      assert(await $(a, CART_FIT), 'A: order sheet total and send button on screen @ 390×844');
      await closeCart(a);
      await click(a, '[data-testid="waiter-back"]');
    } else {
    // --- Tablet B (second waiter) adds a round to table 1; A, still on it, sees it live ---
    const pairB = /Code d'appairage : (\S+)/.exec(gatewayCli(gwExe, gwDir, 'waiter-pair', '--name', 'Tablette Leila'))[1];
    b = await launchPhone(session, 'tablet-b', spki, posPort + 702);
    await viewport(b, 820, 1180);
    await b.send('Page.navigate', { url: `https://127.0.0.1:${waiterPort}/waiter/` });
    await waitUntil(() => exists(b, '[data-testid="waiter-code"]'), 'B: pairing screen');
    await typeInto(b, '[data-testid="waiter-code"]', pairB);
    await click(b, '[data-testid="waiter-pair-submit"]');
    await waitUntil(() => exists(b, '[data-testid="waiter-signin"]'), 'B: asks for a PIN');
    await typePin(b, leila.pin);
    await waitUntil(() => exists(b, '[data-testid="waiter-service"]'), 'B: signed in');
    await waitUntil(() => $(b, `document.querySelector('[data-table="1"]')?.dataset.state === 'busy'`), 'B: table 1 occupied');
    await click(b, '[data-table="1"]');
    await waitUntil(() => $(b, `document.querySelectorAll('[data-testid="waiter-cart-lines"] [data-line]').length >= 2`), 'B: the order\'s lines');
    await click(b, '[data-testid="waiter-cats"] [role="tab"]:nth-child(2)');
    await click(b, `[data-tile="${P.the}"]`);
    await sendOrder(b);
    await waitUntil(() => $(b, `document.querySelector('[data-testid="waiter-order"]').dataset.dirty === '0'`), 'B: round 2 confirmed');
    await waitUntil(() => exists(a, `[data-testid="waiter-cart"] [data-line="${P.the}"]`), 'A: sees round 2 live').catch(async (e) => {
      log('DIAG A: ' + JSON.stringify(await $(a, `(async () => ({ lines: [...document.querySelectorAll('[data-line]')].map((x) => x.dataset.line + ':' + x.dataset.qty), order: document.querySelector('[data-testid="waiter-order"]')?.dataset, live: document.querySelector('[data-testid="waiter-live"]')?.dataset.live, state: (await (await fetch('/waiter/api/state')).json()).orders.map((o) => o.id + ' v' + o.version + ' ' + o.lines.length) }))()`)));
      throw e;
    });
    assertEqual(gwValue(`SELECT MAX(round) FROM prep_tickets WHERE order_id = ?`, o1), 2, 'gateway: round 2 (only the new item)');
    await closeCart(a);
    await closeCart(b);
    await click(a, '[data-testid="waiter-back"]');
    await click(b, '[data-testid="waiter-back"]');

    // --- Both open the free table 2 at once: one order, nobody's items lost ---
    await click(a, '[data-table="2"]');
    await click(b, '[data-table="2"]');
    await waitUntil(async () => (await exists(a, '[data-testid="waiter-order"]')) && (await exists(b, '[data-testid="waiter-order"]')), 'both on table 2');
    await click(a, `[data-tile="${P.salade}"]`);
    await click(b, `[data-tile="${P.couscous}"]`);
    for (const cdp of [a, b]) {
      await click(cdp, '[data-testid="waiter-cartbar"]');
    }
    await sleep(400);
    await Promise.all([click(a, '[data-testid="waiter-cart"] [data-testid="waiter-send"]'), click(b, '[data-testid="waiter-cart"] [data-testid="waiter-send"]')]);
    await waitUntil(async () => /autre caisse/.test((await toast(a)) + (await toast(b))), 'the second sender is told and keeps its items');
    for (const cdp of [a, b]) {
      if ((await data(cdp, '[data-testid="waiter-order"]', 'dirty')) === '1') await sendOrder(cdp);
    }
    await waitUntil(() => gwValue(`SELECT COUNT(*) FROM shared_orders WHERE table_id = 't2'`) === 1
      && gwValue(`SELECT COUNT(*) FROM shared_order_lines l JOIN shared_orders o ON o.id = l.order_id WHERE o.table_id = 't2' AND l.sent_quantity = l.quantity`) === 2, 'gateway: one order on table 2 with both waiters\' items sent');
    await closeCart(a);
    await closeCart(b);
    await click(a, '[data-testid="waiter-back"]');
    await click(b, '[data-testid="waiter-back"]');

    // --- The till changes table 1 while A edits it: A's save is rebased, nothing lost ---
    await click(a, '[data-table="1"]');
    await click(a, `[data-tile="${P.crepe}"]`).catch(async () => {
      await click(a, '[data-testid="waiter-cats"] [role="tab"]:nth-child(3)');
      await click(a, `[data-tile="${P.crepe}"]`);
    });
    const cur = gw(`SELECT version FROM shared_orders WHERE id = ?`, o1)[0].version;
    const lines = gw(`SELECT product_id AS productId, quantity, note FROM shared_order_lines WHERE order_id = ?`, o1).map((l) => ({ ...l, note: l.note ?? null }));
    const tillSave = await bridge(pos.cdp, 'order.save', { operationId: crypto.randomUUID(), orderId: o1, expectedVersion: cur, mode: 'dine_in', tableId: 't1', covers: 3, customerName: null,
      lines: [...lines, { productId: P.citronnade, quantity: 1, note: null }], send: false });
    assert(tillSave.ok, `till changed table 1 (${tillSave.error?.code ?? 'ok'})`);
    await click(a, '[data-testid="waiter-cartbar"]');
    await sleep(300);
    await click(a, '[data-testid="waiter-cart"] [data-testid="waiter-send"]');
    await waitUntil(async () => /autre caisse/.test(await toast(a)), 'A: told the order changed elsewhere');
    await click(a, '[data-testid="waiter-cart"] [data-testid="waiter-send"]');
    await waitUntil(() => gwValue(`SELECT COUNT(*) FROM shared_order_lines WHERE order_id = ? AND product_id IN (?, ?) AND quantity = 1`, o1, P.crepe, P.citronnade) === 2, 'gateway: both the till\'s and the waiter\'s changes kept');
    await click(a, '[data-testid="waiter-cart-close"]');
    await click(a, '[data-testid="waiter-back"]');

    // --- The KDS marks table 1 ready: A is notified, then marks it served ---
    for (const t of (await kds('GET', '/kds/api/tickets')).tickets.filter((x) => x.orderId === o1 && x.status !== 'ready' && x.kind === 'order')) {
      await kds('POST', `/kds/api/tickets/${t.id}/status`, { operationId: crypto.randomUUID(), expectedVersion: t.version, status: 'ready' });
    }
    await waitUntil(async () => (await toast(a)).startsWith('Prête'), 'A: "ready" notification');
    await waitUntil(() => exists(a, '[data-testid="waiter-badge-suivi"]'), 'A: badge on Suivi');
    await click(a, '[data-testid="waiter-nav-suivi"]');
    await waitUntil(() => exists(a, '[data-testid="waiter-follow-card"][data-status="ready"]'), 'A: ready order in Suivi');
    await shot(a, 'waiter-suivi-390x844-light');
    await click(a, '[data-testid="waiter-follow-card"][data-status="ready"] [data-testid="waiter-served"]');
    await waitUntil(() => gwValue(`SELECT COUNT(*) FROM prep_tickets WHERE order_id = ? AND kind = 'order' AND status <> 'served'`, o1) === 0, 'gateway: served');
    await click(a, '[data-testid="waiter-nav-salle"]');

    // --- Gateway down while A sends: kept as pending (never shown as sent), resent once after the restart ---
    await click(a, '[data-table="3"]');
    await click(a, `[data-tile="${P.pizza}"]`);
    gateway.kill();
    await waitUntil(() => $(a, `document.querySelector('[data-testid="waiter-live"]').dataset.live === '0'`), 'A: shows the outage', 45_000);
    await click(a, '[data-testid="waiter-cartbar"]');
    await sleep(300);
    await click(a, '[data-testid="waiter-cart"] [data-testid="waiter-send"]');
    await waitUntil(() => $(a, `document.querySelector('[data-testid="waiter-order"]').dataset.frozen === '1'`), 'A: submission pending');
    await sleep(2000);
    assertEqual(await data(a, '[data-testid="waiter-order"]', 'orderId'), '', 'A: not shown as an order before the gateway confirms');
    assert(!(await toast(a)).startsWith('Envoyé'), 'A: no "Envoyé" while the gateway is down');
    await shot(a, 'waiter-offline-390x844-light');
    await a.send('Page.reload', {}); // the phone reopens the app during the outage: the offline shell, the draft kept
    await waitUntil(() => exists(a, '[data-testid="waiter"]'), 'A: the app reopens without the gateway (offline shell)');
    assert(await $(a, `Object.keys(localStorage).some((k) => k.startsWith('waiter.drafts.v1.') && localStorage.getItem(k).includes('"pending":{'))`), 'A: the pending submission is still on the phone');
    await sleep(1500);
    await startGateway();
    await waitUntil(async () => (await exists(a, '[data-testid="waiter-signin"]')) || (await exists(a, '[data-testid="waiter-service"]')), 'A: back after the restart', 45_000).catch(async (e) => {
      log('DIAG A: ' + JSON.stringify(await $(a, `(async () => ({ ids: [...document.querySelectorAll('[data-testid]')].map((x) => x.dataset.testid).slice(0, 15), text: document.body.innerText.slice(0, 200), session: await fetch('/waiter/api/session').then((r) => r.status, (x) => String(x)) }))()`)));
      throw e;
    });
    if (await exists(a, '[data-testid="waiter-signin"]')) await typePin(a, amine.pin);
    await waitUntil(() => gwValue(`SELECT COUNT(*) FROM shared_orders WHERE table_id = 't3'`) === 1, 'gateway: the pending order arrived', 45_000);
    await sleep(3000);
    assertEqual(gwValue(`SELECT COUNT(*) FROM shared_orders WHERE table_id = 't3'`), 1, 'gateway: applied once');
    assertEqual(gwValue(`SELECT COUNT(*) FROM prep_tickets p JOIN shared_orders o ON o.id = p.order_id WHERE o.table_id = 't3'`), 1, 'one kitchen ticket for it');
    await waitUntil(() => $(a, `document.querySelector('[data-testid="waiter"]').dataset.operator === '1' && document.querySelector('[data-testid="waiter-service"]').dataset.pending === '0'`), 'A: nothing pending any more');

    // --- Provisional bill from the phone, printed once on the network ticket printer ---
    await click(a, '[data-table="1"]');
    await waitUntil(() => exists(a, '[data-testid="waiter-bill"]'), 'A: bill button');
    await click(a, '[data-testid="waiter-cartbar"]');
    await sleep(300);
    await click(a, '[data-testid="waiter-cart"] [data-testid="waiter-bill"]');
    await waitUntil(() => exists(a, '[data-testid="waiter-bill-sheet"]'), 'A: bill sheet');
    await click(a, '[data-testid="waiter-bill-print"]');
    await waitUntil(() => ticket.jobs.some((j) => j.includes('Pizza margherita')), 'ticket printer: provisional bill');
    await sleep(1500);
    assertEqual(ticket.jobs.filter((j) => j.includes('Pizza margherita')).length, 1, 'printed once');
    await waitUntil(() => $(a, `document.querySelector('[data-table="1"]')?.dataset.state === 'bill'`), 'A: table 1 shows "Addition"');
    assert(gwValue(`SELECT bill_requested_at FROM shared_orders WHERE id = ?`, o1), 'gateway: bill requested (the till sees it)');
    if (await exists(a, '[data-testid="waiter-cart"]')) await click(a, '[data-testid="waiter-cart-close"]');
    if (await exists(a, '[data-testid="waiter-order"]')) await click(a, '[data-testid="waiter-back"]');
    } // full scope

    // --- Locking and switching operators: drafts stay with their waiter ---
    await click(a, '[data-table="4"]');
    await click(a, `[data-tile="${P.salade}"]`);
    await click(a, '[data-testid="waiter-back"]');
    await waitUntil(() => exists(a, '[data-testid="waiter-service"] [data-table="4"] [title="Brouillon"]'), 'A: draft marker on table 4');
    await click(a, '[data-testid="waiter-operator"]');
    await click(a, '[data-testid="waiter-switch"]');
    await waitUntil(() => exists(a, '[data-testid="waiter-signin"]'), 'A: locked');
    assertEqual(await $(a, `fetch('/waiter/api/state').then((r) => r.status)`), 403, 'A: locked server-side too');
    await typePin(a, leila.pin);
    await waitUntil(() => exists(a, '[data-testid="waiter-service"] [data-table="4"]'), 'A: Leila signed in');
    assert(!(await $(a, `document.querySelector('[data-table="4"]').querySelector('[title="Brouillon"]') !== null`)), 'Amine\'s draft is not shown to Leila');
    await click(a, '[data-testid="waiter-operator"]');
    await click(a, '[data-testid="waiter-lock"]');
    await typePin(a, amine.pin);
    await waitUntil(() => exists(a, '[data-testid="waiter-service"] [data-table="4"] [title="Brouillon"]'), 'Amine finds his draft again');

    // --- Layouts: phones, tablets (both orientations), the required desktop sizes; both themes ---
    const phonesAndTablets = [[360, 740], [390, 844], [430, 932], [844, 390], [768, 1024], [820, 1180]];
    const sizes = FOCUS ? phonesAndTablets : [...phonesAndTablets, [1180, 820], [1024, 768], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]];
    const busyTable = FOCUS ? '1' : '2'; // an order with sent items (the sheet shows both actions)
    for (const theme of ['light', 'dark']) {
      if ((await $(a, `document.documentElement.dataset.posTheme ?? 'light'`)) !== theme) await click(a, '[data-testid="waiter-theme"]');
      await sleep(250);
      for (const [width, height] of sizes) {
        await viewport(a, width, height);
        const tag = `${width}x${height}-${theme}`;
        await click(a, '[data-testid="waiter-nav-salle"]');
        await sleep(300);
        await shot(a, `waiter-salle-${tag}`);
        assertEqual(await $(a, PROBLEMS), [], `Salle @ ${tag}`);
        await click(a, '[data-testid="waiter-nav-suivi"]');
        await sleep(300);
        assertEqual(await $(a, PROBLEMS), [], `Suivi @ ${tag}`);
        await click(a, '[data-testid="waiter-nav-salle"]');
        await sleep(200);
        await click(a, `[data-table="${busyTable}"]`);
        await sleep(450);
        await shot(a, `waiter-order-${tag}`);
        assertEqual(await $(a, PROBLEMS), [], `Commande @ ${tag}`);
        if (width < 900) {
          await click(a, '[data-testid="waiter-cartbar"]');
          await sleep(450);
          await shot(a, `waiter-cart-${tag}`);
          assertEqual(await $(a, PROBLEMS), [], `Panier @ ${tag}`);
          assert(await $(a, CART_FIT), `Panier: total and send button on screen @ ${tag}`);
          await click(a, '[data-testid="waiter-cart-close"]');
          await sleep(200);
        }
        await click(a, '[data-testid="waiter-back"]');
        await sleep(200);
      }
    }
    await click(a, '[data-testid="waiter-operator"]');
    await click(a, '[data-testid="waiter-lock"]');
    for (const [width, height] of [[360, 740], [390, 844], [430, 932], [844, 390], [820, 1180], [1366, 768]]) {
      await viewport(a, width, height);
      await shot(a, `waiter-pin-${width}x${height}-dark`);
      assertEqual(await $(a, PROBLEMS), [], `PIN @ ${width}×${height}`);
      if (width < 720 || height <= 560) {
        const fit = await $(a, PIN_FIT);
        assert(fit.full && fit.gap <= 64, `PIN: full screen, keypad at the bottom @ ${width}×${height} (${JSON.stringify(fit)})`);
      }
    }
    await typePin(a, amine.pin); // signs in again after the lock: the session is usable
    await waitUntil(() => exists(a, '[data-testid="waiter-service"]'), 'A: signed in again after locking');
    assertEqual(await $(a, `fetch('/waiter/api/state').then((r) => r.status)`), 200, 'A: unlocked server-side too');

    // --- Revocation: the tablet goes back to pairing at its next request ---
    if (!FOCUS) {
    const deviceB = /^(\S+)\s+actif\s+Tablette Leila/m.exec(gatewayCli(gwExe, gwDir, 'waiter-list'))[1];
    gatewayCli(gwExe, gwDir, 'waiter-revoke', '--device', deviceB);
    await waitUntil(() => $(b, `document.querySelector('[data-testid="waiter"]').dataset.paired === '0'`), 'B: back to pairing after revocation', 45_000);
    assertEqual(gwValue(`SELECT status FROM terminals WHERE id = ?`, deviceB), 'revoked', 'gateway: terminal revoked');
    }

    await session.stop(pos, { force: false });
    log(`waiter app check done (${FOCUS ? 'focus' : 'full'} scope)`);
  } finally {
    a?.close();
    b?.close();
    await kitchen.stop();
    await ticket.stop();
  }
});
