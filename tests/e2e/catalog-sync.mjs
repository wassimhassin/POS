// End-to-end (Phase 2.2B, doc 19): the business catalog managed in the cloud reaches a real POS desktop terminal through its
// branch gateway, and sales keep their prices.
//
//   throwaway PostgreSQL cluster → cloud migrate / provision (business currency TND) → business catalog in the cloud
//   → gateway linked: snapshot staged, the branch still sells its own catalog → POS paired through its UI
//   → « catalog-adopt »: cloud catalog in service on the gateway, pushed to the POS (live), visible in the UI after restart
//   → shared order (UI) and direct sale (draft) priced from the cloud catalog
//   → price change and archive in the cloud: pushed live; the open order keeps its price, the archived product is refused
//   → cloud outage: the POS keeps selling the last catalog; recovery syncs every sale with its original price
//   → local edits refused (gateway database, POS routing).
//
// The catalog is written in PostgreSQL directly (the dashboard API is covered by CatalogTests/CatalogSyncTests); the
// database triggers maintain the revision exactly as for API writes. Requires a Debug build and local PostgreSQL binaries.
// Usage: node tests/e2e/catalog-sync.mjs

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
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

const $ = (cdp, js) => cdp.evaluate(js);
const click = (cdp, selector) => $(cdp, `document.querySelector(${JSON.stringify(selector)}).click()`);
const state = (cdp) => $(cdp, `document.querySelector('[data-testid="gateway-status"]').dataset.state`);

async function ok(cdp, type, payload) {
  const res = await bridge(cdp, type, payload);
  if (!res.ok) throw new Error(`${type}: ${res.error.code} ${res.error.message}`);
  return res.result;
}

async function placeOrder(cdp, products, submit) {
  let { order } = await ok(cdp, 'shared.create', { operationId: crypto.randomUUID(), label: null });
  for (const productId of products) {
    ({ order } = await ok(cdp, 'shared.addItem', { operationId: crypto.randomUUID(), orderId: order.id, productId, quantity: 1 }));
  }
  if (submit) ({ order } = await ok(cdp, 'shared.submit', { operationId: crypto.randomUUID(), orderId: order.id, expectedVersion: order.version }));
  return order;
}

