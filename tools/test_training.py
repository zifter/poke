"""The photo training set without network or Cloudflare (Node): the worker /api/photo and web/training.js.

Worker: size, token format, rate limit and the token itself (Authorization header) are checked before the body is parsed; the token
is checked with a status request to the backend (or locally against SYNC_TOKEN_SHA256) and the answer is remembered; a bad or empty token -> 401 without a write;
not JPEG, an empty photo, bad meta, GET → 400/405; a successful intake puts .jpg and .json into photos/<kind>/<date>/<id>.
training.js: card labels (the result after edits, the source, frames) and booster labels; sending only when online,
with the setting on, a token and a photo; a network error → false without an exception and without retries.
"""
import pathlib, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
const { default: worker } = await import(process.argv[2]);
const training = await import(process.argv[3]);
const store = new Map();
let statusCalls = 0;
const env = {
  SYNC_URL: 'https://backend.test/exec',
  PHOTOS: { put: async (k, body) => { store.set(k, typeof body === 'string' ? body : new Uint8Array(body)); } },
  IMG: { get: async () => null, put: async () => {} },
  ASSETS: { fetch: async () => new Response('asset') },
};
globalThis.fetch = async (url, o) => {
  if (String(url) === env.SYNC_URL) { statusCalls++; return Response.json({ ok: JSON.parse(o.body).token === GOOD }); }
  throw new Error('unexpected fetch ' + url);
};
const GOOD = 'good-token-0123456789', BAD = 'bad-token-0123456789';
const JPEG = new Uint8Array(500).fill(7); JPEG.set([255, 216, 255]);
const form = (token, photo = JPEG, meta = { kind: 'cards', items: [], outcome: 'added' }) => {
  const f = new FormData();
  if (token !== null) f.token = token;
  if (photo) f.append('photo', new Blob([photo], { type: 'image/jpeg' }), 'p.jpg');
  f.append('meta', typeof meta === 'string' ? meta : JSON.stringify(meta));
  return f;
};
// Like a browser: a multipart body with Content-Length, the token in the Authorization header.
const sized = async (body, headers = {}) => {
  const res = new Response(body);
  const bytes = await res.arrayBuffer();
  return { body: bytes, headers: { 'content-type': res.headers.get('content-type'), 'content-length': String(bytes.byteLength), ...headers } };
};
const post = async (f, extra = {}) => {
  const auth = f.token != null ? { authorization: 'Bearer ' + f.token } : {};
  const { body, headers } = await sized(f, { ...auth, ...extra });
  return worker.fetch(new Request('https://pokedex.test/api/photo', { method: 'POST', body, headers }), env);
};

assert.equal((await post(form(null))).status, 401);
assert.equal((await post(form('short'))).status, 401, 'token format');
assert.equal(statusCalls, 0, 'a malformed token is not sent to Apps Script');
assert.equal((await post(form(BAD))).status, 401);
assert.equal((await post(form(BAD))).status, 401);
assert.equal(statusCalls, 1, 'a bad token is remembered, the repeat does not reach Apps Script');
// Size is checked before parsing the body and before the token.
assert.equal((await post(form(BAD), { 'content-length': String(9 << 20) })).status, 413);
const noLength = await worker.fetch(new Request('https://pokedex.test/api/photo', { method: 'POST', body: 'x' }), env);
assert.equal(noLength.status, 411);
// The body is not parsed before the token check: with a bad token even a non-multipart body gets 401, not 400.
const junk = await worker.fetch(new Request('https://pokedex.test/api/photo', { method: 'POST', body: 'not a form',
  headers: { authorization: 'Bearer ' + BAD, 'content-length': '10' } }), env);
