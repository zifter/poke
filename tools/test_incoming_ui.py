"""Legacy "in transit" rows in the real app (headless Chrome, no network to the backend).

The feature is retired: rows saved by older versions stay in IndexedDB untouched and are offered in the CSV export, but
nothing shows or creates them — no Wishlist tab, no card-dialog block or button, no tile badge, no Pokédex mark — and
Scan > List adds straight to the collection.

  python3 tools/test_incoming_ui.py  — without Chrome the test is skipped.
"""
from pathlib import Path
import json, re, shutil, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

RU = (ROOT / 'web/i18n/ru.js').read_text()
ADD_CHECKED = re.search(r"'review.addChecked': '([^']*)'", RU).group(1)
HAVE_IT = re.search(r"'card.haveIt': '([^']*)'", RU).group(1)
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
  const now = Date.now();
  const row = (id, name, variant, qty, received, extra = {}) => ({ uid: 'inc:CT 1130:' + id + ':' + variant, card_id: id, name, set_id: 'sv3pt5',
    set_name: '151', number: id.split('-')[1], variant, qty, received, order_id: 'CT 1130', shop: 'CardTrader', eta: '2026-12-28',
    added_at: now, updated_at: now, dirty: 0, ...extra });
  await idb.putMany('incoming', [row('sv3pt5-84', 'Doduo', 'normal', 1, 0), row('sv3pt5-6', 'Charizard ex', 'holo', 2, 1),
    row('sv3pt5-25', 'Pikachu', 'normal', 1, 0, { deleted: true })]);
  await idb.putMany('wishlist', [{ uid: 'wish:sv3pt5-84', card_id: 'sv3pt5-84', name: 'Doduo', set_id: 'sv3pt5', number: '84', qty: 1, variant: '', added_at: now, updated_at: now }]);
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
  addEventListener('load', async () => {
    const out = {};
    try {
      // The app is ready when it has loaded the catalog from IndexedDB.
      const core = await import('./core.js');
      await until(() => core.S.catalog.length);
      const legacy = JSON.stringify((await db('incoming')).sort((a, b) => a.uid.localeCompare(b.uid)));
      // 1. Scan > List adds straight to the collection: no "On the way" toggle and no order fields.
      tab('scan'); await until(() => $('[data-mode="bulk"]')); $('[data-mode="bulk"]').click();
      await until(() => $('#bulkText'));
      out.listToggle = !!$('[data-btarget]') || !!$('#boOrder');
      input('#bulkText', 'MEW 84\nMEW 6 holo');
      $('#bulkGo').click();
      await until(() => $('#rvAdd'));
      out.addLabel = $('#rvAdd').innerText;
      out.reviewText = $('#review').innerText;
      // The Scan mode chips still switch after matching a list.
      $('[data-mode="lookup"]').click(); await until(() => $('[data-mode].on')?.dataset.mode === 'lookup');
      out.modeAfterList = $('[data-mode].on').dataset.mode;
      // 2. Tiles: no "on the way" border or badge.
      input('#sq', 'MEW'); $('#sf').requestSubmit(); await until(() => document.querySelectorAll('#sres .tile').length >= 3);
      out.tiles = document.querySelectorAll('#sres .tile').length;
      out.tileMarks = document.querySelectorAll('.tile.coming, .coming-badge').length;
      out.tileLabels = [...document.querySelectorAll('#sres .tile')].map(b => b.getAttribute('aria-label')).join(' | ');
      // 3. Wishlist: no "On the way" tab or line; the wish counts as still to buy.
      tab('wish'); await until(() => $('.wish-li'));
      out.wishTabs = document.querySelectorAll('[data-wview]').length;
      out.wishComing = document.querySelectorAll('.wish-coming').length;
      out.wishText = $('#view').innerText;
      // 4. The card dialog: no "Bought, on the way", no orders block; the main button adds a copy.
      $('.wish-li').click();
      await until(() => $('#dlg').open && $('#bAdd'));
      out.bInc = !!$('#bInc'); out.comingList = !!$('.coming-list'); out.addBtn = $('#bAdd').innerText;
      out.dlgText = $('#dlgBody').innerText;
      $('#bAdd').click();
      await until(async () => (await db('cards')).some(c => c.card_id === 'sv3pt5-84'));
      closeDlg();
      // 5. The Pokédex: no blue "on the way" species; "Missing" lists species whose cards are only in legacy rows.
      tab('dex'); await until(() => document.querySelector('.dx'));
      out.dexWay = document.querySelectorAll('.dx.way').length;
      out.dex6 = document.querySelector('.dx[data-n="6"]').className + ' ' + document.querySelector('.dx[data-n="6"]').innerText;
      document.querySelector('[data-m="miss"]').click(); await sleep(200);
      out.missHas6 = !!document.querySelector('.dx[data-n="6"]'); out.missHas84 = !!document.querySelector('.dx[data-n="84"]');
      // 6. Settings: the "In transit" CSV is still offered while legacy rows are in transit.
      $('#gear').click(); await until(() => $('[data-export]'));
      out.exports = [...document.querySelectorAll('[data-export]')].map(b => b.dataset.export);
      closeDlg();
      // 7. Stored rows are untouched by adding the same card.
      out.legacySame = JSON.stringify((await db('incoming')).sort((a, b) => a.uid.localeCompare(b.uid))) === legacy;
      out.doduo = (await db('cards')).filter(c => c.card_id === 'sv3pt5-84').map(c => c.qty);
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
    with tempfile.TemporaryDirectory(prefix='pokedex-incoming-') as tmp:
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
    assert not r['listToggle'], 'Scan > List has no "On the way" toggle or order fields'
    assert r['addLabel'] == ADD_CHECKED, r['addLabel']
    assert r['modeAfterList'] == 'lookup', r['modeAfterList']
    assert r['tiles'] >= 3 and r['tileMarks'] == 0, r
    for text in (r['reviewText'], r['tileLabels'], r['wishText'], r['dlgText'], r['dex6']):
        assert 'в пути' not in text.lower(), text  # cyrillic-ok: Russian UI
    assert r['wishTabs'] == 0 and r['wishComing'] == 0, r
    assert not r['bInc'] and not r['comingList'] and r['addBtn'] == HAVE_IT, r
    assert r['dexWay'] == 0 and 'way' not in r['dex6'].split(' ')[0:2], r['dex6']
    assert r['missHas6'] and not r['missHas84'], 'the "Missing" filter ignores legacy rows'
    assert r['exports'] == ['collection', 'wishlist', 'incoming'], r['exports']
    assert r['legacySame'], 'legacy in-transit rows must stay untouched'
    assert r['doduo'] == [1], r['doduo']
    print('PASS: legacy "in transit" rows — kept untouched and exported, never shown: no List toggle, tile badge, Wishlist tab, card-dialog block or button, Pokédex mark')


if __name__ == '__main__':
    main()
