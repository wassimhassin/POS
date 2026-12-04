// End-to-end (Phase 2.4D, doc 25): kitchen, bar and counter preparation with a real gateway, a real POS desktop, two
// fake LAN ticket printers (raw TCP, like an Epson on port 9100) and the kitchen display in a real browser (Edge, headless).
//
//   Printers configured in the approved "Paramètres › Imprimantes" screen (form, test page) → KDS paired with a one-time
//   code (HttpOnly cookie) → an order with a line note sent from the till: one ticket per station, printed once, shown on
//   the KDS → statuses À préparer → En préparation → Prêt (KDS) and Servi (till), live both ways → duplicate and
//   concurrent sends never duplicate tickets → a failing bar printer raises an alert, retried and reprinted under control
//   → the gateway restarts with a job still pending: nothing is lost, the KDS
//   reconnects by itself → a revoked display loses access. Then the KDS layout is checked at the required sizes, on a
//   tablet, in both themes.
//
// Corrections and cancellations need the branch staff (manager PIN): see tests/e2e/prep-corrections.mjs.
//
// Usage: node tests/e2e/kds.mjs   (E2E_SHOTS=<dir> writes page-only screenshots of the KDS)

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
process.removeAllListeners('warning');
const { DatabaseSync } = await import('node:sqlite');
import {
  assert,
  assertEqual,
  bridge,
  Cdp,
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
  randomPort,
  runTest,
  sleep,
  waitForTcp,
  waitUntil,
} from './lib.mjs';

