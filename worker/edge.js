// Общие помощники Worker без зависимостей от остальных модулей.

// Публичный ответ из Cache API дата-центра: промах — load(), удачный ответ сохраняется на ttl секунд.
export async function edgeStatic(ctx, cacheKey, ttl, load) {
  const cache = globalThis.caches?.default;
  const key = new Request(cacheKey);
  const hit = cache && await cache.match(key).catch(() => null);
  if (hit) return new Response(hit.body, hit);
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
