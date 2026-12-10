"""Обучающий набор фото без сети и Cloudflare (Node): worker /api/photo и web/training.js.

Worker: токен проверяется запросом status к бэкенду и запоминается; неверный/пустой токен → 401 без записи;
не JPEG, пустое фото, плохой meta, GET → 400/405; удачный приём кладёт .jpg и .json в photos/<kind>/<дата>/<id>.
training.js: разметка карт (итог после правок, источник, рамки) и бустера; отправка только при сети,
включённой настройке, токене и фото; ошибка сети → false без исключения и без повторов.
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
  if (String(url) === env.SYNC_URL) { statusCalls++; return Response.json({ ok: JSON.parse(o.body).token === 'good' }); }
  throw new Error('unexpected fetch ' + url);
};
const JPEG = new Uint8Array(500).fill(7); JPEG.set([255, 216, 255]);
const form = (token, photo = JPEG, meta = { kind: 'cards', items: [], outcome: 'added' }) => {
  const f = new FormData();
  if (token !== null) f.append('token', token);
  if (photo) f.append('photo', new Blob([photo], { type: 'image/jpeg' }), 'p.jpg');
  f.append('meta', typeof meta === 'string' ? meta : JSON.stringify(meta));
  return f;
};
const post = f => worker.fetch(new Request('https://pokedex.test/api/photo', { method: 'POST', body: f }), env);

assert.equal((await post(form(null))).status, 401);
assert.equal((await post(form('bad'))).status, 401);
assert.equal(store.size, 0, 'без токена ничего не пишется');
assert.equal((await worker.fetch(new Request('https://pokedex.test/api/photo'), env)).status, 405);
assert.equal((await post(form('good', new Uint8Array(500).fill(1)))).status, 400, 'не JPEG');
assert.equal((await post(form('good', new Uint8Array([255, 216, 255])))).status, 400, 'слишком маленькое');
assert.equal((await post(form('good', JPEG, '[1]'))).status, 400, 'meta не объект');
assert.equal((await post(form('good', JPEG, '{oops'))).status, 400, 'meta не JSON');
assert.equal(store.size, 0);
for (const outcome of ['dismissed', 'abandoned', 'cancelled', undefined]) {
  assert.equal((await post(form('good', JPEG, {kind: 'cards', outcome}))).status, 400);
  assert.equal(store.size, 0);
}
let r = await post(form('good', JPEG, { kind: 'booster', set_id: 'sv8', outcome: 'added' }));
assert.equal(r.status, 200);
const { id } = await r.json();
assert.match(id, /^photos\/booster\/\d{4}\/\d\d\/\d\d\/[0-9a-f-]{36}$/);
assert.deepEqual(store.get(id + '.jpg'), JPEG);
const saved = JSON.parse(store.get(id + '.json'));
assert.equal(saved.set_id, 'sv8'); assert.ok(saved.received_at > 0);
const calls = statusCalls;
r = await post(form('good')); assert.equal(r.status, 200);
assert.match((await r.json()).id, /^photos\/cards\//, 'kind по умолчанию — cards');
assert.equal(statusCalls, calls, 'удачная проверка токена запоминается');
// Статика и зеркало не задеты.
assert.equal(await (await worker.fetch(new Request('https://pokedex.test/index.html'), env)).text(), 'asset');

// ---------- training.js ----------
const card = id => ({ id });
const scan = {
  photo: new Blob([JPEG], { type: 'image/jpeg' }), localMs: 210, geminiRows: [{ set_code: 'PFL', number: '12' }],
  items: [
    { card: card('me2-12'), checked: true, variant: 'holo', qty: 2, box: [10.4, 20, 300, 400], local: true, gemini: true,
      edited: { variant: true }, match: 'photo', alts: [card('me2-13')], vis: { top: [{ id: 'me2-12', d: 9 }, { id: 'x', d: 30 }] } },
    { card: null, error: 'не найдено', line: 'Карта на фото 2', local: true, checked: false },
    { card: card('me2-50'), wrong: true, checked: false, local: true },
  ],
};
const L = { ...training.cardsLabels(scan), outcome: 'added' };
assert.equal(L.kind, 'cards'); assert.equal(L.local_ms, 210); assert.equal(L.gemini_rows.length, 1);
assert.deepEqual(L.items[0], { card_id: 'me2-12', checked: true, wrong: false, variant: 'holo', qty: 2, box: [10, 20, 300, 400], local: true, gemini: true,
  edited: { variant: true }, needs_check: false, low_conf: false, match: 'photo', line: '', error: '', alts: ['me2-13'],
  visual_top: [{ id: 'me2-12', d: 9 }, { id: 'x', d: 30 }] });
assert.equal(L.items[1].card_id, null); assert.equal(L.items[1].checked, false);
assert.equal(L.items[2].wrong, true, '«Не та карта» попадает в разметку');
const B = training.boosterLabels({ setId: 'sv8', price: '1,7', touchedPrice: false, cands: [{ id: 'sv8', src: 'both' }], tagPrice: { value: 1.7, currency: 'EUR' } });
assert.deepEqual(B, { kind: 'booster', set_id: 'sv8', price: '1,7', qty: 1, price_for: 'pack', touched_qty: false, tag_packs: null, touched_set: false, touched_price: false,
  candidates: [{ id: 'sv8', src: 'both' }], tag_price: { value: 1.7, currency: 'EUR' } });

const sent = [];
const deps = extra => ({ onLine: true, on: true, token: 'good', base: 'https://pokedex.test/', lang: 'ru',
  fetch: async (url, o) => { sent.push({ url: String(url), o }); return worker.fetch(new Request(url, o), env); }, ...extra });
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
assert.equal(await training.sendTraining(null, L, deps()), false, 'без фото');
assert.equal(sent.length, 1, 'без сети/настройки/токена/фото запроса нет');
let tries = 0;
assert.equal(await training.sendTraining(scan.photo, L, deps({ fetch: async () => { tries++; throw new TypeError('network'); } })), false);
assert.equal(tries, 1, 'один раз, без повторов');
console.log('PASS: обучающий набор — /api/photo: токен через status (кэш), 401/400/405 без записи, .jpg+.json; разметка карт и бустера; отправка только при сети, настройке, токене; без повторов');
'''

with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    (tmp / 'worker.mjs').write_text((ROOT / 'worker/index.js').read_text())
    for name in ('google-auth.js', 'google-collection.js', 'feedback.js', 'usage-alert.js'):
        (tmp / name).write_bytes((ROOT / 'worker' / name).read_bytes())
    src = (ROOT / 'web/training.js').read_text()
    stub = src.replace("import { getMeta } from './core.js';", "const getMeta = async (k, d) => d;")
    assert stub != src, 'импорт getMeta не найден'
    (tmp / 'training.mjs').write_text(stub)
    (tmp / 'test.mjs').write_text(tests)
    subprocess.run(['node', str(tmp / 'test.mjs'), str(tmp / 'worker.mjs'), str(tmp / 'training.mjs')], check=True)
