// Phase 2.6: the complete local demo environment in one command (doc 31). Starts, on this PC only (127.0.0.1):
//   PostgreSQL (its own cluster, not the installed service) → the cloud API + Owner Dashboard + customer QR menu →
//   the branch gateway (Windows POS, waiter app, KDS) → the Windows POS (Debug build), paired with the gateway.
// The first run seeds a demo tenant (owner with MFA, business, branch, catalog, staff, floor plan, QR codes) and keeps
// everything in %LOCALAPPDATA%\PosSaaS-Demo (or POS_DEMO_DIR); later runs restart it as it was left.
//
// Usage (repository root, after `.\scripts\build.ps1`):
//   node scripts/demo.mjs              start (seeds on first run), Ctrl+C stops everything
//   node scripts/demo.mjs cloud        PostgreSQL + cloud only: Visual Studio then runs the gateway and the POS (F5, doc 31)
//   node scripts/demo.mjs code         current 6-digit owner MFA code (the dashboard asks for it at sign-in)
//   node scripts/demo.mjs info         addresses and demo credentials again
//   node scripts/demo.mjs kds-code     single-use pairing code for a kitchen display (demo running)
//   node scripts/demo.mjs waiter-code  single-use pairing code for a waiter phone/browser (demo running)
//   node scripts/demo.mjs reset        deletes the demo data (demo stopped)
//
// DEMO ONLY: the credentials below are throwaway values kept in the demo folder for convenience. Never reuse them,
// never point this script at real data. Certificates are self-signed: the browser asks to accept them once.

import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { Cdp, cloudExe, desktopExe, fill, gatewayCli, gatewayExe, isPortOpen, postgresBin, sleep, UI_ORIGIN, waitForTcp, waitUntil, bridge } from '../tests/e2e/lib.mjs';

process.removeAllListeners('warning'); // node:sqlite is "experimental": no warning in the demo's console
const DIR = process.env.POS_DEMO_DIR ?? path.join(process.env.LOCALAPPDATA ?? '.', 'PosSaaS-Demo');
const STATE = path.join(DIR, 'demo-state.json');
const PORTS = { pg: 55433, cloud: 8643, gateway: 7643, waiter: 7645, trust: 7680, cdp: 9333 };
const ORIGIN = `https://127.0.0.1:${PORTS.cloud}`;
const say = (m) => console.log(`[demo] ${m}`);

// ------------------------------------------------------------------ small helpers

function api(base) {
  const jar = new Map();
  const call = (method, url, body) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? null : JSON.stringify(body);
      const req = https.request(`${base}${url}`, {
        method,
        rejectUnauthorized: false, // the demo's own self-signed certificate, on loopback
        headers: {
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
        },
      }, (res) => {
        for (const c of res.headers['set-cookie'] ?? []) {
          const [pair] = c.split(';');
          const i = pair.indexOf('=');
          if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1));
          else jar.delete(pair.slice(0, i));
        }
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => (res.statusCode >= 300 ? reject(new Error(`${method} ${url}: ${res.statusCode} ${text.slice(0, 200)}`)) : resolve(text ? JSON.parse(text) : null)));
      });
      req.on('error', reject);
      req.setTimeout(15_000, () => req.destroy(new Error('timeout')));
      if (payload) req.write(payload);
      req.end();
    });
  return call;
}

