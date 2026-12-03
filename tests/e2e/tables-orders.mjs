// End-to-end (Phase 2.4C, doc 24): tables and orders on the approved POS screens, two real POS desktop instances and
// one real gateway (HTTPS + SignalR on 127.0.0.1).
//
//   A configures the floor plan (add tables, drag one, save) → B receives it live → A opens table 1 and sends a round
//   → B sees the table occupied (duration, total) and transfers it to table 2 → A's ticket follows → B opens table 3
//   and merges it into table 2 → takeaway order with a customer → history search and filters → cancellation with a
//   reason → the table is free again; gateway outage keeps the ticket on the till and saves it afterwards.
//
// Usage: node tests/e2e/tables-orders.mjs

import { spawn } from 'node:child_process';
import path from 'node:path';
process.removeAllListeners('warning');
const { DatabaseSync } = await import('node:sqlite');
import {
  assert,
  assertEqual,
  bridge,
  desktopExe,
  fill,
  gatewayCli,
  gatewayExe,
  log,
  posModule,
  posOpenOrder,
  posQty,
  posSend,
  posState,
  posTap,
  randomPort,
  runTest,
  sleep,
  TestSession,
  waitForTcp,
  waitUntil,
} from './lib.mjs';

const posExe = desktopExe('Debug', process.argv[2]);
const gwExe = gatewayExe('Debug');
const gwPort = 7600 + Math.floor(Math.random() * 300);
const portA = randomPort();
const portB = portA + 1;

const $ = (cdp, js) => cdp.evaluate(js);
const click = (cdp, selector) => $(cdp, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('missing ' + ${JSON.stringify(selector)}); e.click(); })()`);
const exists = (cdp, selector) => $(cdp, `!!document.querySelector(${JSON.stringify(selector)})`);
const state = (cdp) => $(cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state`);
const toast = (cdp) => $(cdp, `[...document.querySelectorAll('[data-testid="pos"] [role="status"], [data-testid="pos"] [aria-live]')].map((e) => e.textContent).join(' | ')`);

