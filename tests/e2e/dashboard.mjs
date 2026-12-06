// End-to-end (Phase 2.4H, doc 29): the complete Owner Dashboard, split into independent lightweight scenarios
// (E2E_DASHBOARD_SCENARIO=overview|sales|catalog-team|places-settings|layout; one per run, each starts and releases its own
// processes; no till app):
//
//   overview        - "Vue d'ensemble" on known sales of the branch's local day (written as the sync stores them): hero net,
//                     orders, average ticket, detail (gross, discounts, refunds), payment split, best sellers, the transaction
//                     drawer (lines), the alerts list; period switch.
//   sales           - "Ventes": list, status filter, search, the order drawer (detail, history, receipt), CSV export.
//   catalog-team    - "Produits": a new product from the design's editor, QR-menu visibility, a new category; "Équipe": a new
//                     till employee (PIN shown once), an e-mail invitation for a dashboard account.
//   places-settings - "Établissements": connectivity, the main till's tills, reporting time zone, activation code;
//                     "Rapports" (summary, CSV, cash sessions), "Abonnement" (usage), "Paramètres" (sessions, notifications, journal).
//   layout          - every module at the required desktop, tablet and phone sizes in both themes: no horizontal scroll, no
//                     clipped or off-screen control (closed drawers and hidden popovers excluded).
//
// Requires a Debug build (scripts/build.ps1), local PostgreSQL binaries and Microsoft Edge.
// Usage: E2E_DASHBOARD_SCENARIO=overview node tests/e2e/dashboard.mjs   (E2E_SHOTS=<dir> for page screenshots)

import { $, assert, assertEqual, browserFor, click, DESKTOPS, EDGE, exists, log, newPage, origin, PHONES, runTest, setup, shot, sleep, TABLETS, typeInto, viewport, waitUntil } from './branchkit.mjs';

const text = (cdp) => $(cdp, 'document.body.innerText');
const has = (cdp, s) => $(cdp, `document.body.innerText.includes(${JSON.stringify(s)})`);
const clickHas = (cdp, scope, label) =>
  $(cdp, `(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].filter((x) => x.offsetParent !== null || getComputedStyle(x).position === 'fixed').filter((x) => getComputedStyle(x).pointerEvents !== 'none').find((x) => x.textContent.includes(${JSON.stringify(label)})); if (!b) throw new Error('missing ' + ${JSON.stringify(label)}); b.click(); })()`);
const go = async (d, nav, ready) => {
  await click(d, `[data-testid="nav-${nav}"]`);
  await waitUntil(() => exists(d, ready), `${nav} page`);
  await sleep(400);
};
/** Overflow and clipping probe; closed drawers (data-open="0") and hidden popovers (pointer-events: none) are not on screen. */
const LAYOUT = `(() => {
  const out = [];
  const W = innerWidth, H = innerHeight;
  if (document.documentElement.scrollWidth > W + 1) out.push('page scrolls horizontally: ' + document.documentElement.scrollWidth);
  for (const b of document.querySelectorAll('button, input, select')) {
    if (b.closest('[data-open="0"]') || getComputedStyle(b).pointerEvents === 'none' || getComputedStyle(b).visibility === 'hidden') continue;
    const r = b.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || (b.offsetParent === null && getComputedStyle(b).position !== 'fixed')) continue;
    let sc = b.parentElement; while (sc && sc !== document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY + getComputedStyle(sc).overflowX)) sc = sc.parentElement;
    const box = sc && sc !== document.body ? sc.getBoundingClientRect() : null;
    if (box && (r.bottom < box.top || r.top > box.bottom || r.right < box.left || r.left > box.right)) continue;
    const label = (b.getAttribute('aria-label') || b.textContent.trim() || b.getAttribute('placeholder') || b.tagName).slice(0, 30);
    if (r.left >= W || r.right <= 0) continue; // parked off-screen (a closed drawer)
    if (!box && (r.left < -1 || r.right > W + 1)) out.push('outside: ' + label);
    if (b.tagName === 'BUTTON' && b.scrollWidth > b.clientWidth + 2 && getComputedStyle(b).overflowX !== 'auto') {
      // Clipped only when visible text is cut by the button's edge (ellipsis text, faded labels and hidden icons are by design).
      const seen = (e) => { for (let x = e; x && x !== b.parentElement; x = x.parentElement) if (getComputedStyle(x).opacity === '0') return false; return true; };
      const cut = [...b.querySelectorAll('*')].some((e) => !e.children.length && e.textContent.trim() && seen(e) && getComputedStyle(e).textOverflow !== 'ellipsis' && e.getBoundingClientRect().right > r.right + 1);
      if (cut) out.push('clipped: ' + label);
    }
  }
  return [...new Set(out)].slice(0, 8);
})()`;

