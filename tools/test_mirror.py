"""Зеркало картинок (worker/index.js) на заглушках R2 и fetch, без сети и Cloudflare (Node).

Проверяет: снимок публичного каталога в R2 (Cron, отказ от плохих ответов, запросы мимо Apps Script, 304);
попадание в бакет; промах → скачивание у источника, сохранение и отдача; рубашка scrydex,
ошибка источника, не картинка, чужой хост, «..», query и POST → 404 без записи; остальные пути → ASSETS.
"""
import pathlib, subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
const { default: worker } = await import(process.argv[2]);
const store = new Map();
const env = {
  IMG: { get: async k => store.has(k) ? { body: store.get(k).body, httpMetadata: { contentType: store.get(k).type }, httpEtag: '"e"' } : null,
         head: async k => store.has(k) ? { customMetadata: store.get(k).meta } : null,
         // Как R2: поток читается целиком, при несовпадении sha256 — ошибка и прежний объект цел.
         put: async (k, body, o) => {
           const bytes = body instanceof ReadableStream ? new Uint8Array(await new Response(body).arrayBuffer()) : new Uint8Array(body);
           if (o.sha256 && crypto.createHash('sha256').update(bytes).digest('hex') !== o.sha256) throw new Error('sha256 mismatch');
           store.set(k, { body: bytes, type: o.httpMetadata.contentType, meta: o.customMetadata }); } },
  ASSETS: { fetch: async req => new Response('asset ' + new URL(req.url).pathname) },
};
// Workers поддерживают MD5 в crypto.subtle, Node — нет: подменяем.
const subtle = globalThis.crypto.subtle, digest = subtle.digest.bind(subtle);
Object.defineProperty(subtle, 'digest', { value: async (alg, buf) => alg === 'MD5' ? crypto.createHash('md5').update(Buffer.from(buf)).digest().buffer : digest(alg, buf) });
const BACK = Buffer.from('card-back');
const calls = [];
globalThis.fetch = async url => {
  calls.push(url);
  if (url.includes('down')) return new Response('x', { status: 500 });
  if (url.includes('html')) return new Response('<html>', { headers: { 'content-type': 'text/html' } });
  if (url.includes('mep-999')) return new Response(BACK, { headers: { 'content-type': 'image/png' } });
  return new Response(Buffer.from('PNG:' + url), { headers: { 'content-type': 'image/png' } });
};
const get = (p, method = 'GET') => worker.fetch(new Request('https://pokedex.test' + p, { method }), env);
let r = await get('/img/images.pokemontcg.io/pgo/17.png');
assert.equal(r.status, 200); assert.equal(r.headers.get('x-mirror'), 'filled');
assert.equal(await r.text(), 'PNG:https://images.pokemontcg.io/pgo/17.png');
assert.ok(store.has('images.pokemontcg.io/pgo/17.png'));
assert.match(r.headers.get('cache-control'), /immutable/); assert.equal(r.headers.get('access-control-allow-origin'), '*');
r = await get('/img/images.pokemontcg.io/pgo/17.png');
assert.equal(r.headers.get('x-mirror'), 'hit'); assert.equal(calls.length, 1, 'второй раз — из бакета');
const before = store.size;
for (const p of ['/img/images.scrydex.com/pokemon/mep-999/small', '/img/images.scrydex.com/down/1', '/img/assets.tcgdex.net/html',
                 '/img/evil.example/x.png', '/img/images.pokemontcg.io/../x.png', '/img/images.pokemontcg.io/pgo/17.png?x=1']) {
  r = await get(p); assert.equal(r.status, 404, p);
}
r = await get('/img/images.pokemontcg.io/pgo/17.png', 'POST'); assert.equal(r.status, 405);
assert.equal(store.size, before, 'ничего лишнего не записано');
assert.ok(!calls.some(u => u.includes('evil')), 'чужой хост не запрашивается');
// Догрузка только для адресов вида каталога; TCGplayer — только из бакета (энергии заливает make images).
const fetched = calls.length;
for (const p of ['/img/tcgplayer-cdn.tcgplayer.com/product/999999_400w.jpg', '/img/images.pokemontcg.io/a/b/c.png',
                 '/img/images.scrydex.com/other/sv1-1/small', '/img/assets.tcgdex.net/ja/sv/sv1/1/high.webp',
                 '/img/images.pokemontcg.io/sv1/1.jpg']) {
  r = await get(p); assert.equal(r.status, 404, p);
}
assert.equal(calls.length, fetched, 'вне шаблонов у источника не запрашивается');
for (const p of ['/img/images.pokemontcg.io/cel25c/107_A_hires.png', '/img/images.pokemontcg.io/ex10/!.png',
                 '/img/images.scrydex.com/pokemon/sv3pt5-173/large', '/img/images.scrydex.com/pokemon/me3-logo/logo',
                 '/img/assets.tcgdex.net/en/sv/svp/1/high.webp', '/img/assets.tcgdex.net/en/me/me02/logo.webp']) {
  r = await get(p); assert.equal(r.status, 200, p); assert.equal(r.headers.get('x-mirror'), 'filled', p);
}
store.set('tcgplayer-cdn.tcgplayer.com/product/127381_400w.jpg', { body: new Uint8Array([1]), type: 'image/jpeg' });
r = await get('/img/tcgplayer-cdn.tcgplayer.com/product/127381_400w.jpg');
assert.equal(r.status, 200); assert.equal(r.headers.get('x-mirror'), 'hit');
assert.equal(await (await get('/sw.js')).text(), 'asset /sw.js');
const withReferer = referer => worker.fetch(new Request('https://pokedex.test/img/images.pokemontcg.io/pgo/17.png', { headers: { referer } }), env);
assert.equal((await withReferer('https://evil.example/page')).status, 403, 'hotlink from another site');
assert.equal((await withReferer('https://poke.zifter.dev/')).status, 200);
assert.equal((await withReferer('https://cards.zifter.dev/shared')).status, 200);
assert.equal((await withReferer('https://pokedex.test/sw.js')).status, 200, 'same host');
console.log('PASS: зеркало картинок — бакет, догрузка у источника, рубашка/ошибки/чужие хосты → 404, чужой Referer → 403, статика через ASSETS');

