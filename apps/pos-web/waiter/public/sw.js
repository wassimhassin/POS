// Phase 2.4E (doc 26): the waiter app's offline shell. The app (html, hashed assets, icons) is kept so that the phone can
// reopen it during a Wi-Fi or gateway interruption; its drafts live in localStorage. Never the API: orders, sessions
// and states always come from the gateway. Pages are network-first (a new version is picked up at once).
const CACHE = 'waiter-shell-v1';
const SHELL = ['/waiter/', '/waiter/manifest.webmanifest', '/waiter/icon.svg'];

async function precache() {
  const cache = await caches.open(CACHE);
  const page = await fetch('/waiter/', { cache: 'no-store' });
  if (!page.ok) return;
  const html = await page.clone().text();
  await cache.put('/waiter/', page);
  const assets = [...html.matchAll(/(?:src|href)="(\/waiter\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await cache.addAll([...SHELL.slice(1), ...assets]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith('/waiter/') || url.pathname.startsWith('/waiter/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((c) => c.put('/waiter/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/waiter/').then((hit) => hit ?? Response.error())),
    );
    return;
  }
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ??
        fetch(request).then((response) => {
          if (response.ok && url.pathname.startsWith('/waiter/assets/')) {
            const copy = response.clone();
            caches.open(CACHE).then((c) => c.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
