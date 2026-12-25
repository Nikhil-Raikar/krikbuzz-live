// Offline app shell. Network first for pages, cache first for hashed assets.
const CACHE = 'kb-v2';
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
// Ask an open tab to play the real six / wicket sound; it answers whether it could.
const askToPlay = (client, alert) => new Promise(resolve => {
  const channel = new MessageChannel();
  const timer = setTimeout(() => resolve(false), 800);
  channel.port1.onmessage = e => { clearTimeout(timer); resolve(Boolean(e.data.played)); };
  client.postMessage({ type: 'alert', alert }, [channel.port2]);
});

async function onPush(d) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const played = (await Promise.all(windows.map(w => askToPlay(w, d)))).some(Boolean);
  const tag = `kb-${d.matchId}-${d.seq}`;
  await self.registration.showNotification(d.title, {
    body: d.body, tag, icon: `/alert-${d.kind}.png`, badge: '/icon-192.png',
    // The system sound only plays when no open tab could make the noise. ("vibrate" is not allowed with "silent".)
    ...(played ? { silent: true } : { vibrate: d.kind === 'wicket' ? [200, 80, 200, 80, 400] : [80, 40, 80, 40, 200] }),
  });
  // Someone watching this very screen does not need a banner on top of it.
  if (d.matchId !== 'test' && windows.some(w => w.visibilityState === 'visible'))
    (await self.registration.getNotifications({ tag })).forEach(n => n.close());
}

self.addEventListener('push', e => { if (e.data) e.waitUntil(onPush(e.data.json())); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => cs[0] ? cs[0].focus() : self.clients.openWindow('/')));
});
