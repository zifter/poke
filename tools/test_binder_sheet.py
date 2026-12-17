"""The "Where to put it?" binder sheet and the owned marks in the real app (headless Chrome over CDP, a phone screen).

Seeds a catalog, a set binder (MEW), a Pokédex binder (Gen 1–2), a free binder and the white binder, then checks:
- manual add from the card dialog: the sheet opens, the set binder of the card's set is suggested, first and
  preselected, then the other places, then "Without binder"; a tap on a place only selects it (nothing is added),
  "Add" on the right of the bottom bar commits the selected place, Cancel on the left adds nothing; a card without a
  set binder gets its free Pokédex pocket preselected;
- a list scan of several cards: one sheet for the batch, "As suggested" preselected with the per-card breakdown (set
  binder, Pokédex pocket, white binder, without binder, "already in a binder"); "Choose for each card" shows a picker
  per card and "Add" commits the pickers; the rows land where chosen in IndexedDB with the unsent mark;
- owned marks: search results, the set view, the Pokédex, the card dialog and the binder viewer mark owned cards
  (a check badge with the count) apart from missing ones; in the light and the dark theme; no JS errors.

  python3 tools/test_binder_sheet.py [--shots DIR]  — screenshots of each state in both themes; without Chrome the test is skipped.
"""
from pathlib import Path
import base64, hashlib, http.server, json, re, shutil, sys, tempfile, threading, time, urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome  # noqa: E402

dex = [json.loads(m) for m in re.findall(r'^\[\d+, "[^"]*", \d+\]', (ROOT / 'src/DexData.js').read_text(), re.M)]
IMG_CACHE = Path.home() / '.cache/pokemon-collection/img'
PHONE = {'width': 390, 'height': 844, 'deviceScaleFactor': 2, 'mobile': True}
UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

