"""Display currency: ECB rates in the catalog snapshot (Apps Script) and converting amounts in the PWA.

The backend on stubs: parsing the ECB XML, once in 20 hours, a source failure does not erase the previous rate,
the fx field in the catalog snapshot and pull, no field without rates. PWA (Node): fmtMoney converts only euros,
the fx check. Chrome: GBP on the home page and in a set, marketplace values in euros and dollars in the card dialog, a currency change
in settings is saved in the shared settings, without a rate — euros and a hint.
"""
from pathlib import Path
import json, re, shutil, subprocess, sys, tempfile, time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

ECB = """<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope><Cube><Cube time='2026-12-10'>
<Cube currency='USD' rate='1.0855'/><Cube currency='JPY' rate='174.98'/><Cube currency='GBP' rate='0.83418'/>
<Cube currency='PLN' rate='4.4595'/></Cube></Cube></gesmes:Envelope>"""
BACKEND = r"""
const assert = require('node:assert/strict');
const ECB = %s;
assert.deepEqual(parseEcb_(ECB), { date: '2026-12-10', rates: { USD: 1.0855, GBP: 0.83418, PLN: 4.4595 } });
assert.equal(parseEcb_('<html>error</html>'), null);

const properties = new Map();
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => properties.get(k), setProperty: (k, v) => properties.set(k, v) }) };
let reply = [200, ECB], calls = 0;
global.UrlFetchApp = { fetch: url => { calls++; assert.equal(url, FX_ECB);
  return { getResponseCode: () => reply[0], getContentText: () => reply[1] }; } };
assert.deepEqual(fxSnapshot_(), {}, 'no rates yet — no field');
refreshFx_();
assert.deepEqual(fxSnapshot_().fx, { base: 'EUR', rates: { USD: 1.0855, GBP: 0.83418, PLN: 4.4595 },
  dates: { ECB: '2026-12-10' }, source: { USD: 'ECB', GBP: 'ECB', PLN: 'ECB' } });
refreshFx_();
assert.equal(calls, 1, 'not more often than every 20 hours');
reply = [200, ECB.replace('0.83418', '0.85').replace('2026-12-10', '2026-12-11')];
refreshFx_(true);
assert.equal(fxSnapshot_().fx.rates.GBP, 0.85);
assert.equal(fxSnapshot_().fx.dates.ECB, '2026-12-11');
reply = [503, ''];
refreshFx_(true);
assert.equal(fxSnapshot_().fx.rates.GBP, 0.85, 'failed source keeps its previous rate');
assert.equal(fxSnapshot_().fx.dates.ECB, '2026-12-11');
assert.equal(calls, 3);

// The catalog snapshot (doGet, pushCatalog) and pull carry fx.
const sheet = (rows, width) => ({ getLastRow: () => rows.length + 1, getLastColumn: () => width,
  getRange: (r, c, n, w) => ({ getValues: () => rows.slice(r - 2, r - 2 + n).map(x => x.slice(c - 1, c - 1 + w)),
    getDisplayValues: () => rows.slice(r - 2, r - 2 + n).map(x => x.slice(c - 1, c - 1 + w)) }) });
const catalogRow = Array(COLS.Catalog.length).fill(''); catalogRow[0] = 'sv1-1';
const book = { getSheetByName: name => ({ Catalog: sheet([catalogRow], COLS.Catalog.length), Sets: sheet([['sv1', 'SV', 'SV', 'SVI', 1, 1, '2023/03/31']], 9),
  Dex: sheet([[1, 'Bulbasaur', 1]], 3), Packs: sheet([], COLS.Packs.length) })[name] };
assert.equal(publicCatalog_(book).fx.rates.PLN, 4.4595);
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: name => book.getSheetByName(name) ||
  ({ Cards: sheet([], 21), Wishlist: sheet([], 15), Binders: sheet([], 14), Incoming: sheet([], 20) })[name] }) };
status_ = () => ({});
assert.equal(pull_({ since: 0, catalogSince: 0 }).fx.rates.USD, 1.0855);
console.log('PASS: Apps Script — ECB parsing, daily refresh, failed source keeps its rate, fx in snapshot and pull');
""" % json.dumps(ECB)

