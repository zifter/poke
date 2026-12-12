"""The image mirror (worker/index.js) on R2 and fetch stubs, without network or Cloudflare (Node).

Checks: the public catalog snapshot in R2 (Cron, rejecting bad responses, requests bypassing Apps Script, 304);
a bucket hit; a miss → download from the source, store and serve; the scrydex card back,
a source error, not an image, a foreign host, "..", a query and POST → 404 without a write; other paths → ASSETS.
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
         // Like R2: the stream is read whole; on a sha256 mismatch — an error, and the previous object stays intact.
         put: async (k, body, o) => {
           const bytes = body instanceof ReadableStream ? new Uint8Array(await new Response(body).arrayBuffer()) : new Uint8Array(body);
           if (o.sha256 && crypto.createHash('sha256').update(bytes).digest('hex') !== o.sha256) throw new Error('sha256 mismatch');
           store.set(k, { body: bytes, type: o.httpMetadata.contentType, meta: o.customMetadata }); } },
  ASSETS: { fetch: async req => new Response('asset ' + new URL(req.url).pathname) },
};
// Workers support MD5 in crypto.subtle, Node does not: substitute it.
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
assert.equal(r.headers.get('x-mirror'), 'hit'); assert.equal(calls.length, 1, 'the second time — from the bucket');
const before = store.size;
for (const p of ['/img/images.scrydex.com/pokemon/mep-999/small', '/img/images.scrydex.com/down/1', '/img/assets.tcgdex.net/html',
                 '/img/evil.example/x.png', '/img/images.pokemontcg.io/../x.png', '/img/images.pokemontcg.io/pgo/17.png?x=1']) {
  r = await get(p); assert.equal(r.status, 404, p);
}
r = await get('/img/images.pokemontcg.io/pgo/17.png', 'POST'); assert.equal(r.status, 405);
assert.equal(store.size, before, 'nothing extra is written');
assert.ok(!calls.some(u => u.includes('evil')), 'a foreign host is not requested');
// Pulling only for catalog-shaped URLs; TCGplayer — only from the bucket (make images uploads the energies).
const fetched = calls.length;
for (const p of ['/img/tcgplayer-cdn.tcgplayer.com/product/999999_400w.jpg', '/img/images.pokemontcg.io/a/b/c.png',
                 '/img/images.scrydex.com/other/sv1-1/small', '/img/assets.tcgdex.net/ja/sv/sv1/1/high.webp',
                 '/img/images.pokemontcg.io/sv1/1.jpg']) {
  r = await get(p); assert.equal(r.status, 404, p);
}
assert.equal(calls.length, fetched, 'outside the patterns the source is not requested');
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
console.log('PASS: image mirror — the bucket, pulling from the source, card back/errors/foreign hosts → 404, a foreign Referer → 403, static files through ASSETS');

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
assert.ok(!store.has('catalog/catalog.json'), 'a source error does not get into R2');
failed = false;
let first = await catalogRequest('?action=pull');
assert.equal(first.status, 200); assert.equal(first.headers.get('x-catalog'), 'origin');
await cacheWrite;
assert.ok(store.has('catalog/catalog.json'), 'the first source response is saved to R2');
assert.deepEqual(await (await catalogRequest()).json(), BIG);
assert.equal(catalogReads, 2);
console.log('PASS: the public catalog is separated from parameters and cookies, cached, an error is not cached');

// The R2 snapshot: a Cache API miss reads R2, not Apps Script; 304 by ETag.
cached = null;
globalThis.fetch = async () => { throw Error('Apps Script must not be called when there is an R2 snapshot'); };
const r2 = await catalogRequest();
assert.equal(r2.headers.get('x-catalog'), 'r2'); assert.equal(r2.headers.get('etag'), '"e"');
assert.deepEqual(JSON.parse(new TextDecoder().decode(await r2.arrayBuffer())), BIG);
await cacheWrite;
assert.equal((await catalogRequest('', 'GET', {'If-None-Match': '"e"'})).status, 304);

// Cron: a good response replaces the snapshot, garbage and truncated JSON do not.
const { refreshCatalog, catalogLooksValid } = await import(process.argv[2]);
const spec = {prefix: '{"ok":true', min: 10};
const enc = s => new TextEncoder().encode(s).buffer;
assert.ok(catalogLooksValid(enc('{"ok": true, "catalog": []}\n'), spec));
assert.ok(!catalogLooksValid(enc('{"ok":true,"catalog":[[1'), spec), 'truncated');
assert.ok(!catalogLooksValid(enc('<html>error</html>'), spec), 'not JSON');
assert.ok(!catalogLooksValid(enc('{"ok":false,"error":"x"}'), spec), 'an Apps Script error');
const before2 = new TextDecoder().decode(store.get('catalog/catalog.json').body);
globalThis.fetch = async url => url.endsWith('catalog=1') ? new Response('{"ok":true,"catalog":[', {headers: {'content-type': 'application/json'}})
  : Response.json({ranks: [['a', 1, 1]]});
let refreshed = await refreshCatalog(env);
assert.equal(refreshed['/api/catalog'], 0); assert.ok(refreshed['/api/price-ranks'] > 0);
assert.equal(new TextDecoder().decode(store.get('catalog/catalog.json').body), before2, 'a bad response did not overwrite the snapshot');
const NEW = {...BIG, catalog: [[2]]};
globalThis.fetch = async url => url.endsWith('catalog=1') ? Response.json(NEW) : new Response('down', {status: 500});
refreshed = await refreshCatalog(env);
assert.ok(refreshed['/api/catalog'] > 0); assert.equal(refreshed['/api/price-ranks'], 0);
assert.deepEqual(JSON.parse(new TextDecoder().decode(store.get('catalog/catalog.json').body)), NEW);
assert.ok(store.has('catalog/price-ranks.json'), 'the previous ranks stayed');
// Cron is the fallback: it leaves a fresh snapshot (pushed or pulled < 3 h ago) alone and refreshes an old one.
let scheduled = [];
await worker.scheduled({}, env, {waitUntil: p => { scheduled.push(p); }});
assert.equal((await scheduled[0])['/api/catalog'], -1, 'Cron does not pull a fresh snapshot');
await Promise.all(scheduled);
store.get('catalog/catalog.json').meta.fetched_at = String(Date.now() - 4 * 3600e3);
scheduled = [];
await worker.scheduled({}, env, {waitUntil: p => { scheduled.push(p); }});
assert.ok((await scheduled[0])['/api/catalog'] > 0, 'Cron refreshes a stale snapshot');
await Promise.all(scheduled);
console.log('PASS: R2 catalog snapshot — Cron refreshes only a stale one, a bad response does not overwrite, requests go to R2 bypassing Apps Script, 304 by ETag');

// A snapshot from Apps Script: a PUT with a token, a length and SHA-256; the body streamed into R2.
globalThis.fetch = async () => { throw new Error('Apps Script is not called when receiving a snapshot'); };
const PUSHED = JSON.stringify({...BIG, catalog: [[3]]});
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const put = (path, body, headers = {}) => worker.fetch(new Request('https://pokedex.test' + path, {method: 'PUT', body,
  headers: {'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), authorization: 'Bearer push-secret', 'x-content-sha256': sha(body), ...headers}}), env, {waitUntil(){}});
const snapshotNow = () => new TextDecoder().decode(store.get('catalog/catalog.json').body);
const beforePush = snapshotNow();
assert.equal((await put('/api/catalog', PUSHED)).status, 404, 'receiving is off without a secret');
env.CATALOG_PUSH_TOKEN = 'push-secret';
assert.equal((await put('/api/catalog', PUSHED, {authorization: 'Bearer wrong'})).status, 403);
assert.equal((await put('/api/catalog', PUSHED, {authorization: ''})).status, 403);
assert.equal((await put('/api/catalog', PUSHED, {'content-type': 'text/plain'})).status, 415);
assert.equal((await put('/api/catalog', '{"ok":true}')).status, 411, 'below the minimum');
assert.equal((await put('/api/catalog', PUSHED, {'x-content-sha256': 'nope'})).status, 400);
assert.equal((await put('/api/catalog', PUSHED, {'x-content-sha256': sha('other')})).status, 422, 'the hash does not match');
assert.equal((await put('/api/catalog', PUSHED, {'content-length': String(65 * 1024 * 1024)})).status, 413);
assert.equal(snapshotNow(), beforePush, 'rejected snapshots did not overwrite the previous one');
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
assert.deepEqual(await scheduled[0], {'/api/catalog': -1, '/api/price-ranks': -1, '/api/image-keys': 0}, 'after a push Cron does not call Apps Script');
console.log('PASS: snapshot from Apps Script — token, type, length, SHA-256 (R2), a rejection does not overwrite the previous one, the source in /api/health, Cron stays quiet');

store.delete('catalog/price-ranks.json');
globalThis.caches.default.match = async key => {
  assert.equal(key.url, 'https://pokedex.test/api/price-ranks');
};
// With the secret the Worker asks for the snapshot by POST with the key in the body (not the URL); an old Apps Script without catalogSnapshot gets GET.
let upstreamCalls = [];
globalThis.fetch = async (url, opts) => {
  upstreamCalls.push([url, opts.method || 'GET']);
  assert.ok(!String(url).includes('push-secret'), 'secret not in the URL');
  if (opts.method === 'POST') {
    assert.equal(url, 'https://script.test/exec');
    assert.deepEqual(JSON.parse(opts.body), {action: 'catalogSnapshot', which: 'priceRanks', key: 'push-secret'});
    return Response.json({ranks:[['card', 2, 1]]});
  }
  throw Error('GET not expected');
};
const rankResponse = await worker.fetch(new Request('https://pokedex.test/api/price-ranks?extra=1'), env, {waitUntil(){}});
assert.deepEqual(await rankResponse.json(), {ranks:[['card', 2, 1]]});
assert.equal(upstreamCalls.length, 1);
store.delete('catalog/price-ranks.json');
upstreamCalls = [];
globalThis.fetch = async (url, opts) => {
  upstreamCalls.push([url, opts.method || 'GET']);
  if (opts.method === 'POST') return Response.json({ok: false, error: 'bad token'});
  assert.equal(url, 'https://script.test/exec?priceRanks=1'); assert.equal(opts.headers, undefined);
  return Response.json({ranks:[['card', 3, 1]]});
};
const fallback = await worker.fetch(new Request('https://pokedex.test/api/price-ranks'), env, {waitUntil(){}});
assert.deepEqual(await fallback.json(), {ranks:[['card', 3, 1]]}, 'old Apps Script: fallback GET');
assert.deepEqual(upstreamCalls.map(c => c[1]), ['POST', 'GET']);
console.log('PASS: price ranks — the same path, visitor parameters dropped');

// ---------- The catalog image index, placeholders of all sizes, types, the limit ----------
{
  const m = await import(process.argv[2]);
  const code = (await import('node:fs')).readFileSync(process.argv[3], 'utf8');
  assert.ok(code.includes('const IMAGE_STEM = ' + m.IMAGE_STEM.toString() + ';'), 'IMAGE_STEM matches in Code.js and the Worker');
  const index = ' images.pokemontcg.io/sv1/1 images.scrydex.com/pokemon/mep-79 assets.tcgdex.net/en/sv/svp/166 ';
  for (const k of ['images.pokemontcg.io/sv1/1.png', 'images.pokemontcg.io/sv1/1_hires.png', 'images.pokemontcg.io/sv1/logo.png',
                   'images.pokemontcg.io/sv1/symbol.png', 'images.scrydex.com/pokemon/mep-79/small', 'images.scrydex.com/pokemon/mep-79/large',
                   'images.scrydex.com/pokemon/mep-logo/logo', 'assets.tcgdex.net/en/sv/svp/166/high.webp', 'assets.tcgdex.net/en/sv/svp/logo.webp'])
    assert.ok(m.inCatalog(k, index), k);
  for (const k of ['images.pokemontcg.io/sv1/10.png', 'images.pokemontcg.io/sv2/1.png', 'images.pokemontcg.io/sv2/logo.png',
                   'images.scrydex.com/pokemon/mep-7/large', 'images.scrydex.com/pokemon/zzzq-99999/large', 'images.scrydex.com/pokemon/me-logo/logo',
                   'assets.tcgdex.net/en/sv/svp/16/low.webp', 'assets.tcgdex.net/en/me/me02/logo.webp'])
    assert.ok(!m.inCatalog(k, index), k);

  assert.equal(m.clientKey(new Request('https://x/', {headers: {'cf-connecting-ip': '203.0.113.7'}})), '203.0.113.7');
  assert.equal(m.clientKey(new Request('https://x/', {headers: {'cf-connecting-ip': '2001:db8:0a:b::1'}})), '2001:db8:a:b::/64');
  assert.equal(m.clientKey(new Request('https://x/', {headers: {'cf-connecting-ip': '2001:DB8:a:b:ffff:1:2:3'}})), '2001:db8:a:b::/64');
  assert.equal(m.clientKey(new Request('https://x/', {headers: {'cf-connecting-ip': '2001:db8::7'}})), '2001:db8:0:0::/64');
  assert.equal(m.clientKey(new Request('https://x/', {headers: {'cf-connecting-ip': '::1'}})), '0:0:0:0::/64');

  const st = new Map(), src = [];
  const PH = {large: 'large-placeholder', svg: '<svg/>'};
  const e2 = {IMG: {
    get: async k => st.has(k) ? {body: st.get(k).body, httpMetadata: {contentType: st.get(k).type}, httpEtag: '"e"',
                                  text: async () => new TextDecoder().decode(st.get(k).body), json: async () => JSON.parse(new TextDecoder().decode(st.get(k).body))} : null,
    put: async (k, b, o = {}) => { st.set(k, {body: typeof b === 'string' ? new TextEncoder().encode(b) : new Uint8Array(b), type: o.httpMetadata?.contentType}); },
  }, ASSETS: env.ASSETS};
  const md5 = t => crypto.createHash('md5').update(t).digest('hex');
  const misses = new Map();
  globalThis.caches = {default: {match: async k => misses.get(k.url), put: async (k, r) => { misses.set(k.url, r); }}};
  globalThis.fetch = async url => {
    src.push(url);
    if (url.endsWith('/zzzq-99999/large')) return new Response(PH.large, {headers: {'content-type': 'image/png'}});
    if (url.includes('svgcard')) return new Response(PH.svg, {headers: {'content-type': 'image/svg+xml'}});
    return new Response('PNG', {headers: {'content-type': 'image/png'}});
  };
  const waits = [];
  const g = (p, headers = {}) => worker.fetch(new Request('https://pokedex.test' + p, {headers}), e2, {waitUntil: x => waits.push(x)});
  // The large placeholder (its own MD5) — a refusal without a write; a repeat does not go to the source (negative cache).
  assert.ok(m.PLACEHOLDER_MD5.has('66788e2bfb19d923b2dbd2ebe52ad82c') && m.PLACEHOLDER_MD5.size === 4, 'placeholders of all sizes');
  m.PLACEHOLDER_MD5.add(md5(PH.large));
  let res = await g('/img/images.scrydex.com/pokemon/zzzq-99999/large');
  assert.equal(res.status, 404); await Promise.all(waits);
  res = await g('/img/images.scrydex.com/pokemon/zzzq-99999/large');
  assert.equal(res.status, 404); assert.equal(src.length, 1, 'a source refusal is remembered');
  // Not an image of an allowed type (SVG) — not stored.
  res = await g('/img/images.pokemontcg.io/svgcard/1.png');
  assert.equal(res.status, 404); assert.equal(st.size, 0, 'nothing is written');
  // With an index: pulling only catalog keys.
  await e2.IMG.put('catalog/image-keys.json', JSON.stringify({stems: index}));
  m.resetImageKeys();
  const fetched2 = src.length;
  for (const p of ['/img/images.pokemontcg.io/sv2/1.png', '/img/images.scrydex.com/pokemon/abc-1/large', '/img/images.pokemontcg.io/sv1/10.png']) {
    res = await g(p); assert.equal(res.status, 404, p); assert.match(res.headers.get('cache-control'), /max-age/);
  }
  assert.equal(src.length, fetched2, 'outside the index the source is not requested');
  res = await g('/img/images.pokemontcg.io/sv1/1_hires.png');
  assert.equal(res.status, 200); assert.equal(res.headers.get('x-mirror'), 'filled');
  // An old object with a foreign type is served as an image by its extension, not as SVG.
  st.set('images.pokemontcg.io/old/1.png', {body: new TextEncoder().encode('x'), type: 'image/svg+xml'});
  assert.equal((await g('/img/images.pokemontcg.io/old/1.png')).headers.get('content-type'), 'image/png');
  // /img/ rate limiting per IP (/64).
  const keys = [];
  e2.IMG_LIMIT = {limit: async ({key}) => { keys.push(key); return {success: keys.length < 3}; }};
  assert.equal((await g('/img/images.pokemontcg.io/sv1/1.png', {'cf-connecting-ip': '2001:db8:1:2::5'})).status, 200);
  assert.equal((await g('/img/images.pokemontcg.io/sv1/1.png', {'cf-connecting-ip': '2001:db8:1:2::6'})).status, 200);
  res = await g('/img/images.pokemontcg.io/sv1/1.png', {'cf-connecting-ip': '2001:db8:1:2::7'});
  assert.equal(res.status, 429); assert.deepEqual(new Set(keys), new Set(['2001:db8:1:2::/64']));
  delete e2.IMG_LIMIT;
  // A PUT of the index resets the in-memory index; a GET of the index is not served outside.
  e2.CATALOG_PUSH_TOKEN = 'push-secret';
  const body = JSON.stringify({stems: ' images.pokemontcg.io/sv9/1 '});
  res = await worker.fetch(new Request('https://pokedex.test/api/image-keys', {method: 'PUT', body, headers: {'content-type': 'application/json',
    'content-length': String(body.length), authorization: 'Bearer push-secret', 'x-content-sha256': crypto.createHash('sha256').update(body).digest('hex')}}), e2, {waitUntil(){}});
  // an R2 stub without the sha256 check: put from the test accepts a stream
  assert.equal(res.status, 200);
  assert.equal((await g('/img/images.pokemontcg.io/sv9/1.png')).status, 200, 'a new index applies right away');
  assert.equal((await g('/api/image-keys')).status, 405);
  // Cron: placeholders pulled earlier are deleted by ETag (MD5), the cursor is kept, after the pass — quiet.
  const objects = [{key: 'images.scrydex.com/pokemon/a-1/large', etag: '66788e2bfb19d923b2dbd2ebe52ad82c'},
                   {key: 'images.scrydex.com/pokemon/a-2/large', etag: 'aaaa'}];
  const deleted = [];
  e2.IMG.list = async ({cursor}) => cursor ? {objects: [objects[1]], truncated: false} : {objects: [objects[0]], truncated: true, cursor: 'c1'};
  e2.IMG.delete = async keys => deleted.push(...keys);
  assert.equal(await m.purgePlaceholders(e2), 1);
  assert.equal(await m.purgePlaceholders(e2), 0);
  assert.equal(await m.purgePlaceholders(e2), 0);
  assert.deepEqual(deleted, ['images.scrydex.com/pokemon/a-1/large']);
  assert.ok(JSON.parse(new TextDecoder().decode(st.get('mirror/purge-placeholders').body)).done);
  assert.equal((await g('/img/mirror/purge-placeholders')).status, 404, 'a service key is not readable through /img/');
  console.log('PASS: mirror — catalog keys only, placeholders of all sizes and non-images rejected, a negative cache, the /img/ limit by IPv4 and IPv6 /64, cleanup of old placeholders');
}
'''
import tempfile
src = (ROOT / 'worker/index.js').read_text()
with tempfile.TemporaryDirectory() as tmp:
    w = pathlib.Path(tmp) / 'worker.mjs'
    for name in [f.name for f in (ROOT / 'worker').glob('*.js') if f.name != 'index.js']:
        (w.parent / name).write_bytes((ROOT / 'worker' / name).read_bytes())
    assert "'f294d6fb8b51e54d7fb2df30fd76d283'" in src
    w.write_text(src.replace("'f294d6fb8b51e54d7fb2df30fd76d283'", "'" + __import__('hashlib').md5(b'card-back').hexdigest() + "'", 1))
    t = pathlib.Path(tmp) / 'test.mjs'
    t.write_text(tests)
    subprocess.run(['node', str(t), str(w), str(ROOT / 'src/Code.js')], check=True)
