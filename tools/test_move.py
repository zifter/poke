"""Moving cards.zifter.dev → poke.zifter.dev (web/move.js, web/move-receive.js, legacyRedirect in worker/index.js).

Node: merging data (the newer stays), confirming all rows, Google sign-in moves only settings;
the Worker 301 keeps the path and parameters only on pages without data (landing pages, /shared) and does not touch the app;
all such paths are listed in assets.run_worker_first.
Chrome: two addresses of one site (cards./poke.zifter.test → a local server): a new visitor without data goes
to the new address with the same path, ?parameters and #; a guest with a collection moves it with the button, a newer row of the new address
is not overwritten; after the move the old address goes to the new one right away.
"""
import json, re, shutil, subprocess, tempfile, time
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome

NODE = r"""
import assert from 'node:assert/strict';
const M = await import(process.argv[2]);
const W = await import(process.argv[3]);
const wrangler = JSON.parse(process.argv[4]);

function fakeIdb(data) {
  const stores = {};
  for (const [name, key] of Object.entries({ ...M.USER_STORES, meta: 'key' })) stores[name] = new Map((data[name] || []).map(r => [r[key], r]));
  const keyOf = name => ({ ...M.USER_STORES, meta: 'key' })[name];
  return { stores,
    all: async s => [...stores[s].values()].map(r => structuredClone(r)),
    put: async (s, v) => { stores[s].set(v[keyOf(s)], structuredClone(v)); },
    updateMany: async (s, pick) => { for (const r of pick([...stores[s].values()])) stores[s].set(r[keyOf(s)], structuredClone(r)); } };
}

assert.equal(M.movedUrl(new URL('https://cards.zifter.dev/shared?ref=x#s/a/b')), 'https://poke.zifter.dev/shared?ref=x#s/a/b');
assert.equal(M.newOrigin('https://cards.zifter.dev'), 'https://poke.zifter.dev');
assert.equal(M.oldOrigin('https://poke.zifter.dev'), 'https://cards.zifter.dev');
assert.ok(M.isOldOrigin('https://cards.zifter.dev') && !M.isOldOrigin('https://poke.zifter.dev'));

// A guest: everything except the catalog and cursors; merging by updated_at; the new address's settings are not overwritten.
const old = fakeIdb({
  cards: [{ uid: 'u1', card_id: 'a', qty: 2, updated_at: 10, dirty: 1 }, { uid: 'u2', card_id: 'b', qty: 1, updated_at: 10 }],
  wishlist: [{ uid: 'w1', card_id: 'c', updated_at: 5 }], activity: [{ id: 'e1', action: 'add' }],
  meta: [{ key: 'lang', value: 'de' }, { key: 'sets', value: [1] }, { key: 'since', value: 9 }, { key: 'sharedSettings', value: { value: { geminiKey: 'k' } } }],
});
let state = await M.localState(old);
assert.equal(state.mode, 'guest'); assert.ok(state.hasData); assert.equal(state.owned, 3); assert.equal(state.dirty, 1);
let payload = M.payloadOf(state, { lang: 'de' });
assert.deepEqual(payload.meta.map(m => m.key).sort(), ['lang', 'sharedSettings']);
const fresh = fakeIdb({ cards: [{ uid: 'u2', card_id: 'b', qty: 5, updated_at: 20 }, { uid: 'u9', card_id: 'z', qty: 1, updated_at: 1 }],
  meta: [{ key: 'lang', value: 'en' }] });
const storage = new Map([['lang', 'en']]);
const reply = await M.applyPayload(fresh, payload, { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) });
assert.ok(M.confirmed(payload, reply), JSON.stringify(reply));
assert.equal(fresh.stores.cards.get('u1').qty, 2); assert.equal(fresh.stores.cards.get('u1').dirty, 1, 'unsent edit keeps dirty');
assert.equal(fresh.stores.cards.get('u2').qty, 5, 'newer row on the new address kept');
assert.ok(fresh.stores.cards.has('u9') && fresh.stores.wishlist.has('w1') && fresh.stores.activity.has('e1'));
assert.equal(fresh.stores.meta.get('lang').value, 'en', 'new address settings not overwritten');
assert.ok(fresh.stores.meta.has('sharedSettings') && !fresh.stores.meta.has('sets') && !fresh.stores.meta.has('since'));
assert.equal(storage.get('lang'), 'en');
assert.ok(!M.confirmed(payload, { have: { ...reply.have, cards: 1 } }), 'missing row is not confirmed');
await assert.rejects(M.applyPayload(fresh, { v: 2 }), /bad payload/);

// An empty device — no data; Google sign-in — there is data, but rows are not passed.
assert.equal((await M.localState(fakeIdb({ meta: [{ key: 'sets', value: [] }] }))).hasData, false);
const drive = await M.localState(fakeIdb({ cards: [{ uid: 'u1', qty: 1 }], meta: [{ key: 'driveProfile', value: { account: 'x' } }, { key: 'token', value: 't' }, { key: 'lang', value: 'ru' }] }));
assert.equal(drive.mode, 'drive');
payload = M.payloadOf(drive);
assert.equal(payload.stores.cards.length, 0); assert.deepEqual(payload.meta.map(m => m.key), ['lang']);
const legacy = M.payloadOf(await M.localState(fakeIdb({ cards: [{ uid: 'u1', qty: 1 }], meta: [{ key: 'token', value: 't' }] })));
assert.equal(legacy.mode, 'legacy'); assert.equal(legacy.stores.cards.length, 1); assert.deepEqual(legacy.meta.map(m => m.key), ['token']);

// Worker: 301 on pages without data, with the path and parameters; the old address's app, files and API are not touched.
const env = { ASSETS: { fetch: async r => new Response('asset ' + new URL(r.url).pathname) } };
const get = async u => W.default.fetch(new Request(u), env, { waitUntil() {} });
for (const [from, to] of [['https://cards.zifter.dev/shared?ref=a', 'https://poke.zifter.dev/shared?ref=a'],
  ['https://cards.zifter.dev/de/?x=1', 'https://poke.zifter.dev/de/?x=1'], ['https://cards.zifter.dev/about.html', 'https://poke.zifter.dev/about.html'],
  ['https://cards.zifter.dev/sitemap.xml', 'https://poke.zifter.dev/sitemap.xml'], ['https://cards.zifter.dev/shared/abc', 'https://poke.zifter.dev/shared/abc'],
  ['https://cards.zifter.dev/en', 'https://poke.zifter.dev/en']]) {
  const r = await get(from);
  assert.equal(r.status, 301, from); assert.equal(r.headers.get('location'), to);
}
for (const u of ['https://cards.zifter.dev/', 'https://cards.zifter.dev/?ref=x', 'https://cards.zifter.dev/app.js', 'https://cards.zifter.dev/detect.js',
  'https://cards.zifter.dev/move/', 'https://poke.zifter.dev/shared', 'https://poke.zifter.dev/de/']) {
  const r = await get(u);
  assert.equal(r.status, 200, u); assert.ok((await r.text()).startsWith('asset'), u);
}
// Every redirect path must invoke the Worker (otherwise the platform serves the file without it).
const first = wrangler.assets.run_worker_first;
const covered = p => first.some(g => g.endsWith('/*') ? p.startsWith(g.slice(0, -1)) : g === p);
for (const p of ['/about', '/about.html', '/privacy.html', '/sitemap.xml', '/robots.txt', '/shared', '/shared.html', '/shared/x',
  ...W.LANDING_LANGS.flatMap(c => ['/' + c, '/' + c + '/'])]) {
  assert.ok(covered(p), 'run_worker_first misses ' + p);
  assert.ok(W.movedPage(new URL('https://cards.zifter.dev' + p)), 'not redirected ' + p);
}
assert.ok(!first.includes('/*') && !first.some(g => g === '/' || g.startsWith('/index')), 'app shell must not invoke the Worker');
console.log('PASS: move.js — merging, confirmation, Google moves only settings; 301 of landing pages and /shared with the path and parameters');
"""