/**
 * Known sales of the branch's local day (Africa/Tunis), written where the sync stores them, a few minutes after local
 * midnight: O1 2 × Café express + Thé (8 000) − 1 000 discount, cash 7 000 (10 000 tendered); O2 Pizza 14 000 by card,
 * 4 000 refunded; O3 Couscous cancelled unpaid; O4 Thé still open. Net 17 000, 2 orders, average ticket 10 500.
 */
/** A SQL literal safe for psql's command line on Windows (non-ASCII as Unicode escapes). */
const lit = (v) => `U&'${String(v).replace(/'/g, "''").replace(/[^ -~]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(4, '0'))}'`;

function seedSales(ctx) {
  const { orgId, businessId, branchId, P } = ctx;
  const at = (min) => `((date_trunc('day', now() AT TIME ZONE 'Africa/Tunis') + interval '${min} minutes') AT TIME ZONE 'Africa/Tunis')`;
  const term = crypto.randomUUID();
  const order = (n, status, lines, { discount = 0, paid = null, pays = [], refunds = [], cancelled = null } = {}) => {
    const id = crypto.randomUUID();
    const total = lines.reduce((a, l) => a + l[2] * l[3], 0);
    const paidSum = pays.reduce((a, p) => a + p[1], 0);
    const refSum = refunds.reduce((a, r) => a + r[1], 0);
    let sql = `INSERT INTO orders (organization_id, business_id, branch_id, id, number, status, version, currency, item_count, total_minor, created_by_name, updated_by_name,
        created_at, updated_at, created_by_operator_name, cancelled_at, cancel_reason, discount_kind, discount_value, discount_minor, discount_reason, discount_at, net_minor, paid_minor, refunded_minor, paid_at, mode, rounds, last_sequence)
      VALUES ('${orgId}', '${businessId}', '${branchId}', '${id}', ${9000 + n}, '${status}', 3, 'TND', ${lines.reduce((a, l) => a + l[3], 0)}, ${total}, 'Caisse E2E', 'Caisse E2E',
        ${at(1)}, ${at(1)}, 'Nour Haddad', ${cancelled ? at(cancelled) : 'NULL'}, ${cancelled ? lit('Client parti') : 'NULL'}, ${discount ? "'amount'" : 'NULL'}, ${discount || 'NULL'}, ${discount}, ${discount ? lit('Fidélité') : 'NULL'}, ${discount ? at(paid) : 'NULL'},
        ${total - discount}, ${paidSum}, ${refSum}, ${paid ? at(paid) : 'NULL'}, 'counter', 1, ${9000 + n});`;
    lines.forEach((l, i) => {
      sql += `INSERT INTO order_lines (branch_id, order_id, product_id, line_no, name, unit_price_minor, quantity, line_total_minor, sent_quantity)
        VALUES ('${branchId}', '${id}', '${l[0]}', ${i + 1}, ${lit(l[1])}, ${l[2]}, ${l[3]}, ${l[2] * l[3]}, ${l[3]});`;
    });
    pays.forEach((p, i) => {
      sql += `INSERT INTO order_payments (branch_id, order_id, id, seq, method, amount_minor, tendered_minor, change_minor, operator_name, terminal_id, at, sequence)
        VALUES ('${branchId}', '${id}', '${crypto.randomUUID()}', ${i + 1}, '${p[0]}', ${p[1]}, ${p[1] + p[2]}, ${p[2]}, 'Nour Haddad', '${term}', ${at(paid)}, ${90000 + n * 10 + i});`;
    });
    refunds.forEach((r, i) => {
      sql += `INSERT INTO order_refunds (branch_id, order_id, id, seq, method, amount_minor, reason, operator_name, approved_by_name, terminal_id, at, sequence)
        VALUES ('${branchId}', '${id}', '${crypto.randomUUID()}', ${i + 1}, '${r[0]}', ${r[1]}, 'Erreur de commande', 'Nour Haddad', 'Sami Trabelsi', '${term}', ${at(r[2])}, ${90005 + n * 10 + i});`;
    });
    ctx.sql(sql);
  };
  order(1, 'paid', [[P.espresso, 'Café express', 2500, 2], [P.the, 'Thé à la menthe', 3000, 1]], { discount: 1000, paid: 3, pays: [['cash', 7000, 3000]] });
  order(2, 'paid', [[P.pizza, 'Pizza margherita', 14000, 1]], { paid: 4, pays: [['card', 14000, 0]], refunds: [['card', 4000, 5]] });
  order(3, 'cancelled', [[P.couscous, 'Couscous au poisson', 26000, 1]], { cancelled: 2 });
  order(4, 'open', [[P.the, 'Thé à la menthe', 3000, 1]]);
}

