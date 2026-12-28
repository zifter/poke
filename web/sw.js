// Service worker: the app's offline shell and the card image cache.
// Data (catalog, collection) lives in IndexedDB and does not get here.

const VERSION = 'v147';
const SHELL = `shell-${VERSION}`;
const IMAGES = 'card-images';
const SHELL_FILES = ['./', 'index.html', 'intro.js', 'intro-gl.js', 'app.js', 'sharing.js', 'qr.js', 'qr-transfer.js', 'snapshot.js', 'offline-share.js', 'shared.html', 'shared.js', 'telemetry.js', 'feedback.js', 'gallery.js', 'gallery.css', 'promo.css', 'theme.css', 'theme.js', 'camera.js', 'training.js', 'i18n.js', 'langs.js', 'i18n/ru.js', 'i18n/en.js', 'i18n/de.js', 'i18n/fr.js', 'i18n/it.js', 'i18n/es.js', 'i18n/pl.js', 'i18n/el.js', 'i18n/pt.js', 'set-art.js', 'core.js', 'net.js', 'sync-url.js', 'shared-settings.js', 'gemini-retry.js', 'guide.js', 'viewer.js', 'phash.js', 'phash.json', 'embed.js', 'embed.json', 'numstrip.js', 'strip.json', 'backs.json', 'energy.json', 'detect.js', 'recog.js', 'recog-worker.js', 'page-scan.js', 'simd.js', 'simd-wasm.js', 'purchases.js', 'export.js', 'import.js', 'import-ui.js', 'additions.js', 'move.js', 'price-basis.js', 'price-range.js', 'species-value.js', 'price-history.js', 'finishes.js',
  'booster-scan.js', 'booster-compare.js', 'booster-index.json', 'thematic-dex.js', 'back.js', 'binders.js', 'binder3d.js', 'vendor/three.module.min.js', 'vendor/jsQR.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png'];
// The image domain: the public R2 bucket pokedex-images behind the Cloudflare cache. A request here does not invoke the Worker and does not use
// the free tier's 100k requests per day. No image (404) — the Worker /img/ pulls it from the source.
// The domain is unavailable (not connected yet, a DNS failure) — do not try it for 10 minutes, go straight to the Worker.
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
  // API (catalog, Drive, links) — always bypassing the shell cache.
  if (url.origin === self.location.origin && url.pathname.includes('/api/')) return;

  // Card images: from the cache, otherwise from the network, saving them (they never change)
  if (IMAGE_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(IMAGES).then(async cache => {
      // A CORS request (3D binder, canvas) cannot be served an "opaque" response from the cache: then
      // the image is re-requested with CORS and replaces the old entry. A regular <img> takes any.
      const cors = e.request.mode === 'cors';
      const hit = await cache.match(e.request, { ignoreVary: true });
      if (hit && !(cors && hit.type === 'opaque')) return hit;
      // Our mirror first (the same site origin, R2: /img/<host>/<path>) — we do not depend on the source
      // and do not hit CORS; not in the mirror or no network to it — the source, as before.
      if (Date.now() > cdnDownUntil) {
        try {
          const cdn = await fetch(IMAGE_CDN + url.hostname + url.pathname, { mode: 'cors', credentials: 'omit' });
          if (cdn.ok) { cache.put(e.request, cdn.clone()); return cdn; }
        } catch (err) { if (navigator.onLine) cdnDownUntil = Date.now() + 10 * 60 * 1000; }
      }
      try {
        const mirror = await fetch(new URL('img/' + url.hostname + url.pathname, self.registration.scope));
        if (mirror.ok) { cache.put(e.request, mirror.clone()); return mirror; }
      } catch (err) { /* offline — the source or the cache below */ }
      try {
        // cache: 'reload' — bypassing the browser HTTP cache: images.pokemontcg.io without an Origin header answers without
        // CORS and without Vary, and such an entry after a regular <img> would break a CORS request (the image would not load).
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

  // The app shell: network first (so that updates arrive), offline — the cache
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(e.request).then(resp => {
      if (resp.ok) caches.open(SHELL).then(c => c.put(e.request, resp.clone()));
      return resp;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  }
});
