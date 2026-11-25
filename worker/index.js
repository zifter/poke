// Worker PWA: статика из web/ отдаётся платформой (assets) без запуска этого кода; сюда попадают
// только пути, которых нет среди файлов, — зеркало картинок карт /img/<host>/<путь>.
// Ключ R2 = адрес картинки у источника без схемы: images.pokemontcg.io/pgo/17.png.
// Нет в бакете → скачиваем у источника (только разрешённые хосты), отсеиваем рубашку-заглушку,
// кладём в бакет и отдаём. Так зеркало дополняется само (новые сеты, большие картинки).

const HOSTS = new Set(['images.pokemontcg.io', 'images.scrydex.com', 'assets.tcgdex.net']);
const CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283';   // scrydex на несуществующий номер
const KEEP = 'public, max-age=31536000, immutable';

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const typeOf = key => /\.webp$/i.test(key) ? 'image/webp' : /\.jpe?g$/i.test(key) ? 'image/jpeg' : 'image/png';

function reply(body, type, extra = {}) {
  return new Response(body, { headers: { 'content-type': type, 'cache-control': KEEP, 'access-control-allow-origin': '*', ...extra } });
}
const missing = () => new Response('not found', { status: 404, headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });

export async function serveImage(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method', { status: 405 });
  const url = new URL(request.url);
  let key;
  try { key = decodeURIComponent(url.pathname.slice('/img/'.length)); } catch { return missing(); }
  if (!HOSTS.has(key.split('/')[0]) || key.includes('..') || url.search) return missing();
  const obj = await env.IMG.get(key);
  if (obj) return reply(request.method === 'HEAD' ? null : obj.body, obj.httpMetadata?.contentType || typeOf(key), { etag: obj.httpEtag, 'x-mirror': 'hit' });
  let src;
  try { src = await fetch('https://' + key, { headers: { 'user-agent': 'pokemon-collection-mirror/1' } }); } catch { return missing(); }
  const type = (src.headers.get('content-type') || '').split(';')[0];
  if (!src.ok || !type.startsWith('image/')) return missing();
  const body = await src.arrayBuffer();
  if (hex(await crypto.subtle.digest('MD5', body)) === CARD_BACK_MD5) return missing();
  await env.IMG.put(key, body, { httpMetadata: { contentType: type, cacheControl: KEEP } });
  return reply(request.method === 'HEAD' ? null : body, type, { 'x-mirror': 'filled' });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/img/')) return serveImage(request, env);
    return env.ASSETS.fetch(request);
  },
};
