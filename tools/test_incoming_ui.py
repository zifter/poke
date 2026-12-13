"""The "In transit" screen in the real app (headless Chrome, no network to the backend).

Scan > List always adds to the collection (no "On the way" toggle). Stored in-transit rows: the orders screen → the Pokédex and a set count the cards as bought →
the card dialog "Received" (into the collection and binder) → "Received all" in two taps. Everything is IndexedDB only, rows dirty.

  python3 tools/test_incoming_ui.py [--shot out.png]  — without Chrome the test is skipped.
"""
from pathlib import Path
import json, re, shutil, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

ADD_CHECKED = re.search(r"'review.addChecked': '([^']*)'", (ROOT / 'web/i18n/ru.js').read_text()).group(1)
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
  addEventListener('load', async () => {
    const out = {};
    try {
      // The app is ready when it has loaded the catalog from IndexedDB.
      const core = await import('./core.js');
      await until(() => core.S.catalog.length);
      // 1. Scan > List adds straight to the collection: no "On the way" toggle and no order fields.
      tab('scan'); await until(() => $('[data-mode="bulk"]')); $('[data-mode="bulk"]').click();
      await until(() => $('#bulkText'));
      out.listToggle = !!$('[data-btarget]') || !!$('#boOrder');
      input('#bulkText', 'MEW 84\nMEW 6 holo\nMEW 25');
      $('#bulkGo').click();
      await until(() => $('#rvAdd'));
      out.addLabel = $('#rvAdd').innerText;
      // The Scan mode chips still switch after matching a list (they used to go dead after a List re-render).
      $('[data-mode="lookup"]').click(); await until(() => $('[data-mode].on')?.dataset.mode === 'lookup');
      out.modeAfterList = $('[data-mode].on').dataset.mode;
      // Existing "in transit" rows (stored data from older versions or "Bought, on the way") still show and receive.
      await core.addIncoming(['sv3pt5-84', 'sv3pt5-6', 'sv3pt5-25'].map(id => ({ card: core.S.byId.get(id), variant: id === 'sv3pt5-6' ? 'holo' : 'normal' })),
        { order_id: 'CT 1130', shop: 'CardTrader', eta: '2026-12-28' });
      await until(async () => (await db('incoming')).length === 3);
      out.inc = (await db('incoming')).map(r => ({ uid: r.uid, qty: r.qty, received: r.received, shop: r.shop, eta: r.eta, dirty: r.dirty })).sort((a, b) => a.uid.localeCompare(b.uid));
      out.cardsAfterOrder = (await db('cards')).length;
      // 2. The "In transit" screen.
      tab('wish'); await until(() => $('[data-wview="incoming"]'));
      out.wishChip = $('[data-wview="incoming"]').innerText;
      $('[data-wview="incoming"]').click();
      await until(() => $('.inc-order'));
      out.summary = $('.wish-summary').innerText; out.order = $('.inc-head').innerText;
      out.rows = document.querySelectorAll('.inc-li').length;
      if (SHOT) { rep('SHOT'); await sleep(3000); }
      // The same card in two parcels: "Received all" on the chosen one closes only it.
      await core.addIncoming([{card: core.S.byId.get('sv3pt5-25')}], {order_id:'Second parcel'});
      tab('wish'); await until(() => document.querySelectorAll('.inc-order').length === 2);
      const receiveSecond = () => [...document.querySelectorAll('.inc-order')].find(el => el.innerText.includes('Second parcel')).querySelector('[data-iall]');
      receiveSecond().click(); receiveSecond().click();
      await until(async () => (await db('incoming')).find(row => row.order_id === 'Second parcel')?.received === 1);
      out.originalPikachu = (await db('incoming')).find(row => row.order_id === 'CT 1130' && row.card_id === 'sv3pt5-25').received;
      // 3. The Pokédex and a set count "in transit" as bought.
      tab('dex'); await until(() => document.querySelector('.dx'));
      out.dex84 = document.querySelector('.dx[data-n="84"]').className + ' ' + document.querySelector('.dx[data-n="84"]').innerText;
      document.querySelector('[data-m="miss"]').click(); await sleep(200);
      out.missHas84 = !!document.querySelector('.dx[data-n="84"]'); out.missHas1 = !!document.querySelector('.dx[data-n="1"]');
      // 4. The card dialog: "Received" → collection and binder, the row is closed.
      tab('wish'); await until(() => $('.inc-li'));
      [...document.querySelectorAll('.inc-li')].find(el => /Doduo/.test(el.innerText)).click();
      await until(() => $('#dlg').open && $('.coming-list'));
      out.coming = $('.coming-list').innerText; out.addBtn = $('#bAdd').innerText;
      $('#bAdd').click();
      await until(async () => (await db('cards')).some(c => c.card_id === 'sv3pt5-84'));
      await until(() => !$('#bAdd').disabled && $('#bAdd').innerText !== out.addBtn);
      const doduo = (await db('cards')).find(c => c.card_id === 'sv3pt5-84');
      out.doduo = { qty: doduo.qty, in_binder: doduo.in_binder, dirty: doduo.dirty };
      out.doduoInc = (await db('incoming')).find(r => r.card_id === 'sv3pt5-84').received;
      out.addBtnAfter = $('#bAdd').innerText;
      closeDlg();
      // 5. "Received all" in two taps.
      await until(() => $('[data-iall]'));
      out.orderLeft = $('.inc-head').innerText;
      $('[data-iall]').click(); await until(() => /Ещё раз/.test($('[data-iall]').innerText));  // cyrillic-ok: Russian UI
      out.confirm = $('[data-iall]').innerText;
      $('[data-iall]').click();
      await until(async () => (await db('incoming')).every(r => r.received === r.qty));
      const cards = await db('cards');
      out.cards = cards.map(c => `${c.card_id}:${c.variant}:${c.qty}:${c.in_binder}`).sort();
      await until(() => /0/.test($('.wish-summary').innerText));
      out.summaryDone = $('.wish-summary').innerText;
      out.doneBtn = $('#incDone') && $('#incDone').innerText;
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
    assert [x['uid'] for x in r['inc']] == ['inc:CT 1130:sv3pt5-25:normal', 'inc:CT 1130:sv3pt5-6:holo', 'inc:CT 1130:sv3pt5-84:normal'], r['inc']
    assert all(x['qty'] == 1 and x['received'] == 0 and x['shop'] == 'CardTrader' and x['eta'] == '2026-12-28' and x['dirty'] == 1 for x in r['inc']), r['inc']
    assert r['cardsAfterOrder'] == 0, 'an order must not get into the collection'
    assert 'В пути · 3' in r['wishChip'], r['wishChip']  # cyrillic-ok: Russian UI
    assert '3 карты в пути' in r['summary'] and '1 заказ' in r['summary'], r['summary']  # cyrillic-ok: Russian UI
    assert 'CT 1130' in r['order'] and '3 в пути из 3' in r['order'] and 'ожидается 28 дек.' in r['order'], r['order']  # cyrillic-ok: Russian UI
    assert r['rows'] == 3 and r['originalPikachu'] == 0
    assert 'way' in r['dex84'] and 'в пути' in r['dex84'], r['dex84']  # cyrillic-ok: Russian UI
    assert not r['missHas84'] and r['missHas1'], 'the "Missing" filter without species in transit'
    assert 'В пути: 1' in r['coming'] and 'CT 1130' in r['coming'], r['coming']  # cyrillic-ok: Russian UI
    assert r['addBtn'] == 'Получена', r['addBtn']  # cyrillic-ok: Russian UI
    assert r['doduo'] == {'qty': 1, 'in_binder': True, 'dirty': 1}, r['doduo']
    assert r['doduoInc'] == 1 and r['addBtnAfter'] == 'Добавить 1 копию', (r['doduoInc'], r['addBtnAfter'])  # cyrillic-ok: Russian UI
    assert '2 в пути из 3' in r['orderLeft'], r['orderLeft']  # cyrillic-ok: Russian UI
    assert r['confirm'] == 'Ещё раз — 2 в коллекцию', r['confirm']  # cyrillic-ok: Russian UI
    assert r['cards'] == ['sv3pt5-25:normal:2:true', 'sv3pt5-6:holo:1:true', 'sv3pt5-84:normal:1:true'], r['cards']
    assert '0 карт в пути' in r['summaryDone'], r['summaryDone']  # cyrillic-ok: Russian UI
    assert r['doneBtn'] == 'Полученные заказы: 2', r['doneBtn']  # cyrillic-ok: Russian UI
    print('PASS: "in transit" — Scan > List without the toggle, the orders screen, the Pokédex and the "Missing" filter, "Received" into the collection and binder, "Received all" in two taps')


if __name__ == '__main__':
    main()
