"""Feedback: Worker + DO (Node, node:sqlite) and the in-app dialog (Chrome).

The dialog has only text; old clients (the previous SW) also send card languages — the server accepts and counts them."""
import pathlib, shutil, subprocess, tempfile

from test_upgrade import CHROME, ROOT, Server

NODE = r"""
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const { default: worker, Feedback } = await import(process.argv[2]);
const db = new DatabaseSync(':memory:');
const box = new Feedback({ storage: { sql: { exec: (q, ...a) => { const rows = db.prepare(q).all(...a); return { toArray: () => rows }; } } } });
let hits = 0;
const env = { ADMIN_TOKEN: 'admin-token-0123456789-abcdefghijklmn', FEEDBACK_LIMIT: { limit: async () => ({ success: ++hits <= 9 }) },
  FEEDBACK: { idFromName: n => n, get: () => ({ fetch: (u, o) => box.fetch(new Request(u, o)) }) } };
const id = n => '00000000-0000-0000-0000-00000000000' + n;
const send = body => worker.fetch(new Request('https://poke.test/api/feedback', { method: 'POST', body: JSON.stringify(body) }), env);
assert.equal((await send({ id: id(1), ui: 'en', langs: ['en'] })).status, 200);
assert.equal((await send({ id: id(2), ui: 'de', langs: ['de', 'en', 'xx'], text: 'Bitte deutsche Karten' })).status, 200);
assert.equal((await send({ id: id(2), ui: 'de', langs: ['de'] })).status, 200, 'repeat replaces');
assert.equal((await send({ id: id(3), ui: 'ru', langs: [], text: 'Import from Collectr' })).status, 200);
assert.equal((await send({ id: id(4), ui: 'ru', langs: [] })).status, 400, 'empty answer');
assert.equal((await send({ id: 'nope', langs: ['en'] })).status, 400);
const stats = await (await worker.fetch(new Request('https://poke.test/api/feedback/stats'), env)).json();
assert.equal(stats.total, 3); assert.equal(stats.withLanguage, 2); assert.equal(stats.notOnlyEnglish, 1);
assert.deepEqual(stats.byCardLanguage, { en: 1, de: 1 });
assert.equal(stats.byInterface.de.notOnlyEnglish, 1);
assert.ok(!JSON.stringify(stats).includes('Collectr'), 'stats are public: no free text');
assert.ok(!db.prepare('SELECT device FROM answers').all().some(r => r.device.includes('0000-')), 'device id stored hashed');
assert.equal((await worker.fetch(new Request('https://poke.test/api/feedback/messages'), env)).status, 401);
const msgs = await (await worker.fetch(new Request('https://poke.test/api/feedback/messages', { headers: { authorization: 'Bearer ' + env.ADMIN_TOKEN } }), env)).json();
assert.deepEqual(msgs.messages.map(m => m.text), ['Import from Collectr'], 'replaced answer lost its old text');
assert.equal(msgs.messages[0].langs, '', 'text-only answer has empty langs');
assert.equal((await send({ id: id(5), ui: 'en', text: 'Text only, new client' })).status, 200, 'new client: no langs field');
assert.equal((await send({ id: id(6), ui: 'en', text: 'x' })).status, 429, 'per-IP limit');

// ---------- The summary on write, migration from the old database, text retention, caps ----------
{
  const { TEXT_DAYS, NEW_PER_DAY, MAX_ROWS } = await import(process.argv[2].replace('index.js', 'feedback.js'));
  const old = new DatabaseSync(':memory:');
  const sql = { exec: (q, ...a) => { const rows = old.prepare(q).all(...a); return { toArray: () => rows }; } };
  // A database of the previous version: only answers, without counters.
  old.exec('CREATE TABLE answers (device TEXT PRIMARY KEY, at INTEGER, ui TEXT, langs TEXT, text TEXT)');
  const ins = old.prepare('INSERT INTO answers VALUES (?, ?, ?, ?, ?)');
  ins.run('a', 1, 'en', 'en', ''); ins.run('b', 2, 'de', 'de,en', 'hallo'); ins.run('c', 3, 'ru', '', 'hello');
  const full = () => { const b = new Feedback({ storage: { sql } }); return b; };
  let fb = full();
  const recompute = () => {   // the old algorithm — a full pass
    const st = { total: 0, withLanguage: 0, notOnlyEnglish: 0, byCardLanguage: {}, byInterface: {} };
    for (const { ui, langs } of old.prepare('SELECT ui, langs FROM answers').all()) {
      const list = langs ? langs.split(',') : [];
      const row = st.byInterface[ui] ||= { answers: 0, withLanguage: 0, notOnlyEnglish: 0, byCardLanguage: {} };
      st.total++; row.answers++;
      if (!list.length) continue;
      st.withLanguage++; row.withLanguage++;
      if (list.some(c => c !== 'en')) { st.notOnlyEnglish++; row.notOnlyEnglish++; }
      for (const c of list) { st.byCardLanguage[c] = (st.byCardLanguage[c] || 0) + 1; row.byCardLanguage[c] = (row.byCardLanguage[c] || 0) + 1; }
    }
    return st;
  };
  assert.deepEqual(fb.stats(), recompute(), 'migration: the summary is recounted from the old table');
  full(); assert.deepEqual(fb.stats(), recompute(), 'a repeat run does not double the counters');
  assert.ok(fb.submit({ device: 'b', ui: 'fr', langs: ['fr'], text: '' }));
  assert.ok(fb.submit({ device: 'd', ui: 'en', langs: ['en', 'ja'], text: 'x' }));
  assert.deepEqual(fb.stats(), recompute(), 'a replacement and a new answer change the summary like a full recount');
  // Retention: old text is erased, a text-only answer is deleted.
  const realNow = Date.now;
  Date.now = () => realNow() + (TEXT_DAYS + 1) * 864e5;
  assert.ok(fb.submit({ device: 'e', ui: 'en', langs: ['en'], text: '' }));
  Date.now = realNow;
  assert.equal(old.prepare("SELECT COUNT(*) AS n FROM answers WHERE text != ''").get().n, 0, 'old texts are erased');
  assert.equal(old.prepare("SELECT COUNT(*) AS n FROM answers WHERE device = 'c'").get().n, 0, 'a text-only answer is deleted');
  assert.deepEqual(fb.stats(), recompute());
  // New devices per day — at most NEW_PER_DAY; a repeat from a known one passes.
  for (let i = 0; i < NEW_PER_DAY; i++) fb.submit({ device: 'n' + i, ui: 'en', langs: [], text: 't' });
  assert.equal(fb.submit({ device: 'over', ui: 'en', langs: [], text: 't' }), false, 'the cap on new answers per day');
  assert.ok(fb.submit({ device: 'n1', ui: 'en', langs: ['de'], text: '' }), 'replacing one\'s own answer is not capped');
  assert.deepEqual(fb.stats(), recompute());
  assert.ok(MAX_ROWS >= 10000);
  const res = await fb.fetch(new Request('https://feedback.internal/submit', { method: 'POST', body: JSON.stringify({ device: 'over2', ui: 'en', langs: [], text: 't' }) }));
  assert.equal(res.status, 429);
}
// An admin token shorter than 32 characters is not accepted at all.
{
  const short = { ...env, ADMIN_TOKEN: 'short-token-12345678', FEEDBACK_LIMIT: undefined };
  assert.equal((await worker.fetch(new Request('https://poke.test/api/feedback/messages', { headers: { authorization: 'Bearer short-token-12345678' } }), short)).status, 401);
}
console.log('PASS: feedback — the summary on write matches a full recount, migration from the old database once, text retention, the cap on new answers, a short admin token is rejected');
console.log('PASS: feedback — old answers with languages and new text-only ones, one answer per device (a repeat replaces), a summary without texts, texts by token, a per-IP limit');
"""
with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'probe.mjs'
    probe.write_text(NODE)
    subprocess.run(['node', str(probe), str(ROOT / 'worker/index.js')], check=True)

