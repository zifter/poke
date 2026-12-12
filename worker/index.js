// Worker PWA: статика из web/ отдаётся платформой (assets) без запуска этого кода; сюда попадают
// пути из assets.run_worker_first (редирект прежнего адреса, ниже) и пути, которых нет среди файлов: зеркало картинок карт /img/<host>/<путь> и приём фото /api/photo.
// Ключ R2 = адрес картинки у источника без схемы: images.pokemontcg.io/pgo/17.png.
// Нет в бакете → скачиваем у источника (только разрешённые хосты), отсеиваем рубашку-заглушку,
// кладём в бакет и отдаём. Так зеркало дополняется само (новые сеты, большие картинки).

import { driveRoute, json } from './google-auth.js';
import { revokedKey, routeStore } from './google-collection.js';
export { DriveAccount } from './google-collection.js';
import { feedbackRoute } from './feedback.js';
import { checkUsage } from './usage-alert.js';
import { edgeStatic, readLimited, sameSecret, tooLarge } from './edge.js';
export { Feedback } from './feedback.js';

const HOSTS = new Set(['images.pokemontcg.io', 'images.scrydex.com', 'assets.tcgdex.net', 'tcgplayer-cdn.tcgplayer.com']);
// Заглушки scrydex на несуществующий номер: своя картинка у каждого размера (small, medium, large, logo).
export const PLACEHOLDER_MD5 = new Set(['f294d6fb8b51e54d7fb2df30fd76d283', '4539d12ff1be1eadd275a4593c6975ee',
  '66788e2bfb19d923b2dbd2ebe52ad82c', '3ac990843d55bc5ad514726bef93dff5']);
const KEEP = 'public, max-age=31536000, immutable';
const IMAGE_MAX = 8 << 20;   // larger source images are not mirrored
// Типы, которые зеркало принимает у источника и отдаёт. SVG и прочее не принимаются: ответ идёт с адреса приложения.
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
// Догрузка у источника — только для адресов вида каталога, иначе бакет можно наполнять чужими картинками
// (у CDN TCGplayer миллионы товаров любых игр). Остальное отдаётся только если уже лежит в бакете
// (TCGplayer: энергии без номера заливает make images).
const FILL = {
  'images.pokemontcg.io': /^[a-z0-9]{1,16}\/[A-Za-z0-9_!?-]{1,24}\.png$/,
  'images.scrydex.com': /^pokemon\/[a-z0-9.]{1,16}-[A-Za-z0-9]{1,16}\/(?:small|medium|large|logo|symbol)$/,
  'assets.tcgdex.net': /^en\/[a-z0-9.-]{1,24}\/[a-z0-9.-]{1,24}(?:\/[A-Za-z0-9.-]{1,16})?\/(?:low|high|logo|symbol)\.(?:webp|png|jpg)$/,
};
export const canFill = key => FILL[key.split('/')[0]]?.test(key.slice(key.indexOf('/') + 1)) === true;

// Индекс картинок каталога: catalog/image-keys.json = {"stems":" <основа> <основа> … "}. Основа — адрес картинки
// без схемы и без размера/расширения (images.pokemontcg.io/sv1/1, images.scrydex.com/pokemon/mep-79,
// assets.tcgdex.net/en/sv/svp/166). Индекс присылает Apps Script вместе с каталогом (pushCatalog) или забирает Cron.
// Догружается только картинка карты из индекса (любой размер) и логотип/символ сета, у которого в индексе есть карты.
// Индекса ещё нет (Apps Script не обновлён) — как раньше, по шаблону FILL.
// Та же регулярка — в src/Code.js (IMAGE_STEM); tools/test_mirror.py сверяет.
export const IMAGE_STEM = /(?:_hires\.png|\.png|\/(?:small|medium|large)|\/(?:low|high)\.(?:webp|png|jpg))$/;
export const IMAGE_KEYS = 'catalog/image-keys.json';
const KEYS_TTL = 10 * 60 * 1000;
let keysCache = { at: 0, text: null };
export const resetImageKeys = () => { keysCache = { at: 0, text: null }; };

async function imageKeys(env) {
  if (Date.now() - keysCache.at < KEYS_TTL) return keysCache.text;
  let text = null;
  try {
    const obj = await env.IMG.get(IMAGE_KEYS);
    text = obj ? await obj.text() : null;
  } catch { return keysCache.text; }   // R2 недоступен — прежний индекс
  keysCache = { at: Date.now(), text };
  return text;
}

/** Есть ли картинка в индексе каталога: карта — точная основа, логотип/символ — сет с картами в индексе. */
export function inCatalog(key, text) {
  const [host] = key.split('/');
  const path = key.slice(host.length + 1);
  let set;
  if (host === 'images.pokemontcg.io') set = /^([a-z0-9]+)\/(?:logo|symbol)\.png$/.exec(path)?.[1] && host + '/' + path.split('/')[0] + '/';
  else if (host === 'images.scrydex.com') set = /^pokemon\/([a-z0-9.]+)-(?:logo|symbol)\/(?:logo|symbol)$/.exec(path) && host + '/pokemon/' + path.split('/')[1].replace(/-(?:logo|symbol)$/, '') + '-';
  else if (host === 'assets.tcgdex.net') set = /^en\/[a-z0-9.-]+\/[a-z0-9.-]+\/(?:logo|symbol)\.(?:webp|png|jpg)$/.test(path) && key.replace(/[^/]+$/, '');
  if (set) return text.includes(' ' + set);
  const stem = key.replace(IMAGE_STEM, '');
  return stem !== key && text.includes(' ' + stem + ' ');
}

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const typeOf = key => /\.webp$/i.test(key) ? 'image/webp' : /\.jpe?g$/i.test(key) ? 'image/jpeg' : 'image/png';

