"""The system "Back" in the real app (headless Chrome, no network to the backend).

Card dialog → set → set list → "Collection" → exit; going back with the "←" button leaves no extra step;
the "Basics" dialog closes with "Back"; Settings → "Log" opens the activity tab. history.back() in Chrome is the same popstate as the Android button.

  python3 tools/test_back_nav.py  — without Chrome the test is skipped.
"""
from pathlib import Path
import json, re, shutil, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

dex = [json.loads(m) for m in re.findall(r'^\[\d+, "[^"]*", \d+\]', (ROOT / 'src/DexData.js').read_text(), re.M)]

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  const c = (n, name, d) => ({ id: 'sv3pt5-' + n, set_id: 'sv3pt5', number: String(n), name, dex: String(d), image: '', rarity: 'Common', cm_trend: 0.2 });
  await idb.putMany('catalog', [c(84, 'Doduo', 84), c(6, 'Charizard ex', 6), c(25, 'Pikachu', 25), c(1, 'Bulbasaur', 1)]);
  await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22']]);
  await setMeta('dex', DEX);
  await setMeta('syncUrl', 'http://127.0.0.1:9/unreachable');
  await setMeta('token', 'x');
  location.href = 'index.html';
} catch (e) { rep('SEEDERR ' + (e.stack || e)); }
</script>'''

PROBE = r'''<script>
(() => {
  const rep = m => fetch('/result', { method: 'POST', body: m });
  const errors = [];
  addEventListener('error', e => errors.push('ERR ' + e.message + ' @' + e.filename + ':' + e.lineno));
  addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
  const $ = s => document.querySelector(s);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = async () => { let v; try { v = await f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 100); }; k(); });
  const db = store => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const t = r.result.transaction(store); t.objectStore(store).getAll().onsuccess = e => { ok(e.target.result); r.result.close(); }; }; });
  function openTab(name) {
    if (name === 'sets' || name === 'dex') {
      $('nav [data-tab=home]').click();
    }
    document.querySelector(`[data-tab="${name}"]`).click();
  }
  const tab = openTab;
  const input = (sel, v) => { const el = $(sel); el.value = v; el.dispatchEvent(new Event('input')); };
  const guard = () => !!history.state && history.state.pokedexBack === true;
  const back = async (cond, what) => { history.back(); try { await until(cond, 4000); } catch { throw Error('after "Back" there is no: ' + what); } await sleep(50); };
  const onTab = name => $('#view').dataset.screen === name;
  addEventListener('load', async () => {
    const out = {};
    try {
      const core = await import('./core.js');
      await until(() => core.S.catalog.length);
      await sleep(100);
      out.homeGuard = guard();
      // Sets → set → card dialog; "Back" removes one level at a time.
      tab('sets'); await until(guard);
      await until(() => $('.setrow')); $('.setrow').click();
      await until(() => $('#sgrid .tile')); $('#sgrid .tile').click();
      await until(() => $('#dlg').open); await sleep(50);
      out.len1 = history.length;
      await back(() => !$('#dlg').open, 'closed card dialog');
      out.setAfterDlg = !!$('#sgrid');
      out.guardAfterDlg = guard();
      await back(() => $('.setrow') && !$('#sgrid'), 'set list');
      out.tabAfterSet = onTab('sets');
      await back(() => onTab('home'), 'Collection tab');
      await sleep(100);
      out.homeGuard2 = guard();
      // Going back with the "←" button leaves no extra step: the next "Back" goes to Collection.
      tab('sets'); await until(guard);
      await until(() => $('.setrow')); $('.setrow').click();
      await until(() => $('#back')); $('#back').click();
      await until(() => $('.setrow')); await sleep(50);
      await back(() => onTab('home'), 'Collection after "←"');
      out.noReopen = !$('#sgrid');
      await sleep(100);
      out.homeGuard3 = guard();
      // "Basics" over Collection: "Back" closes the dialog and removes the placeholder.
      $('#guideBtn').click(); await until(guard);
      const g = [...document.querySelectorAll('dialog')].find(d => d.open);
      out.guideOpen = !!g;
      await back(() => !g.open, 'closed "Basics"');
      await sleep(100);
      out.homeGuard4 = guard();
      out.stillHome = onTab('home') && location.pathname.endsWith('index.html');
      // Pokémon cards by number: "Latest release" with a set link; "Back" from the set — to the search.
      tab('scan'); await until(() => $('#camBtn'));
      $('[data-mode=lookup]').click();
      input('#sq', '1');
      await until(() => $('[data-latest-set]'));
      out.latest = $('.latest-release').innerText;
      $('[data-latest-set]').click();
      await until(() => $('#sgrid'));
      out.latestOpened = onTab('sets');
      await back(() => $('.setrow') && !$('#sgrid'), 'set list after the link');
      await back(() => onTab('home'), 'Collection after the link');
      tab('scan'); await until(() => $('#camBtn'));
      $('[data-mode=lookup]').click();
      input('#sq', 'pikachu'); await sleep(50);
      out.noLatestByName = !$('[data-latest-set]');
      // Settings → "Log" opens the activity tab and closes the dialog.
      $('#gear').click(); await until(() => $('#sLog'));
      out.logRow = $('#sLog').innerText;
      $('#sLog').click();
      await until(() => onTab('activity') && !$('#dlg').open);
      out.logOpened = true;
    } catch (e) { out.fail = String(e.stack || e); }
    out.errors = errors;
    rep('RESULT ' + JSON.stringify(out));
  });
})();
</script>'''


def main():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    shot = sys.argv[sys.argv.index('--shot') + 1] if '--shot' in sys.argv else None
    with tempfile.TemporaryDirectory(prefix='pokedex-back-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(ROOT / 'web', new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>',
                                                     PROBE.replace('SHOT', 'true' if shot else 'false') + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        (new / 'seed.html').write_text(SEED.replace('DEX', json.dumps(dex)))
        srv = Server(tmp)
        if shot:
            proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', f'--user-data-dir={tmp / "prof-shot"}', '--window-size=390,1100',
                                     f'--screenshot={shot}', '--virtual-time-budget=20000',
                                     f'http://127.0.0.1:{srv.port}/new/seed.html'])
            stop_chrome(proc, wait=90)
        raw = srv.run('/new/seed.html', tmp / 'profile', timeout=90)
        srv.httpd.shutdown()
    assert raw and raw.startswith('RESULT '), f'no response: {raw}'
    r = json.loads(raw[len('RESULT '):])
    assert not r.get('fail'), r
    assert not r['errors'], r['errors']
    assert r['homeGuard'] is False, 'on Collection without dialogs "Back" must leave the app'
    assert r['setAfterDlg'] and r['guardAfterDlg'], r
    assert r['tabAfterSet'], r
    assert r['homeGuard2'] is False and r['homeGuard3'] is False and r['homeGuard4'] is False, r
    assert r['noReopen'], r
    assert r['guideOpen'] and r['stillHome'], r
    assert r['latest'].startswith('Последний выпуск: 151 (MEW), 22 сентября 2023'), r['latest']  # cyrillic-ok: Russian UI
    assert r['latestOpened'] and r['noLatestByName'], r
    assert r['logRow'].startswith('Журнал') and 'История изменений' in r['logRow'], r['logRow']  # cyrillic-ok: Russian UI
    assert r['logOpened'], r
    print('PASS: "Latest release" by Pokémon number, set link; "Back" — card dialog, set, set list, Collection, exit; "←" without an extra step; the "Basics" dialog; Settings → Log opens the activity tab')


if __name__ == '__main__':
    main()
