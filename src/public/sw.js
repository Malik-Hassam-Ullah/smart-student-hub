const CACHE_NAME = 'studyhub-v3';
const OFFLINE_URL = '/offline';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll([OFFLINE_URL, '/css/style.css', '/css/portal.css', '/js/main.js', '/img/mark.svg']))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([caches.delete('studyhub-v1'), caches.delete('studyhub-v2'), self.clients.claim()]));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || /^\/(admin|api)\//.test(url.pathname)) return;
  if (['/css/style.css', '/css/portal.css', '/js/main.js', '/img/mark.svg'].includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname)));
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(OFFLINE_URL))
    );
  }
});
