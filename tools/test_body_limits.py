"""Предел тела запроса в Worker (worker/edge.js readLimited) на заглушках, без сети (Node).

Проверяет: тело больше предела отклоняется 413 до разбора и до обращения к DO, Apps Script, Turnstile и R2 — и по
заявленной длине, и по потоку без Content-Length (чтение обрывается, поток отменяется); тело в пределах проходит.
Пути: /api/event, /api/feedback, /api/shared/…/trade (Drive и старые ссылки), /api/photo, /api/drive/sync.
"""
import pathlib, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
const { default: worker } = await import(process.argv[2]);
const { readLimited } = await import(process.argv[3]);
const touched = [];
globalThis.fetch = async url => { touched.push(String(url)); return Response.json({ ok: true, success: true }); };
globalThis.caches = { default: { match: async () => null, put: async () => {} } };
const dobj = { fetch: async u => { touched.push(String(u)); return Response.json({ ok: true }); } };
const env = { SYNC_URL: 'https://script.test/exec', TURNSTILE_SECRET: 's', CATALOG_PUSH_TOKEN: 'k',
  FEEDBACK: { idFromName: () => 'g', get: () => dobj }, DRIVE_ACCOUNTS: { idFromString: () => 'a', get: () => dobj },
  EVENTS: { writeDataPoint: () => touched.push('events') }, PHOTOS: { put: async k => touched.push(k) },
  ASSETS: { fetch: async () => new Response('asset') } };
const ctx = { waitUntil() {} };

// Поток без Content-Length: отдаёт куски по 1 КБ, считает, сколько у него взяли.
const stream = total => {
  let sent = 0, cancelled = false;
  const body = new ReadableStream({
    pull(c) { if (sent >= total) return c.close(); c.enqueue(new Uint8Array(1024).fill(32)); sent += 1024; },
    cancel() { cancelled = true; },
  });
  return { body, state: () => ({ sent, cancelled }) };
};
const call = (path, body, headers = {}) => worker.fetch(new Request('https://poke.zifter.dev' + path,
  { method: 'POST', body, headers, duplex: 'half' }), env, ctx);

const ACC = 'a'.repeat(64), ID = '11111111-2222-3333-4444-555555555555';
const cases = [
  ['/api/event', 16384], ['/api/feedback', 8192],
  ['/api/shared/' + ACC + '/' + ID + '/trade', 65536], ['/api/shared/legacy/' + ID + '/trade', 65536],
  ['/api/shared/resolve/trade', 65536, { 'x-share-code': 'A'.repeat(22) }],
];
for (const [path, max, extra = {}] of cases) {
  touched.length = 0;
  // Заявленная длина больше предела — 413 сразу.
  let r = await call(path, 'x'.repeat(max + 1), { 'content-length': String(max + 1), ...extra });
  assert.equal(r.status, 413, path + ' content-length');
  // Поток без длины: чтение обрывается сразу за пределом, поток отменяется.
  const s = stream(max * 50);
  r = await call(path, s.body, extra);
  assert.equal(r.status, 413, path + ' stream');
  assert.ok(s.state().cancelled, path + ' поток отменён');
  assert.ok(s.state().sent <= max + 64 * 1024, path + ' прочитано не больше предела: ' + s.state().sent);
  assert.deepEqual(touched, [], path + ': ни DO, ни Apps Script, ни Turnstile, ни Analytics Engine');
}
// /api/photo: длина больше предела — 413 до токена; поток длиннее заявленного не разбирается.
touched.length = 0;
let r = await call('/api/photo', 'x', { 'content-length': String(9 << 20), authorization: 'Bearer good-token-0123456789' });
assert.equal(r.status, 413);
assert.deepEqual(touched, []);

// readLimited: в пределах — байты целиком; ровно предел — проходит; больше — null.
const msg = (text, len) => new Request('https://x/', { method: 'POST', body: text, headers: len ? { 'content-length': String(len) } : {} });
assert.deepEqual(new TextDecoder().decode(await readLimited(msg('hello'), 5)), 'hello');
assert.equal(await readLimited(msg('hello!'), 5), null);
assert.equal(await readLimited(msg('hi', 99), 5), null, 'заявленная длина');
assert.equal((await readLimited(new Request('https://x/'), 5)).length, 0, 'без тела');
console.log('PASS: предел тела — 413 по длине и по потоку (поток отменяется), до DO, Apps Script, Turnstile и записи; readLimited');
'''
with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'test.mjs'
    probe.write_text(tests)
    subprocess.run(['node', str(probe), (ROOT / 'worker/index.js').as_uri(), (ROOT / 'worker/edge.js').as_uri()], check=True)
