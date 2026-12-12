// The PWA Worker: static files from web/ are served by the platform (assets) without running this code; what gets here
// are the assets.run_worker_first paths (the old address redirect, below) and paths that are not files: the card image mirror /img/<host>/<path> and photo intake /api/photo.
// The R2 key is the source image URL without the scheme: images.pokemontcg.io/pgo/17.png.
// Not in the bucket → download from the source (allowed hosts only), filter out the card-back placeholder,
// put it into the bucket and serve it. This way the mirror fills itself (new sets, large images).

import { driveRoute, json } from './google-auth.js';
import { revokedKey, routeStore, shareCode } from './google-collection.js';
export { DriveAccount } from './google-collection.js';
import { feedbackRoute } from './feedback.js';
import { checkUsage } from './usage-alert.js';
import { labelsRoute } from './labels.js';
import { edgeStatic, readLimited, sameSecret, shareImage, tooLarge } from './edge.js';
export { Feedback } from './feedback.js';

const HOSTS = new Set(['images.pokemontcg.io', 'images.scrydex.com', 'assets.tcgdex.net', 'tcgplayer-cdn.tcgplayer.com']);
// scrydex placeholders for a nonexistent number: each size (small, medium, large, logo) has its own image.
export const PLACEHOLDER_MD5 = new Set(['f294d6fb8b51e54d7fb2df30fd76d283', '4539d12ff1be1eadd275a4593c6975ee',
  '66788e2bfb19d923b2dbd2ebe52ad82c', '3ac990843d55bc5ad514726bef93dff5']);
const KEEP = 'public, max-age=31536000, immutable';
const IMAGE_MAX = 8 << 20;   // larger source images are not mirrored
// The types the mirror accepts from the source and serves. SVG and others are not accepted: the response comes from the app's origin.
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
// Pulling from the source — only for catalog-shaped URLs, otherwise the bucket could be filled with foreign images
// (the TCGplayer CDN has millions of products of all games). The rest is served only if it is already in the bucket
// (TCGplayer: make images uploads the unnumbered energies).
const FILL = {
  'images.pokemontcg.io': /^[a-z0-9]{1,16}\/[A-Za-z0-9_!?-]{1,24}\.png$/,
  'images.scrydex.com': /^pokemon\/[a-z0-9.]{1,16}-[A-Za-z0-9]{1,16}\/(?:small|medium|large|logo|symbol)$/,
  'assets.tcgdex.net': /^en\/[a-z0-9.-]{1,24}\/[a-z0-9.-]{1,24}(?:\/[A-Za-z0-9.-]{1,16})?\/(?:low|high|logo|symbol)\.(?:webp|png|jpg)$/,
};
export const canFill = key => FILL[key.split('/')[0]]?.test(key.slice(key.indexOf('/') + 1)) === true;

// The catalog image index: catalog/image-keys.json = {"stems":" <stem> <stem> … "}. A stem is the image URL
// without the scheme and without the size/extension (images.pokemontcg.io/sv1/1, images.scrydex.com/pokemon/mep-79,
// assets.tcgdex.net/en/sv/svp/166). Apps Script sends the index together with the catalog (pushCatalog), or Cron pulls it.
// Only a card image from the index (any size) and the logo/symbol of a set that has cards in the index are pulled.
// No index yet (Apps Script not updated) — as before, by the FILL pattern.
// The same regex is in src/Code.js (IMAGE_STEM); tools/test_mirror.py checks they match.
export const IMAGE_STEM = /(?:_hires\.png|\.png|\/(?:small|medium|large)|\/(?:low|high)\.(?:webp|png|jpg))$/;
export const IMAGE_KEYS = 'catalog/image-keys.json';
const KEYS_TTL = 10 * 60 * 1000;
let keysCache = { at: 0, text: null };
export const resetImageKeys = () => { keysCache = { at: 0, text: null }; };

async function imageKeys(env) {
  if (Date.now() - keysCache.at < KEYS_TTL) return keysCache.text;
  let text = null;
  try {
    const obj = await env.IMG.get(IMAGE_KEYS);
    text = obj ? await obj.text() : null;
  } catch { return keysCache.text; }   // R2 is unavailable — the previous index
  keysCache = { at: Date.now(), text };
  return text;
}

/** Whether an image is in the catalog index: a card — an exact stem, a logo/symbol — a set with cards in the index. */
export function inCatalog(key, text) {
  const [host] = key.split('/');
  const path = key.slice(host.length + 1);
  let set;
  if (host === 'images.pokemontcg.io') set = /^([a-z0-9]+)\/(?:logo|symbol)\.png$/.exec(path)?.[1] && host + '/' + path.split('/')[0] + '/';
  else if (host === 'images.scrydex.com') set = /^pokemon\/([a-z0-9.]+)-(?:logo|symbol)\/(?:logo|symbol)$/.exec(path) && host + '/pokemon/' + path.split('/')[1].replace(/-(?:logo|symbol)$/, '') + '-';
  else if (host === 'assets.tcgdex.net') set = /^en\/[a-z0-9.-]+\/[a-z0-9.-]+\/(?:logo|symbol)\.(?:webp|png|jpg)$/.test(path) && key.replace(/[^/]+$/, '');
  if (set) return text.includes(' ' + set);
  const stem = key.replace(IMAGE_STEM, '');
  return stem !== key && text.includes(' ' + stem + ' ');
}

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const typeOf = key => /\.webp$/i.test(key) ? 'image/webp' : /\.jpe?g$/i.test(key) ? 'image/jpeg' : 'image/png';

function reply(body, type, extra = {}) {
  return new Response(body, { headers: { 'content-type': type, 'cache-control': KEEP, 'access-control-allow-origin': '*', ...extra } });
}
// A mirror 404 can be cached by the browser briefly: the client goes to the source anyway.
const missing = (cache = 'no-store') => new Response('not found', { status: 404, headers: { 'cache-control': cache, 'access-control-allow-origin': '*' } });
const NEGATIVE_TTL = 3600;
const negativeKey = key => new Request('https://img-miss.internal/' + encodeURIComponent(key));

