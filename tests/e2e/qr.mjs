// End-to-end (Phase 2.4F, doc 27): customer QR ordering, split into independent, lightweight scenarios
// (E2E_QR_SCENARIO=approval|auto|outage|session|layout; one per run, each starts and releases its own processes):
//
//   approval - the customer orders (note, first name): "received", never "accepted" before the staff; the waiter's phone
//              accepts -> kitchen and bar tickets ("Commande QR client") -> the KDS marks it ready -> the customer sees
//              "Prete"; the till refuses one (design alert dialog, reason chip, seen by the customer) and accepts one from
//              its notification card (merged, only the new round sent); a product switched off: "Epuise" on the till,
//              off the menu. The only scenario that starts the till app.
//   auto     - automatic approval, routing once, server prices (a price change applies), client prices refused,
//              idempotent operation ids, two customers at one table (own orders only, one table order). No browser.
//   outage   - gateway down: a submission made within the presence window is delivered after the restart; past it,
//              ordering is refused and nothing stored; the customer's phone offline while sending: kept, delivered once.
//   session  - isolation between tables and sessions, anonymous and forged requests, rotation and revocation end codes
//              and sessions (page messages), no code or cookie in the logs.
//   layout   - customer page at phone, tablet and desktop sizes in both themes; dashboard QR screen; printed sheet;
//              the design's availability switch on Produits.
//
// Requires a Debug build (scripts/build.ps1), local PostgreSQL binaries and Microsoft Edge.
// Usage: E2E_QR_SCENARIO=auto node tests/e2e/qr.mjs

import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
process.removeAllListeners('warning');
const { DatabaseSync } = await import('node:sqlite');
import { assert, assertEqual, bridge, Cdp, cloudExe, desktopExe, fill, gatewayCli, gatewayExe, log, posTileText, randomPort, runTest, sleep, startPostgres, waitForTcp, waitUntil } from './lib.mjs';

const posExe = desktopExe('Debug', process.argv[2]);
const gwExe = gatewayExe('Debug');
const clExe = cloudExe('Debug');
const gwPort = 7600 + Math.floor(Math.random() * 300);
const cloudPort = gwPort + 400;
const waiterPort = gwPort + 900;
const trustPort = gwPort + 1300;
const posPort = randomPort();
const edgePort = posPort + 711;
const origin = `https://127.0.0.1:${cloudPort}`;
const PASSWORD = 'correct horse battery staple';
const shotDir = process.env.E2E_SHOTS ?? null;
const EDGE = [
  path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find((p) => existsSync(p));
const PHONES = [[390, 844], [430, 932], [844, 390]];
const TABLETS = [[820, 1180], [1180, 820]];
const DESKTOPS = [[1024, 768], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]];

const $ = (cdp, js) => cdp.evaluate(js);
const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
const click = (cdp, selector) =>
  $(cdp, `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.offsetParent !== null || getComputedStyle(x).position === 'fixed'); if (!e) throw new Error('missing ' + ${JSON.stringify(selector)}); e.click(); })()`);
const clickText = (cdp, scope, text) =>
  $(cdp, `(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].find((x) => x.offsetParent !== null && x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) throw new Error('missing ' + ${JSON.stringify(text)}); b.click(); })()`);
const typeInto = (cdp, selector, value) =>
  $(cdp, `(() => { const i = document.querySelector(${JSON.stringify(selector)}); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const data = (cdp, selector, key) => $(cdp, `document.querySelector(${JSON.stringify(selector)})?.dataset[${JSON.stringify(key)}] ?? null`);
const statuses = (cdp) => $(cdp, `[...document.querySelectorAll('[data-testid="qr-order"]')].map((o) => o.dataset.status)`);

/** Overflow, clipping and touch-target probe (the waiter app's rules). */
const PROBLEMS = `(() => {
  const out = [];
  const W = innerWidth, H = innerHeight;
  if (document.documentElement.scrollWidth > W + 1) out.push('page scrolls horizontally: ' + document.documentElement.scrollWidth);
  for (const b of document.querySelectorAll('button, input, [role="tab"], [role="button"]')) {
    const r = b.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || b.offsetParent === null && getComputedStyle(b).position !== 'fixed') continue;
    let sc = b.parentElement; while (sc && sc !== document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY + getComputedStyle(sc).overflowX)) sc = sc.parentElement;
    const box = sc && sc !== document.body ? sc.getBoundingClientRect() : null;
    if (box && (r.bottom < box.top || r.top > box.bottom || r.right < box.left || r.left > box.right)) continue;
    const label = (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 30);
    if (!box && (r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1)) out.push('outside: ' + label);
    if (b.tagName === 'BUTTON' && b.scrollWidth > b.clientWidth + 2) out.push('clipped: ' + label);
    if (Math.min(r.height, r.width) < 40 && (b.tagName === 'BUTTON' || b.getAttribute('role') === 'button') && !b.closest('[data-testid$="cart-lines"]') && !b.closest('.qr-print')) out.push('touch target under 40 px: ' + label);
  }
  return [...new Set(out)].slice(0, 8);
})()`;

function httpsClient(base, extraHeaders = {}) {
  const jar = new Map();
  const call = (method, url, body, expected = [200, 201, 202, 204]) =>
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
  call.jar = jar;
  return call;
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

/** The SPKI (base64 SHA-256) of the certificate a TLS port presents: the only key headless Edge is told to accept. */
const spkiOf = (port) =>
  new Promise((resolve, reject) => {
    const s = tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
      const cert = s.getPeerX509Certificate();
      s.end();
      resolve(createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64'));
    });
    s.on('error', reject);
  });

/** One headless Edge; each phone / browser is an isolated context (own cookies and storage), to keep memory low. */
async function launchEdge(session, spkis) {
  const edge = spawn(EDGE, [`--remote-debugging-port=${edgePort}`, `--user-data-dir=${path.join(session.dataDir, 'edge')}`, '--headless=new', '--no-first-run',
    '--no-default-browser-check', `--ignore-certificate-errors-spki-list=${spkis.join(',')}`, '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  session.spawned.push(edge);
  const version = await waitUntil(async () => {
    try {
      return await (await fetch(`http://127.0.0.1:${edgePort}/json/version`)).json();
    } catch {
      return null;
    }
  }, 'Edge DevTools');
  return Cdp.connect(version.webSocketDebuggerUrl);
}