def strip_jsonc(text):
    out, i, s = [], 0, False
    while i < len(text):
        c = text[i]
        if s:
            out.append(c)
            if c == '\\':
                out.append(text[i + 1]); i += 1
            elif c == '"':
                s = False
        elif c == '"':
            s = True; out.append(c)
        elif text.startswith('//', i):
            while i < len(text) and text[i] != '\n':
                i += 1
            continue
        else:
            out.append(c)
        i += 1
    return re.sub(r',(\s*[}\]])', r'\1', ''.join(out))


langs = re.findall(r"^  ([a-z]{2}): \{", (ROOT / 'web/langs.js').read_text(), re.M)
worker_langs = re.search(r"LANDING_LANGS = \[([^\]]+)\]", (ROOT / 'worker/index.js').read_text()).group(1)
assert sorted(langs) == sorted(re.findall(r"'([a-z]{2})'", worker_langs)), 'LANDING_LANGS in worker/index.js ≠ web/langs.js'
wrangler = json.loads(strip_jsonc((ROOT / 'wrangler.jsonc').read_text()))
with tempfile.TemporaryDirectory() as directory:
    probe = Path(directory) / 'probe.mjs'
    probe.write_text(NODE)
    subprocess.run(['node', str(probe), (ROOT / 'web/move.js').as_uri(), (ROOT / 'worker/index.js').as_uri(), json.dumps(wrangler)], check=True)

