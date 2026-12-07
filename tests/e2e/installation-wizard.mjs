// End-to-end (Phase 2.3, doc 21): first run of a till installed by Setup.exe (business mode), through its setup wizard.
//
//   throwaway PostgreSQL → cloud → owner account (password + TOTP) → catalog and staff in the cloud
//   → gateway started UNCONFIGURED (setup mode, loopback only, as the freshly installed service)
//   → POS in business mode: the setup wizard opens; sales commands are refused (terminal_locked)
//   → the owner issues an activation code (Établissements › Activer une caisse, through the API)
//   → wizard: main till → activation (code verified by the cloud, gateway switches to normal service in place)
//     → establishment → till name (loopback enrollment) → printers → first synchronization (catalog + staff) → finish
//   → the till opens locked: wrong PIN refused, staff PIN accepted
//   → offline restart: cloud stopped, gateway and POS restarted: no wizard, PIN sign-in still works.
//
// The POS reads its installation mode from HKLM (written by the installer); Debug builds accept POS_MODE,
// POS_CLOUD_URL and POS_GATEWAY_PORT instead, which this test uses (release builds ignore them).
// Requires a Debug build (scripts/build.ps1) and local PostgreSQL binaries.
// Usage: node tests/e2e/installation-wizard.mjs

import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
process.removeAllListeners('warning');
const { DatabaseSync } = await import('node:sqlite');
import { assert, assertEqual, bridge, cloudExe, desktopExe, fill, gatewayExe, isPortOpen, log, randomPort, runTest, sleep, startPostgres, waitForTcp, waitUntil } from './lib.mjs';

const posExe = desktopExe('Debug', process.argv[2]);
const gwExe = gatewayExe('Debug');
const clExe = cloudExe('Debug');
const gwPort = 7600 + Math.floor(Math.random() * 300);
const cloudPort = gwPort + 400;
const posPort = randomPort();
const origin = `https://127.0.0.1:${cloudPort}`;
const PASSWORD = 'correct horse battery staple';

const $ = (cdp, js) => cdp.evaluate(js);
const click = (cdp, selector) => $(cdp, `document.querySelector(${JSON.stringify(selector)}).click()`);
const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
const step = (cdp) => $(cdp, `Number(document.querySelector('[data-testid="setup-wizard"]')?.dataset.step ?? -1)`);
const next = async (cdp, expected) => {
  await waitUntil(() => $(cdp, `!document.querySelector('[data-testid="setup-next"]').disabled`), `wizard: "Continuer" enabled before step ${expected}`);
  await click(cdp, '[data-testid="setup-next"]');
  await waitUntil(async () => (await step(cdp)) === expected, `wizard: step ${expected}`);
};

/** Minimal cookie-jar HTTPS client for the owner's API calls. */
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

async function typePin(cdp, pin) {
  await waitUntil(() => $(cdp, `document.querySelector('[data-testid="pin-dots"]')?.dataset.filled === '0'`), 'PIN keypad ready');
  await sleep(100);
  for (const d of pin) {
    await click(cdp, `[data-testid="pin-key-${d}"]`);
    await sleep(60);
  }
}

