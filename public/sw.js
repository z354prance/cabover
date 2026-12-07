// Lets the Cabover app open without signal. Everything is fetched fresh when there's signal (so updates and other
// people's changes show at once); a copy is kept on the phone for when there isn't. Writes are never cached here:
// the app's outbox holds those. Signing out clears the copy.
const CACHE = 'cabover-2';
const SHELL = ['/', '/app.js', '/app.css', '/theme.css', '/manifest.webmanifest', '/brand/cabover-logo.svg', '/brand/cabover-icon.svg',
  '/js/main.mjs', '/js/screens.mjs', '/js/forms.mjs', '/js/store.mjs', '/js/api.mjs', '/js/outbox.mjs', '/js/ui.mjs', '/js/calc.mjs',
  '/js/prefs.mjs', '/js/tools.mjs', '/js/help.mjs', '/js/dash.mjs'];
// Records and the session are kept so the app can show your numbers offline. Nothing else under /api/.
const KEEP_API = /^\/api\/(session|collection|doc)$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {}))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => {
  if (e.data === 'clear') e.waitUntil(caches.delete(CACHE).then(() => caches.open(CACHE)));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const p = url.pathname;
  if (p.startsWith('/api/') && !KEEP_API.test(p)) return; // events, files, exports: always live
  if (p.startsWith('/vendor/')) return; // big libraries (statement and receipt reading) need signal anyway
  const page = req.mode === 'navigate';
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(page ? '/' : req, copy)).catch(() => {});
      }
      return res;
    } catch (err) {
      const hit = await caches.match(page ? '/' : req, { ignoreVary: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