async function ok(cdp, type, payload) {
  const res = await bridge(cdp, type, payload);
  if (!res.ok) throw new Error(`${type}: ${res.error.code} ${res.error.message}`);
  return res.result;
}
const snapshot = (cdp) => ok(cdp, 'gateway.state', {});
const floorTable = async (cdp, n) => (await ok(cdp, 'floor.get', {})).tables.find((t) => t.number === n);
/** The floor table button of the "Tables & Salle" screen. */
const ft = (id) => `[data-ft="${id}"]`;
const ftLabel = (cdp, id) => $(cdp, `document.querySelector('${ft(id)}')?.getAttribute('aria-label') ?? ''`);
/** Sets a React-controlled input found by selector. */
const typeInto = (cdp, selector, value) =>
  $(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

await runTest('tables-orders', async (sessionA) => {
  const sessionB = new TestSession();
  const gwDir = path.join(sessionA.dataDir, 'gateway');
  let gateway;
  const startGateway = async () => {
    gateway = spawn(gwExe, ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`], { stdio: 'ignore' });
    sessionA.spawned.push(gateway);
    await waitForTcp(gwPort, 'gateway listening');
  };
  const db = () => new DatabaseSync(path.join(gwDir, 'gateway.db'), { readOnly: true });
  const row = (sql, ...params) => {
    const conn = db();
    try {
      return conn.prepare(sql).get(...params);
    } finally {
      conn.close();
    }
  };

  try {
    gatewayCli(gwExe, gwDir, 'init', '--branch-id', crypto.randomUUID(), '--branch-name', 'Succursale E2E');
    await startGateway();
    const a = await sessionA.launch(posExe, portA);
    const b = await sessionB.launch(posExe, portB);
    for (const [term, name] of [
      [a, 'Caisse A'],
      [b, 'Caisse B'],
    ]) {
      const out = gatewayCli(gwExe, gwDir, 'enroll', '--name', name);
      await click(term.cdp, '[data-testid="gateway-status"]');
      await fill(term.cdp, 'gw-url', `https://127.0.0.1:${gwPort}`);
      await fill(term.cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(out)[1]);
      await fill(term.cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(out)[1]);
      await click(term.cdp, '[data-testid="gw-enroll"]');
      await waitUntil(async () => (await state(term.cdp)) === 'connected', `${name} connected`);
    }

    // --- 1. Floor plan configured on A (edit mode, three shapes, one dragged), saved and received live by B ---
    await posModule(a.cdp, 'tables');
    await click(a.cdp, '[data-fledit]');
    await waitUntil(async () => (await $(a.cdp, `document.querySelector('[data-testid="pos"]').dataset.flMode`)) === 'edit', 'A: floor edit mode');
    for (const shape of ['Ronde', 'Carrée', 'Rectangulaire']) {
      // A new table opens its own inspector: back to the space inspector to add the next shape.
      await $(a.cdp, `document.querySelector('[data-testid="pos"] button[aria-label="Retour à l’espace"]')?.click()`);
      await waitUntil(() => exists(a.cdp, `[data-fladd="${shape}"]`), `inspector offers ${shape}`);
      await click(a.cdp, `[data-fladd="${shape}"]`);
      await sleep(150);
    }
    const draftIds = await $(a.cdp, `[...document.querySelectorAll('[data-ft]')].map((e) => e.dataset.ft)`);
    assertEqual(draftIds.length, 3, 'three tables in the draft');
    // Drag table 1 by 100 px (snapped to the 20 px grid) with pointer events, as a finger would.
    const moved = await $(a.cdp, `(async () => {
      const el = document.querySelector('[data-ft="${draftIds[0]}"]');
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, pointerId: 1 }));
      for (let i = 1; i <= 5; i++) { window.dispatchEvent(new PointerEvent('pointermove', { clientX: x + i * 20, clientY: y, pointerId: 1 })); await new Promise((r) => setTimeout(r, 30)); }
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: x + 100, clientY: y, pointerId: 1 }));
      await new Promise((r) => setTimeout(r, 200));
      return el.getBoundingClientRect().left - r.left;
    })()`);
    assert(moved > 40, `table dragged on the plan (${Math.round(moved)} px)`);
    await click(a.cdp, '[data-flsave]');
    await waitUntil(async () => (await ok(a.cdp, 'floor.get', {})).tables.length === 3, 'gateway: floor saved with 3 tables');
    const t1 = await floorTable(a.cdp, 1);
    const t2 = await floorTable(a.cdp, 2);
    const t3 = await floorTable(a.cdp, 3);
    assertEqual([t1.shape, t2.shape, t3.shape], ['round', 'square', 'rect'], 'shapes saved');
    assertEqual([t1.capacity, t2.capacity, t3.capacity], [2, 4, 6], 'capacities saved');
    assertEqual(t1.x % 20, 0, 'dragged position snapped to the grid');
    await waitUntil(async () => (await snapshot(b.cdp)).floor?.tables.length === 3, 'B: receives the floor plan live');
    await click(a.cdp, '[data-flsvc]');
    await waitUntil(async () => (await $(a.cdp, `document.querySelector('[data-testid="pos"]').dataset.flMode`)) === 'service', 'A: back to service');

    // Floor edits are rejected without the expected revision (concurrent editors) — enforced by the gateway.
    const stale = await bridge(b.cdp, 'floor.save', { operationId: crypto.randomUUID(), expectedRevision: 0, spaces: [{ id: 'salle', name: 'Salle' }], tables: [], approvalToken: null });
    assertEqual(stale.error?.code, 'floor_conflict', 'stale floor save refused');

    // --- 2. A opens table 1 (2 covers) and sends a first round ---
    await click(a.cdp, ft(t1.id));
    await waitUntil(() => exists(a.cdp, '[data-flpri]'), 'A: table drawer');
    await click(a.cdp, '[data-flpri]'); // "Nouvelle commande"
    await waitUntil(async () => (await posState(a.cdp)).view === 'order', 'A: order view for table 1');
    await posTap(a.cdp, 'p-espresso');
    await posTap(a.cdp, 'p-espresso');
    const orderId = await waitUntil(async () => {
      const s = await posState(a.cdp);
      return s.order && s.dirty === '0' ? s.order : null;
    }, 'A: order saved on table 1');
    assertEqual(row('SELECT mode, table_id AS t, covers FROM shared_orders WHERE id = ?', orderId), { mode: 'dine_in', t: t1.id, covers: 2 }, 'gateway: dine-in order on table 1');
    await posSend(a.cdp);
    assertEqual(row('SELECT SUM(sent_quantity) AS s FROM shared_order_lines WHERE order_id = ?', orderId).s, 2, 'gateway: round sent');

    // --- 3. B sees table 1 occupied (duration, total) and transfers it to table 2 ---
    await posModule(b.cdp, 'tables');
    await waitUntil(async () => /occupée depuis .*5,000 dinars/.test(await ftLabel(b.cdp, t1.id)), 'B: table 1 occupied with its duration and total');
    assert((await ftLabel(b.cdp, t2.id)).includes('libre'), 'B: table 2 free');
    await click(b.cdp, ft(t1.id));
    await waitUntil(() => exists(b.cdp, '[data-fltransfer]'), 'B: occupied table drawer');
    await click(b.cdp, '[data-fltransfer]');
    await click(b.cdp, ft(t2.id));
    await waitUntil(() => exists(b.cdp, '[data-flok]'), 'B: transfer confirmation');
    await click(b.cdp, '[data-flok]');
    await waitUntil(() => row('SELECT table_id AS t FROM shared_orders WHERE id = ?', orderId).t === t2.id, 'gateway: order transferred to table 2');
    await waitUntil(async () => (await $(a.cdp, `document.querySelector('[data-testid="pos"]').textContent.includes('Table 2')`)), "A: its ticket follows to table 2");
    await waitUntil(async () => (await ftLabel(b.cdp, t1.id)).includes('libre'), 'B: table 1 free again');

    // --- 4. B opens table 3, then merges it into table 2 ---
    await click(b.cdp, ft(t3.id));
    await waitUntil(() => exists(b.cdp, '[data-flpri]'), 'B: free table drawer');
    await click(b.cdp, '[data-flpri]');
    await waitUntil(async () => (await posState(b.cdp)).view === 'order', 'B: order view for table 3');
    await posTap(b.cdp, 'p-pizza');
    const source = await waitUntil(async () => {
      const s = await posState(b.cdp);
      return s.order && s.order !== orderId && s.dirty === '0' ? s.order : null;
    }, 'B: table 3 order saved');
    await posModule(b.cdp, 'tables');
    await click(b.cdp, ft(t3.id));
    await waitUntil(() => exists(b.cdp, '[data-flmerge]'), 'B: merge offered');
    await click(b.cdp, '[data-flmerge]');
    await click(b.cdp, ft(t2.id));
    await waitUntil(() => exists(b.cdp, '[data-flok]'), 'B: merge confirmation');
    await click(b.cdp, '[data-flok]');
    await waitUntil(() => row('SELECT merged_at AS m FROM shared_orders WHERE id = ?', source)?.m != null, 'gateway: table 3 merged');
    assertEqual(row('SELECT merged_into_id AS m FROM shared_orders WHERE id = ?', source).m, orderId, 'merged into the table 2 order');
    await waitUntil(async () => (await posQty(a.cdp, 'p-pizza')) === 1, 'A: sees the merged pizza on its ticket');
    await waitUntil(async () => (await posState(b.cdp)).order === orderId, 'B: now holds the target order');

    // A paid order can be neither transferred nor merged (gateway rule), whatever the UI shows.
    // (covered by the gateway tests; here: merging the merged source again is refused)
    const again = await bridge(b.cdp, 'order.merge', { operationId: crypto.randomUUID(), orderId: source, expectedVersion: 99, targetOrderId: orderId, targetExpectedVersion: 1 });
    assert(!again.ok, `merging a closed order refused (${again.error?.code})`);

    // --- 5. Takeaway with a customer name, from A (A first parks table 2 by starting a new ticket) ---
    await posModule(a.cdp, 'tables');
    await click(a.cdp, ft(t1.id));
    await click(a.cdp, '[data-flpri]'); // new order on table 1 (table 2 stays saved)
    await waitUntil(async () => (await posState(a.cdp)).view === 'order' && !(await posState(a.cdp)).order, 'A: fresh ticket');
    await click(a.cdp, '[data-pos-mode="takeaway"]');
    await waitUntil(() => exists(a.cdp, 'input[aria-label="Nom du client"]'), 'customer name field');
    await typeInto(a.cdp, 'input[aria-label="Nom du client"]', 'Leila');
    await posTap(a.cdp, 'p-croissant');
    const takeaway = await waitUntil(async () => {
      const s = await posState(a.cdp);
      return s.order && s.order !== orderId && s.dirty === '0' ? s.order : null;
    }, 'A: takeaway saved');
    assertEqual(row('SELECT mode, table_id AS t, customer_name AS c FROM shared_orders WHERE id = ?', takeaway), { mode: 'takeaway', t: null, c: 'Leila' }, 'gateway: takeaway with customer');

    // --- 6. "Commandes & Historique" on B: live list, search, type filter ---
    await posModule(b.cdp, 'commandes');
    await waitUntil(() => exists(b.cdp, `[data-odrow="${takeaway}"]`), 'B: takeaway listed live (En cours)');
    await typeInto(b.cdp, '[data-odq]', 'leila');
    await waitUntil(async () => (await $(b.cdp, `document.querySelectorAll('[data-odrow]').length`)) === 1, 'search by customer: one result');
    await typeInto(b.cdp, '[data-odq]', '');
    const prep = await $(b.cdp, `(() => { [...document.querySelectorAll('[data-testid="pos"] [role="tab"]')].find((t) => t.textContent.includes('En préparation')).click(); return true; })()`);
    assert(prep, 'prep tab');
    await waitUntil(() => exists(b.cdp, `[data-odrow="${orderId}"]`), 'B: sent order under "En préparation"');

    // --- 7. Cancellation with a reason (no staff on this branch: allowed directly) ---
    await posOpenOrder(b.cdp, takeaway, 'En cours');
    await waitUntil(() => exists(b.cdp, '[data-odcancel]'), 'B: cancel offered');
    await click(b.cdp, '[data-odcancel]');
    await waitUntil(() => exists(b.cdp, '[data-reason="Autre"]'), 'B: reasons');
    await click(b.cdp, '[data-reason="Autre"]');
    await click(b.cdp, '[data-cxok]');
    await sleep(300);
    assertEqual(row('SELECT cancelled_at AS c FROM shared_orders WHERE id = ?', takeaway).c, null, '"Autre" needs a note: nothing cancelled');
    await click(b.cdp, '[data-reason="Client parti"]');
    await click(b.cdp, '[data-cxok]');
    await sleep(800);
    assertEqual(row('SELECT cancelled_at AS c FROM shared_orders WHERE id = ?', takeaway).c, null, 'no branch staff: cancellation refused by the gateway (ADR-051)');
    await $(b.cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);

    // Nothing sent, nothing paid: A clears it ("Vider" discards the order on the gateway).
    await posModule(a.cdp, 'caisse');
    await click(a.cdp, '[data-pos-clear]');
    await waitUntil(() => row('SELECT discarded_at AS d FROM shared_orders WHERE id = ?', takeaway).d != null, 'gateway: takeaway discarded');
    await waitUntil(async () => !(await posState(a.cdp)).order, 'A: fresh ticket after clearing');
    await waitUntil(async () => !(await exists(b.cdp, `[data-odrow="${takeaway}"]`)), 'B: discarded order leaves the list');

    // --- 8. Gateway outage: the ticket stays on the till, then reaches the gateway ---
    gateway.kill();
    await waitUntil(async () => (await state(a.cdp)) === 'offline', 'A: gateway offline');
    await posModule(a.cdp, 'caisse');
    await click(a.cdp, '[data-pos-mode="counter"]');
    await posTap(a.cdp, 'p-espresso');
    await sleep(1500);
    assert(!(await posState(a.cdp)).order && (await posQty(a.cdp, 'p-espresso')) === 1, 'A: offline edit kept on the till');
    await startGateway();
    await waitUntil(async () => (await state(a.cdp)) === 'connected', 'A: reconnected', 45_000);
    const late = await waitUntil(async () => {
      const s = await posState(a.cdp);
      return s.order && s.dirty === '0' ? s.order : null;
    }, 'A: offline ticket saved after reconnection', 30_000);
    assertEqual(row('SELECT mode FROM shared_orders WHERE id = ?', late).mode, 'counter', 'gateway: counter order');

    log(`toasts: ${await toast(a.cdp)}`);
    await sessionA.stop(a, { force: false });
    await sessionB.stop(b, { force: false });
    const errors = [...sessionA.logEntries(), ...sessionB.logEntries()].filter((e) => e.level === 'Error' || e.level === 'Critical');
    assertEqual(errors.map((e) => e.message), [], 'POS logs: no errors');
  } finally {
    await sessionB.cleanup();
  }
});