// Images usually come from the R2 domain (IMAGE_CDN in sw.js) bypassing the Worker; what gets here is mirror misses and old PWAs.
// Another site cannot embed /img/ as a free CDN: a request with another site's Referer is rejected
// (without a Referer it passes: that is how the service worker and private browsers request it).
const OWN_HOSTS = new Set(['cards.zifter.dev', 'poke.zifter.dev', 'localhost', '127.0.0.1']);
export function foreignReferer(request) {
  const referer = request.headers.get('referer');
  if (!referer) return false;
  try {
    const host = new URL(referer).hostname;
    return !OWN_HOSTS.has(host) && host !== new URL(request.url).hostname;
  } catch { return true; }
}

// The rate limit key: the whole IPv4, for IPv6 the /64 network (what one subscriber usually gets).
export function clientKey(request) {
  const ip = request.headers.get('cf-connecting-ip') || '';
  if (!ip.includes(':')) return ip || 'unknown';
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

export async function limited(binding, key) {
  if (!binding?.limit) return false;
  try { return !(await binding.limit({ key })).success; } catch { return false; }
}

export async function serveImage(request, env, ctx) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method', { status: 405 });
  if (foreignReferer(request)) return new Response('forbidden', { status: 403, headers: { 'cache-control': 'no-store' } });
  const url = new URL(request.url);
  let key;
  try { key = decodeURIComponent(url.pathname.slice('/img/'.length)); } catch { return missing(); }
  if (!HOSTS.has(key.split('/')[0]) || key.includes('..') || url.search) return missing();
  if (await limited(env.IMG_LIMIT, clientKey(request))) {
    return new Response('rate', { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': '60', 'access-control-allow-origin': '*' } });
  }
  const obj = await env.IMG.get(key);
  if (obj) {
    const type = obj.httpMetadata?.contentType;
    return reply(request.method === 'HEAD' ? null : obj.body, IMAGE_TYPES.has(type) ? type : typeOf(key), { etag: obj.httpEtag, 'x-mirror': 'hit' });
  }
  if (!canFill(key)) return missing();
  const index = await imageKeys(env);
  if (index && !inCatalog(key, index)) return missing('public, max-age=' + NEGATIVE_TTL);
  // A recent source refusal (no image, a placeholder) is remembered for an hour in the data center: a repeat does not go to the source.
  const cache = globalThis.caches?.default;
  if (cache && await cache.match(negativeKey(key)).catch(() => null)) return missing('public, max-age=' + NEGATIVE_TTL);
  const refuse = () => {
    const save = cache?.put(negativeKey(key), new Response('', { headers: { 'cache-control': 'public, max-age=' + NEGATIVE_TTL } })).catch(() => {});
    if (save && ctx?.waitUntil) ctx.waitUntil(save);
    return missing('public, max-age=' + NEGATIVE_TTL);
  };
  let src;
  try { src = await fetch('https://' + key, { headers: { 'user-agent': 'pokemon-collection-mirror/1' } }); } catch { return missing(); }
  const type = (src.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!src.ok || !IMAGE_TYPES.has(type)) return refuse();
  const bytes = await readLimited(src, IMAGE_MAX);
  if (!bytes) return refuse();
  const body = bytes.buffer;
  if (PLACEHOLDER_MD5.has(hex(await crypto.subtle.digest('MD5', body)))) return refuse();
  await env.IMG.put(key, body, { httpMetadata: { contentType: type, cacheControl: KEEP } });
  return reply(request.method === 'HEAD' ? null : body, type, { 'x-mirror': 'filled' });
}

// Cron: a one-off removal of scrydex placeholders pulled before all sizes were checked. The ETag of an R2 object
// written in one PUT is the MD5 of its content. 1000 keys per run; the cursor is in a service key (not readable via /img/).
const PURGE_CURSOR = 'mirror/purge-placeholders';
export async function purgePlaceholders(env) {
  if (!env.IMG?.list) return 0;
  const state = await env.IMG.get(PURGE_CURSOR).then(o => o?.json()).catch(() => null);
  if (state?.done) return 0;
  const page = await env.IMG.list({ prefix: 'images.scrydex.com/', limit: 1000, cursor: state?.cursor || undefined });
  const junk = page.objects.filter(o => PLACEHOLDER_MD5.has(String(o.etag || '').replace(/"/g, ''))).map(o => o.key);
  if (junk.length) await env.IMG.delete(junk);
  await env.IMG.put(PURGE_CURSOR, JSON.stringify(page.truncated ? { cursor: page.cursor } : { done: Date.now() }));
  if (junk.length) console.log(JSON.stringify({ mirror_purge: junk.length }));
  return junk.length;
}

// ---------- The photo training set: POST /api/photo (the private PHOTOS bucket, never served outside) ----------
// multipart: photo (JPEG <= 8 MB), meta (JSON <= 256 KB). The sync token comes in Authorization: Bearer;
// everything is checked before the body is parsed: size (Content-Length), token format, PHOTO_LIMIT per IP, the token.
// With the SYNC_TOKEN_SHA256 secret (hex SHA-256 of the token) the Worker checks the token itself; otherwise a status
// request goes to the backend and the answer is kept for 10 minutes (good and bad: a repeated bad token skips Apps Script).

const PHOTO_MAX = 8 << 20, META_MAX = 256 << 10, TOKEN_TTL = 10 * 60 * 1000;
export const PHOTO_BODY_MAX = PHOTO_MAX + META_MAX + (64 << 10);   // photo + meta + multipart overhead
const goodTokens = new Map(), badTokens = new Map();   // sha256(token) -> time of the check
const answer = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{16,200}$/;

async function tokenOk(token, env) {
  if (!TOKEN_FORMAT.test(token)) return false;
  const key = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  if (env.SYNC_TOKEN_SHA256) return sameSecret(key, String(env.SYNC_TOKEN_SHA256).trim().toLowerCase());
  if (!env.SYNC_URL) return false;
  const now = Date.now();
  if (now - (goodTokens.get(key) || 0) < TOKEN_TTL) return true;
  if (now - (badTokens.get(key) || 0) < TOKEN_TTL) return false;
  try {
    const r = await fetch(env.SYNC_URL, { method: 'POST', headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ action: 'status', token }), redirect: 'follow', signal: AbortSignal.timeout(20000) });
    if (!(await r.json()).ok) {
      if (badTokens.size > 1000) badTokens.clear();
      badTokens.set(key, now);
      return false;
    }
  } catch { return false; }
  goodTokens.set(key, now);
  return true;
}

export async function savePhoto(request, env) {
  if (request.method !== 'POST') return answer(405, { ok: false, error: 'method' });
  const length = Number(request.headers.get('content-length'));
  if (!request.headers.get('content-length') || !Number.isInteger(length) || length < 0) return answer(411, { ok: false, error: 'length' });
  if (length > PHOTO_BODY_MAX) return answer(413, { ok: false, error: 'too-large' });
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!TOKEN_FORMAT.test(token)) return answer(401, { ok: false, error: 'bad token' });
  if (await limited(env.PHOTO_LIMIT, clientKey(request))) return answer(429, { ok: false, error: 'rate' });
  if (!(await tokenOk(token, env))) return answer(401, { ok: false, error: 'bad token' });
  const raw = await readLimited(request, PHOTO_BODY_MAX);
  if (!raw) return tooLarge();
  let form;
  try { form = await new Response(raw, { headers: { 'content-type': request.headers.get('content-type') || '' } }).formData(); }
  catch { return answer(400, { ok: false, error: 'form' }); }
  const photo = form.get('photo'), metaText = String(form.get('meta') || '');
  if (!photo || typeof photo === 'string' || photo.size > PHOTO_MAX || photo.size < 100) return answer(400, { ok: false, error: 'photo' });
  const bytes = await photo.arrayBuffer();
  if (new Uint8Array(bytes, 0, 3).join() !== '255,216,255') return answer(400, { ok: false, error: 'jpeg' });
  let meta;
  try { meta = JSON.parse(metaText); } catch { return answer(400, { ok: false, error: 'meta' }); }
  if (metaText.length > META_MAX || !meta || typeof meta !== 'object' || Array.isArray(meta)) return answer(400, { ok: false, error: 'meta' });
  // An installed old PWA may have sent a rejected shot too.
  if (meta.outcome !== 'added') return answer(400, { ok: false, error: 'outcome' });
  const kind = meta.kind === 'booster' ? 'booster' : 'cards';
  const id = new Date().toISOString().slice(0, 10).replace(/-/g, '/') + '/' + crypto.randomUUID();
  const base = `photos/${kind}/${id}`;
  await env.PHOTOS.put(base + '.jpg', bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  await env.PHOTOS.put(base + '.json', JSON.stringify({ ...meta, received_at: Date.now() }), { httpMetadata: { contentType: 'application/json' } });
  return answer(200, { ok: true, id: base });
}

// ---------- The public catalog: an R2 snapshot instead of Apps Script on every miss ----------
// The catalog/catalog.json and catalog/price-ranks.json snapshots in R2. Usually Apps Script itself sends them after
// an update: PUT /api/catalog (or /api/price-ranks) with the CATALOG_PUSH_TOKEN Bearer token, Content-Length and
// X-Content-SHA256. The body is streamed into R2 without being buffered in the Worker; R2 verifies integrity by SHA-256.
// So Worker CPU does not depend on the catalog size (the old Cron buffered 6 MB and spent 8.8–15.5 ms against a 10 ms limit).
// The hourly Cron (wrangler.jsonc → triggers) is the fallback: it pulls the snapshot from Apps Script itself only if
// the pushed one is older than CATALOG_STALE (Apps Script not configured or did not push). A visitor request:
// data center Cache API → R2 → Apps Script (only while there is no snapshot; the response is saved to R2 right away).
// A snapshot the Worker pulls is not parsed: the status, type, the start and end of the JSON and the size are checked.

const CATALOG = {
  '/api/catalog': { key: 'catalog/catalog.json', query: '?catalog=1', prefix: '{"ok":true', min: 1000 },
  '/api/price-ranks': { key: 'catalog/price-ranks.json', query: '?priceRanks=1', prefix: '{"ranks":', min: 10 },
  // The image index for the mirror (see inCatalog): intake and Cron only, not served via GET.
  '/api/image-keys': { key: IMAGE_KEYS, query: '?imageKeys=1', prefix: '{"stems":"', min: 10, internal: true },
};
const CATALOG_AGE = 3600;
const CATALOG_STALE = 3 * 3600e3;          // Cron pulls by itself if the pushed snapshot is older than 3 h
const CATALOG_MAX = 64 * 1024 * 1024;      // the limit of a pushed snapshot (now ~6 MB)

export function catalogLooksValid(bytes, spec) {
  if (bytes.byteLength < spec.min) return false;
  const view = new Uint8Array(bytes);
  const head = new TextDecoder().decode(view.subarray(0, 32)).replace(/\s/g, '');
  let end = view.length - 1;
  while (end > 0 && view[end] <= 32) end--;
  return head.startsWith(spec.prefix) && view[end] === 125;   // «}»
}

// Apps Script serves the snapshot only with the secret (the same CATALOG_PUSH_TOKEN): POST {action: 'catalogSnapshot', which, key},
// the secret in the body, not the URL. An old Apps Script (before the update) only knows GET ?catalog=1, kept as a fallback.
async function fetchCatalog(env, spec) {
  const read = async upstream => {
    if (!upstream.ok || !upstream.headers.get('content-type')?.includes('application/json')) return null;
    const bytes = await readLimited(upstream, CATALOG_MAX);
    return bytes && catalogLooksValid(bytes.buffer, spec) ? bytes.buffer : null;
  };
  if (env.CATALOG_PUSH_TOKEN) {
    const which = spec.query.slice(1).split('=')[0];
    const bytes = await read(await fetch(env.SYNC_URL, { method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(45000),
      headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ action: 'catalogSnapshot', which, key: env.CATALOG_PUSH_TOKEN }) }));
    if (bytes) return bytes;
  }
  const source = new URL(env.SYNC_URL);
  source.search = spec.query;
  return read(await fetch(source.href, { redirect: 'follow', signal: AbortSignal.timeout(45000) }));
}

async function storeCatalog(env, spec, bytes, source = 'pull', sha256) {
  await env.IMG.put(spec.key, bytes, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
    customMetadata: { fetched_at: String(Date.now()), source },
    ...(sha256 ? { sha256 } : {}),
  });
}


