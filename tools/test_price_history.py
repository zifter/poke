"""Price history outside Apps Script: the Worker endpoint, the series calculations and the charts in the real app (headless Chrome).

Worker (Node): a public GET from R2 through the edge cache, writes only with the push token, the size limit, a dead file, limits.
Calculations (Node): one marketplace per line, three months, gaps, the collection value.
Chrome (a phone screen, a guest without a token): the chart in the card dialog without an expand step, the printing switch, the
collection value on the home page, IndexedDB offline, no prices mode, no JS errors or horizontal overflow at 320 px.

  python3 tools/test_price_history.py [--shots DIR]  — screenshots in both themes; without Chrome only the Node parts run.
"""
from pathlib import Path
import base64, http.server, json, shutil, subprocess, sys, tempfile, threading, time, urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome  # noqa: E402

WORKER = r'''
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const { default: worker } = await import(process.argv[2]);
const store = new Map(), cache = new Map(); let reads = 0, limited = 0;
globalThis.caches = { default: { match: async k => cache.get(k.url)?.clone(), put: async (k, r) => { cache.set(k.url, r); } } };
const env = { CATALOG_PUSH_TOKEN: 'secret', API_LIMIT: { limit: async () => { limited++; return { success: true }; } }, ASSETS: { fetch: async () => new Response('asset') },
  IMG: { get: async k => { reads++; const o = store.get(k); return o ? { body: o.text, httpEtag: '"e"', customMetadata: o.meta } : null; }, head: async () => null,
    put: async (k, body, o) => { const text = await new Response(body).text();
      if (createHash('sha256').update(text).digest('hex') !== o.sha256) throw Error('hash'); store.set(k, { text, meta: o.customMetadata }); } } };
const call = (path, init) => worker.fetch(new Request('https://poke.test/api/price-history/' + path, init), env, { waitUntil() {} });
const put = (set, text, { token = 'secret', length = text.length, hash = createHash('sha256').update(text).digest('hex') } = {}) => call(set, { method: 'PUT', body: text,
  headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'content-length': String(length), 'x-content-sha256': hash } });
const body = JSON.stringify({ set: 'me4', dates: ['2026-12-27'], cards: {} });
assert.equal((await call('me4')).status, 404);
for (const bad of ['', 'ME4', 'a/b', 'a'.repeat(17), 'me4.json']) assert.equal((await call(bad)).status, 404, bad);
assert.equal((await put('me4', body, { token: 'wrong' })).status, 403); assert.equal((await call('me4', { method: 'PUT', body })).status, 403);
assert.equal((await put('me4', body, { length: 3 << 20 })).status, 413); assert.equal((await put('me4', body, { hash: '0'.repeat(64) })).status, 422);
assert.equal((await call('me4', { method: 'POST' })).status, 405); assert.equal(store.size, 0);
assert.equal((await put('me4', body)).status, 200); assert.deepEqual([...store.keys()], ['price-history/me4.json']);
reads = 0;
for (let i = 0; i < 3; i++) { const r = await call('me4?x=' + i); assert.equal(r.status, 200); assert.equal(await r.text(), body); assert.equal(r.headers.get('cache-control'), 'public, max-age=3600'); }
assert.equal(reads, 1, 'visitors are served from the edge cache');
// The builder reads past the cache and outside the visitor limit; a wrong token gets neither.
const next = body.replace('2026-12-27', '2026-12-30'); await put('me4', next); limited = 0;
assert.equal(await (await call('me4', { headers: { authorization: 'Bearer secret' } })).text(), next); assert.equal(limited, 0);
assert.equal((await call('me4', { headers: { authorization: 'Bearer nope' } })).status, 403); assert.equal(limited, 1);
// A file not refreshed for three months holds only old points.
cache.clear(); store.get('price-history/me4.json').meta.fetched_at = String(Date.now() - 93 * 864e5); assert.equal((await call('me4')).status, 404);
delete env.CATALOG_PUSH_TOKEN; assert.equal((await put('me4', body)).status, 404); assert.equal((await call('me4', { headers: { authorization: 'Bearer undefined' } })).status, 403);
console.log('PASS: Worker — public cached GET, token-only writes, hash and size checks, set id format, a dead file');
'''

