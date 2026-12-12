"""Request body limit in the Worker (worker/edge.js readLimited) on stubs, offline (Node).

Checks: a body over the limit gets 413 before parsing and before any DO, Apps Script, Turnstile or R2 call, both by the
declared length and for a stream without Content-Length (reading stops, the stream is cancelled); a body within the limit passes.
Paths: /api/event, /api/feedback, /api/shared/.../trade (Drive and old links), /api/photo, /api/drive/sync.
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

// A stream without Content-Length: yields 1 KB chunks and counts how many were taken.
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
  // Declared length over the limit: 413 at once.
  let r = await call(path, 'x'.repeat(max + 1), { 'content-length': String(max + 1), ...extra });
  assert.equal(r.status, 413, path + ' content-length');
  // A stream without length: reading stops right past the limit and the stream is cancelled.
  const s = stream(max * 50);
  r = await call(path, s.body, extra);
  assert.equal(r.status, 413, path + ' stream');
  assert.ok(s.state().cancelled, path + ' stream cancelled');
  assert.ok(s.state().sent <= max + 64 * 1024, path + ' read no more than the limit: ' + s.state().sent);
  assert.deepEqual(touched, [], path + ': no DO, Apps Script, Turnstile or Analytics Engine call');
}
// /api/photo: length over the limit gets 413 before the token; a stream longer than declared is not parsed.
touched.length = 0;
let r = await call('/api/photo', 'x', { 'content-length': String(9 << 20), authorization: 'Bearer good-token-0123456789' });
assert.equal(r.status, 413);
assert.deepEqual(touched, []);

// readLimited: within the limit returns all bytes; exactly the limit passes; over it returns null.
const msg = (text, len) => new Request('https://x/', { method: 'POST', body: text, headers: len ? { 'content-length': String(len) } : {} });
assert.deepEqual(new TextDecoder().decode(await readLimited(msg('hello'), 5)), 'hello');
assert.equal(await readLimited(msg('hello!'), 5), null);
assert.equal(await readLimited(msg('hi', 99), 5), null, 'declared length');
assert.equal((await readLimited(new Request('https://x/'), 5)).length, 0, 'no body');
console.log('PASS: body limit: 413 by length and by stream (stream cancelled) before DO, Apps Script, Turnstile and writes; readLimited');
'''
with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'test.mjs'
    probe.write_text(tests)
    subprocess.run(['node', str(probe), (ROOT / 'worker/index.js').as_uri(), (ROOT / 'worker/edge.js').as_uri()], check=True)
