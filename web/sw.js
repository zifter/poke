// Service worker: офлайн-оболочка приложения и кэш картинок карт.
// Данные (каталог, коллекция) живут в IndexedDB, сюда не попадают.

const VERSION = 'v28';
const SHELL = `shell-${VERSION}`;
const IMAGES = 'card-images';
const SHELL_FILES = ['./', 'index.html', 'app.js', 'set-art.js', 'core.js', 'net.js', 'shared-settings.js', 'gemini-retry.js', 'guide.js', 'viewer.js', 'phash.js', 'phash.json', 'detect.js', 'purchases.js',
  'booster-scan.js', 'booster-compare.js', 'booster-index.json', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png'];
const IMAGE_HOSTS = ['images.pokemontcg.io', 'images.scrydex.com', 'assets.tcgdex.net'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  // Картинки карт: из кэша, иначе из сети с сохранением (не меняются никогда)
  if (IMAGE_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(IMAGES).then(async cache => {
      const hit = await cache.match(e.request);
      if (hit) return hit;
      try {
        const resp = await fetch(e.request, { mode: 'no-cors' });
        cache.put(e.request, resp.clone());
        return resp;
      } catch (err) {
        return new Response('', { status: 504 });
      }
    }));
    return;
  }

  // Оболочка приложения: сначала сеть (чтобы обновления доезжали), без сети — кэш
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(e.request).then(resp => {
      if (resp.ok) caches.open(SHELL).then(c => c.put(e.request, resp.clone()));
      return resp;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  }
});