CLIENT = r"""
import assert from 'node:assert/strict';
import { setLang, fmtMoney, fmtSourceMoney, setDisplayCurrency, displayCurrencyCode } from './web/i18n.js';
setLang('en');
assert.equal(fmtMoney(10), '€10.00');
setDisplayCurrency('GBP', 0.8);
assert.equal(displayCurrencyCode(), 'GBP');
assert.equal(fmtMoney(10), '£8.00', 'euros converted');
assert.equal(fmtMoney(10, 'USD'), fmtSourceMoney(10, 'USD'), 'other currencies as is');
assert.equal(fmtSourceMoney(10), '€10.00', 'source amounts not converted');
setDisplayCurrency('USD', 0);
assert.equal(displayCurrencyCode(), 'EUR', 'no rate — euros');
setDisplayCurrency('PLN', 4.4595);
assert.match(fmtMoney(1), /4\.46/);
setDisplayCurrency('EUR');
assert.equal(fmtMoney(1), '€1.00');
console.log('PASS: PWA — euros shown in the display currency, other and source amounts unchanged, no rate falls back to EUR');
"""

VALID_FX = r"""
const assert = require('node:assert/strict');
assert.ok(validFx({ base: 'EUR', rates: { USD: 1.08, GBP: 0.83 }, dates: {}, source: {} }));
assert.ok(!validFx(null));
assert.ok(!validFx({ base: 'USD', rates: { EUR: 0.9 } }));
assert.ok(!validFx({ base: 'EUR', rates: { GBP: -1 } }));
assert.ok(!validFx({ base: 'EUR', rates: { '<b>': 1 } }));
console.log('PASS: snapshot fx validation');
"""

