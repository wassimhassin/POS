// Shared helpers for the end-to-end tests (Windows only, Node >= 22 for global fetch/WebSocket).
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const UI_ORIGIN = 'https://pos-app.example';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const log = (msg) => console.log(`[e2e] ${msg}`);

export function desktopExe(configuration, override) {
  const exe = path.resolve(
    override ?? path.join(repoRoot, `apps/windows-pos/Pos.Desktop/bin/${configuration}/net10.0-windows/Pos.Desktop.exe`),
  );
  if (!existsSync(exe)) throw new Error(`Executable not found: ${exe}. Build first (scripts/build.ps1).`);
  return exe;
}

export function gatewayExe(configuration = 'Debug') {
  const exe = path.join(repoRoot, `apps/branch-gateway/Pos.Gateway/bin/${configuration}/net10.0-windows/Pos.Gateway.exe`);
  if (!existsSync(exe)) throw new Error(`Gateway not found: ${exe}. Build first (scripts/build.ps1).`);
  return exe;
}

/** Runs a gateway CLI command (init, enroll, …) and returns its standard output. */
export function gatewayCli(exe, dataDir, ...args) {
  return execFileSync(exe, [...args, '--data-dir', dataDir], { encoding: 'utf8' });
}

export function cloudExe(configuration = 'Debug') {
  const exe = path.join(repoRoot, `apps/cloud-api/Pos.Cloud/bin/${configuration}/net10.0/Pos.Cloud.exe`);
  if (!existsSync(exe)) throw new Error(`Cloud API not found: ${exe}. Build first (scripts/build.ps1).`);
  return exe;
}

/** Locates the PostgreSQL binaries (POS_PG_BIN, else the newest C:\Program Files\PostgreSQL\<n>\bin). */
export function postgresBin() {
  if (process.env.POS_PG_BIN) return process.env.POS_PG_BIN;
  // GitHub's Windows runners preinstall PostgreSQL (service stopped) and expose its bin folder as PGBIN.
  if (process.env.PGBIN && existsSync(path.join(process.env.PGBIN, 'pg_ctl.exe'))) return process.env.PGBIN;
  const root = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PostgreSQL');
  const versions = existsSync(root)
    ? readdirSync(root).filter((v) => existsSync(path.join(root, v, 'bin', 'pg_ctl.exe'))).sort((a, b) => Number(b) - Number(a))
    : [];
  if (versions.length === 0) throw new Error('PostgreSQL not found: install it or set POS_PG_BIN.');
  return path.join(root, versions[0], 'bin');
}

/**
 * Throwaway PostgreSQL cluster in `dir` (initdb + pg_ctl, current user, 127.0.0.1, SCRAM passwords). The installed
 * PostgreSQL service is not touched. Returns connection strings for the owner, a data-only `pos_app` role and the
 * dedicated `pos_platform` role (BYPASSRLS, exact grants printed by `Pos.Cloud platform-grants`, doc 16).
 */
