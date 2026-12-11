// Общие помощники Worker без зависимостей от остальных модулей.

// Публичный ответ из Cache API дата-центра: промах — load(), удачный ответ сохраняется на ttl секунд.
export async function edgeStatic(ctx, cacheKey, ttl, load) {
  const cache = globalThis.caches?.default;
  const key = new Request(cacheKey);
  const hit = cache && await cache.match(key).catch(() => null);
  if (hit) {
    // Ответ из Cache API приходит с Cache-Control, переписанным настройкой зоны Browser Cache TTL (4 ч): возвращаем свой.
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

// Сравнение токенов без утечки по времени: сравниваются SHA-256 обоих.
export async function sameSecret(given, expected) {
  if (!given || !expected || given.length > 512) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, expected].map(v => crypto.subtle.digest('SHA-256', enc.encode(v))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