// A snapshot from Apps Script: a PUT with a Bearer token, a known length and SHA-256; the body streamed into R2.
// The start and end of the JSON are checked on the Apps Script side (it built the snapshot itself); here — the token, type, size, hash.
async function receiveCatalog(request, env, spec) {
  if (!env.CATALOG_PUSH_TOKEN) return answer(404, { ok: false });
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ') || !await sameSecret(auth.slice(7), env.CATALOG_PUSH_TOKEN)) return answer(403, { ok: false });
  if (!request.headers.get('content-type')?.includes('application/json')) return answer(415, { ok: false });
  const length = Number(request.headers.get('content-length'));
  if (!Number.isInteger(length) || length < spec.min) return answer(411, { ok: false });
  if (length > CATALOG_MAX) return answer(413, { ok: false });
  const sha256 = (request.headers.get('x-content-sha256') || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) return answer(400, { ok: false, error: 'sha256' });
  try {
    await storeCatalog(env, spec, request.body, 'push', sha256);
  } catch {
    return answer(422, { ok: false });   // the hash did not match or the body was cut off — the previous snapshot is intact
  }
  return answer(200, { ok: true, bytes: length });
}

// A snapshot is fresh if it was pushed or pulled less than maxAge ago.
async function catalogFresh(env, spec, maxAge) {
  try {
    const head = await env.IMG.head?.(spec.key);
    const at = Number(head?.customMetadata?.fetched_at);
    return Boolean(at) && Date.now() - at < maxAge;
  } catch { return false; }
}

