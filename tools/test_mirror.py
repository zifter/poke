"""Зеркало картинок (worker/index.js) на заглушках R2 и fetch, без сети и Cloudflare (Node).

Проверяет: попадание в бакет; промах → скачивание у источника, сохранение и отдача; рубашка scrydex,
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
         put: async (k, body, o) => { store.set(k, { body: new Uint8Array(body), type: o.httpMetadata.contentType }); } },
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
assert.equal(await (await get('/sw.js')).text(), 'asset /sw.js');
console.log('PASS: зеркало картинок — бакет, догрузка у источника, рубашка/ошибки/чужие хосты → 404, статика через ASSETS');

env.SYNC_URL = 'https://script.test/exec';
let cached = null, catalogReads = 0, failed = true, cacheWrite;
globalThis.caches = {default: {
  match: async key => { assert.equal(key.url, 'https://pokedex.test/api/catalog'); return cached?.clone(); },
  put: async (key, response) => { cached = response; },
}};
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://script.test/exec?catalog=1');
  assert.equal(options.headers, undefined);
  catalogReads++;
  return failed ? new Response('unavailable') : Response.json({ok: true, catalog: [[1]]});
};
const catalogRequest = (suffix = '', method = 'GET') => worker.fetch(
  new Request('https://pokedex.test/api/catalog' + suffix, {method, headers: {Cookie: 'private=1'}}),
  env, {waitUntil: promise => { cacheWrite = promise; }},
);
assert.equal((await catalogRequest('', 'POST')).status, 405);
assert.equal((await catalogRequest()).status, 502);
assert.equal(cached, null);
failed = false;
assert.equal((await catalogRequest('?action=pull')).status, 200);
await cacheWrite;
assert.deepEqual(await (await catalogRequest()).json(), {ok: true, catalog: [[1]]});
assert.equal(catalogReads, 2);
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
console.log('PASS: публичный каталог отделён от параметров и cookies, кешируется, ошибка не кешируется');
'''
import tempfile
src = (ROOT / 'worker/index.js').read_text()
with tempfile.TemporaryDirectory() as tmp:
    w = pathlib.Path(tmp) / 'worker.mjs'
    for name in ('google-auth.js', 'google-collection.js'):
        (w.parent / name).write_bytes((ROOT / 'worker' / name).read_bytes())
    w.write_text(src.replace("const CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283';",
                             "const CARD_BACK_MD5 = '" + __import__('hashlib').md5(b'card-back').hexdigest() + "';"))
    t = pathlib.Path(tmp) / 'test.mjs'
    t.write_text(tests)
    subprocess.run(['node', str(t), str(w)], check=True)