env.SYNC_URL = 'https://script.test/exec';
const BIG = {ok: true, catalog: [[1]], pad: 'x'.repeat(2000)};
let cached = null, catalogReads = 0, failed = true, cacheWrite;
globalThis.caches = {default: {
  match: async key => { assert.equal(key.url, 'https://pokedex.test/api/catalog'); return cached?.clone(); },
  put: async (key, response) => { cached = response; },
}};
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://script.test/exec?catalog=1');
  assert.equal(options.headers, undefined);
  catalogReads++;
  return failed ? new Response('unavailable') : Response.json(BIG);
};
const catalogRequest = (suffix = '', method = 'GET', headers = {}) => worker.fetch(
  new Request('https://pokedex.test/api/catalog' + suffix, {method, headers: {Cookie: 'private=1', ...headers}}),
  env, {waitUntil: promise => { cacheWrite = promise; }},
);
assert.equal((await catalogRequest('', 'POST')).status, 405);
assert.equal((await catalogRequest()).status, 502);
assert.equal(cached, null);
assert.ok(!store.has('catalog/catalog.json'), 'ошибка источника не попадает в R2');
failed = false;
let first = await catalogRequest('?action=pull');
assert.equal(first.status, 200); assert.equal(first.headers.get('x-catalog'), 'origin');
await cacheWrite;
assert.ok(store.has('catalog/catalog.json'), 'первый ответ источника сохранён в R2');
assert.deepEqual(await (await catalogRequest()).json(), BIG);
assert.equal(catalogReads, 2);
console.log('PASS: публичный каталог отделён от параметров и cookies, кешируется, ошибка не кешируется');