const posExe = desktopExe('Debug', process.argv[2]);
const gwExe = gatewayExe('Debug');
const gwPort = 7600 + Math.floor(Math.random() * 300);
const posPort = randomPort();
const edgePort = posPort + 700;
const shotDir = process.env.E2E_SHOTS ?? null;
const EDGE = [
  path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find((p) => existsSync(p));

const $ = (cdp, js) => cdp.evaluate(js);
const click = (cdp, selector) => $(cdp, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('missing ' + ${JSON.stringify(selector)}); e.click(); })()`);
const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
const clickText = (cdp, scope, text) =>
  $(cdp, `(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) throw new Error('missing ' + ${JSON.stringify(text)}); b.click(); })()`);
const typeInto = (cdp, selector, value) =>
  $(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing ' + ${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
async function ok(cdp, type, payload) {
  const res = await bridge(cdp, type, payload);
  if (!res.ok) throw new Error(`${type}: ${res.error.code} ${res.error.message}`);
  return res.result;
}

/** A network ticket printer: accepts raw ESC/POS over TCP and keeps every ticket it received. */
function fakePrinter() {
  const tickets = [];
  let server = null;
  const p = {
    port: 0,
    tickets,
    text: () => tickets.map((b) => b.toString('latin1')).join('\n'),
    async start(port = 0) {
      server = net.createServer((sock) => {
        const parts = [];
        sock.on('data', (d) => parts.push(d));
        sock.on('end', () => parts.length && tickets.push(Buffer.concat(parts))); // health probes connect and close
        sock.on('error', () => undefined);
      });
      await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
      p.port = server.address().port;
    },
    async stop() {
      if (!server) return;
      await new Promise((resolve) => server.close(resolve));
      server = null;
    },
  };
  return p;
}

/** Layout problems of the KDS page: horizontal scroll, controls outside the window, clipped button text. */
const KDS_PROBLEMS = `(() => {
  const out = [];
  const W = innerWidth, H = innerHeight;
  if (document.documentElement.scrollWidth > W + 1) out.push('page scrolls horizontally: ' + document.documentElement.scrollWidth);
  for (const b of document.querySelectorAll('button, input, [role="tab"]')) {
    const r = b.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    let sc = b.parentElement; while (sc && sc !== document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    const box = sc && sc !== document.body ? sc.getBoundingClientRect() : null;
    if (box && (r.bottom < box.top || r.top > box.bottom)) continue; // scrolled away
    const label = (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 30);
    if (r.left < -1 || r.right > W + 1 || (!box && (r.top < -1 || r.bottom > H + 1))) out.push('outside: ' + label);
    if (b.tagName === 'BUTTON' && b.scrollWidth > b.clientWidth + 2) out.push('clipped: ' + label);
    if (r.height < 44 && b.tagName === 'BUTTON') out.push('touch target under 44 px: ' + label);
  }
  return [...new Set(out)].slice(0, 8);
})()`;

await runTest('kds', async (session) => {
  assert(EDGE, 'Microsoft Edge installed (headless browser for the KDS)');
  const gwDir = path.join(session.dataDir, 'gateway');
  if (shotDir) mkdirSync(shotDir, { recursive: true });
  const kitchen = fakePrinter();
  const bar = fakePrinter();
  await kitchen.start();
  await bar.start();
  const barPort = bar.port;
  await bar.stop(); // the bar printer is off: its tickets must raise an alert, not get lost

  let gateway;
  const startGateway = async () => {
    gateway = spawn(gwExe, ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`], { stdio: 'ignore' });
    session.spawned.push(gateway);
    await waitForTcp(gwPort, 'gateway listening');
  };
  const stopGateway = async () => {
    const exited = new Promise((r) => gateway.once('exit', r));
    gateway.kill();
    await exited;
  };
  const rows = (sql, ...params) => {
    const conn = new DatabaseSync(path.join(gwDir, 'gateway.db'), { readOnly: true });
    try {
      return conn.prepare(sql).all(...params);
    } finally {
      conn.close();
    }
  };
  const row = (sql, ...params) => rows(sql, ...params)[0];
  let edge;
  let kds;

  try {
    gatewayCli(gwExe, gwDir, 'init', '--branch-id', crypto.randomUUID(), '--branch-name', 'Dar Yasmine');
    await startGateway();
    const pos = await session.launch(posExe, posPort);
    const out = gatewayCli(gwExe, gwDir, 'enroll', '--name', 'Caisse 01');
    await click(pos.cdp, '[data-testid="gateway-status"]');
    await fill(pos.cdp, 'gw-url', `https://127.0.0.1:${gwPort}`);
    await fill(pos.cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(out)[1]);
    await fill(pos.cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(out)[1]);
    await click(pos.cdp, '[data-testid="gw-enroll"]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state === 'connected'`), 'POS connected');

    // --- 1. Printers configured in "Paramètres › Imprimantes" (the approved form), then a test page ---
    const addPrinter = async (name, dest, port) => {
      await click(pos.cdp, '[data-prnew]');
      await waitUntil(() => exists(pos.cdp, '[data-prsec="name"] input'), 'printer sheet open');
      await sleep(450);
      await typeInto(pos.cdp, 'input[aria-label="Nom de l’imprimante"]', name);
      await clickText(pos.cdp, '[data-pfdest] button', dest);
      await typeInto(pos.cdp, 'input[aria-label="Adresse IP"]', '127.0.0.1');
      await typeInto(pos.cdp, 'input[aria-label="Port"]', String(port));
      await click(pos.cdp, '[data-prsave]');
      await waitUntil(() => row('SELECT id FROM printers WHERE name = ? AND archived_at IS NULL', name), `gateway: printer ${name} saved`);
      await waitUntil(async () => !(await $(pos.cdp, `getComputedStyle(document.querySelector('[data-prfoot]').closest('[role="dialog"]').parentElement).visibility === 'visible'`)), 'printer sheet closed');
    };
    await posModule(pos.cdp, 'params');
    await waitUntil(() => exists(pos.cdp, '[data-prnew]'), 'Paramètres › Imprimantes');
    // The form refuses what the gateway would refuse (design validation): no destination, bad address.
    await click(pos.cdp, '[data-prnew]');
    await sleep(450);
    await click(pos.cdp, '[data-prsave]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-prsec="dest"]').textContent.includes('Choisissez au moins une destination')`), 'form: destination required');
    await $(pos.cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(400);
    await addPrinter('Cuisine', 'Cuisine', kitchen.port);
    await addPrinter('Bar', 'Bar', barPort);
    const kitchenId = row(`SELECT id FROM printers WHERE name = 'Cuisine'`).id;
    await waitUntil(() => exists(pos.cdp, `[data-prtest="${kitchenId}"]`), 'printer row listed');
    await click(pos.cdp, `[data-prtest="${kitchenId}"]`);
    await waitUntil(() => kitchen.tickets.length === 1, 'kitchen printer: test page received over TCP');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-prrow="${kitchenId}"]').textContent.includes('Connectée')`), 'kitchen printer shown as connected');

    // --- 2. The kitchen display, paired with a one-time code, in a real browser ---
    const pair = gatewayCli(gwExe, gwDir, 'kds-pair', '--name', 'Passe cuisine', '--stations', 'kitchen,bar');
    const code = /Code d'appairage : (\S+)/.exec(pair)[1];
    edge = spawn(EDGE, [`--remote-debugging-port=${edgePort}`, `--user-data-dir=${path.join(session.dataDir, 'edge')}`, '--headless=new', '--no-first-run',
      '--no-default-browser-check', '--ignore-certificate-errors', '--window-size=1366,768', 'about:blank'], { stdio: 'ignore' });
    session.spawned.push(edge);
    const target = await waitUntil(async () => {
      const list = await (await fetch(`http://127.0.0.1:${edgePort}/json/list`)).json();
      return list.find((t) => t.type === 'page');
    }, 'Edge page target');
    kds = await Cdp.connect(target.webSocketDebuggerUrl);
    await kds.send('Page.navigate', { url: `https://127.0.0.1:${gwPort}/kds/` });
    await waitUntil(() => exists(kds, '[data-testid="kds-code"]'), 'KDS: pairing screen');
    await typeInto(kds, '[data-testid="kds-code"]', 'AAAA-BBBB');
    await click(kds, '[data-testid="kds-pair-submit"]');
    await waitUntil(() => $(kds, `document.querySelector('[data-testid="kds-pair"]').textContent.includes('invalide') || document.querySelector('[data-testid="kds-pair"]').textContent.includes('expiré')`), 'KDS: a wrong code is refused');
    await typeInto(kds, '[data-testid="kds-code"]', code);
    await click(kds, '[data-testid="kds-pair-submit"]');
    await waitUntil(() => $(kds, `document.querySelector('[data-testid="kds"]').dataset.paired === '1'`), 'KDS: paired');
    assert(!(await $(kds, 'document.cookie')).includes('pos_kds'), 'device cookie not readable by scripts (HttpOnly)');
    const again = await $(kds, `fetch('/kds/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-KDS-Request': '1' }, body: JSON.stringify({ code: ${JSON.stringify(code)} }) }).then((r) => r.status)`);
    assert(again >= 400, `a pairing code works once (${again})`);
    const csrf = await $(kds, `fetch('/kds/api/logout', { method: 'POST' }).then((r) => r.status)`);
    assertEqual(csrf, 403, 'a change without the KDS header is refused (CSRF)');

    // --- 3. An order with a note: one ticket per station, printed once, on the KDS ---
    const orderId = await posCounterSale(pos.cdp, ['p-pizza', 'p-pizza', 'p-espresso']);
    await click(pos.cdp, '[data-card="p-pizza"]');
    await sleep(250);
    await click(pos.cdp, '[data-ledit="p-pizza"]');
    await waitUntil(() => exists(pos.cdp, '[data-shok]'), 'customize sheet open');
    await sleep(420);
    await clickText(pos.cdp, '[role="dialog"] button[aria-pressed]', 'Sans oignon');
    await typeInto(pos.cdp, 'input[aria-label="Autre instruction"]', 'bien cuite');
    await click(pos.cdp, '[data-shok]');
    await waitUntil(() => row(`SELECT note FROM shared_order_lines WHERE order_id = ? AND product_id = 'p-pizza'`, orderId)?.note === 'Sans oignon, bien cuite', 'gateway: line note saved');
    await waitUntil(async () => (await posState(pos.cdp)).dirty === '0', 'ticket saved');
    await posSend(pos.cdp);
    const tickets = rows(`SELECT station_id AS s, kind, status FROM prep_tickets WHERE order_id = ? ORDER BY station_id`, orderId);
    assertEqual(tickets, [{ s: 'bar', kind: 'order', status: 'todo' }, { s: 'kitchen', kind: 'order', status: 'todo' }], 'gateway: one ticket per station');
    await waitUntil(() => kitchen.tickets.length === 2, 'kitchen printer: preparation ticket printed');
    const kt = kitchen.tickets[1].toString('latin1');
    assert(kt.includes('Sans oignon, bien cuite') && /2\s*x/.test(kt.replace(/\s+/g, ' ')), 'kitchen ticket: quantity and note');
    assert(!kt.includes('Caf'), 'kitchen ticket: only kitchen items');
    await waitUntil(() => $(kds, `document.querySelectorAll('[data-ticket][data-kind="order"]').length === 2`), 'KDS: both station tickets shown live');
    assert(await $(kds, `document.querySelector('[data-ticket][data-station="kitchen"]').textContent.includes('« Sans oignon, bien cuite »')`), 'KDS: note shown');

    // --- 4. Statuses: KDS À préparer → En préparation → Prêt; the till sees it live and marks the order served ---
    const kCard = `[data-ticket][data-station="kitchen"]`;
    await click(kds, `${kCard} [data-action="preparing"]`);
    await waitUntil(() => $(kds, `document.querySelector('${kCard}').dataset.status === 'preparing'`), 'KDS: en préparation');
    await click(kds, `${kCard} [data-action="ready"]`);
    await waitUntil(() => row(`SELECT status FROM prep_tickets WHERE order_id = ? AND station_id = 'kitchen'`, orderId).status === 'ready', 'gateway: kitchen ready');
    await waitUntil(async () => ((await ok(pos.cdp, 'gateway.state', {})).orders.find((o) => o.id === orderId)?.prep ?? []).some((p) => p.stationId === 'kitchen' && p.status === 'ready'), 'till: prep state pushed live');
    const bCard = `[data-ticket][data-station="bar"]`;
    await click(kds, `${bCard} [data-action="preparing"]`);
    await waitUntil(() => $(kds, `document.querySelector('${bCard}')?.dataset.status === 'preparing'`), 'KDS: bar en préparation');
    await click(kds, `${bCard} [data-action="ready"]`);
    await posOpenOrder(pos.cdp, orderId, 'En préparation');
    await waitUntil(() => $(pos.cdp, `[...document.querySelectorAll('[data-testid="pos"] [role="dialog"] button')].some((b) => b.textContent.includes('Marquer servie'))`), 'till: order drawer offers "Marquer servie"');
    await $(pos.cdp, `[...document.querySelectorAll('[data-testid="pos"] [role="dialog"] button')].find((b) => b.textContent.includes('Marquer servie')).click()`);
    await waitUntil(() => rows(`SELECT status FROM prep_tickets WHERE order_id = ?`, orderId).every((t) => t.status === 'served'), 'gateway: order served at every station');
    await waitUntil(() => $(kds, `document.querySelectorAll('[data-ticket][data-kind="order"]').length === 0`), 'KDS: served tickets leave the active lane');
    assert(row(`SELECT COUNT(*) AS n FROM prep_events WHERE ticket_id IN (SELECT id FROM prep_tickets WHERE order_id = ?) AND actor_kind = 'kds'`, orderId).n >= 4, 'history: KDS steps attributed to the display');

    // --- 5. Duplicate and concurrent requests never duplicate tickets ---
    const cur = (await ok(pos.cdp, 'gateway.state', {})).orders.find((o) => o.id === orderId);
    const opId = crypto.randomUUID();
    const send = (id) => bridge(pos.cdp, 'order.save', { operationId: id, orderId, expectedVersion: cur.version, mode: 'counter', tableId: null, covers: null, customerName: null,
      lines: [{ productId: 'p-pizza', quantity: 3, note: 'Sans oignon, bien cuite' }, { productId: 'p-espresso', quantity: 1 }], send: true });
    const [r1, r2, r3] = await Promise.all([send(opId), send(opId), send(crypto.randomUUID())]);
    assert(r1.ok && r2.ok, 'same operation twice: both answered');
    assert(r2.result.replayed || r1.result.replayed, 'the duplicate is a replay');
    assert(!r3.ok || r3.result.replayed, `a concurrent send on the same version is refused (${r3.error?.code ?? 'ok'})`);
    assertEqual(row(`SELECT COUNT(*) AS n FROM prep_tickets WHERE order_id = ? AND round = 2`, orderId).n, 1, 'one round-2 ticket (kitchen only: the only new item)');
    await waitUntil(() => kitchen.tickets.length === 3, 'kitchen printer: the new round, once');
    await sleep(800);
    assertEqual(kitchen.tickets.length, 3, 'no duplicate kitchen ticket');
    assert(kitchen.tickets[2].toString('latin1').includes('suite 2'), 'second round marked "suite 2"');

    // A correction (units already sent) needs the branch staff: refused without it (gateway rule).
    const latest = (await ok(pos.cdp, 'gateway.state', {})).orders.find((o) => o.id === orderId);
    const corr = await bridge(pos.cdp, 'order.save', { operationId: crypto.randomUUID(), orderId, expectedVersion: latest.version, mode: 'counter', tableId: null, covers: null, customerName: null,
      lines: [{ productId: 'p-pizza', quantity: 2, note: 'Sans oignon, bien cuite' }, { productId: 'p-espresso', quantity: 1 }], send: true });
    assertEqual(corr.error?.code, 'staff_required', 'correction without staff configured refused');

    // --- 6. The bar printer is off: alert on the till, retried, then a controlled reprint once it is back ---
    const alertOf = async () => (await ok(pos.cdp, 'printers.registry', {})).alerts.find((a) => a.stationId === 'bar');
    const alert = await waitUntil(alertOf, 'gateway: bar print alert', 60_000);
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="gateway-status"]').textContent.includes('à vérifier')`), 'till: network indicator shows the alert');
    await click(pos.cdp, '[data-testid="gateway-status"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="print-alert"]'), 'till: alert listed with its actions');
    await bar.start(barPort);
    await click(pos.cdp, '[data-testid="alert-retry"]');
    await waitUntil(() => bar.tickets.length >= 1, 'bar printer back: the ticket comes out after "Réessayer"', 60_000);
    const barTicket = bar.tickets[0].toString('latin1');
    assert(barTicket.includes('Caf'), 'bar ticket: the espresso');
    await waitUntil(async () => !(await alertOf()), 'alert cleared once printed');
    const reprintOp = crypto.randomUUID();
    const reprint = await bridge(pos.cdp, 'print.alert', { operationId: reprintOp, jobId: alert.jobId, action: 'reprint', confirmDuplicate: true });
    assert(reprint.ok, `controlled reprint accepted (${reprint.error?.code ?? 'ok'})`);
    await waitUntil(() => bar.tickets.length >= 2, 'reprint printed');
    assert(bar.tickets[1].toString('latin1').includes('REIMPRESSION'), 'reprint marked RÉIMPRESSION');
    const twice = await bridge(pos.cdp, 'print.alert', { operationId: reprintOp, jobId: alert.jobId, action: 'reprint', confirmDuplicate: true });
    assert(twice.ok, 'the same reprint request repeated (double tap, network retry) is answered');
    await sleep(1500);
    assertEqual(bar.tickets.length, 2, 'a repeated reprint request prints nothing more');
    await click(pos.cdp, '[data-testid="print-panel-close"]');

    // --- 7. Restart recovery: a job pending when the gateway stops is printed after the restart; the KDS reconnects ---
    await kitchen.stop();
    const o2 = await posCounterSale(pos.cdp, ['p-pizza']);
    await posSend(pos.cdp);
    await waitUntil(() => row(`SELECT COUNT(*) AS n FROM print_jobs WHERE order_id = ? AND status IN ('queued', 'failed')`, o2)?.n >= 1, 'gateway: kitchen job pending (printer off)');
    const printedBefore = kitchen.tickets.length;
    await stopGateway();
    await waitUntil(() => $(kds, `document.querySelector('[data-testid="kds-live"]').textContent.includes('Reconnexion')`), 'KDS: shows the lost connection');
    await kitchen.start(kitchen.port);
    await startGateway();
    await waitUntil(() => $(kds, `document.querySelector('[data-testid="kds-live"]').textContent.includes('En direct')`), 'KDS: reconnects by itself', 60_000);
    await waitUntil(() => $(kds, `[...document.querySelectorAll('[data-ticket][data-kind="order"]')].some((e) => e.dataset.station === 'kitchen')`), 'KDS: the pending order is still there');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state === 'connected'`), 'POS reconnected');
    // The job survived the restart: printed by the worker, or listed as an alert and retried from the till.
    let retried = false;
    await waitUntil(async () => {
      if (kitchen.tickets.length > printedBefore) return true;
      const al = (await ok(pos.cdp, 'printers.registry', {})).alerts.find((a) => a.stationId === 'kitchen' && a.status === 'failed');
      if (al && !retried) {
        retried = true;
        await ok(pos.cdp, 'print.alert', { operationId: crypto.randomUUID(), jobId: al.jobId, action: 'retry', confirmDuplicate: false });
      }
      return false;
    }, 'pending kitchen ticket printed after the restart', 90_000);
    assert(kitchen.tickets.at(-1).toString('latin1').includes('Pizza'), 'the recovered ticket is the pending order', JSON.stringify(kitchen.tickets.slice(printedBefore).map((b) => b.toString('latin1').replace(/[^ -~]/g, '.'))));
    assertEqual(row(`SELECT COUNT(*) AS n FROM prep_tickets WHERE order_id = ?1 AND round = (SELECT MAX(round) FROM prep_tickets WHERE order_id = ?1)`, o2).n, 1, 'one ticket for the pending round (no duplicate after restart)');
    await sleep(1500);
    assertEqual(kitchen.tickets.length, printedBefore + 1, 'printed once after the restart');

    // --- 8. Layout: required sizes, a tablet in both orientations, both themes ---
    const sizes = [[1024, 768], [1280, 800], [1366, 768], [1440, 900], [1920, 1080], [768, 1024], [1180, 820]];
    for (const theme of ['light', 'dark']) {
      if ((await $(kds, `document.documentElement.dataset.posTheme ?? 'light'`)) !== theme) await click(kds, 'button[aria-label^="Passer au thème"]');
      await sleep(300);
      for (const [width, height] of sizes) {
        await kds.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 1000 });
        for (const lane of ['active', 'done']) {
          await $(kds, `document.querySelector('[data-testid="kds-lanes"] [data-value="${lane}"]').click()`);
          await sleep(450);
          if (shotDir) {
            const { data } = await kds.send('Page.captureScreenshot', { format: 'png' }); // the page only
            writeFileSync(path.join(shotDir, `kds-${lane}-${width}x${height}-${theme}.png`), Buffer.from(data, 'base64'));
          }
          assertEqual(await $(kds, KDS_PROBLEMS), [], `KDS ${lane} @ ${width}×${height} ${theme}: no overflow, clipped or small control`);
        }
      }
    }
    await kds.send('Emulation.clearDeviceMetricsOverride');

    // --- 9. A revoked display loses access at once ---
    const device = /^(\S+)\s+actif/m.exec(gatewayCli(gwExe, gwDir, 'kds-list'))[1];
    gatewayCli(gwExe, gwDir, 'kds-revoke', '--device', device);
    await waitUntil(() => $(kds, `document.querySelector('[data-testid="kds"]').dataset.paired === '0'`), 'KDS: back to pairing after revocation', 45_000);

    await session.stop(pos, { force: false });
    log('kitchen display check done');
  } finally {
    kds?.close();
    await kitchen.stop();
    await bar.stop();
  }
});