function reply(body, type, extra = {}) {
  return new Response(body, { headers: { 'content-type': type, 'cache-control': KEEP, 'access-control-allow-origin': '*', ...extra } });
}
// 404 зеркала можно кэшировать в браузере ненадолго: клиент всё равно пойдёт к источнику.
const missing = (cache = 'no-store') => new Response('not found', { status: 404, headers: { 'cache-control': cache, 'access-control-allow-origin': '*' } });
const NEGATIVE_TTL = 3600;
const negativeKey = key => new Request('https://img-miss.internal/' + encodeURIComponent(key));

// Картинки обычно идут с домена R2 (IMAGE_CDN в sw.js) мимо Worker; сюда — промахи зеркала и старые PWA.
// Чужой сайт не может встроить /img/ как бесплатный CDN: запрос с Referer другого сайта отклоняется
// (без Referer — пропускаем: так ходят service worker и приватные браузеры).
const OWN_HOSTS = new Set(['cards.zifter.dev', 'poke.zifter.dev', 'localhost', '127.0.0.1']);
export function foreignReferer(request) {
  const referer = request.headers.get('referer');
  if (!referer) return false;
  try {
    const host = new URL(referer).hostname;
    return !OWN_HOSTS.has(host) && host !== new URL(request.url).hostname;
  } catch { return true; }
}