function totpNow(sharedKey, offset = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, acc = 0;
  const bytes = [];
  for (const c of sharedKey.replace(/[=\s]/g, '').toUpperCase()) {
    acc = (acc << 5) | alphabet.indexOf(c);
    bits += 5;
    if (bits >= 8) { bytes.push((acc >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const h = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const pgBin = (exe) => path.join(postgresBin(), exe);
const pgData = () => path.join(DIR, 'pgdata');
function psql(state, sql) {
  return execFileSync(pgBin('psql.exe'), ['-h', '127.0.0.1', '-p', String(PORTS.pg), '-U', 'postgres', '-d', 'pos_cloud', '-v', 'ON_ERROR_STOP=1', '-tA', '-f', '-'],
    {
      input: Buffer.from(sql, 'utf8'),
      encoding: 'utf8',
      env: {
        ...process.env,
        PGPASSWORD: state.pg.owner,
        PGCLIENTENCODING: 'UTF8'
      }
    }).trim();
}
const conn = (state, user, pw) => `Host=127.0.0.1;Port=${PORTS.pg};Username=${user};Password=${pw};Database=pos_cloud`;
function cloudEnv(state) {
  return {
    ...process.env,
    POS_CLOUD_DB: conn(state, 'pos_app', state.pg.app),
    POS_CLOUD_MIGRATION_DB: conn(state, 'postgres', state.pg.owner),
    POS_CLOUD_ADMIN_DB: conn(state, 'pos_platform', state.pg.platform),
    POS_CLOUD_CERT_PASSWORD: state.certPassword,
    POS_CLOUD_PUBLIC_ORIGIN: ORIGIN,
    POS_CLOUD_MAIL_DIR: path.join(DIR, 'mail'),
    POS_CLOUD_DATA_KEYS: `demo1:${state.dataKey}`,
  };
}
function cloudCli(state, ...args) {
  const out = execFileSync(cloudExe('Debug'), args, { encoding: 'utf8', env: cloudEnv(state) });
  return Object.fromEntries(out.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
}
const gwDir = () => path.join(DIR, 'gateway');
const gw = (...args) => gatewayCli(gatewayExe('Debug'), gwDir(), ...args);
const readState = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null);

function mailToken(email, link) {
  return waitUntil(() => {
    const dir = path.join(DIR, 'mail');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.eml')).sort().reverse()) {
      const body = readFileSync(path.join(dir, f), 'utf8');
      if (!body.toLowerCase().includes(`to: ${email}\r\n`)) continue;
      const m = new RegExp(`${ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${link}#token=([A-Za-z0-9_-]+)`).exec(body);
      if (m) return m[1];
    }
    return null;
  }, `mail ${link}`);
}

// ------------------------------------------------------------------ processes

const children = [];
function startPg() {
  execFileSync(pgBin('pg_ctl.exe'), ['-D', pgData(), '-o', `-p ${PORTS.pg} -c listen_addresses=127.0.0.1`, '-l', path.join(DIR, 'postgres.log'), '-w', 'start'], { stdio: 'ignore' });
}
function stopPg() {
  try { execFileSync(pgBin('pg_ctl.exe'), ['-D', pgData(), '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }); } catch { /* not running */ }
}
async function startCloud(state) {
  const child = spawn(cloudExe('Debug'), ['run', '--listen', ORIGIN, '--certificate', path.join(DIR, 'cloud.pfx')],
    { env: cloudEnv(state), stdio: ['ignore', openSync(path.join(DIR, 'cloud.log'), 'a'), 'ignore'] });
  children.push(child);
  await waitForTcp(PORTS.cloud, 'cloud API listening', 60_000);
}
async function startGateway() {
  const child = spawn(gatewayExe('Debug'), ['run', '--data-dir', gwDir(), '--listen', `https://127.0.0.1:${PORTS.gateway}`,
    '--waiter-listen', `https://127.0.0.1:${PORTS.waiter}`, '--trust-port', String(PORTS.trust), '--catalog-poll', '5'],
  { stdio: ['ignore', openSync(path.join(DIR, 'gateway.log'), 'a'), 'ignore'] });
  children.push(child);
  await waitForTcp(PORTS.gateway, 'gateway listening', 60_000);
  return child;
}
function startPos(debugPort) {
  const env = { ...process.env, POS_DATA_DIR: path.join(DIR, 'pos') };
  if (debugPort) env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${debugPort}`;
  const child = spawn(desktopExe('Debug'), [], { env, stdio: 'ignore' });
  children.push(child);
  return child;
}
function stopAll() {
  for (const c of children.reverse()) {
    if (c.exitCode === null) {
      try { execFileSync('taskkill', ['/F', '/T', '/PID', String(c.pid)], { stdio: 'ignore' }); } catch { /* gone */ }
    }
  }
  stopPg();
}

// ------------------------------------------------------------------ first run: the demo tenant

async function seed() {
  for (const [name, port] of Object.entries(PORTS)) {
    if (await isPortOpen(port)) throw new Error(`Port ${port} (${name}) already in use: is the demo (or another program) running?`);
  }
  mkdirSync(path.join(DIR, 'mail'), { recursive: true });
  const state = {
    pg: { owner: randomBytes(16).toString('hex'), app: randomBytes(16).toString('hex'), platform: randomBytes(16).toString('hex') },
    certPassword: randomBytes(18).toString('base64url'),
    dataKey: randomBytes(32).toString('base64'),
    owner: { email: 'owner@demo.possaas.local', password: 'Demo-Caf3-Yasmine!' },
  };
  const pwFile = path.join(DIR, 'pg-pw.txt');
  writeFileSync(pwFile, state.pg.owner);
  execFileSync(pgBin('initdb.exe'), ['-D', pgData(), '-U', 'postgres', '-A', 'scram-sha-256', `--pwfile=${pwFile}`, '-E', 'UTF8', '--locale=C'], { stdio: 'ignore' });
  rmSync(pwFile);
  startPg();
  const run = (db, sql) => execFileSync(pgBin('psql.exe'), ['-h', '127.0.0.1', '-p', String(PORTS.pg), '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-tAc', sql],
    { encoding: 'utf8', env: { ...process.env, PGPASSWORD: state.pg.owner } });
  run('postgres', 'CREATE DATABASE pos_cloud;');
  run('postgres', `CREATE ROLE pos_app LOGIN PASSWORD '${state.pg.app}';`);
  run('postgres', `CREATE ROLE pos_platform LOGIN PASSWORD '${state.pg.platform}' BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;`);
  say('PostgreSQL cluster created');

  cloudCli(state, 'migrate');
  psql(state, 'GRANT USAGE ON SCHEMA public TO pos_app; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pos_app; REVOKE UPDATE, DELETE ON auth_audit_events FROM pos_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO pos_app;');
  psql(state, execFileSync(cloudExe('Debug'), ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env: cloudEnv(state) }));
  state.certPin = cloudCli(state, 'dev-cert', '--out', path.join(DIR, 'cloud.pfx'), '--host', '127.0.0.1').sha256;
  say('cloud database migrated');

  const branchId = randomUUID();
  gw('init', '--branch-id', branchId, '--branch-name', 'Dar Yasmine');
  const orgId = cloudCli(state, 'org-create', '--name', 'Groupe Démo').organization_id;
  const businessId = cloudCli(state, 'business-create', '--org', orgId, '--name', 'Café Yasmine', '--currency', 'TND').business_id;
  cloudCli(state, 'branch-create', '--business', businessId, '--name', 'Dar Yasmine', '--id', branchId);
  Object.assign(state, { orgId, businessId, branchId });

  // Catalog: drinks to the bar, dishes to the kitchen, a pastry at the counter.
  const cat = { cafe: randomUUID(), boissons: randomUUID(), plats: randomUUID(), douceurs: randomUUID() };
  const products = [
    [cat.cafe, 'Café express', 2500, 'bar'], [cat.cafe, 'Cappuccino', 4500, 'bar'], [cat.cafe, 'Café crème', 3500, 'bar'],
    [cat.boissons, 'Thé à la menthe', 3000, 'bar'], [cat.boissons, 'Citronnade', 5000, 'bar'], [cat.boissons, 'Eau minérale 0,5 L', 1500, 'bar'],
    [cat.plats, 'Pizza margherita', 14000, 'cuisine'], [cat.plats, 'Couscous au poisson', 26000, 'cuisine'], [cat.plats, 'Salade tunisienne', 9000, 'cuisine'],
    [cat.douceurs, 'Croissant', 2000, 'comptoir'], [cat.douceurs, 'Baklawa', 4000, 'comptoir'],
  ];
  const lit = (s) => `'${s.replace(/'/g, "''")}'`;
  psql(state, `INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at) VALUES
    ${[[cat.cafe, 'Cafés'], [cat.boissons, 'Boissons'], [cat.plats, 'Plats'], [cat.douceurs, 'Douceurs']].map(([id, n], i) => `('${orgId}', '${businessId}', '${id}', ${lit(n)}, ${i}, 1, now())`).join(',\n')};
    INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, sku, price_minor, currency, destination, sort_order, version, created_at, qr_enabled) VALUES
    ${products.map(([c, n, p, d], i) => `('${orgId}', '${businessId}', '${randomUUID()}', '${c}', ${lit(n)}, NULL, ${p}, 'TND', '${d}', ${i}, 1, now(), true)`).join(',\n')};`);

  await startCloud(state);
  const call = api(ORIGIN);
  const { email, password } = state.owner;
  await call('POST', '/v1/auth/register', { email, password });
  await call('POST', '/v1/auth/verify-email', { token: await mailToken(email, '/app/auth/verify-email') });
  await call('POST', '/v1/auth/login', { email, password });
  const mfa = await call('POST', '/v1/me/mfa/totp');
  state.owner.totpKey = mfa.sharedKey;
  await call('POST', '/v1/me/mfa/totp/confirm', { code: totpNow(mfa.sharedKey) });
  cloudCli(state, 'owner-invite', '--org', orgId, '--email', email);
  await call('POST', '/v1/auth/onboarding/accept', { token: await mailToken(email, '/app/auth/accept-invite') });
  const staffUrl = `/v1/organizations/${orgId}/businesses/${businessId}/staff`;
  state.staff = [];
  for (const [displayName, role] of [['Nour Haddad', 'caissier'], ['Sami Trabelsi', 'manager'], ['Amine Ben Salah', 'serveur']]) {
    const s = await call('POST', staffUrl, { displayName, role, branchIds: [branchId] });
    state.staff.push({ name: displayName, role, pin: s.pin });
  }
  say('owner, catalog and staff created');
  writeFileSync(STATE, JSON.stringify(state, null, 2));

  await startGateway();
  gw('cloud-link', '--url', ORIGIN, '--code', cloudCli(state, 'gateway-code', '--branch', branchId).code, '--pin', state.certPin);
  await waitUntil(() => {
    try {
      execFileSync(gatewayExe('Debug'), ['catalog-adopt', '--data-dir', gwDir()], { stdio: 'ignore' }); // fails until the first catalog arrives
      return true;
    } catch { return false; }
  }, 'cloud catalog received by the gateway', 90_000);
  // PINs are checked by the gateway: wait until the staff (and their PIN hashes) have reached it.
  const gwDb = new (await import('node:sqlite')).DatabaseSync(path.join(gwDir(), 'gateway.db'), { readOnly: true });
  try {
    await waitUntil(() => Number(gwDb.prepare('SELECT COUNT(*) AS n FROM staff_members').get().n) >= state.staff.length, 'staff synchronized to the gateway', 90_000);
  } finally {
    gwDb.close();
  }
  say('gateway linked to the cloud, catalog adopted');

  // The till: paired with the gateway through its own screen, then the floor plan saved with the manager's approval.
  const pos = startPos(PORTS.cdp);
  const target = await waitUntil(async () => {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json();
      return list.find((t) => t.type === 'page' && t.url.startsWith(UI_ORIGIN));
    } catch { return null; }
  }, 'POS window', 60_000);
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await waitUntil(() => cdp.evaluate(`!!document.querySelector('[data-testid="gateway-status"]')`), 'POS ready', 60_000);
  const pairing = gw('enroll', '--name', 'Caisse 1');
  await cdp.evaluate(`document.querySelector('[data-testid="gateway-status"]').click()`);
  await fill(cdp, 'gw-url', `https://127.0.0.1:${PORTS.gateway}`);
  await fill(cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(pairing)[1]);
  await fill(cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(pairing)[1]);
  await cdp.evaluate(`document.querySelector('[data-testid="gw-enroll"]').click()`);
  await waitUntil(async () => (await cdp.evaluate(`document.querySelector('[data-testid="gateway-status"]').dataset.state`)) === 'connected', 'till paired with the gateway', 60_000);
  // A manager approval is given on a till where someone is signed in: the cashier signs in by PIN first.
  await waitUntil(() => cdp.evaluate(`document.querySelector('[data-testid="pin-dots"]')?.dataset.filled === '0'`), 'PIN keypad', 60_000);
  for (const d of state.staff.find((s) => s.role === 'caissier').pin) {
    await cdp.evaluate(`document.querySelector('[data-testid="pin-key-${d}"]').click()`);
    await sleep(80);
  }
  await waitUntil(async () => !(await cdp.evaluate(`!!document.querySelector('[data-testid="pin-dialog"]')`)), 'cashier signed in', 30_000);
  const manager = state.staff.find((s) => s.role === 'manager');
  const auth = await bridge(cdp, 'operator.authorize', { pin: manager.pin, action: 'reports', orderId: null });
  if (!auth?.result?.token) throw new Error(`manager approval refused: ${auth?.error?.code ?? 'unknown'}`); // never print the token
  const token = auth.result.token;
  const floor = await bridge(cdp, 'floor.get', {});
  const spaces = [{ id: 'salle', name: 'Salle' }, { id: 'terrasse', name: 'Terrasse' }];
  const tables = [
    { id: 't1', number: 1, spaceId: 'salle', shape: 'round', x: 40, y: 40, w: 84, h: 84, capacity: 2 },
    { id: 't2', number: 2, spaceId: 'salle', shape: 'square', x: 160, y: 40, w: 100, h: 100, capacity: 4 },
    { id: 't3', number: 3, spaceId: 'salle', shape: 'square', x: 300, y: 40, w: 100, h: 100, capacity: 4 },
    { id: 't4', number: 4, spaceId: 'salle', shape: 'rect', x: 40, y: 180, w: 184, h: 96, capacity: 6 },
    { id: 't11', number: 11, spaceId: 'terrasse', shape: 'rect', x: 40, y: 40, w: 184, h: 96, capacity: 6 },
    { id: 't12', number: 12, spaceId: 'terrasse', shape: 'round', x: 260, y: 40, w: 84, h: 84, capacity: 2 },
  ];
  const saved = await bridge(cdp, 'floor.save', { operationId: randomUUID(), expectedRevision: floor.result.revision, spaces, tables, approvalToken: token });
  if (!saved.ok) throw new Error(`floor plan not saved: ${saved.error?.code}`);
  cdp.close();
  // Restart the till without the debugging port (only the first run uses it, to pair).
  execFileSync('taskkill', ['/PID', String(pos.pid)], { stdio: 'ignore' });
  await sleep(4000);
  if (pos.exitCode === null) { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(pos.pid)], { stdio: 'ignore' }); } catch { /* gone */ } }

  // Customer QR ordering: open, staff approval (pilot default), one code per table.
  const qrUrl = `/v1/organizations/${orgId}/businesses/${businessId}/branches/${branchId}/qr`;
  await waitUntil(async () => Number(psql(state, `SELECT COUNT(*) FROM branch_floors WHERE branch_id = '${branchId}' AND table_count = ${tables.length}`)) === 1, 'floor plan in the cloud', 60_000);
  const info = await call('GET', qrUrl);
  await call('PUT', `${qrUrl}/settings`, { expectedVersion: info.settings.version, enabled: true, mode: 'approval' });
  const issued = await call('POST', `${qrUrl}/codes`);
  state.qrTable1 = issued.tables.find((t) => t.number === 1)?.url ?? null;
  state.seededAt = new Date().toISOString();
  writeFileSync(STATE, JSON.stringify(state, null, 2));
  say('till paired, floor plan and QR codes ready');
  return state;
}

function printInfo(state) {
  const by = (role) => state.staff.find((s) => s.role === role);
  console.log(`
  PosSaaS — local demo (127.0.0.1 only, self-signed certificates: accept them once in the browser)

  Owner Dashboard     ${ORIGIN}/app/
     e-mail           ${state.owner.email}
     password         ${state.owner.password}
     MFA code         node scripts/demo.mjs code     (or add key ${state.owner.totpKey} to an authenticator app)
  Windows POS         opened by this script (PIN screen)
     Caissier         ${by('caissier').name}  PIN ${by('caissier').pin}
     Manager          ${by('manager').name}  PIN ${by('manager').pin}
     Serveur          ${by('serveur').name}  PIN ${by('serveur').pin}
  Waiter app          https://127.0.0.1:${PORTS.waiter}/waiter/      pairing code: node scripts/demo.mjs waiter-code
  Kitchen display     https://127.0.0.1:${PORTS.gateway}/kds/      pairing code: node scripts/demo.mjs kds-code
  Customer QR (T1)    ${state.qrTable1 ?? '(Établissements → Commande QR)'}
  E-mails sent        ${path.join(DIR, 'mail')}   (password reset, reminders: .eml files)
  Logs                ${DIR}\\cloud.log, gateway.log
  Platform (billing)  set POS_CLOUD_ADMIN_DB as in demo-state.json, then Pos.Cloud customers / subscription-set …
`);
}

// ------------------------------------------------------------------ commands

const command = process.argv[2] ?? 'start';
const state0 = readState();
switch (command) {
  case 'code':
    if (!state0) throw new Error('No demo yet: run `node scripts/demo.mjs` first.');
    console.log(totpNow(state0.owner.totpKey));
    break;
  case 'info':
    if (!state0?.seededAt) throw new Error('No demo yet: run `node scripts/demo.mjs` first.');
    printInfo(state0);
    break;
  case 'kds-code':
    console.log(gw('kds-pair', '--name', `Écran ${new Date().toLocaleTimeString('fr-FR')}`, '--stations', 'kitchen,bar,counter'));
    break;
  case 'waiter-code':
    console.log(gw('waiter-pair', '--name', `Téléphone ${new Date().toLocaleTimeString('fr-FR')}`));
    break;
  case 'reset':
    if (await isPortOpen(PORTS.cloud) || await isPortOpen(PORTS.gateway)) throw new Error('Stop the demo first (Ctrl+C in its window).');
    stopPg();
    rmSync(DIR, { recursive: true, force: true });
    say(`deleted ${DIR}`);
    break;
  case 'start':
  case 'cloud': {
    // cloud: PostgreSQL + cloud API only, for Visual Studio to run (F5) the gateway and the POS with their "Démo" profiles.
    const servicesOnly = command === 'cloud';
    process.on('SIGINT', () => { say('stopping…'); stopAll(); process.exit(0); });
    try {
      let state = state0;
      if (!state?.seededAt) {
        if (existsSync(DIR)) { stopPg(); rmSync(DIR, { recursive: true, force: true }); } // an interrupted first run
        mkdirSync(DIR, { recursive: true });
        say(`first run: creating the demo in ${DIR} (about 1 minute)`);
        state = await seed();
        if (servicesOnly) {
          const g = children.find((c) => c.spawnfile?.endsWith('Pos.Gateway.exe'));
          if (g) { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(g.pid)], { stdio: 'ignore' }); } catch { /* gone */ } }
        }
      } else {
        startPg();
        await startCloud(state);
        if (!servicesOnly) await startGateway();
      }
      if (!servicesOnly) startPos();
      printInfo(state);
      say(servicesOnly
        ? 'cloud running — in Visual Studio start the "Démo" profiles of Pos.Gateway and Pos.Desktop (PosSaaS.slnLaunch: "Démo"); Ctrl+C here stops the cloud and PostgreSQL'
        : 'running — Ctrl+C here stops the POS, the gateway, the cloud and PostgreSQL');
      await new Promise(() => {});
    } catch (e) {
      console.error(`[demo] ${e.message}`);
      stopAll();
      process.exit(1);
    }
    break;
  }
  default:
    console.error('Usage: node scripts/demo.mjs [start|cloud|code|info|kds-code|waiter-code|reset]');
    process.exit(2);
}
