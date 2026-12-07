// Phase 2.4G: shared environment of the cloud + gateway E2E suites (qr.mjs, stock.mjs): ports, browser helpers, and the
// setup of a cloud tenant with catalog, staff, a linked gateway, a floor plan and optionally the till app.

import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
process.removeAllListeners('warning');
export const { DatabaseSync } = await import('node:sqlite');
import { assert, assertEqual, bridge, Cdp, cloudExe, desktopExe, fill, gatewayCli, gatewayExe, log, posTileText, randomPort, runTest, sleep, startPostgres, waitForTcp, waitUntil } from './lib.mjs';

export const posExe = desktopExe('Debug', process.argv[2]);
export const gwExe = gatewayExe('Debug');
export const clExe = cloudExe('Debug');
export const gwPort = 7600 + Math.floor(Math.random() * 300);
export const cloudPort = gwPort + 400;
export const waiterPort = gwPort + 900;
export const trustPort = gwPort + 1300;
export const posPort = randomPort();
export const edgePort = posPort + 711;
export const origin = `https://127.0.0.1:${cloudPort}`;
export const PASSWORD = 'correct horse battery staple';
export const shotDir = process.env.E2E_SHOTS ?? null;
export const EDGE = [
  path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find((p) => existsSync(p));
export const PHONES = [[390, 844], [430, 932], [844, 390]];
export const TABLETS = [[820, 1180], [1180, 820]];
export const DESKTOPS = [[1024, 768], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]];

export const $ = (cdp, js) => cdp.evaluate(js);
export const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
export const click = (cdp, selector) =>
  $(cdp, `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.offsetParent !== null || getComputedStyle(x).position === 'fixed'); if (!e) throw new Error('missing ' + ${JSON.stringify(selector)}); e.click(); })()`);
export const clickText = (cdp, scope, text) =>
  $(cdp, `(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].find((x) => x.offsetParent !== null && x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) throw new Error('missing ' + ${JSON.stringify(text)}); b.click(); })()`);
export const typeInto = (cdp, selector, value) =>
  $(cdp, `(() => { const i = document.querySelector(${JSON.stringify(selector)}); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
export const data = (cdp, selector, key) => $(cdp, `document.querySelector(${JSON.stringify(selector)})?.dataset[${JSON.stringify(key)}] ?? null`);
export const statuses = (cdp) => $(cdp, `[...document.querySelectorAll('[data-testid="qr-order"]')].map((o) => o.dataset.status)`);

/** Overflow, clipping and touch-target probe (the waiter app's rules). */
export const PROBLEMS = `(() => {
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

export function httpsClient(base, extraHeaders = {}) {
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

export function base32(value) {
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
export function totp(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', secret).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export async function typePin(cdp, pin) {
  await waitUntil(() => $(cdp, `document.querySelector('[data-testid="pin-dots"]')?.dataset.filled === '0'`), 'PIN keypad ready');
  await sleep(120);
  for (const d of pin) {
    await click(cdp, `[data-testid="pin-key-${d}"]`);
    await sleep(70);
  }
}

/** The SPKI (base64 SHA-256) of the certificate a TLS port presents: the only key headless Edge is told to accept. */
export const spkiOf = (port) =>
  new Promise((resolve, reject) => {
    const s = tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
      const cert = s.getPeerX509Certificate();
      s.end();
      resolve(createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64'));
    });
    s.on('error', reject);
  });

/** One headless Edge; each phone / browser is an isolated context (own cookies and storage), to keep memory low. */
export async function launchEdge(session, spkis) {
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

export async function newPage(browser, name) {
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: false });
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const cdp = await Cdp.connect(`ws://127.0.0.1:${edgePort}/devtools/page/${targetId}`);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Network.enable');
  log(`${name}: browser context ready`);
  return cdp;
}

export async function viewport(cdp, width, height, mobile = width < 900 || height > width) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await sleep(350);
}

export async function shot(cdp, name) {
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

export async function setTheme(cdp, theme) {
  const now = await $(cdp, `document.documentElement.dataset.posTheme ?? 'light'`);
  if (now !== theme) await click(cdp, '[data-testid="waiter-theme"]');
  await sleep(250);
}

/** A customer phone without a browser (protocol-level scenarios): own cookie jar, the page's header and origin. */
export const customerHttp = () => httpsClient(origin, { 'X-QR-Request': '1', Origin: origin });

/**
 * Shared setup: PostgreSQL → cloud → owner (MFA) → catalog with QR flags → staff → gateway linked (catalog adopted,
 * staff synchronized) → floor plan (through the till when the scenario needs it, else seeded on both sides) → QR ordering
 * opened in the given mode with a code per table. Only what the scenario uses is started.
 */
export async function setup(session, { till = false, mode = 'approval' } = {}) {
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
  await api('POST', '/v1/auth/verify-email', { token: await mailToken(email, '/app/auth/verify-email') });
  await api('POST', '/v1/auth/login', { email, password: PASSWORD });
  const mfa = await api('POST', '/v1/me/mfa/totp');
  await api('POST', '/v1/me/mfa/totp/confirm', { code: totp(base32(mfa.sharedKey), Math.floor(Date.now() / 30_000)) });
  cloudCli('owner-invite', '--org', orgId, '--email', email);
  await api('POST', '/v1/auth/onboarding/accept', { token: await mailToken(email, '/app/auth/accept-invite') });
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
  return Object.assign(ctx, { api, P, orgId, businessId, branchId, qrUrl, urlOf, codeOf: (n) => urlOf(n).split('/').pop(), staff, cloudCli, email });
}

/** Headless Edge for the scenarios that need a real page (contexts isolate each phone). */
export async function browserFor(ctx) {
  ctx.browser = await launchEdge(ctx.session, [await spkiOf(cloudPort), await spkiOf(waiterPort)]);
  return ctx.browser;
}


export { execFileSync, spawn, createHash, createHmac, randomBytes, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync, https, path, tls, assert, assertEqual, bridge, Cdp, cloudExe, desktopExe, fill, gatewayCli, gatewayExe, log, posTileText, randomPort, runTest, sleep, startPostgres, waitForTcp, waitUntil };