// Ключ ограничения частоты: IPv4 целиком, IPv6 — сеть /64 (столько обычно выдаётся одному абоненту).
export function clientKey(request) {
  const ip = request.headers.get('cf-connecting-ip') || '';
  if (!ip.includes(':')) return ip || 'unknown';
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

export async function limited(binding, key) {
  if (!binding?.limit) return false;
  try { return !(await binding.limit({ key })).success; } catch { return false; }
}

export async function serveImage(request, env, ctx) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method', { status: 405 });
  if (foreignReferer(request)) return new Response('forbidden', { status: 403, headers: { 'cache-control': 'no-store' } });
  const url = new URL(request.url);
  let key;
  try { key = decodeURIComponent(url.pathname.slice('/img/'.length)); } catch { return missing(); }
  if (!HOSTS.has(key.split('/')[0]) || key.includes('..') || url.search) return missing();
  if (await limited(env.IMG_LIMIT, clientKey(request))) {
    return new Response('rate', { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': '60', 'access-control-allow-origin': '*' } });
  }
  const obj = await env.IMG.get(key);
  if (obj) {
    const type = obj.httpMetadata?.contentType;
    return reply(request.method === 'HEAD' ? null : obj.body, IMAGE_TYPES.has(type) ? type : typeOf(key), { etag: obj.httpEtag, 'x-mirror': 'hit' });
  }
  if (!canFill(key)) return missing();
  const index = await imageKeys(env);
  if (index && !inCatalog(key, index)) return missing('public, max-age=' + NEGATIVE_TTL);
  // Недавний отказ источника (нет картинки, заглушка) помним час в дата-центре: повтор не идёт к источнику.
  const cache = globalThis.caches?.default;
  if (cache && await cache.match(negativeKey(key)).catch(() => null)) return missing('public, max-age=' + NEGATIVE_TTL);
  const refuse = () => {
    const save = cache?.put(negativeKey(key), new Response('', { headers: { 'cache-control': 'public, max-age=' + NEGATIVE_TTL } })).catch(() => {});
    if (save && ctx?.waitUntil) ctx.waitUntil(save);
    return missing('public, max-age=' + NEGATIVE_TTL);
  };
  let src;
  try { src = await fetch('https://' + key, { headers: { 'user-agent': 'pokemon-collection-mirror/1' } }); } catch { return missing(); }
  const type = (src.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!src.ok || !IMAGE_TYPES.has(type)) return refuse();
  const bytes = await readLimited(src, IMAGE_MAX);
  if (!bytes) return refuse();
  const body = bytes.buffer;
  if (PLACEHOLDER_MD5.has(hex(await crypto.subtle.digest('MD5', body)))) return refuse();
  await env.IMG.put(key, body, { httpMetadata: { contentType: type, cacheControl: KEEP } });
  return reply(request.method === 'HEAD' ? null : body, type, { 'x-mirror': 'filled' });
}

// Cron: разово убрать из бакета заглушки scrydex, догруженные до проверки всех размеров. ETag объекта R2,
// записанного одним PUT, — MD5 содержимого. По 1000 ключей за запуск; курсор — в служебном ключе (через /img/ не читается).
const PURGE_CURSOR = 'mirror/purge-placeholders';
export async function purgePlaceholders(env) {
  if (!env.IMG?.list) return 0;
  const state = await env.IMG.get(PURGE_CURSOR).then(o => o?.json()).catch(() => null);
  if (state?.done) return 0;
  const page = await env.IMG.list({ prefix: 'images.scrydex.com/', limit: 1000, cursor: state?.cursor || undefined });
  const junk = page.objects.filter(o => PLACEHOLDER_MD5.has(String(o.etag || '').replace(/"/g, ''))).map(o => o.key);
  if (junk.length) await env.IMG.delete(junk);
  await env.IMG.put(PURGE_CURSOR, JSON.stringify(page.truncated ? { cursor: page.cursor } : { done: Date.now() }));
  if (junk.length) console.log(JSON.stringify({ mirror_purge: junk.length }));
  return junk.length;
}

// ---------- Обучающий набор фото: POST /api/photo (закрытый бакет PHOTOS, наружу не раздаётся) ----------
// multipart: photo (JPEG <= 8 MB), meta (JSON <= 256 KB). The sync token comes in Authorization: Bearer;
// everything is checked before the body is parsed: size (Content-Length), token format, PHOTO_LIMIT per IP, the token.
// With the SYNC_TOKEN_SHA256 secret (hex SHA-256 of the token) the Worker checks the token itself; otherwise a status
// request goes to the backend and the answer is kept for 10 minutes (good and bad: a repeated bad token skips Apps Script).

const PHOTO_MAX = 8 << 20, META_MAX = 256 << 10, TOKEN_TTL = 10 * 60 * 1000;
export const PHOTO_BODY_MAX = PHOTO_MAX + META_MAX + (64 << 10);   // photo + meta + multipart overhead
const goodTokens = new Map(), badTokens = new Map();   // sha256(token) -> time of the check
const answer = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{16,200}$/;

async function tokenOk(token, env) {
  if (!TOKEN_FORMAT.test(token)) return false;
  const key = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  if (env.SYNC_TOKEN_SHA256) return sameSecret(key, String(env.SYNC_TOKEN_SHA256).trim().toLowerCase());
  if (!env.SYNC_URL) return false;
  const now = Date.now();
  if (now - (goodTokens.get(key) || 0) < TOKEN_TTL) return true;
  if (now - (badTokens.get(key) || 0) < TOKEN_TTL) return false;
  try {
    const r = await fetch(env.SYNC_URL, { method: 'POST', headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ action: 'status', token }), redirect: 'follow', signal: AbortSignal.timeout(20000) });
    if (!(await r.json()).ok) {
      if (badTokens.size > 1000) badTokens.clear();
      badTokens.set(key, now);
      return false;
    }
  } catch { return false; }
  goodTokens.set(key, now);
  return true;
}

export async function savePhoto(request, env) {
  if (request.method !== 'POST') return answer(405, { ok: false, error: 'method' });
  const length = Number(request.headers.get('content-length'));
  if (!request.headers.get('content-length') || !Number.isInteger(length) || length < 0) return answer(411, { ok: false, error: 'length' });
  if (length > PHOTO_BODY_MAX) return answer(413, { ok: false, error: 'too-large' });
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!TOKEN_FORMAT.test(token)) return answer(401, { ok: false, error: 'bad token' });
  if (await limited(env.PHOTO_LIMIT, clientKey(request))) return answer(429, { ok: false, error: 'rate' });
  if (!(await tokenOk(token, env))) return answer(401, { ok: false, error: 'bad token' });
  const raw = await readLimited(request, PHOTO_BODY_MAX);
  if (!raw) return tooLarge();
  let form;
  try { form = await new Response(raw, { headers: { 'content-type': request.headers.get('content-type') || '' } }).formData(); }
  catch { return answer(400, { ok: false, error: 'form' }); }
  const photo = form.get('photo'), metaText = String(form.get('meta') || '');
  if (!photo || typeof photo === 'string' || photo.size > PHOTO_MAX || photo.size < 100) return answer(400, { ok: false, error: 'photo' });
  const bytes = await photo.arrayBuffer();
  if (new Uint8Array(bytes, 0, 3).join() !== '255,216,255') return answer(400, { ok: false, error: 'jpeg' });
  let meta;
  try { meta = JSON.parse(metaText); } catch { return answer(400, { ok: false, error: 'meta' }); }
  if (metaText.length > META_MAX || !meta || typeof meta !== 'object' || Array.isArray(meta)) return answer(400, { ok: false, error: 'meta' });
  // Установленная старая PWA могла прислать и отклонённый снимок.
  if (meta.outcome !== 'added') return answer(400, { ok: false, error: 'outcome' });
  const kind = meta.kind === 'booster' ? 'booster' : 'cards';
  const id = new Date().toISOString().slice(0, 10).replace(/-/g, '/') + '/' + crypto.randomUUID();
  const base = `photos/${kind}/${id}`;
  await env.PHOTOS.put(base + '.jpg', bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  await env.PHOTOS.put(base + '.json', JSON.stringify({ ...meta, received_at: Date.now() }), { httpMetadata: { contentType: 'application/json' } });
  return answer(200, { ok: true, id: base });
}

// ---------- Публичный каталог: снимок в R2 вместо Apps Script на каждый промах ----------
// Снимки catalog/catalog.json и catalog/price-ranks.json в R2. Обычно их присылает сам Apps Script после
// обновления: PUT /api/catalog (или /api/price-ranks) с Bearer-токеном CATALOG_PUSH_TOKEN, Content-Length и
// X-Content-SHA256. Тело идёт в R2 потоком, не собираясь в памяти Worker; целостность сверяет R2 по SHA-256.
// Так CPU Worker не зависит от размера каталога (прежний Cron собирал 6 МБ и тратил 8,8–15,5 мс при лимите 10 мс).
// Часовой Cron (wrangler.jsonc → triggers) — запасной путь: забирает снимок у Apps Script сам, только если
// присланному больше CATALOG_STALE (Apps Script не настроен или не отправил). Запрос посетителя:
// Cache API дата-центра → R2 → Apps Script (только пока снимка нет; ответ сразу сохраняется в R2).
// Снимок, который забирает Worker, не разбирается: проверяются статус, тип, начало и конец JSON, размер.

const CATALOG = {
  '/api/catalog': { key: 'catalog/catalog.json', query: '?catalog=1', prefix: '{"ok":true', min: 1000 },
  '/api/price-ranks': { key: 'catalog/price-ranks.json', query: '?priceRanks=1', prefix: '{"ranks":', min: 10 },
  // Индекс картинок для зеркала (см. inCatalog): только приём и Cron, наружу через GET не отдаётся.
  '/api/image-keys': { key: IMAGE_KEYS, query: '?imageKeys=1', prefix: '{"stems":"', min: 10, internal: true },
};
const CATALOG_AGE = 3600;
const CATALOG_STALE = 3 * 3600e3;          // Cron забирает сам, если присланному снимку больше 3 ч
const CATALOG_MAX = 64 * 1024 * 1024;      // предел присылаемого снимка (сейчас ~6 МБ)

export function catalogLooksValid(bytes, spec) {
  if (bytes.byteLength < spec.min) return false;
  const view = new Uint8Array(bytes);
  const head = new TextDecoder().decode(view.subarray(0, 32)).replace(/\s/g, '');
  let end = view.length - 1;
  while (end > 0 && view[end] <= 32) end--;
  return head.startsWith(spec.prefix) && view[end] === 125;   // «}»
}

// Apps Script serves the snapshot only with the secret (the same CATALOG_PUSH_TOKEN): POST {action: 'catalogSnapshot', which, key},
// the secret in the body, not the URL. An old Apps Script (before the update) only knows GET ?catalog=1, kept as a fallback.
async function fetchCatalog(env, spec) {
  const read = async upstream => {
    if (!upstream.ok || !upstream.headers.get('content-type')?.includes('application/json')) return null;
    const bytes = await readLimited(upstream, CATALOG_MAX);
    return bytes && catalogLooksValid(bytes.buffer, spec) ? bytes.buffer : null;
  };
  if (env.CATALOG_PUSH_TOKEN) {
    const which = spec.query.slice(1).split('=')[0];
    const bytes = await read(await fetch(env.SYNC_URL, { method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(45000),
      headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ action: 'catalogSnapshot', which, key: env.CATALOG_PUSH_TOKEN }) }));
    if (bytes) return bytes;
  }
  const source = new URL(env.SYNC_URL);
  source.search = spec.query;
  return read(await fetch(source.href, { redirect: 'follow', signal: AbortSignal.timeout(45000) }));
}

async function storeCatalog(env, spec, bytes, source = 'pull', sha256) {
  await env.IMG.put(spec.key, bytes, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
    customMetadata: { fetched_at: String(Date.now()), source },
    ...(sha256 ? { sha256 } : {}),
  });
}


