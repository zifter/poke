"""Share link expiry and reissue in the Drive DO and the Worker (Node, offline).

Checks: an old shares table (no expiry columns) is upgraded in place and its links never expire; create accepts only
expiresDays of 7/30/90 or none; list reports expires/days and the expiry/reissue capabilities; an expired link answers 404
to viewers and trade requests but stays in the owner's list; reissue makes a new link with the same name, cards and lifetime
and revokes the old one (row, route, revoke marker) in one step; the edge cache never serves a copy past x-share-expires.
"""
import pathlib
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]

tests = r'''
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const { default: worker } = await import(process.argv[2]);
const C = await import(process.argv[3]);
const ACC = 'a'.repeat(64);
const store = new Map();
const bucket = { get: async k => store.has(k) ? { json: async () => JSON.parse(store.get(k)), text: async () => store.get(k) } : null,
  head: async k => store.has(k) ? {} : null, put: async (k, v) => { store.set(k, v); }, delete: async ks => [].concat(ks).forEach(k => store.delete(k)) };
const db = new DatabaseSync(':memory:');
const kv = new Map([['profile', { credential: 'x', sessions: {} }], ['file', 'sheet-1']]);
const storage = { sql: { exec: (q, ...a) => { const rows = db.prepare(q).all(...a); return { toArray: () => rows }; } },
  get: async k => kv.get(k), put: async (k, v) => { kv.set(k, v); }, delete: async () => {} };
const box = new C.DriveAccount({ id: { toString: () => ACC }, storage }, { ROUTES: bucket });
const manage = async changes => (await box.manageShares(changes)).json();
// A viewer read through the DO, from a warm snapshot (no Sheets call).
const CARDS = [{ card_id: 'sv1-1', name: 'A', set_name: 'S', number: '1', variant: 'normal', qty: 1, image: '' }];
const read = async (id, action = 'read-share', trade) => {
  db.exec('CREATE TABLE IF NOT EXISTS share_cache (id TEXT PRIMARY KEY, at INTEGER, cards TEXT)');
  db.prepare('INSERT OR REPLACE INTO share_cache VALUES (?, ?, ?)').run(id, Date.now(), JSON.stringify(CARDS));
  return box.fetch(new Request('https://account.internal/' + action, { method: 'POST', body: JSON.stringify({ id, trade }) }));
};

// An account from before expiry: the old three-column table and a link in it.
db.exec('CREATE TABLE shares (id TEXT PRIMARY KEY, name TEXT, selection TEXT)');
const OLD = '00000000-0000-4000-8000-000000000001';
db.prepare('INSERT INTO shares VALUES (?, ?, ?)').run(OLD, 'Old link', 'null');
let list = await manage({ op: 'list' });
assert.equal(list.expiry, true); assert.equal(list.reissue, true);
assert.deepEqual(list.links, [{ id: OLD, name: 'Old link', expires: null, days: null }], 'old link upgraded, never expires');
assert.equal((await read(OLD)).status, 200, 'an old link still opens');
assert.equal((await manage({ op: 'list' })).links.length, 1, 'the upgrade is idempotent');

// Create: only the offered lifetimes.
for (const bad of [5, '7', 0.5, -30, 365]) assert.equal((await box.manageShares({ op: 'create', name: 'x', ids: null, expiresDays: bad })).status, 400, 'expiresDays ' + bad);
const before = Date.now();
const { id: WEEK } = await manage({ op: 'create', name: 'Week', ids: ['u1'], expiresDays: 7 });
const { id: FOREVER } = await manage({ op: 'create', name: 'Forever', ids: null });
list = (await manage({ op: 'list' })).links;
const week = list.find(link => link.id === WEEK);
assert.equal(week.days, 7);
assert.ok(week.expires >= before + 7 * 864e5 && week.expires <= Date.now() + 7 * 864e5, 'expires in 7 days');
assert.equal(list.find(link => link.id === FOREVER).expires, null);
let r = await read(WEEK);
assert.equal(r.status, 200);
assert.equal(r.headers.get('x-share-expires'), String(week.expires), 'the edge cache learns the expiry');
assert.equal((await read(FOREVER)).headers.get('x-share-expires'), null);

// Expired: viewers and trade requests get 404, the owner still sees the link.
db.prepare('UPDATE shares SET expires = ? WHERE id = ?').run(Date.now() - 1, WEEK);
assert.equal((await read(WEEK)).status, 404, 'an expired link is gone for viewers');
assert.equal((await read(WEEK, 'submit-trade', { from_name: 'A', items: [{ card_id: 'sv1-1', variant: 'normal', qty: 1 }] })).status, 404);
assert.ok((await manage({ op: 'list' })).links.some(link => link.id === WEEK), 'kept in the owner list');

// Reissue: same name, cards and lifetime from now; the old link is revoked (row, route, marker) in the same step.
const oldCode = await C.shareCode(ACC, WEEK);
store.set('share-routes/' + oldCode, JSON.stringify({ account: ACC, id: WEEK }));
const { id: NEW } = await manage({ op: 'reissue', id: WEEK });
assert.ok(NEW && NEW !== WEEK);
list = (await manage({ op: 'list' })).links;
assert.ok(!list.some(link => link.id === WEEK), 'old link removed');
const fresh = list.find(link => link.id === NEW);
assert.equal(fresh.name, 'Week'); assert.equal(fresh.days, 7);
assert.ok(fresh.expires > Date.now() + 6.9 * 864e5, 'a new full lifetime');
assert.equal(db.prepare('SELECT selection FROM shares WHERE id = ?').get(NEW).selection, '["u1"]', 'same cards');
assert.ok(!store.has('share-routes/' + oldCode), 'old short code route dropped');
assert.ok(store.has(C.revokedKey(ACC, WEEK)), 'old link revoke marker');
assert.equal((await read(WEEK)).status, 404); assert.equal((await read(NEW)).status, 200);
const { id: NEW2 } = await manage({ op: 'reissue', id: FOREVER });
assert.equal((await manage({ op: 'list' })).links.find(link => link.id === NEW2).expires, null, 'a never-expiring link stays so');
assert.equal((await box.manageShares({ op: 'reissue', id: 'nope' })).status, 404);

// The Worker edge cache: a copy is not served past its x-share-expires.
const edge = new Map();
globalThis.caches = { default: { match: async k => edge.get(k.url)?.clone(), put: async (k, v) => { edge.set(k.url, v); }, delete: async k => edge.delete(k.url) } };
let doCalls = 0;
const ID = '11111111-2222-3333-4444-555555555555';
const env = { ROUTES: bucket, DRIVE_ACCOUNTS: { idFromString: x => x, get: () => ({ fetch: async () => { doCalls++;
  return Response.json({ ok: true, name: 'n', cards: [] }, { headers: { 'x-share-expires': String(Date.now() + 1000) } }); } }) } };
const view = () => worker.fetch(new Request('https://poke.zifter.dev/api/shared/resolve', { method: 'POST', headers: { 'x-share-link': ACC + '/' + ID } }), env, { waitUntil() {} });
r = await view();
assert.equal(r.status, 200); assert.equal(doCalls, 1);
assert.ok(edge.get('https://shared.internal/' + ACC + '/' + ID).headers.get('x-share-expires'), 'the expiry is stored with the copy');
r = await view();
assert.equal(r.headers.get('x-shared-cache'), 'hit'); assert.equal(doCalls, 1);
const stale = edge.get('https://shared.internal/' + ACC + '/' + ID);
edge.set('https://shared.internal/' + ACC + '/' + ID, new Response(await stale.clone().text(), { headers: { 'content-type': 'application/json', 'x-share-expires': String(Date.now() - 1) } }));
r = await view();
assert.notEqual(r.headers.get('x-shared-cache'), 'hit', 'an expired copy is not served'); assert.equal(doCalls, 2);
console.log('PASS: link expiry (old links never expire, 7/30/90 only, 404 after expiry, edge cache stops at the expiry) and one-step reissue');
'''

with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'test.mjs'
    probe.write_text(tests)
    subprocess.run(['node', str(probe), (ROOT / 'worker/index.js').as_uri(), (ROOT / 'worker/google-collection.js').as_uri()], check=True)
