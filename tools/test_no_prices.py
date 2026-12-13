"""The "no prices" mode (the noPrices shared setting) in headless Chrome.

- With the setting on, the home page, a set, the card dialog and the wishlist have no euro amounts, no price table,
  no price sorting and no entry to the purchase evaluation; the checkbox in settings is checked.
- Unchecking saves noPrices = false in the shared settings without losing the Gemini key and model, and prices come back.
- /shared reads the viewer setting from the same database and does not create the database if the app is not on the device.

  python3 tools/test_no_prices.py  — skipped without Chrome.
"""
from pathlib import Path
import json, re, shutil, sys, tempfile, time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

WEB = ROOT / 'web'
dex = [json.loads(m) for m in re.findall(r'^\[\d+, "[^"]*", \d+\]', (ROOT / 'src/DexData.js').read_text(), re.M)]
shared_src = (WEB / 'shared.js').read_text()
VIEWER = shared_src[shared_src.index('export function viewerHidesPrices('):shared_src.index('async function readCollection(')].replace('export ', '')

VP = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
VIEWER
const step = new URL(location.href).searchParams.get('step');
const hidden = await viewerHidesPrices();
const names = (await indexedDB.databases()).map(d => d.name);
await rep('VP ' + JSON.stringify({ step, hidden, names }));
location.href = step === '1' ? 'seed.html' : 'index.html';
</script>'''

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  await idb.putMany('catalog', [
    { id: 'sv3pt5-25', set_id: 'sv3pt5', set_name: '151', number: '25', name: 'Pikachu', dex: '25', image: '', rarity: 'Common', cm_trend: 1.5, cm_avg30: 1.4, cm_low: 1, tcg_market: 2 },
    { id: 'sv3pt5-6', set_id: 'sv3pt5', set_name: '151', number: '6', name: 'Charizard ex', dex: '6', image: '', rarity: 'Double Rare', cm_trend: 20 }]);
  await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22']]);
  await setMeta('dex', DEX);
  await setMeta('sharedSettings', { value: { geminiKey: 'key-1', model: 'model-1', noPrices: true }, dirty: true, id: 'a', updatedAt: 1, scope: 'x' });
  await idb.putMany('cards', [{ uid: 'u-pika', card_id: 'sv3pt5-25', name: 'Pikachu', set_id: 'sv3pt5', number: '25', dex: '25', qty: 2,
    variant: 'normal', condition: 'NM', in_binder: true, image: '', updated_at: 1, synced_at: 1, dirty: 0, added_at: 1 }]);
  await idb.putMany('wishlist', [{ uid: 'wish:sv3pt5-6', card_id: 'sv3pt5-6', name: 'Charizard ex', set_id: 'sv3pt5', set_name: '151', number: '6',
    image: '', max_price: '', note: '', added_at: 1, updated_at: 1, deleted: false, dirty: 0 }]);
  location.href = 'vp.html?step=2';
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
  const until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = () => { let v; try { v = f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 100); }; k(); });
  const meta = key => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').get(key); q.onsuccess = () => { ok(q.result && q.result.value); r.result.close(); }; }; });
  function openTab(name) {
    if (name === 'sets' || name === 'dex') {
      $('nav [data-tab=home]').click();
    }
    document.querySelector(`[data-tab="${name}"]`).click();
  }
  const tab = async (name, text) => { openTab(name); await until(() => text.test($('#view').innerText)); await sleep(150); };
  addEventListener('load', async () => {
    const out = {};
    try {
      await until(() => /Моя коллекция/.test($('#view').innerText));  // cyrillic-ok: Russian UI
      if ($('details.collection-count')) throw Error('price disclosure visible');
      out.home = $('#view').innerText;
      out.homeSort = !!document.querySelector('#ownGallery option[value=expensive]');
      await tab('wish', /к покупке/);  // cyrillic-ok: Russian UI
      out.wish = $('#view').innerText;
      out.wishSort = !!document.querySelector('[data-wsort="price"]');
      await tab('sets', /в каталоге/);  // cyrillic-ok: Russian UI
      out.purchase = !!$('#purchaseOpen');
      document.querySelector('.setrow[data-set="sv3pt5"]').click();
      await until(() => $('#sgrid .tile'));
      out.set = $('#view').innerText;
      out.setSort = [...$('#setSort').options].map(o => o.value);
      [...document.querySelectorAll('#sgrid .tile')].find(el => /Pikachu/.test(el.innerText)).click();
      await until(() => $('#dlg').open && $('#bAdd'));
      out.card = $('#dlgBody').innerText;
      out.priceTable = !!$('#dlgBody .card-prices');
      $('#dlgBody .btn[onclick]').click();
      await until(() => !$('#dlg').open);
      $('#gear').click();
      await until(() => $('#dlg').open && $('#sNoPrices'));
      $('[data-setting=prices]').click();
      out.checked = $('#sNoPrices').checked;
      $('#sNoPrices').click();
      await sleep(400);
      out.saved = await meta('sharedSettings');
      $('#sClose').click();
      await until(() => !$('#dlg').open);
      await until(() => /€/.test($('#view').innerText));
      out.setAfter = $('#view').innerText;
      await tab('home', /Моя коллекция/);  // cyrillic-ok: Russian UI
      $('details.collection-count summary').click();
      out.homeAfter = $('#view').innerText;
    } catch (e) { out.fail = String(e.stack || e); }
    rep('RESULT ' + JSON.stringify({ ...out, errors }));
  });
})();
</script>'''


