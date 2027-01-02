const CACHE = 'shengman-v82'
const PRECACHE = ['/manifest.webmanifest', '/icons/icon-192.png']

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PRECACHE)))
  self.skipWaiting()
})
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE && (key.startsWith("shengman-") || key === "frametale-v2")).map(key => caches.delete(key)))),
    self.registration.navigationPreload?.enable(),
  ]))
  self.clients.claim()
})
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return

  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request)))
    return
  }

  // Vite 的带哈希资源内容不变，可直接缓存；其他资源仍优先联网更新。
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/ink-v1/') || url.pathname.startsWith('/face-v1/')) {
    event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
      if (response.ok) caches.open(CACHE).then(cache => cache.put(event.request, response.clone()))
      return response
    })))
    return
  }

  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) caches.open(CACHE).then(cache => cache.put(event.request, response.clone()))
    return response
  }).catch(() => caches.match(event.request)))
})