# ---------- Chrome: two addresses of one site ----------
SEED = r"""<!doctype html><meta charset="utf-8"><script type="module">
import { idb, setMeta } from './core.js';
const q = new URLSearchParams(location.search);
try {
  if (q.get('who') === 'poke') {
    await idb.putMany('cards', [{ uid: 'u2', card_id: 'b', name: 'B', set_id: 's', number: '2', qty: 5, variant: 'normal', condition: 'NM', updated_at: 9e12 },
      { uid: 'u9', card_id: 'z', name: 'Z', set_id: 's', number: '9', qty: 1, variant: 'normal', condition: 'NM', updated_at: 1 }]);
    location.replace(location.href.replace('//poke.', '//cards.').replace('who=poke', 'who=cards'));
  } else {
    await idb.putMany('cards', [{ uid: 'u1', card_id: 'a', name: 'A', set_id: 's', number: '1', qty: 2, variant: 'normal', condition: 'NM', updated_at: 10, dirty: 1 },
      { uid: 'u2', card_id: 'b', name: 'B', set_id: 's', number: '2', qty: 1, variant: 'normal', condition: 'NM', updated_at: 10 }]);
    await idb.putMany('wishlist', [{ uid: 'w1', card_id: 'c', updated_at: 5 }]);
    await setMeta('lang', 'ru');
    location.replace('index.html?step=move');
  }
} catch (e) { await fetch('/result', { method: 'POST', body: 'RESULT seed ' + e.stack }); }
</script>"""

PROBE = r"""
<script type="module">
const post = body => fetch('/result', { method: 'POST', body });
const q = new URLSearchParams(location.search), step = q.get('step'), cards = location.hostname.startsWith('cards.');
const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } throw Error('timed out'); };
try {
  if (step === 'new' && !cards) {
    if (location.pathname.endsWith('/index.html') && q.get('ref') === 'x' && location.hash === '#h') await post('STEP new OK');
    else await post('RESULT new visitor landed at ' + location.href);
    location.replace('seed.html?who=poke');
  } else if (step === 'move' && cards) {
    const go = await until(() => document.querySelector('#moveGo'));
    go.click();
  } else if (step === 'move' && !cards) {
    const { idb } = await import('./core.js');
    await until(() => !location.search.includes('moved='));
    const rows = new Map((await idb.all('cards')).map(r => [r.uid, r]));
    const wish = await idb.all('wishlist');
    const lang = (await idb.get('meta', 'lang'))?.value;
    const problems = [];
    if (rows.get('u1')?.qty !== 2 || !rows.get('u1')?.dirty) problems.push('u1 ' + JSON.stringify(rows.get('u1')));
    if (rows.get('u2')?.qty !== 5) problems.push('newer u2 overwritten');
    if (!rows.has('u9')) problems.push('own u9 lost');
    if (!wish.some(w => w.uid === 'w1')) problems.push('wishlist');
    if (lang !== 'ru') problems.push('lang ' + lang);
    if (!document.querySelector('#toast').textContent.includes('перенесена')) problems.push('toast ' + document.querySelector('#toast').textContent);  // cyrillic-ok: Russian UI
    await post(problems.length ? 'RESULT ' + problems.join('; ') : 'STEP move OK');
    location.replace(location.href.replace('//poke.', '//cards.').split('?')[0] + '?step=again&ref=y');
  } else if (step === 'again' && cards) {
    setTimeout(() => post('RESULT moved install did not leave the old address'), 8000);
  } else if (step === 'again' && !cards) {
    await post(q.get('ref') === 'y' ? 'RESULT OK' : 'RESULT again lost query ' + location.href);
  } else if (step === 'new' && cards) {
    setTimeout(() => post('RESULT new visitor stayed on the old address'), 8000);
  }
} catch (e) { await post('RESULT ' + step + ' ' + (cards ? 'cards' : 'poke') + ' ' + e.stack); }
</script>
"""

if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    (web / 'seed.html').write_text(SEED)
    page = web / 'index.html'
    page.write_text(page.read_text().replace('</body>', PROBE + '</body>'))
    server = Server(root)
    port = server.port
    origins = f'http://cards.zifter.test:{port},http://poke.zifter.test:{port}'
    proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                          f'--user-data-dir={root / "profile"}', '--host-resolver-rules=MAP *.zifter.test 127.0.0.1',
                          f'--unsafely-treat-insecure-origin-as-secure={origins}', '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable',
                          f'http://cards.zifter.test:{port}/web/index.html?step=new&ref=x#h'])
    try:
        end, result = time.time() + 60, None
        while time.time() < end and not result:
            result = next((r for r in server.results if r.startswith('RESULT')), None)
            time.sleep(0.3)
    finally:
        stop_chrome(proc)
        server.httpd.shutdown()
    steps = [r for r in server.results if r.startswith('STEP')]
    assert result == 'RESULT OK', (result, steps)
    assert steps == ['STEP new OK', 'STEP move OK'], steps
print('PASS: Chrome — a new visitor goes to poke with the path, ?ref and #; a guest moves the collection (newer is not overwritten); '
      'after the move cards goes to poke right away')
