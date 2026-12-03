// End-to-end check that the draft order survives application restarts.
//
// Launches the real WPF app (isolated data dir via POS_DATA_DIR), drives the React UI through the
// WebView2 DevTools protocol, then closes/kills and relaunches the app and checks the cart was
// restored from SQLite. Requires a Debug build: Release builds strip WEBVIEW2_* variables, so
// remote debugging cannot be enabled there (see release-no-remote-debugging.mjs).
//
// Usage: node tests/e2e/restart-persistence.mjs [path\to\Debug\Pos.Desktop.exe]

import { assertEqual, desktopExe, log, posModule, posTap, randomPort, runTest, sleep, waitUntil } from './lib.mjs';

const exe = desktopExe('Debug', process.argv[2]);
const port = randomPort();

// Phase 2.4C: the ticket of the approved order view, persisted on the till (till.state) without a gateway.
const cartState = (cdp) =>
  cdp.evaluate(`[...document.querySelectorAll('[data-testid="pos"] [data-line]')]
      .map((e) => [e.dataset.line, Number(e.querySelector('[data-qty]').textContent)])`);

const total = (cdp) => cdp.evaluate(`document.querySelector('[data-pos-pay]').textContent.replace(/\\s/g, ' ')`);

const tap = (cdp, productId) => posTap(cdp, productId);

async function waitSaved(cdp) {
  await sleep(400); // let the save start before polling for its completion
  await waitUntil(() => cdp.evaluate(`document.querySelector('[data-testid="pos"]').dataset.saveStatus === 'saved'`), 'save');
}

await runTest('restart-persistence', async (session) => {
  log(`exe: ${exe}`);

  // Run 1: fresh database, build a cart, close normally.
  let app = await session.launch(exe, port);
  await posModule(app.cdp, 'caisse');
  assertEqual(await cartState(app.cdp), [], 'run 1: cart starts empty');
  await tap(app.cdp, 'p-espresso');
  await tap(app.cdp, 'p-espresso');
  await tap(app.cdp, 'p-croissant');
  await waitSaved(app.cdp);
  const expected1 = [['p-espresso', 2], ['p-croissant', 1]];
  assertEqual(await cartState(app.cdp), expected1, 'run 1: cart after taps');
  assertEqual((await total(app.cdp)).includes('7,000'), true, 'run 1: total');
  await session.stop(app, { force: false });

  // Run 2: restored after a normal restart; add an item, then hard-kill the process.
  app = await session.launch(exe, port);
  await waitSaved(app.cdp); // the persisted ticket is loaded (and written back) asynchronously
  assertEqual(await cartState(app.cdp), expected1, 'run 2: cart restored after restart');
  await tap(app.cdp, 'p-pizza');
  await waitSaved(app.cdp);
  await session.stop(app, { force: true });

  // Run 3: acknowledged save survived the forced kill; clear the order.
  app = await session.launch(exe, port);
  await waitSaved(app.cdp); // the persisted ticket is loaded (and written back) asynchronously
  const expected3 = [...expected1, ['p-pizza', 1]];
  assertEqual(await cartState(app.cdp), expected3, 'run 3: cart restored after forced kill');
  assertEqual((await total(app.cdp)).includes('21,000'), true, 'run 3: total');
  await app.cdp.evaluate(`document.querySelector('[data-pos-clear]').click()`);
  await waitSaved(app.cdp);
  await session.stop(app, { force: false });

  // Run 4: cleared order stays cleared.
  app = await session.launch(exe, port);
  await waitSaved(app.cdp); // the persisted ticket is loaded (and written back) asynchronously
  assertEqual(await cartState(app.cdp), [], 'run 4: cleared cart stays empty');
  await session.stop(app, { force: false });

  // Structured logs were written and contain no errors.
  const entries = session.logEntries();
  assertEqual(entries.filter((e) => e.message.startsWith('Application starting')).length, 4, 'log: 4 startups recorded');
  const errors = entries.filter((e) => e.level === 'Error' || e.level === 'Critical');
  assertEqual(errors.map((e) => e.message), [], 'log: no errors');
});