// Cron: refresh both snapshots from Apps Script. A source error does not touch the previous snapshot.
// maxAge — do not touch a snapshot younger than this (Apps Script pushed it); 0 — always refresh.
export async function refreshCatalog(env, maxAge = 0) {
  const result = {};
  for (const [path, spec] of Object.entries(CATALOG)) {
    try {
      if (maxAge && await catalogFresh(env, spec, maxAge)) { result[path] = -1; continue; }
      const bytes = env.SYNC_URL && await fetchCatalog(env, spec);
      if (bytes) await storeCatalog(env, spec, bytes);
      result[path] = bytes ? bytes.byteLength : 0;
    } catch { result[path] = 0; }
  }
  return result;
}

function catalogResponse(body, etag, source, fetchedAt) {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=' + CATALOG_AGE, 'x-catalog': source };
  if (etag) headers.etag = etag;
  if (fetchedAt) headers['x-catalog-fetched'] = new Date(Number(fetchedAt)).toISOString();
  return new Response(body, { headers });
}

async function serveCatalog(request, env, ctx, path) {
  const spec = CATALOG[path];
  if (request.method === 'PUT') {
    const result = await receiveCatalog(request, env, spec);
    if (spec.key === IMAGE_KEYS && result.ok) resetImageKeys();
    return result;
  }
  if (request.method !== 'GET' || spec.internal) return answer(405, { ok: false });
  // The request is fixed. The visitor's parameters, cookies and headers are not passed to Apps Script.
  const key = new Request(new URL(path, request.url));
  const inm = request.headers.get('if-none-match');
  const cached = await caches.default.match(key);
  if (cached) {
    if (inm && cached.headers.get('etag') === inm) return new Response(null, { status: 304, headers: { etag: inm, 'cache-control': 'public, max-age=' + CATALOG_AGE } });
    // The Cache API returns a Cache-Control rewritten by the zone's Browser Cache TTL setting; restore our hour.
    const response = new Response(cached.body, cached);
    response.headers.set('cache-control', 'public, max-age=' + CATALOG_AGE);
    return response;
  }
  try {
    const obj = await env.IMG.get(spec.key);
    if (obj) {
      const response = catalogResponse(obj.body, obj.httpEtag, 'r2', obj.customMetadata?.fetched_at);
      ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => {}));
      if (inm && inm === obj.httpEtag) return new Response(null, { status: 304, headers: { etag: inm, 'cache-control': 'public, max-age=' + CATALOG_AGE } });
      return response;
    }
  } catch { /* R2 is unavailable — to the source */ }
  if (!env.SYNC_URL) return answer(503, { ok: false });
  try {
    const bytes = await fetchCatalog(env, spec);
    if (!bytes) return answer(502, { ok: false });
    const response = catalogResponse(bytes, null, 'origin', Date.now());
    ctx.waitUntil(Promise.all([
      storeCatalog(env, spec, bytes),
      caches.default.put(key, response.clone()),
    ]).catch(() => {}));
    return response;
  } catch {
    return answer(502, { ok: false });
  }
}

// ---------- Public /shared links: an edge cache, rate limiting, Turnstile ----------
// Viewing a link: the data center Cache API (SHARED_EDGE_TTL) → the owner's DO (a selection snapshot in SQLite for 5 min,
// google-collection.js) → Sheets. So a stream of views of a viral link does not eat the project's Sheets API quota
// and does not queue in front of the owner's sync. Rate limiting is per IP per data center (Rate Limiting,
// free); it does not reduce Worker invocations — that is what the zone WAF rule is for (see the PR).
// A trade request: per-IP rate limiting + Turnstile if the TURNSTILE_SECRET secret is set.

