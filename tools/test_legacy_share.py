"""Old share links to an Apps Script collection (#s.<code>, #s/<deployment>/<id>) through the Worker (Node, offline).

Checks: reading /api/shared/legacy/<id> goes to Apps Script with the secret in the body and is edge-cached; a trade request
is POST only, with Turnstile and TRADE_LIMIT per /64; Apps Script errors map to HTTP codes; no SYNC_URL gives 503;
a bad id or method gives 404/405 without calling Apps Script.
"""
import pathlib, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
const { default: worker } = await import(process.argv[2]);
const ID = '11111111-2222-3333-4444-555555555555';
const cache = new Map();
globalThis.caches = { default: { match: async k => cache.get(k.url)?.clone(), put: async (k, r) => { cache.set(k.url, r); } } };
const calls = [];
let reply = { ok: true, name: 'Trades', cards: [{ card_id: 'sv1-1', qty: 1 }] };
let captcha = true;
globalThis.fetch = async (url, o) => {
  if (String(url).startsWith('https://challenges.cloudflare.com/')) return Response.json({ success: captcha });
  assert.equal(url, 'https://script.test/exec');
  const body = JSON.parse(o.body);
  calls.push(body);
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
assert.deepEqual(await r.json(), reply);
assert.deepEqual(calls[0], { action: 'readShare', id: ID, key: 'worker-secret' }, 'secret in the body, id from the path');
r = await get('/api/shared/legacy/' + ID);
assert.equal(r.headers.get('x-shared-cache'), 'hit'); assert.equal(calls.length, 1, 'repeat comes from the edge cache');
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
console.log('PASS: old links through the Worker: secret in the body, edge cache, Turnstile and per-/64 limit before Apps Script, error codes');
'''
with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'test.mjs'
    probe.write_text(tests)
    subprocess.run(['node', str(probe), (ROOT / 'worker/index.js').as_uri()], check=True)