def main():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    with tempfile.TemporaryDirectory(prefix='pokedex-noprices-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(WEB, new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>', PROBE + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        (new / 'seed.html').write_text(SEED.replace('DEX', json.dumps(dex)))
        (new / 'vp.html').write_text(VP.replace('VIEWER', VIEWER))
        srv = Server(tmp)
        proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                              f'--user-data-dir={tmp / "profile"}', f'http://127.0.0.1:{srv.port}/new/vp.html?step=1'])
        try:
            end = time.time() + 60
            while time.time() < end and not any(r.startswith(('RESULT ', 'SEEDERR')) for r in srv.results):
                time.sleep(0.3)
        finally:
            stop_chrome(proc)
            srv.httpd.shutdown()
    results = list(srv.results)
    assert not any(r.startswith('SEEDERR') for r in results), results
    vp = {v['step']: v for v in (json.loads(r[3:]) for r in results if r.startswith('VP '))}
    assert vp['1'] == {'step': '1', 'hidden': False, 'names': []}, f'/shared without the app must not create a database: {vp}'
    assert vp['2']['hidden'] is True, vp
    r = next((json.loads(x[len('RESULT '):]) for x in results if x.startswith('RESULT ')), None)
    assert r, results
    assert not r.get('fail'), r
    assert not r['errors'], r['errors']
    for where in ('home', 'wish', 'set', 'card'):
        assert '€' not in r[where] and '$' not in r[where], f'{where}: price shown with prices hidden: {r[where][:300]!r}'
    assert '2×' in r['home'], r['home'][:400]
    assert not r['homeSort'] and not r['wishSort'] and not r['purchase'] and not r['priceTable'], r
    assert r['setSort'] == ['number'], r['setSort']
    assert r['checked'] is True, r
    assert r['saved']['value'] == {'geminiKey': 'key-1', 'model': 'model-1', 'noPrices': False, 'currency': 'EUR'}, r['saved']
    assert r['saved']['dirty'] is True, r['saved']
    assert '€' in r['setAfter'] and '€' in r['homeAfter'], (r['setAfter'][:300], r['homeAfter'][:300])
    # The price range (listings low and trend) is hidden with the other prices and comes back with them.
    for where in ('home', 'set', 'card'):
        assert 'Предложения' not in r[where] and 'По тренду' not in r[where], where  # cyrillic-ok: Russian UI
    assert 'По текущим предложениям' in r['homeAfter'] and 'обе оценки для 2 из 2' in r['homeAfter'], r['homeAfter'][:600]  # cyrillic-ok: Russian UI
    assert re.search(r'1,00\s?€–1,50\s?€', r['setAfter']), r['setAfter'][:600]
    print('PASS: Chrome — "no prices": the home page, wishlist, set, card dialog without totals or price sorting; the checkbox saves '
          'noPrices in the shared settings with the key and model; prices come back; /shared reads the viewer setting and does not create the database')


if __name__ == '__main__':
    main()