// Снимок в R2: промах Cache API читает R2, а не Apps Script; 304 по ETag.
cached = null;
globalThis.fetch = async () => { throw Error('Apps Script не должен вызываться при снимке в R2'); };
const r2 = await catalogRequest();
assert.equal(r2.headers.get('x-catalog'), 'r2'); assert.equal(r2.headers.get('etag'), '"e"');
assert.deepEqual(JSON.parse(new TextDecoder().decode(await r2.arrayBuffer())), BIG);
await cacheWrite;
assert.equal((await catalogRequest('', 'GET', {'If-None-Match': '"e"'})).status, 304);

// Cron: удачный ответ заменяет снимок, мусор и обрезанный JSON — нет.
const { refreshCatalog, catalogLooksValid } = await import(process.argv[2]);
const spec = {prefix: '{"ok":true', min: 10};
const enc = s => new TextEncoder().encode(s).buffer;
assert.ok(catalogLooksValid(enc('{"ok": true, "catalog": []}\n'), spec));
assert.ok(!catalogLooksValid(enc('{"ok":true,"catalog":[[1'), spec), 'обрезанный');
assert.ok(!catalogLooksValid(enc('<html>error</html>'), spec), 'не JSON');
assert.ok(!catalogLooksValid(enc('{"ok":false,"error":"x"}'), spec), 'ошибка Apps Script');
const before2 = new TextDecoder().decode(store.get('catalog/catalog.json').body);
globalThis.fetch = async url => url.endsWith('catalog=1') ? new Response('{"ok":true,"catalog":[', {headers: {'content-type': 'application/json'}})
  : Response.json({ranks: [['a', 1, 1]]});
let refreshed = await refreshCatalog(env);
assert.equal(refreshed['/api/catalog'], 0); assert.ok(refreshed['/api/price-ranks'] > 0);
assert.equal(new TextDecoder().decode(store.get('catalog/catalog.json').body), before2, 'плохой ответ не затёр снимок');
const NEW = {...BIG, catalog: [[2]]};
globalThis.fetch = async url => url.endsWith('catalog=1') ? Response.json(NEW) : new Response('down', {status: 500});
refreshed = await refreshCatalog(env);
assert.ok(refreshed['/api/catalog'] > 0); assert.equal(refreshed['/api/price-ranks'], 0);
assert.deepEqual(JSON.parse(new TextDecoder().decode(store.get('catalog/catalog.json').body)), NEW);
assert.ok(store.has('catalog/price-ranks.json'), 'прежние ранги остались');
// Cron — запасной путь: свежий снимок (прислан или забран < 3 ч назад) не трогает, старый — обновляет.
let scheduled = [];
await worker.scheduled({}, env, {waitUntil: p => { scheduled.push(p); }});
assert.equal((await scheduled[0])['/api/catalog'], -1, 'свежий снимок Cron не забирает');
await Promise.all(scheduled);
store.get('catalog/catalog.json').meta.fetched_at = String(Date.now() - 4 * 3600e3);
scheduled = [];
await worker.scheduled({}, env, {waitUntil: p => { scheduled.push(p); }});
assert.ok((await scheduled[0])['/api/catalog'] > 0, 'устаревший снимок Cron обновляет');
await Promise.all(scheduled);
console.log('PASS: снимок каталога в R2 — Cron обновляет только устаревший, плохой ответ не затирает, запросы идут в R2 мимо Apps Script, 304 по ETag');

