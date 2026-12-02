// End-to-end (Phase 2.4B, doc 23): cash sessions on a real POS desktop terminal through its branch gateway, synchronized
// to the cloud, on the approved register screen ("Ouverture & Clôture de caisse").
//
//   throwaway PostgreSQL → cloud → owner → cashier (orders, payments) and manager (reports) staff → gateway linked
//   → POS paired, cashier signed in → "Encaisser" without a session opens the register instead of the checkout
//   → opening (float 150 DT on the keypad) → second opening refused → withdrawal of 20 DT: reason required, the cashier's
//   PIN refused, the manager's PIN validates → cash payment of 5,000 linked to the session
//   → closing: review → blind count by denomination (expected hidden) → difference −0,500 → reason → manager PIN
//   → report; printing fails (no printer): the closing stays recorded → Light/Dark switch → history (masked difference)
//   → payments refused after the closing → gateway records immutable → the cloud receives session, movement and count.
//   Responsive: every register view is checked at 1024×768, 1280×800, 1366×768, 1440×900 and 1920×1080 (no horizontal
//   scroll, no clipped or off-screen control).
//
// Screenshots: only the POS WebView (CDP Page.captureScreenshot), never the desktop. Set E2E_SHOTS=<dir> to keep them.
// Requires a Debug build (scripts/build.ps1), local PostgreSQL binaries. Usage: node tests/e2e/cash-session.mjs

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