await runTest('catalog-sync', async (session) => {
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
    POS_CLOUD_PUBLIC_ORIGIN: 'https://dashboard.test',
    POS_CLOUD_MAIL_DIR: mailDir,
    POS_CLOUD_DATA_KEYS: `e2e1:${randomBytes(32).toString('base64')}`,
  };
  const cloudCli = (...args) => {
    const out = execFileSync(clExe, args, { encoding: 'utf8', env: cloudEnv });
    return Object.fromEntries(out.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  };

  let cloud;
  const startCloud = async () => {
    cloud = spawn(clExe, ['run', '--listen', `https://127.0.0.1:${cloudPort}`, '--certificate', path.join(dir, 'cloud.pfx')], { env: cloudEnv, stdio: 'ignore' });
    session.spawned.push(cloud);
    await waitForTcp(cloudPort, 'cloud listening');
    log(`Cloud API started (pid ${cloud.pid})`);
  };
  const killCloud = async () => {
    execFileSync('taskkill', ['/F', '/PID', String(cloud.pid)], { stdio: 'ignore' });
    await waitUntil(() => cloud.exitCode !== null || cloud.signalCode !== null, 'cloud stopped');
    log('Cloud API killed (outage begins)');
  };

  let gateway;
  const gw = (sql, ...params) => {
    const conn = new DatabaseSync(path.join(gwDir, 'gateway.db'), { readOnly: true });
    try {
      return conn.prepare(sql).all(...params);
    } finally {
      conn.close();
    }
  };
  const gwValue = (sql, ...params) => Object.values(gw(sql, ...params)[0] ?? { v: null })[0];
  const cloudRevision = () => Number(pg.psql(`SELECT catalog_revision FROM businesses WHERE id = '${businessId}'`));
  const synced = () => {
    const outbox = gwValue('SELECT COALESCE(MAX(sequence), 0) FROM sync_outbox');
    return outbox > 0 && gwValue('SELECT acked_sequence FROM sync_state') === outbox && Number(pg.psql('SELECT COALESCE(MAX(last_sequence), 0) FROM branch_sync_states')) === outbox;
  };
  const menu = async (cdp) => (await ok(cdp, 'products.list', {})).map((p) => `${p.id}:${p.priceMinor}`);

  let businessId;
  try {
    // --- Cloud: tenant, business with its currency, catalog ---
    assert(cloudCli('migrate').schema.includes('CloudCatalogSync'), 'cloud schema migrated (catalog synchronization)');
    pg.grantApp();
    pg.grantPlatform(execFileSync(clExe, ['platform-grants', '--role', 'pos_platform'], { encoding: 'utf8', env: cloudEnv }));
    const pin = cloudCli('dev-cert', '--out', path.join(dir, 'cloud.pfx'), '--host', '127.0.0.1').sha256;
    const branchId = crypto.randomUUID();
    gatewayCli(gwExe, gwDir, 'init', '--branch-id', branchId, '--branch-name', 'Succursale E2E');
    const orgId = cloudCli('org-create', '--name', 'Groupe E2E').organization_id;
    businessId = cloudCli('business-create', '--org', orgId, '--name', 'Café E2E', '--currency', 'TND').business_id;
    cloudCli('branch-create', '--business', businessId, '--name', 'Succursale E2E', '--id', branchId);
    const [drinks, food] = [crypto.randomUUID(), crypto.randomUUID()];
    const [espresso, couscous, makroudh] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    pg.psql(`
      INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${drinks}', 'Boissons chaudes', 0, 1, now()),
        ('${orgId}', '${businessId}', '${food}', 'Plats', 1, 1, now());
      INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, sku, price_minor, currency, destination, sort_order, version, created_at) VALUES
        ('${orgId}', '${businessId}', '${espresso}', '${drinks}', 'Caf' || chr(233) || ' express', 'CAF-1', 2500, 'TND', 'bar', 0, 1, now()),
        ('${orgId}', '${businessId}', '${couscous}', '${food}', 'Couscous', NULL, 28000, 'TND', 'cuisine', 0, 1, now()),
        ('${orgId}', '${businessId}', '${makroudh}', '${food}', 'Makroudh', NULL, 2000, 'TND', 'comptoir', 1, 1, now());`);
    assertEqual(cloudRevision(), 5, 'revision maintained by the database (2 categories, 3 products)');

    // --- Gateway linked: the cloud catalog is staged, the branch keeps its own catalog ---
    await startCloud();
    const startGateway = async () => {
      gateway = spawn(gwExe, ['run', '--data-dir', gwDir, '--listen', `https://127.0.0.1:${gwPort}`, '--sync-max-backoff', '2', '--sync-timeout', '5', '--catalog-poll', '1'], { stdio: 'ignore' });
      session.spawned.push(gateway);
      await waitForTcp(gwPort, 'gateway listening');
      log(`Gateway started (pid ${gateway.pid})`);
    };
    await startGateway();
    gatewayCli(gwExe, gwDir, 'cloud-link', '--url', `https://127.0.0.1:${cloudPort}`, '--code', cloudCli('gateway-code', '--branch', branchId).code, '--pin', pin);
    await waitUntil(() => gwValue('SELECT staged_revision FROM catalog_state') === 5, 'cloud catalog staged on the gateway', 45_000);
    assertEqual(gwValue("SELECT mode FROM catalog_state"), 'local', 'branch still on its own catalog before adoption');

    // --- POS paired through its UI: still the branch's own catalog ---
    let pos = await session.launch(posExe, posPort);
    const pairing = gatewayCli(gwExe, gwDir, 'enroll', '--name', 'Caisse E2E');
    await click(pos.cdp, '[data-testid="gateway-status"]');
    await fill(pos.cdp, 'gw-url', `https://127.0.0.1:${gwPort}`);
    await fill(pos.cdp, 'gw-fingerprint', /Empreinte\s+: (\S+)/.exec(pairing)[1]);
    await fill(pos.cdp, 'gw-code', /Code d'appairage : (\S+)/.exec(pairing)[1]);
    await click(pos.cdp, '[data-testid="gw-enroll"]');
    await waitUntil(async () => (await state(pos.cdp)) === 'connected', 'POS connected to the gateway');
    assert((await menu(pos.cdp)).includes('p-espresso:2500'), 'POS sells its own catalog before adoption');
    const before = await placeOrder(pos.cdp, ['p-espresso'], false); // an order open across the adoption

    // --- Adoption: in service on the gateway, pushed live to the POS ---
    gatewayCli(gwExe, gwDir, 'catalog-adopt');
    await waitUntil(() => gwValue("SELECT revision FROM catalog_state WHERE mode = 'cloud'") === 5, 'cloud catalog adopted by the gateway', 30_000);
    await waitUntil(async () => (await menu(pos.cdp)).join() === `${espresso}:2500,${couscous}:28000,${makroudh}:2000`, 'POS received the cloud catalog (push)');
    assertEqual(gwValue("SELECT COUNT(*) FROM products WHERE source = 'local' AND is_active = 0"), 12, 'local catalog kept, archived');
    assertEqual(gwValue("SELECT COUNT(*) FROM catalog_history WHERE kind = 'adopted' AND previous IS NOT NULL"), 1, 'previous local catalog recorded');

    // The UI shows the cloud catalog (after a restart of the POS).
    await session.stop(pos, { force: false });
    pos = await session.launch(posExe, posPort, 3); // the cloud catalog, from the POS database, before reconnecting
    await waitUntil(async () => (await state(pos.cdp)) === 'connected', 'POS reconnected');
    await waitUntil(() => $(pos.cdp, `!!document.querySelector('[data-product-id="${espresso}"]')`), 'UI: cloud product displayed');
    assert(!(await $(pos.cdp, `!!document.querySelector('[data-product-id="p-espresso"]')`)), 'UI: former local product no longer offered');

    // --- Sales priced from the cloud catalog: shared order in the UI, direct sale (draft) ---
    await click(pos.cdp, '[data-testid="mode-shared"]');
    await click(pos.cdp, '[data-testid="shared-new"]');
    const uiOrder = await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="shared-order"]')?.dataset.orderId`), 'UI: order created');
    await click(pos.cdp, `[data-product-id="${espresso}"]`);
    await waitUntil(() => $(pos.cdp, `!!document.querySelector('[data-testid="shared-line"][data-product-id="${espresso}"]')`), 'UI: cloud product added');
    await click(pos.cdp, '[data-testid="shared-submit"]');
    await waitUntil(() => $(pos.cdp, `document.querySelector('[data-testid="shared-order"]')?.dataset.status === 'submitted'`), 'UI: submitted');
    const draft = await ok(pos.cdp, 'draft.save', { orderId: null, lines: [{ productId: couscous, quantity: 2 }] });
    assertEqual([draft.lines[0].unitPriceMinor, draft.lines[0].lineTotalMinor], [28000, 56000], 'direct sale priced from the cloud catalog');
    await ok(pos.cdp, 'draft.clear', { orderId: draft.id });
    const open = await placeOrder(pos.cdp, [espresso], false);

    // --- Price change and archive in the cloud: pushed live ---
    pg.psql(`UPDATE catalog_products SET price_minor = 3000, version = version + 1 WHERE id = '${espresso}';
             UPDATE catalog_products SET archived_at = now(), version = version + 1 WHERE id = '${makroudh}';`);
    await waitUntil(async () => (await menu(pos.cdp)).join() === `${espresso}:3000,${couscous}:28000`, 'POS received the new price and the archive (push)', 30_000);
    const reopened = await ok(pos.cdp, 'shared.addItem', { operationId: crypto.randomUUID(), orderId: open.id, productId: espresso, quantity: 1 });
    assertEqual([reopened.order.lines[0].unitPriceMinor, reopened.order.lines[0].quantity], [2500, 2], 'open order keeps the price of its line');
    const refused = await bridge(pos.cdp, 'shared.addItem', { operationId: crypto.randomUUID(), orderId: open.id, productId: makroudh, quantity: 1 });
    assertEqual(refused.ok ? 'accepted' : refused.error.code, 'unknown_product', 'archived product refused by the gateway');
    const preAdoption = await ok(pos.cdp, 'shared.addItem', { operationId: crypto.randomUUID(), orderId: before.id, productId: 'p-espresso', quantity: 1 });
    assertEqual([preAdoption.order.lines[0].unitPriceMinor, preAdoption.order.lines[0].quantity], [2500, 2], 'order opened before the adoption stays editable');
    const repriced = await placeOrder(pos.cdp, [espresso], true);
    assertEqual(repriced.lines[0].unitPriceMinor, 3000, 'new sales use the new price');

    // --- Cloud outage: the last catalog stays in service; recovery syncs every sale with its original price ---
    await waitUntil(synced, 'sales synchronized', 30_000);
    await killCloud();
    const offline = await placeOrder(pos.cdp, [couscous], true);
    assertEqual(offline.lines[0].unitPriceMinor, 28000, 'sale during the outage priced from the catalog in service');
    await startCloud();
    await waitUntil(synced, 'backlog synchronized after recovery', 60_000);
    const price = (orderId) => pg.psql(`SELECT string_agg(unit_price_minor::text, ',' ORDER BY product_id) FROM order_lines WHERE order_id = '${orderId}'`);
    assertEqual(price(uiOrder), '2500', 'cloud: sale before the price change keeps 2500');
    assertEqual(price(repriced.id), '3000', 'cloud: sale after the price change at 3000');
    assertEqual(price(offline.id), '28000', 'cloud: offline sale synchronized with its price');
    assertEqual(Number(pg.psql(`SELECT COUNT(*) FROM branch_products WHERE branch_id = '${branchId}'`)), 3, 'reporting catalog = cloud products');

    // --- Local edits refused ---
    const writable = new DatabaseSync(path.join(gwDir, 'gateway.db'));
    try {
      writable.exec(`UPDATE products SET price_minor = 1 WHERE id = '${espresso}'`);
      assert(false, 'gateway database accepted a local price change');
    } catch (e) {
      assert(String(e.message).includes('catalog_cloud_managed'), 'gateway database refuses local catalog changes', e.message);
    } finally {
      writable.close();
    }
    const routing = await bridge(pos.cdp, 'routing.update', { productId: espresso, stationId: 'kitchen' });
    assertEqual(routing.ok ? 'accepted' : routing.error.code, 'catalog_cloud_managed', 'POS refuses local routing of a cloud product');
    assertEqual(gwValue('PRAGMA integrity_check'), 'ok', 'gateway SQLite intact');

    await session.stop(pos, { force: false });
    const errors = session.logEntries().filter((e) => e.level === 'Error' || e.level === 'Critical');
    assertEqual(errors.map((e) => e.message), [], 'POS logs: no errors');
  } finally {
    for (const child of [cloud, gateway]) {
      try {
        if (child && child.exitCode === null) execFileSync('taskkill', ['/F', '/PID', String(child.pid)], { stdio: 'ignore' });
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
