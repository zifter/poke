"""«В пути» в настоящем приложении (headless Chrome, без сети к бэкенду).

Путь владельца: вставить заказ списком → «В пути» → экран заказов → Покедекс и сет считают карты купленными →
окно карты «Получена» (в коллекцию и биндер) → «Получено всё» в два нажатия. Всё — только IndexedDB, строки dirty.

  python3 tools/test_incoming_ui.py [--shot out.png]  — без Chrome тест пропускается.
"""
from pathlib import Path
import json, re, shutil, subprocess, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server  # noqa: E402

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
  const tab = name => document.querySelector(`nav [data-tab="${name}"]`).click();
  const input = (sel, v) => { const el = $(sel); el.value = v; el.dispatchEvent(new Event('input')); };
  addEventListener('load', async () => {
    const out = {};
    try {
      // Приложение готово, когда загрузило каталог из IndexedDB.
      const core = await import('./core.js');
      await until(() => core.S.catalog.length);
      // 1. Заказ списком → «В пути».
      tab('scan'); await until(() => $('[data-mode="bulk"]')); $('[data-mode="bulk"]').click();
      await until(() => $('[data-btarget="incoming"]')); $('[data-btarget="incoming"]').click();
      await until(() => $('#boOrder'));
      input('#boOrder', 'CT 1130'); input('#boShop', 'CardTrader'); input('#boEta', '2026-12-28');
      input('#bulkText', 'MEW 84\nMEW 6 holo\nMEW 25');
      $('#bulkGo').click();
      await until(() => $('#rvAdd'));
      out.addLabel = $('#rvAdd').innerText;

      $('#rvAdd').click();
      await until(async () => (await db('incoming')).length === 3);
      out.inc = (await db('incoming')).map(r => ({ uid: r.uid, qty: r.qty, received: r.received, shop: r.shop, eta: r.eta, dirty: r.dirty })).sort((a, b) => a.uid.localeCompare(b.uid));
      out.cardsAfterOrder = (await db('cards')).length;
      // 2. Экран «В пути».
      tab('wish'); await until(() => $('[data-wview="incoming"]'));
      out.wishChip = $('[data-wview="incoming"]').innerText;
      $('[data-wview="incoming"]').click();
      await until(() => $('.inc-order'));
      out.summary = $('.wish-summary').innerText; out.order = $('.inc-head').innerText;
      out.rows = document.querySelectorAll('.inc-li').length;
      if (SHOT) { rep('SHOT'); await sleep(3000); }
      // Та же карта в двух посылках: «Получено всё» у выбранной закрывает только её.
      await core.addIncoming([{card: core.S.byId.get('sv3pt5-25')}], {order_id:'Second parcel'});
      tab('wish'); await until(() => document.querySelectorAll('.inc-order').length === 2);
      const receiveSecond = () => [...document.querySelectorAll('.inc-order')].find(el => el.innerText.includes('Second parcel')).querySelector('[data-iall]');
      receiveSecond().click(); receiveSecond().click();
      await until(async () => (await db('incoming')).find(row => row.order_id === 'Second parcel')?.received === 1);
      out.originalPikachu = (await db('incoming')).find(row => row.order_id === 'CT 1130' && row.card_id === 'sv3pt5-25').received;
      // 3. Покедекс и сет считают «в пути» купленным.
      tab('dex'); await until(() => document.querySelector('.dx'));
      out.dex84 = document.querySelector('.dx[data-n="84"]').className + ' ' + document.querySelector('.dx[data-n="84"]').innerText;
      document.querySelector('[data-m="miss"]').click(); await sleep(200);
      out.missHas84 = !!document.querySelector('.dx[data-n="84"]'); out.missHas1 = !!document.querySelector('.dx[data-n="1"]');
      // 4. Окно карты: «Получена» → коллекция и биндер, строка закрыта.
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
      // 5. «Получено всё» в два нажатия.
      await until(() => $('[data-iall]'));
      out.orderLeft = $('.inc-head').innerText;
      $('[data-iall]').click(); await until(() => /Ещё раз/.test($('[data-iall]').innerText));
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
        print('SKIP: нет Chrome (переменная CHROME)')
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
            proc = subprocess.Popen([CHROME, '--headless=new', '--no-first-run', f'--user-data-dir={tmp / "prof-shot"}', '--window-size=390,1100',
                                     f'--screenshot={shot}', '--virtual-time-budget=20000',
                                     f'http://127.0.0.1:{srv.port}/new/seed.html'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            proc.wait(90)
        raw = srv.run('/new/seed.html', tmp / 'profile', timeout=90)
        srv.httpd.shutdown()
    assert raw and raw.startswith('RESULT '), f'нет ответа: {raw}'
    r = json.loads(raw[len('RESULT '):])
    assert not r.get('fail'), r
    assert not r['errors'], r['errors']
    assert r['addLabel'] == 'В путь отмеченные', r['addLabel']
    assert [x['uid'] for x in r['inc']] == ['inc:CT 1130:sv3pt5-25:normal', 'inc:CT 1130:sv3pt5-6:holo', 'inc:CT 1130:sv3pt5-84:normal'], r['inc']
    assert all(x['qty'] == 1 and x['received'] == 0 and x['shop'] == 'CardTrader' and x['eta'] == '2026-12-28' and x['dirty'] == 1 for x in r['inc']), r['inc']
    assert r['cardsAfterOrder'] == 0, 'заказ не должен попадать в коллекцию'
    assert 'В пути · 3' in r['wishChip'], r['wishChip']
    assert '3 карты в пути' in r['summary'] and '1 заказ' in r['summary'], r['summary']
    assert 'CT 1130' in r['order'] and '3 в пути из 3' in r['order'] and 'ожидается 28 дек.' in r['order'], r['order']
    assert r['rows'] == 3 and r['originalPikachu'] == 0
    assert 'way' in r['dex84'] and 'в пути' in r['dex84'], r['dex84']
    assert not r['missHas84'] and r['missHas1'], 'фильтр «Нет» без видов в пути'
    assert 'В пути: 1' in r['coming'] and 'CT 1130' in r['coming'], r['coming']
    assert r['addBtn'] == 'Получена', r['addBtn']
    assert r['doduo'] == {'qty': 1, 'in_binder': True, 'dirty': 1}, r['doduo']
    assert r['doduoInc'] == 1 and r['addBtnAfter'] == '+1', (r['doduoInc'], r['addBtnAfter'])
    assert '2 в пути из 3' in r['orderLeft'], r['orderLeft']
    assert r['confirm'] == 'Ещё раз — 2 в коллекцию', r['confirm']
    assert r['cards'] == ['sv3pt5-25:normal:2:true', 'sv3pt5-6:holo:1:true', 'sv3pt5-84:normal:1:true'], r['cards']
    assert '0 карт в пути' in r['summaryDone'], r['summaryDone']
    assert r['doneBtn'] == 'Полученные заказы: 2', r['doneBtn']
    print('PASS: «в пути» — заказ списком, экран заказов, Покедекс и фильтр «Нет», «Получена» в коллекцию и биндер, «Получено всё» в два нажатия')


if __name__ == '__main__':
    main()
