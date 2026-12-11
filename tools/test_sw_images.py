"""Service worker: card images — the R2 domain (bypassing the Worker) → Worker /img/ → the source (Node, no browser).

Checks: the cache; the image domain first; a domain 404 → pulled through the Worker; a domain failure → 10 minutes straight to the Worker;
offline, everything unavailable → the saved copy or 504.
"""
import pathlib
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
TEST = r"""
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const listeners = {};
const stored = new Map();
const calls = [];
let cdn = 'ok', worker = 'ok';
const cache = {
  match: async req => stored.get(req.url)?.clone(),
  put: async (req, resp) => { stored.set(req.url, resp); },
};
const context = {
  self: { addEventListener: (type, fn) => { listeners[type] = fn; }, location: new URL('https://poke.zifter.dev/sw.js'),
          registration: { scope: 'https://poke.zifter.dev/' }, skipWaiting() {}, clients: { claim() {} } },
  caches: { open: async () => cache, keys: async () => [], match: async () => undefined },
  navigator: { onLine: true },
  URL, Request, Response, Promise, Date,
  fetch: async (input, opts = {}) => {
    const url = String(input.url || input);
    calls.push(url);
    if (url.startsWith('https://img.poke.zifter.dev/')) {
      assert.equal(opts.mode, 'cors'); assert.equal(opts.credentials, 'omit');
      if (cdn === 'down') throw new TypeError('dns');
      return cdn === 'missing' ? new Response('', { status: 404 }) : new Response('cdn:' + url);
    }
    if (url.startsWith('https://poke.zifter.dev/img/')) {
      if (worker === 'down') throw new TypeError('offline');
      return new Response('worker:' + url);
    }
    if (worker === 'down') throw new TypeError('offline');
    return new Response('source:' + url);
  },
};
context.self.caches = context.caches;
vm.createContext(context);
vm.runInContext(fs.readFileSync(process.argv[2], 'utf8'), context);
async function get(path) {
  let result;
  listeners.fetch({ request: new Request('https://images.pokemontcg.io' + path), respondWith: p => { result = p; } });
  const resp = await result;
  return [resp.status, await resp.text()];
}
let [status, body] = await get('/sv1/1.png');
assert.equal(body, 'cdn:https://img.poke.zifter.dev/images.pokemontcg.io/sv1/1.png');
assert.equal(calls.length, 1, 'domain first, Worker not called');
[status, body] = await get('/sv1/1.png');
assert.equal(calls.length, 1, 'second time from cache');
cdn = 'missing';
[status, body] = await get('/sv1/2.png');
assert.equal(body, 'worker:https://poke.zifter.dev/img/images.pokemontcg.io/sv1/2.png', '404 on domain → Worker fills the mirror');
cdn = 'down';
calls.length = 0;
[status, body] = await get('/sv1/3.png');
assert.ok(body.startsWith('worker:'));
[status, body] = await get('/sv1/4.png');
assert.ok(body.startsWith('worker:'));
assert.ok(!calls.slice(2).some(url => url.startsWith('https://img.')), 'domain skipped for 10 minutes after failure');
worker = 'down';
[status, body] = await get('/sv1/1.png');
assert.equal(body, 'cdn:https://img.poke.zifter.dev/images.pokemontcg.io/sv1/1.png', 'offline: saved copy');
[status] = await get('/sv1/9.png');
assert.equal(status, 504);
console.log('PASS: SW — an image from the R2 domain bypassing the Worker, 404 → the Worker pulls it, a domain failure → 10 min straight to the Worker, offline → cache/504');
"""

with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'probe.mjs'
    probe.write_text(TEST)
    subprocess.run(['node', str(probe), str(ROOT / 'web/sw.js')], check=True)