CARDS = [
    ('sv3pt5-1', 'Bulbasaur', '1'), ('sv3pt5-2', 'Ivysaur', '2'), ('sv3pt5-3', 'Venusaur ex', '3'), ('sv3pt5-4', 'Charmander', '4'),
    ('sv3pt5-5', 'Charmeleon', '5'), ('sv3pt5-6', 'Charizard ex', '6'), ('sv3pt5-7', 'Squirtle', '7'), ('sv3pt5-25', 'Pikachu', '25'),
    ('sv3pt5-26', 'Raichu', '26'), ('base1-46', 'Charmander', '4'), ('base1-58', 'Pikachu', '25'), ('neo1-1', 'Chikorita', '152'),
    ('base1-98', 'Fire Energy', ''), ('base1-97', 'Fighting Energy', ''), ('sve-6', 'Basic Fighting Energy', ''),
]

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  localStorage.setItem('introSeen', '1');
  if (THEME !== 'auto') localStorage.setItem('theme', THEME);
  const { idb, setMeta, WHITE_BINDER_UID } = await import('./core.js');
  await idb.putMany('catalog', CARDS.map(([id, name, d]) => ({ id, set_id: id.split('-')[0], number: id.split('-')[1], name, dex: d,
    image: IMAGES[id] || '', rarity: 'Common', supertype: d ? 'Pokémon' : 'Energy', dex_kind: d ? '' : 'basicEnergy', cm_trend: 0.5 })));
  await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22'], ['base1', 'Base', 'Base', 'BS', 102, 102, '1999/01/09'],
    ['neo1', 'Neo Genesis', 'Neo', 'N1', 111, 111, '2000/12/16'], ['sve', 'Scarlet & Violet Energies', 'Scarlet & Violet', 'SVE', 24, 24, '2023/03/31']]);
  await setMeta('dex', DEX);
  const binder = (uid, name, color, kind, extra = {}) => ({ uid, binder_id: uid, name, color, kind, dex_from: 0, dex_to: 0, gen_new_page: false,
    set_id: '', pages: 40, sort: 0, deleted: false, updated_at: 1, dirty: 0, ...extra });
  await idb.putMany('binders', [binder('b-mew', '151 master', '#b72428', 'set', { set_id: 'sv3pt5', sort: 1 }),
    binder('b-g12', 'Gen 1–2', '#e3b505', 'dex', { dex_from: 1, dex_to: 251, gen_new_page: true, sort: 2 }),
    binder('b-fav', 'Favorites', '#2f6db5', 'free', { sort: 3 }),
    binder(WHITE_BINDER_UID, 'Energy & Trainers', '#ffffff', 'free', { sort: 4 })]);
  const row = (uid, card_id, name, d, extra = {}) => ({ uid, card_id, name, set_id: card_id.split('-')[0], number: card_id.split('-')[1], dex: d, qty: 1,
    variant: 'normal', condition: 'NM', in_binder: false, image: IMAGES[card_id] || '', updated_at: 1, synced_at: 1, dirty: 0, added_at: 1, ...extra });
  await idb.putMany('cards', [row('u-pika', 'sv3pt5-25', 'Pikachu', '25', { qty: 2, binder_id: 'b-mew' }),
    row('u-char', 'sv3pt5-4', 'Charmander', '4', { in_binder: true }), row('u-chiko', 'neo1-1', 'Chikorita', '152'),
    row('u-ivy', 'sv3pt5-2', 'Ivysaur', '2', { binder_id: 'b-mew' }), row('u-zard', 'sv3pt5-6', 'Charizard ex', '6', { binder_id: 'b-mew' }),
    row('u-fight', 'base1-97', 'Fighting Energy', '', { binder_id: WHITE_BINDER_UID })]);
  location.href = 'index.html';
} catch (e) { rep('SEEDERR ' + (e.stack || e)); }
</script>'''

HELPERS = r'''
window.__errors = [];
addEventListener('error', e => __errors.push('ERR ' + e.message + ' @' + e.filename + ':' + e.lineno));
addEventListener('unhandledrejection', e => __errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
window.$ = s => document.querySelector(s);
window.until = (f, ms = 10000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = async () => { let v; try { v = await f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 80); }; k(); });
window.sleep = ms => new Promise(r => setTimeout(r, ms));
window.db = store => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const t = r.result.transaction(store); t.objectStore(store).getAll().onsuccess = e => { ok(e.target.result); r.result.close(); }; }; });
window.sheetOptions = () => [...document.querySelectorAll('#binderSheet .sheet-opt')].map(b => ({ name: b.querySelector('b').innerText, note: b.querySelector('.small').innerText, suggested: b.classList.contains('suggested'), selected: b.getAttribute('aria-checked') === 'true' }));
window.sheetBar = () => [...document.querySelectorAll('#binderSheet .sheet-bar .btn')].map(b => [b.innerText, b.classList.contains('primary'), Math.round(b.getBoundingClientRect().left)]);
window.openCard = async (q, name = '') => {
  $('nav [data-tab=home]').click();
  await until(() => $('#homeQuery'));
  // Leaving another tab drops the Back placeholder with an async history.back(): let it land before a dialog opens.
  await sleep(300);
  $('#homeQuery').value = q; $('#homeQuery').dispatchEvent(new Event('input'));
  // With a name: wait for that card, so that the results of the previous query are not clicked.
  const tile = await until(() => [...document.querySelectorAll('#sres .tile')].find(el => el.innerText.includes(name)));
  tile.click();
  await until(() => $('#dlg').open && $('#bAdd'));
};
'''


def main():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    shots = Path(sys.argv[sys.argv.index('--shots') + 1]) if '--shots' in sys.argv else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    from browser_bench import CDP
    with tempfile.TemporaryDirectory(prefix='poke-sheet-') as tmp:
        tmp = Path(tmp)
        web = tmp / 'web'
        shutil.copytree(ROOT / 'web', web)
        (web / 'sw.js').write_text('')
        # Card images from the recognition cache when present (only for the screenshots; the checks do not need them).
        images = {}
        (web / 'test-img').mkdir()
        for cid, _, _ in CARDS:
            url = f"https://images.pokemontcg.io/{cid.replace('-', '/')}.png"
            src = IMG_CACHE / (hashlib.sha1(url.encode()).hexdigest() + '.png')
            if src.exists():
                shutil.copy(src, web / 'test-img' / f'{cid}.png')
                images[cid] = f'test-img/{cid}.png'
        seed = SEED.replace('DEX', json.dumps(dex)).replace('CARDS', json.dumps(CARDS)).replace('IMAGES', json.dumps(images))

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(web), **k)

            def do_POST(self):
                self.rfile.read(int(self.headers['Content-Length']))
                self.send_response(200); self.end_headers()

            def log_message(self, *a):
                pass

        httpd = BrowserHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        port = httpd.server_address[1]
        results, had_images = {}, bool(images)
        for theme in ('light', 'dark'):
            (web / 'seed.html').write_text(seed.replace('THEME', json.dumps(theme)))
            prof = tmp / f'profile-{theme}'
            proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', '--no-default-browser-check', '--enable-unsafe-swiftshader',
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
                cdp.call('Emulation.setDeviceMetricsOverride', **PHONE)
                cdp.call('Emulation.setTouchEmulationEnabled', enabled=True, maxTouchPoints=5)
                cdp.call('Emulation.setUserAgentOverride', userAgent=UA, acceptLanguage='en-US')
                cdp.call('Emulation.setEmulatedMedia', features=[{'name': 'prefers-color-scheme', 'value': theme}])
                cdp.call('Page.addScriptToEvaluateOnNewDocument', source=HELPERS)

                def ev(expr):
                    r = cdp.call('Runtime.evaluate', expression=f'(async () => {{ {expr} }})()', returnByValue=True, awaitPromise=True)
                    assert 'exceptionDetails' not in r, (expr, r.get('exceptionDetails'))
                    return r['result'].get('value')

                def shot(name):
                    if not shots:
                        return
                    time.sleep(0.4)
                    data = cdp.call('Page.captureScreenshot', format='png')['data']
                    (shots / f'{name}-{theme}.png').write_bytes(base64.b64decode(data))

                cdp.call('Page.navigate', url=f'http://127.0.0.1:{port}/seed.html')
                end = time.time() + 20
                while time.time() < end:
                    try:
                        if ev("return !!document.querySelector('#homeSearch') && location.pathname.endsWith('index.html')"):
                            break
                    except AssertionError:
                        pass
                    time.sleep(0.2)
                ev("const { useLang } = await import('./i18n.js'); return true;")
                out = {}
                # The interface in English: the settings switch is covered by test_i18n; here the language is set directly.
                ev("const core = await import('./core.js'); await core.setMeta('lang', 'en'); localStorage.setItem('lang', 'en'); location.reload(); return true;")
                time.sleep(0.5)
                ev("await until(() => document.querySelector('#homeSearch')); return true;")
                out['lang'] = ev("return document.documentElement.lang")

                # 1. Manual add: the set binder of the card's set is suggested; one tap adds there.
                ev("await openCard('MEW 1'); return true;")
                out['pillMissing'] = ev("return $('#dlgBody .own-pill').className + '|' + $('#dlgBody .own-pill').innerText")
                out['legacyCheckbox'] = ev("return !!$('#fBinder')")
                ev("$('#bAdd').click(); await until(() => $('#binderSheet')?.open); return true;")
                out['manualTitle'] = ev("return $('#binderSheet h3').innerText + ' | ' + $('#binderSheet .sheet-sub').innerText")
                out['manualOptions'] = ev("return sheetOptions()")
                out['manualFocus'] = ev("return document.activeElement.classList.contains('suggested') && document.activeElement.classList.contains('selected')")
                out['manualBar'] = ev("return sheetBar()")
                shot('sheet-manual')
                # A tap on another place only selects it; nothing is added and the sheet stays open.
                ev("[...document.querySelectorAll('#binderSheet .sheet-opt')][2].click(); await sleep(300); return true;")
                out['tapSelects'] = ev("return { open: $('#binderSheet').open, rows: (await db('cards')).filter(r => r.card_id === 'sv3pt5-1').length, selected: sheetOptions().map(o => o.selected) }")
                shot('sheet-manual-picked')
                ev("$('#binderSheet .sheet-opt.suggested').click(); $('#binderSheet [data-sheet-add]').click(); await until(async () => (await db('cards')).some(r => r.card_id === 'sv3pt5-1')); return true;")
                ev("await until(() => /added/.test($('#toast').innerText)); return true;")
                out['manualToast'] = ev("return $('#toast').innerText")
                out['bulba'] = ev("const r = (await db('cards')).find(r => r.card_id === 'sv3pt5-1'); return { binder_id: r.binder_id, in_binder: r.in_binder, dirty: r.dirty, qty: r.qty }")
                out['pillOwned'] = ev("await until(() => $('#dlgBody .own-pill:not(.none)')); return $('#dlgBody .own-pill').innerText")
                shot('owned-card')
                ev("closeDlg(); return true;")

                # 2. A card without a set binder: its free Pokédex pocket is suggested.
                ev("await openCard('N1 1'); $('#bAdd').click(); await until(() => $('#binderSheet')?.open); return true;")
                out['dexOptions'] = ev("return sheetOptions()")
                ev("$('#binderSheet [data-sheet-add]').click(); await until(async () => (await db('cards')).find(r => r.uid === 'u-chiko' && r.qty === 2)); return true;")
                out['chiko'] = ev("const r = (await db('cards')).find(r => r.uid === 'u-chiko'); return { in_binder: r.in_binder, binder_id: r.binder_id || '' }")
                ev("closeDlg(); return true;")

                # 3. Cancel adds nothing.
                ev("await openCard('MEW 7'); $('#bAdd').click(); await until(() => $('#binderSheet')?.open); $('#binderSheet [data-sheet-cancel]').click(); await sleep(300); return true;")
                out['cancelled'] = ev("return { rows: (await db('cards')).filter(r => r.card_id === 'sv3pt5-7').length, sheet: $('#binderSheet').open, dlg: $('#dlg').open }")
                ev("closeDlg(); return true;")

                # 4. A scan of several cards (the list scan; the photo scan uses the same review and the same "Add checked").
                ev("""$('nav [data-tab=scan]').click(); await until(() => $('[data-mode=bulk]'));
                  $('[data-mode=bulk]').click(); await until(() => $('#bulkText'));
                  $('#bulkText').value = 'MEW 7\\nMEW 25\\nBS 58\\nBS 46\\nBS 98'; $('#bulkText').dispatchEvent(new Event('input'));
                  $('#bulkGo').click(); await until(() => document.querySelectorAll('.rv[data-i]').length === 5); return true;""")
                out['reviewOwned'] = ev("return [...document.querySelectorAll('.rv[data-i]')].map(r => [r.classList.contains('owned'), !!r.querySelector('.own-badge'), r.querySelector('.own-pill')?.innerText || ''])")
                shot('scan-review')
                ev("$('#rvAdd').click(); await until(() => $('#binderSheet')?.open); return true;")
                out['batchTitle'] = ev("return $('#binderSheet h3').innerText")
                out['batchOptions'] = ev("return sheetOptions()")
                out['batchBar'] = ev("return sheetBar()")
                out['eachHidden'] = ev("return $('#binderSheet .sheet-each-list').hidden")
                shot('sheet-scan')
                ev("$('#binderSheet [data-opt=each]').click(); await sleep(200); return true;")
                out['eachShown'] = ev("return !$('#binderSheet .sheet-each-list').hidden && $('#binderSheet').open")
                out['eachRows'] = ev("return [...document.querySelectorAll('#binderSheet [data-each]')].map(s => s.selectedOptions[0].textContent)")
                # Per card: Squirtle goes to Favorites instead of the suggested set binder; the rest keep their suggestion.
                ev("const s = $('#binderSheet [data-each]'); s.value = 'b-fav'; s.dispatchEvent(new Event('change')); return true;")
                shot('sheet-scan-each')
                ev("$('#binderSheet [data-sheet-add]').click(); await until(() => /Added: 5/.test($('#toast').innerText)); return true;")
                out['batch'] = ev("""const rows = await db('cards'); const by = id => rows.find(r => r.card_id === id);
                  return Object.fromEntries(['sv3pt5-7', 'sv3pt5-25', 'base1-58', 'base1-46', 'base1-98'].map(id => [id, { qty: by(id).qty, binder_id: by(id).binder_id || '', in_binder: !!by(id).in_binder, dirty: by(id).dirty }]))""")

                # 6. The owner's case: a second Fighting Energy while the white-binder entry is taken. Every binder is
                # listed (the sheet scrolls, nothing to expand); the taken entry takes it as an extra copy behind the first.
                ev("await openCard('SVE 6', 'Basic Fighting Energy'); $('#bAdd').click(); await until(() => $('#binderSheet')?.open); return true;")
                out['energyOptions'] = ev("return sheetOptions()")
                if shots:
                    cdp.call('Emulation.setDeviceMetricsOverride', **{**PHONE, 'width': 576, 'height': 1000})
                    shot('sheet-all-binders-576')
                ev("[...document.querySelectorAll('#binderSheet .sheet-opt')].find(o => o.innerText.includes('Energy & Trainers')).click(); await sleep(150); return true;")
                shot('sheet-extra-copy-576')
                if shots:
                    cdp.call('Emulation.setDeviceMetricsOverride', **PHONE)
                ev("$('#binderSheet [data-sheet-add]').click(); await until(async () => (await db('cards')).some(r => r.card_id === 'sve-6')); await until(() => /added/.test($('#toast').innerText)); return true;")
                out['energy'] = ev("""const rows = await db('cards'); const r = rows.find(r => r.card_id === 'sve-6'), f = rows.find(r => r.uid === 'u-fight');
                  const m = await import('./binders.js'), core = await import('./core.js');
                  const slot = m.binderSlots(core.S.binders.find(b => b.uid === core.WHITE_BINDER_UID)).find(s => s?.row.uid === 'u-fight');
                  return { binder_id: r.binder_id, in_binder: r.in_binder, dirty: r.dirty, first: f.binder_id, behind: slot.extras.map(x => x.card_id), qty: m.slotQty(slot),
                    label: m.locateLabel(m.locate(core.S.cards.find(x => x.card_id === 'sve-6'))) }""")
                ev("closeDlg(); return true;")
                # 7. A taken Pokédex pocket: an extra copy behind it, the card in the pocket stays; the card dialog shows it.
                ev("await openCard('BS 46', 'Charmander'); $('#bAdd').click(); await until(() => $('#binderSheet')?.open); return true;")
                out['extraOptions'] = ev("return sheetOptions()")
                if shots:
                    cdp.call('Emulation.setDeviceMetricsOverride', **{**PHONE, 'width': 576, 'height': 1000})
                    ev("[...document.querySelectorAll('#binderSheet .sheet-opt')].find(o => o.innerText.includes('extra copy')).click(); return true;")
                    shot('sheet-dex-extra-576')
                    cdp.call('Emulation.setDeviceMetricsOverride', **PHONE)
                ev("[...document.querySelectorAll('#binderSheet .sheet-opt')].find(o => o.innerText.includes('extra copy')).click(); $('#binderSheet [data-sheet-add]').click(); await until(async () => (await db('cards')).find(r => r.card_id === 'base1-46')?.qty === 2); return true;")
                out['extra'] = ev("""const rows = await db('cards'); const r = rows.find(r => r.card_id === 'base1-46'), c = rows.find(r => r.uid === 'u-char');
                  const m = await import('./binders.js'), core = await import('./core.js');
                  const slot = m.binderSlots(core.S.binders.find(b => b.uid === 'b-g12')).find(s => s?.dex === 4);
                  await until(() => $(`[data-binder-row="${r.uid}"]`));
                  return { binder_id: r.binder_id, in_binder: r.in_binder, char: c.in_binder, front: slot.row.uid, behind: slot.extras.map(x => x.uid === r.uid), qty: m.slotQty(slot),
                    select: $(`[data-binder-row="${r.uid}"]`).selectedOptions[0].textContent }""")
                ev("closeDlg(); return true;")

                # 5. Owned marks: search, set view, Pokédex, binder viewer.
                ev("$('nav [data-tab=home]').click(); await until(() => $('#homeQuery')); $('#homeQuery').value = 'MEW'; $('#homeQuery').dispatchEvent(new Event('input')); await until(() => $('#sres .tile')); window.scrollTo(0, $('#sres').getBoundingClientRect().top + scrollY - 60); return true;")
                out['search'] = ev("return [...document.querySelectorAll('#sres .tile')].map(el => [el.querySelector('.t').innerText, el.classList.contains('owned'), el.querySelector('.own-badge')?.textContent || ''])")
                shot('owned-search')
                ev("$('nav [data-tab=home]').click(); await until(() => $('#setsTile')); $('#setsTile').click(); await until(() => document.querySelector('.setrow[data-set=\"sv3pt5\"]')); return true;")
                ev("document.querySelector('.setrow[data-set=\"sv3pt5\"]').click(); await until(() => $('#sgrid .tile')); window.scrollTo(0, $('#sgrid').getBoundingClientRect().top + scrollY - 120); return true;")
                out['set'] = ev("return { owned: document.querySelectorAll('#sgrid .tile.owned .own-badge').length, missing: document.querySelectorAll('#sgrid .tile.missing').length, missingBadges: document.querySelectorAll('#sgrid .tile.missing .own-badge').length }")
                shot('owned-set')
                ev("$('nav [data-tab=dex]').click(); await until(() => $('.dx')); return true;")
                out['dex'] = ev("const own = $('.dx.own'); return { owned: document.querySelectorAll('.dx.own').length, mark: getComputedStyle(own, '::after').content }")
                shot('owned-dex')
                ev("$('nav [data-tab=binders]').click(); await until(() => $('[data-open-binder=\"b-mew\"]')); $('[data-open-binder=\"b-mew\"]').click(); await until(() => $('#binderView')?.open && ($('#bvStage canvas') || $('#bvStage .flat-spread'))); await sleep(1500); return true;")
                out['binderMode'] = ev("return $('#bvStage canvas') ? '3d' : 'flat'")
                if out['binderMode'] == 'flat':
                    out['binder'] = ev("return { owned: document.querySelectorAll('.pocket.owned .own-badge').length, qty: [...document.querySelectorAll('.pocket.owned .own-badge')].map(b => b.textContent), want: document.querySelectorAll('.pocket.want').length }")
                shot('owned-binder')
                ev("$('#bvClose').click(); return true;")
                out['errors'] = ev("return __errors")
                results[theme] = out
            finally:
                stop_chrome(proc)
        httpd.shutdown()

    for theme, r in results.items():
        assert r['lang'] == 'en', r['lang']
        assert not r['errors'], (theme, r['errors'])
        assert r['pillMissing'] == 'own-pill none|Missing', r['pillMissing']
        assert not r['legacyCheckbox'], 'with binders the checkbox gives way to the sheet'
        assert r['manualTitle'] == 'Where to put it? | Bulbasaur · MEW 1/165', r['manualTitle']
        names = [o['name'] for o in r['manualOptions']]
        assert names == ['151 master', 'Gen 1–2', 'Favorites', 'Energy & Trainers', 'Without binder'], names
        assert [o['suggested'] for o in r['manualOptions']] == [True, False, False, False, False], r['manualOptions']
        assert [o['selected'] for o in r['manualOptions']] == [True, False, False, False, False], 'the suggestion is preselected'
        bar = r['manualBar']
        assert [(n, p) for n, p, _ in bar] == [('Cancel', False), ('Add', True)] and bar[0][2] < bar[1][2], bar
        assert r['tapSelects'] == {'open': True, 'rows': 0, 'selected': [False, False, True, False, False]}, r['tapSelects']
        assert r['manualOptions'][0]['note'].startswith('Suggested · Set'), r['manualOptions'][0]
        assert r['manualOptions'][1]['note'] == 'Dex (by number)', r['manualOptions'][1]
        assert r['manualFocus'], 'the preselected suggestion is focused: Enter adds it'
        assert r['manualToast'].startswith('Bulbasaur: added to 151 master'), r['manualToast']
        assert r['bulba'] == {'binder_id': 'b-mew', 'in_binder': False, 'dirty': 1, 'qty': 1}, r['bulba']
        assert r['pillOwned'] == '✓ Owned · 1', r['pillOwned']
        dex_names = [o['name'] for o in r['dexOptions']]
        assert dex_names == ['Gen 1–2', '151 master', 'Favorites', 'Energy & Trainers', 'Without binder'], dex_names
        assert r['chiko'] == {'in_binder': True, 'binder_id': ''}, r['chiko']
        assert r['cancelled'] == {'rows': 0, 'sheet': False, 'dlg': True}, r['cancelled']
        # The thumbnail badge needs a card image (present only with the local image cache); the row mark and the pill do not.
        assert r['reviewOwned'][1][0] and r['reviewOwned'][1][1] == had_images and '✓ Owned · 2' in r['reviewOwned'][1][2], r['reviewOwned']
        assert r['reviewOwned'][0] == [False, False, ''], r['reviewOwned']
        assert r['batchTitle'] == 'Where to put 5 cards?', r['batchTitle']
        first = r['batchOptions'][0]
        assert first['name'] == 'As suggested' and first['suggested'] and first['selected'], first
        assert [o['selected'] for o in r['batchOptions']].count(True) == 1, r['batchOptions']
        assert [(n, p) for n, p, _ in r['batchBar']] == [('Cancel', False), ('Add 5 cards', True)], r['batchBar']
        assert r['eachHidden'] and r['eachShown'], 'the per-card pickers show only when "Choose for each card" is selected'
        for part in ('151 master: 1', 'Gen 1–2: 1', 'Without binder: 1', 'Energy & Trainers: 1', '1 already in a binder'):
            assert part in first['note'], (part, first['note'])
        assert [o['name'] for o in r['batchOptions'][1:]] == ['All into 151 master', 'All into Gen 1–2', 'All into Favorites',
                                                          'All into Energy & Trainers', 'All without binder', 'Choose for each card'], r['batchOptions']
        assert r['eachRows'] == ['151 master', 'Gen 1–2', 'Without binder', 'Energy & Trainers'], r['eachRows']
        b = r['batch']
        assert b['sv3pt5-7'] == {'qty': 1, 'binder_id': 'b-fav', 'in_binder': False, 'dirty': 1}, b
        assert b['sv3pt5-25'] == {'qty': 3, 'binder_id': 'b-mew', 'in_binder': False, 'dirty': 1}, b
        assert b['base1-58'] == {'qty': 1, 'binder_id': '', 'in_binder': True, 'dirty': 1}, b
        assert b['base1-46'] == {'qty': 1, 'binder_id': '', 'in_binder': False, 'dirty': 1}, b
        assert b['base1-98']['binder_id'] == 'b-d1c03ce0', b
        eo = r['energyOptions']
        assert [o['name'] for o in eo] == ['Without binder', '151 master', 'Gen 1–2', 'Favorites', 'Energy & Trainers'], eo
        assert eo[0]['suggested'] and eo[0]['selected'], eo
        assert eo[2]['note'] == 'No slot for this card — goes at the end', eo
        assert eo[4]['note'] == 'Slot taken — will be added as an extra copy', eo
        e = r['energy']
        assert e == {'binder_id': 'b-d1c03ce0', 'in_binder': False, 'dirty': 1, 'first': 'b-d1c03ce0', 'behind': ['sve-6'], 'qty': 2,
                     'label': 'Energy & Trainers, p. 1, pocket 1 · extra copy'}, e
        xo = r['extraOptions']
        assert [o['name'] for o in xo][:3] == ['Without binder', 'Gen 1–2', 'Gen 1–2'], xo
        assert xo[1]['note'] == 'Slot taken — will be added as an extra copy' and xo[2]['note'].endswith('replaces Charmander'), xo
        assert r['extra'] == {'binder_id': 'b-g12', 'in_binder': False, 'char': True, 'front': 'u-char', 'behind': [True], 'qty': 3,
                              'select': 'Gen 1–2 · extra copy'}, r['extra']
        owned = {name: badge for name, own, badge in r['search'] if own}
        assert owned.get('Pikachu') == '✓3' and owned.get('Bulbasaur') == '✓', r['search']
        assert all(badge == '' for name, own, badge in r['search'] if not own), r['search']
        assert r['set']['owned'] >= 5 and r['set']['missing'] >= 2 and r['set']['missingBadges'] == 0, r['set']
        assert r['dex']['owned'] >= 5 and '✓' in r['dex']['mark'], r['dex']
        if r['binderMode'] == 'flat':
            assert r['binder']['owned'] >= 5 and '✓3' in r['binder']['qty'], r['binder']
    print('PASS: binder sheet — manual add (set binder preselected, a tap selects, Add commits, Pokédex pocket, cancel), '
          'one sheet for a scan batch (as suggested preselected, per card picks committed by Add), every binder listed, '
          'extra copies behind a taken white-binder entry and Pokédex pocket, owned marks in search, set, Pokédex, card dialog and binder viewer; light and dark')
    if shots:
        print(f'screenshots: {shots}')


if __name__ == '__main__':
    main()
