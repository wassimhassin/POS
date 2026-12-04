// Responsive and visual check of the approved POS screens (Phase 2.4C, doc 24; CLAUDE.md "Responsive requirements").
//
// One POS + one gateway with a seeded floor plan and orders. For each required resolution and both themes, each screen
// (main menu, order view, quick plan, Tables & Salle with a table drawer, floor edit mode, Commandes with an order drawer;
// Phase 2.4D: Paramètres › Imprimantes, the printer sheet and the customize sheet)
// is checked for horizontal scrolling, controls outside the window and clipped button text. With E2E_SHOTS=<dir>, page
// screenshots (CDP, the application page only) are written for comparison with `scripts/design-preview.mjs shoot`.
//
// Usage: node tests/e2e/pos-visual.mjs

import { mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  assertEqual,
  bridge,
  desktopExe,
  fill,
  gatewayCli,
  gatewayExe,
  log,
  posModule,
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
const port = randomPort();
const shotDir = process.env.E2E_SHOTS ?? null;
const SIZES = [
  [1024, 768],
  [1280, 800],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
];

const $ = (cdp, js) => cdp.evaluate(js);
const click = (cdp, selector) => $(cdp, `document.querySelector(${JSON.stringify(selector)})?.click()`);
async function ok(cdp, type, payload) {
  const res = await bridge(cdp, type, payload);
  if (!res.ok) throw new Error(`${type}: ${res.error.code} ${res.error.message}`);
  return res.result;
}

/** Problems of the visible POS screen: horizontal scroll, controls outside the window, clipped button text. */
const PROBLEMS = `(() => {
  const out = [];
  const W = innerWidth, H = innerHeight;
  if (document.documentElement.scrollWidth > W + 1) out.push('page scrolls horizontally: ' + document.documentElement.scrollWidth);
  const root = document.querySelector('[data-testid="pos"]');
  const shown = (el) => { for (let e = el; e && e !== root; e = e.parentElement) { const s = getComputedStyle(e); if (s.visibility === 'hidden' || Number(s.opacity) < 0.05 || s.display === 'none' || s.pointerEvents === 'none' && e !== el) return false; } return el.getClientRects().length > 0; };
  for (const b of [...root.querySelectorAll('button, [role="button"], input')].filter(shown)) {
    const r = b.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    let sc = b.parentElement; while (sc && sc !== root && !/(auto|scroll|hidden)/.test(getComputedStyle(sc).overflowY + getComputedStyle(sc).overflowX)) sc = sc.parentElement;
    const clipBox = sc && sc !== root ? sc.getBoundingClientRect() : null;
    if (clipBox && (r.bottom < clipBox.top || r.top > clipBox.bottom || r.right < clipBox.left || r.left > clipBox.right)) continue; // scrolled or masked away
    const label = (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 30);
    if (r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1) {
      if (!clipBox || !/(auto|scroll)/.test(getComputedStyle(sc).overflowY + getComputedStyle(sc).overflowX)) out.push('outside: ' + label + ' ' + JSON.stringify([Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]));
    }
    // a control running past the edge of the panel that holds it (drawer, sheet, card)
    const panel = b.parentElement?.parentElement;
    if (panel && panel !== root && r.right > panel.getBoundingClientRect().right + 1 && getComputedStyle(panel).overflowX !== 'visible') out.push('past its panel: ' + label);
    if (b.tagName === 'BUTTON' && b.scrollWidth > b.clientWidth + 2 && getComputedStyle(b).overflow !== 'visible') out.push('clipped: ' + label);
  }
  return [...new Set(out)].slice(0, 8);
})()`;

await runTest('pos-visual', async (session) => {
  const gwDir = path.join(session.dataDir, 'gateway');
  if (shotDir) mkdirSync(shotDir, { recursive: true });
  gatewayCli(gwExe, gwDir, 'init', '--branch-id', crypto.randomUUID(), '--branch-name', 'Dar Yasmine');
  const gateway = spawn(gwExe, ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`], { stdio: 'ignore' });
  session.spawned.push(gateway);
  await waitForTcp(gwPort, 'gateway listening');
  const pos = await session.launch(posExe, port);
  const out = gatewayCli(gwExe, gwDir, 'enroll', '--name', 'Caisse 02');
  await click(pos.cdp, '[data-testid="gateway-status"]');
  await fill(pos.cdp, 'gw-url', `https://127.0.0.1:${gwPort}`);
  await fill(pos.cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(out)[1]);
  await fill(pos.cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(out)[1]);
  await click(pos.cdp, '[data-testid="gw-enroll"]');
  await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state === 'connected'`), 'connected');

  // --- Seed: two rooms, eight tables; orders on three of them (one sent, one with the bill requested), a takeaway ---
  const T = (id, n, spaceId, shape, x, y, w, h, capacity) => ({ id, number: n, spaceId, shape, x, y, w, h, capacity });
  await ok(pos.cdp, 'floor.save', {
    operationId: crypto.randomUUID(),
    expectedRevision: (await ok(pos.cdp, 'floor.get', {})).revision,
    spaces: [{ id: 'salle', name: 'Salle' }, { id: 'terrasse', name: 'Terrasse' }],
    tables: [
      T('t1', 1, 'salle', 'round', 80, 80, 84, 84, 2), T('t2', 2, 'salle', 'round', 240, 80, 84, 84, 2), T('t3', 3, 'salle', 'square', 400, 60, 100, 100, 4),
      T('t4', 4, 'salle', 'square', 580, 60, 100, 100, 4), T('t5', 5, 'salle', 'rect', 80, 300, 184, 96, 6), T('t6', 6, 'salle', 'rect', 360, 300, 184, 96, 6),
      T('t7', 7, 'terrasse', 'round', 100, 100, 84, 84, 2), T('t8', 8, 'terrasse', 'square', 300, 100, 100, 100, 4),
    ],
    approvalToken: null,
  });
  const save = (tableId, lines, send, mode = 'dine_in', customerName = null) =>
    ok(pos.cdp, 'order.save', { operationId: crypto.randomUUID(), orderId: null, expectedVersion: null, mode, tableId, covers: mode === 'dine_in' ? 3 : null, customerName, lines, send });
  const o1 = await save('t1', [{ productId: 'p-espresso', quantity: 2 }, { productId: 'p-pizza', quantity: 1 }], true);
  const o3 = await save('t3', [{ productId: 'p-croissant', quantity: 3 }], true);
  await ok(pos.cdp, 'order.bill', { operationId: crypto.randomUUID(), orderId: o3.order.id, expectedVersion: o3.order.version, requested: true });
  await save('t5', [{ productId: 'p-pizza', quantity: 2 }], false);
  await save(null, [{ productId: 'p-croissant', quantity: 1 }], false, 'takeaway', 'Leila');
  // Phase 2.4D: a printer registry (a LAN printer nobody listens on: "Injoignable" after a test; a USB one).
  const printer = (name, connection, address, port, destinations) =>
    ok(pos.cdp, 'printers.save', { operationId: crypto.randomUUID(), printerId: null, expectedVersion: null, name, model: 'Epson TM-T20III', connection, address, port, destinations, enabled: true, paperWidthMm: 80, copies: 1, cut: true, approvalToken: null });
  const lan = await printer('Cuisine', 'lan', '127.0.0.1', 9, ['kitchen']);
  await printer('Bar & comptoir', 'usb', 'USB001', null, ['bar', 'counter', 'ticket']);
  await ok(pos.cdp, 'printers.test', { printerId: lan.id }).catch(() => undefined);

  // The till's own ticket: resume table 1 from the floor.
  await posModule(pos.cdp, 'tables');
  await click(pos.cdp, '[data-ft="t1"]');
  await waitUntil(() => $(pos.cdp, `!!document.querySelector('[data-flpri]')`), 'drawer');
  await click(pos.cdp, '[data-flpri]');
  await waitUntil(async () => (await posState(pos.cdp)).order === o1.order.id, 'table 1 on the till');

  const screens = [
    ['menu', async () => posModule(pos.cdp, 'caisse').then(() => $(pos.cdp, `document.querySelector('[data-testid="pos"] button[aria-label$="menu principal"]').click()`))],
    ['order', async () => posModule(pos.cdp, 'caisse')],
    ['quick-plan', async () => (await posModule(pos.cdp, 'caisse'), click(pos.cdp, '[data-ctx]'))],
    ['search', async () => (await posModule(pos.cdp, 'caisse'), click(pos.cdp, 'button[aria-label="Rechercher un produit"]'))],
    ['floor', async () => (await posModule(pos.cdp, 'tables'), click(pos.cdp, '[data-ft="t3"]'))],
    ['floor-edit', async () => (await posModule(pos.cdp, 'tables'), click(pos.cdp, '[data-fledit]'), sleep(300), click(pos.cdp, '[data-ft="t5"]'))],
    ['settings', async () => posModule(pos.cdp, 'params')],
    ['printer-sheet', async () => (await posModule(pos.cdp, 'params'), waitUntil(() => $(pos.cdp, `!!document.querySelector('[data-prrow]')`), 'printer rows'), click(pos.cdp, '[data-prrow]'))],
    ['customize-sheet', async () => {
      await posModule(pos.cdp, 'caisse');
      await click(pos.cdp, '[data-card="p-pizza"]');
      await sleep(250);
      await click(pos.cdp, '[data-ledit="p-pizza"]');
    }],
    ['orders', async () => {
      await posModule(pos.cdp, 'commandes');
      await $(pos.cdp, `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.startsWith('En préparation')).click()`);
      await waitUntil(() => $(pos.cdp, `!!document.querySelector('[data-odrow="${o1.order.id}"]')`), 'sent order listed under preparation');
      await click(pos.cdp, `[data-odrow="${o1.order.id}"]`);
      await waitUntil(() => $(pos.cdp, `!!document.querySelector('[data-odpri]')`), 'order drawer');
    }],
  ];
  const reset = async () => {
    await $(pos.cdp, `(() => { const k = (key) => window.dispatchEvent(new KeyboardEvent('keydown', { key })); for (let i = 0; i < 4; i++) k('Escape'); })()`);
    await sleep(200);
    // Leave the floor editor (discarding the untouched draft) and close the search keyboard.
    await click(pos.cdp, '[data-flsvc]');
  };

  for (const theme of ['light', 'dark']) {
    const current = await $(pos.cdp, `document.querySelector('button[aria-label^="Passer en mode"]').getAttribute('aria-label') === 'Passer en mode sombre' ? 'light' : 'dark'`);
    if (current !== theme) await click(pos.cdp, 'button[aria-label^="Passer en mode"]');
    await sleep(300);
    for (const [width, height] of SIZES) {
      await pos.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      for (const [name, open] of screens) {
        await reset();
        await open();
        await sleep(650); // transitions (≤ 460 ms in the design)
        const problems = await $(pos.cdp, PROBLEMS);
        if (shotDir) {
          const { data } = await pos.cdp.send('Page.captureScreenshot', { format: 'png' }); // the page only
          writeFileSync(path.join(shotDir, `${name}-${width}x${height}-${theme}.png`), Buffer.from(data, 'base64'));
        }
        assertEqual(problems, [], `${name} @ ${width}×${height} ${theme}: no overflow, clipped or off-screen control`);
      }
    }
  }
  await pos.cdp.send('Emulation.clearDeviceMetricsOverride');
  await session.stop(pos, { force: false });
  log('visual check done');
});