await runTest('cash-session', async (session) => {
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
    // --- No sale outside a cash session: "Encaisser" leads to the register ---
    const SIZES = [[1024, 768], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]];
    const R = '[data-testid="register"]';
    const step = () => $(pos.cdp, `document.querySelector('${R}')?.dataset.step ?? null`);
    // textContent, not innerText: the design uppercases kickers with CSS.
    const rgText = () => $(pos.cdp, `document.querySelector('${R}')?.textContent ?? ''`);
    /** Clicks the first visible button of the register whose text starts with this label. */
    const press = (label) =>
      $(pos.cdp, `(() => { const b = [...document.querySelectorAll('${R} button, ${R} [role="button"]')].find((x) => x.offsetParent !== null && x.textContent.replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('button not found: ' + ${JSON.stringify(label)}); b.click(); })()`);
    /** Responsive check (CLAUDE.md): no horizontal scroll, no control outside the window or overlapping a sibling control. */
    const responsive = async (name) => {
      for (const [width, height] of SIZES) {
        await pos.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await sleep(450);
        const problems = await $(pos.cdp, `(() => {
          const out = [];
          const W = innerWidth, H = innerHeight;
          if (document.documentElement.scrollWidth > W + 1) {
            out.push('page scrolls horizontally: ' + document.documentElement.scrollWidth);
            const path = (el) => { const p = []; for (let e = el; e && e !== document.body && p.length < 4; e = e.parentElement) p.unshift(e.tagName.toLowerCase() + (e.dataset.testid ? '#' + e.dataset.testid : '') + (e.getAttribute('data-rgv') !== null ? '[rgv]' : '')); return p.join('>'); };
            const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > W + 1 && getComputedStyle(e).position !== 'fixed');
            for (const e of wide.filter((e) => !wide.includes(e.parentElement)).slice(0, 4)) out.push('overflows: ' + path(e) + ' ' + Math.round(e.getBoundingClientRect().right) + ' "' + (e.textContent || '').trim().slice(0, 25) + '"');
          }
          const root = document.querySelector('${R}');
          const visible = (el) => { const s = getComputedStyle(el); return el.offsetParent !== null && s.visibility !== 'hidden' && Number(s.opacity) > 0; };
          const buttons = [...root.querySelectorAll('button, [role="button"], input')].filter(visible);
          for (const b of buttons) {
            const r = b.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) continue;
            // inside a scroll container, being below the fold is fine
            let scroller = b.parentElement; while (scroller && scroller !== root && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY + getComputedStyle(scroller).overflowX)) scroller = scroller.parentElement;
            const scrolled = scroller && scroller !== root;
            if (r.left < -1 || r.right > W + 1 || (!scrolled && (r.top < -1 || r.bottom > H + 1))) out.push('outside: ' + (b.getAttribute('aria-label') || b.textContent.trim().slice(0, 30)) + ' ' + JSON.stringify([Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]));
            // text clipped horizontally (a button narrower than its content)
            if (b.tagName === 'BUTTON' && b.scrollWidth > b.clientWidth + 2 && getComputedStyle(b).overflow !== 'visible') out.push('clipped: ' + b.textContent.trim().slice(0, 30));
          }
          return out.slice(0, 8);
        })()`);
        if (shotDir) await shot(pos.cdp, `rs-${name}-${width}x${height}`);
        assertEqual(problems, [], `${name} @ ${width}×${height}: no overflow, clipped or off-screen control`);
      }
      await pos.cdp.send('Emulation.clearDeviceMetricsOverride');
      await sleep(300);
    };

    await click(pos.cdp, '[data-testid="mode-shared"]');
    await click(pos.cdp, '[data-testid="shared-new"]');
    const orderId = await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="shared-order"]')?.dataset.orderId`), 'order created');
    for (const p of [espresso, espresso]) {
      const before = await $(pos.cdp, `document.querySelector('[data-testid="shared-order"]').dataset.version`);
      await click(pos.cdp, `[data-testid="product-card"][data-product-id="${p}"]`);
      await waitUntil(async () => (await $(pos.cdp, `document.querySelector('[data-testid="shared-order"]').dataset.version`)) !== before, 'item added');
    }
    await click(pos.cdp, '[data-testid="shared-pay"]');
    await waitUntil(async () => (await step()) === 'open', 'no open session: the register opens instead of the checkout');
    assert(!(await exists(pos.cdp, '[data-testid="checkout"]')), 'checkout not shown without a session');
    await sleep(600);
    await shot(pos.cdp, '01-register-open');
    await responsive('open');

    // --- Opening: float 150 DT typed on the keypad, with a note ---
    for (const k of ['1', '5', '0']) await key(pos.cdp, k);
    await waitUntil(async () => (await $(pos.cdp, `document.querySelector('${R} [data-rgentry="open"]').textContent`)).includes('150,000'), 'float entered');
    await click(pos.cdp, `${R} [data-rgopenok]`);
    await waitUntil(async () => (await step()) === 'active', 'session opened', 20_000);
    const sessionId = gwValue("SELECT id FROM cash_sessions WHERE status = 'open'");
    assertEqual(gw('SELECT number, float_minor AS f, opened_by_id AS o FROM cash_sessions WHERE id = ?', sessionId)[0], { number: 1, f: 150000, o: nour.member.id }, 'gateway: session Z-0001 opened by the cashier, float 150,000');
    await sleep(600);
    assert((await rgText()).includes('Montant réservé aux responsables'), 'blind: the cashier does not see the expected cash');
    await shot(pos.cdp, '02-register-active');
    await responsive('active');

    // A second opening on the same till is refused by the gateway (one session per terminal).
    const dup = await bridge(pos.cdp, 'cash.open', { operationId: crypto.randomUUID(), floatMinor: 1000, note: null }).then((r) => (r.ok ? 'accepted' : r.error.code));
    assertEqual(dup, 'cash_session_open', 'second opening refused');

    // --- Withdrawal of 20 DT: reason mandatory, the manager's PIN validates it ---
    await press('Sortie d’espèces');
    await waitUntil(() => $(pos.cdp, `getComputedStyle(document.querySelector('${R} [data-mventry]').closest('aside, section, div[style*="480px"]') ?? document.body).visibility !== 'hidden'`), 'movement drawer');
    await sleep(500);
    for (const k of ['2', '0']) await key(pos.cdp, k);
    await press('Valider la sortie');
    await waitUntil(async () => (await rgText()).includes('Choisissez un motif'), 'a reason is required');
    await press('Remise au coffre');
    await shot(pos.cdp, '03-withdrawal');
    await press('Valider la sortie');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-dialog"]')?.dataset.pinTitle === 'Sortie d’espèces'`), 'withdrawal asks for a manager PIN');
    await typePin(pos.cdp, nour.pin);
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-message"]')?.dataset.tone === 'danger'`), 'the cashier cannot authorize a withdrawal');
    await typePin(pos.cdp, sami.pin);
    await waitUntil(() => gwValue('SELECT COUNT(*) FROM cash_movements WHERE session_id = ?', sessionId) === 1, 'withdrawal recorded', 20_000);
    assertEqual(gw('SELECT kind, amount_minor AS a, reason, approved_by_id AS by FROM cash_movements WHERE session_id = ?', sessionId)[0], { kind: 'out', a: 20000, reason: 'Remise au coffre', by: sami.member.id }, 'gateway: withdrawal attributed and approved');
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="pin-dialog"]')), 'PIN dialog closed');
    await waitUntil(() => $(pos.cdp, `[...document.querySelectorAll('${R} [data-rgmov]')].some((m) => m.textContent.includes('Remise au coffre'))`), 'movement listed');

    // --- Back to the sale: the cash payment (5,000) is attributed to the session ---
    await sleep(500); // drawer slide-out
    await key(pos.cdp, 'Escape');
    await waitUntil(async () => (await step()) === null, 'register closed');
    await click(pos.cdp, '[data-testid="shared-pay"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="checkout"]'), 'checkout opened (session open)');
    await sleep(500);
    await click(pos.cdp, '[data-testid="co-method-cash"]');
    await key(pos.cdp, 'Enter');
    await waitUntil(() => exists(pos.cdp, '[data-testid="co-done"]'), 'cash payment validated', 20_000);
    assertEqual(gwValue('SELECT cash_session_id FROM order_payments WHERE order_id = ?', orderId), sessionId, 'payment linked to the cash session');
    await key(pos.cdp, 'Escape');
    await waitUntil(async () => !(await exists(pos.cdp, '[data-testid="checkout"]')), 'checkout closed');

    // --- Closing: review → blind count by denomination → difference → reason → manager PIN ---
    await click(pos.cdp, '[data-testid="open-register"]');
    await waitUntil(async () => (await step()) === 'active', 'register shows the active session');
    await waitUntil(async () => (await rgText()).includes('5,000'), 'session sales: 5,000');
    await press('Clôturer la caisse');
    await waitUntil(async () => (await step()) === 'review', 'closing: review');
    await sleep(500);
    await shot(pos.cdp, '04-review');
    await press('Commencer le comptage');
    await waitUntil(async () => (await step()) === 'count', 'closing: count');
    await sleep(500);
    // expected 150,000 + 5,000 − 20,000 = 135,000; counted 2×50 + 1×20 + 1×10 + 2×2 DT + 1×500 m = 134,500
    for (const [denom, n] of [['b50', '2'], ['b20', '1'], ['b10', '1'], ['p2', '2'], ['p500', '1']]) {
      await click(pos.cdp, `${R} [data-denom="${denom}"]`);
      for (const k of n) await key(pos.cdp, k);
    }
    await waitUntil(async () => (await $(pos.cdp, `document.querySelector('${R} [data-rgtotal]').textContent`)).includes('134,500'), 'counted total 134,500');
    assert(!(await rgText()).includes('135,000'), 'blind count: the expected amount stays hidden');
    await shot(pos.cdp, '05-count');
    await responsive('count');
    await press('Valider le comptage');
    await waitUntil(async () => (await step()) === 'compare', 'closing: comparison', 20_000);
    assertEqual(gw('SELECT mode, counted_minor AS c, expected_minor AS e FROM cash_counts WHERE session_id = ?', sessionId)[0], { mode: 'denom', c: 134500, e: 135000 }, 'gateway: blind count recorded with the expected cash');
    await sleep(1300); // count-up
    assert((await rgText()).includes('−0,500'), 'difference shown: −0,500');
    await press('Clôturer la caisse');
    await waitUntil(async () => (await text(pos.cdp, '[data-testid="rg-toast"]')).includes('Indiquez le motif'), 'a reason is required for a difference');
    await press('Erreur de rendu');
    await shot(pos.cdp, '06-compare');
    await press('Clôturer la caisse');
    await waitUntil(async () => (await rgText()).includes('Clôturer définitivement la session Z-0001'), 'confirmation');
    await sleep(500);
    await press('Valider avec un code PIN');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-dialog"]')?.dataset.pinTitle === 'Clôture de caisse'`), 'closing asks for a manager PIN');
    await typePin(pos.cdp, sami.pin);
    await waitUntil(async () => (await step()) === 'report', 'session closed: report', 20_000).catch(async (e) => {
      log(`toast: ${await text(pos.cdp, '[data-testid="rg-toast"]')} · pin: ${await text(pos.cdp, '[data-testid="pin-message"]')} · step: ${await step()} · gateway: ${JSON.stringify(gw('SELECT status, version FROM cash_sessions'))}`);
      throw e;
    });
    assertEqual(
      gw('SELECT status, expected_minor AS e, counted_minor AS c, diff_reason AS r, approved_by_id AS a, closed_by_id AS b FROM cash_sessions WHERE id = ?', sessionId)[0],
      { status: 'closed', e: 135000, c: 134500, r: 'Erreur de rendu', a: sami.member.id, b: nour.member.id },
      'gateway: session closed, difference justified and approved',
    );
    await sleep(900);
    await shot(pos.cdp, '07-report');
    await responsive('report');

    // The closing report cannot print (no printer configured): the closing stays recorded and the error is shown.
    await press('Imprimer le rapport');
    await waitUntil(async () => /La clôture reste enregistrée/.test(await rgText()), 'print failure reported', 30_000);
    const printError = await rgText();
    assert(/Aucune imprimante active|ne répond pas/.test(printError) && !printError.includes('une fois la caisse clôturée'), 'the report was queued (blind copy for the cashier) and only the printer failed');

    // --- Light/Dark switch (approved design), remembered ---
    await $(pos.cdp, `document.querySelector('${R} button[aria-label="Passer en mode sombre"]').click()`);
    await waitUntil(() => $(pos.cdp, `document.documentElement.dataset.posTheme === 'dark'`), 'dark theme');
    await sleep(400);
    await shot(pos.cdp, '08-report-dark');
    await $(pos.cdp, `document.querySelector('${R} button[aria-label="Passer en mode clair"]').click()`);
    await waitUntil(() => $(pos.cdp, `document.documentElement.dataset.posTheme === 'light'`), 'light theme');

    // --- History: the closed session, blind for the cashier ---
    await press('Fermer');
    await waitUntil(async () => (await step()) === 'open', 'back to the opening view');
    await press('Historique');
    await waitUntil(() => $(pos.cdp, `document.querySelectorAll('${R} [data-rghrow]').length === 1`), 'history lists the session');
    assert((await rgText()).includes('Écart justifié'), 'history: the difference is masked for the cashier');
    await click(pos.cdp, `${R} [data-rghrow]`);
    await waitUntil(async () => (await rgText()).includes('Rapport de clôture · lecture seule'), 'history drawer');
    await sleep(600);
    await shot(pos.cdp, '09-history');
    await responsive('history');
    await key(pos.cdp, 'Escape');
    await sleep(500); // drawer slide-out (Escape is ignored while it animates, as in the design)

    // --- No sale after the closing ---
    await key(pos.cdp, 'Escape');
    await waitUntil(async () => (await step()) === null, 'register closed');
    await click(pos.cdp, '[data-testid="shared-new"]');
    const second = await waitUntil(() => $(pos.cdp, `(() => { const o = document.querySelector('[data-testid="shared-order"]'); return o && o.dataset.orderId !== ${JSON.stringify(orderId)} ? o.dataset.orderId : null; })()`), 'second order');
    {
      const before = await $(pos.cdp, `document.querySelector('[data-testid="shared-order"]').dataset.version`);
      await click(pos.cdp, `[data-testid="product-card"][data-product-id="${espresso}"]`);
      await waitUntil(async () => (await $(pos.cdp, `document.querySelector('[data-testid="shared-order"]').dataset.version`)) !== before, 'item added');
    }
    const secondVersion = Number(await $(pos.cdp, `document.querySelector('[data-testid="shared-order"]').dataset.version`));
    const refused = await bridge(pos.cdp, 'checkout.pay', { operationId: crypto.randomUUID(), orderId: second, expectedVersion: secondVersion, method: 'card', amountMinor: 1, tenderedMinor: null, allocation: null, partIndex: null, partCount: null, items: null })
      .then((r) => (r.ok ? 'accepted' : r.error.code));
    assertEqual(refused, 'cash_session_required', 'payments refused once the session is closed');

    // --- Immutable on the gateway ---
    {
      const conn = gwDb(false);
      try {
        for (const sql of ['UPDATE cash_movements SET amount_minor = 1', 'UPDATE cash_sessions SET counted_minor = 1', 'DELETE FROM cash_counts']) {
          let message = '';
          try {
            conn.prepare(sql).run();
          } catch (e) {
            message = e.message;
          }
          assert(/immutable|closed/.test(message), `gateway refuses: ${sql}`);
        }
      } finally {
        conn.close();
      }
    }

    // --- Cloud: the session, its movement, count and payment link ---
    await waitUntil(() => gwValue('SELECT acked_sequence FROM sync_state') === gwValue('SELECT MAX(sequence) FROM sync_outbox'), 'gateway outbox acknowledged', 45_000).catch((e) => {
      const lines = readFileSync(cloudLog, 'utf8').split(/\r?\n/);
      const at = lines.findIndex((l) => /fail|exception/i.test(l));
      log(`cloud log: ${at < 0 ? '(no error)' : lines.slice(at, at + 12).join(' | ')}`);
      log(`sync: ${JSON.stringify(gw('SELECT acked_sequence, last_error, blocked_sequence FROM sync_state'))}`);
      throw e;
    });
    assertEqual(
      pg.psql(`SELECT status || '/' || expected_minor || '/' || counted_minor || '/' || diff_reason || '/' || approved_by_id FROM cash_sessions WHERE id = '${sessionId}'`),
      `closed/135000/134500/Erreur de rendu/${sami.member.id}`,
      'cloud: closed session',
    );
    assertEqual(Number(pg.psql(`SELECT COUNT(*) FROM cash_movements WHERE session_id = '${sessionId}'`)), 1, 'cloud: movement');
    assertEqual(Number(pg.psql(`SELECT COUNT(*) FROM cash_counts WHERE session_id = '${sessionId}'`)), 1, 'cloud: count');
    assertEqual(pg.psql(`SELECT cash_session_id FROM order_payments WHERE order_id = '${orderId}'`), sessionId, 'cloud: payment linked to the session');
    assertEqual(gwValue('PRAGMA integrity_check'), 'ok', 'gateway SQLite intact');

    await session.stop(pos, { force: false });
    const errors = session.logEntries().filter((e) => e.level === 'Error' || e.level === 'Critical');
    assertEqual(errors.map((e) => e.message), [], 'POS logs: no errors');
    const posLogs = session.logEntries().map((e) => JSON.stringify(e)).join('\n');
    assert(!/"pin"\s*:\s*"\d/.test(posLogs) && !posLogs.includes(sami.pin + '"'), 'POS logs: no PIN value');
  } finally {
    // Gateway link drops (diagnostics for flaky runs): never contain PINs or tokens.
    const linkEvents = session.logEntries().filter((e) => e.level === 'Warning' || e.level === 'Error');
    if (linkEvents.length) log(`POS warnings: ${JSON.stringify(linkEvents.map((e) => [e.timestamp ?? e.time ?? e['@t'] ?? '', String(e.message).slice(0, 200)]))}`);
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