export const SHARED_EDGE_TTL = 60;
const clientIp = request => request.headers.get('cf-connecting-ip') || 'unknown';

const rateReply = () => new Response(JSON.stringify({ error: 'rate' }), { status: 429,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': '60' } });

export async function turnstileOk(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true;   // the owner has not set up Turnstile yet — the check is off
  if (!token || token.length > 4096) return false;
  try {
    const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(10000),
    });
    return (await result.json()).success === true;
  } catch { return false; }
}

// Public client settings (the Turnstile site key). The site key is not a secret. The response is cached per data center for 5 min.
export const CONFIG_TTL = 300;
function publicConfig(request, env, ctx) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return answer(405, { ok: false });
  // The value is part of the cache key: changing the site key or the secret applies right away, without waiting for the TTL.
  const body = JSON.stringify({ turnstile: env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY || null });
  return edgeStatic(ctx, 'https://config.internal/v1/' + encodeURIComponent(body), CONFIG_TTL, () =>
    new Response(body, {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=' + CONFIG_TTL },
    }));
}


// valid() is checked before serving a cache hit: a revoked link is never served, even from the colo cache.
async function edgeCached(ctx, cacheKey, load, valid) {
  const cache = globalThis.caches?.default;
  const key = new Request(cacheKey);
  let hit = cache && await cache.match(key).catch(() => null);
  // A link with an expiry: its copy is never served past that moment (x-share-expires, set by the DO).
  const expires = Number(hit?.headers.get('x-share-expires'));
  if (hit && ((expires && Date.now() >= expires) || (valid && !(await valid())))) {
    await cache.delete(key).catch(() => {});
    hit = null;
  }
  if (hit) {
    const response = new Response(hit.body, hit);
    response.headers.set('cache-control', 'no-store');
    response.headers.set('x-shared-cache', 'hit');
    return response;
  }
  const response = await load();
  if (cache && (response.status === 200 || response.status === 404)) {
    const body = await response.arrayBuffer();
    const headers = { 'content-type': 'application/json', 'cache-control': 'public, max-age=' + SHARED_EDGE_TTL };
    if (response.headers.get('x-share-expires')) headers['x-share-expires'] = response.headers.get('x-share-expires');
    const stored = new Response(body, { status: response.status, headers });
    const save = cache.put(key, stored).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(save); else await save;
    return new Response(body, { status: response.status, headers: response.headers });
  }
  return response;
}

// The short code route: the private ROUTES bucket, otherwise the old place in IMG (then it is moved to ROUTES).
async function readRoute(env, ctx, key) {
  const route = await routeStore(env).get(key);
  if (route) return route.json();
  if (!env.ROUTES) return null;
  const legacy = await env.IMG.get(key);
  if (!legacy) return null;
  const text = await legacy.text();
  const move = env.ROUTES.put(key, text).then(() => env.IMG.delete(key)).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(move); else await move;
  return JSON.parse(text);
}

// Cron: move the remaining routes from the image bucket to the private one (200 per run).
export async function migrateRoutes(env) {
  if (!env.ROUTES || !env.IMG?.list) return 0;
  const listed = await env.IMG.list({ prefix: 'share-routes/', limit: 200 });
  for (const { key } of listed.objects) {
    const obj = await env.IMG.get(key);
    if (obj) await env.ROUTES.put(key, await obj.text());
    await env.IMG.delete(key);
  }
  return listed.objects.length;
}

// Old links to a collection in the owner's sheet (#s.<code>, #s/<deployment>/<id>): reads and trade requests go
// through the Worker, with the same per-IP limit, edge cache and Turnstile as Drive links, and reach Apps Script with the
// CATALOG_PUSH_TOKEN secret (Apps Script refuses them without it). The Apps Script answer {ok, error} maps to an HTTP code.
const LEGACY_STATUS = { missing: 404, changed: 409, rate: 429, 'bad-request': 400 };
async function callSheet(env, body) {
  const upstream = await fetch(env.SYNC_URL, { method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(30000),
    headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ ...body, key: env.CATALOG_PUSH_TOKEN || undefined }) });
  return upstream.json();
}
async function legacyShare(env, action, id, trade) {
  if (!env.SYNC_URL) return json({ ok: false, error: 'unavailable' }, 503);
  let data;
  try { data = await callSheet(env, { action, id, trade }); }
  catch { return json({ ok: false, error: 'unavailable' }, 503); }
  if (data?.ok) return json(action === 'readShare'
    ? { ok: true, name: String(data.name), cards: (Array.isArray(data.cards) ? data.cards : []).map(card => ({ ...card, image: shareImage(card?.image) })) }
    : { ok: true, id: data.id });
  const error = action === 'readShare' && !data?.error ? 'missing' : String(data?.error || 'unavailable');
  return json({ ok: false, error }, LEGACY_STATUS[error] || 503);
}

