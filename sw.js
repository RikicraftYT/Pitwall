/* ==========================================================
   Service worker: fa aprire l'app anche senza rete.

   - File dell'app (HTML, CSS, JS, manifest): prima la rete, così le
     modifiche arrivano subito; se la rete non risponde entro pochi
     secondi, la copia salvata.
   - Font, bandiere e icone: prima la copia salvata (non cambiano).
   - Dati (data/*.json) e API esterne: passano senza toccarli.
     Offline ci pensa la cache dell'app (js/core/cache.js), che tiene
     l'ultima copia di calendari e classifiche.

   Cambiando VERSION si buttano le copie salvate dalla versione precedente.
   ========================================================== */

const VERSION = 'pitwall-v2';
const NETWORK_TIMEOUT = 4000;

// Tutto ciò che serve per aprire l'app; le bandiere si salvano quando servono
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'assets/fonts/geist-latin-var.woff2',
  'assets/fonts/unbounded-latin-var.woff2',
  'assets/icon-180.png',
  'assets/icon-512.png',
  'js/core/config.js',
  'js/core/utils.js',
  'js/core/cache.js',
  'js/core/titles.js',
  'js/core/progress.js',
  'js/api/jolpica.js',
  'js/api/openf1.js',
  'js/api/paddock-data.js',
  'js/api/weather.js',
  'js/series/registry.js',
  'js/series/f1.js',
  'js/series/robot-series.js',
  'js/series/motogp.js',
  'js/series/sbk.js',
  'js/ui/views.js',
  'js/app.js',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION)
      .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // API di F1: niente da fare
  const path = url.pathname.slice(self.registration.scope.length - self.location.origin.length);
  if (path.startsWith('data/')) return;                      // dati del robot: ci pensa l'app

  if (/^assets\//.test(path)) event.respondWith(cacheFirst(req));
  else event.respondWith(networkFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(VERSION);
  // La pagina si apre con indirizzi diversi (/, /index.html, /?x): sono tutti la stessa pagina
  const key = req.mode === 'navigate' ? 'index.html' : req;
  const net = fetch(req).then(res => {
    if (res.ok) cache.put(key, res.clone());
    return res;
  });
  try {
    return await withTimeout(net, NETWORK_TIMEOUT);
  } catch (err) {
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    return net;           // niente in memoria: si aspetta la rete, anche se lenta
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(r => { clearTimeout(t); resolve(r); }, e => { clearTimeout(t); reject(e); });
  });
}