export async function startPostgres(dir) {
  const bin = postgresBin();
  const password = randomBytes(16).toString('hex');
  const appPassword = randomBytes(16).toString('hex');
  const platformPassword = randomBytes(16).toString('hex');
  const pwFile = path.join(dir, 'pg-pw.txt');
  writeFileSync(pwFile, password);
  const data = path.join(dir, 'pgdata');
  execFileSync(path.join(bin, 'initdb.exe'), ['-D', data, '-U', 'postgres', '-A', 'scram-sha-256', `--pwfile=${pwFile}`, '-E', 'UTF8', '--locale=C'], { stdio: 'ignore' });
  rmSync(pwFile);
  const port = randomPort() + 1000;
  execFileSync(path.join(bin, 'pg_ctl.exe'), ['-D', data, '-o', `-p ${port} -c listen_addresses=127.0.0.1`, '-l', path.join(dir, 'postgres.log'), '-w', 'start'], { stdio: 'ignore' });
  const psql = (db, sql) =>
    execFileSync(path.join(bin, 'psql.exe'), ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], {
      encoding: 'utf8',
      env: { ...process.env, PGPASSWORD: password },
    }).trim();
  const db = 'pos_cloud';
  const stop = () => execFileSync(path.join(bin, 'pg_ctl.exe'), ['-D', data, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
  try {
    psql('postgres', `CREATE DATABASE ${db};`);
    psql('postgres', `CREATE ROLE pos_app LOGIN PASSWORD '${appPassword}';`);
    psql('postgres', `CREATE ROLE pos_platform LOGIN PASSWORD '${platformPassword}' BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;`);
  } catch (e) {
    stop();
    throw e;
  }
  log(`PostgreSQL started (port ${port})`);
  return {
    db,
    owner: `Host=127.0.0.1;Port=${port};Username=postgres;Password=${password};Database=${db}`,
    app: `Host=127.0.0.1;Port=${port};Username=pos_app;Password=${appPassword};Database=${db}`,
    platform: `Host=127.0.0.1;Port=${port};Username=pos_platform;Password=${platformPassword};Database=${db}`,
    psql: (sql) => psql(db, sql),
    grantApp: () =>
      psql(db, `GRANT USAGE ON SCHEMA public TO pos_app; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pos_app; REVOKE UPDATE, DELETE ON auth_audit_events FROM pos_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO pos_app;`),
    /** Applies the platform grants (SQL printed by `Pos.Cloud platform-grants --role pos_platform`). */
    grantPlatform: (grants) => psql(db, grants),
    stop,
  };
}

/** GET over HTTPS trusting only the given PEM certificate (the cloud's development certificate). */
export function httpsGetJson(url, ca, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { ca, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : null }));
    });
    req.on('error', reject);
    req.setTimeout(10_000, () => req.destroy(new Error('timeout')));
  });
}

export async function waitForTcp(port, label, timeoutMs = 30_000) {
  const { connect } = await import('node:net');
  return waitUntil(
    () =>
      new Promise((resolve) => {
        const socket = connect(port, '127.0.0.1');
        socket.once('connect', () => {
          socket.destroy();
          resolve(true);
        });
        socket.once('error', () => resolve(false));
      }),
    label,
    timeoutMs,
  );
}