UNIT = r'''
import assert from 'node:assert/strict';
import { cardSeries, collectionSeries, chartPoints, validHistory } from './web/price-history.js';
const now = Date.UTC(2026, 11, 27, 12);
const data = { set: 's', dates: ['2026-09-01', '2026-12-21', '2026-12-24', '2026-12-27'], cards: {
  a: { c: [900, 100, 0, 300], r: [0, 500, 500, 500], t: [100, 100, 100, 100] }, usd: { t: [0, 1000, 2000, 1000] },
  stopped: { c: [0, 700, 0, 0], t: [0, 100, 200, 300] }, old: { c: [100, 0, 0, 0] } } };
const eur = (id, v, d = data) => cardSeries(d, id, v, 0.5, now).map(p => p.eur);
assert.deepEqual(cardSeries(data, 'a', 'normal', 0.5, now), [{ date: '2026-12-21', eur: 1 }, { date: '2026-12-27', eur: 3 }], 'three months, a gap is not a zero');
assert.deepEqual(eur('a', 'reverse'), [5, 5, 5]); assert.deepEqual(eur('usd', 'holo'), [5, 10, 5], 'dollars at the rate'); assert.deepEqual(eur('usd', 'reverse'), [5, 10, 5]);
assert.deepEqual(eur('stopped', 'normal'), [.5, 1, 1.5], 'one marketplace per line, a live one first');
for (const [id, v] of [['old', 'normal'], ['none', 'normal'], ['toString', 'normal'], ['a', 'reverse.pokeball']]) assert.deepEqual(eur(id, v), [], id);
assert.deepEqual(eur('a', 'normal', null), []);
for (const bad of [null, [], {}, { dates: ['x'], cards: {} }, { dates: ['2026-12-27'] }]) assert.equal(validHistory(bad), false);
// Gaps carry the previous price, days before the first point take the first one.
const later = { dates: ['2026-12-24', '2026-12-27'], cards: { b: { c: [0, 1000] } } };
const row = (set_id, card_id, qty, variant = 'normal') => ({ set_id, card_id, qty, variant });
assert.deepEqual(collectionSeries([row('s', 'a', 2), row('t', 'b', 1), row('s', 'old', 3), row('z', 'x', 1), row('s', 'a', 0), row('s', 'a', 1, 'reverse.x')], new Map([['s', data], ['t', later], ['z', null]]), 0.5, now),
  { points: [{ date: '2026-12-21', eur: 12 }, { date: '2026-12-27', eur: 16 }], missing: 5 });
assert.deepEqual(collectionSeries([], new Map()), { points: [], missing: 0 });
const at = chartPoints([{ date: '2026-12-01', eur: 1 }, { date: '2026-12-04', eur: 3 }, { date: '2026-12-31', eur: 2 }]);
assert.ok(at[1].x - at[0].x < (at[2].x - at[0].x) / 9, 'spaced by time'); assert.ok(at[1].y < at[2].y && at[2].y < at[0].y);
assert.equal(new Set(chartPoints([{ date: '2026-12-01', eur: 1 }, { date: '2026-12-04', eur: 1 }]).map(p => p.y)).size, 1, 'a flat line');
console.log('PASS: series — printing, marketplace, three months, gaps; collection value; chart geometry');
'''

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
localStorage.setItem('introSeen', '1'); localStorage.setItem('theme', new URLSearchParams(location.search).get('theme'));
const { idb, setMeta } = await import('./core.js');
await setMeta('lang', 'en'); await setMeta('guestCatalogAt', Date.now());
const card = (id, name, price) => ({ id, card_id: id, set_id: id.split('-')[0], number: id.split('-')[1], name, dex: '', image: '', rarity: 'Rare', supertype: '', dex_kind: '',
  cm_trend: price, cm_low: 1, tcg_market: 2, prices_at: 'CM 2026-12-27 / TCG 2026-12-27', price_source: 'Cardmarket / TCGplayer', finishes: 'normal|reverse|reverse.pokeball:3' });
