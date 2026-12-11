"""Мелкие находки обзора безопасности на заглушках, без сети (Node).

Проверяет: защитные заголовки на ответах Worker (API, /img/ с CSP sandbox, 301 прежнего адреса, 429), статика ASSETS
не трогается; пределы объёма на аккаунт в DO (число ссылок, карт в подборке, срок и число обработанных обменов);
отозванная ссылка не отдаётся из кэша края (отметка отзыва и маршрут кода); телеметрия молчит при сигнале приватности.
"""
import pathlib, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const W = await import(process.argv[2]);
const { default: worker, DriveAccount } = W;
const C = await import(process.argv[3]);
globalThis.fetch = async () => new Response('no', { status: 404 });

// ---------- Заголовки ----------
const env = { ASSETS: { fetch: async () => new Response('asset', { headers: { 'x-from': 'assets' } }) },
  IMG: { get: async k => k === 'images.pokemontcg.io/sv1/1.png' ? { body: 'png', httpMetadata: { contentType: 'image/svg+xml' }, httpEtag: '"e"' } : null, head: async () => null } };
const call = (url, init) => worker.fetch(new Request(url, init), env, { waitUntil() {} });
const api = await call('https://poke.zifter.dev/api/health');
for (const [h, v] of [['x-content-type-options', 'nosniff'], ['strict-transport-security', 'max-age=63072000; includeSubDomains'],
  ['content-security-policy', "default-src 'none'; frame-ancestors 'none'"], ['x-frame-options', 'DENY'], ['referrer-policy', 'no-referrer']])
  assert.equal(api.headers.get(h), v, 'api ' + h);
const img = await call('https://poke.zifter.dev/img/images.pokemontcg.io/sv1/1.png');
assert.equal(img.headers.get('content-security-policy'), "default-src 'none'; sandbox");
assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
assert.equal(img.headers.get('content-type'), 'image/png', 'чужой тип из R2 не отдаётся');
assert.equal(img.headers.get('access-control-allow-origin'), '*');
const moved = await call('https://cards.zifter.dev/en/');
assert.equal(moved.status, 301); assert.equal(moved.headers.get('strict-transport-security'), W.HSTS);
const asset = await call('https://poke.zifter.dev/app.js');
assert.equal(asset.headers.get('x-from'), 'assets'); assert.equal(asset.headers.get('content-security-policy'), null, 'статика — заголовки из _headers');
env.API_LIMIT = { limit: async () => ({ success: false }) };
const limited = await call('https://poke.zifter.dev/api/config');
assert.equal(limited.status, 429); assert.equal(limited.headers.get('x-content-type-options'), 'nosniff');
delete env.API_LIMIT;

