// Worker PWA: статика из web/ отдаётся платформой (assets) без запуска этого кода; сюда попадают
// только пути, которых нет среди файлов: зеркало картинок карт /img/<host>/<путь> и приём фото /api/photo.
// Ключ R2 = адрес картинки у источника без схемы: images.pokemontcg.io/pgo/17.png.
// Нет в бакете → скачиваем у источника (только разрешённые хосты), отсеиваем рубашку-заглушку,
// кладём в бакет и отдаём. Так зеркало дополняется само (новые сеты, большие картинки).

import { driveRoute, json } from './google-auth.js';
export { DriveAccount } from './google-collection.js';

const HOSTS = new Set(['images.pokemontcg.io', 'images.scrydex.com', 'assets.tcgdex.net', 'tcgplayer-cdn.tcgplayer.com']);
const CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283';   // scrydex на несуществующий номер
const KEEP = 'public, max-age=31536000, immutable';

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const typeOf = key => /\.webp$/i.test(key) ? 'image/webp' : /\.jpe?g$/i.test(key) ? 'image/jpeg' : 'image/png';

function reply(body, type, extra = {}) {
  return new Response(body, { headers: { 'content-type': type, 'cache-control': KEEP, 'access-control-allow-origin': '*', ...extra } });
}
const missing = () => new Response('not found', { status: 404, headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });

export async function serveImage(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method', { status: 405 });
  const url = new URL(request.url);
  let key;
  try { key = decodeURIComponent(url.pathname.slice('/img/'.length)); } catch { return missing(); }
  if (!HOSTS.has(key.split('/')[0]) || key.includes('..') || url.search) return missing();
  const obj = await env.IMG.get(key);
  if (obj) return reply(request.method === 'HEAD' ? null : obj.body, obj.httpMetadata?.contentType || typeOf(key), { etag: obj.httpEtag, 'x-mirror': 'hit' });
  let src;
  try { src = await fetch('https://' + key, { headers: { 'user-agent': 'pokemon-collection-mirror/1' } }); } catch { return missing(); }
  const type = (src.headers.get('content-type') || '').split(';')[0];
  if (!src.ok || !type.startsWith('image/')) return missing();
  const body = await src.arrayBuffer();
  if (hex(await crypto.subtle.digest('MD5', body)) === CARD_BACK_MD5) return missing();
  await env.IMG.put(key, body, { httpMetadata: { contentType: type, cacheControl: KEEP } });
  return reply(request.method === 'HEAD' ? null : body, type, { 'x-mirror': 'filled' });
}

// ---------- Обучающий набор фото: POST /api/photo (закрытый бакет PHOTOS, наружу не раздаётся) ----------
// multipart: token, photo (JPEG ≤ 8 МБ), meta (JSON ≤ 256 КБ). Токен = токен синхронизации: проверяется
// запросом status к бэкенду (Apps Script), удачная проверка помнится в памяти worker 10 минут.

const PHOTO_MAX = 8 << 20, META_MAX = 256 << 10, TOKEN_TTL = 10 * 60 * 1000;
const goodTokens = new Map();   // sha256(token) → время проверки
const answer = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function tokenOk(token, env) {
  if (!token || token.length > 200 || !env.SYNC_URL) return false;
  const key = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  if (Date.now() - (goodTokens.get(key) || 0) < TOKEN_TTL) return true;
  try {
    const r = await fetch(env.SYNC_URL, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ action: 'status', token }), redirect: 'follow' });
    if (!(await r.json()).ok) return false;
  } catch { return false; }
  goodTokens.set(key, Date.now());
  return true;
}

export async function savePhoto(request, env) {
  if (request.method !== 'POST') return answer(405, { ok: false, error: 'method' });
  let form;
  try { form = await request.formData(); } catch { return answer(400, { ok: false, error: 'form' }); }
  if (!(await tokenOk(String(form.get('token') || ''), env))) return answer(401, { ok: false, error: 'bad token' });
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

async function serveCatalog(request, env, ctx, path) {
  if (request.method !== 'GET') return answer(405, { ok: false });
  if (!env.SYNC_URL) return answer(503, { ok: false });
  // Запрос фиксирован. Параметры, cookies и заголовки посетителя не передаются в Apps Script.
  const key = new Request(new URL(path, request.url));
  const cached = await caches.default.match(key);
  if (cached) return cached;
  try {
    const source = new URL(env.SYNC_URL);
    source.search = path === '/api/price-ranks' ? '?priceRanks=1' : '?catalog=1';
    const upstream = await fetch(source.href, { redirect: 'follow', signal: AbortSignal.timeout(45000) });
    if (!upstream.ok || !upstream.headers.get('content-type')?.includes('application/json')) {
      return answer(502, { ok: false });
    }
    const response = new Response(upstream.body, {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' },
    });
    ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => {}));
    return response;
  } catch {
    return answer(502, { ok: false });
  }
}

// Запрос на обмен от получателя ссылки: JSON до 64 КБ, иначе null.
async function readTrade(request) {
  try {
    const text = await request.text();
    if (text.length > 65536) return null;
    const trade = JSON.parse(text);
    return trade && typeof trade === 'object' && !Array.isArray(trade) ? trade : null;
  } catch { return null; }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/img/')) return serveImage(request, env);
    if (url.pathname === '/api/shared/resolve' || url.pathname === '/api/shared/resolve/trade') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const trade = url.pathname.endsWith('/trade') && await readTrade(request);
      if (trade === null) return json({ error: 'bad-request' }, 400);
      const code = request.headers.get('x-share-code') || '';
      if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return json({ error: 'missing' }, 404);
      try {
        const route = await env.IMG.get('share-routes/' + code);
        if (!route) return json({ error: 'missing' }, 404);
        const { account, id } = await route.json();
        const owner = env.DRIVE_ACCOUNTS.get(env.DRIVE_ACCOUNTS.idFromString(account));
        return await owner.fetch('https://account.internal/' + (trade ? 'submit-trade' : 'read-share'), {
          method: 'POST', body: JSON.stringify({ id, trade }),
        });
      } catch { return json({ error: 'unavailable' }, 503); }
    }
    if (url.pathname.startsWith('/api/shared/')) {
      const match = /^\/api\/shared\/([0-9a-f]{64})\/([0-9a-f-]{36})(\/trade)?$/.exec(url.pathname);
      if (!match || request.method !== (match[3] ? 'POST' : 'GET')) return json({ error: 'missing' }, 404);
      const trade = match[3] && await readTrade(request);
      if (trade === null) return json({ error: 'bad-request' }, 400);
      try {
        const account = env.DRIVE_ACCOUNTS.get(env.DRIVE_ACCOUNTS.idFromString(match[1]));
        return await account.fetch('https://account.internal/' + (trade ? 'submit-trade' : 'read-share'), {
          method: 'POST', body: JSON.stringify({ id: match[2], trade }),
        });
      } catch { return json({ error: 'unavailable' }, 503); }
    }
    if (url.pathname === '/api/photo') return savePhoto(request, env);
    if (url.pathname === '/api/catalog' || url.pathname === '/api/price-ranks') return serveCatalog(request, env, ctx, url.pathname);
    if (url.pathname.startsWith('/api/drive/')) {
      try { return await driveRoute(request, env, url); }
      catch { return json({ error: 'unavailable' }, 502); }
    }
    return env.ASSETS.fetch(request);
  },
};