/** Sets a React-controlled input's value the way a user typing would. */
export function fill(cdp, testId, value) {
  return cdp.evaluate(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}

/** Calls the host bridge from the page with a private listener (same allowlisted protocol as the UI). */
export function bridge(cdp, type, payload) {
  return cdp.evaluate(`new Promise((resolve) => {
    const id = crypto.randomUUID();
    const handler = (e) => {
      if (e.data && e.data.id === id) { window.chrome.webview.removeEventListener('message', handler); resolve(e.data); }
    };
    window.chrome.webview.addEventListener('message', handler);
    window.chrome.webview.postMessage({ v: 1, id, type: ${JSON.stringify(type)}, payload: ${JSON.stringify(payload)} });
  })`);
}

export function randomPort() {
  return 9300 + Math.floor(Math.random() * 500);
}

export function assertEqual(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
  log(`OK  ${label}: ${a}`);
}

export function assert(condition, label, detail = '') {
  if (!condition) throw new Error(`${label} ${detail}`);
  log(`OK  ${label}`);
}

export async function waitUntil(fn, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${label} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
}

export async function isPortOpen(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch {
    return false;
  }
}

export class Cdp {
  static async connect(wsUrl) {
    const cdp = new Cdp(new WebSocket(wsUrl));
    await new Promise((resolve, reject) => {
      cdp.ws.addEventListener('open', resolve, { once: true });
      cdp.ws.addEventListener('error', () => reject(new Error('CDP connection failed')), { once: true });
    });
    return cdp;
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    return res.result.value;
  }

  close() {
    this.ws.close();
  }
}

/** Isolated data dir + tracking of spawned processes, with best-effort cleanup. */
export class TestSession {
  constructor() {
    this.dataDir = mkdtempSync(path.join(tmpdir(), 'pos-e2e-'));
    this.spawned = [];
  }

  /** Starts the app. With `port`, enables WebView2 remote debugging via the environment. */
  start(exe, { port, args = [] } = {}) {
    const env = { ...process.env, POS_DATA_DIR: this.dataDir };
    if (port) env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const child = spawn(exe, args, { env, stdio: 'ignore' });
    this.spawned.push(child);
    const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
    return { child, exited };
  }

  /**
   * Starts the app and attaches over CDP once the product grid is rendered (12 sample products unless told otherwise),
   * or, when `expectedProducts` is a CSS selector, once that element exists (e.g. the setup wizard).
   */
  async launch(exe, port, expectedProducts = 12) {
    const app = this.start(exe, { port });
    const target = await waitUntil(async () => {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return list.find((t) => t.type === 'page' && t.url.startsWith(UI_ORIGIN));
    }, 'WebView2 page target');
    app.cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    app.port = port;
    await waitUntil(
      () =>
        app.cdp.evaluate(
          typeof expectedProducts === 'string'
            ? `!!document.querySelector(${JSON.stringify(expectedProducts)})`
            : `document.querySelector('[data-testid="pos"]')?.dataset.products === '${expectedProducts}'`,
        ),
      typeof expectedProducts === 'string' ? expectedProducts : 'product grid',
    );
    log(`App started (pid ${app.child.pid})`);
    return app;
  }

  async stop(app, { force }) {
    app.cdp?.close();
    execFileSync('taskkill', force ? ['/F', '/T', '/PID', String(app.child.pid)] : ['/PID', String(app.child.pid)], {
      stdio: 'ignore',
    });
    const code = await Promise.race([app.exited, sleep(15_000).then(() => 'timeout')]);
    if (code === 'timeout') throw new Error('App did not exit');
    log(`App ${force ? 'force-killed' : 'closed'} (exit code ${code})`);
    if (app.port) await waitUntil(async () => !(await isPortOpen(app.port)), 'debug port release');
  }

  logEntries() {
    const logDir = path.join(this.dataDir, 'logs');
    if (!existsSync(logDir)) return [];
    return readdirSync(logDir)
      .flatMap((f) => readFileSync(path.join(logDir, f), 'utf8').split('\n'))
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  }

  /** Recursively lists file names under the data dir (used to look for DevToolsActivePort). */
  findFiles(name, dir = this.dataDir) {
    const found = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) found.push(...this.findFiles(name, full));
      else if (entry.name === name) found.push(full);
    }
    return found;
  }

  async cleanup() {
    for (const child of this.spawned) {
      if (child.exitCode !== null) continue;
      try {
        execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
      } catch {
        /* already gone */
      }
    }
    // WebView2 helper processes can hold the user-data folder for a moment after exit.
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        rmSync(this.dataDir, { recursive: true, force: true });
        return;
      } catch (e) {
        if (attempt === 19) console.warn(`[e2e] could not remove ${this.dataDir}: ${e.message}`);
        else await sleep(500);
      }
    }
  }
}

/** Runs a test body with a fresh session and sets the process exit code. */
export async function runTest(name, body) {
  const session = new TestSession();
  log(`${name} — data dir: ${session.dataDir}`);
  let exitCode = 0;
  try {
    await body(session);
    log(`PASS ${name}`);
  } catch (e) {
    console.error(`[e2e] FAIL ${name}: ${e.message}`);
    exitCode = 1;
  } finally {
    await session.cleanup();
  }
  process.exitCode = exitCode;
}

// --- Phase 2.4C (doc 24): the approved POS screens (main menu, order view, Tables & Salle, Commandes). ---
const POS_VIEW = { caisse: 'order', tables: 'floor', commandes: 'orders', params: 'settings' };

