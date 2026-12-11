"""Rate limiting in the Worker (worker/index.js) on binding stubs, without network or Cloudflare (Node).

Checks: the shared API_LIMIT on everything that invokes the Worker (API, /img/, run_worker_first pages, static misses),
except receiving the catalog snapshot from Apps Script; the key is IPv4 or an IPv6 /64 for the shared and separate limits (links, trades,
events, feedback); /api/config and /api/feedback/stats are served from the data center Cache API, the DO — once.
The limit numbers in wrangler.jsonc are within bounds where normal use (a guest's first open, a Drive sync,
a binder scan, viewing /shared) does not hit them.
"""
import json, pathlib, re, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
const { default: worker, clientKey } = await import(process.argv[2]);
const cache = new Map();
globalThis.fetch = async () => new Response('no', { status: 404 });   // no network
globalThis.caches = { default: { match: async k => cache.get(k.url)?.clone(), put: async (k, r) => { cache.set(k.url, r); } } };
const counts = new Map();
const limiter = (name, max) => ({ limit: async ({ key }) => {
  const id = name + ' ' + key; counts.set(id, (counts.get(id) || 0) + 1);
  return { success: counts.get(id) <= max };
} });
let feedbackReads = 0;
const env = {
  API_LIMIT: limiter('api', 5), SHARED_LIMIT: limiter('shared', 1000), EVENT_LIMIT: limiter('event', 1000), FEEDBACK_LIMIT: limiter('feedback', 1000),
  ASSETS: { fetch: async () => new Response('asset') },
  IMG: { get: async () => null, head: async () => null },
  TURNSTILE_SECRET: 's', TURNSTILE_SITE_KEY: 'site',
  FEEDBACK: { idFromName: () => 'g', get: () => ({ fetch: async url => { if (url.endsWith('/stats')) feedbackReads++; return Response.json({ total: 1 }); } }) },
};
const ctx = { waitUntil() {} };
const call = (path, ip, init = {}) => worker.fetch(new Request('https://poke.zifter.dev' + path, { ...init, headers: { 'cf-connecting-ip': ip, ...(init.headers || {}) } }), env, ctx);

// The shared limit: 5 allowed, the sixth from the same /64 — 429, another address passes.
const paths = ['/api/health', '/img/images.pokemontcg.io/sv1/1.png', '/en/', '/api/config', '/nope'];
for (const [i, p] of paths.entries()) assert.notEqual((await call(p, '2001:db8:1:2::' + i)).status, 429, p);
let r = await call('/api/drive/session', '2001:db8:1:2:ffff::9');
assert.equal(r.status, 429); assert.equal(r.headers.get('retry-after'), '60');
assert.equal((await call('/img/images.pokemontcg.io/sv1/1.png', '2001:db8:1:2::1')).headers.get('access-control-allow-origin'), '*');
assert.notEqual((await call('/api/health', '2001:db8:1:3::1')).status, 429, 'another /64');
assert.notEqual((await call('/api/health', '198.51.100.1')).status, 429);
// The catalog snapshot from Apps Script (PUT with a token) is not counted by the shared limit.
const before = counts.get('api 2001:db8:1:2::/64');
r = await call('/api/catalog', '2001:db8:1:2::1', { method: 'PUT' });
assert.notEqual(r.status, 429); assert.equal(counts.get('api 2001:db8:1:2::/64'), before);
env.API_LIMIT = limiter('api', 1e9);

// Separate limits — with the same /64 key.
await call('/api/shared/' + 'a'.repeat(64) + '/' + '0'.repeat(36), '2001:db8:9:9::1');
await call('/api/event', '2001:db8:9:9::2', { method: 'POST', body: '{}' });
await call('/api/feedback', '2001:db8:9:9::3', { method: 'POST', body: '{}' });
for (const name of ['shared', 'event', 'feedback']) assert.ok(counts.has(name + ' 2001:db8:9:9::/64'), name);
assert.equal(clientKey(new Request('https://x/', { headers: { 'cf-connecting-ip': '192.0.2.5' } })), '192.0.2.5');

// /api/config and /api/feedback/stats — from the data center cache.
cache.clear();
const c1 = await (await call('/api/config', '192.0.2.9')).json();
assert.deepEqual(c1, { turnstile: 'site' }); assert.equal(cache.size, 1, 'the config is saved in the data center cache');
// As in production: the Cache API returns a Cache-Control rewritten by the zone setting (Browser Cache TTL 4 h).
for (const [k, r] of cache) { const h = new Headers(r.headers); h.set('cache-control', 'public, max-age=14400'); cache.set(k, new Response(await r.clone().arrayBuffer(), { headers: h })); }
const c2 = await call('/api/config', '192.0.2.9');
assert.deepEqual(await c2.json(), c1); assert.match(c2.headers.get('cache-control'), /max-age=300/);
env.TURNSTILE_SITE_KEY = 'changed';
assert.deepEqual(await (await call('/api/config', '192.0.2.9')).json(), { turnstile: 'changed' }, 'a key change applies right away');
assert.equal((await call('/api/config', '192.0.2.9', { method: 'POST' })).status, 405);
for (let i = 0; i < 3; i++) assert.deepEqual(await (await call('/api/feedback/stats', '192.0.2.9')).json(), { total: 1 });
assert.equal(feedbackReads, 1, 'the summary is read from the DO once');
console.log('PASS: the shared Worker limit by IPv4 and IPv6 /64 on all paths (except receiving the snapshot), separate limits by /64, the /api/config and /api/feedback/stats cache');
'''
with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'test.mjs'
    probe.write_text(tests)
    subprocess.run(['node', str(probe), (ROOT / 'worker/index.js').as_uri()], check=True)

# Limit numbers: one user's normal use is a few requests per minute; the shared limit has a margin, also for CGNAT.
wrangler = (ROOT / 'wrangler.jsonc').read_text()
limits = {m[0]: (int(m[1]), int(m[2])) for m in re.findall(r'"name": "(\w+_LIMIT)", "namespace_id": "\d+", "simple": \{ "limit": (\d+), "period": (\d+)', wrangler)}
assert limits['API_LIMIT'] == (240, 60), limits
assert limits['IMG_LIMIT'][0] <= limits['API_LIMIT'][0], limits
ids = re.findall(r'"namespace_id": "(\d+)"', wrangler)
assert len(ids) == len(set(ids)), 'namespace_id values do not repeat'
print('PASS: limits in wrangler.jsonc —', json.dumps(limits))