// Снимок от Apps Script: PUT с Bearer-токеном, известной длиной и SHA-256; тело потоком в R2.
// Проверка начала и конца JSON — на стороне Apps Script (он сам собрал снимок), здесь — токен, тип, размер, хэш.
async function receiveCatalog(request, env, spec) {
  if (!env.CATALOG_PUSH_TOKEN) return answer(404, { ok: false });
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ') || !await sameSecret(auth.slice(7), env.CATALOG_PUSH_TOKEN)) return answer(403, { ok: false });
  if (!request.headers.get('content-type')?.includes('application/json')) return answer(415, { ok: false });
  const length = Number(request.headers.get('content-length'));
  if (!Number.isInteger(length) || length < spec.min) return answer(411, { ok: false });
  if (length > CATALOG_MAX) return answer(413, { ok: false });
  const sha256 = (request.headers.get('x-content-sha256') || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) return answer(400, { ok: false, error: 'sha256' });
  try {
    await storeCatalog(env, spec, request.body, 'push', sha256);
  } catch {
    return answer(422, { ok: false });   // хэш не сошёлся или тело оборвалось — прежний снимок цел
  }
  return answer(200, { ok: true, bytes: length });
}

// Снимок свежий, если его прислали или забрали меньше maxAge назад.
async function catalogFresh(env, spec, maxAge) {
  try {
    const head = await env.IMG.head?.(spec.key);
    const at = Number(head?.customMetadata?.fetched_at);
    return Boolean(at) && Date.now() - at < maxAge;
  } catch { return false; }
}