assert.equal(junk.status, 401);
// PHOTO_LIMIT per IP.
env.PHOTO_LIMIT = { limit: async () => ({ success: false }) };
assert.equal((await post(form(GOOD))).status, 429);
delete env.PHOTO_LIMIT;
// SYNC_TOKEN_SHA256 secret: the token is checked in the Worker, Apps Script is not called.
{
  const crypto = await import('node:crypto');
  const calls0 = statusCalls;
  env.SYNC_TOKEN_SHA256 = crypto.createHash('sha256').update('local-token-0123456789').digest('hex');
  assert.equal((await post(form('local-token-0123456789'))).status, 200);
  assert.equal((await post(form(GOOD))).status, 401);
  assert.equal(statusCalls, calls0);
  delete env.SYNC_TOKEN_SHA256;
  store.clear();
}
assert.equal(store.size, 0, 'nothing is written without a token');
assert.equal((await worker.fetch(new Request('https://pokedex.test/api/photo'), env)).status, 405);
assert.equal((await post(form(GOOD, new Uint8Array(500).fill(1)))).status, 400, 'not a JPEG');
assert.equal((await post(form(GOOD, new Uint8Array([255, 216, 255])))).status, 400, 'too small');
assert.equal((await post(form(GOOD, JPEG, '[1]'))).status, 400, 'meta is not an object');
assert.equal((await post(form(GOOD, JPEG, '{oops'))).status, 400, 'meta is not JSON');
assert.equal(store.size, 0);
for (const outcome of ['dismissed', 'abandoned', 'cancelled', undefined]) {
  assert.equal((await post(form(GOOD, JPEG, {kind: 'cards', outcome}))).status, 400);
  assert.equal(store.size, 0);
}
let r = await post(form(GOOD, JPEG, { kind: 'booster', set_id: 'sv8', outcome: 'added' }));
assert.equal(r.status, 200);
const { id } = await r.json();
assert.match(id, /^photos\/booster\/\d{4}\/\d\d\/\d\d\/[0-9a-f-]{36}$/);
assert.deepEqual(store.get(id + '.jpg'), JPEG);
const saved = JSON.parse(store.get(id + '.json'));
assert.equal(saved.set_id, 'sv8'); assert.ok(saved.received_at > 0);
const calls = statusCalls;
r = await post(form(GOOD)); assert.equal(r.status, 200);
assert.match((await r.json()).id, /^photos\/cards\//, 'kind defaults to cards');
assert.equal(statusCalls, calls, 'a successful token check is remembered');
// Static files and the mirror are not affected.
assert.equal(await (await worker.fetch(new Request('https://pokedex.test/index.html'), env)).text(), 'asset');

// ---------- training.js ----------
const card = id => ({ id });
const scan = {
  photo: new Blob([JPEG], { type: 'image/jpeg' }), localMs: 210, geminiRows: [{ set_code: 'PFL', number: '12' }],
  items: [
    { card: card('me2-12'), checked: true, variant: 'holo', qty: 2, box: [10.4, 20, 300, 400], local: true, gemini: true,
      edited: { variant: true }, match: 'photo', alts: [card('me2-13')], vis: { top: [{ id: 'me2-12', d: 9 }, { id: 'x', d: 30 }] } },
    { card: null, error: 'not found', line: 'Card in photo 2', local: true, checked: false },
    { card: card('me2-50'), wrong: true, checked: false, local: true },
  ],
};
const L = { ...training.cardsLabels(scan), outcome: 'added' };
assert.equal(L.kind, 'cards'); assert.equal(L.local_ms, 210); assert.equal(L.gemini_rows.length, 1);
assert.deepEqual(L.items[0], { card_id: 'me2-12', checked: true, wrong: false, variant: 'holo', qty: 2, box: [10, 20, 300, 400], local: true, gemini: true,
  edited: { variant: true }, needs_check: false, low_conf: false, match: 'photo', line: '', error: '', alts: ['me2-13'],
  visual_top: [{ id: 'me2-12', d: 9 }, { id: 'x', d: 30 }] });
assert.equal(L.items[1].card_id, null); assert.equal(L.items[1].checked, false);
assert.equal(L.items[2].wrong, true, '"Wrong card" gets into the labels');
const B = training.boosterLabels({ setId: 'sv8', price: '1,7', touchedPrice: false, cands: [{ id: 'sv8', src: 'both' }], tagPrice: { value: 1.7, currency: 'EUR' } });
assert.deepEqual(B, { kind: 'booster', set_id: 'sv8', price: '1,7', qty: 1, price_for: 'pack', touched_qty: false, tag_packs: null, touched_set: false, touched_price: false,
  candidates: [{ id: 'sv8', src: 'both' }], tag_price: { value: 1.7, currency: 'EUR' } });

const sent = [];
const deps = extra => ({ onLine: true, on: true, token: GOOD, base: 'https://pokedex.test/', lang: 'ru',
  fetch: async (url, o) => {
    sent.push({ url: String(url), o });
    assert.equal(o.headers.authorization, 'Bearer ' + GOOD, 'token in the header');
    assert.equal(o.body.get('token'), null, 'no token in the body');
    const { body, headers } = await sized(o.body, o.headers);
    return worker.fetch(new Request(url, { method: o.method, body, headers }), env);
  }, ...extra });
const before = store.size;
for (const outcome of ['dismissed', 'cancelled', 'abandoned', undefined]) {
  assert.equal(await training.sendTraining(scan.photo, { ...L, outcome }, deps()), false);
}
assert.equal(sent.length, 0);
assert.equal(await training.sendTraining(scan.photo, L, deps()), true);
assert.equal(sent.length, 1); assert.equal(sent[0].url, 'https://pokedex.test/api/photo');
assert.equal(store.size, before + 2);
const meta = JSON.parse([...store.entries()].filter(([k]) => k.endsWith('.json')).pop()[1]);
assert.equal(meta.v, 1); assert.equal(meta.kind, 'cards'); assert.equal(meta.items[0].card_id, 'me2-12'); assert.equal(meta.lang, 'ru');
for (const extra of [{ onLine: false }, { on: false }, { token: '' }]) {
  assert.equal(await training.sendTraining(scan.photo, L, deps(extra)), false, JSON.stringify(extra));
}
assert.equal(await training.sendTraining(null, L, deps()), false, 'no photo');
assert.equal(sent.length, 1, 'no request without network/setting/token/photo');
let tries = 0;
assert.equal(await training.sendTraining(scan.photo, L, deps({ fetch: async () => { tries++; throw new TypeError('network'); } })), false);
assert.equal(tries, 1, 'once, without retries');
console.log('PASS: training set — /api/photo: the token via status (cached), 401/400/405 without writes, .jpg+.json; card and booster labels; sending only with network, the setting, a token; no retries');
'''

with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    (tmp / 'worker.mjs').write_text((ROOT / 'worker/index.js').read_text())
    for name in [f.name for f in (ROOT / 'worker').glob('*.js') if f.name != 'index.js']:
        (tmp / name).write_bytes((ROOT / 'worker' / name).read_bytes())
    src = (ROOT / 'web/training.js').read_text()
    stub = src.replace("import { getMeta } from './core.js';", "const getMeta = async (k, d) => d;")
    assert stub != src, 'the getMeta import was not found'
    (tmp / 'training.mjs').write_text(stub)
    (tmp / 'test.mjs').write_text(tests)
    subprocess.run(['node', str(tmp / 'test.mjs'), str(tmp / 'worker.mjs'), str(tmp / 'training.mjs')], check=True)
