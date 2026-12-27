"""Species value: the median and its companions (Node) and the Dex and species screens in the real app (headless Chrome).

Node: the median, cards without a price, broken trends, outdated and undated prices, cards of two species, ranking and ties,
the user's copies, every order.
Chrome (a phone screen, offline): the value on Dex tiles, orders, filters keep the order, the species block above the cards,
the dearest card opens, display currency, no prices mode; no JS errors, no horizontal overflow at 320 px.

  python3 tools/test_species_value.py [--shots DIR] [--catalog FILE]  — screenshots in both themes; FILE — a saved /api/catalog
  response used for the screenshots instead of the fixture. Without Chrome only the Node part runs.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import base64, http.server, json, shutil, subprocess, sys, tempfile, threading, time, urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402
from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome  # noqa: E402

UNIT = r'''
const assert = require('node:assert/strict');
const now = Date.UTC(2026, 11, 27), at = days => 'CM ' + new Date(now - days * 864e5).toISOString();
let n = 0;
const card = (dex, cm_trend, more = {}) => ({ id: 'c' + n++, dex: String(dex), cm_trend, cm_avg30: cm_trend, prices_at: at(1), ...more });
const values = (cards, options) => speciesValues(cards, { usdEur: 0.5, now, ...options });

assert.equal(median([3, 1, 2]), 2); assert.equal(median([4, 1, 2, 3]), 2.5); assert.equal(median([7]), 7);

// The app's order of sources; strings and garbage are not prices.
assert.equal(steadyPrice({ cm_trend: 3, cm_avg30: 4, tcg_market: 100 }, 0.5), 3);
assert.equal(steadyPrice({ cm_trend: '', cm_avg30: 4, tcg_market: 100 }, 0.5), 4);
assert.equal(steadyPrice({ cm_trend: 0, tcg_market: 10 }, 0.5), 5);
assert.equal(steadyPrice({ cm_trend: 'x', cm_avg30: -1, cm_low: 2 }, 0.5), 0);
// Real catalog rows with a broken trend: TCGplayer agrees with the average; the trend spiked; only the lowest listing; nothing else.
assert.equal(steadyPrice({ cm_trend: 0.02, cm_avg30: 588.49, cm_low: 70, tcg_market: 1300 }, 0.5), 588.49);
assert.equal(steadyPrice({ cm_trend: 0.02, cm_avg30: 71.22, cm_low: 3.9, tcg_market: 5.92 }, 0.5), 2.96);
assert.equal(steadyPrice({ cm_trend: 0.02, cm_avg30: 109.56, cm_low: 13.99 }, 0.5), 13.99);
assert.equal(steadyPrice({ cm_trend: 0.02, cm_avg30: 5 }, 0.5), 0.02);
// A gap of exactly four times is still a market move.
assert.equal(steadyPrice({ cm_trend: 4, cm_avg30: 1, tcg_market: 2 }, 0.5), 4);

// One chase card moves the maximum, not the value; a card without a price is counted but not priced as zero.
let v = values([card(1, 1), card(1, 2), card(1, 5000), card(1, 0), card('', 99)]).get(1);
assert.deepEqual([v.median, v.top.eur, v.over, v.priced, v.total, v.old, v.rank], [2, 5000, 1, 3, 4, 0, 1]);
// The threshold is inclusive and follows the display currency.
assert.equal(values([card(1, 10), card(1, 9.99)]).get(1).over, 1);
assert.equal(values([card(1, 10), card(1, 9.99)], { threshold: 5 }).get(1).over, 2);
// A card of two species counts for both; a repeated number counts once.
v = values([card('1,2', 8), card('2,2', 2)]);
assert.deepEqual([v.get(1).median, v.get(2).median, v.get(2).total], [8, 5, 2]);

// Old prices are used and counted; far behind the newest one they are left out; undated prices stay.
v = values([card(1, 1), card(1, 3, { prices_at: at(60) }), card(1, 900, { prices_at: at(400) }), card(1, 5, { prices_at: '' })]).get(1);
assert.deepEqual([v.median, v.top.eur, v.priced, v.total, v.old], [3, 5, 3, 4, 2]);
// A device offline for a year: everything is old, nothing disappears.
v = values([card(1, 1, { prices_at: at(400) }), card(1, 3, { prices_at: at(430) })]).get(1);
assert.deepEqual([v.median, v.priced, v.old], [2, 2, 2]);

// No prices at all — the species is absent, not worth zero.
assert.equal(values([card(1, 0)]).size, 0); assert.equal(values([]).size, 0);

// Ranking: by median, then the dearest card, then the number.
v = values([card(5, 2), card(4, 2), card(3, 1), card(3, 3), card(2, 50), card(9, 0)]);
assert.deepEqual([...v.values()].map(x => [x.dex, x.rank]), [[2, 1], [3, 2], [4, 3], [5, 4]]);

// The user's copies by variant; copies without a price apart; removed rows are skipped.
const mine = ownedValues([{ dex: '1', qty: 2, variant: 'normal' }, { dex: '1,2', qty: 1, variant: 'holo' }, { dex: '2', qty: 0 }, { dex: '', qty: 1 }],
  row => row.variant === 'normal' ? 3 : 0);
assert.deepEqual([...mine], [[1, { eur: 6, copies: 3, unpriced: 1 }], [2, { eur: 0, copies: 1, unpriced: 1 }]]);

const dex = [1, 2, 3, 4, 5, 9].map(d => [d, 'n' + d, 1]), order = (sort, own) => sortSpecies(dex, sort, v, own).map(d => d[0]);
assert.deepEqual(order('number'), [1, 2, 3, 4, 5, 9]);
// Without a price — last in both directions.
assert.deepEqual(order('high'), [2, 3, 4, 5, 1, 9]);
assert.deepEqual(order('low'), [5, 4, 3, 2, 1, 9]);
assert.deepEqual(order('top'), [2, 3, 4, 5, 1, 9]);
assert.deepEqual(order('mine', new Map([[4, { eur: 1 }], [9, { eur: 7 }], [2, { eur: 0 }]])), [9, 4, 1, 2, 3, 5]);
assert.deepEqual(dex.map(d => d[0]), [1, 2, 3, 4, 5, 9], 'the list itself is not reordered');
console.log('PASS: species value — median, broken and old prices, two species, ranking, own copies, orders');
'''

# id, name, dex, trend, avg30, TCGplayer
CARDS = [('sv3pt5-1', 'Bulbasaur', '1', 0.1, 0.1, 0), ('base1-44', 'Bulbasaur', '1', 3, 3, 0), ('sv3pt5-166', 'Bulbasaur', '1', 40, 40, 0),
         ('sv3pt5-4', 'Charmander', '4', 0.2, 0.2, 0), ('sv3pt5-6', 'Charizard ex', '6', 12, 12, 0), ('base1-4', 'Charizard', '6', 400, 380, 0),
         ('ex1-6', 'Charizard', '6', 0.02, 90, 100), ('sv3pt5-7', 'Squirtle', '7', 0, 0, 0)]
DEX = [[1, 'Bulbasaur', 1], [4, 'Charmander', 1], [6, 'Charizard', 1], [7, 'Squirtle', 1]]

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
localStorage.setItem('introSeen', '1');
localStorage.setItem('theme', THEME);
const { idb, setMeta } = await import('./core.js');
await setMeta('lang', 'en');
const day = new Date().toISOString();
let catalog, dex = DEX, own = [['base1-4', 1], ['sv3pt5-4', 3], ['sv3pt5-7', 1]];
let sets = [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22'], ['base1', 'Base', 'Base', 'BS', 102, 102, '1999/01/09'], ['ex1', 'Ruby', 'EX', 'RS', 109, 109, '2003/07/01']];
if (REAL) {
  const data = await (await fetch('real.json')).json();
  catalog = data.catalog.map(r => { const o = Object.fromEntries(data.catalogCols.map((c, i) => [c, r[i]])); return { ...o, id: o.card_id }; });
  ({ dex, sets } = data);
  await setMeta('fx', data.fx);
  own = [['base1-4', 1], ['sv3pt5-6', 2], ['sv3pt5-4', 3], ['sv3pt5-25', 1]];
} else {
  await setMeta('fx', { base: 'EUR', rates: { USD: 2, PLN: 4 } });
  catalog = CARDS.map(([id, name, dex, cm_trend, cm_avg30, tcg_market]) => ({ id, card_id: id, set_id: id.split('-')[0], number: id.split('-')[1], name, dex,
    image: '', rarity: 'Common', supertype: 'Pokémon', dex_kind: '', cm_trend, cm_avg30, tcg_market, prices_at: 'CM ' + day }));
}
await idb.putMany('catalog', catalog);
await setMeta('dex', dex);
await setMeta('sets', sets);
const byId = new Map(catalog.map(c => [c.id, c]));
await idb.putMany('cards', own.map(([id, qty]) => { const c = byId.get(id); return { uid: 'u-' + id, card_id: id, name: c.name, set_id: c.set_id, set_name: '',
  number: c.number, dex: String(c.dex), variant: 'normal', condition: 'NM', in_binder: false, image: c.image, qty, updated_at: 1, added_at: 1, dirty: 0 }; }));
location.href = 'index.html';
</script>'''

HELPERS = r'''
window.__errors = [];
addEventListener('error', e => { if (e.message) __errors.push(e.message + ' @' + e.lineno); });
addEventListener('unhandledrejection', e => __errors.push('REJ ' + (e.reason?.stack || e.reason)));
window.$ = s => document.querySelector(s);
window.until = (f, ms = 10000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = async () => { let v; try { v = await f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 50); }; k(); });
window.sleep = ms => new Promise(r => setTimeout(r, ms));
window.tiles = () => [...document.querySelectorAll('#dlist .dx')].map(d => [Number(d.dataset.n), d.querySelector('.dx-value')?.innerText]);
window.sortBy = v => { $('#dexSort').value = v; $('#dexSort').dispatchEvent(new Event('change')); return tiles(); };
window.species = async n => { location.hash = 'dex-' + n; await until(() => $('#view').dataset.screen === 'scan' && $('#sq')?.value === String(n)); return $('.species-value')?.innerText; };
window.toDex = async () => { $('nav [data-tab=dex]').click(); await until(() => $('#dlist .dx')); };
window.prefs = async p => { const { stageSharedSettings } = await import('./net.js');
  await stageSharedSettings({ geminiKey: '', model: '', noPrices: false, currency: 'EUR', ...p }); window.dispatchEvent(new Event('fx-changed')); await sleep(500); };
'''


def browser(theme, shots, catalog=None):
    from browser_bench import CDP
    with tempfile.TemporaryDirectory(prefix='poke-species-') as tmp:
        tmp = Path(tmp)
        web = tmp / 'web'
        shutil.copytree(ROOT / 'web', web)
        (web / 'sw.js').write_text('')
        if catalog:
            shutil.copy(catalog, web / 'real.json')
        seed = SEED.replace('THEME', json.dumps(theme)).replace('REAL', json.dumps(bool(catalog)))
        (web / 'seed.html').write_text(seed.replace('CARDS', json.dumps(CARDS)).replace('DEX', json.dumps(DEX)))

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(web), **k)

            def log_message(self, *a):
                pass

        httpd = BrowserHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        prof = tmp / 'profile'
        proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', '--no-default-browser-check',
                              f'--user-data-dir={prof}', '--remote-debugging-port=0', 'about:blank'])
        try:
            active = prof / 'DevToolsActivePort'
            end = time.time() + 30
            while time.time() < end and not (active.exists() and active.read_text().count('\n') >= 1):
                time.sleep(0.1)
            dport = active.read_text().split('\n')[0].strip()
            pages = json.load(urllib.request.urlopen(f'http://127.0.0.1:{dport}/json', timeout=10))
            cdp = CDP(next(p for p in pages if p['type'] == 'page')['webSocketDebuggerUrl'])
            cdp.call('Page.enable')

            def width(px):
                cdp.call('Emulation.setDeviceMetricsOverride', width=px, height=844, deviceScaleFactor=2, mobile=True)
            width(390)
            cdp.call('Page.addScriptToEvaluateOnNewDocument', source=HELPERS)

            def ev(expr):
                r = cdp.call('Runtime.evaluate', expression=f'(async () => {{ {expr} }})()', returnByValue=True, awaitPromise=True)
                assert 'exceptionDetails' not in r, (expr, r.get('exceptionDetails'))
                return r['result'].get('value')

            def shot(name):
                time.sleep(2)
                (shots / f'{name}-{theme}.png').write_bytes(base64.b64decode(cdp.call('Page.captureScreenshot', format='png')['data']))

            cdp.call('Page.navigate', url=f'http://127.0.0.1:{httpd.server_address[1]}/seed.html')
            end = time.time() + 40
            while time.time() < end:
                try:
                    if ev("return !!document.querySelector('#homeSearch')"):
                        break
                except AssertionError:
                    pass
                time.sleep(0.1)
            if shots:
                ev("await toDex(); return true;")
                for sort in ('number', 'high', 'low'):
                    ev(f"sortBy('{sort}'); return true;")
                    shot(f'species-{sort}')
                ev("await species(6); return true;")
                shot('species-block')
                assert ev("return __errors") == []
                return

            # Everything from here on works without a network.
            cdp.call('Network.enable')
            cdp.call('Network.emulateNetworkConditions', offline=True, latency=0, downloadThroughput=0, uploadThroughput=0)
            ev("await toDex(); return true;")
            # The broken €0.02 trend of a Charizard is replaced: the median of 12, 400 and 50 (TCGplayer) is 50.
            assert ev("return tiles()") == [[1, '€3.00'], [4, '€0.20'], [6, '€50.00'], [7, 'No price']], ev("return tiles()")
            assert ev("return sortBy('high').map(x => x[0])") == [6, 1, 4, 7]
            assert ev("return sortBy('low').map(x => x[0])") == [4, 1, 6, 7]
            assert ev("return sortBy('top')") == [[6, '€400.00'], [1, '€40.00'], [4, '€0.20'], [7, 'No price']]
            assert ev("return sortBy('mine')") == [[6, '€400.00'], [4, '€0.60'], [1, '—'], [7, '—']]
            # A filter re-renders the screen and keeps the order.
            assert ev("sortBy('high'); $('[data-m=own]').click(); return [$('#dexSort').value, tiles().map(x => x[0])]") == ['high', [6, 4, 7]]
            ev("$('[data-m=all]').click(); return true;")

            # Tapping a tile opens the species with its value above the cards, without an expand step.
            ev("$('#dlist .dx').click(); await until(() => $('.species-value')); return true;")
            text = ev("return $('.species-value').innerText")
            for part in ('#0006 Charizard', '€50.00', 'No. 1 of 3 species', 'Charizard · BS 4', '€400.00', 'Cards from €10.00', '3 of 3', '1 copy'):
                assert part in text, (part, text)
            assert not ev("return !!$('.species-value details')")
            for px in (320, 390):
                width(px)
                assert ev("await sleep(100); return document.documentElement.scrollWidth <= innerWidth"), f'horizontal overflow at {px}px'
            ev("$('#speciesTop').click(); await until(() => $('#dlg').open); return true;")
            assert ev("return $('#dlg h3').innerText") == 'Charizard' and 'BS' in ev("return $('#cardSet').parentElement.innerText")
            ev("closeDlg(); return true;")
            assert ev("return await species(7) || ''") == '', 'no block for a species without a price'
            assert 'Missing' in ev("return await species(1)")
            # A text search is not a species.
            assert not ev("$('#sq').value = 'charizard'; $('#sq').dispatchEvent(new Event('input')); return !!$('.species-value')")

            # The display currency: amounts and a round threshold.
            ev("await prefs({ currency: 'PLN' }); return true;")
            text = ev("return await species(6)")
            assert 'PLN 200.00' in text.replace('\xa0', ' ') and 'PLN 50.00' in text.replace('\xa0', ' ') and '2 of 3' in text, text

            # "No prices": no values, no order by value, even if one was chosen.
            ev("await prefs({ noPrices: true }); return true;")
            assert ev("return await species(6) || ''") == ''
            ev("await toDex(); return true;")
            assert ev("return [!!$('#dexSort'), tiles().map(x => x[0]), !!$('.dx-value')]") == [False, [1, 4, 6, 7], False]
            assert ev("return __errors") == []
        finally:
            stop_chrome(proc)
            httpd.shutdown()


def main():
    subprocess.run(['node'], input=js('web/core.js', 'web/price-basis.js', 'web/species-value.js') + UNIT, text=True, check=True)
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    arg = lambda name: Path(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else None  # noqa: E731
    shots = arg('--shots')
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(2) as pool:
        for job in [pool.submit(browser, theme, shots, arg('--catalog')) for theme in ('light', 'dark')]:
            job.result()
    print('PASS: Chrome — Dex tiles and orders, the species block, the dearest card, currency, no prices; light and dark, offline')


if __name__ == '__main__':
    main()
