"""Old share links to an Apps Script collection (#s.<code>, #s/<deployment>/<id>) through the Worker (Node, offline).

Checks: reading /api/shared/legacy/<id> goes to Apps Script with the secret in the body and is edge-cached; a trade request
is POST only, with Turnstile and TRADE_LIMIT per /64; Apps Script errors map to HTTP codes; no SYNC_URL gives 503;
a bad id or method gives 404/405 without calling Apps Script. An id missing from the Apps Script list of link ids
('shareIds', cached, refreshed at most every LEGACY_IDS_REFRESH s) gets 404 without readShare; an old Apps Script without
'shareIds' keeps the old behaviour; a revocation reported by Apps Script (/api/shared/legacy-revoked) evicts the cached copy;
non-catalog image URLs are blanked.
"""
import pathlib, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
const { default: worker } = await import(process.argv[2]);
const ID = '11111111-2222-3333-4444-555555555555';
const cache = new Map();
globalThis.caches = { default: { match: async k => cache.get(k.url)?.clone(), put: async (k, r) => { cache.set(k.url, r); }, delete: async k => cache.delete(k.url) } };
const calls = [];
let reply = { ok: true, name: 'Trades', cards: [{ card_id: 'sv1-1', qty: 1 }] };
let ids = null;   // null: an Apps Script without the shareIds action
let captcha = true;
globalThis.fetch = async (url, o) => {
  if (String(url).startsWith('https://challenges.cloudflare.com/')) return Response.json({ success: captcha });
  assert.equal(url, 'https://script.test/exec');
  const body = JSON.parse(o.body);
  calls.push(body);
  if (body.action === 'shareIds') return Response.json(ids ? { ok: true, ids } : { ok: false, error: 'bad token' });
  return Response.json(typeof reply === 'function' ? reply(body) : reply);
};
const counts = new Map();
const env = { SYNC_URL: 'https://script.test/exec', CATALOG_PUSH_TOKEN: 'worker-secret', TURNSTILE_SECRET: 'ts',
  TRADE_LIMIT: { limit: async ({ key }) => { counts.set(key, (counts.get(key) || 0) + 1); return { success: counts.get(key) <= 3 }; } },
  ASSETS: { fetch: async () => new Response('asset') } };
const ctx = { waitUntil() {} };
const get = (path, init = {}) => worker.fetch(new Request('https://poke.zifter.dev' + path, init), env, ctx);

let r = await get('/api/shared/legacy/' + ID);
assert.equal(r.status, 200);
assert.deepEqual(await r.json(), { ok: true, name: 'Trades', cards: [{ card_id: 'sv1-1', qty: 1, image: '' }] }, 'a card without an image gets image \'\'');
assert.deepEqual(calls[0], { action: 'shareIds', key: 'worker-secret' }, 'the list of link ids first');
assert.deepEqual(calls[1], { action: 'readShare', id: ID, key: 'worker-secret' }, 'secret in the body, id from the path');
r = await get('/api/shared/legacy/' + ID);
assert.equal(r.headers.get('x-shared-cache'), 'hit'); assert.equal(calls.length, 2, 'repeat comes from the edge cache (and the list too)');
reply = { ok: false };
assert.equal((await get('/api/shared/legacy/' + ID.replace('1', '9'))).status, 404, 'missing link -> 404');
reply = { ok: false, error: 'forbidden' };
assert.equal((await get('/api/shared/legacy/' + ID.replace('1', '8'))).status, 503, 'Apps Script rejecting the Worker secret -> 503');
assert.equal((await get('/api/shared/legacy/nope')).status, 404);
assert.equal((await get('/api/shared/legacy/' + ID, { method: 'POST' })).status, 405);
const before = calls.length;

const trade = (token, ip = '2001:db8:5:5::1', body = { from_name: 'Ash', items: [{ card_id: 'sv1-1', qty: 1 }] }) =>
  get('/api/shared/legacy/' + ID + '/trade', { method: 'POST', body: JSON.stringify(body),
    headers: { 'x-turnstile': token, 'cf-connecting-ip': ip } });
captcha = false;
r = await trade('bad');
assert.equal(r.status, 403); assert.equal((await r.json()).error, 'captcha');
assert.equal(calls.length, before, 'without Turnstile Apps Script is not called');
captcha = true;
reply = body => body.action === 'submitTrade' ? { ok: true, id: 'trade-1' } : {};
r = await trade('good', '2001:db8:5:5::2');
assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true, id: 'trade-1' });
assert.deepEqual(calls.at(-1), { action: 'submitTrade', id: ID, trade: { from_name: 'Ash', items: [{ card_id: 'sv1-1', qty: 1 }] }, key: 'worker-secret' });
reply = { ok: false, error: 'changed' };
r = await trade('good', '2001:db8:5:5::3');
assert.equal(r.status, 409); assert.equal((await r.json()).error, 'changed');
assert.equal((await trade('good', '2001:db8:5:5::4')).status, 429, 'TRADE_LIMIT per /64');
assert.equal((await get('/api/shared/legacy/' + ID + '/trade')).status, 405);
assert.equal((await worker.fetch(new Request('https://poke.zifter.dev/api/shared/legacy/' + ID.replace('1', '7')), { ...env, SYNC_URL: '' }, ctx)).status, 503);

