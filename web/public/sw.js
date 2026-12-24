// Offline app shell. Network first for pages, cache first for hashed assets.
const CACHE = 'kb-v1';
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(async c => {
    // Fonts are referenced from CSS, so they are cached on first use by the fetch handler.
    const html = await (await fetch('/', { cache: 'reload' })).text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
    await c.addAll(['/', '/icon.svg', '/manifest.webmanifest', ...assets]);
  }));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // The app keeps its own offline copy of the scorecard; API responses are never cached here.
  if (url.pathname.startsWith('/api/')) return;
  const save = res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return res; };
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(save)));
  } else {
    e.respondWith(fetch(e.request).then(save).catch(() =>
      caches.match(e.request).then(hit => hit || (e.request.mode === 'navigate' ? caches.match('/') : Response.error()))));
  }
});
self.addEventListener('push', e => {
  const d = e.data?.json() ?? { title: 'Krikbuzz Live', body: '' };
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: '/icon-192.png', tag: 'wicket', renotify: true }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => cs[0] ? cs[0].focus() : self.clients.openWindow('/')));
});
