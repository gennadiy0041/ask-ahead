// Keeps the page itself for offline use. Alerts are never kept here: old alerts must not look new.
const NAME = 'ask-ahead-2';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'dom.js', 'strip.js', 'setup.js', 'places.js', 'icon.svg', 'manifest.webmanifest',
  'core/time.js', 'core/vtec.js', 'core/live.js', 'core/rules.js', 'core/script.js', 'fonts/next.woff2', 'fonts/mono.woff2', 'replay/minneapolis-2023-02.json', 'replay/buffalo-2022-12.json'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('ask-ahead-') && k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(NAME).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r ?? caches.match('index.html'))));
});
