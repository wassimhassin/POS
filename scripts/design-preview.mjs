// Renders an approved design export for visual comparison (doc 23).
//
// The exports cannot be opened as file:// (their runtime re-fetches the page itself, which browsers refuse for file URLs),
// so this serves the design folder READ-ONLY on loopback and drives headless Edge over CDP. Screenshots are of the page
// only (Page.captureScreenshot), never of the desktop. The design folders are never written to.
//
// Usage:
//   node scripts/design-preview.mjs serve [pos|dashboard]                      → prints the URL, serves until Ctrl+C
//   node scripts/design-preview.mjs shoot <outDir> [pos|dashboard] [steps.json] → screenshots at the reference sizes
//
// steps.json (optional): [{ "name": "checkout", "click": ["Encaisser"], "wait": 900, "sizes": ["1366x768"] }, …]
// "click" lists button labels (text prefix) clicked in order; "eval" may hold a JS expression to run instead.

import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Cdp, repoRoot, sleep, waitUntil } from '../tests/e2e/lib.mjs';

export const DESIGNS = {
  pos: { dir: path.join(repoRoot, 'Premium Café POS Interface'), page: 'Caisse Dar Yasmine.dc.html' },
  dashboard: { dir: path.join(repoRoot, 'Premium POS Owner Dashboard'), page: null },
};
export const SIZES = ['1024x768', '1280x800', '1366x768', '1440x900', '1920x1080'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };

/** Serves `dir` read-only on 127.0.0.1 (GET/HEAD only, no directory listing, no path escape). */
export function serveDesign(dir) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    const file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

function edgePath() {
  return [
    path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].find((p) => existsSync(p));
}

/** Opens `url` in a throwaway headless Edge and returns { cdp, close }. */
export async function openHeadless(url, profileDir, size = '1366x768') {
  const [w, h] = size.split('x').map(Number);
  const port = 9300 + Math.floor(Math.random() * 500);
  const edge = spawn(edgePath(), [`--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--headless=new', '--no-first-run',
    '--no-default-browser-check', `--window-size=${w},${h}`, url], { stdio: 'ignore' });
  const target = await waitUntil(async () => {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return list.find((t) => t.type === 'page');
    } catch {
      return null;
    }
  }, 'headless Edge page');
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  const close = () => {
    cdp.close();
    try {
      execFileSync('taskkill', ['/F', '/T', '/PID', String(edge.pid)], { stdio: 'ignore' });
    } catch {
      /* gone */
    }
  };
  return { cdp, close };
}

export async function screenshot(cdp, file) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }); // the page only
  writeFileSync(file, Buffer.from(data, 'base64'));
}

export async function clickLabel(cdp, label) {
  return cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button,[role="button"]')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)}) && x.offsetParent !== null); if (!b) return false; b.click(); return true; })()`);
}

async function main() {
  const [mode = 'serve', a, b, c] = process.argv.slice(2);
  const which = (mode === 'serve' ? a : b) ?? 'pos';
  const design = DESIGNS[which];
  if (!design?.page) throw new Error(`Unknown or unsupported design: ${which}`);
  const { server, port } = await serveDesign(design.dir);
  const url = `http://127.0.0.1:${port}/${encodeURIComponent(design.page)}`;
  if (mode === 'serve') {
    console.log(url);
    return;
  }
  const out = path.resolve(a);
  mkdirSync(out, { recursive: true });
  const steps = c ? JSON.parse(readFileSync(c, 'utf8')) : [{ name: 'home', click: [] }];
  try {
    for (const step of steps) {
      for (const size of step.sizes ?? SIZES) {
        const { cdp, close } = await openHeadless(url, path.join(out, '.edge-profile'), size);
        try {
          // The export compiles its sources in the browser: wait for the first rendered controls.
          await waitUntil(() => cdp.evaluate(`document.querySelectorAll('button').length > 5`), 'design rendered', 60_000);
          await sleep(1200);
          for (const label of step.click ?? []) {
            if (!(await clickLabel(cdp, label))) throw new Error(`${step.name}: button « ${label} » not found`);
            await sleep(step.wait ?? 900);
          }
          if (step.eval) await cdp.evaluate(step.eval);
          await sleep(step.settle ?? 600);
          await screenshot(cdp, path.join(out, `${step.name}-${size}.png`));
          console.log(`${step.name}-${size}.png`);
        } finally {
          close();
        }
      }
    }
  } finally {
    server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