// Cron: обновить оба снимка у Apps Script. Ошибка источника не трогает прежний снимок.
// maxAge — не трогать снимок моложе этого (его прислал Apps Script); 0 — обновить всегда.
export async function refreshCatalog(env, maxAge = 0) {
  const result = {};
  for (const [path, spec] of Object.entries(CATALOG)) {
    try {
      if (maxAge && await catalogFresh(env, spec, maxAge)) { result[path] = -1; continue; }
      const bytes = env.SYNC_URL && await fetchCatalog(env, spec);
      if (bytes) await storeCatalog(env, spec, bytes);
      result[path] = bytes ? bytes.byteLength : 0;
    } catch { result[path] = 0; }
  }
  return result;
}

function catalogResponse(body, etag, source, fetchedAt) {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=' + CATALOG_AGE, 'x-catalog': source };
  if (etag) headers.etag = etag;
  if (fetchedAt) headers['x-catalog-fetched'] = new Date(Number(fetchedAt)).toISOString();
  return new Response(body, { headers });
}

async function serveCatalog(request, env, ctx, path) {
  const spec = CATALOG[path];
  if (request.method === 'PUT') {
    const result = await receiveCatalog(request, env, spec);
    if (spec.key === IMAGE_KEYS && result.ok) resetImageKeys();
    return result;
  }
  if (request.method !== 'GET' || spec.internal) return answer(405, { ok: false });
  // Запрос фиксирован. Параметры, cookies и заголовки посетителя не передаются в Apps Script.
  const key = new Request(new URL(path, request.url));
  const inm = request.headers.get('if-none-match');
  const cached = await caches.default.match(key);
  if (cached) {
    if (inm && cached.headers.get('etag') === inm) return new Response(null, { status: 304, headers: { etag: inm, 'cache-control': 'public, max-age=' + CATALOG_AGE } });
    // Cache API отдаёт Cache-Control, переписанный настройкой зоны Browser Cache TTL; возвращаем свой час.
    const response = new Response(cached.body, cached);
    response.headers.set('cache-control', 'public, max-age=' + CATALOG_AGE);
    return response;
  }
  try {
    const obj = await env.IMG.get(spec.key);
    if (obj) {
      const response = catalogResponse(obj.body, obj.httpEtag, 'r2', obj.customMetadata?.fetched_at);
      ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => {}));
      if (inm && inm === obj.httpEtag) return new Response(null, { status: 304, headers: { etag: inm, 'cache-control': 'public, max-age=' + CATALOG_AGE } });
      return response;
    }
  } catch { /* R2 недоступен — к источнику */ }
  if (!env.SYNC_URL) return answer(503, { ok: false });
  try {
    const bytes = await fetchCatalog(env, spec);
    if (!bytes) return answer(502, { ok: false });
    const response = catalogResponse(bytes, null, 'origin', Date.now());
    ctx.waitUntil(Promise.all([
      storeCatalog(env, spec, bytes),
      caches.default.put(key, response.clone()),
    ]).catch(() => {}));
    return response;
  } catch {
    return answer(502, { ok: false });
  }
}

// ---------- Публичные ссылки /shared: кэш на краю, ограничение частоты, Turnstile ----------
// Просмотр ссылки: Cache API дата-центра (SHARED_EDGE_TTL) → DO владельца (снимок подборки в SQLite на 5 мин,
// google-collection.js) → Sheets. Так поток просмотров вирусной ссылки не выедает квоту Sheets API проекта
// и не стоит в очереди перед синхронизацией владельца. Ограничение частоты — по IP в дата-центре (Rate Limiting
// бесплатно); оно не уменьшает число вызовов Worker, для этого — правило WAF у зоны (см. PR).
// Запрос на обмен: ограничение частоты по IP + Turnstile, если задан секрет TURNSTILE_SECRET.

export const SHARED_EDGE_TTL = 60;
const clientIp = request => request.headers.get('cf-connecting-ip') || 'unknown';

const rateReply = () => new Response(JSON.stringify({ error: 'rate' }), { status: 429,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': '60' } });

export async function turnstileOk(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true;   // Turnstile ещё не настроен владельцем — проверка выключена
  if (!token || token.length > 4096) return false;
  try {
    const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(10000),
    });
    return (await result.json()).success === true;
  } catch { return false; }
}

// Публичные настройки клиента (ключ сайта Turnstile). Ключ сайта не секрет. Ответ кэшируется в дата-центре на 5 мин.
export const CONFIG_TTL = 300;
function publicConfig(request, env, ctx) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return answer(405, { ok: false });
  // Значение входит в ключ кэша: смена ключа сайта или секрета действует сразу, без ожидания TTL.
  const body = JSON.stringify({ turnstile: env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY || null });
  return edgeStatic(ctx, 'https://config.internal/v1/' + encodeURIComponent(body), CONFIG_TTL, () =>
    new Response(body, {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=' + CONFIG_TTL },
    }));
}


