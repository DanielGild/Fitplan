// Offline-Unterstützung: App-Dateien werden beim Installieren zwischengespeichert.
// Strategie "stale-while-revalidate": sofort aus dem Cache, im Hintergrund aktualisieren.
// Neue Versionen sind daher beim übernächsten Öffnen aktiv. Bei größeren Änderungen
// CACHE hochzählen, dann werden alte Dateien sauber entfernt.

const CACHE = 'fitplan-v7';
const FILES = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/parser.js',
  './js/dates.js',
  './js/logic.js',
  './js/store.js',
  './js/scale.js',
  './js/richtext.js',
  './manifest.webmanifest',
  './beispiel-plan.md',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      const res = await network;
      return res || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error());
    }),
  );
});
