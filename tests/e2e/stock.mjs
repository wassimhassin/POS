// End-to-end (Phase 2.4G, doc 28): stock, split into independent lightweight scenarios (E2E_STOCK_SCENARIO=pos|dashboard|offline;
// one per run, each starts and releases its own processes):
//
//   pos       - the till's approved "Gestion des stocks" screen: tracking (manager PIN), an entry with the design's keypad
//               and reasons, a sensitive adjustment (manager PIN), the order view's "Reste N" tile, a paid sale deducted once,
//               "Épuisé" and a refused tap at 0, a shared inventory validated from the till; screen layouts at the required
//               desktop sizes in both themes. The only scenario that starts the till app.
//   dashboard - the Owner Dashboard's approved "Vos stocks" screen: tracking and the first count from the drawer (commands the
//               branch applies), a withdrawal that crosses the threshold, the notification bell, the email opt-in, the
//               history tab; the mobile sidebar drawer; layouts at desktop, tablet and phone sizes in both themes.
//   offline   - the branch gateway down: a dashboard change waits ("en attente", branch disconnected), is applied once when the
//               gateway is back, and the alert follows. API level, no browser.
//
// Requires a Debug build (scripts/build.ps1), local PostgreSQL binaries and Microsoft Edge.
// Usage: E2E_STOCK_SCENARIO=dashboard node tests/e2e/stock.mjs

import {
  $, assert, assertEqual, bridge, browserFor, click, clickText, data, DESKTOPS, EDGE, exists, log, newPage, origin, PHONES, posTileText, runTest, setup, shot, shotDir, sleep, TABLETS, typeInto,
  typePin, viewport, waitUntil, writeFileSync, path,
} from './branchkit.mjs';
import { posModule, posState } from './lib.mjs';

/** Clicks the first visible element of `scope` whose text contains `text` (buttons that carry an icon ligature first). */
const clickHas = (cdp, scope, text) =>
  $(cdp, `(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].filter((x) => x.offsetParent !== null || getComputedStyle(x).position === 'fixed').find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!b) throw new Error('missing ' + ${JSON.stringify(text)}); b.click(); })()`);
/** Clicks the innermost visible element whose own text is exactly `text` (React handlers on an ancestor receive it). */
const clickExact = (cdp, text) =>
  $(cdp, `(() => { const e = [...document.querySelectorAll('span, div, button')].find((x) => (x.offsetParent !== null) && [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() === ${JSON.stringify(text)})); if (!e) throw new Error('missing text ' + ${JSON.stringify(text)}); e.click(); })()`);
/** Retries clickExact until the element is rendered (lists load asynchronously). */
const clickExactWhen = (cdp, text, what) =>
  waitUntil(async () => {
    try {
      await clickExact(cdp, text);
      return true;
    } catch {
      return false;
    }
  }, what);
