// Service worker: офлайн-оболочка приложения и кэш картинок карт.
// Данные (каталог, коллекция) живут в IndexedDB, сюда не попадают.

const VERSION = 'v100';
const SHELL = `shell-${VERSION}`;
const IMAGES = 'card-images';
const SHELL_FILES = ['./', 'index.html', 'app.js', 'sharing.js', 'shared.html', 'shared.js', 'trade.js', 'turnstile.js', 'telemetry.js', 'feedback.js', 'gallery.js', 'gallery.css', 'promo.css', 'theme.css', 'theme.js', 'camera.js', 'training.js', 'i18n.js', 'langs.js', 'i18n/ru.js', 'i18n/en.js', 'i18n/de.js', 'i18n/fr.js', 'i18n/it.js', 'i18n/es.js', 'i18n/pl.js', 'i18n/el.js', 'i18n/pt.js', 'set-art.js', 'core.js', 'net.js', 'sync-url.js', 'shared-settings.js', 'gemini-retry.js', 'guide.js', 'viewer.js', 'phash.js', 'phash.json', 'embed.js', 'embed.json', 'numstrip.js', 'strip.json', 'detect.js', 'recog.js', 'recog-worker.js', 'simd.js', 'simd-wasm.js', 'purchases.js', 'export.js', 'move.js', 'price-basis.js', 'finishes.js',
  'booster-scan.js', 'booster-compare.js', 'booster-index.json', 'thematic-dex.js', 'back.js', 'binders.js', 'binder3d.js', 'vendor/three.module.min.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png'];
// Домен картинок: публичный бакет R2 pokedex-images за кэшем Cloudflare. Запрос сюда не вызывает Worker и не тратит
// 100 тыс. запросов в сутки бесплатного тарифа. Нет картинки (404) — Worker /img/ догружает её у источника.
// Домен недоступен (ещё не подключён, сбой DNS) — 10 минут не пробуем, идём сразу в Worker.
const IMAGE_CDN = 'https://img.poke.zifter.dev/';
let cdnDownUntil = 0;
const IMAGE_HOSTS = ['images.pokemontcg.io', 'images.scrydex.com', 'assets.tcgdex.net', 'tcgplayer-cdn.tcgplayer.com'];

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
  // API (каталог, Drive, ссылки, /api/config) — всегда мимо кэша оболочки.
  if (url.origin === self.location.origin && url.pathname.includes('/api/')) return;

  // Картинки карт: из кэша, иначе из сети с сохранением (не меняются никогда)
  if (IMAGE_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(IMAGES).then(async cache => {
      // CORS-запрос (3D-биндер, canvas) нельзя обслужить «непрозрачным» ответом из кэша: тогда
      // картинка перезапрашивается с CORS и заменяет старую запись. Обычный <img> берёт любую.
      const cors = e.request.mode === 'cors';
      const hit = await cache.match(e.request, { ignoreVary: true });
      if (hit && !(cors && hit.type === 'opaque')) return hit;
      // Сначала наше зеркало (тот же адрес сайта, R2: /img/<host>/<путь>) — не зависим от источника
      // и не упираемся в CORS; нет в зеркале или нет сети до него — источник, как раньше.
      if (Date.now() > cdnDownUntil) {
        try {
          const cdn = await fetch(IMAGE_CDN + url.hostname + url.pathname, { mode: 'cors', credentials: 'omit' });
          if (cdn.ok) { cache.put(e.request, cdn.clone()); return cdn; }
        } catch (err) { if (navigator.onLine) cdnDownUntil = Date.now() + 10 * 60 * 1000; }
      }
      try {
        const mirror = await fetch(new URL('img/' + url.hostname + url.pathname, self.registration.scope));
        if (mirror.ok) { cache.put(e.request, mirror.clone()); return mirror; }
      } catch (err) { /* без сети — ниже источник или кэш */ }
      try {
        // cache: 'reload' — мимо HTTP-кэша браузера: images.pokemontcg.io без заголовка Origin отвечает без
        // CORS и без Vary, и такая запись после обычного <img> ломала бы CORS-запрос (картинка не грузилась).
        const resp = cors ? await fetch(e.request.url, { mode: 'cors', credentials: 'omit', cache: 'reload' })
                          : await fetch(e.request, { mode: 'no-cors' });
        if (resp.ok || resp.type === 'opaque') cache.put(e.request, resp.clone());
        return resp;
      } catch (err) {
        return hit || new Response('', { status: 504 });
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
