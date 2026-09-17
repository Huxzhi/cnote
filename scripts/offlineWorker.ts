/** Only build-owned assets are cached. Vault files and authenticated APIs never enter this cache. */
export function createOfflineWorker(files: string[], version: string): string {
  return `
const PREFIX = 'cnote-shell:' + self.registration.scope + ':';
const CACHE = PREFIX + ${JSON.stringify(version)};
const URLS = ${JSON.stringify(files)}.map(path => new URL(path, self.registration.scope).href);
const SHELL = new URL('index.html', self.registration.scope).href;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(URLS)));
});
// Do not skipWaiting: existing tabs must keep using their matching build.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!url.href.startsWith(self.registration.scope)) return;
  const target = request.mode === 'navigate' ? SHELL : url.href;
  if (!URLS.includes(target)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(target);
    return cached || fetch(request);
  })());
});
`
}