await idb.putMany('catalog', [card('aa1-1', 'Alpha', 14), card('bb2-1', 'Beta', 5), card('cc3-1', 'Gamma', 5)]);
await setMeta('sets', [['aa1', 'First', 'S', 'AA', 9, 9, '2026/01/01'], ['bb2', 'Second', 'S', 'BB', 9, 9, '2025/01/01'], ['cc3', 'Third', 'S', 'CC', 9, 9, '2024/01/01']]);
await idb.putMany('cards', [['aa1-1', 2, 'Alpha'], ['bb2-1', 1, 'Beta']].map(([id, qty, name]) => ({ uid: 'u-' + id, card_id: id, name, set_id: id.split('-')[0], number: '1', dex: '', variant: 'normal', condition: 'NM', qty, added_at: 1, updated_at: 1, dirty: 0 })));
location.href = 'index.html';
</script>'''

HELPERS = r'''
window.__errors = [];
addEventListener('error', e => { if (e.message) __errors.push(e.message + ' @' + e.lineno); });
addEventListener('unhandledrejection', e => __errors.push('REJ ' + (e.reason?.stack || e.reason)));
window.$ = s => document.querySelector(s);
window.until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = async () => { let v; try { v = await f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 40); }; k(); });
window.openCard = async name => { [...document.querySelectorAll('#ownGallery [data-uid], #ownGallery button')].find(b => b.innerText.includes(name)).click(); await until(() => $('#dlg').open && $('#histBox')); };
window.pick = v => { const r = $(`[name=cardVariant][value="${v}"]`); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); return $('#histBox').innerText; };
window.wide = () => document.documentElement.scrollWidth > innerWidth || $('#dlg').scrollWidth > $('#dlg').clientWidth + 1;
'''


def chrome(shots):
    import datetime
    today = datetime.datetime.now(datetime.timezone.utc).date()
    dates = [(today - datetime.timedelta(days=d)).isoformat() for d in (100, 60, 30, 0)]
    files = {'aa1': {'set': 'aa1', 'dates': dates, 'cards': {'aa1-1': {'c': [99900, 1000, 1200, 1400], 'r': [0, 2000, 2000, 1000]}}}}
    hits, down = [], [False]

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=str(ROOT / 'web'), **k)

        def log_message(self, *a):
            pass

        def send(self, body, kind, status=200):
            self.send_response(status)
            self.send_header('Content-Type', kind)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            self.send(b'', 'text/plain', 204)

        def do_GET(self):
            path = self.path.split('?')[0]
            if path == '/seed':
                return self.send(SEED.encode(), 'text/html')
            if path == '/sw.js':
                return self.send(b'', 'text/javascript')
            if path.startswith('/api/price-history/'):
                name = path.rsplit('/', 1)[1]
                hits.append((name, self.headers.get('Authorization')))
                if down[0]:
                    return self.send(b'{}', 'application/json', 503)
                data = files.get(name)
                return self.send(json.dumps(data or {}).encode(), 'application/json', 200 if data else 404)
            if path.startswith('/api/'):
                return self.send(b'{}', 'application/json', 404)
            return super().do_GET()

    server = BrowserHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{server.server_address[1]}'
    with tempfile.TemporaryDirectory() as tmp:
        profile = Path(tmp) / 'p'
        proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', '--no-default-browser-check', f'--user-data-dir={profile}', '--remote-debugging-port=0', 'about:blank'])
        try:
            page = Page(profile)
            page.cdp('Page.addScriptToEvaluateOnNewDocument', source=HELPERS)
            ready = "!!document.querySelector('#valueHistory') && !document.querySelector('#valueHistory').hidden"
            for theme in ('light', 'dark'):
                page.cdp('Emulation.setDeviceMetricsOverride', width=390, height=1100, deviceScaleFactor=2, mobile=True)
                page.go(f'{base}/seed?theme={theme}', ready)
                if theme == 'light':
                    # Home: 2 copies of one card, the other set has no history; old points are not shown.
                    text = page.js("$('#valueHistory').innerText")
                    assert 'Collection value, 3 months' in text and '€28.00' in text and '+40%' in text, text
                    assert '€20.00 – €28.00' in text and 'Copies without price history: 1.' in text, text
                    page.js("until(() => performance.getEntriesByType('resource').filter(r => r.name.includes('price-history/')).length === 2)")
                    assert sorted(hits) == [('aa1', None), ('bb2', None)], hits
                    assert not page.js('wide()')
                if shots:
                    page.shot(Path(shots) / f'home-{theme}.png')
                page.js("openCard('Alpha')")
                page.js("until(() => $('#histBox svg'))")
                if theme == 'light':
                    text = page.js("$('#histBox').innerText")
                    assert '€14.00' in text and '+40% since' in text and '€10.00 – €14.00' in text, text
                    assert page.js("!$('#histBox').closest('details') && $('#histBox').getBoundingClientRect().height > 60"), 'visible without expanding'
                    # Reading a point: by touch and from the keyboard; leaving returns the last price.
                    page.js("(() => { const s = $('#histBox svg'), r = $('#histBox svg').getBoundingClientRect(); $('#histBox svg').dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + 2, clientY: r.top + 5 })); })()")
                    assert '€10.00' in page.js("$('#histBox .history-head').innerText")
                    page.js("$('#histBox svg').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))")
                    assert '€12.00' in page.js("$('#histBox .history-head').innerText")
                    page.js("$('#histBox svg').dispatchEvent(new PointerEvent('pointerleave'))")
                    assert '€14.00' in page.js("$('#histBox .history-head').innerText")
                    assert '-50%' in page.js("pick('reverse')").replace('−', '-')
                    assert 'regular and reverse printings only' in page.js("pick('reverse.pokeball')")
                    page.js("pick('normal')")
                    page.cdp('Emulation.setDeviceMetricsOverride', width=320, height=900, deviceScaleFactor=2, mobile=True)
                    assert not page.js('wide()'), '320 px'
                    page.cdp('Emulation.setDeviceMetricsOverride', width=390, height=1100, deviceScaleFactor=2, mobile=True)
                if shots:
                    page.js("$('#histBox').scrollIntoView({ block: 'center' })")
                    page.shot(Path(shots) / f'card-{theme}.png')
                if theme == 'light':
                    page.js("closeDlg()")
                    page.js("openCard('Beta')")
                    assert 'No history yet' in page.js("until(() => /history/i.test($('#histBox').innerText) && $('#histBox').innerText)")
                    # A reload with the endpoint down: saved files, no repeated requests for fresh ones.
                    before = len(hits)
                    down[0] = True
                    page.go(base + '/index.html', ready)
                    assert len(hits) == before, hits[before:]
                    # An outdated file with the server down is still shown and marked.
                    page.js("import('./core.js').then(async c => { const f = await c.getMeta('priceHistory:aa1'); const d = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10); f.at = 0; f.data.dates = [d(80), d(60), d(30), d(10)]; await c.setMeta('priceHistory:aa1', f); await c.setMeta('priceHistory:bb2', { at: 0, data: null }); })")
                    page.js("openCard('Alpha')")
                    page.js("until(() => /saved history/.test($('#histBox').innerText) && $('#histBox svg'))")
                    page.js("closeDlg()")
                    page.js("openCard('Beta')")
                    page.js("until(() => /no saved history/.test($('#histBox').innerText))")
                    # No prices: neither charts nor requests.
                    before = len(hits)
                    page.js("import('./net.js').then(n => n.stageSharedSettings({ noPrices: true }))")
                    page.go(base + '/index.html', "!!document.querySelector('#ownGallery')?.innerText.includes('Alpha')")
                    assert page.js("!$('#valueHistory')")
                    page.js("[...document.querySelectorAll('#ownGallery button')].find(b => b.innerText.includes('Alpha')).click(); until(() => $('#dlg').open)")
                    assert page.js("!$('#histBox')")
                    assert len(hits) == before, hits[before:]
                    down[0] = False
                    page.js("import('./net.js').then(n => n.stageSharedSettings({ noPrices: false }))")
                    page.js("import('./core.js').then(c => c.idb.del('meta', 'priceHistory:aa1'))")
                assert page.js('__errors') == [], page.js('__errors')
        finally:
            stop_chrome(proc)
            server.shutdown()
    print('PASS: Chrome — a guest sees the card chart and the collection value, printing switch, reading points, saved files, no prices, 320 px')


class Page:
    """The browser tab over the DevTools protocol."""

    def __init__(self, profile):
        from browser_bench import CDP
        active, end = profile / 'DevToolsActivePort', time.time() + 30
        while time.time() < end and not (active.exists() and active.read_text().count('\n') >= 1):
            time.sleep(0.1)
        pages = json.load(urllib.request.urlopen(f"http://127.0.0.1:{active.read_text().split()[0]}/json", timeout=10))
        self.cdp = CDP(next(p for p in pages if p['type'] == 'page')['webSocketDebuggerUrl']).call
        self.cdp('Page.enable')

    def js(self, expr):
        r = self.cdp('Runtime.evaluate', expression=expr, returnByValue=True, awaitPromise=True)
        assert 'exceptionDetails' not in r, (expr, r.get('exceptionDetails'))
        return r['result'].get('value')

    def go(self, url, ready):
        self.cdp('Page.navigate', url=url)
        end, error = time.time() + 20, None
        while time.time() < end:
            try:
                if self.js(ready):
                    return
            except AssertionError as e:  # the page is still changing
                error = e
            time.sleep(0.1)
        raise AssertionError((ready, error))

    def shot(self, path):
        time.sleep(1)
        path.write_bytes(base64.b64decode(self.cdp('Page.captureScreenshot', format='png')['data']))


def main():
    shots = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else None
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copytree(ROOT / 'worker', Path(tmp) / 'worker')
        (Path(tmp) / 'package.json').write_text('{"type":"module"}')
        (Path(tmp) / 'test.mjs').write_text(WORKER)
        subprocess.run(['node', 'test.mjs', './worker/index.js'], cwd=tmp, check=True)
    subprocess.run(['node', '--input-type=module'], input=UNIT, cwd=ROOT, text=True, check=True)
    if not Path(CHROME).exists():
        print('SKIP: no Chrome')
        return
    chrome(shots)


if __name__ == '__main__':
    main()