await runTest('installation-wizard', async (session) => {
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
        const text = readFileSync(path.join(mailDir, f), 'utf8');
        if (!text.toLowerCase().includes(`to: ${email}\r\n`)) continue;
        const m = new RegExp(`${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${link}#token=([A-Za-z0-9_-]+)`).exec(text);
        if (m) return m[1];
      }
      return null;
    }, `mail ${link}`);
  const gwValue = (sql) => {
    const conn = new DatabaseSync(path.join(gwDir, 'gateway.db'), { readOnly: true });
    try {
      return Object.values(conn.prepare(sql).all()[0] ?? { v: null })[0];
    } finally {
      conn.close();
    }
  };
  const gatewayArgs = ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`, '--no-discovery', '--sync-max-backoff', '2', '--sync-timeout', '5', '--catalog-poll', '1'];
  const children = [];
  const kill = (child) => {
    try {
      if (child.exitCode === null) execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
  };
  const startGateway = async () => {
    const gateway = spawn(gwExe, gatewayArgs, { stdio: 'ignore' });
    session.spawned.push(gateway);
    children.push(gateway);
    await waitForTcp(gwPort, 'gateway listening');
    return gateway;
  };

  try {
    // --- Cloud: tenant, business, branch, catalog ---
    assert(cloudCli('migrate').schema.includes('CloudStaff'), 'cloud schema migrated');
    pg.grantApp();
    pg.grantPlatform(execFileSync(clExe, ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env: cloudEnv }));
    const cloudPin = cloudCli('dev-cert', '--out', path.join(dir, 'cloud.pfx'), '--host', '127.0.0.1').sha256;
    const orgId = cloudCli('org-create', '--name', 'Groupe Installation').organization_id;
    const businessId = cloudCli('business-create', '--org', orgId, '--name', 'Café Installation', '--currency', 'TND').business_id;
    const branchId = cloudCli('branch-create', '--business', businessId, '--name', 'Centre-ville').branch_id;
    assert(!!branchId, 'branch created');
    const drinks = crypto.randomUUID();
    pg.psql(`
      INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${drinks}', 'Boissons', 0, 1, now());
      INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, sku, price_minor, currency, destination, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${crypto.randomUUID()}', '${drinks}', 'Espresso', NULL, 2500, 'TND', 'bar', 0, 1, now()),
        ('${orgId}', '${businessId}', '${crypto.randomUUID()}', '${drinks}', 'Citronnade', NULL, 4000, 'TND', 'bar', 1, 1, now()),
        ('${orgId}', '${businessId}', '${crypto.randomUUID()}', '${drinks}', 'Eau min' || chr(233) || 'rale', NULL, 1500, 'TND', 'bar', 2, 1, now());`);
    const cloud = spawn(clExe, ['run', '--listen', origin, '--certificate', path.join(dir, 'cloud.pfx')], { env: cloudEnv, stdio: 'ignore' });
    session.spawned.push(cloud);
    children.push(cloud);
    await waitForTcp(cloudPort, 'cloud listening');

    // --- Owner account (password + TOTP), staff ---
    const api = cloudClient();
    const email = `owner.${randomBytes(4).toString('hex')}@example.tn`;
    await api('POST', '/v1/auth/register', { email, password: PASSWORD });
    await api('POST', '/v1/auth/verify-email', { token: await mailToken(email, '/app/auth/verify-email') });
    await api('POST', '/v1/auth/login', { email, password: PASSWORD });
    const mfa = await api('POST', '/v1/me/mfa/totp');
    await api('POST', '/v1/me/mfa/totp/confirm', { code: totp(base32(mfa.sharedKey), Math.floor(Date.now() / 30_000)) });
    cloudCli('owner-invite', '--org', orgId, '--email', email);
    await api('POST', '/v1/auth/onboarding/accept', { token: await mailToken(email, '/app/auth/accept-invite') });
    const staffUrl = `/v1/organizations/${orgId}/businesses/${businessId}/staff`;
    const amel = await api('POST', staffUrl, { displayName: 'Amel Gharbi', role: 'manager', branchIds: [branchId] });
    await api('POST', staffUrl, { displayName: 'Youssef Ayari', role: 'serveur', branchIds: [branchId] });
    log('Owner, catalog (3 products) and staff (2) ready in the cloud');

    // --- Freshly installed: gateway unconfigured (setup mode), POS in business mode ---
    let gateway = await startGateway();
    process.env.POS_MODE = 'business';
    process.env.POS_CLOUD_URL = origin;
    process.env.POS_GATEWAY_PORT = String(gwPort);
    let pos = await session.launch(posExe, posPort, '[data-testid="setup-wizard"]');
    assertEqual(await step(pos.cdp), 0, 'wizard opens on its welcome step');
    assert((await $(pos.cdp, `document.querySelector('[data-testid="build-label"]').textContent`)).length > 0, 'build label shown (version / development)');
    const blocked = await bridge(pos.cdp, 'shared.create', {});
    assertEqual([blocked.ok, blocked.error?.code], [false, 'terminal_locked'], 'sales refused while the till is not set up');
    await waitUntil(
      () => $(pos.cdp, `document.querySelector('[data-testid="setup-diagnostics"]')?.textContent.includes('À activer') ?? false`),
      'diagnostics: local gateway waiting for activation',
    );

    // --- Welcome → main till → activation with the owner's code ---
    await click(pos.cdp, '[data-testid="role-main"]');
    await next(pos.cdp, 1);
    const issued = await api('POST', `/v1/organizations/${orgId}/branches/${branchId}/activation-code`, { replace: false });
    await fill(pos.cdp, 'activation-code', 'AAAAA-BBBBB-CCCCC-DDDDD');
    await $(pos.cdp, `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Options avancées')).click()`);
    await waitUntil(() => exists(pos.cdp, '[data-testid="cloud-pin"]'), 'advanced options shown');
    assertEqual(await $(pos.cdp, `document.querySelector('[data-testid="cloud-url"]').value`), origin, 'cloud address pre-filled from the installation');
    await fill(pos.cdp, 'cloud-pin', cloudPin);
    await waitUntil(() => $(pos.cdp, `!document.querySelector('[data-testid="activate"]').disabled`), 'activate enabled (gateway in setup mode)');
    await click(pos.cdp, '[data-testid="activate"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="setup-error"]'), 'wrong activation code refused', 30_000);
    await fill(pos.cdp, 'activation-code', issued.code.toLowerCase());
    await click(pos.cdp, '[data-testid="activate"]');
    await waitUntil(() => $(pos.cdp, `document.body.textContent.includes('Passerelle activée')`), 'gateway activated through the wizard', 60_000);
    assertEqual(gwValue('SELECT branch_id FROM gateway_identity'), branchId, 'gateway: identity of the branch the code was issued for');

    // --- Establishment → till name → printers → first synchronization ---
    await next(pos.cdp, 2);
    await waitUntil(() => $(pos.cdp, `document.body.textContent.includes('Centre-ville')`), 'establishment shown');
    await next(pos.cdp, 3);
    await fill(pos.cdp, 'terminal-name', 'Comptoir');
    await click(pos.cdp, '[data-testid="register"]');
    await waitUntil(() => $(pos.cdp, `document.body.textContent.includes('Caisse enregistrée')`), 'till registered with the local gateway', 30_000);
    assertEqual(gwValue("SELECT COUNT(*) FROM terminals WHERE status = 'active'"), 1, 'gateway: one active terminal');
    await next(pos.cdp, 4);
    await click(pos.cdp, '[data-testid="detect-printers"]');
    await next(pos.cdp, 5);
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="sync-card"]')?.dataset.ready === 'true'`), 'first synchronization: catalog and staff', 90_000);
    for (const key of ['gateway', 'cloud', 'catalog', 'staff']) {
      assertEqual(await $(pos.cdp, `document.querySelector('[data-testid="sync-${key}"]').dataset.state`), 'done', `sync item ${key}`);
    }
    await click(pos.cdp, '[data-testid="setup-finish"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="setup-done"]'), 'setup done');

    // --- The till opens locked: staff PIN required ---
    await waitUntil(() => $(pos.cdp, `(async () => { const ids = new Set([...document.querySelectorAll('[data-tile]')].map((t) => t.dataset.tile)); for (const b of document.querySelectorAll('[data-testid="pos"] [data-dock]')) { b.click(); await new Promise((r) => setTimeout(r, 80)); document.querySelectorAll('[data-tile]').forEach((t) => ids.add(t.dataset.tile)); } return ids.size === 3; })()`), 'POS grid: cloud catalog (3 products)', 30_000);
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'till locked: PIN dialog');
    await typePin(pos.cdp, amel.pin === '0000' ? '1111' : '0000');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="pin-message"]')?.dataset.tone === 'danger'`), 'wrong PIN refused');
    await typePin(pos.cdp, amel.pin);
    await waitUntil(() => $(pos.cdp, `!document.querySelector('[data-testid="pin-dialog"]') && [...document.querySelectorAll('[aria-label^="Opérateur : "]')].some((e) => e.getAttribute('aria-label').startsWith('Opérateur : Amel Gharbi'))`), 'manager signed in');

    // --- Offline restart: no cloud; gateway (service) and POS restarted ---
    await session.stop(pos, { force: false });
    kill(cloud);
    kill(gateway);
    await waitUntil(async () => !(await isPortOpen(gwPort)), 'gateway stopped');
    gateway = await startGateway();
    pos = await session.launch(posExe, posPort, '[data-testid="pin-dialog"]');
    assert(!(await exists(pos.cdp, '[data-testid="setup-wizard"]')), 'no setup wizard after restart');
    assertEqual(await $(pos.cdp, `(async () => { const ids = new Set([...document.querySelectorAll('[data-tile]')].map((t) => t.dataset.tile)); for (const b of document.querySelectorAll('[data-testid="pos"] [data-dock]')) { b.click(); await new Promise((r) => setTimeout(r, 80)); document.querySelectorAll('[data-tile]').forEach((t) => ids.add(t.dataset.tile)); } return ids.size; })()`), 3, 'catalog available offline');
    await typePin(pos.cdp, amel.pin);
    await waitUntil(() => $(pos.cdp, `!document.querySelector('[data-testid="pin-dialog"]') && [...document.querySelectorAll('[aria-label^="Opérateur : "]')].some((e) => e.getAttribute('aria-label').startsWith('Opérateur : Amel Gharbi'))`), 'offline: PIN sign-in through the local gateway');
    assertEqual(gwValue('PRAGMA integrity_check'), 'ok', 'gateway SQLite intact');

    await session.stop(pos, { force: false });
    const errors = session.logEntries().filter((e) => e.level === 'Error' || e.level === 'Critical');
    assertEqual(errors.map((e) => e.message), [], 'POS logs: no errors');
    const posLogs = session.logEntries().map((e) => JSON.stringify(e)).join('\n');
    assert(!posLogs.includes(issued.code) && !posLogs.includes(issued.code.replaceAll('-', '')), 'POS logs: no activation code');
    assert(!/"pin"\s*:\s*"\d/.test(posLogs), 'POS logs: no PIN value');
  } finally {
    for (const k of ['POS_MODE', 'POS_CLOUD_URL', 'POS_GATEWAY_PORT']) delete process.env[k];
    for (const child of children) kill(child);
    try {
      pg.stop();
    } catch (e) {
      console.warn(`[e2e] could not stop PostgreSQL: ${e.message}`);
    }
  }
});