PROBE = r"""
<script type="module">
import { getMeta } from './core.js';
const nativeFetch = window.fetch;
const sent = [];
window.fetch = async (url, opts = {}) => {
  if (String(url) === './api/catalog') return Response.json({ ok: true, catalogCols: ['card_id','name','set_id','number','dex','updated_at'],
    catalog: [['demo-1','Pikachu','demo','1','25',100]], sets: [], dex: [[25,'Pikachu',1]], packs: [] });
  if (String(url) === './api/feedback') { sent.push(JSON.parse(opts.body)); return Response.json({ ok: true }); }
  return nativeFetch(url, opts);
};
const $ = s => document.querySelector(s);
const until = async test => { for (let i = 0; i < 200; i++) { if (await test()) return; await new Promise(r => setTimeout(r, 25)); } throw Error('timeout'); };
try {
  await until(() => $('#homeFeedback'));
  $('#homeFeedback').click();
  await until(() => $('#feedbackForm'));
  if (document.documentElement.scrollWidth > innerWidth) throw Error('overflow');
  $('#feedbackForm').requestSubmit();
  await until(() => $('#feedbackStatus').textContent);
  if (sent.length) throw Error('sent empty answer');
  if ($('#feedbackForm [name=lang]') || $('#feedbackForm fieldset')) throw Error('card language checkboxes still shown');
  $('#feedbackForm [name=text]').value = 'Need French cards';
  $('#feedbackForm').requestSubmit();
  await until(() => /Спасибо|Thank/.test($('#feedbackForm').textContent));  // cyrillic-ok: Russian UI
  const body = sent[0];
  if ('langs' in body || body.ui !== 'ru' || !/^[0-9a-f-]{36}$/.test(body.id) || !body.text.includes('French')) throw Error('body ' + JSON.stringify(body));
  if ((await getMeta('feedbackId')) !== body.id) throw Error('device id not kept');
  $('[data-feedback-close]').click();
  $('#homeFeedback').click();
  await until(() => $('#feedbackForm [name=text]'));
  await nativeFetch('/result', { method: 'POST', body: 'RESULT OK' });
} catch (e) { await nativeFetch('/result', { method: 'POST', body: 'RESULT ' + e.stack }); }
</script>
"""
if not pathlib.Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as tmp:
    root = pathlib.Path(tmp)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    page = web / 'index.html'
    page.write_text(page.read_text().replace('</body>', PROBE + '</body>'))
    server = Server(root)
    try:
        result = server.run('/web/index.html', root / 'profile', timeout=40)
    finally:
        server.httpd.shutdown()
    assert result == 'RESULT OK', result
print('PASS: Chrome — the button on the home page, the dialog has only text (no card languages), an empty answer is not sent, the text is sent with the device id')