// ---------- Объём на аккаунт ----------
const account = (extraEnv = {}) => {
  const db = new DatabaseSync(':memory:');
  const storage = { sql: { exec: (q, ...a) => { const rows = db.prepare(q).all(...a); return { toArray: () => rows }; } },
    get: async () => undefined, put: async () => {}, delete: async () => {} };
  return { db, box: new DriveAccount({ id: { toString: () => 'a'.repeat(64) }, storage }, { ...extraEnv }) };
};
{
  const { box } = account();
  for (let i = 0; i < C.SHARE_MAX; i++) assert.equal((await box.manageShares({ op: 'create', name: 'n' + i, ids: null })).status, 200);
  const over = await box.manageShares({ op: 'create', name: 'one more', ids: null });
  assert.equal(over.status, 409); assert.equal((await over.json()).error, 'share-limit');
  const { box: other } = account();
  const big = await other.manageShares({ op: 'create', name: 'big', ids: Array.from({ length: C.SHARE_IDS_MAX + 1 }, (_, i) => 'u' + i) });
  assert.equal((await big.json()).error, 'share-limit');
  assert.equal((await other.manageShares({ op: 'create', name: 'ok', ids: Array.from({ length: C.SHARE_IDS_MAX }, (_, i) => 'u' + i) })).status, 200);
}
{
  const { db, box } = account();
  db.exec('CREATE TABLE IF NOT EXISTS trades (id TEXT PRIMARY KEY, share_id TEXT, share_name TEXT, created_at INTEGER, status TEXT, from_name TEXT, contact TEXT, comment TEXT, items TEXT)');
  const ins = db.prepare('INSERT INTO trades VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const old = Date.now() - (C.TRADE_DONE_DAYS + 1) * 864e5;
  ins.run('old-done', 's', 'n', old, 'done', 'x', '', '', '[]');
  ins.run('old-new', 's', 'n', old, 'new', 'x', '', '', '[]');
  for (let i = 0; i < C.TRADE_ROWS - 1; i++) ins.run('d' + i, 'z', 'n', Date.now() - 1000 + i, 'done', 'x', '', '', '[]');
  const cards = [{ card_id: 'sv1-1', name: 'A', set_name: 'S', number: '1', variant: 'normal', qty: 1 }];
  const res = box.submitTrade({ id: 's', name: 'n' }, cards, { from_name: 'Ash', items: [{ card_id: 'sv1-1', variant: 'normal', qty: 1 }] });
  assert.equal(res.status, 200);
  const ids = new Set(db.prepare('SELECT id FROM trades').all().map(r => r.id));
  assert.ok(!ids.has('old-done'), 'старый обработанный удалён');
  assert.ok(ids.has('old-new'), 'необработанный не удаляется');
  assert.ok(ids.size <= C.TRADE_ROWS, 'строк не больше предела: ' + ids.size);
  assert.ok(!ids.has('d0'), 'сверх предела — самые старые обработанные');
}

// ---------- Отзыв ссылки и кэш края ----------
{
  const store = new Map();
  const bucket = { get: async k => store.has(k) ? { json: async () => JSON.parse(store.get(k)), text: async () => store.get(k) } : null,
    head: async k => store.has(k) ? {} : null, put: async (k, v) => { store.set(k, v); }, delete: async ks => [].concat(ks).forEach(k => store.delete(k)) };
  // DO пишет отметку отзыва в закрытый бакет.
  const { box } = account({ ROUTES: bucket });
  const { id } = await (await box.manageShares({ op: 'create', name: 'n', ids: null })).json();
  await box.manageShares({ op: 'revoke', id });
  assert.ok(store.has(C.revokedKey('a'.repeat(64), id)), 'отметка отзыва');
  // Worker: запись в кэше есть, но ссылка отозвана — кэш не отдаётся и удаляется.
  const edge = new Map(), ACC = 'b'.repeat(64), ID = '11111111-2222-3333-4444-555555555555', CODE = 'C'.repeat(22);
  globalThis.caches = { default: { match: async k => edge.get(k.url)?.clone(), put: async (k, r) => { edge.set(k.url, r); }, delete: async k => edge.delete(k.url) } };
  const cached = () => new Response(JSON.stringify({ ok: true, name: 'old', cards: [] }), { headers: { 'content-type': 'application/json' } });
  edge.set('https://shared.internal/' + ACC + '/' + ID, cached());
  edge.set('https://shared.internal/' + CODE, cached());
  let doCalls = 0;
  const senv = { ROUTES: bucket, IMG: bucket, DRIVE_ACCOUNTS: { idFromString: x => x, get: () => ({ fetch: async () => { doCalls++; return Response.json({ error: 'missing' }, { status: 404 }); } }) } };
  const view = () => worker.fetch(new Request('https://poke.zifter.dev/api/shared/' + ACC + '/' + ID), senv, { waitUntil() {} });
  let r = await view();
  assert.equal(r.headers.get('x-shared-cache'), 'hit', 'живая ссылка — из кэша'); assert.equal(doCalls, 0);
  store.set(C.revokedKey(ACC, ID), '1');
  edge.set('https://shared.internal/' + ACC + '/' + ID, cached());
  r = await view();
  assert.equal(r.status, 404, 'отозванная — не из кэша'); assert.equal(doCalls, 1);
  // Короткий код без маршрута — кэш не отдаётся.
  r = await worker.fetch(new Request('https://poke.zifter.dev/api/shared/resolve', { method: 'POST', headers: { 'x-share-code': CODE } }), senv, { waitUntil() {} });
  assert.equal(r.status, 404); assert.notEqual(r.headers.get('x-shared-cache'), 'hit');
  delete globalThis.caches;
}
console.log('PASS: заголовки Worker (API, /img/ sandbox, 301, 429; статика не тронута), пределы ссылок и обменов на аккаунт, отозванная ссылка не из кэша края');
'''
telemetry = r'''
import assert from 'node:assert/strict';
const beacons = [], listeners = [];
Object.defineProperty(globalThis, 'navigator', { value: { globalPrivacyControl: true, sendBeacon: (...a) => beacons.push(a) }, configurable: true });
globalThis.addEventListener = (type) => listeners.push(type);
globalThis.document = { documentElement: { lang: 'en' } };
globalThis.caches = { keys: async () => [] };
globalThis.location = { href: 'https://poke.zifter.dev/' };
const t = await import(process.argv[2]);
t.initTelemetry('app');
t.reportError('TypeError', 'app.js', 1);
t.track('first_card', { cards: 1 });
assert.equal(t.flush(), false);
assert.deepEqual(beacons, [], 'при GPC ничего не уходит');
assert.ok(!listeners.includes('error') && !listeners.includes('unhandledrejection'), 'обработчики ошибок не ставятся');
console.log('PASS: телеметрия при сигнале приватности не ставит обработчики и ничего не отправляет');
'''
with tempfile.TemporaryDirectory() as tmp:
    a = pathlib.Path(tmp) / 'a.mjs'; a.write_text(tests)
    subprocess.run(['node', str(a), (ROOT / 'worker/index.js').as_uri(), (ROOT / 'worker/google-collection.js').as_uri()], check=True)
    b = pathlib.Path(tmp) / 'b.mjs'; b.write_text(telemetry)
    subprocess.run(['node', str(b), (ROOT / 'web/telemetry.js').as_uri()], check=True)