// Снимок от Apps Script: PUT с токеном, длиной и SHA-256; тело потоком в R2.
globalThis.fetch = async () => { throw new Error('при приёме снимка Apps Script не вызывается'); };
const PUSHED = JSON.stringify({...BIG, catalog: [[3]]});
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const put = (path, body, headers = {}) => worker.fetch(new Request('https://pokedex.test' + path, {method: 'PUT', body,
  headers: {'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), authorization: 'Bearer push-secret', 'x-content-sha256': sha(body), ...headers}}), env, {waitUntil(){}});
const snapshotNow = () => new TextDecoder().decode(store.get('catalog/catalog.json').body);
const beforePush = snapshotNow();
assert.equal((await put('/api/catalog', PUSHED)).status, 404, 'без секрета приём выключен');
env.CATALOG_PUSH_TOKEN = 'push-secret';
assert.equal((await put('/api/catalog', PUSHED, {authorization: 'Bearer wrong'})).status, 403);
assert.equal((await put('/api/catalog', PUSHED, {authorization: ''})).status, 403);
assert.equal((await put('/api/catalog', PUSHED, {'content-type': 'text/plain'})).status, 415);
assert.equal((await put('/api/catalog', '{"ok":true}')).status, 411, 'меньше минимума');
assert.equal((await put('/api/catalog', PUSHED, {'x-content-sha256': 'nope'})).status, 400);
assert.equal((await put('/api/catalog', PUSHED, {'x-content-sha256': sha('other')})).status, 422, 'хэш не сошёлся');
assert.equal((await put('/api/catalog', PUSHED, {'content-length': String(65 * 1024 * 1024)})).status, 413);
assert.equal(snapshotNow(), beforePush, 'отклонённые снимки не затёрли прежний');
let pushed = await put('/api/catalog', PUSHED);
assert.equal(pushed.status, 200); assert.deepEqual(await pushed.json(), {ok: true, bytes: Buffer.byteLength(PUSHED)});
assert.equal(snapshotNow(), PUSHED);
assert.equal(store.get('catalog/catalog.json').meta.source, 'push');
pushed = await put('/api/price-ranks', '{"ranks":[["a",1,1]]}');
assert.equal(pushed.status, 200);
assert.equal(new TextDecoder().decode(store.get('catalog/price-ranks.json').body), '{"ranks":[["a",1,1]]}');
assert.equal((await worker.fetch(new Request('https://pokedex.test/api/catalog', {method: 'DELETE'}), env, {waitUntil(){}})).status, 405);
const healthBody = await (await worker.fetch(new Request('https://pokedex.test/api/health'), env, {waitUntil(){}})).json();
assert.equal(healthBody.catalogSource, 'push'); assert.equal(healthBody.catalogAgeHours, 0);
scheduled = [];
await worker.scheduled({}, env, {waitUntil: p => { scheduled.push(p); }});
assert.deepEqual(await scheduled[0], {'/api/catalog': -1, '/api/price-ranks': -1}, 'после отправки Cron Apps Script не вызывает');
console.log('PASS: снимок от Apps Script — токен, тип, длина, SHA-256 (R2), отказ не затирает прежний, источник в /api/health, Cron молчит');

store.delete('catalog/price-ranks.json');
globalThis.caches.default.match = async key => {
  assert.equal(key.url, 'https://pokedex.test/api/price-ranks');
};
globalThis.fetch = async (url, opts) => {
  assert.equal(url, 'https://script.test/exec?priceRanks=1');
  assert.equal(opts.headers, undefined);
  return Response.json({ranks:[['card', 2, 1]]});
};
const rankResponse = await worker.fetch(new Request('https://pokedex.test/api/price-ranks?extra=1'), env, {waitUntil(){}});
assert.deepEqual(await rankResponse.json(), {ranks:[['card', 2, 1]]});
console.log('PASS: ранги цен — тот же путь, параметры посетителя отброшены');
'''
import tempfile
src = (ROOT / 'worker/index.js').read_text()
with tempfile.TemporaryDirectory() as tmp:
    w = pathlib.Path(tmp) / 'worker.mjs'
    for name in ('google-auth.js', 'google-collection.js', 'feedback.js', 'usage-alert.js'):
        (w.parent / name).write_bytes((ROOT / 'worker' / name).read_bytes())
    w.write_text(src.replace("const CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283';",
                             "const CARD_BACK_MD5 = '" + __import__('hashlib').md5(b'card-back').hexdigest() + "';"))
    t = pathlib.Path(tmp) / 'test.mjs'
    t.write_text(tests)
    subprocess.run(['node', str(t), str(w)], check=True)