// valid() is checked before serving a cache hit: a revoked link is never served, even from the colo cache.
async function edgeCached(ctx, cacheKey, load, valid) {
  const cache = globalThis.caches?.default;
  const key = new Request(cacheKey);
  let hit = cache && await cache.match(key).catch(() => null);
  if (hit && valid && !(await valid())) {
    await cache.delete(key).catch(() => {});
    hit = null;
  }
  if (hit) {
    const response = new Response(hit.body, hit);
    response.headers.set('cache-control', 'no-store');
    response.headers.set('x-shared-cache', 'hit');
    return response;
  }
  const response = await load();
  if (cache && (response.status === 200 || response.status === 404)) {
    const body = await response.arrayBuffer();
    const stored = new Response(body, { status: response.status, headers: {
      'content-type': 'application/json', 'cache-control': 'public, max-age=' + SHARED_EDGE_TTL } });
    const save = cache.put(key, stored).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(save); else await save;
    return new Response(body, { status: response.status, headers: response.headers });
  }
  return response;
}

// Маршрут короткого кода: закрытый бакет ROUTES, иначе прежнее место в IMG (тогда переносится в ROUTES).
async function readRoute(env, ctx, key) {
  const route = await routeStore(env).get(key);
  if (route) return route.json();
  if (!env.ROUTES) return null;
  const legacy = await env.IMG.get(key);
  if (!legacy) return null;
  const text = await legacy.text();
  const move = env.ROUTES.put(key, text).then(() => env.IMG.delete(key)).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(move); else await move;
  return JSON.parse(text);
}

// Cron: перенести оставшиеся маршруты из бакета картинок в закрытый (по 200 за запуск).
export async function migrateRoutes(env) {
  if (!env.ROUTES || !env.IMG?.list) return 0;
  const listed = await env.IMG.list({ prefix: 'share-routes/', limit: 200 });
  for (const { key } of listed.objects) {
    const obj = await env.IMG.get(key);
    if (obj) await env.ROUTES.put(key, await obj.text());
    await env.IMG.delete(key);
  }
  return listed.objects.length;
}

// Old links to a collection in the owner's sheet (#s.<code>, #s/<deployment>/<id>): reads and trade requests go
// through the Worker, with the same per-IP limit, edge cache and Turnstile as Drive links, and reach Apps Script with the
// CATALOG_PUSH_TOKEN secret (Apps Script refuses them without it). The Apps Script answer {ok, error} maps to an HTTP code.
const LEGACY_STATUS = { missing: 404, changed: 409, rate: 429, 'bad-request': 400 };
async function legacyShare(env, action, id, trade) {
  if (!env.SYNC_URL) return json({ ok: false, error: 'unavailable' }, 503);
  let data;
  try {
    const upstream = await fetch(env.SYNC_URL, { method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(30000),
      headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ action, id, trade, key: env.CATALOG_PUSH_TOKEN || undefined }) });
    data = await upstream.json();
  } catch { return json({ ok: false, error: 'unavailable' }, 503); }
  if (data?.ok) return json(action === 'readShare' ? { ok: true, name: String(data.name), cards: Array.isArray(data.cards) ? data.cards : [] } : { ok: true, id: data.id });
  const error = action === 'readShare' && !data?.error ? 'missing' : String(data?.error || 'unavailable');
  return json({ ok: false, error }, LEGACY_STATUS[error] || 503);
}

async function serveShared(request, env, ctx, url) {
  const ip = clientIp(request);
  const legacy = /^\/api\/shared\/legacy\/([0-9a-f-]{36})(\/trade)?$/.exec(url.pathname);
  if (legacy) {
    const trade = Boolean(legacy[2]);
    if (request.method !== (trade ? 'POST' : 'GET')) return json({ error: 'method' }, 405);
    if (await limited(trade ? env.TRADE_LIMIT : env.SHARED_LIMIT, clientKey(request))) return rateReply();
    if (!trade) return edgeCached(ctx, 'https://shared.internal/legacy/' + legacy[1], () => legacyShare(env, 'readShare', legacy[1]));
    const body = await readTrade(request);
    if (body === 'too-large') return json({ error: 'too-large' }, 413);
    if (body === null) return json({ error: 'bad-request' }, 400);
    if (!(await turnstileOk(env, request.headers.get('x-turnstile') || '', ip))) return json({ error: 'captcha' }, 403);
    return legacyShare(env, 'submitTrade', legacy[1], body);
  }
  let trade = false, target;
  if (url.pathname === '/api/shared/resolve' || url.pathname === '/api/shared/resolve/trade') {
    if (request.method !== 'POST') return json({ error: 'method' }, 405);
    trade = url.pathname.endsWith('/trade');
    const code = request.headers.get('x-share-code') || '';
    if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return json({ error: 'missing' }, 404);
    target = { code };
  } else {
    const match = /^\/api\/shared\/([0-9a-f]{64})\/([0-9a-f-]{36})(\/trade)?$/.exec(url.pathname);
    if (!match || request.method !== (match[3] ? 'POST' : 'GET')) return json({ error: 'missing' }, 404);
    trade = Boolean(match[3]);
    target = { account: match[1], id: match[2] };
  }
  if (await limited(trade ? env.TRADE_LIMIT : env.SHARED_LIMIT, clientKey(request))) return rateReply();
  let body;
  if (trade) {
    body = await readTrade(request);
    if (body === 'too-large') return json({ error: 'too-large' }, 413);
    if (body === null) return json({ error: 'bad-request' }, 400);
    if (!(await turnstileOk(env, request.headers.get('x-turnstile') || '', ip))) return json({ error: 'captcha' }, 403);
  }
  const forward = async () => {
    try {
      let { account, id } = target;
      if (target.code) {
        ({ account, id } = await readRoute(env, ctx, 'share-routes/' + target.code) || {});
        if (!account) return json({ error: 'missing' }, 404);
      }
      const owner = env.DRIVE_ACCOUNTS.get(env.DRIVE_ACCOUNTS.idFromString(account));
      return await owner.fetch('https://account.internal/' + (trade ? 'submit-trade' : 'read-share'), {
        method: 'POST', body: JSON.stringify({ id, trade: body }),
      });
    } catch { return json({ error: 'unavailable' }, 503); }
  };
  if (trade) return forward();
  // Before a cache hit is served, check the link is alive: a short code still has its route, a direct link has no
  // revoke marker (the DO writes those on revoke and Drive disconnect). One R2 read instead of a DO and Sheets call.
  const exists = async (key, store = routeStore(env)) => {
    if (!store) return null;
    try { return Boolean(store.head ? await store.head(key) : await store.get(key)); } catch { return null; }
  };
  const valid = async () => target.code ? await exists('share-routes/' + target.code) !== false
    : await exists(revokedKey(target.account, target.id), env.ROUTES) !== true;   // markers live only in the private bucket
  return edgeCached(ctx, 'https://shared.internal/' + (target.code || target.account + '/' + target.id), forward, valid);
}

