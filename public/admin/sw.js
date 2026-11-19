// Service worker do painel: guarda a casca para abrir sem rede (o conteúdo vem sempre da API).
const CACHE = 'mineirao-admin-v15';
const CASCA = ['./', './index.html', './admin.css?v=15', './admin.js?v=15', '../assets/ds.css', '../assets/logo/brasao.js?v=3', '../assets/logo/favicon.png?v=2', './manifest.json'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return; // só a casca, nunca a API nem CDNs
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, r.clone())); return r; })
    .catch(async () => (await caches.match(e.request)) || (e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())));
});
