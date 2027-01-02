const PREFIX = 'netlab-v';
const CACHE = PREFIX + '6';
const CORE = [
  "./",
  "./app.js",
  "./base.css",
  "./icon.svg",
  "./index.html",
  "./scene.webp",
  "./ipv4.js",
  "./lpm.css",
  "./lpm.js",
  "./manifest.json",
  "./ospf.js",
  "./packets.css",
  "./packets.js",
  "./practice.js",
  "./replay.js",
  "./rip.js",
  "./routing.css",
  "./routing.js",
  "./subnet.css",
  "./subnet.js",
  "./tcp.css",
  "./tcp.js",
  "./workbench.css"
];
const urls = new Set(CORE.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(CORE.map(path =>
    new Request(new URL(path,self.registration.scope),{cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  if (!urls.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok && !response.redirected && !new URL(request.url).search) {
        try { await cache.put(url.href,response.clone()); } catch {}
      }
      return response;
    } catch {
      return (await cache.match(url.href)) || Response.error();
    }
  })());
});