const overflow = (cdp) => $(cdp, 'document.documentElement.scrollWidth > innerWidth + 1');
const posShot = async (pos, name) => shotDir && writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from((await pos.cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

const SCENARIOS = {
  async pos(session) {
    const ctx = await setup(session, { till: true });
    const { P, gwValue, pos, staff } = ctx;
    const qty = (pid) => gwValue('SELECT quantity FROM stock_items WHERE product_id = ?', pid);

    // Produits & Catégories opens the design's stock screen.
    await posModule(pos.cdp, 'produits');
    await waitUntil(async () => (await posState(pos.cdp)).view === 'stock', 'stock screen');
    await waitUntil(() => exists(pos.cdp, `[data-skrow="${P.pizza}"]`), 'stock rows');

    // Tracking is sensitive: the cashier asks a manager's PIN.
    await click(pos.cdp, `[data-skrow="${P.pizza}"]`);
    await waitUntil(() => exists(pos.cdp, '[role="switch"][aria-checked="false"]'), 'drawer');
    await sleep(500);
    await click(pos.cdp, '[role="switch"][aria-checked="false"]');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'manager PIN asked for tracking');
    await typePin(pos.cdp, staff.sami.pin);
    await waitUntil(() => gwValue('SELECT tracked FROM stock_items WHERE product_id = ?', P.pizza) === 1, 'gateway: pizza tracked');
    await posShot(pos, 'pos-stock-drawer-1366x768-light');

    // An entry with the design's keypad and reasons (ordinary: no PIN), attributed to the cashier.
    await waitUntil(() => exists(pos.cdp, '[role="switch"][aria-checked="true"]'), 'drawer shows tracking');
    await clickText(pos.cdp, 'button', 'Entrée');
    await waitUntil(() => exists(pos.cdp, '[aria-label="Entrée de stock"]'), 'movement sheet');
    await sleep(450);
    await click(pos.cdp, '[aria-label="Entrée de stock"] button[aria-label="6"]');
    await clickText(pos.cdp, '[data-skrs] button', 'Livraison');
    await posShot(pos, 'pos-stock-entry-1366x768-light');
    await clickHas(pos.cdp, '[aria-label="Entrée de stock"] button', 'Enregistrer l’entrée');
    await waitUntil(() => qty(P.pizza) === 6, 'gateway: 6 pizzas');
    assertEqual(gwValue("SELECT by_name FROM stock_movements WHERE kind = 'in' AND product_id = ?", P.pizza), 'Nour Haddad', 'entry attributed to the cashier');

    // An adjustment is sensitive: the manager's PIN, recorded as approver.
    await sleep(500);
    await clickText(pos.cdp, 'button', 'Ajuster');
    await waitUntil(() => exists(pos.cdp, '[aria-label="Ajustement de stock"]'), 'adjustment sheet');
    await sleep(450);
    await click(pos.cdp, '[aria-label="Ajustement de stock"] button[aria-label="5"]');
    await clickText(pos.cdp, '[data-skrs] button', 'Erreur de comptage');
    await clickHas(pos.cdp, '[aria-label="Ajustement de stock"] button', 'Continuer avec un code PIN');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'manager PIN asked for the adjustment');
    await typePin(pos.cdp, staff.sami.pin);
    await waitUntil(() => qty(P.pizza) === 5, 'gateway: adjusted to 5');
    assertEqual(gwValue("SELECT approved_by_name FROM stock_movements WHERE kind = 'adj'"), 'Sami Trabelsi', 'adjustment approved by the manager');

    // Layout of the stock screen at the required desktop sizes, both themes (the page never scrolls sideways).
    await posModule(pos.cdp, 'produits'); // Escape went back to the menu: reopen the stock screen (overview)
    await waitUntil(async () => (await posState(pos.cdp)).view === 'stock' && (await exists(pos.cdp, `[data-skrow="${P.pizza}"]`)), 'stock screen for the layout checks');
    await sleep(400);
    for (const theme of ['light', 'dark']) {
      const cur = await $(pos.cdp, `document.querySelector('button[aria-label^="Passer en mode"]')?.getAttribute('aria-label') === 'Passer en mode sombre' ? 'light' : 'dark'`);
      if (cur !== theme) await $(pos.cdp, `document.querySelector('button[aria-label^="Passer en mode"]')?.click()`);
      for (const [w, h] of DESKTOPS) {
        await pos.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await sleep(450);
        await posShot(pos, `pos-stock-${w}x${h}-${theme}`);
        assert((await posState(pos.cdp)).view === 'stock' && !(await overflow(pos.cdp)), `stock screen @ ${w}×${h} ${theme}: shown, no horizontal overflow`);
        const cut = await $(pos.cdp, `[...document.querySelectorAll('section[aria-label="Gestion des stocks"] button')].filter((b) => b.offsetParent !== null).map((b) => [b.textContent.trim().slice(0, 20), b.getBoundingClientRect()]).filter(([, r]) => r.width > 0 && (r.right > innerWidth + 1 || r.left < -1)).map(([t]) => t)`);
        assertEqual(cut, [], `stock screen @ ${w}×${h} ${theme}: no control cut off`);
      }
    }
    await pos.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
    if ((await $(pos.cdp, `document.querySelector('button[aria-label^="Passer en mode"]')?.getAttribute('aria-label')`)) !== 'Passer en mode sombre') await $(pos.cdp, `document.querySelector('button[aria-label^="Passer en mode"]')?.click()`);

    // The order view's tile: "Reste N" (low at the threshold), then a paid sale deducted once.
    await posModule(pos.cdp, 'caisse');
    await waitUntil(async () => (await posTileText(pos.cdp, P.pizza))?.includes('Reste 5'), 'tile: Reste 5');
    await $(pos.cdp, `document.querySelector('[data-pos-mode="counter"]').click()`);
    for (let i = 0; i < 5; i++) await $(pos.cdp, `document.querySelector('[data-tile="${P.pizza}"]').click()`);
    await waitUntil(async () => (await posTileText(pos.cdp, P.pizza))?.includes('Reste 0'), 'tile: Reste 0 with the ticket');
    await $(pos.cdp, `document.querySelector('[data-tile="${P.pizza}"]').click()`);
    await sleep(300);
    await waitUntil(async () => (await posState(pos.cdp)).dirty === '0' && (await posState(pos.cdp)).order, 'order saved');
    const orderId = (await posState(pos.cdp)).order;
    assertEqual(gwValue('SELECT quantity FROM shared_order_lines WHERE order_id = ? AND product_id = ?', orderId, P.pizza), 5, 'a sixth pizza is refused (oversell policy)');
    await bridge(pos.cdp, 'cash.open', { operationId: crypto.randomUUID(), floatMinor: 50000, note: null });
    const o = gwValue('SELECT version FROM shared_orders WHERE id = ?', orderId);
    const total = gwValue('SELECT SUM(quantity * unit_price_minor) FROM shared_order_lines WHERE order_id = ?', orderId);
    const pay = { operationId: crypto.randomUUID(), orderId, expectedVersion: o, method: 'card', amountMinor: total, tenderedMinor: null, allocation: null, partIndex: null, partCount: null, items: null };
    const paid = await bridge(pos.cdp, 'checkout.pay', pay);
    assert(paid.ok, `paid (${paid.error?.code ?? 'ok'})`);
    await bridge(pos.cdp, 'checkout.pay', pay); // replayed
    await waitUntil(() => qty(P.pizza) === 0, 'gateway: deducted at payment');
    assertEqual(gwValue("SELECT COUNT(*) FROM stock_movements WHERE kind = 'sale' AND order_id = ?", orderId), 1, 'deducted once');
    await waitUntil(async () => (await posTileText(pos.cdp, P.pizza))?.includes('Épuisé'), 'tile: Épuisé at 0', 30_000);
    await posShot(pos, 'pos-tile-stock-epuise-1366x768-light');

    // A shared inventory validated from the till (manager PIN): one "Inventaire" movement per difference.
    await bridge(pos.cdp, 'stock.move', { operationId: crypto.randomUUID(), productId: P.pizza, kind: 'in', quantity: 8, reason: 'Livraison', note: null, approvalToken: null });
    await posModule(pos.cdp, 'produits');
    await waitUntil(async () => (await posState(pos.cdp)).view === 'stock', 'stock screen again');
    await clickText(pos.cdp, '[data-sktabs] button', 'Inventaire');
    await sleep(400);
    await clickHas(pos.cdp, 'button', 'Démarrer l’inventaire');
    await waitUntil(() => exists(pos.cdp, 'input[aria-label="Quantité comptée pour Pizza margherita"]'), 'inventory draft');
    await typeInto(pos.cdp, 'input[aria-label="Quantité comptée pour Pizza margherita"]', '7');
    await waitUntil(() => gwValue("SELECT counts_json FROM stock_inventories WHERE status = 'draft'")?.includes('7'), 'count recorded on the gateway');
    await posShot(pos, 'pos-stock-inventory-1366x768-light');
    await clickHas(pos.cdp, 'button', 'Vérifier les écarts');
    await waitUntil(() => exists(pos.cdp, '[role="alertdialog"][aria-label^="Vérifier les écarts"]'), 'review dialog');
    await sleep(400);
    await clickHas(pos.cdp, '[role="alertdialog"] button', 'Continuer avec un code PIN');
    await waitUntil(() => exists(pos.cdp, '[data-testid="pin-dialog"]'), 'manager PIN for the inventory');
    await typePin(pos.cdp, staff.sami.pin);
    await waitUntil(() => gwValue("SELECT COUNT(*) FROM stock_inventories WHERE status = 'validated'") === 1, 'inventory validated');
    assertEqual(qty(P.pizza), 7, 'quantity corrected by the inventory');
    assertEqual(gwValue("SELECT COUNT(*) FROM stock_movements WHERE kind = 'inv'"), 1, 'one inventory movement');
    await waitUntil(() => Number(ctx.sql(`SELECT COUNT(*) FROM stock_movements WHERE kind = 'inv'`)) === 1, 'inventory in the cloud ledger', 45_000);
  },

  async dashboard(session) {
    const ctx = await setup(session);
    const { P, gwValue } = ctx;
    await browserFor(ctx);
    const d = await newPage(ctx.browser, 'owner');
    await d.send('Network.setCookie', { name: '__Host-pos_session', value: ctx.api.jar.get('__Host-pos_session'), url: origin, path: '/', secure: true, httpOnly: true, sameSite: 'Strict' });
    await viewport(d, 1366, 768, false);
    await d.send('Page.navigate', { url: `${origin}/app/` });
    await waitUntil(() => exists(d, '[data-testid="nav-stock"]'), 'dashboard: signed in');
    await click(d, '[data-testid="nav-stock"]');
    await waitUntil(() => exists(d, '[data-testid="stock-page"]'), 'stock page');
    await waitUntil(() => $(d, `document.body.textContent.includes('Aucun produit suivi')`), 'empty state: nothing tracked');

    // Not tracked → drawer → "Suivre ce stock" (settings command to the branch) → the first count ("Mise en place du suivi").
    await clickHas(d, 'button', 'Voir les produits non suivis');
    await waitUntil(() => $(d, `document.body.textContent.includes('Couscous au poisson')`), 'untracked list');
    await clickExactWhen(d, 'Couscous au poisson', 'product row');
    await waitUntil(() => $(d, `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Suivre ce stock'))`), 'drawer: not tracked');
    await sleep(500);
    await shot(d, 'dashboard-stock-drawer-untracked-1366x768-light');
    await clickHas(d, 'button', 'Suivre ce stock');
    await waitUntil(() => gwValue('SELECT tracked FROM stock_items WHERE product_id = ?', P.couscous) === 1, 'branch: tracking applied', 45_000);
    await waitUntil(() => exists(d, 'input[aria-label="Nouvelle quantité"]'), 'drawer: tracked, first count asked', 45_000);
    await typeInto(d, 'input[aria-label="Nouvelle quantité"]', '8');
    await clickHas(d, 'button', 'Continuer');
    await sleep(300);
    await shot(d, 'dashboard-stock-confirm-1366x768-light');
    await clickHas(d, 'button', 'Confirmer');
    await waitUntil(() => gwValue('SELECT quantity FROM stock_items WHERE product_id = ?', P.couscous) === 8, 'branch: first count applied', 45_000);

    // A withdrawal crossing the threshold (5 → low): the branch applies it, the bell shows the alert.
    await waitUntil(() => $(d, `document.body.textContent.includes('8')`), 'quantity shown');
    await click(d, '[data-testid="nav-products"]');
    await click(d, '[data-testid="nav-stock"]');
    await waitUntil(() => $(d, `document.body.textContent.includes('Couscous au poisson')`), 'tracked list');
    await clickExactWhen(d, 'Couscous au poisson', 'product row');
    await waitUntil(() => $(d, `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Retirer'))`), 'drawer: tracked');
    await sleep(500);
    await clickHas(d, 'button', 'Retirer');
    await waitUntil(() => exists(d, 'input[aria-label="Quantité retirée"]'), 'withdrawal form');
    await typeInto(d, 'input[aria-label="Quantité retirée"]', '4');
    await clickHas(d, 'button', 'Périmé');
    await clickHas(d, 'button', 'Continuer');
    await clickHas(d, 'button', 'Confirmer');
    await waitUntil(() => gwValue('SELECT quantity FROM stock_items WHERE product_id = ?', P.couscous) === 4, 'branch: withdrawal applied', 45_000);
    assertEqual(gwValue("SELECT reason FROM stock_movements WHERE kind = 'out'"), 'Périmé', 'the dashboard reason on the branch ledger');
    await waitUntil(async () => (await $(d, `document.querySelector('[data-testid="notif-unread"]')?.textContent ?? ''`)) === '1', 'bell: 1 unread', 60_000);
    await click(d, '[data-testid="notif-bell"]');
    await waitUntil(() => exists(d, '[data-testid="notif-item"][data-kind="stock_low"]'), 'low-stock notification');
    await shot(d, 'dashboard-notifications-1366x768-light');
    await click(d, '[data-testid="notif-read-all"]');
    await waitUntil(async () => !(await exists(d, '[data-testid="notif-unread"]')), 'all read');
    await $(d, `document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    // Phase 2.4H: the e-mail opt-in lives in Paramètres → Notifications.
    await click(d, '[data-testid="nav-settings"]');
    await click(d, '[data-testid="settings-tabs-notifications"]');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="pref-stock-email"]')?.disabled === false`), 'email preference loaded');
    await click(d, '[data-testid="pref-stock-email"]');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="pref-stock-email"]').getAttribute('aria-checked') === 'true'`), 'email alerts on');
    await waitUntil(() => Number(ctx.sql('SELECT COUNT(*) FROM notification_preferences WHERE stock_email')) === 1, 'opt-in stored');
    await click(d, '[data-testid="nav-stock"]');
    await waitUntil(() => $(d, `document.body.textContent.includes('Couscous au poisson')`), 'back to the stock list');

    // History tab: the ledger as recorded by the branch.
    await clickHas(d, 'button', 'Historique');
    await waitUntil(() => $(d, `document.body.textContent.includes('Périmé')`), 'history lists the withdrawal');

    // Layouts and the mobile sidebar drawer.
    await clickHas(d, 'button', 'Stock');
    for (const theme of ['light', 'dark']) {
      await $(d, `document.documentElement.dataset.theme = '${theme}'`);
      for (const [w, h] of [...DESKTOPS, ...TABLETS, ...PHONES]) {
        await viewport(d, w, h, w < 900);
        await sleep(300);
        await shot(d, `dashboard-stock-${w}x${h}-${theme}`);
        assert(!(await overflow(d)), `stock page @ ${w}×${h} ${theme}: no horizontal overflow`);
      }
    }
    await viewport(d, 390, 844, true);
    assertEqual(await data(d, '[data-testid="sidebar"]', 'open'), '0', 'phone: sidebar hidden');
    await click(d, '[data-testid="nav-open"]');
    await waitUntil(async () => (await data(d, '[data-testid="sidebar"]', 'open')) === '1', 'phone: sidebar opened');
    await sleep(500);
    await shot(d, 'dashboard-mobile-nav-390x844-dark');
    await click(d, '[data-testid="nav-backdrop"]');
    await waitUntil(async () => (await data(d, '[data-testid="sidebar"]', 'open')) === '0', 'phone: closed by the backdrop');
    await click(d, '[data-testid="nav-open"]');
    await click(d, '[data-testid="nav-products"]');
    await waitUntil(async () => (await data(d, '[data-testid="sidebar"]', 'open')) === '0' && (await exists(d, '[data-testid="products-page"]')), 'phone: navigation closes the drawer');
    assert(!(await overflow(d)), 'products @ 390×844: no horizontal overflow');
  },

  async offline(session) {
    const ctx = await setup(session);
    const { P, gwValue, api, orgId, businessId, branchId } = ctx;
    const base = `/v1/organizations/${orgId}/businesses/${businessId}`;
    const cmd = (body) => api('POST', `${base}/branches/${branchId}/stock/commands`, body);
    await cmd({ kind: 'settings', productId: P.espresso, tracked: true, threshold: 3, unit: 'pièce' });
    await cmd({ kind: 'move', productId: P.espresso, moveKind: 'in', quantity: 5, reason: 'Livraison' });
    await waitUntil(() => gwValue('SELECT quantity FROM stock_items WHERE product_id = ?', P.espresso) === 5, 'branch at 5', 45_000);
    // Applied is not yet acknowledged: the gateway's stock events must reach the cloud before it goes down.
    await waitUntil(async () => (await api('GET', `${base}/stock`)).branches[0].pendingCommands === 0, 'cloud: both changes acknowledged', 45_000);

    // The branch gateway goes down: the change waits in the cloud, the branch shows disconnected.
    ctx.gateway.kill();
    await sleep(500);
    ctx.sql(`UPDATE branch_stock_states SET pulled_at = now() - interval '5 minutes' WHERE branch_id = '${branchId}'`);
    const waiting = await cmd({ kind: 'move', productId: P.espresso, moveKind: 'out', quantity: 3, reason: 'Repas du personnel' });
    assertEqual(waiting.status, 'pending', 'queued while the branch is down');
    const o = await api('GET', `${base}/stock`);
    assertEqual([o.branches[0].online, o.branches[0].pendingCommands], [false, 1], 'branch disconnected, 1 change waiting');
    assertEqual(o.products.find((p) => p.id === P.espresso).levels[0].pending, -3, 'the pending change shown on the product');
    await sleep(3000);
    assertEqual(Number(ctx.sql(`SELECT COUNT(*) FROM stock_commands WHERE status = 'pending'`)), 1, 'still waiting');

    // Back: applied once, the mirror and the alert follow.
    await ctx.startGateway();
    await waitUntil(() => gwValue('SELECT quantity FROM stock_items WHERE product_id = ?', P.espresso) === 2, 'applied after the restart', 60_000);
    await waitUntil(async () => (await api('GET', `${base}/stock`)).branches[0].pendingCommands === 0, 'command resolved', 60_000);
    await sleep(3000);
    assertEqual(gwValue("SELECT COUNT(*) FROM stock_movements WHERE reason = 'Repas du personnel'"), 1, 'applied exactly once');
    await waitUntil(() => Number(ctx.sql(`SELECT COUNT(*) FROM notifications WHERE kind = 'stock_low'`)) === 1, 'low-stock alert', 45_000);
    const online = await api('GET', `${base}/stock`);
    assertEqual(online.branches[0].online, true, 'branch online again');
    log('OK  offline scenario complete');
  },
};

const name = process.env.E2E_STOCK_SCENARIO ?? 'pos';
assert(SCENARIOS[name], `known scenario "${name}" (${Object.keys(SCENARIOS).join(', ')})`);
await runTest(`stock-${name}`, async (session) => {
  assert(EDGE, 'Microsoft Edge installed');
  try {
    await SCENARIOS[name](session);
  } catch (e) {
    console.error(e.stack);
    throw e;
  } finally {
    try {
      session.stopPg?.();
    } catch {
      // already stopped
    }
  }
});