// ---------- Наблюдаемость: события продукта и ошибки клиента, проверка доступности ----------
// POST /api/event — одна пачка за сессию (web/telemetry.js). Без IP и персональных данных: страна из cf.country.
// Пишется в Workers Analytics Engine (EVENTS, бесплатно ~100 тыс. точек в сутки), ошибки ещё и в Workers Logs.
// GET /api/health — для внешнего монитора доступности (раз в 5 мин = 288 вызовов в сутки).

export const EVENT_MAX = 16384;
const ERROR_CODE = /^[A-Za-z][A-Za-z0-9_:]{0,47}$/;
export const EVENT_NAMES = new Set(['app_open', 'install', 'first_card', 'scan_done', 'drive_connected', 'share_created',
  'share_view', 'trade_sent', 'invite_click']);
const short = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

export function parseEvents(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const page = ['app', 'shared', 'about'].includes(data.page) ? data.page : 'other';
  const context = { page, v: short(data.v, 16), lang: short(data.lang, 8) };
  const events = (Array.isArray(data.events) ? data.events : []).slice(0, 20)
    .filter(e => e && EVENT_NAMES.has(e.n))
    .map(e => ({ n: e.n, p: Object.fromEntries(Object.entries(e.p && typeof e.p === 'object' ? e.p : {}).slice(0, 4)
      .filter(([, value]) => Number.isFinite(value)).map(([key, value]) => [short(key, 24), value])) }));
  const errors = (Array.isArray(data.errors) ? data.errors : []).slice(0, 5)
    .filter(e => e && typeof e.m === 'string' && e.m)
    // Only an error code (type, or unhandled:type): free text from older clients is not stored, it becomes 'other'.
    .map(e => ({ m: ERROR_CODE.test(e.m) ? e.m : 'other', s: /^[\w.:-]{0,80}$/.test(e.s || '') ? short(e.s, 80) : 'other', l: Number.isSafeInteger(e.l) ? e.l : 0 }));
  return { context, events, errors };
}

async function saveEvents(request, env) {
  if (request.method !== 'POST') return answer(405, { ok: false });
  if (await limited(env.EVENT_LIMIT, clientKey(request))) return new Response(null, { status: 204 });
  const bytes = await readLimited(request, EVENT_MAX);
  if (!bytes) return tooLarge();
  const batch = parseEvents(new TextDecoder().decode(bytes));
  if (!batch) return answer(400, { ok: false });
  const country = short(request.cf?.country, 4);
  const { page, v, lang } = batch.context;
  for (const { n, p } of batch.events) {
    const values = Object.values(p);
    env.EVENTS?.writeDataPoint({ indexes: [n], blobs: [n, page, v, lang, country, Object.keys(p).join(',')], doubles: [1, ...values.slice(0, 4)] });
  }
  for (const { m, s, l } of batch.errors) {
    env.EVENTS?.writeDataPoint({ indexes: ['error'], blobs: ['error', page, v, lang, country, m, s], doubles: [1, l] });
    console.log(JSON.stringify({ client_error: m, source: s, line: l, page, v }));
  }
  return new Response(null, { status: 204 });
}

async function health(env) {
  const result = { ok: true, time: new Date().toISOString() };
  try {
    const snapshot = await env.IMG.head('catalog/catalog.json');
    const fetched = Number(snapshot?.customMetadata?.fetched_at);
    if (fetched) result.catalogAgeHours = Math.round((Date.now() - fetched) / 36e5 * 10) / 10;
    if (snapshot?.customMetadata?.source) result.catalogSource = snapshot.customMetadata.source;
    result.r2 = true;
  } catch { result.ok = false; result.r2 = false; }
  if (result.catalogAgeHours > 26) result.ok = false;   // ни Apps Script, ни Cron не обновляли снимок больше суток
  return answer(result.ok ? 200 : 503, result);
}