dex = [json.loads(m) for m in re.findall(r'^\[\d+, "[^"]*", \d+\]', (ROOT / 'src/DexData.js').read_text(), re.M)]

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  await idb.putMany('catalog', [
    { id: 'sv3pt5-25', set_id: 'sv3pt5', set_name: '151', number: '25', name: 'Pikachu', dex: '25', image: '', rarity: 'Common', cm_trend: 10, cm_avg30: 9, cm_low: 8, tcg_market: 12, prices_at: '2026/12/10' }]);
  await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22']]);
  await setMeta('dex', DEX);
  await setMeta('lang', 'en');
  await setMeta('fx', { base: 'EUR', rates: { GBP: 0.8, PLN: 4.5 }, dates: { ECB: '2026-12-10' }, source: { GBP: 'ECB', PLN: 'ECB' } });
  await setMeta('sharedSettings', { value: { geminiKey: 'key-1', model: 'model-1', noPrices: false, currency: 'GBP' }, dirty: false, id: 'a', updatedAt: 1, scope: 'x' });
  await idb.putMany('cards', [{ uid: 'u-pika', card_id: 'sv3pt5-25', name: 'Pikachu', set_id: 'sv3pt5', number: '25', dex: '25', qty: 1,
    variant: 'normal', condition: 'NM', in_binder: false, image: '', updated_at: 1, synced_at: 1, dirty: 0, added_at: 1 }]);
  location.href = 'index.html';
} catch (e) { rep('SEEDERR ' + (e.stack || e)); }
</script>'''

PROBE = r'''<script>
(() => {
  const rep = m => fetch('/result', { method: 'POST', body: m });
  const errors = [];
  addEventListener('error', e => errors.push('ERR ' + e.message));
  addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
  const $ = s => document.querySelector(s);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = () => { let v; try { v = f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 100); }; k(); });
  const meta = key => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').get(key); q.onsuccess = () => { ok(q.result && q.result.value); r.result.close(); }; }; });
  addEventListener('load', async () => {
    const out = {};
    try {
      await until(() => /My collection/.test($('#view').innerText) && /£/.test($('#view').innerText));
      out.home = $('#view').innerText;
      document.querySelector('.li').click();
      await until(() => $('#dlg').open && $('#bAdd'));
      out.card = $('#dlgBody').textContent;
      $('#dlgBody .btn[onclick]').click();
      await until(() => !$('#dlg').open);
      $('#gear').click();
      await until(() => $('#dlg').open && $('#sCurrency'));
      $('[data-setting=prices]').click();
      out.note = $('#sCurrencyNote').innerText;
      $('#sCurrency').value = 'PLN'; $('#sCurrency').dispatchEvent(new Event('change'));
      await until(() => /zł|PLN/.test($('#view').innerText));
      out.pln = $('#view').innerText;
      $('#sCurrency').value = 'USD'; $('#sCurrency').dispatchEvent(new Event('change'));
      await until(() => /€/.test($('#view').innerText));
      out.noRateNote = $('#sCurrencyNote').innerText;
      out.noRate = $('#view').innerText;
      out.saved = (await meta('sharedSettings')).value;
    } catch (e) { out.fail = String(e.stack || e); }
    rep('RESULT ' + JSON.stringify({ ...out, errors }));
  });
})();
</script>'''


def chrome():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    with tempfile.TemporaryDirectory(prefix='pokedex-currency-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(ROOT / 'web', new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>', PROBE + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        (new / 'seed.html').write_text(SEED.replace('DEX', json.dumps(dex)))
        srv = Server(tmp)
        proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                              f'--user-data-dir={tmp / "profile"}', f'http://127.0.0.1:{srv.port}/new/seed.html'])
        try:
            end = time.time() + 60
            while time.time() < end and not any(r.startswith(('RESULT ', 'SEEDERR')) for r in srv.results):
                time.sleep(0.3)
        finally:
            stop_chrome(proc)
            srv.httpd.shutdown()
    results = list(srv.results)
    assert not any(r.startswith('SEEDERR') for r in results), results
    r = next((json.loads(x[len('RESULT '):]) for x in results if x.startswith('RESULT ')), None)
    assert r and not r.get('fail'), r
    assert not r['errors'], r['errors']
    assert '£8.00' in r['home'], r['home'][:400]
    assert '€10.00' in r['card'] and '$12.00' in r['card'], r['card'][:600]
    assert '≈ £8.00 at the current rate' in r['card'], r['card'][:800]
    assert '2026-12-10' in r['note'] and 'European Central Bank' in r['note'], r['note']
    assert re.search(r'45[.,]00\s*zł|PLN\s*45', r['pln']), r['pln'][:400]
    assert 'No rate for this currency yet' in r['noRateNote'], r['noRateNote']
    assert '€10.00' in r['noRate'], r['noRate'][:400]
    assert r['saved'] == {'geminiKey': 'key-1', 'model': 'model-1', 'noPrices': False, 'currency': 'USD'}, r['saved']
    print('PASS: Chrome — GBP on the home screen, card window keeps EUR/USD source values with a converted estimate, '
          'switching to PLN saves to shared settings, no USD rate falls back to EUR with a note')


def main():
    code = (ROOT / 'src/DexData.js').read_text() + (ROOT / 'src/Code.js').read_text() + '\n' + BACKEND
    subprocess.run(['node'], input=code, text=True, check=True)
    subprocess.run(['node', '--input-type=module'], input=CLIENT, text=True, check=True, cwd=ROOT)
    net = (ROOT / 'web/net.js').read_text()
    fn = net[net.index('export function validFx('):net.index('export async function priceHistory(')].replace('export ', '')
    subprocess.run(['node'], input=fn + VALID_FX, text=True, check=True)
    chrome()


if __name__ == '__main__':
    main()