async function newPage(browser, name) {
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: false });
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const cdp = await Cdp.connect(`ws://127.0.0.1:${edgePort}/devtools/page/${targetId}`);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Network.enable');
  log(`${name}: browser context ready`);
  return cdp;
}

async function viewport(cdp, width, height, mobile = width < 900 || height > width) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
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
      if (attempt >= 3) throw e;
      await sleep(500);
    }
  }
  writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from(png, 'base64'));
}

async function setTheme(cdp, theme) {
  const now = await $(cdp, `document.documentElement.dataset.posTheme ?? 'light'`);
  if (now !== theme) await click(cdp, '[data-testid="waiter-theme"]');
  await sleep(250);
}

/** A customer phone without a browser (protocol-level scenarios): own cookie jar, the page's header and origin. */
const customerHttp = () => httpsClient(origin, { 'X-QR-Request': '1', Origin: origin });

/**
 * Shared setup: PostgreSQL → cloud → owner (MFA) → catalog with QR flags → staff → gateway linked (catalog adopted,
 * staff synchronized) → floor plan (through the till when the scenario needs it, else seeded on both sides) → QR ordering
 * opened in the given mode with a code per table. Only what the scenario uses is started.
 */
async function setup(session, { till = false, mode = 'approval' } = {}) {
  if (shotDir) mkdirSync(shotDir, { recursive: true });
  const dir = session.dataDir;
  const gwDir = path.join(dir, 'gateway');
  const pg = await startPostgres(dir);
  session.stopPg = pg.stop;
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

  const ctx = { session, pg, gw, gwValue, gwDir, sql: (q) => pg.psql(q), gateway: null };
  const gatewayArgs = ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`, '--waiter-listen', `https://127.0.0.1:${waiterPort}`, '--trust-port', String(trustPort),
    '--sync-max-backoff', '2', '--sync-timeout', '5', '--catalog-poll', '1', '--qr-wait', '5'];
  ctx.startGateway = async () => {
    ctx.gateway = spawn(gwExe, gatewayArgs, { stdio: ['ignore', openSync(path.join(dir, `gateway-${Date.now()}.log`), 'w'), 'ignore'] });
    session.spawned.push(ctx.gateway);
    await waitForTcp(gwPort, 'gateway listening');
    await waitForTcp(waiterPort, 'waiter port listening');
  };

  cloudCli('migrate');
  pg.grantApp();
  pg.grantPlatform(execFileSync(clExe, ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env: cloudEnv }));
  const certPin = cloudCli('dev-cert', '--out', path.join(dir, 'cloud.pfx'), '--host', '127.0.0.1').sha256;
  const branchId = crypto.randomUUID();
  gatewayCli(gwExe, gwDir, 'init', '--branch-id', branchId, '--branch-name', 'Dar Yasmine');
  const orgId = cloudCli('org-create', '--name', 'Groupe E2E').organization_id;
  const businessId = cloudCli('business-create', '--org', orgId, '--name', 'Café Yasmine', '--currency', 'TND').business_id;
  cloudCli('branch-create', '--business', businessId, '--name', 'Dar Yasmine', '--id', branchId);
  const cats = { plats: crypto.randomUUID(), boissons: crypto.randomUUID() };
  const P = { pizza: crypto.randomUUID(), couscous: crypto.randomUUID(), espresso: crypto.randomUUID(), the: crypto.randomUUID(), staff: crypto.randomUUID() };
  pg.psql(`
    INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at) VALUES
      ('${orgId}', '${businessId}', '${cats.plats}', 'Plats', 0, 1, now()),
      ('${orgId}', '${businessId}', '${cats.boissons}', 'Boissons', 1, 1, now());
    INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, sku, price_minor, currency, destination, sort_order, version, created_at, qr_enabled) VALUES
      ('${orgId}', '${businessId}', '${P.pizza}', '${cats.plats}', 'Pizza margherita', NULL, 14000, 'TND', 'cuisine', 0, 1, now(), true),
      ('${orgId}', '${businessId}', '${P.couscous}', '${cats.plats}', 'Couscous au poisson', NULL, 26000, 'TND', 'cuisine', 1, 1, now(), true),
      ('${orgId}', '${businessId}', '${P.staff}', '${cats.plats}', 'Repas du personnel', NULL, 5000, 'TND', 'cuisine', 2, 1, now(), false),
      ('${orgId}', '${businessId}', '${P.espresso}', '${cats.boissons}', 'Caf' || chr(233) || ' express', NULL, 2500, 'TND', 'bar', 3, 1, now(), true),
      ('${orgId}', '${businessId}', '${P.the}', '${cats.boissons}', 'Th' || chr(233) || ' ' || chr(224) || ' la menthe', NULL, 3000, 'TND', 'bar', 4, 1, now(), true);`);
  const cloud = spawn(clExe, ['run', '--listen', origin, '--certificate', path.join(dir, 'cloud.pfx')], { env: cloudEnv, stdio: ['ignore', openSync(path.join(dir, 'cloud.log'), 'w'), 'ignore'] });
  session.spawned.push(cloud);
  await waitForTcp(cloudPort, 'cloud listening');

  const api = httpsClient(origin);
  const email = `owner.${randomBytes(4).toString('hex')}@example.tn`;
  await api('POST', '/v1/auth/register', { email, password: PASSWORD });
  await api('POST', '/v1/auth/verify-email', { token: await mailToken(email, '/auth/verify-email') });
  await api('POST', '/v1/auth/login', { email, password: PASSWORD });
  const mfa = await api('POST', '/v1/me/mfa/totp');
  await api('POST', '/v1/me/mfa/totp/confirm', { code: totp(base32(mfa.sharedKey), Math.floor(Date.now() / 30_000)) });
  cloudCli('owner-invite', '--org', orgId, '--email', email);
  await api('POST', '/v1/auth/onboarding/accept', { token: await mailToken(email, '/auth/accept-invite') });
  const staffUrl = `/v1/organizations/${orgId}/businesses/${businessId}/staff`;
  const staff = {
    nour: await api('POST', staffUrl, { displayName: 'Nour Haddad', role: 'caissier', branchIds: [branchId] }),
    sami: await api('POST', staffUrl, { displayName: 'Sami Trabelsi', role: 'manager', branchIds: [branchId] }),
    amine: await api('POST', staffUrl, { displayName: 'Amine Ben Salah', role: 'serveur', branchIds: [branchId] }),
  };

  const tables = [
    { id: 't1', number: 1, spaceId: 'salle', shape: 'round', x: 40, y: 40, w: 84, h: 84, capacity: 2 },
    { id: 't2', number: 2, spaceId: 'salle', shape: 'square', x: 160, y: 40, w: 100, h: 100, capacity: 4 },
    { id: 't11', number: 11, spaceId: 'terrasse', shape: 'rect', x: 40, y: 40, w: 184, h: 96, capacity: 6 },
  ];
  const spaces = [{ id: 'salle', name: 'Salle' }, { id: 'terrasse', name: 'Terrasse' }];
  if (!till) {
    // No till in this scenario: the plan is written where a till's save would put it (gateway tables, cloud layout).
    const conn = new DatabaseSync(path.join(gwDir, 'gateway.db'));
    try {
      conn.exec(`INSERT INTO floor_spaces (id, name, sort_order) VALUES ('terrasse', 'Terrasse', 1);`);
      const ins = conn.prepare('INSERT INTO floor_tables (id, number, space_id, shape, x, y, w, h, capacity, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      tables.forEach((t, i) => ins.run(t.id, t.number, t.spaceId, t.shape, t.x, t.y, t.w, t.h, t.capacity, i));
    } finally {
      conn.close();
    }
    pg.psql(`INSERT INTO branch_floors (organization_id, business_id, branch_id, revision, layout, table_count, updated_at, last_sequence)
      VALUES ('${orgId}', '${businessId}', '${branchId}', 1, '${JSON.stringify({ revision: 1, spaces, tables })}'::jsonb, 3, now(), 0);`);
  }

  await ctx.startGateway();
  gatewayCli(gwExe, gwDir, 'cloud-link', '--url', origin, '--code', cloudCli('gateway-code', '--branch', branchId).code, '--pin', certPin);
  await waitUntil(() => gwValue('SELECT staged_revision FROM catalog_state') >= 1, 'cloud catalog staged', 45_000);
  gatewayCli(gwExe, gwDir, 'catalog-adopt');
  await waitUntil(() => gwValue('SELECT COUNT(*) FROM products WHERE qr_enabled = 1 AND is_active = 1') === 4, 'QR flags on the gateway', 45_000);
  await waitUntil(() => gwValue('SELECT COUNT(*) FROM staff_members') === 3, 'staff synchronized to the gateway', 45_000);

  if (till) {
    const pos = await session.launch(posExe, posPort);
    const pairing = gatewayCli(gwExe, gwDir, 'enroll', '--name', 'Caisse E2E');
    await click(pos.cdp, '[data-testid="gateway-status"]');
    await fill(pos.cdp, 'gw-url', `https://127.0.0.1:${gwPort}`);
    await fill(pos.cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(pairing)[1]);
    await fill(pos.cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(pairing)[1]);
    await click(pos.cdp, '[data-testid="gw-enroll"]');
    await waitUntil(async () => (await $(pos.cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state`)) === 'connected', 'till connected');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'till locked');
    await typePin(pos.cdp, staff.nour.pin);
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'cashier signed in on the till');
    const token = (await bridge(pos.cdp, 'operator.authorize', { pin: staff.sami.pin, action: 'reports', orderId: null })).result.token;
    const floor = await bridge(pos.cdp, 'floor.get', {});
    const saved = await bridge(pos.cdp, 'floor.save', { operationId: crypto.randomUUID(), expectedRevision: floor.result.revision, spaces, tables, approvalToken: token });
    assert(saved.ok, `floor saved on the till (${saved.error?.code ?? 'ok'})`);
    ctx.pos = pos;
  }
  await waitUntil(() => Number(pg.psql(`SELECT COUNT(*) FROM branch_floors WHERE branch_id = '${branchId}' AND table_count = 3`)) === 1, 'floor plan in the cloud', 45_000);

  const qrUrl = `/v1/organizations/${orgId}/businesses/${businessId}/branches/${branchId}/qr`;
  const info = await api('GET', qrUrl);
  assertEqual([info.settings.enabled, info.settings.mode], [false, 'approval'], 'QR ordering closed by default, staff approval');
  await api('PUT', `${qrUrl}/settings`, { expectedVersion: info.settings.version, enabled: true, mode });
  const issued = await api('POST', `${qrUrl}/codes`);
  assertEqual(issued.tables.filter((t) => t.url).length, 3, 'a code per table');
  await waitUntil(async () => (await api('GET', qrUrl)).gatewayOnline, 'gateway presence confirmed', 30_000);
  if (mode === 'auto') await waitUntil(() => gwValue(`SELECT mode FROM qr_state`) === 'auto', 'automatic mode on the gateway', 30_000);
  const urlOf = (n) => issued.tables.find((t) => t.number === n).url;
  return Object.assign(ctx, { api, P, orgId, businessId, branchId, qrUrl, urlOf, codeOf: (n) => urlOf(n).split('/').pop(), staff });
}

/** Headless Edge for the scenarios that need a real page (contexts isolate each phone). */
async function browserFor(ctx) {
  ctx.browser = await launchEdge(ctx.session, [await spkiOf(cloudPort), await spkiOf(waiterPort)]);
  return ctx.browser;
}

async function openCustomer(ctx, name, table, [w, h] = [390, 844]) {
  const c = await newPage(ctx.browser, name);
  await viewport(c, w, h);
  await c.send('Page.navigate', { url: ctx.urlOf(table) });
  await waitUntil(() => exists(c, '[data-testid="qr-menu"]'), `${name}: menu of table ${table}`);
  await waitUntil(async () => (await data(c, '[data-testid="qr-menu"]', 'available')) === '1', `${name}: ordering open`);
  await waitUntil(() => exists(c, `[data-tile="${ctx.P.pizza}"]`), `${name}: menu loaded`);
  return c;
}

/** Orders one product from the page; returns the submission id shown in "Mes commandes". */
async function pageOrder(ctx, c, product) {
  const drink = product === ctx.P.espresso || product === ctx.P.the;
  if (!(await exists(c, `[data-tile="${product}"]`))) await clickText(c, '[data-testid="qr-cats"] [role="tab"]', drink ? 'Boissons' : 'Plats');
  await waitUntil(() => exists(c, `[data-tile="${product}"]`), 'tile');
  await click(c, `[data-tile="${product}"]`);
  await click(c, '[data-testid="qr-cartbar"]');
  await waitUntil(() => exists(c, '[data-testid="qr-cart"]'), 'cart');
  await click(c, '[data-testid="qr-cart"] [data-testid="qr-send"]');
  await waitUntil(() => exists(c, '[data-testid="qr-orders"]'), 'sent');
  const id = await data(c, '[data-testid="qr-order"]', 'order');
  await click(c, '[data-testid="qr-orders-close"]');
  return id;
}

const sessionStatus = async (customer, id) => (await customer('GET', '/v1/qr/session')).orders.find((o) => o.id === id)?.status ?? null;
const order = (operationId, ...lines) => ({ operationId, customerName: 'Nour', lines: lines.map(([productId, quantity, note = null]) => ({ productId, quantity, note })) });

// ------------------------------------------------------------------ scenarios

const SCENARIOS = {
  /** Staff approval: delivery, the waiter's phone accepts, kitchen routing and "Prête"; the till refuses (reason) and accepts; "Épuisé". */
  async approval(session) {
    const ctx = await setup(session, { till: true });
    const { P, gw, gwValue, pos } = ctx;
    await browserFor(ctx);
    const c1 = await openCustomer(ctx, 'customer 1', 1);
    assertEqual(await $(c1, 'location.pathname'), '/q/', 'the table code leaves the address bar');
    assert(!(await $(c1, 'document.cookie')).includes('pos_qr'), 'guest session cookie not readable by scripts (HttpOnly)');
    assert(!(await exists(c1, `[data-tile="${P.staff}"]`)), 'a product not offered by QR is not on the menu');
    assert((await $(c1, `document.querySelector('[data-tile="${P.pizza}"]').textContent`)).includes('14,000'), 'cloud price shown (14,000 DT)');

    // Order: two pizzas with a note, an espresso, a first name — "received", never "accepted" before a decision.
    await click(c1, `[data-tile="${P.pizza}"]`);
    await click(c1, `[data-tile="${P.pizza}"]`);
    await clickText(c1, '[data-testid="qr-cats"] [role="tab"]', 'Boissons');
    await waitUntil(() => exists(c1, `[data-tile="${P.espresso}"]`), 'customer: drinks');
    await click(c1, `[data-tile="${P.espresso}"]`);
    await click(c1, '[data-testid="qr-cartbar"]');
    await waitUntil(() => exists(c1, '[data-testid="qr-cart"]'), 'customer: cart sheet');
    await click(c1, `[data-testid="qr-cart"] [data-line="${P.pizza}"] button`);
    await waitUntil(() => exists(c1, '[data-testid="qr-note"]'), 'customer: note sheet');
    await typeInto(c1, '[data-testid="qr-note-text"]', 'Sans olives');
    await click(c1, '[data-testid="qr-note-save"]');
    await waitUntil(async () => !(await exists(c1, '[data-testid="qr-note"]')), 'customer: note saved');
    await typeInto(c1, '[data-testid="qr-cart"] [data-testid="qr-name"]', 'Nour');
    await click(c1, '[data-testid="qr-cart"] [data-testid="qr-send"]');
    await waitUntil(() => exists(c1, '[data-testid="qr-orders"]'), 'customer: "Mes commandes" after sending');
    const first = await data(c1, '[data-testid="qr-order"]', 'order');
    assert(['sent', 'received'].includes((await statuses(c1))[0]), 'customer: sent, not accepted');
    await waitUntil(async () => (await statuses(c1))[0] === 'received', 'customer: received by the restaurant', 30_000);
    assertEqual(gwValue('SELECT status FROM qr_requests WHERE id = ?', first), 'pending', 'gateway: waiting for the staff');
    assertEqual(gwValue('SELECT COUNT(*) FROM shared_orders'), 0, 'nothing sent to preparation before a decision');
    await shot(c1, 'qr-orders-received-390x844-light');
    await click(c1, '[data-testid="qr-orders-close"]');

    // The waiter's phone is alerted and accepts.
    const w = await newPage(ctx.browser, 'waiter phone');
    await viewport(w, 390, 844);
    const codeW = /Code d'appairage : (\S+)/.exec(gatewayCli(gwExe, ctx.gwDir, 'waiter-pair', '--name', 'Téléphone Amine'))[1];
    await w.send('Page.navigate', { url: `https://127.0.0.1:${waiterPort}/waiter/` });
    await waitUntil(() => exists(w, '[data-testid="waiter-code"]'), 'waiter: pairing screen');
    await typeInto(w, '[data-testid="waiter-code"]', codeW);
    await click(w, '[data-testid="waiter-pair-submit"]');
    await waitUntil(() => exists(w, '[data-testid="waiter-signin"]'), 'waiter: asks for a PIN');
    await typePin(w, ctx.staff.amine.pin);
    await waitUntil(() => exists(w, '[data-testid="waiter-service"]'), 'waiter: signed in');
    await waitUntil(async () => (await $(w, `document.querySelector('[data-testid="waiter-badge-suivi"]')?.textContent`)) === '1', 'waiter: badge on "Suivi"');
    await click(w, '[data-testid="waiter-nav-suivi"]');
    await waitUntil(() => exists(w, '[data-testid="waiter-qr-card"]'), 'waiter: the request is listed');
    await click(w, '[data-testid="waiter-qr-card"]');
    await waitUntil(() => exists(w, '[data-testid="waiter-qr-sheet"]'), 'waiter: request sheet');
    assert((await $(w, `document.querySelector('[data-testid="waiter-qr-lines"]').textContent`)).includes('Sans olives'), 'waiter: the customer\'s note');
    await sleep(400);
    await shot(w, 'waiter-qr-request-390x844-light');
    await click(w, '[data-testid="waiter-qr-accept"]');
    await waitUntil(async () => (await $(w, `document.querySelector('[data-testid="waiter-toast"]').textContent`)).startsWith('Acceptée'), 'waiter: accepted');
    assertEqual(gw('SELECT status, decided_by_name AS by FROM qr_requests WHERE id = ?', first)[0], { status: 'accepted', by: 'Amine Ben Salah' }, 'gateway: accepted by the waiter');
    const order1 = gwValue('SELECT order_id FROM qr_requests WHERE id = ?', first);
    assertEqual(gwValue('SELECT table_id FROM shared_orders WHERE id = ?', order1), 't1', 'gateway: an order at table 1');
    assertEqual(gwValue(`SELECT note FROM shared_order_lines WHERE order_id = ? AND product_id = ?`, order1, P.pizza), 'Sans olives', 'gateway: the customer\'s note on the line');
    assertEqual(gw('SELECT DISTINCT terminal_name AS t FROM prep_tickets WHERE operation_id = ?', first), [{ t: 'Commande QR client' }], 'tickets labelled "Commande QR client"');
    w.close();

    // The kitchen marks it ready: the customer sees "Prête".
    const kds = httpsClient(`https://127.0.0.1:${gwPort}`, { 'X-KDS-Request': '1', Origin: `https://127.0.0.1:${gwPort}` });
    await kds('POST', '/kds/api/pair', { code: /Code d'appairage : (\S+)/.exec(gatewayCli(gwExe, ctx.gwDir, 'kds-pair', '--name', 'Passe', '--stations', 'kitchen,bar'))[1] });
    await waitUntil(async () => (await kds('GET', '/kds/api/tickets')).tickets.filter((t) => t.orderId === order1).length === 2, 'KDS: kitchen and bar tickets');
    for (const t of (await kds('GET', '/kds/api/tickets')).tickets.filter((x) => x.orderId === order1)) {
      await kds('POST', `/kds/api/tickets/${t.id}/status`, { operationId: crypto.randomUUID(), expectedVersion: t.version, status: 'ready' });
    }
    await click(c1, '[data-testid="qr-orders-open"]');
    await waitUntil(async () => (await statuses(c1))[0] === 'ready', 'customer: "Prête"', 30_000);
    await shot(c1, 'qr-orders-ready-390x844-light');
    await click(c1, '[data-testid="qr-orders-close"]');

    // The till refuses a second order (design alert dialog, reason chips); the customer sees the reason.
    // The design's notification card (its close button tells it apart from the toast, also a status region).
    const posNote = () => $(pos.cdp, `[...document.querySelectorAll('[role="status"]')].find((n) => n.querySelector('[aria-label="Fermer la notification"]'))?.textContent ?? null`);
    const posShot = async (name) => shotDir && writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from((await pos.cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    const second = await pageOrder(ctx, c1, P.the);
    await waitUntil(async () => (await posNote())?.includes('Table 1'), 'till: notification card', 30_000);
    for (const [width, height] of [[1024, 768], [1366, 768], [1920, 1080]]) {
      await pos.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      const inside = await $(pos.cdp, `(() => { const n = [...document.querySelectorAll('[role="status"]')].find((x) => x.querySelector('[aria-label="Fermer la notification"]')).getBoundingClientRect(); return n.left >= 0 && n.right <= innerWidth && n.bottom <= innerHeight; })()`);
      await posShot(`pos-qr-note-${width}x${height}-light`);
      assert(inside, `till card fully on screen @ ${width}×${height}`);
    }
    await clickText(pos.cdp, '[role="status"]:has([aria-label="Fermer la notification"]) button', 'Refuser');
    await waitUntil(() => exists(pos.cdp, '[role="alertdialog"][aria-label="Refuser la commande client ?"]'), 'till: refusal dialog');
    await clickText(pos.cdp, '[data-qrr] button', 'Produit indisponible');
    await sleep(400);
    await posShot('pos-qr-refuse-1920x1080-light');
    await clickText(pos.cdp, '[role="alertdialog"] button', 'Refuser la commande');
    await waitUntil(() => gwValue('SELECT status FROM qr_requests WHERE id = ?', second) === 'rejected', 'gateway: refused');
    assertEqual(gw('SELECT reason, decided_by_name AS by FROM qr_requests WHERE id = ?', second)[0], { reason: 'Produit indisponible', by: 'Nour Haddad' }, 'refused by the cashier, with the reason');
    await click(c1, '[data-testid="qr-orders-open"]');
    await waitUntil(async () => (await $(c1, `document.querySelector('[data-order="${second}"]')?.dataset.status`)) === 'rejected', 'customer: refused', 30_000);
    assert((await $(c1, `document.querySelector('[data-order="${second}"] [data-testid="qr-order-text"]').textContent`)).includes('Produit indisponible'), 'customer: the reason');
    await click(c1, '[data-testid="qr-orders-close"]');

    // A third is accepted from the till's card: merged into the table's order, only the new round sent.
    const third = await pageOrder(ctx, c1, P.espresso);
    await waitUntil(() => gwValue('SELECT status FROM qr_requests WHERE id = ?', third) === 'pending', 'gateway: third request pending', 30_000);
    try {
      await waitUntil(async () => (await posNote())?.includes('express'), 'till: card for the third request', 30_000);
    } catch (e) {
      const st = (await bridge(pos.cdp, 'gateway.state', {})).result;
      log(`diagnostic: card=${JSON.stringify(await posNote())} till-qr=${JSON.stringify(st?.qr?.requests?.map((r) => [r.status, r.lines.map((l) => l.name)]))} alert=${await exists(pos.cdp, '[role="alertdialog"]')}`);
      await posShot('pos-diagnostic');
      throw e;
    }
    await clickText(pos.cdp, '[role="status"]:has([aria-label="Fermer la notification"]) button', 'Accepter et envoyer');
    await waitUntil(() => gwValue('SELECT status FROM qr_requests WHERE id = ?', third) === 'accepted', 'gateway: accepted from the till');
    assertEqual(gwValue('SELECT order_id FROM qr_requests WHERE id = ?', third), order1, 'merged into the table\'s order');
    assertEqual(gwValue(`SELECT quantity FROM shared_order_lines WHERE order_id = ? AND product_id = ?`, order1, P.espresso), 2, 'the espresso line holds both rounds');
    assertEqual(gwValue(`SELECT COUNT(*) FROM prep_tickets WHERE operation_id = ? AND lines_json LIKE '%"quantity":1%'`, third), 1, 'only the new espresso is on the new ticket');
    await waitUntil(async () => (await posNote()) === null, 'till: the card goes away once decided');

    // A product switched off in the dashboard: "Épuisé" on the till, off the customer menu.
    const p = await ctx.api('GET', `/v1/organizations/${ctx.orgId}/businesses/${ctx.businessId}/catalog/products/${P.couscous}`);
    await ctx.api('PATCH', `/v1/organizations/${ctx.orgId}/businesses/${ctx.businessId}/catalog/products/${P.couscous}`, { expectedVersion: p.version, available: false });
    await waitUntil(() => gwValue('SELECT unavailable FROM products WHERE id = ?', P.couscous) === 1, 'gateway: sold out', 45_000);
    await waitUntil(async () => (await posTileText(pos.cdp, P.couscous))?.includes('Épuisé'), 'till: "Épuisé" on the tile', 30_000);
    await posShot('pos-tile-epuise-1920x1080-light');
    await c1.send('Page.reload');
    await waitUntil(() => exists(c1, `[data-tile="${P.pizza}"]`), 'customer: menu reloaded');
    assert(!(await exists(c1, `[data-tile="${P.couscous}"]`)), 'customer: the sold-out product left the menu');
  },

  /** Automatic approval, server-authoritative pricing and idempotency (protocol level, no browser). */
  async auto(session) {
    const ctx = await setup(session, { mode: 'auto' });
    const { P, gw, gwValue } = ctx;
    const customer = customerHttp();
    const scan = await customer('POST', '/v1/qr/scan', { code: ctx.codeOf(2) });
    assertEqual(scan.session.tableNumber, 2, 'session at table 2');
    const menu = await customer('GET', '/v1/qr/menu');
    assertEqual(menu.products.map((p) => p.name).sort(), ['Café express', 'Couscous au poisson', 'Pizza margherita', 'Thé à la menthe'], 'menu: QR-enabled, available products only');
    await customer('POST', '/v1/qr/orders', order(crypto.randomUUID(), [P.staff, 1]), [409]);
    await customer('POST', '/v1/qr/orders', { ...order(crypto.randomUUID(), [P.pizza, 1]), totalMinor: 1 }, [400]);
    await customer('POST', '/v1/qr/orders', { operationId: crypto.randomUUID(), customerName: null, lines: [{ productId: P.pizza, quantity: 1, note: null, unitPriceMinor: 1 }] }, [400]);
    await customer('POST', '/v1/qr/orders', order(crypto.randomUUID(), [P.pizza, 21]), [400]);
    assertEqual(Number(ctx.sql('SELECT COUNT(*) FROM qr_submissions')), 0, 'refused submissions store nothing (no client price accepted)');

    // A price change in the cloud applies to the next submission.
    const prod = await ctx.api('GET', `/v1/organizations/${ctx.orgId}/businesses/${ctx.businessId}/catalog/products/${P.pizza}`);
    await ctx.api('PATCH', `/v1/organizations/${ctx.orgId}/businesses/${ctx.businessId}/catalog/products/${P.pizza}`, { expectedVersion: prod.version, priceMinor: 15000 });
    assertEqual((await customer('GET', '/v1/qr/menu')).products.find((p) => p.id === P.pizza).priceMinor, 15000, 'menu: new server price');
    await waitUntil(() => gwValue('SELECT price_minor FROM products WHERE id = ?', P.pizza) === 15000, 'gateway: new price synchronized', 45_000);

    const op = crypto.randomUUID();
    const sent = await customer('POST', '/v1/qr/orders', order(op, [P.pizza, 2, 'Bien cuite'], [P.espresso, 1]));
    assertEqual(sent.totalMinor, 32500, 'total computed by the server (2 × 15,000 + 2,500)');
    assertEqual((await customer('POST', '/v1/qr/orders', order(op, [P.pizza, 2, 'Bien cuite'], [P.espresso, 1]))).id, sent.id, 'the same operation is one submission');
    await customer('POST', '/v1/qr/orders', order(op, [P.pizza, 1]), [409]);
    await waitUntil(async () => (await sessionStatus(customer, sent.id)) === 'accepted', 'accepted automatically', 30_000);
    const orderId = gwValue('SELECT order_id FROM qr_requests WHERE id = ?', sent.id);
    assertEqual(gw('SELECT decided_via AS v, decided_by_name AS n FROM qr_requests WHERE id = ?', sent.id)[0], { v: 'auto', n: 'Commande QR client' }, 'decided automatically, attributed to "Commande QR client"');
    assertEqual(gwValue('SELECT table_id FROM shared_orders WHERE id = ?', orderId), 't2', 'order at table 2');
    assertEqual(gw('SELECT station_id AS s FROM prep_tickets WHERE operation_id = ? ORDER BY station_id', sent.id), [{ s: 'bar' }, { s: 'kitchen' }], 'routed to bar and kitchen, once');
    assertEqual(gwValue(`SELECT unit_price_minor FROM shared_order_lines WHERE order_id = ? AND product_id = ?`, orderId, P.pizza), 15000, 'the gateway prices from its own (synchronized) catalog');

    // A second customer at the same table: own session, sees none of the first one's orders; the follow-up order merges.
    const other = customerHttp();
    assertEqual((await other('POST', '/v1/qr/scan', { code: ctx.codeOf(2) })).orders.length, 0, 'another phone at the table sees no other customer\'s order');
    const more = await other('POST', '/v1/qr/orders', order(crypto.randomUUID(), [P.espresso, 1]));
    await waitUntil(async () => (await sessionStatus(other, more.id)) === 'accepted', 'second customer accepted', 30_000);
    assertEqual(gwValue('SELECT order_id FROM qr_requests WHERE id = ?', more.id), orderId, 'merged into the table\'s order');
    assertEqual(gwValue(`SELECT quantity FROM shared_order_lines WHERE order_id = ? AND product_id = ?`, orderId, P.espresso), 2, 'espresso: both rounds');
    assertEqual(gwValue('SELECT COUNT(*) FROM shared_orders'), 1, 'one order for the table');
    assertEqual((await customer('GET', '/v1/qr/session')).orders.length, 1, 'the first customer still sees only their own order');
  },

  /** Gateway outage and reconnection; the customer's connection lost while sending; nothing lost or duplicated. */
  async outage(session) {
    const ctx = await setup(session);
    const { P, gwValue } = ctx;
    await browserFor(ctx);
    const c1 = await openCustomer(ctx, 'customer', 1);

    // Submitted while the gateway is down (still within its presence window): stored, delivered after the restart.
    ctx.gateway.kill();
    await sleep(500);
    const early = await pageOrder(ctx, c1, P.pizza);
    assertEqual(Number(ctx.sql(`SELECT COUNT(*) FROM qr_submissions WHERE id = '${early}' AND status = 'sent'`)), 1, 'stored, not yet received');

    // Past the window: ordering is refused, nothing stored.
    ctx.sql(`UPDATE branch_qr_settings SET gateway_seen_at = now() - interval '2 minutes' WHERE branch_id = '${ctx.branchId}'`);
    await waitUntil(() => exists(c1, '[data-testid="qr-unavailable"]'), 'customer: "ordering unavailable" banner', 30_000);
    assert(await $(c1, `[...document.querySelectorAll('[data-testid="qr-send"]')].every((b) => b.disabled)`), 'customer: send disabled');
    await shot(c1, 'qr-unavailable-390x844-light');
    const before = Number(ctx.sql('SELECT COUNT(*) FROM qr_submissions'));
    assertEqual(await $(c1, `fetch('/v1/qr/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-QR-Request': '1' }, body: JSON.stringify({ operationId: crypto.randomUUID(), customerName: null, lines: [{ productId: '${P.pizza}', quantity: 1, note: null }] }) }).then((r) => r.status)`), 409, 'a submission is refused (409)');
    assertEqual(Number(ctx.sql('SELECT COUNT(*) FROM qr_submissions')), before, 'nothing stored while the restaurant is unreachable');

    // Back: the early submission is delivered once; ordering opens again.
    await ctx.startGateway();
    await waitUntil(() => gwValue('SELECT COUNT(*) FROM qr_requests WHERE id = ?', early) === 1, 'gateway: the early submission delivered after the restart', 45_000);
    await waitUntil(async () => (await data(c1, '[data-testid="qr-menu"]', 'available')) === '1', 'customer: ordering open again', 60_000);

    // The customer's phone loses its connection while sending: kept, then delivered once (same operation id).
    const count = Number(ctx.sql('SELECT COUNT(*) FROM qr_submissions'));
    await click(c1, `[data-tile="${P.pizza}"]`);
    await click(c1, '[data-testid="qr-cartbar"]');
    await waitUntil(() => exists(c1, '[data-testid="qr-cart"]'), 'cart');
    await c1.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await click(c1, '[data-testid="qr-cart"] [data-testid="qr-send"]');
    await waitUntil(async () => (await data(c1, '[data-testid="qr-menu"]', 'pending')) === '1' && (await exists(c1, '[data-testid="qr-sending"]')), 'customer: kept while offline');
    await shot(c1, 'qr-sending-offline-390x844-light');
    assert(await $(c1, `!!localStorage.getItem('pos-qr-pending')`), 'customer: the pending order is kept on the phone');
    await sleep(5000);
    assertEqual(Number(ctx.sql('SELECT COUNT(*) FROM qr_submissions')), count, 'nothing stored while offline');
    // Back online and the page reloaded: the same submission is resumed.
    await c1.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await c1.send('Page.reload');
    await waitUntil(async () => Number(ctx.sql('SELECT COUNT(*) FROM qr_submissions')) === count + 1 && (await data(c1, '[data-testid="qr-menu"]', 'pending')) === '0', 'customer: delivered after the interruption', 30_000);
    await sleep(5000); // further retry ticks must not duplicate it
    assertEqual(Number(ctx.sql('SELECT COUNT(*) FROM qr_submissions')), count + 1, 'delivered exactly once');
    await waitUntil(() => gwValue('SELECT COUNT(*) FROM qr_requests') === 2, 'gateway: two requests, no duplicate', 30_000);
    assertEqual(Number(ctx.sql('SELECT COUNT(DISTINCT operation_id) FROM qr_submissions')), Number(ctx.sql('SELECT COUNT(*) FROM qr_submissions')), 'one submission per operation');
  },

  /** Session invalidation, code rotation and revocation, access isolation (protocol level + the page's messages). */
  async session(session) {
    const ctx = await setup(session, { mode: 'auto' });
    const { P } = ctx;
    const a = customerHttp();
    const b = customerHttp();
    await a('POST', '/v1/qr/scan', { code: ctx.codeOf(1) });
    await b('POST', '/v1/qr/scan', { code: ctx.codeOf(11) });
    const mine = await a('POST', '/v1/qr/orders', order(crypto.randomUUID(), [P.espresso, 1]));
    assertEqual((await b('GET', '/v1/qr/session')).orders.length, 0, 'a customer at another table sees no other order');
    assertEqual((await b('GET', '/v1/qr/session')).session.tableNumber, 11, 'each session is bound to its own table');
    const anonymous = customerHttp();
    await anonymous('GET', '/v1/qr/session', undefined, [401]);
    await anonymous('GET', '/v1/qr/menu', undefined, [401]);
    await anonymous('POST', '/v1/qr/orders', order(crypto.randomUUID(), [P.espresso, 1]), [401]);
    await anonymous('POST', '/v1/qr/scan', { code: 'AAAAAAAAAAAAAAAAAAAAAA' }, [404]);
    await anonymous('POST', '/v1/qr/scan', { code: '../../etc/passwd' }, [404]);
    log('OK  anonymous and unknown-code requests refused (401 / 404)');
    await httpsClient(origin, { Origin: origin })('POST', '/v1/qr/scan', { code: ctx.codeOf(1) }, [403]);
    await httpsClient(origin, { 'X-QR-Request': '1', Origin: 'https://evil.example' })('POST', '/v1/qr/scan', { code: ctx.codeOf(1) }, [403]);
    log('OK  missing page header and foreign origin refused (403)');
    await waitUntil(async () => (await sessionStatus(a, mine.id)) === 'accepted', 'order accepted', 30_000);

    // The page shows an ended session; rotation stops the code and its sessions at once.
    await browserFor(ctx);
    const page = await openCustomer(ctx, 'customer page', 11);
    await ctx.api('POST', `${ctx.qrUrl}/tables/t11/rotate`);
    await b('GET', '/v1/qr/session', undefined, [401]);
    await waitUntil(() => exists(page, '[data-testid="qr-fatal"]'), 'page: session ended after rotation', 30_000);
    assert((await $(page, 'document.body.textContent')).includes('Session terminée'), 'page: "Session terminée"');
    await shot(page, 'qr-ended-390x844-light');
    const late = await newPage(ctx.browser, 'late customer');
    await viewport(late, 390, 844);
    await late.send('Page.navigate', { url: ctx.urlOf(11) });
    await waitUntil(() => exists(late, '[data-testid="qr-fatal"]'), 'old code refused');
    assert((await $(late, 'document.body.textContent')).includes('QR code inactif'), 'page: "QR code inactif"');
    await shot(late, 'qr-inactive-390x844-light');
    const rotated = (await ctx.api('GET', ctx.qrUrl)).tables.find((t) => t.number === 11).url.split('/').pop();
    assert(rotated !== ctx.codeOf(11), 'a new code was issued');
    await customerHttp()('POST', '/v1/qr/scan', { code: rotated });

    // Revocation; the owner's endpoints are scoped; codes and cookies never reach the logs.
    await ctx.api('POST', `${ctx.qrUrl}/tables/t1/revoke`);
    await a('GET', '/v1/qr/session', undefined, [401]);
    await customerHttp()('POST', '/v1/qr/scan', { code: ctx.codeOf(1) }, [404]);
    await ctx.api('GET', `/v1/organizations/${ctx.orgId}/businesses/${crypto.randomUUID()}/branches/${ctx.branchId}/qr`, undefined, [404]);
    log('OK  revoked code and its sessions refused; another business\'s path refused');
    const logText = readFileSync(path.join(session.dataDir, 'cloud.log'), 'utf8');
    assert(!logText.includes(ctx.codeOf(1)) && !logText.includes(rotated), 'no table code in the cloud log');
    assert(![...a.jar.values()].some((v) => logText.includes(v)), 'no session cookie in the cloud log');
    assert(Number(ctx.sql(`SELECT COUNT(*) FROM qr_sessions WHERE ended_reason = 'code_revoked'`)) >= 2, 'sessions ended by rotation and revocation');
  },

  /** Responsive layouts: the customer page and the dashboard's QR screen, both themes; the printed sheet; the product switch. */
  async layout(session) {
    const ctx = await setup(session);
    await browserFor(ctx);
    const c = await openCustomer(ctx, 'customer', 11);
    await click(c, `[data-tile="${ctx.P.pizza}"]`);
    for (const theme of ['light', 'dark']) {
      for (const [width, height] of [...PHONES, ...TABLETS, ...DESKTOPS]) {
        await viewport(c, width, height);
        await setTheme(c, theme);
        const problems = await $(c, PROBLEMS);
        await shot(c, `qr-menu-${width}x${height}-${theme}`);
        assertEqual(problems, [], `customer menu @ ${width}×${height} ${theme}: no overflow, clipped or small control`);
        if (width < 900) {
          await click(c, '[data-testid="qr-cartbar"]');
          await waitUntil(() => exists(c, '[data-testid="qr-cart"]'), 'cart sheet');
          await sleep(420);
          const send = await $(c, `(() => { const r = document.querySelector('[data-testid="qr-cart"] [data-testid="qr-send"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 0.5; })()`);
          await shot(c, `qr-cart-${width}x${height}-${theme}`);
          assert(send, `cart sheet @ ${width}×${height} ${theme}: the send button is on screen`);
          assertEqual(await $(c, PROBLEMS), [], `cart sheet @ ${width}×${height} ${theme}: no overflow`);
          await click(c, '[data-testid="qr-cart-close"]');
          await sleep(250);
        }
      }
    }
    c.close();

    const d = await newPage(ctx.browser, 'owner');
    await d.send('Network.setCookie', { name: '__Host-pos_session', value: ctx.api.jar.get('__Host-pos_session'), url: origin, path: '/', secure: true, httpOnly: true, sameSite: 'Strict' });
    await viewport(d, 1366, 768, false);
    await d.send('Page.navigate', { url: `${origin}/app/` });
    await waitUntil(() => exists(d, '[data-testid="nav-qr"]'), 'dashboard: signed in');
    await click(d, '[data-testid="nav-qr"]');
    await waitUntil(() => $(d, `document.querySelectorAll('[data-testid="qr-table"][data-has-code="1"]').length === 3`), 'dashboard: table codes');
    assertEqual(await data(d, '[data-testid="qr-gateway"]', 'online'), '1', 'dashboard: main till online');
    for (const theme of ['light', 'dark']) {
      await $(d, `document.documentElement.dataset.theme = '${theme}'`);
      for (const [width, height] of [...DESKTOPS, [820, 1180], [390, 844]]) {
        await viewport(d, width, height, width < 900);
        const overflow = await $(d, `(() => { const p = document.querySelector('[data-testid="qr-page"]'); return p.scrollWidth > p.clientWidth + 1; })()`);
        await shot(d, `dashboard-qr-${width}x${height}-${theme}`);
        if (width >= 1024) assert(!overflow, `dashboard QR @ ${width}×${height} ${theme}: no horizontal overflow`);
        else log(`dashboard QR @ ${width}×${height} ${theme}: ${overflow ? 'overflows (the dashboard shell has no mobile layout yet)' : 'fits'}`);
      }
    }
    // Produits: the design's availability switch.
    await viewport(d, 1366, 768, false);
    await $(d, `document.documentElement.dataset.theme = 'light'`);
    await click(d, '[data-testid="nav-products"]');
    await waitUntil(() => exists(d, '[data-testid="product-available"]'), 'dashboard: product rows with the switch');
    await $(d, `[...document.querySelectorAll('[data-testid="product-row"]')].find((r) => r.dataset.product === 'Thé à la menthe').querySelector('[data-testid="product-available"]').click()`);
    await waitUntil(async () => (await $(d, `[...document.querySelectorAll('[data-testid="product-row"]')].find((r) => r.dataset.product === 'Thé à la menthe')?.dataset.available`)) === '0', 'dashboard: switched to "Indisponible"');
    assert((await $(d, `document.querySelector('[data-testid="toast"]')?.textContent ?? ''`)).includes('indisponible sur toutes les caisses'), 'dashboard: the design\'s toast');
    await shot(d, 'dashboard-products-switch-1366x768-light');
    await click(d, '[data-testid="nav-qr"]');
    await waitUntil(() => exists(d, '[data-testid="qr-tables"]'), 'dashboard: QR screen');
    await d.send('Emulation.setEmulatedMedia', { media: 'print' });
    await sleep(300);
    await shot(d, 'dashboard-qr-print-sheet');
    assertEqual(await $(d, `document.querySelectorAll('.qr-print-card svg path').length`), 3, 'printed sheet: three QR codes');
    await d.send('Emulation.setEmulatedMedia', { media: '' });
  },
};

const name = process.env.E2E_QR_SCENARIO ?? 'approval';
assert(SCENARIOS[name], `known scenario "${name}" (${Object.keys(SCENARIOS).join(', ')})`);
await runTest(`qr-${name}`, async (session) => {
  assert(EDGE, 'Microsoft Edge installed (headless phones)');
  try {
    await SCENARIOS[name](session);
  } finally {
    try {
      session.stopPg?.(); // PostgreSQL is not a spawned child: released here, before the session cleanup
    } catch {
      // already stopped
    }
  }
});