// Which old links exist: Apps Script is called for an id only when its list of live link ids (action 'shareIds', the same
// secret) has it, so random ids cost no Apps Script work. The list lives in the colo Cache API for LEGACY_IDS_TTL seconds;
// an id missing from it refreshes the list at most once per LEGACY_IDS_REFRESH seconds (a link created a moment ago).
// An Apps Script that does not know 'shareIds' yet (not redeployed) answers an error: the list is then unknown (null)
// and reads go to Apps Script as before. Apps Script reports a revocation at once (legacyRevoked below).
export const LEGACY_IDS_TTL = 60, LEGACY_IDS_REFRESH = 5;
const LEGACY_IDS_KEY = 'https://shared.internal/legacy-ids/v1';
let legacyIdsLoad = null;   // one Apps Script call per isolate at a time
async function fetchLegacyIds(env) {
  try {
    const data = await callSheet(env, { action: 'shareIds' });
    return data?.ok && Array.isArray(data.ids) ? data.ids.filter(id => typeof id === 'string') : null;
  } catch { return undefined; }   // a network error is not cached
}
export async function legacyIds(env, ctx, refresh = false) {
  if (!env.SYNC_URL) return null;
  const cache = globalThis.caches?.default;
  const key = new Request(LEGACY_IDS_KEY);
  const hit = cache && await cache.match(key).catch(() => null);
  const entry = hit ? await hit.json().catch(() => null) : null;
  const age = entry ? Date.now() - entry.at : Infinity;
  if (age < LEGACY_IDS_TTL * 1000 && !(refresh && age >= LEGACY_IDS_REFRESH * 1000)) return entry.ids ? new Set(entry.ids) : null;
  legacyIdsLoad ||= fetchLegacyIds(env).finally(() => { legacyIdsLoad = null; });
  const ids = await legacyIdsLoad;
  if (ids === undefined) return entry?.ids ? new Set(entry.ids) : null;
  if (cache) {
    const save = cache.put(key, new Response(JSON.stringify({ at: Date.now(), ids }), {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=' + LEGACY_IDS_TTL } })).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(save); else await save;
  }
  return ids ? new Set(ids) : null;
}
const LEGACY_ACCOUNT = 'legacy';   // revoke markers of old links: share-revoked/legacy/<id> (Drive accounts are 64 hex)
async function hasMarker(env, key) {
  if (!env.ROUTES) return false;
  try { return Boolean(env.ROUTES.head ? await env.ROUTES.head(key) : await env.ROUTES.get(key)); } catch { return false; }
}
// false only when the link is certainly gone: revoked, or absent from a fresh list of Apps Script links.
async function legacyAlive(env, ctx, id) {
  if (await hasMarker(env, revokedKey(LEGACY_ACCOUNT, id))) return false;
  let ids = await legacyIds(env, ctx);
  if (ids && !ids.has(id)) ids = await legacyIds(env, ctx, true);
  return !ids || ids.has(id);
}
// Apps Script reports a revoked old link: POST /api/shared/legacy-revoked {id} with the CATALOG_PUSH_TOKEN Bearer token.
// The marker makes every colo drop its cached copy on the next view; the local list and copy are evicted right away.
async function legacyRevoked(request, env) {
  if (!env.CATALOG_PUSH_TOKEN || !env.ROUTES) return json({ error: 'missing' }, 404);
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ') || !await sameSecret(auth.slice(7), env.CATALOG_PUSH_TOKEN)) return json({ error: 'forbidden' }, 403);
  const bytes = await readLimited(request, 1024);
  let id;
  try { id = JSON.parse(new TextDecoder().decode(bytes || new Uint8Array())).id; } catch { /* bad body */ }
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'bad-request' }, 400);
  await env.ROUTES.put(revokedKey(LEGACY_ACCOUNT, id), String(Date.now()));
  const cache = globalThis.caches?.default;
  await Promise.all([LEGACY_IDS_KEY, 'https://shared.internal/legacy/' + id]
    .map(key => cache?.delete(new Request(key)).catch(() => {})));
  return json({ ok: true });
}

// A Drive link opened by its old direct form (#d/<account>/<id>, sent in the x-share-link header, never in the path):
// make sure the short-code route exists, so the page can switch its address to the short code and hide the account id.
// Not for a revoked link (its marker is checked first).
async function ensureRoute(env, account, id) {
  const store = routeStore(env);
  if (!store) return;
  try {
    if (await hasMarker(env, revokedKey(account, id))) return;
    const key = 'share-routes/' + await shareCode(account, id);
    if (!(store.head ? await store.head(key) : await store.get(key))) await store.put(key, JSON.stringify({ account, id }));
  } catch { /* the old link keeps working without the route */ }
}

async function serveShared(request, env, ctx, url) {
  const ip = clientIp(request);
  if (url.pathname === '/api/shared/legacy-revoked') return legacyRevoked(request, env);
  const legacy = /^\/api\/shared\/legacy\/([0-9a-f-]{36})(\/trade)?$/.exec(url.pathname);
  if (legacy) {
    const id = legacy[1], trade = Boolean(legacy[2]);
    if (request.method !== (trade ? 'POST' : 'GET')) return json({ error: 'method' }, 405);
    if (await limited(trade ? env.TRADE_LIMIT : env.SHARED_LIMIT, clientKey(request))) return rateReply();
    if (!trade) {
      // Checked before the edge cache, so a revoked link is never served from it. An unknown id is answered here and not
      // cached: a link created a moment ago opens on the next try.
      if (!(await legacyAlive(env, ctx, id))) return json({ ok: false, error: 'missing' }, 404);
      return edgeCached(ctx, 'https://shared.internal/legacy/' + id, () => legacyShare(env, 'readShare', id));
    }
    const body = await readTrade(request);
    if (body === 'too-large') return json({ error: 'too-large' }, 413);
    if (body === null) return json({ error: 'bad-request' }, 400);
    if (!(await turnstileOk(env, request.headers.get('x-turnstile') || '', ip))) return json({ error: 'captcha' }, 403);
    if (!(await legacyAlive(env, ctx, id))) return json({ ok: false, error: 'missing' }, 404);
    return legacyShare(env, 'submitTrade', id, body);
  }
  let trade = false, target;
  if (url.pathname === '/api/shared/resolve' || url.pathname === '/api/shared/resolve/trade') {
    if (request.method !== 'POST') return json({ error: 'method' }, 405);
    trade = url.pathname.endsWith('/trade');
    const code = request.headers.get('x-share-code') || '';
    const direct = /^([0-9a-f]{64})\/([0-9a-f-]{36})$/.exec(request.headers.get('x-share-link') || '');
    if (direct) target = { account: direct[1], id: direct[2], header: true };
    else if (/^[A-Za-z0-9_-]{22}$/.test(code)) target = { code };
    else return json({ error: 'missing' }, 404);
  } else {
    // The direct path form stays for installed PWAs from before x-share-link; new pages never put the link in a path.
    const match = /^\/api\/shared\/([0-9a-f]{64})\/([0-9a-f-]{36})(\/trade)?$/.exec(url.pathname);
    if (!match || request.method !== (match[3] ? 'POST' : 'GET')) return json({ error: 'missing' }, 404);
    trade = Boolean(match[3]);
    target = { account: match[1], id: match[2] };
  }
  if (await limited(trade ? env.TRADE_LIMIT : env.SHARED_LIMIT, clientKey(request))) return rateReply();
  let body;
  if (trade) {
    body = await readTrade(request);
    if (body === 'too-large') return json({ error: 'too-large' }, 413);
    if (body === null) return json({ error: 'bad-request' }, 400);
    if (!(await turnstileOk(env, request.headers.get('x-turnstile') || '', ip))) return json({ error: 'captcha' }, 403);
  }
  const forward = async () => {
    try {
      let { account, id } = target;
      if (target.code) {
        ({ account, id } = await readRoute(env, ctx, 'share-routes/' + target.code) || {});
        if (!account) return json({ error: 'missing' }, 404);
      }
      let owner;
      // An id that is not of this namespace is just a missing link (it used to be 503 and told ids apart).
      try { owner = env.DRIVE_ACCOUNTS.get(env.DRIVE_ACCOUNTS.idFromString(account)); }
      catch { return json({ error: 'missing' }, 404); }
      return await owner.fetch('https://account.internal/' + (trade ? 'submit-trade' : 'read-share'), {
        method: 'POST', body: JSON.stringify({ id, trade: body }),
      });
    } catch { return json({ error: 'unavailable' }, 503); }
  };
  if (trade) return forward();
  // Before a cache hit is served, check the link is alive: a short code still has its route and its link no revoke marker,
  // a direct link has no revoke marker (the DO writes those on revoke and Drive disconnect).
  const valid = async () => {
    try {
      if (target.code) {
        const store = routeStore(env);
        if (!store) return true;
        const route = await store.get('share-routes/' + target.code);
        if (!route) return false;
        const { account, id } = await route.json();
        return !(await hasMarker(env, revokedKey(account, id)));
      }
      return !(await hasMarker(env, revokedKey(target.account, target.id)));   // markers live only in the private bucket
    } catch { return true; }
  };
  const response = await edgeCached(ctx, 'https://shared.internal/' + (target.code || target.account + '/' + target.id), forward, valid);
  if (target.header && response.status === 200) await ensureRoute(env, target.account, target.id);
  return response;
}

// ---------- Observability: product events and client errors, an availability check ----------
// POST /api/event — one batch per session (web/telemetry.js). No IP or personal data: the country from cf.country.
// Written to Workers Analytics Engine (EVENTS, free ~100k points per day), errors also to Workers Logs.
// GET /api/health — for an external availability monitor (every 5 min = 288 invocations per day).

export const EVENT_MAX = 16384;
const ERROR_CODE = /^[A-Za-z][A-Za-z0-9_:]{0,47}$/;
export const EVENT_NAMES = new Set(['app_open', 'install', 'first_card', 'scan_done', 'drive_connected', 'share_created',
  'share_view', 'trade_sent', 'invite_click']);
const short = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

export function parseEvents(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const page = ['app', 'shared', 'about'].includes(data.page) ? data.page : 'other';
  const context = { page, v: short(data.v, 16), lang: short(data.lang, 8) };
  const events = (Array.isArray(data.events) ? data.events : []).slice(0, 20)
    .filter(e => e && EVENT_NAMES.has(e.n))
    .map(e => ({ n: e.n, p: Object.fromEntries(Object.entries(e.p && typeof e.p === 'object' ? e.p : {}).slice(0, 4)
      .filter(([, value]) => Number.isFinite(value)).map(([key, value]) => [short(key, 24), value])) }));
  const errors = (Array.isArray(data.errors) ? data.errors : []).slice(0, 5)
    .filter(e => e && typeof e.m === 'string' && e.m)
    // Only an error code (type, or unhandled:type): free text from older clients is not stored, it becomes 'other'.
    .map(e => ({ m: ERROR_CODE.test(e.m) ? e.m : 'other', s: /^[\w.:-]{0,80}$/.test(e.s || '') ? short(e.s, 80) : 'other', l: Number.isSafeInteger(e.l) ? e.l : 0 }));
  return { context, events, errors };
}

async function saveEvents(request, env) {
  if (request.method !== 'POST') return answer(405, { ok: false });
  if (await limited(env.EVENT_LIMIT, clientKey(request))) return new Response(null, { status: 204 });
  const bytes = await readLimited(request, EVENT_MAX);
  if (!bytes) return tooLarge();
  const batch = parseEvents(new TextDecoder().decode(bytes));
  if (!batch) return answer(400, { ok: false });
  const country = short(request.cf?.country, 4);
  const { page, v, lang } = batch.context;
  for (const { n, p } of batch.events) {
    const values = Object.values(p);
    env.EVENTS?.writeDataPoint({ indexes: [n], blobs: [n, page, v, lang, country, Object.keys(p).join(',')], doubles: [1, ...values.slice(0, 4)] });
  }
  for (const { m, s, l } of batch.errors) {
    env.EVENTS?.writeDataPoint({ indexes: ['error'], blobs: ['error', page, v, lang, country, m, s], doubles: [1, l] });
    console.log(JSON.stringify({ client_error: m, source: s, line: l, page, v }));
  }
  return new Response(null, { status: 204 });
}

async function health(env) {
  const result = { ok: true, time: new Date().toISOString() };
  try {
    const snapshot = await env.IMG.head('catalog/catalog.json');
    const fetched = Number(snapshot?.customMetadata?.fetched_at);
    if (fetched) result.catalogAgeHours = Math.round((Date.now() - fetched) / 36e5 * 10) / 10;
    if (snapshot?.customMetadata?.source) result.catalogSource = snapshot.customMetadata.source;
    result.r2 = true;
  } catch { result.ok = false; result.r2 = false; }
  if (result.catalogAgeHours > 26) result.ok = false;   // neither Apps Script nor Cron refreshed the snapshot for more than a day
  return answer(result.ok ? 200 : 503, result);
}

// A trade request from a link recipient: JSON up to 64 KB. Larger gives 'too-large', a non-object gives null.
export const TRADE_MAX_BYTES = 65536;
async function readTrade(request) {
  const bytes = await readLimited(request, TRADE_MAX_BYTES);
  if (!bytes) return 'too-large';
  try {
    const trade = JSON.parse(new TextDecoder().decode(bytes));
    return trade && typeof trade === 'object' && !Array.isArray(trade) ? trade : null;
  } catch { return null; }
}

// ---------- The old address cards.zifter.dev → poke.zifter.dev ----------
// A 301 with the same path and parameters (the browser keeps # by itself) — only for pages without user data: landing pages,
// "About", the policy, sitemap/robots and /shared links. The app (/) and its files on the old address
// are not redirected: the guest's data lives there, and moving happens in the app itself (web/move.js).
// The platform runs the Worker on these paths only because they are listed in assets.run_worker_first (wrangler.jsonc).
export const OLD_HOST = 'cards.zifter.dev';
export const NEW_SITE = 'https://poke.zifter.dev';
export const LANDING_LANGS = ['en', 'de', 'fr', 'it', 'es', 'pl', 'el', 'pt', 'ru'];
const MOVED_FILES = new Set(['/about', '/about.html', '/privacy', '/privacy.html', '/sitemap.xml', '/robots.txt',
  '/shared', '/shared.html', ...LANDING_LANGS.map(code => '/' + code)]);
export function movedPage(url) {
  if (url.hostname !== OLD_HOST) return false;
  const path = url.pathname;
  return MOVED_FILES.has(path) || path.startsWith('/shared/') || LANDING_LANGS.some(code => path.startsWith('/' + code + '/'));
}
export const legacyRedirect = url => movedPage(url) ? Response.redirect(NEW_SITE + url.pathname + url.search, 301) : null;

// The shared limit on all requests that invoke the Worker (API, /img/, run_worker_first pages, static misses):
// API_LIMIT — 240 per minute per IPv4 or IPv6 /64 (wrangler.jsonc). Separate strict per-path limits apply on top.
// Receiving the catalog snapshot (a PUT with a token from Apps Script) is not counted: Google addresses are shared by many scripts.
export async function overGlobalLimit(request, env, url) {
  if (request.method === 'PUT' && Object.hasOwn(CATALOG, url.pathname)) return false;
  return limited(env.API_LIMIT, clientKey(request));
}

// Security headers on everything the Worker answers itself (API, /img/, legacy 301, 429). Static assets from ASSETS
// get theirs from web/_headers. Mirror images get CSP sandbox, so even an SVG on the app origin cannot run script.
export const HSTS = 'max-age=63072000; includeSubDomains';
export function secured(response, kind) {
  const out = new Response(response.body, response);
  const h = out.headers;
  h.set('x-content-type-options', 'nosniff');
  h.set('strict-transport-security', HSTS);
  h.set('content-security-policy', kind === 'img' ? "default-src 'none'; sandbox" : "default-src 'none'; frame-ancestors 'none'");
  if (!h.has('referrer-policy')) h.set('referrer-policy', kind === 'img' ? 'strict-origin-when-cross-origin' : 'no-referrer');
  if (kind !== 'img') h.set('x-frame-options', 'DENY');
  return out;
}

async function route(request, env, ctx, url) {
  if (await overGlobalLimit(request, env, url)) {
    return new Response(JSON.stringify({ error: 'rate' }), { status: 429, headers: { 'content-type': 'application/json',
      'cache-control': 'no-store', 'retry-after': '60', ...(url.pathname.startsWith('/img/') ? { 'access-control-allow-origin': '*' } : {}) } });
  }
  const moved = legacyRedirect(url);
  if (moved) return moved;
  if (url.pathname.startsWith('/img/')) return serveImage(request, env, ctx);
  if (url.pathname.startsWith('/api/shared/')) return serveShared(request, env, ctx, url);
  if (url.pathname === '/api/config') return publicConfig(request, env, ctx);
  if (url.pathname === '/api/photo') return savePhoto(request, env);
  if (url.pathname === '/api/event') return saveEvents(request, env);
  if (url.pathname === '/api/health') return health(env);
  if (url.pathname.startsWith('/api/feedback')) {
    return feedbackRoute(request, env, url, () => limited(env.FEEDBACK_LIMIT, clientKey(request)), ctx);
  }
  if (Object.hasOwn(CATALOG, url.pathname)) return serveCatalog(request, env, ctx, url.pathname);
  if (url.pathname.startsWith('/api/drive/')) {
    try { return await driveRoute(request, env, url); }
    catch { return json({ error: 'unavailable' }, 502); }
  }
  // The owner's labeling studio (web/studio.html): private photos and labels in the LABELS bucket, owner only.
  if (url.pathname.startsWith('/api/labels/')) {
    try { return await labelsRoute(request, env, url); }
    catch { return json({ error: 'unavailable' }, 502); }
  }
  return null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const response = await route(request, env, ctx, url);
    if (!response) return env.ASSETS.fetch(request);
    return secured(response, url.pathname.startsWith('/img/') ? 'img' : 'api');
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(refreshCatalog(env, CATALOG_STALE));
    ctx.waitUntil(migrateRoutes(env).catch(() => 0));
    ctx.waitUntil(purgePlaceholders(env).catch(() => 0));
    ctx.waitUntil(checkUsage(env, event.scheduledTime ?? Date.now()).catch(() => null));   // every hour, usage-alert.js
  },
};
