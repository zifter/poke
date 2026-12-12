import { edgeStatic, readLimited, sameSecret } from './edge.js';

// Feedback: answers to "what language are your cards in?" and free text. One global DO with SQLite.
// An answer is per random device id (the database has only its SHA-256): a repeat replaces the previous one, people are counted.
// GET /api/feedback/stats — a public summary without text; GET /api/feedback/messages — the texts, only with ADMIN_TOKEN.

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

// The summary is computed on write: the counters table (how many answers, with languages, not only English — in total and per interface
// language; per card language) changes in the same transaction as the answer. A summary request reads tens of rows, not the whole
// table. An old database without counters is recounted once on first access.
// Free text is kept for TEXT_DAYS: older text is erased, and an answer without languages is deleted altogether.
// New devices — at most NEW_PER_DAY per day and at most MAX_ROWS in total; a repeat from a known device
// (replacing the answer) is not limited by these caps.
export const TEXT_DAYS = 180, NEW_PER_DAY = 500, MAX_ROWS = 20000;
const DAY = 864e5;

export class Feedback {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS answers (device TEXT PRIMARY KEY, at INTEGER, ui TEXT, langs TEXT, text TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS counters (scope TEXT, key TEXT, n INTEGER, PRIMARY KEY (scope, key))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS feedback_meta (key TEXT PRIMARY KEY, value INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS arrivals (device TEXT PRIMARY KEY, at INTEGER)');
    this.atomic(() => {
      if (this.meta('counters_v1')) return;
      this.sql.exec('DELETE FROM counters');
      for (const row of this.sql.exec('SELECT ui, langs FROM answers').toArray()) this.count(row, 1);
      this.setMeta('counters_v1', Date.now());
    });
  }

  atomic(fn) { return this.storage.transactionSync ? this.storage.transactionSync(fn) : fn(); }
  meta(key) { return this.sql.exec('SELECT value FROM feedback_meta WHERE key = ?', key).toArray()[0]?.value || 0; }
  setMeta(key, value) { this.sql.exec('INSERT OR REPLACE INTO feedback_meta VALUES (?, ?)', key, value); }
  bump(scope, key, delta) {
    this.sql.exec('INSERT INTO counters VALUES (?, ?, ?) ON CONFLICT (scope, key) DO UPDATE SET n = n + excluded.n', scope, key, delta);
  }

  // One answer's contribution to the summary: delta = 1 when adding, -1 when replacing or deleting.
  count({ ui, langs }, delta) {
    const list = langs ? langs.split(',') : [];
    const marks = ['total'];
    if (list.length) marks.push('withLanguage');
    if (list.some(code => code !== 'en')) marks.push('notOnlyEnglish');
    for (const mark of marks) { this.bump('all', mark, delta); this.bump('ui:' + ui, mark, delta); }
    for (const code of list) { this.bump('lang', code, delta); this.bump('ui-lang:' + ui, code, delta); }
  }

  // Text retention: once a day, during a write.
  expire(now) {
    if (now - this.meta('expired_at') < DAY) return;
    const before = now - TEXT_DAYS * DAY;
    for (const row of this.sql.exec("SELECT device, ui, langs FROM answers WHERE at < ? AND text != '' AND langs = ''", before).toArray()) {
      this.count(row, -1);
      this.sql.exec('DELETE FROM answers WHERE device = ?', row.device);
    }
    this.sql.exec("UPDATE answers SET text = '' WHERE at < ? AND text != ''", before);
    this.sql.exec('DELETE FROM arrivals WHERE at < ?', now - DAY);
    this.setMeta('expired_at', now);
  }

  submit({ device, ui, langs, text }) {
    return this.atomic(() => {
      const now = Date.now();
      this.expire(now);
      const [old] = this.sql.exec('SELECT ui, langs FROM answers WHERE device = ?', device).toArray();
      if (!old) {
        const rows = this.sql.exec('SELECT COUNT(*) AS n FROM answers').toArray()[0].n;
        const fresh = this.sql.exec('SELECT COUNT(*) AS n FROM arrivals WHERE at > ?', now - DAY).toArray()[0].n;
        if (rows >= MAX_ROWS || fresh >= NEW_PER_DAY) {
          console.log(JSON.stringify({ feedback: 'cap', rows, fresh }));
          return false;
        }
        this.sql.exec('INSERT OR REPLACE INTO arrivals VALUES (?, ?)', device, now);
      } else this.count(old, -1);
      const row = { ui, langs: langs.join(',') };
      this.sql.exec('INSERT OR REPLACE INTO answers VALUES (?, ?, ?, ?, ?)', device, now, row.ui, row.langs, text);
      this.count(row, 1);
      return true;
    });
  }

  stats() {
    const stats = { total: 0, withLanguage: 0, notOnlyEnglish: 0, byCardLanguage: {}, byInterface: {} };
    const iface = ui => stats.byInterface[ui] ||= { answers: 0, withLanguage: 0, notOnlyEnglish: 0, byCardLanguage: {} };
    for (const { scope, key, n } of this.sql.exec('SELECT scope, key, n FROM counters WHERE n > 0 ORDER BY scope, key').toArray()) {
      if (scope === 'all') stats[key] = n;
      else if (scope === 'lang') stats.byCardLanguage[key] = n;
      else if (scope.startsWith('ui:')) iface(scope.slice(3))[key === 'total' ? 'answers' : key] = n;
      else if (scope.startsWith('ui-lang:')) iface(scope.slice(8)).byCardLanguage[key] = n;
    }
    return stats;
  }

  async fetch(request) {
    const action = new URL(request.url).pathname;
    if (action === '/submit') {
      const ok = this.submit(await request.json());
      return Response.json({ ok }, { status: ok ? 200 : 429 });
    }
    if (action === '/stats') return Response.json(this.stats());
    if (action === '/messages') {
      return Response.json({ messages: this.sql.exec("SELECT at, ui, langs, text FROM answers WHERE text != '' ORDER BY at DESC LIMIT 500").toArray() });
    }
    return new Response('not found', { status: 404 });
  }
}

const reply = (status, body, cache = 'no-store') => Response.json(body, { status, headers: { 'cache-control': cache } });

export const STATS_TTL = 300;
export const FEEDBACK_MAX = 8192;

export async function feedbackRoute(request, env, url, limited, ctx) {
  if (!env.FEEDBACK) return reply(503, { ok: false });
  const box = env.FEEDBACK.get(env.FEEDBACK.idFromName('global'));
  if (url.pathname === '/api/feedback' && request.method === 'POST') {
    if (await limited()) return reply(429, { ok: false, error: 'rate' });
    const bytes = await readLimited(request, FEEDBACK_MAX);
    if (!bytes) return reply(413, { ok: false, error: 'too-large' });
    const answer = parseFeedback(new TextDecoder().decode(bytes));
    if (!answer) return reply(400, { ok: false });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('feedback:' + answer.id));
    const device = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    const saved = await box.fetch('https://feedback.internal/submit', { method: 'POST', body: JSON.stringify({ ...answer, device }) });
    return saved.ok ? reply(200, { ok: true }) : reply(429, { ok: false, error: 'busy' });
  }
  if (url.pathname === '/api/feedback/stats' && request.method === 'GET') {
    // The summary is public and the same for everyone: from the data center Cache API, the DO — at most once per STATS_TTL per data center.
    return edgeStatic(ctx, 'https://feedback.internal/stats-v1', STATS_TTL, async () =>
      reply(200, await (await box.fetch('https://feedback.internal/stats')).json(), 'public, max-age=' + STATS_TTL));
  }
  if (url.pathname === '/api/feedback/messages' && request.method === 'GET') {
    // ADMIN_TOKEN — at least 32 characters (otherwise off); attempts are under the same per-IP limit (3 per minute),
    // compared in constant time.
    const token = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
    if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) return reply(401, { ok: false });
    if (await limited()) return reply(429, { ok: false, error: 'rate' });
    if (!(await sameSecret(token, env.ADMIN_TOKEN))) return reply(401, { ok: false });
    return reply(200, await (await box.fetch('https://feedback.internal/messages')).json());
  }
  return reply(404, { ok: false });
}