/** The till's state as exposed on the POS root (view, order being edited, its gateway status and version). */
export function posState(cdp) {
  return cdp.evaluate(`(() => { const d = document.querySelector('[data-testid="pos"]')?.dataset ?? {}; return { view: d.view, order: d.order, no: d.orderNo, dirty: d.dirty, status: d.orderStatus, version: d.orderVersion, products: Number(d.products), operator: d.operator }; })()`);
}

/** Opens a module from the approved main menu (caisse, tables, commandes, cloture, params…). */
export async function posModule(cdp, id) {
  await cdp.evaluate(`(() => { const r = document.querySelector('[data-testid="pos"]'); if (r.dataset.view !== 'menu') r.querySelector('button[aria-label$="menu principal"]').click(); })()`);
  await waitUntil(async () => (await posState(cdp)).view === 'menu', 'main menu open');
  await cdp.evaluate(`document.querySelector('[data-mod="${id}"]').click()`);
  if (POS_VIEW[id]) await waitUntil(async () => (await posState(cdp)).view === POS_VIEW[id], `module ${id} open`);
}

/** The text of a product tile (switching category in the dock to find it), or null when the product is not offered. */
export function posTileText(cdp, productId) {
  return cdp.evaluate(`(async () => {
    const find = () => document.querySelector('[data-tile="${productId}"]');
    if (!find()) for (const b of document.querySelectorAll('[data-testid="pos"] [data-dock]')) { b.click(); await new Promise((r) => setTimeout(r, 80)); if (find()) break; }
    return find()?.textContent ?? null;
  })()`);
}

/** Taps a product tile, switching category in the dock when the product is in another one. */
export async function posTap(cdp, productId) {
  const ok = await cdp.evaluate(`(async () => {
    const find = () => document.querySelector('[data-tile="${productId}"]');
    if (!find()) for (const b of document.querySelectorAll('[data-testid="pos"] [data-dock]')) { b.click(); await new Promise((r) => setTimeout(r, 80)); if (find()) break; }
    const t = find(); if (!t) return false; t.click(); return true;
  })()`);
  assert(ok, `product tile ${productId} found`);
}

/** The quantity of a product on the ticket (null when absent). */
export function posQty(cdp, productId) {
  return cdp.evaluate(`(() => { const q = document.querySelector('[data-qty="${productId}"]'); return q ? Number(q.textContent.trim()) : null; })()`);
}

/** A counter sale on the order view: products added, then saved on the gateway; returns the order id. */
export async function posCounterSale(cdp, products) {
  await posModule(cdp, 'caisse');
  await cdp.evaluate(`document.querySelector('[data-pos-mode="counter"]').click()`);
  for (const p of products) await posTap(cdp, p);
  return waitUntil(async () => {
    const s = await posState(cdp);
    return s.order && s.dirty === '0' && s.status ? s.order : null;
  }, 'order saved on the gateway');
}

/** Sends the ticket to preparation ("Envoyer") and waits for the gateway to record it. */
export async function posSend(cdp) {
  await cdp.evaluate(`document.querySelector('[data-pos-send]').click()`);
  await waitUntil(async () => (await posState(cdp)).status === 'submitted' && (await posState(cdp)).dirty === '0', 'sent to preparation');
}

/** Opens an order of the "Commandes" screen in its drawer. */
export async function posOpenOrder(cdp, orderId, tab = null) {
  await posModule(cdp, 'commandes');
  if (tab) await cdp.evaluate(`[...document.querySelectorAll('[data-testid="pos"] [role="tab"]')].find((b) => b.textContent.includes(${JSON.stringify(tab)}))?.click()`);
  await waitUntil(() => cdp.evaluate(`!!document.querySelector('[data-odrow="${orderId}"]')`), `order ${orderId} listed`);
  await cdp.evaluate(`document.querySelector('[data-odrow="${orderId}"]').click()`);
}