// ---------- The list of live link ids (an updated Apps Script) ----------
cache.clear(); calls.length = 0; ids = [ID];
reply = { ok: true, name: 'Trades', cards: [{ card_id: 'sv1-1', qty: 1, image: 'https://images.pokemontcg.io/sv1/1.png' },
  { card_id: 'sv1-2', qty: 1, image: 'https://owner.example/me.jpg' }, { card_id: 'sv1-3', qty: 1, image: 'javascript:alert(1)' }] };
r = await get('/api/shared/legacy/' + ID);
assert.equal(r.status, 200);
assert.deepEqual((await r.json()).cards.map(c => c.image), ['https://images.pokemontcg.io/sv1/1.png', '', ''], 'only catalog images');
const RANDOM = 'abcdefab-0000-4000-8000-000000000000';
const reads = () => calls.filter(c => c.action === 'readShare').length;
const lists = () => calls.filter(c => c.action === 'shareIds').length;
assert.equal(reads(), 1); assert.equal(lists(), 1);
for (let i = 0; i < 5; i++) assert.equal((await get('/api/shared/legacy/' + RANDOM.replace('0000-4', i + '000-4'))).status, 404);
assert.equal(reads(), 1, 'random ids never reach readShare');
assert.equal(lists(), 1, 'a fresh list is not refetched for every unknown id');
assert.ok(!cache.has('https://shared.internal/legacy/' + RANDOM), 'an unknown id is not cached (a new link opens on the next try)');
// The list is older than LEGACY_IDS_REFRESH: one unknown id refetches it once, and a link created meanwhile opens.
const listKey = 'https://shared.internal/legacy-ids/v1';
const aged = async seconds => { const e = await cache.get(listKey).clone().json(); e.at -= seconds * 1000;
  cache.set(listKey, new Response(JSON.stringify(e), { headers: { 'content-type': 'application/json' } })); };
await aged(10); ids = [ID, RANDOM];
r = await get('/api/shared/legacy/' + RANDOM);
assert.equal(r.status, 200, 'a link created a moment ago'); assert.equal(lists(), 2); assert.equal(reads(), 2);
// A trade on an unknown id does not reach Apps Script either.
captcha = true;
const before2 = calls.length;
r = await get('/api/shared/legacy/' + RANDOM.replace('abcd', 'ffff') + '/trade', { method: 'POST', body: JSON.stringify({ from_name: 'A', items: [{ qty: 1 }] }),
  headers: { 'x-turnstile': 'ok', 'cf-connecting-ip': '2001:db8:9:9::1' } });
assert.equal(r.status, 404); assert.ok(calls.slice(before2).every(c => c.action === 'shareIds'), 'no submitTrade for an unknown id');
// Revocation reported by Apps Script: a marker in the private bucket, the cached copy is not served.
const store = new Map();
env.ROUTES = { head: async k => store.has(k) ? {} : null, get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } };
assert.equal((await get('/api/shared/legacy/' + ID)).headers.get('x-shared-cache'), 'hit');
const revoke = (auth, body = JSON.stringify({ id: ID })) => get('/api/shared/legacy-revoked', { method: 'POST', body, headers: { authorization: auth } });
assert.equal((await revoke('Bearer wrong')).status, 403);
assert.equal((await revoke('Bearer worker-secret', '{"id":"../x"}')).status, 400);
assert.equal((await revoke('Bearer worker-secret')).status, 200);
assert.ok(store.has('share-revoked/legacy/' + ID), 'revoke marker');
const n = reads();
cache.set('https://shared.internal/legacy/' + ID, new Response('{"ok":true,"name":"old","cards":[]}', { headers: { 'content-type': 'application/json' } }));
r = await get('/api/shared/legacy/' + ID);
assert.equal(r.status, 404, 'a revoked old link is not served from any colo cache'); assert.equal(reads(), n);
// Without the push, the list alone drops a revoked link when it is refreshed.
store.clear(); ids = [];
if (cache.has(listKey)) await aged(120);   // the revoke report already evicted it in this colo
cache.set('https://shared.internal/legacy/' + RANDOM, new Response('{"ok":true,"name":"old","cards":[]}', { headers: { 'content-type': 'application/json' } }));
assert.equal((await get('/api/shared/legacy/' + RANDOM)).status, 404, 'gone from the list');
console.log('PASS: old links: unknown ids never reach Apps Script, the id list refresh is throttled, revocation evicts the cache, only catalog images');
console.log('PASS: old links through the Worker: secret in the body, edge cache, Turnstile and per-/64 limit before Apps Script, error codes');
'''
with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'test.mjs'
    probe.write_text(tests)
    subprocess.run(['node', str(probe), (ROOT / 'worker/index.js').as_uri()], check=True)
