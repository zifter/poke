"""Recently added: addition sessions from the activity log (Node) and the screen in the real app (headless Chrome).

Node: new cards apart from extra copies, the 4-hour gap, midnight, a mis-tap and a variant fix inside a session, rows older
than the log (added_at, no date), spreadsheet edits, sync entries, log chunks, a real addCards change shape.
Chrome (a phone screen, offline): the home tile, the overview, a session's cards, Back, adding a card updates the numbers,
no prices mode, nothing to show for an empty collection; no JS errors, no horizontal overflow at 320 px.

  python3 tools/test_additions.py [--shots DIR]  — screenshots in both themes; without Chrome only the Node part runs.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import base64, http.server, json, shutil, subprocess, sys, tempfile, threading, time, urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402
from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome  # noqa: E402

UNIT = r'''
const assert = require('node:assert/strict');
const H = 3600e3, T = Date.UTC(2026, 11, 20, 12);
let n = 0;
const st = (qty, variant = 'normal') => ({ qty, variant, condition: 'NM', in_binder: false });
const ch = (uid, card_id, from, to, variant) => ({ uid, card_id, name: card_id, set_id: 's', number: '1',
  before: from === null ? null : st(from, variant), after: st(to, variant) });
const ev = (at, action, changes, category = 'collection') => ({ id: 'e' + n++, group_id: 'g' + n, occurred_at: at, category, action, details: { changes } });
const row = (uid, card_id, qty, added_at, variant = 'normal') => ({ uid, card_id, name: card_id, set_id: 's', number: '1', qty, variant, added_at });
const brief = r => r.sessions.map(s => [s.copies, s.fresh, s.extra]);

// Nothing at all; an old collection without dates or a log is "earlier" and does not break anything.
assert.deepEqual(additionSessions([], []), { sessions: [], undated: 0, imported: 0 });
assert.deepEqual(additionSessions([], [row('a', 'A', 2, 0), row('b', 'B', 1, undefined), row('c', 'C', 1, '')]), { sessions: [], undated: 4, imported: 0 });

// New cards and extra copies: of an undated card, of a second copy in the same session, of another variant.
let r = additionSessions([ev(T, 'batch', [ch('b', 'B', null, 3), ch('a', 'A', 2, 3)]), ev(T + H, 'add', [ch('b2', 'B', null, 1, 'reverse')])],
  [row('a', 'A', 3, 0), row('b', 'B', 3, T), row('b2', 'B', 1, T + H, 'reverse')]);
assert.deepEqual(brief(r), [[5, 1, 4]]); assert.equal(r.undated, 2);
assert.deepEqual([r.sessions[0].start, r.sessions[0].end], [T, T + H]);
assert.deepEqual(r.sessions[0].items.map(i => [i.uid, i.variant, i.qty, i.fresh, i.extra]), [['b', 'normal', 3, 1, 2], ['b2', 'reverse', 1, 0, 1], ['a', 'normal', 1, 0, 1]]);

// The gap counts from the last addition: exactly 4 hours is one session (also over midnight), more is a new one. The log order does not matter.
r = additionSessions([ev(T + 16 * H + 1, 'add', [ch('a', 'A', 3, 4)]), ev(T + 12 * H, 'add', [ch('a', 'A', 2, 3)]),
  ev(T + 8 * H, 'add', [ch('a', 'A', 1, 2)]), ev(T + 4 * H - 1, 'add', [ch('a', 'A', null, 1)])], [row('a', 'A', 4, T)]);
assert.deepEqual(brief(r), [[1, 0, 1], [2, 0, 2], [1, 1, 0]]);
assert.deepEqual(r.sessions.map(s => s.start), [T + 16 * H + 1, T + 8 * H, T + 4 * H - 1]);

// Corrections: a mis-tap, an add taken back, a variant fix of an old card — not additions; a fix inside a purchase keeps it right.
const old = [row('a', 'A', 1, 0)];
assert.deepEqual(brief(additionSessions([ev(T, 'remove', [ch('a', 'A', 1, 0)]), ev(T + 9, 'add', [ch('a', 'A', 0, 1)])], old)), []);
assert.deepEqual(brief(additionSessions([ev(T, 'add', [ch('a', 'A', 1, 2)]), ev(T + 9, 'remove', [ch('a', 'A', 2, 1)])], old)), []);
assert.deepEqual(brief(additionSessions([ev(T, 'remove', [ch('a', 'A', 1, 0)]), ev(T + 9, 'add', [ch('r', 'A', null, 1, 'reverse')])], old)), []);
r = additionSessions([ev(T, 'add', [ch('b', 'B', null, 1)]), ev(T + 5, 'remove', [ch('b', 'B', 1, 0)]), ev(T + 9, 'add', [ch('r', 'B', null, 1, 'reverse')])], []);
assert.deepEqual(r.sessions[0].items.map(i => [i.variant, i.fresh]), [['reverse', 1]]);
// Selling a card later does not rewrite the history; bought again with none left — new again.
r = additionSessions([ev(T, 'add', [ch('b', 'B', null, 1)]), ev(T + 10 * H, 'remove', [ch('b', 'B', 1, 0)]), ev(T + 20 * H, 'add', [ch('b', 'B', 0, 1)])], [row('b', 'B', 1, T)]);
assert.deepEqual(brief(r), [[1, 1, 0], [1, 1, 0]]);

// A file import is not a purchase: no session of its own, it does not join or extend one, its cards count as owned afterwards; the undo too.
{
  const file = { ...ev(T + H, 'batch', [ch('i', 'I', null, 5), ch('b', 'B', 1, 3)]), group_id: 'import-collectr-0123456789abcdef-x' };
  const log = [ev(T, 'add', [ch('b', 'B', null, 1)]), file, ev(T + 6 * H, 'add', [ch('i', 'I', 5, 6), ch('n', 'N', null, 1)])];
  r = additionSessions(log, [row('i', 'I', 6, T), row('b', 'B', 3, T), row('n', 'N', 1, T)]);
  assert.deepEqual(brief(r), [[2, 1, 1], [1, 1, 0]]); assert.equal(r.imported, 7); assert.equal(r.undated, 0);
  r = additionSessions([...log, { ...ev(T + 7 * H, 'edit', [ch('i', 'I', 6, 1), ch('b', 'B', 3, 1)]), group_id: 'undo-' + file.group_id }], []);
  assert.deepEqual(brief(r), [[2, 1, 1], [1, 1, 0]]); assert.equal(r.imported, 0);
}

// Older than the log: the first quantity is dated by added_at; later logged copies stay apart.
r = additionSessions([ev(T + 50 * H, 'add', [ch('a', 'A', 2, 3)])], [row('a', 'A', 3, T), row('b', 'B', 1, T + H)]);
assert.deepEqual(brief(r), [[1, 0, 1], [3, 2, 1]]);

// Not additions: a sync entry repeating another device's change, a binder move, a sheet edit with an unknown previous quantity.
r = additionSessions([ev(T, 'complete', [ch('a', 'A', null, 5)], 'sync'), ev(T, 'binder', [ch('a', 'A', 1, 1)], 'binder'),
  ev(T, 'sheet', [ch('a', 'A', null, 1)]), { id: 'x', occurred_at: T, category: 'collection', action: 'add', details: {} }], [row('a', 'A', 1, 0)]);
assert.deepEqual(r, { sessions: [], undated: 1, imported: 0 });
// A single-cell sheet edit has the previous quantity and counts.
assert.deepEqual(brief(additionSessions([ev(T, 'sheet', [ch('a', 'A', 1, 3)])], [row('a', 'A', 3, 0)])), [[2, 0, 2]]);

// The app's own log records: 65 new cards are three chunks of one batch.
const rows = Array.from({ length: 65 }, (_, i) => row('u' + i, 'c' + i, 1, Date.now()));
r = additionSessions(activityEvents('collection', 'batch', { changes: collectionChanges([], rows) }, 'device'), rows);
assert.deepEqual(brief(r), [[65, 65, 0]]);
// The inputs are not changed.
const frozen = Object.freeze([Object.freeze(row('a', 'A', 1, T))]); additionSessions(Object.freeze([]), frozen);
console.log('PASS: addition sessions — new and extra copies, the gap, corrections, rows older than the log, sheet and sync entries, chunks');
'''

CARDS = [('sv3pt5-1', 'Bulbasaur'), ('sv3pt5-2', 'Ivysaur'), ('sv3pt5-3', 'Venusaur ex'), ('sv3pt5-4', 'Charmander'),
         ('sv3pt5-5', 'Charmeleon'), ('sv3pt5-6', 'Charizard ex'), ('sv3pt5-7', 'Squirtle'), ('sv3pt5-25', 'Pikachu'), ('base1-46', 'Charmander')]

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
localStorage.setItem('introSeen', '1');
localStorage.setItem('theme', THEME);
const { idb, setMeta, activityEvents, collectionChanges } = await import('./core.js');
await setMeta('lang', 'en');
await idb.putMany('catalog', CARDS.map(([id, name]) => ({ id, set_id: id.split('-')[0], number: id.split('-')[1], name, dex: '',
  image: 'https://images.pokemontcg.io/' + id.replace('-', '/') + '.png', rarity: 'Common', supertype: 'Pokémon', dex_kind: '', cm_trend: id === 'sv3pt5-7' ? 0 : 2 })));
await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22'], ['base1', 'Base', 'Base', 'BS', 102, 102, '1999/01/09']]);
const names = new Map(CARDS), cards = new Map(), log = [], H = 3600e3, now = Date.now();
const add = (at, items) => {
  const before = [...cards.values()];
  const rows = items.map(([id, qty]) => { const old = cards.get(id); return { uid: 'u-' + id, card_id: id, name: names.get(id), set_id: id.split('-')[0],
    set_name: '', number: id.split('-')[1], dex: '', variant: 'normal', condition: 'NM', in_binder: false, image: '', updated_at: 1, dirty: 0,
    added_at: at, ...old, qty: (old?.qty || 0) + qty }; });
  if (at) activityEvents('collection', 'batch', { changes: collectionChanges(before, rows) }, 'dev').forEach(e => log.push({ ...e, occurred_at: at, dirty: 0 }));
  rows.forEach(r => cards.set(r.card_id, r));
};
if (!EMPTY) {
  add(0, [['sv3pt5-4', 2]]);
  add(now - 72 * H, [['sv3pt5-1', 1], ['sv3pt5-4', 1]]);
  add(now - 30 * H, [['sv3pt5-2', 1]]);
  add(now - 3 * H, [['sv3pt5-3', 2], ['sv3pt5-5', 1], ['sv3pt5-1', 1]]);
  add(now - 2 * H, [['sv3pt5-6', 1], ['sv3pt5-7', 1]]);
}
await idb.putMany('cards', [...cards.values()]);
await idb.putMany('activity', log);
location.href = 'index.html';
</script>'''

HELPERS = r'''
window.__errors = [];
addEventListener('error', e => { if (e.message) __errors.push(e.message + ' @' + e.lineno); });
addEventListener('unhandledrejection', e => __errors.push('REJ ' + (e.reason?.stack || e.reason)));
window.$ = s => document.querySelector(s);
window.until = (f, ms = 10000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = async () => { let v; try { v = await f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 50); }; k(); });
window.sleep = ms => new Promise(r => setTimeout(r, ms));
window.summary = () => ({ total: $('.added-total').innerText, stats: [...document.querySelectorAll('.added-summary dd')].map(d => d.innerText),
  unpriced: $('.added-summary').innerText.includes('1 without a price'),
  thumbs: [...document.querySelectorAll('.added-thumbs')].map(l => [l.dataset.added, l.children.length]),
  lists: [...document.querySelectorAll('.list[data-added]')].map(l => [l.dataset.added, [...l.querySelectorAll('.li')].map(b => b.querySelector('b').innerText + ' ' + b.querySelector('.num').innerText.split('\n')[0])]),
  history: [...document.querySelectorAll('[data-session]')].map(b => b.querySelector('.num').innerText.split('\n')[0] + ' | ' + b.querySelector('.muted').innerText) });
'''


def browser(theme, shots, empty=False):
    from browser_bench import CDP
    with tempfile.TemporaryDirectory(prefix='poke-added-') as tmp:
        tmp = Path(tmp)
        web = tmp / 'web'
        shutil.copytree(ROOT / 'web', web)
        (web / 'sw.js').write_text('')
        (web / 'seed.html').write_text(SEED.replace('THEME', json.dumps(theme)).replace('EMPTY', json.dumps(empty)).replace('CARDS', json.dumps(CARDS)))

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
                if shots:
                    time.sleep(1.5)
                    (shots / f'{name}-{theme}.png').write_bytes(base64.b64decode(cdp.call('Page.captureScreenshot', format='png')['data']))

            cdp.call('Page.navigate', url=f'http://127.0.0.1:{httpd.server_address[1]}/seed.html')
            end = time.time() + 20
            while time.time() < end:
                try:
                    if ev("return !!document.querySelector('#homeSearch')"):
                        break
                except AssertionError:
                    pass
                time.sleep(0.1)
            if empty:
                assert not ev("return !!$('#addedTile')"), 'no tile for an empty collection'
                ev("location.hash = 'added'; await until(() => $('#view').dataset.screen === 'added'); return true;")
                assert 'Nothing added yet' in ev("return $('#view').innerText")
                assert ev("return __errors") == []
                return
            tile = ev("return $('#addedTile').innerText")
            assert 'Last addition' in tile and '+6 cards' in tile and 'new: 4, extra copies: 2' in tile, tile
            shot('added-home')
            # Everything from here on works without a network.
            if not shots:
                cdp.call('Network.enable')
                cdp.call('Network.emulateNetworkConditions', offline=True, latency=0, downloadThroughput=0, uploadThroughput=0)
            ev("$('#addedTile').click(); await until(() => $('.added-total')); return true;")
            s = ev("return summary()")
            assert s['total'] == '+6 cards' and s['stats'][:2] == ['4', '2'] and '10' in s['stats'][2] and s['unpriced'], s
            assert s['thumbs'] == [['fresh', 4], ['extra', 2]] and s['lists'] == [], s
            assert s['history'] == ['+6 | new: 4, extra copies: 2', '+1 | new: 1, extra copies: 0', '+2 | new: 1, extra copies: 1'], s
            assert 'date unknown: 2' in ev("return $('#view').innerText")
            shot('added-overview')
            for px in (320, 390):
                width(px)
                assert ev("await sleep(100); return document.documentElement.scrollWidth <= innerWidth"), f'horizontal overflow at {px}px'

            # A session from the history: its own cards; Back (the button and the system one) returns to the overview, then home.
            ev("document.querySelectorAll('[data-session]')[2].click(); await until(() => $('.list[data-added]')); return true;")
            s = ev("return summary()")
            assert s['total'] == '+2 cards' and s['lists'] == [['fresh', ['Bulbasaur 1×']], ['extra', ['Charmander 1×']]] and s['history'] == [], s
            ev("$('#addedBack').click(); await until(() => $('[data-session]')); document.querySelector('[data-session]').click(); await until(() => $('.list[data-added]')); return true;")
            assert ev("return summary().lists") == [['fresh', ['Venusaur ex 1×', 'Charmeleon 1×', 'Charizard ex 1×', 'Squirtle 1×']],
                                                    ['extra', ['Venusaur ex 1×', 'Bulbasaur 1×']]]
            # The rows are full-width list rows, not default browser buttons.
            assert ev("const r = $('.list[data-added] .li'), l = r.parentElement; return r.offsetWidth >= l.clientWidth - 30 && getComputedStyle(r).borderTopWidth === '0px'")
            shot('added-session')
            ev("await sleep(300); history.back(); await until(() => $('[data-session]')); return true;")

            # A card opens from a thumbnail; one more copy goes into the current addition at once.
            ev("""document.querySelector('.added-thumbs button').click(); await until(() => $('#dlg').open && $('#bAdd'));
              $('#bAdd').click(); await until(() => $('#binderSheet')?.open || $('.added-total').innerText === '+7 cards');
              if ($('#binderSheet')?.open) $('#binderSheet [data-sheet-add]').click();
              await until(() => $('.added-total').innerText === '+7 cards'); closeDlg(); return true;""")
            assert ev("return summary().stats.slice(0, 2)") == ['4', '3']
            ev("await sleep(300); history.back(); await until(() => $('#addedTile')); return true;")
            assert '+7 cards' in ev("return $('#addedTile').innerText")
            # "No prices": no value anywhere on the screen.
            ev("""const { stageSharedSettings } = await import('./net.js');
              await stageSharedSettings({ geminiKey: '', model: '', noPrices: true, currency: 'EUR' });
              window.dispatchEvent(new Event('fx-changed')); await sleep(500);
              $('#addedTile').click(); await until(() => $('.added-total')); return true;""")
            assert '€' not in ev("return $('#view').innerText"), 'prices are hidden in the "no prices" mode'
            assert ev("return __errors") == []
        finally:
            stop_chrome(proc)
            httpd.shutdown()


def main():
    subprocess.run(['node'], input=js('web/core.js', 'web/finishes.js', 'web/import.js', 'web/additions.js') + UNIT, text=True, check=True)
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    shots = Path(sys.argv[sys.argv.index('--shots') + 1]) if '--shots' in sys.argv else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(3) as pool:
        for job in [pool.submit(browser, 'light', shots), pool.submit(browser, 'dark', shots), pool.submit(browser, 'light', None, True)]:
            job.result()
    print('PASS: Chrome — the home tile, the overview, session cards, Back, a card added on the spot, no prices, an empty collection; light and dark, offline')


if __name__ == '__main__':
    main()
