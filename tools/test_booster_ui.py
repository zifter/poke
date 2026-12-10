"""Экран сравнения бустеров в настоящем приложении (headless Chrome).

Засевает каталог из трёх сетов, открывает «Сеты → Оценить покупку → Бустеры» и проверяет:
- ручное добавление двух бустеров с ценой и количеством, таблицу сравнения и лучший вариант;
- фото пака (файл через DataTransfer, без сети и без ключа Gemini): локальные кандидаты 3–5,
  подсказка рыночной цены, сообщение «только локальное определение»;
- «Какие виды»: карты с недостающим видом, нажатие открывает окно карты;
- сохранение списка в meta-ключе boosterCompare и восстановление после перезагрузки;
- отсутствие ошибок JS.

  python3 tools/test_booster_ui.py      — без Chrome тест пропускается (CHROME=/path/to/chrome).
"""
from pathlib import Path
import json, shutil, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server  # noqa: E402

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  const cards = [];
  const add = (set, n, rarity, dex, price) => cards.push({ id: `${set}-${n}`, set_id: set, number: String(n), name: 'P' + n,
    dex: String(dex), rarity, supertype: 'Pokémon', image: '', cm_trend: price });
  for (let i = 1; i <= 5; i++) add('sv1', i, 'Common', 900 + i, 0.05);
  for (let i = 6; i <= 9; i++) add('sv1', i, 'Uncommon', 900 + i, 0.1);
  add('sv1', 10, 'Rare', 25, 1);
  for (let i = 1; i <= 5; i++) add('sv2', i, 'Common', i === 1 ? 4 : 1, 0.05);
  for (let i = 6; i <= 9; i++) add('sv2', i, 'Uncommon', 1, 0.1);
  add('sv2', 10, 'Rare', 2, 1);
  add('sv8', 1, 'Common', 25, 0.05);
  await idb.putMany('catalog', cards);
  await setMeta('sets', [['sv1', 'Scarlet & Violet', 'Scarlet & Violet', 'SVI', 10, 10, '2023/03/31'],
    ['sv2', 'Paldea Evolved', 'Scarlet & Violet', 'PAL', 10, 10, '2023/06/09'],
    ['sv8', 'Surging Sparks', 'Scarlet & Violet', 'SSP', 191, 252, '2024/11/08']]);
  await setMeta('dex', [[1, 'Bulbasaur'], [2, 'Ivysaur'], [4, 'Charmander'], [25, 'Pikachu']]);
  await setMeta('packs', [{ set_id: 'sv1', set_name: 'Scarlet & Violet', cm_trend: 5, tcg_market: 6, prices_at: '2026-11-24' },
    { set_id: 'sv2', set_name: 'Paldea Evolved', cm_trend: '', tcg_market: 10, prices_at: '2026-11-24' }]);
  await setMeta('syncUrl', 'http://127.0.0.1:9/unreachable');
  await idb.putMany('cards', [{ uid: 'u1', card_id: 'sv2-6', name: 'P6', set_id: 'sv2', number: '6', qty: 1, variant: 'normal',
    condition: 'NM', in_binder: true, updated_at: 1000, synced_at: 1000, dirty: 0 }]);
  location.href = '/new/index.html';
} catch (e) { rep('SEEDERR ' + (e.stack || e)); }
</script>'''

PROBE = r'''<script>
(() => {
  const rep = m => fetch('/result', { method: 'POST', body: m });
  const errors = [];
  addEventListener('error', e => errors.push('ERR ' + e.message + ' @' + e.filename + ':' + e.lineno));
  addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
  const $ = s => document.querySelector(s), sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(100); } throw Error('timeout: ' + fn); };
  const meta = () => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => {
    const g = r.result.transaction('meta').objectStore('meta').get('boosterCompare'); g.onsuccess = () => { r.result.close(); ok(g.result?.value); }; }; });
  const input = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const select = (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
  (async () => {
    const out = {};
    try {
      try { await until(() => /Моя коллекция/.test($('#view')?.innerText || ''), 30000); }   // старт под нагрузкой бывает долгим
      catch (e) { throw Error(e.message + ' | view: ' + ($('#view')?.innerText || '').slice(0, 200) + ' | body: ' + document.body.innerText.slice(0, 200)); }
      $('nav [data-tab="sets"]').click();
      await until(() => $('#purchaseOpen')); $('#purchaseOpen').click();
      if (sessionStorage.getItem('phase') === 'reload') {
        await until(() => document.querySelectorAll('[data-item]').length === 2);
        out.reload = { items: document.querySelectorAll('[data-item]').length, summary: $('#bcSummary').innerText,
          prices: [...document.querySelectorAll('[data-price]')].map(i => i.value), qty: [...document.querySelectorAll('[data-qty]')].map(i => i.value) };
      } else {
        await until(() => $('#bcSet'));
        out.emptyDraft = !!$('#bcSet');
        select($('#bcSet'), 'sv1'); input($('#bcPrice'), '4'); input($('#bcQty'), '2');
        // Несколько бустеров: по умолчанию цена за все — 4 € / 2 = 2 € за бустер; «1 бустер» — цена каждого.
        await until(() => !$('#bcPriceFor').hidden && /за бустер/.test($('#bcHint').innerText));
        out.totalHint = $('#bcHint').innerText;
        $('#bcPriceFor [data-for="pack"]').click();
        await until(() => /с ценника/.test($('#bcHint').innerText) && /дешевле рынка/.test($('#bcHint').innerText));
        out.hint = $('#bcHint').innerText;
        $('#bcSave').click();
        await until(() => document.querySelectorAll('[data-item]').length === 1);
        $('#bcAdd').click(); await until(() => $('#bcSet'));
        select($('#bcSet'), 'sv2'); input($('#bcPrice'), '8'); $('#bcSave').click();
        await until(() => document.querySelectorAll('[data-item]').length === 2);
        out.summary = $('#bcSummary').innerText;
        out.bestCard = document.querySelector('.purchase-pack.bc-best b')?.innerText;
        out.meta = await meta();
        // Старая запись без priceFor — цена одного бустера (обратная совместимость).
        const bc = await import('./booster-compare.js');
        const old = bc.sanitizeCompare({ v: 1, items: [{ uid: 'a', id: 'sv1', price: '49,99', qty: 6, src: 'gemini' }] })[0];
        out.risk = [[4, 5], [3.5, 5], [3, 5], [2.5, 5], [1, 5], [0, 5]].map(([p, r]) => bc.priceRisk(p, r));
        out.compat = { priceFor: old.priceFor, pack: bc.packPrice(old), total: bc.packPrice({ ...old, priceFor: 'total' }) };
        // Переключатель у сохранённого: «все 2» → 2 € за бустер, рынок пересчитан.
        const pf = document.querySelector('[data-pricefor]');
        out.itemPfHidden = [...document.querySelectorAll('[data-pricefor]')].map(e => e.hidden);
        pf.querySelector('[data-for="total"]').click();
        await until(() => /за бустер/.test(document.querySelector('[data-hint]').innerText));
        out.itemHint = document.querySelector('[data-hint]').innerText;
        out.itemSummary = $('#bcSummary').innerText;
        out.metaTotal = (await meta()).items.map(i => i.priceFor);
        pf.querySelector('[data-for="pack"]').click();
        // «Какие виды» — карты с недостающим видом, по нажатию окно карты.
        // Результат перерисовывает и конец фоновой синхронизации (refreshAfterSync, в тесте — в случайный момент):
        // раскрытый блок остаётся раскрытым, поэтому его открывают один раз, а ищут заново на каждой проверке.
        const species = () => document.querySelector('details.bc-species');
        species().open = true;
        const sp = await until(() => species()?.open && species().querySelectorAll('.tile').length && species());
        out.speciesTiles = [...sp.querySelectorAll('.tile .t')].map(e => e.innerText);
        sp.querySelector('.tile').click(); await until(() => $('#dlg').open);
        out.dlgCard = $('#dlgBody').innerText.includes(out.speciesTiles[0]); window.closeDlg();
        // Пересчёт (как после синхронизации) заменяет разметку результата, но раскрытые блоки сохраняются.
        const measured = () => document.querySelector('details[data-keep="measured"]');
        if (measured()) measured().open = true;
        const oldBox = species();
        bc.refreshBoosterResults();
        out.keptReplaced = species() !== oldBox;
        out.keptOpen = species().open;
        out.keptTiles = [...species().querySelectorAll('.tile .t')].map(e => e.innerText);
        out.keptMeasured = measured() ? measured().open : null;
        species().open = false;
        await new Promise(r => setTimeout(r, 50));   // toggle приходит задачей
        bc.refreshBoosterResults();
        out.keptClosed = !species().open;
        species().open = true;
        await new Promise(r => setTimeout(r, 50));
        // Фото пака: без ключа Gemini — только локальные кандидаты.
        $('#bcAdd').click(); await until(() => $('#bcCam'));
        const blob = await (await fetch('/pack.png')).blob();
        const dt = new DataTransfer(); dt.items.add(new File([blob], 'pack.png', { type: blob.type }));
        $('#bcCam').files = dt.files; $('#bcCam').dispatchEvent(new Event('change', { bubbles: true }));
        await until(() => document.querySelectorAll('[data-cand]').length && !/Ищу/.test($('#bcStatus').innerText), 20000);
        out.cands = [...document.querySelectorAll('[data-cand]')].map(b => b.dataset.cand);
        out.status = $('#bcStatus').innerText;
        out.selected = $('#bcSet').value;
        $('#bcCancel').click();
        sessionStorage.setItem('phase', 'reload');
        out.errors = errors;
        await fetch('/result', { method: 'POST', body: 'PHASE1 ' + JSON.stringify(out) });
        location.reload();
        return;
      }
    } catch (e) { out.fail = String(e.stack || e); }
    out.errors = errors;
    rep('RESULT ' + JSON.stringify(out));
  })();
})();
</script>'''


def pack_png(dest):
    """Пак Surging Sparks из кэша build_booster_index на сером поле; без кэша — простая картинка."""
    try:
        import build_booster_index as bb
        from PIL import Image
        import hashlib
        index = json.loads((ROOT / 'web/booster-index.json').read_text())
        tcg = next(s['tcg'] for s in index['sets'] if s['id'] == 'sv8')
        paths = [bb.CACHE / (hashlib.sha1(f'https://tcgplayer-cdn.tcgplayer.com/product/{tcg}{size}.jpg'.encode()).hexdigest() + '.img')
                 for size in ('_in_1000x1000', '_400w', '_200w')]
        img = bb.trim_white(Image.open(next(p for p in paths if p.exists())))
        canvas = Image.new('RGB', (600, 800), (120, 120, 120))
        img = img.resize((round(img.width * 700 / img.height), 700))
        canvas.paste(img, ((600 - img.width) // 2, 50))
        canvas.save(dest)
        return True
    except Exception:  # noqa: BLE001 — нет Pillow или кэша
        import zlib, struct
        w, h = 60, 100
        raw = b''.join(b'\x00' + bytes([200, 40 + y, 30] * w) for y in range(h))
        chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))  # noqa: E731
        dest.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
                         + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))
        return False


def main():
    if not Path(CHROME).exists():
        print('SKIP: нет Chrome (переменная CHROME)')
        return
    with tempfile.TemporaryDirectory(prefix='pokedex-booster-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(ROOT / 'web', new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>',
                                                     PROBE + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        (new / 'seed.html').write_text(SEED)
        real_pack = pack_png(tmp / 'pack.png')
        srv = Server(tmp)
        raw = srv.run('/new/seed.html', tmp / 'profile', timeout=60)
        phase1 = next((r for r in srv.results if r.startswith('PHASE1 ')), None)
        srv.httpd.shutdown()
    assert phase1, f'первая фаза не завершилась: {raw or srv.results}'
    p = json.loads(phase1[len('PHASE1 '):])
    assert not p.get('errors'), p['errors']
    assert p['emptyDraft'], 'пустой список должен сразу открыть форму добавления'
    assert 'с ценника' in p['hint'] and 'вручную' in p['hint'], p['hint']
    # Рыночная цена — только ориентир: 4 € против Cardmarket 5 € → дешевле на 20%; в поле не подставляется.
    assert 'за бустер' in p['totalHint'] and 'дешевле рынка на 60%' in p['totalHint'], p['totalHint']
    assert 'за бустер' not in p['hint'], p['hint']
    # −50% и ниже — вероятная подделка, −30% — проверь, −20% — ничего.
    assert 'вероятная подделка' in p['totalHint'] and 'рынка' in p['hint'] and 'проверь' not in p['hint'] and 'подделка' not in p['hint'], (p['totalHint'], p['hint'])
    assert p['risk'] == ['', 'cheap', 'cheap', 'fake', 'fake', ''], p['risk']
    assert '−60% · подделка?' in p['itemSummary'] and 'подделка?' not in p['summary'], (p['itemSummary'], p['summary'])
    assert p['itemPfHidden'] == [False, True], 'выбор «цена за» только при нескольких бустерах'
    assert 'дешевле рынка на 60%' in p['itemHint'] and '−60%' in p['itemSummary'], (p['itemHint'], p['itemSummary'])
    assert p['metaTotal'] == ['total', 'total'], p['metaTotal']
    assert p['compat'] == {'priceFor': 'pack', 'pack': 49.99, 'total': 8.33}, p['compat']
    assert 'Рынок: Cardmarket' in p['hint'] and 'дешевле рынка на 20%' in p['hint'], p['hint']
    assert 'Цена к рынку' in p['summary'] and '−20%' in p['summary'] and '−13%' in p['summary'], p['summary']
    assert 'Сравнение' in p['summary'] and 'Лучший' in p['summary'], p['summary']
    # sv1: 4·5/5 + 3·4/4 = 7 карт с новым видом за пак, 0,7 видов на 10 €·… → лучше sv2 (почти всё есть).
    assert 'Scarlet & Violet' in p['summary'].split('Лучший для living dex:')[1], p['summary']
    assert p['bestCard'] == 'Scarlet & Violet', p['bestCard']
    # sv1: все 10 карт с недостающим видом (у владельца только вид #1), по номеру вида: Pikachu #25 первым.
    assert len(p['speciesTiles']) == 10 and p['speciesTiles'][0] == 'P10', p['speciesTiles']
    assert p['dlgCard'], 'нажатие на карту открывает окно карты'
    assert p['keptReplaced'], 'пересчёт заменил разметку результата'
    assert p['keptOpen'] and p['keptTiles'] == p['speciesTiles'], ('«Какие виды» остались раскрыты после пересчёта', p['keptTiles'])
    assert p['keptMeasured'] in (None, True), 'блок «Как посчитано» остался раскрыт'
    assert p['keptClosed'], 'закрытый пользователем блок после пересчёта закрыт'
    items = p['meta']['items']
    assert p['meta']['v'] == 1 and [(i['id'], i['price'], i['qty'], i['priceFor']) for i in items] == [('sv1', '4', 2, 'pack'), ('sv2', '8', 1, 'total')], p['meta']
    assert 3 <= len(p['cands']) <= 5, p['cands']
    assert 'только локальное' in p['status'], p['status']
    assert p['selected'] == p['cands'][0]
    if real_pack:
        assert p['cands'][0] == 'sv8', f'чистый пак Surging Sparks не первый: {p["cands"]}'
    assert raw and raw.startswith('RESULT '), f'после перезагрузки нет ответа: {raw}'
    r = json.loads(raw[len('RESULT '):])
    assert not r.get('fail') and not r.get('errors'), r
    assert r['reload']['items'] == 2 and r['reload']['prices'] == ['4', '8'] and r['reload']['qty'] == ['2', '1'], r['reload']
    print(f'PASS: экран бустеров — ручное добавление, сравнение, фото без сети ({"пак sv8" if real_pack else "синтетика"}: '
          f'{",".join(p["cands"])}), сохранение после перезагрузки')


if __name__ == '__main__':
    main()
