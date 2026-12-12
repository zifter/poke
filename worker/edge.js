// Shared Worker helpers without dependencies on the other modules.

// A public response from the data center Cache API: a miss calls load(), a good response is saved for ttl seconds.
export async function edgeStatic(ctx, cacheKey, ttl, load) {
  const cache = globalThis.caches?.default;
  const key = new Request(cacheKey);
  const hit = cache && await cache.match(key).catch(() => null);
  if (hit) {
    // A Cache API response comes with a Cache-Control rewritten by the zone's Browser Cache TTL setting (4 h): restore ours.
    const response = new Response(hit.body, hit);
    response.headers.set('cache-control', 'public, max-age=' + ttl);
    return response;
  }
  const response = await load();
  if (cache && response.status === 200) {
    const body = await response.arrayBuffer();
    const headers = new Headers(response.headers);
    headers.set('cache-control', 'public, max-age=' + ttl);
    const save = cache.put(key, new Response(body, { headers })).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(save); else await save;
    return new Response(body, { status: 200, headers });
  }
  return response;
}

// Token comparison without a timing leak: the SHA-256 of both is compared.
export async function sameSecret(given, expected) {
  if (!given || !expected || given.length > 512) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, expected].map(v => crypto.subtle.digest('SHA-256', enc.encode(v))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// A request body (or upstream response) of at most max bytes: a larger declared length gives null at once, otherwise the
// stream is counted while reading and cancelled as soon as it passes max, so a rejected body is never buffered whole.
export async function readLimited(message, max) {
  const declared = message.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= max)) {
    await message.body?.cancel().catch(() => {});
    return null;
  }
  if (!message.body) return new Uint8Array(0);
  const reader = message.body.getReader(), chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export const tooLarge = () => Response.json({ ok: false, error: 'too-large' }, { status: 413, headers: { 'cache-control': 'no-store' } });

// A card image on a shared link: only an https URL on a catalog image host (the same list as the clients' IMAGE regex in
// web/gallery.js and web/trade.js, and SHARE_IMAGE_ in src/Code.js). Anything else the owner typed into the sheet becomes ''.
export const SHARE_IMAGE = /^https:\/\/(?:images\.pokemontcg\.io|images\.scrydex\.com|assets\.tcgdex\.net|tcgplayer-cdn\.tcgplayer\.com)\/[^\s"'<>\\]{1,500}$/i;
export const shareImage = value => typeof value === 'string' && SHARE_IMAGE.test(value) ? value : '';
