"""Drive share links after the 2026-12-12 sharing audit (Node, offline).

Checks: an old direct link (#d/<account>/<id>) is read through POST /api/shared/resolve with the x-share-link header and gets
its short-code route (so the page can switch to the short code), but a revoked one does not; an account id from another
namespace is a plain 404 (it used to be 503); a short code whose route was recreated after a revocation is still not served
from the edge cache; the DO sends only catalog image URLs; the Worker and Apps Script image patterns match; the PWA no longer
builds direct links with the account id.
"""
import pathlib
import re
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]

tests = r'''
import assert from 'node:assert/strict';
const { default: worker } = await import(process.argv[2]);
const C = await import(process.argv[3]);
const ACC = 'a'.repeat(64), ID = '11111111-2222-3333-4444-555555555555';
const store = new Map(), edge = new Map();
const bucket = { get: async k => store.has(k) ? { json: async () => JSON.parse(store.get(k)), text: async () => store.get(k) } : null,
  head: async k => store.has(k) ? {} : null, put: async (k, v) => { store.set(k, v); }, delete: async ks => [].concat(ks).forEach(k => store.delete(k)) };
globalThis.caches = { default: { match: async k => edge.get(k.url)?.clone(), put: async (k, r) => { edge.set(k.url, r); }, delete: async k => edge.delete(k.url) } };
const reads = [];
const env = { ROUTES: bucket, IMG: bucket, DRIVE_ACCOUNTS: {
  idFromString: x => { if (!/^[0-9a-f]{64}$/.test(x) || x.startsWith('f')) throw TypeError('Invalid Durable Object ID'); return x; },
  get: account => ({ fetch: async (url, o) => { reads.push({ account, ...JSON.parse(o.body) });
    return Response.json({ ok: true, name: 'n', cards: [] }); } }) } };
const ctx = { waitUntil() {} };
const resolve = headers => worker.fetch(new Request('https://poke.zifter.dev/api/shared/resolve', { method: 'POST', headers }), env, ctx);
const code = await C.shareCode(ACC, ID);

// The old direct link in a header: read from the owner's DO, and the short-code route appears.
let r = await resolve({ 'x-share-link': ACC + '/' + ID });
assert.equal(r.status, 200);
assert.deepEqual(reads.at(-1), { account: ACC, id: ID }, 'the DO of the account from the header');
assert.deepEqual(JSON.parse(store.get('share-routes/' + code)), { account: ACC, id: ID }, 'the route for the short code');
r = await resolve({ 'x-share-code': code });
assert.equal(r.status, 200, 'the short code now opens the same link');
// A revoked link gets no route back.
store.clear(); edge.clear();
store.set(C.revokedKey(ACC, ID), '1');
await resolve({ 'x-share-link': ACC + '/' + ID });
assert.ok(!store.has('share-routes/' + code), 'no route for a revoked link');
// A malformed header is a 404 without a DO call.
const n = reads.length;
assert.equal((await resolve({ 'x-share-link': ACC + '/../' + ID })).status, 404);
assert.equal(reads.length, n);

// An account id of another namespace: 404 both in the header and in the old path form (it used to be 503).
const BAD = 'f'.repeat(64);
assert.equal((await resolve({ 'x-share-link': BAD + '/' + ID })).status, 404);
assert.equal((await worker.fetch(new Request('https://poke.zifter.dev/api/shared/' + BAD + '/' + ID), env, ctx)).status, 404);

// A short code whose route came back after a revocation (a race with a read) is not served from the cache.
store.clear(); edge.clear();
store.set('share-routes/' + code, JSON.stringify({ account: ACC, id: ID }));
edge.set('https://shared.internal/' + code, new Response('{"ok":true,"name":"old","cards":[]}', { headers: { 'content-type': 'application/json' } }));
r = await resolve({ 'x-share-code': code });
assert.equal(r.headers.get('x-shared-cache'), 'hit', 'a live code comes from the cache');
store.set(C.revokedKey(ACC, ID), '1');
edge.set('https://shared.internal/' + code, new Response('{"ok":true,"name":"old","cards":[]}', { headers: { 'content-type': 'application/json' } }));
r = await resolve({ 'x-share-code': code });
assert.notEqual(r.headers.get('x-shared-cache'), 'hit', 'the revoke marker wins over a stale route');

// The DO sends only catalog image URLs, whatever the sheet cell holds.
const rows = [
  { card_id: 'a', image: 'https://images.scrydex.com/pokemon/sv1-1/large' },
  { card_id: 'b', image: 'https://assets.tcgdex.net/en/sv/sv1/1/high.webp' },
  { card_id: 'c', image: 'https://drive.google.com/uc?id=owner-photo' },
  { card_id: 'd', image: 'http://images.pokemontcg.io/sv1/1.png' },
  { card_id: 'e', image: 'https://images.pokemontcg.io.evil.example/x.png' },
  { card_id: 'f', image: 'https://images.pokemontcg.io/x" onerror="alert(1)' },
  { card_id: 'g' },
];
const reply = await C.DriveAccount.prototype.shareReply.call({}, '/read-share', { name: 'n' }, rows, {});
assert.deepEqual((await reply.json()).cards.map(card => card.image), ['https://images.scrydex.com/pokemon/sv1-1/large',
  'https://assets.tcgdex.net/en/sv/sv1/1/high.webp', '', '', '', '', '']);
console.log('PASS: old direct links via a header get a short-code route (not when revoked), foreign account ids are 404, a stale route does not beat the revoke marker, only catalog images leave the DO');
'''

with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'test.mjs'
    probe.write_text(tests)
    subprocess.run(['node', str(probe), (ROOT / 'worker/index.js').as_uri(), (ROOT / 'worker/google-collection.js').as_uri()], check=True)

# The image pattern is the same in the Worker and in Apps Script.
edge = re.search(r"export const SHARE_IMAGE = (/.+/i);", (ROOT / 'worker/edge.js').read_text()).group(1)
code = re.search(r"const SHARE_IMAGE_ = (/.+/i);", (ROOT / 'src/Code.js').read_text()).group(1)
assert edge == code, 'SHARE_IMAGE (worker/edge.js) and SHARE_IMAGE_ (src/Code.js) differ'
# The PWA builds Drive links only as short codes: no account id in the source or in a link.
net = (ROOT / 'web/net.js').read_text()
assert "'d/' + result.accountId" not in net, 'the share source must not carry the account id'
sharing = (ROOT / 'web/sharing.js').read_text()
assert "if (shortLinks && source.startsWith('d/'))" not in sharing, 'Drive links must always be short codes'
shared = (ROOT / 'web/shared.js').read_text()
assert "fetch('./api/shared/' + match[2]" not in shared, 'an old direct link must not put the account id into a request path'
print('PASS: one image pattern in the Worker and Apps Script; the PWA makes only short Drive links and sends old ones in a header')