async function openDashboard(session, { seed = true } = {}) {
  const ctx = await setup(session);
  if (seed) seedSales(ctx);
  await browserFor(ctx);
  const d = await newPage(ctx.browser, 'owner');
  await d.send('Network.setCookie', { name: '__Host-pos_session', value: ctx.api.jar.get('__Host-pos_session'), url: origin, path: '/', secure: true, httpOnly: true, sameSite: 'Strict' });
  await viewport(d, 1366, 768, false);
  await d.send('Page.navigate', { url: `${origin}/app/` });
  await waitUntil(() => exists(d, '[data-testid="overview-page"]'), 'dashboard: signed in on Vue d’ensemble', 45_000);
  return { ctx, d };
}

const SCENARIOS = {
  async overview(session) {
    const { d } = await openDashboard(session);
    await waitUntil(() => has(d, '17,000'), 'hero: net 17,000 DT', 30_000);
    await sleep(1200); // count-up
    const t = await text(d);
    assert(t.includes('10,500'), 'average ticket 10,500');
    await clickHas(d, 'button', 'Voir le détail');
    await waitUntil(() => has(d, '22,000'), 'detail: gross 22,000');
    assert((await has(d, '1,000')) && (await has(d, '4,000')), 'detail: discount 1,000 and refund 4,000');
    assert(await has(d, 'Espèces'), 'payment split shows cash');
    assert(await has(d, 'Pizza margherita'), 'best sellers');
    await shot(d, 'overview-1366x768-light');
    await click(d, '[data-testid="tx-row"]');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="overview-drawer"]').dataset.open === '1'`), 'transaction drawer');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="overview-drawer"]').innerText.includes('×') || document.querySelector('[data-testid="overview-drawer"]').innerText.includes('Pizza')`), 'drawer lines');
    await shot(d, 'overview-drawer-1366x768-light');
    await $(d, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await waitUntil(() => $(d, `document.querySelector('[data-testid="overview-drawer"]').dataset.open === '0'`), 'drawer closed by Escape');
    await clickHas(d, 'button', '7 jours');
    await waitUntil(() => has(d, 'sur 7 jours'), '7-day period');
    assert(await has(d, '17,000'), '7 days: same sales (all today)');
  },

  async sales(session) {
    const { ctx, d } = await openDashboard(session);
    await go(d, 'sales', '[data-testid="sales-page"]');
    await waitUntil(() => $(d, `document.querySelectorAll('[data-testid="sales-row"]').length === 4`), '4 orders (paid, refunded in part, cancelled, open)', 30_000);
    await shot(d, 'sales-1366x768-light');
    await clickHas(d, 'button', 'Filtres');
    await clickHas(d, 'button', 'Statut');
    await clickHas(d, 'button', 'Annulée');
    await waitUntil(() => $(d, `document.querySelectorAll('[data-testid="sales-row"]').length === 1`), 'status filter: 1 cancelled');
    await $(d, `document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await clickHas(d, 'button', 'Réinitialiser');
    await waitUntil(() => $(d, `document.querySelectorAll('[data-testid="sales-row"]').length === 4`), 'filters reset');
    await $(d, `[...document.querySelectorAll('[data-testid="sales-row"]')].find((r) => r.innerText.includes('Carte')).click()`);
    await waitUntil(() => $(d, `document.querySelector('[data-testid="order-drawer"]').dataset.open === '1'`), 'order drawer');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="order-drawer"]').innerText.includes('Remboursement partiel')`), 'drawer: partial refund');
    await clickHas(d, '[data-testid="order-drawer"] button', 'Historique');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="order-drawer"]').innerText.includes('Sami Trabelsi')`), 'history: refund approved by the manager');
    await clickHas(d, '[data-testid="order-drawer"] button', 'Reçu');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="order-drawer"]').innerText.includes('Duplicata')`), 'receipt preview');
    await shot(d, 'sales-order-receipt-1366x768-light');
    await $(d, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await d.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
    await clickHas(d, 'button', 'Exporter');
    await clickHas(d, 'button', 'CSV · détail des commandes');
    await waitUntil(() => $(d, `(document.querySelector('[data-testid="toast"]')?.textContent ?? '').includes('Export CSV prêt')`), 'CSV exported');
    assertEqual(Number(ctx.sql(`SELECT COUNT(*) FROM auth_audit_events WHERE event = 'permission_denied'`)), 0, 'no permission denied for the owner');
  },

  async 'catalog-team'(session) {
    const { ctx, d } = await openDashboard(session, { seed: false });
    await go(d, 'products', '[data-testid="products-page"]');
    await waitUntil(() => $(d, `document.querySelectorAll('[data-testid="product-row"]').length === 5`), '5 products');
    await clickHas(d, 'button', 'Ajouter un produit');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="product-editor"]').dataset.open === '1'`), 'editor');
    await sleep(400);
    await typeInto(d, '[data-testid="editor-name"]', 'Citronnade');
    await typeInto(d, '[data-testid="editor-price"]', '4,5');
    await clickHas(d, '[data-testid="product-editor"] button', 'Menu QR'); // hidden from the QR menu
    await shot(d, 'products-editor-1366x768-light');
    await click(d, '[data-testid="editor-save"]');
    await waitUntil(() => Number(ctx.sql(`SELECT COUNT(*) FROM catalog_products WHERE name = 'Citronnade' AND price_minor = 4500 AND NOT qr_enabled`)) === 1, 'cloud: product created, off the QR menu');
    await waitUntil(() => $(d, `[...document.querySelectorAll('[data-testid="product-row"]')].some((r) => r.dataset.product === 'Citronnade')`), 'listed');
    await clickHas(d, 'button', 'Catégories');
    await sleep(500);
    await typeInto(d, 'input[placeholder="ex. Desserts"]', 'Desserts');
    await $(d, `(() => { const i = [...document.querySelectorAll('input')].find((x) => x.value === 'Desserts'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await waitUntil(() => Number(ctx.sql(`SELECT COUNT(*) FROM catalog_categories WHERE name = 'Desserts'`)) === 1, 'cloud: category created');
    await $(d, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);

    await go(d, 'team', '[data-testid="team-page"]');
    await waitUntil(() => $(d, `document.querySelectorAll('[data-testid="team-row"]').length >= 4`), 'team: 3 staff + the owner');
    await click(d, '[data-testid="team-add"]');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="member-drawer"]').dataset.open === '1'`), 'member drawer');
    await sleep(400);
    await typeInto(d, '[data-testid="member-drawer"] input', 'Ines Gharbi');
    await click(d, '[data-testid="member-save"]');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="dialog"]').innerText.includes('Code PIN de Ines')`), 'PIN shown once', 20_000);
    const pin = await $(d, `document.querySelector('[data-testid="dialog"]').innerText.match(/: ((?:\\d ){3}\\d)/)?.[1] ?? ''`);
    assertEqual(pin.replace(/ /g, '').length, 4, 'a 4-digit PIN');
    await shot(d, 'team-pin-1366x768-light');
    await clickHas(d, '[data-testid="dialog"] button', 'C’est noté');
    await waitUntil(() => ctx.gwValue(`SELECT COUNT(*) FROM staff_members WHERE display_name = 'Ines Gharbi'`) === 1, 'branch: the new employee reached the gateway', 45_000);
    await click(d, '[data-testid="team-invite"]');
    await waitUntil(() => $(d, `document.querySelector('[data-testid="member-drawer"]').dataset.open === '1'`), 'invitation drawer');
    await sleep(400);
    await typeInto(d, '[data-testid="member-drawer"] input[inputmode="email"]', 'gerant.e2e@example.tn');
    await click(d, '[data-testid="member-save"]');
    await waitUntil(() => Number(ctx.sql(`SELECT COUNT(*) FROM membership_invitations WHERE normalized_email = 'GERANT.E2E@EXAMPLE.TN' OR normalized_email = 'gerant.e2e@example.tn' AND role = 'manager'`)) === 1, 'cloud: invitation created');
    await waitUntil(() => $(d, `[...document.querySelectorAll('[data-testid="team-row"]')].some((r) => r.dataset.name === 'gerant.e2e@example.tn')`), 'invitation listed');
  },

  async 'places-settings'(session) {
    const { ctx, d } = await openDashboard(session);
    await go(d, 'places', '[data-testid="places-page"]');
    await waitUntil(() => has(d, 'En ligne'), 'branch online (gateway contact < 2 min)', 30_000);
    await shot(d, 'places-1366x768-light');
    await $(d, `(() => { const s = document.querySelector('[data-testid^="tz-"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'Europe/Paris'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await waitUntil(() => ctx.sql(`SELECT time_zone FROM branches WHERE id = '${ctx.branchId}'`).trim() === 'Europe/Paris', 'cloud: reporting time zone saved');
    await click(d, `[data-testid="activate-${ctx.branchId}"]`);
    await waitUntil(() => $(d, `getComputedStyle(document.querySelector('[data-testid="dialog"]')).pointerEvents === 'auto' && document.querySelector('[data-testid="dialog"]').innerText.includes('Remplacer')`), 'replacement asks for confirmation');
    await clickHas(d, '[data-testid="dialog"] button', 'Créer le code');
    await waitUntil(() => exists(d, '[data-testid="activation-code-value"]'), 'activation code shown');
    await click(d, '[data-testid="places-tabs-qr"]');
    await waitUntil(() => exists(d, '[data-testid="qr-page"]'), 'QR tab');

    await go(d, 'reports', '[data-testid="reports-page"]');
    await waitUntil(() => has(d, 'Chiffre d’affaires net'), 'report summary');
    assert(await has(d, '17,000'), 'report: net 17,000');
    await click(d, '[data-testid="report-refunds"]');
    await waitUntil(() => $(d, `(document.querySelector('[data-testid="toast"]')?.textContent ?? '').includes('Export prêt')`), 'refunds CSV');
    await shot(d, 'reports-1366x768-light');

    await go(d, 'billing', '[data-testid="billing-page"]');
    await waitUntil(() => has(d, 'Établissements'), 'usage');
    await go(d, 'settings', '[data-testid="settings-page"]');
    await waitUntil(() => has(d, 'cette session'), 'current session listed');
    await click(d, '[data-testid="settings-tabs-audit"]');
    await waitUntil(() => has(d, 'Paramètres d’établissement'), 'journal shows the time zone change');
    await shot(d, 'settings-audit-1366x768-light');
    await click(d, '[data-testid="pref-theme-dark"]').catch(() => undefined);
  },

  async layout(session) {
    const { d } = await openDashboard(session);
    await waitUntil(() => has(d, '17,000'), 'data loaded', 30_000);
    // Web fonts (Geist, Material Symbols from Google Fonts) must be in: before that, icon ligatures render as wide words.
    await waitUntil(() => $(d, `document.fonts.ready.then(() => document.fonts.check('24px "Material Symbols Rounded"'))`), 'web fonts loaded', 30_000);
    const pages = [['overview', '[data-testid="overview-page"]'], ['sales', '[data-testid="sales-page"]'], ['products', '[data-testid="products-page"]'], ['stock', '[data-testid="stock-page"]'],
      ['team', '[data-testid="team-page"]'], ['places', '[data-testid="places-page"]'], ['reports', '[data-testid="reports-page"]'], ['billing', '[data-testid="billing-page"]'], ['settings', '[data-testid="settings-page"]']];
    const problems = [];
    for (const theme of ['light', 'dark']) {
      await $(d, `document.documentElement.dataset.theme = '${theme}'`);
      for (const [w, h] of [...DESKTOPS, ...TABLETS, ...PHONES]) {
        await viewport(d, w, h, w < 900);
        await sleep(900); // the sidebar's collapse transition (.5 s) after a resize
        for (const [nav, ready] of pages) {
          if (w < 720) {
            await click(d, '[data-testid="nav-open"]');
            await sleep(450);
          }
          await go(d, nav, ready);
          await sleep(w < 720 ? 500 : 250);
          const p = await $(d, LAYOUT);
          if (p.length) problems.push(`${nav} @ ${w}×${h} ${theme}: ${p.join(' | ')}`);
          if ([1280, 1366, 1024, 820, 390].includes(w)) await shot(d, `${nav}-${w}x${h}-${theme}`);
        }
      }
    }
    for (const p of problems) log(`layout: ${p}`);
    assertEqual(problems.length, 0, 'no overflow, no clipped or off-screen control');
  },
};

const name = process.env.E2E_DASHBOARD_SCENARIO ?? 'overview';
assert(SCENARIOS[name], `known scenario "${name}" (${Object.keys(SCENARIOS).join(', ')})`);
await runTest(`dashboard-${name}`, async (session) => {
  assert(EDGE, 'Microsoft Edge installed');
  await SCENARIOS[name](session);
});