// A trade request from a link recipient: JSON up to 64 KB. Larger gives 'too-large', a non-object gives null.
export const TRADE_MAX_BYTES = 65536;
async function readTrade(request) {
  const bytes = await readLimited(request, TRADE_MAX_BYTES);
  if (!bytes) return 'too-large';
  try {
    const trade = JSON.parse(new TextDecoder().decode(bytes));
    return trade && typeof trade === 'object' && !Array.isArray(trade) ? trade : null;
  } catch { return null; }
}

// ---------- Прежний адрес cards.zifter.dev → poke.zifter.dev ----------
// 301 с тем же путём и параметрами (# браузер сохраняет сам) — только для страниц без данных пользователя: лендинги,
// «О приложении», политика, sitemap/robots и ссылки /shared. Приложение (/) и его файлы на прежнем адресе
// не перенаправляются: там лежат данные гостя, перенос — в самом приложении (web/move.js).
// Платформа запускает Worker на этих путях только потому, что они перечислены в assets.run_worker_first (wrangler.jsonc).
export const OLD_HOST = 'cards.zifter.dev';
export const NEW_SITE = 'https://poke.zifter.dev';
export const LANDING_LANGS = ['en', 'de', 'fr', 'it', 'es', 'pl', 'el', 'pt', 'ru'];
const MOVED_FILES = new Set(['/about', '/about.html', '/privacy', '/privacy.html', '/sitemap.xml', '/robots.txt',
  '/shared', '/shared.html', ...LANDING_LANGS.map(code => '/' + code)]);
export function movedPage(url) {
  if (url.hostname !== OLD_HOST) return false;
  const path = url.pathname;
  return MOVED_FILES.has(path) || path.startsWith('/shared/') || LANDING_LANGS.some(code => path.startsWith('/' + code + '/'));
}
export const legacyRedirect = url => movedPage(url) ? Response.redirect(NEW_SITE + url.pathname + url.search, 301) : null;

// Общий лимит на все запросы, которые запускают Worker (API, /img/, страницы из run_worker_first, промахи статики):
// API_LIMIT — 240 в минуту с IPv4 или IPv6 /64 (wrangler.jsonc). Отдельные строгие лимиты путей действуют поверх.
// Приём снимка каталога (PUT с токеном от Apps Script) не считается: адреса Google общие для многих скриптов.
export async function overGlobalLimit(request, env, url) {
  if (request.method === 'PUT' && Object.hasOwn(CATALOG, url.pathname)) return false;
  return limited(env.API_LIMIT, clientKey(request));
}

// Security headers on everything the Worker answers itself (API, /img/, legacy 301, 429). Static assets from ASSETS
// get theirs from web/_headers. Mirror images get CSP sandbox, so even an SVG on the app origin cannot run script.
export const HSTS = 'max-age=63072000; includeSubDomains';
export function secured(response, kind) {
  const out = new Response(response.body, response);
  const h = out.headers;
  h.set('x-content-type-options', 'nosniff');
  h.set('strict-transport-security', HSTS);
  h.set('content-security-policy', kind === 'img' ? "default-src 'none'; sandbox" : "default-src 'none'; frame-ancestors 'none'");
  if (!h.has('referrer-policy')) h.set('referrer-policy', kind === 'img' ? 'strict-origin-when-cross-origin' : 'no-referrer');
  if (kind !== 'img') h.set('x-frame-options', 'DENY');
  return out;
}

async function route(request, env, ctx, url) {
  if (await overGlobalLimit(request, env, url)) {
    return new Response(JSON.stringify({ error: 'rate' }), { status: 429, headers: { 'content-type': 'application/json',
      'cache-control': 'no-store', 'retry-after': '60', ...(url.pathname.startsWith('/img/') ? { 'access-control-allow-origin': '*' } : {}) } });
  }
  const moved = legacyRedirect(url);
  if (moved) return moved;
  if (url.pathname.startsWith('/img/')) return serveImage(request, env, ctx);
  if (url.pathname.startsWith('/api/shared/')) return serveShared(request, env, ctx, url);
  if (url.pathname === '/api/config') return publicConfig(request, env, ctx);
  if (url.pathname === '/api/photo') return savePhoto(request, env);
  if (url.pathname === '/api/event') return saveEvents(request, env);
  if (url.pathname === '/api/health') return health(env);
  if (url.pathname.startsWith('/api/feedback')) {
    return feedbackRoute(request, env, url, () => limited(env.FEEDBACK_LIMIT, clientKey(request)), ctx);
  }
  if (Object.hasOwn(CATALOG, url.pathname)) return serveCatalog(request, env, ctx, url.pathname);
  if (url.pathname.startsWith('/api/drive/')) {
    try { return await driveRoute(request, env, url); }
    catch { return json({ error: 'unavailable' }, 502); }
  }
  return null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const response = await route(request, env, ctx, url);
    if (!response) return env.ASSETS.fetch(request);
    return secured(response, url.pathname.startsWith('/img/') ? 'img' : 'api');
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(refreshCatalog(env, CATALOG_STALE));
    ctx.waitUntil(migrateRoutes(env).catch(() => 0));
    ctx.waitUntil(purgePlaceholders(env).catch(() => 0));
    ctx.waitUntil(checkUsage(env, event.scheduledTime ?? Date.now()).catch(() => null));   // каждый час, usage-alert.js
  },
};
