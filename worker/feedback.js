import { edgeStatic } from './edge.js';

// Обратная связь: ответы «на каком языке ваши карты?» и свободный текст. Один глобальный DO с SQLite.
// Ответ — по случайному id устройства (в базе только его SHA-256): повтор заменяет прежний, считаются люди.
// GET /api/feedback/stats — публичная сводка без текста; GET /api/feedback/messages — тексты, только с ADMIN_TOKEN.

const CARD_LANGS = new Set(['en', 'de', 'fr', 'it', 'es', 'pt', 'ja', 'other']);

export function parseFeedback(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || typeof data !== 'object' || typeof data.id !== 'string' || !/^[0-9a-f-]{36}$/.test(data.id)) return null;
  const langs = [...new Set(Array.isArray(data.langs) ? data.langs.filter(code => CARD_LANGS.has(code)) : [])].sort();
  const note = typeof data.text === 'string' ? data.text.trim().slice(0, 2000) : '';
  const ui = typeof data.ui === 'string' && /^[a-z]{2}$/.test(data.ui) ? data.ui : 'xx';
  if (!langs.length && !note) return null;
  return { id: data.id, ui, langs, text: note };
}

export class Feedback {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS answers (device TEXT PRIMARY KEY, at INTEGER, ui TEXT, langs TEXT, text TEXT)');
  }

  async fetch(request) {
    const action = new URL(request.url).pathname;
    if (action === '/submit') {
      const { device, ui, langs, text } = await request.json();
      this.sql.exec('INSERT OR REPLACE INTO answers VALUES (?, ?, ?, ?, ?)', device, Date.now(), ui, langs.join(','), text);
      return Response.json({ ok: true });
    }
    if (action === '/stats') {
      const stats = { total: 0, withLanguage: 0, notOnlyEnglish: 0, byCardLanguage: {}, byInterface: {} };
      for (const { ui, langs } of this.sql.exec('SELECT ui, langs FROM answers').toArray()) {
        const list = langs ? langs.split(',') : [];
        const row = stats.byInterface[ui] ||= { answers: 0, withLanguage: 0, notOnlyEnglish: 0, byCardLanguage: {} };
        stats.total++; row.answers++;
        if (!list.length) continue;
        stats.withLanguage++; row.withLanguage++;
        if (list.some(code => code !== 'en')) { stats.notOnlyEnglish++; row.notOnlyEnglish++; }
        for (const code of list) {
          stats.byCardLanguage[code] = (stats.byCardLanguage[code] || 0) + 1;
          row.byCardLanguage[code] = (row.byCardLanguage[code] || 0) + 1;
        }
      }
      return Response.json(stats);
    }
    if (action === '/messages') {
      return Response.json({ messages: this.sql.exec("SELECT at, ui, langs, text FROM answers WHERE text != '' ORDER BY at DESC LIMIT 500").toArray() });
    }
    return new Response('not found', { status: 404 });
  }
}

const reply = (status, body, cache = 'no-store') => Response.json(body, { status, headers: { 'cache-control': cache } });

export const STATS_TTL = 300;

export async function feedbackRoute(request, env, url, limited, ctx) {
  if (!env.FEEDBACK) return reply(503, { ok: false });
  const box = env.FEEDBACK.get(env.FEEDBACK.idFromName('global'));
  if (url.pathname === '/api/feedback' && request.method === 'POST') {
    if (await limited()) return reply(429, { ok: false, error: 'rate' });
    const text = await request.text();
    if (text.length > 8192) return reply(413, { ok: false });
    const answer = parseFeedback(text);
    if (!answer) return reply(400, { ok: false });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('feedback:' + answer.id));
    const device = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    await box.fetch('https://feedback.internal/submit', { method: 'POST', body: JSON.stringify({ ...answer, device }) });
    return reply(200, { ok: true });
  }
  if (url.pathname === '/api/feedback/stats' && request.method === 'GET') {
    // Сводка публичная и одинаковая для всех: из Cache API дата-центра, DO — не чаще раза в STATS_TTL на дата-центр.
    return edgeStatic(ctx, 'https://feedback.internal/stats-v1', STATS_TTL, async () =>
      reply(200, await (await box.fetch('https://feedback.internal/stats')).json(), 'public, max-age=' + STATS_TTL));
  }
  if (url.pathname === '/api/feedback/messages' && request.method === 'GET') {
    const token = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
    if (!env.ADMIN_TOKEN || token.length < 16 || token !== env.ADMIN_TOKEN) return reply(401, { ok: false });
    return reply(200, await (await box.fetch('https://feedback.internal/messages')).json());
  }
  return reply(404, { ok: false });
}
