"""Локализация интерфейса (web/i18n.js): словари ru/en и английский интерфейс в headless Chrome.

Без Chrome (Node обязателен):
- в словарях ru и en одинаковые ключи, нет пустых значений, формы чисел полные (ru: one/few/many/other,
  en: one/other), подстановки {name} совпадают, в английском нет кириллицы;
- каждый вызов t('…') / tIn(…, '…') в web/*.js, data-i18n* в index.html, ключи-строки из списков
  (чипы, фильтры, статусы) и динамические семейства (варианты, виды биндеров, журнал, «Основы») есть в словаре.
С Chrome — настоящее приложение (по образцу test_binders_ui.py): переключатель в настройках включает
английский без перезагрузки; на всех вкладках, в окне карты, «Основах», биндере, бустерах, лоте и журнале
нет кириллицы (кроме подписи «Русский» у самого переключателя); выбор хранится в meta и переживает
перезагрузку; обратное переключение возвращает русский.

  python3 tools/test_i18n.py  — без Chrome вторая часть пропускается.
"""
from pathlib import Path
import json, re, shutil, subprocess, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server  # noqa: E402

WEB = ROOT / 'web'
CYR = re.compile('[А-Яа-яЁё]')


def node(code):
    return subprocess.run(['node', '--input-type=module'], input=code, cwd=ROOT, text=True, check=True, capture_output=True).stdout


def static_checks():
    data = json.loads(node(r'''
import { DICTS } from './web/i18n.js';
import { guideKeys } from './web/guide.js';
console.log(JSON.stringify({ dicts: DICTS, guide: guideKeys() }));
'''))
    ru, en = data['dicts']['ru'], data['dicts']['en']
    assert set(ru) == set(en), f'ключи расходятся: только ru {sorted(set(ru) - set(en))}, только en {sorted(set(en) - set(ru))}'
    forms = {'ru': {'one', 'few', 'many', 'other'}, 'en': {'one', 'other'}}
    names = lambda v: set(re.findall(r'\{(\w+)\}', v if isinstance(v, str) else ' '.join(v.values())))
    for code, d in (('ru', ru), ('en', en)):
        for k, v in d.items():
            if isinstance(v, dict):
                assert set(v) == forms[code], f'{code} {k}: формы числа {sorted(v)}, нужны {sorted(forms[code])}'
                assert all(isinstance(x, str) and x.strip() for x in v.values()), f'{code} {k}: пустая форма'
                assert all('{n}' in x for x in v.values()), f'{code} {k}: форма без {{n}}'
            else:
                assert isinstance(v, str) and v.strip(), f'{code} {k}: пустое значение'
    for k in ru:
        assert names(ru[k]) == names(en[k]), f'{k}: подстановки ru {names(ru[k])} ≠ en {names(en[k])}'
        assert isinstance(ru[k], dict) == isinstance(en[k], dict), f'{k}: число только в одном языке'
        text = en[k] if isinstance(en[k], str) else ' '.join(en[k].values())
        assert not CYR.search(text), f'en {k}: кириллица в переводе: {text!r}'

    used = {}
    for f in sorted(WEB.glob('*.js')):
        src = f.read_text()
        for m in re.finditer(r"""\b(?:t\(|tIn\(\s*'\w+'\s*,)\s*(['"`])([^'"`$]+)\1""", src):
            used.setdefault(m.group(2), f.name)
        # Ключи строками в списках подписей: ['value', 'sort.value'], { k: 'photo.localDone' }…
        for m in re.finditer(r"""['"]([a-z]+(?:\.[A-Za-z0-9-]+)+)['"]""", src):
            key = m.group(1)
            if key.split('.')[0] in {k.split('.')[0] for k in ru} and not re.search(r'\.(js|json|png|jpg|html|webmanifest|io|com|net|dev)$', key):
                used.setdefault(key, f.name)
    for m in re.finditer(r'data-i18n(?:-title|-aria)?="([^"]+)"', (WEB / 'index.html').read_text()):
        used.setdefault(m.group(1), 'index.html')
    # Статичный текст index.html (виден до запуска модулей) совпадает с русским словарём.
    for tag in re.finditer(r'<[a-z]+\b([^>]*data-i18n[^>]*)>([^<]*)', (WEB / 'index.html').read_text()):
        attrs, text = tag.group(1), tag.group(2)
        pairs = {'data-i18n': text, 'data-i18n-title': re.search(r'\btitle="([^"]*)"', attrs), 'data-i18n-aria': re.search(r'aria-label="([^"]*)"', attrs)}
        for name, value in pairs.items():
            key = re.search(name + r'="([^"]+)"', attrs)
            if key:
                value = value if isinstance(value, str) else value and value.group(1)
                assert value == ru.get(key.group(1)), f'index.html {name}={key.group(1)}: {value!r} ≠ словарь {ru.get(key.group(1))!r}'
    for v in ('normal', 'holo', 'reverse', 'promo'):
        used.setdefault('v.' + v, 'app.js'); used.setdefault('variant.' + v, 'app.js')
    for k in ('dex', 'set', 'free'):
        used.setdefault('binder.kind.' + k, 'binders.js')
    app = (WEB / 'app.js').read_text()
    for name, prefix in (('LOG_TITLES', 'log.title.'), ('LOG_JOBS', 'log.job.')):
        ids = re.findall(r"'(\w+)'", re.search(name + r' = \[([^\]]+)\]', app).group(1))
        assert ids, name
        for i in ids:
            used.setdefault(prefix + i, 'app.js')
    for k in data['guide']:
        used.setdefault(k, 'guide.js')
    missing = sorted(f"{k} ({f})" for k, f in used.items() if k not in ru and not k.endswith("."))
    assert not missing, f'ключей нет в словаре: {missing}'
    assert len(used) > 300, f'нашлось подозрительно мало ключей: {len(used)}'
    print(f'PASS: словари ru/en — {len(ru)} ключей, формы чисел, подстановки, без кириллицы в en; '
          f'{len(used)} используемых ключей существуют')


dex = [json.loads(m) for m in re.findall(r'^\[\d+, "[^"]*", \d+\]', (ROOT / 'src/DexData.js').read_text(), re.M)]

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  await idb.putMany('catalog', [
    { id: 'sv3pt5-25', set_id: 'sv3pt5', number: '25', name: 'Pikachu', dex: '25', image: '', rarity: 'Common', cm_trend: 1.5, tcg_market: 2 },
    { id: 'sv3pt5-6', set_id: 'sv3pt5', number: '6', name: 'Charizard ex', dex: '6', image: '', rarity: 'Double Rare', cm_trend: 20 },
    { id: 'sv3pt5-1', set_id: 'sv3pt5', number: '1', name: 'Bulbasaur', dex: '1', image: '', rarity: 'Common' },
    { id: 'me5-12', set_id: 'me5', number: '12', name: 'Armarouge', dex: '936', image: '', rarity: 'Rare', cm_trend: 0.3 }]);
  await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22'], ['me5', 'Pitch Black', 'Mega Evolution', 'PBL', 84, 129, '2025/11/14']]);
  await setMeta('dex', DEX);
  await setMeta('syncUrl', 'http://127.0.0.1:9/unreachable');
  await setMeta('token', 'x');
  await idb.putMany('cards', [{ uid: 'u-pika', card_id: 'sv3pt5-25', name: 'Pikachu', set_id: 'sv3pt5', number: '25', dex: '25', qty: 2,
    variant: 'reverse', condition: 'NM', in_binder: true, image: '', updated_at: 1, synced_at: 1, dirty: 0, added_at: 1 }]);
  await idb.putMany('wishlist', [{ uid: 'wish:sv3pt5-6', card_id: 'sv3pt5-6', name: 'Charizard ex', set_id: 'sv3pt5', set_name: '151', number: '6',
    image: '', max_price: '', note: '', added_at: 1, updated_at: 1, deleted: false, dirty: 0 }]);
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
  const until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = () => { let v; try { v = f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 100); }; k(); });
  const meta = key => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').get(key); q.onsuccess = () => { ok(q.result && q.result.value); r.result.close(); }; }; });
  const CYR = /[А-Яа-яЁё]/;
  // Видимый текст и подписи (aria-label, title, placeholder, option) — кроме подписи «Русский» у переключателя.
  const cyrillic = (where, root = document.body) => {
    const bad = [];
    const skip = el => el.closest('[lang="ru"]');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) {
      const el = n.parentElement;
      if (!el || skip(el) || el.closest('script, style') || !CYR.test(n.textContent)) continue;
      if (el.closest('option') || el.getClientRects().length) bad.push(n.textContent.trim().slice(0, 80));
    }
    root.querySelectorAll('[aria-label], [title], [placeholder], [data-failed]').forEach(el => {
      if (skip(el)) return;
      for (const a of ['aria-label', 'title', 'placeholder']) if (CYR.test(el.getAttribute(a) || '')) bad.push(a + ': ' + el.getAttribute(a));
    });
    return bad.length ? [where + ': ' + [...new Set(bad)].slice(0, 6).join(' | ')] : [];
  };
  const tab = async (name, text) => { document.querySelector(`nav [data-tab="${name}"]`).click(); await until(() => text.test($('#view').innerText)); await sleep(150); };
  addEventListener('load', async () => {
    const out = { bad: [] };
    const check = (where, root) => { out.bad.push(...cyrillic(where, root)); };
    try {
      const phase = await meta('lang');
      if (phase !== 'en') {
        // Фаза 1: русский по умолчанию → переключение на английский в настройках.
        await until(() => /Моя коллекция/.test($('#view').innerText));
        out.ruDefault = document.documentElement.lang;
        $('#gear').click();
        await until(() => $('#dlg').open && $('[data-lang="en"]'));
        $('#sUrl').value = 'http://127.0.0.1:9/draft';
        $('[data-lang="en"]').click();
        await until(() => /Settings/.test($('#dlgBody').innerText) && $('[data-lang="en"]').classList.contains('on'));
        out.draftKept = $('#sUrl').value;
        out.htmlLang = document.documentElement.lang;
        check('settings', $('#dlgBody'));
        $('#dlgBody .btn:not(.primary)[onclick]').click();
        await until(() => !$('#dlg').open);
        out.homeText = $('#view').innerText.slice(0, 40);
        check('header+nav', document.querySelector('header'));
        check('nav', document.querySelector('nav'));
        await until(() => $('#binderPresets'));
        check('home', $('#view'));
        $('#binderPresets').click();
        await until(() => document.querySelectorAll('[data-open-binder]').length === 5);
        check('home binders', $('#view'));
        document.querySelector('[data-open-binder]').click();
        await until(() => $('#binderView')?.open && ($('#bvStage canvas') || $('#bvStage .flat-spread')));
        await sleep(300);
        out.binderPage = $('#bvPage').innerText;
        check('binder view', $('#binderView'));
        $('#bvEdit').click();
        await until(() => $('#binderForm'));
        check('binder editor', $('#binderForm'));
        $('#bfCancel').click();
        // Скан: код и номер, фото, список.
        await tab('scan', /Add a card/);
        $('#sq').value = 'MEW 25'; $('#sq').dispatchEvent(new Event('input'));
        await until(() => document.querySelector('#sres .tile'));
        check('scan lookup', $('#view'));
        document.querySelector('[data-mode="photo"]').click();
        await until(() => $('#cam'));
        check('scan photo', $('#view'));
        document.querySelector('[data-mode="bulk"]').click();
        await until(() => $('#bulkText'));
        $('#bulkText').value = 'MEW 25 reverse\nPBL 99\nnonsense'; $('#bulkText').dispatchEvent(new Event('input'));
        $('#bulkGo').click();
        await until(() => document.querySelector('.rv'));
        out.review = $('#review').innerText;
        out.reviewVariant = document.querySelector('.rvVar').selectedOptions[0].textContent;
        check('scan bulk review', $('#view'));
        $('#rvAdd').click();
        await until(() => /Added: 1/.test($('#toast').innerText));
        check('toast', $('#toast'));
        // Покедекс, вишлист, сеты.
        await tab('dex', /species/);
        check('dex', $('#view'));
        await tab('wish', /to buy/);
        out.wish = $('#view').innerText;
        check('wishlist', $('#view'));
        await tab('sets', /sets in the catalog/);
        check('sets', $('#view'));
        document.querySelector('.setrow[data-set="sv3pt5"]').click();
        await until(() => $('#sgrid .tile'));
        check('set', $('#view'));
        // Окно карты и «Основы» поверх него.
        [...document.querySelectorAll('#sgrid .tile')].find(el => /Pikachu/.test(el.innerText)).click();
        await until(() => $('#dlg').open && $('#bAdd'));
        out.cardDlg = $('#dlgBody').innerText;
        check('card dialog', $('#dlgBody'));
        $('#hist').click();
        await until(() => !/Loading/.test($('#histBox').innerText) && $('#histBox').innerText.trim());
        check('price history', $('#histBox'));
        document.querySelector('.guide-q').click();
        await until(() => $('#guide')?.open);
        check('guide', $('#guide'));
        $('#guide .guide-close').click();
        $('#dlgBody .btn[onclick]').click();
        await until(() => !$('#dlg').open);
        // Оценка покупки: бустеры и лот.
        $('#purchaseOpen').click();
        await until(() => $('#bcSummary') && $('[data-item]'));
        await sleep(300);
        check('boosters', $('#view'));
        document.querySelector('[data-purchase-mode="lot"]').click();
        await until(() => $('#lotForm'));
        $('#lotText').value = 'MEW 25\nMEW 6\nPBL 99'; $('#lotText').dispatchEvent(new Event('input'));
        $('#lotPrice').value = '5'; $('#lotPrice').dispatchEvent(new Event('input'));
        $('#lotForm').requestSubmit();
        await until(() => $('#lotResult').innerText.trim());
        check('lot', $('#view'));
        $('#purchaseBack').click();
        // Журнал: добавление карты и ошибка синхронизации (причина записана по-русски, показ — на английском).
        await tab('activity', /Log/);
        $('#activityFilter').value = 'all'; $('#activityFilter').dispatchEvent(new Event('change'));
        await until(() => /Sync error/.test($('#view').innerText), 15000);
        out.log = $('#view').innerText.slice(0, 600);
        check('activity', $('#view'));
        out.saved = await meta('lang');
        rep('RESULT ' + JSON.stringify({ phase: 1, ...out, errors }));
        location.reload();
        return;
      }
      // Фаза 2: после перезагрузки язык сохранён; обратно на русский без перезагрузки.
      await until(() => /My collection/.test($('#view').innerText));
      out.reloadLang = document.documentElement.lang;
      check('home after reload', $('#view'));
      $('#gear').click();
      await until(() => $('#dlg').open && $('[data-lang="ru"]'));
      $('[data-lang="ru"]').click();
      await until(() => /Настройки/.test($('#dlgBody').innerText));
      $('#dlgBody .btn:not(.primary)[onclick]').click();
      await until(() => /Моя коллекция/.test($('#view').innerText));
      out.backLang = document.documentElement.lang;
      out.navRu = document.querySelector('nav').innerText.replace(/\s+/g, ' ').trim();
      out.saved = await meta('lang');
    } catch (e) { out.fail = String(e.stack || e); }
    rep('RESULT ' + JSON.stringify({ phase: 2, ...out, errors }));
  });
})();
</script>'''


def chrome_checks():
    if not Path(CHROME).exists():
        print('SKIP: нет Chrome (переменная CHROME)')
        return
    with tempfile.TemporaryDirectory(prefix='pokedex-i18n-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(WEB, new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>', PROBE + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        (new / 'seed.html').write_text(SEED.replace('DEX', json.dumps(dex)))
        srv = Server(tmp)
        import time
        proc = subprocess.Popen([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                 f'--user-data-dir={tmp / "profile"}', f'http://127.0.0.1:{srv.port}/new/seed.html'],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            end, results = time.time() + 120, []
            while time.time() < end:
                results = [json.loads(r[len('RESULT '):]) for r in srv.results if r.startswith('RESULT ')]
                if any(r['phase'] == 2 for r in results) or any(r.get('fail') for r in results) or any(r.startswith('SEEDERR') for r in srv.results):
                    break
                time.sleep(0.3)
        finally:
            proc.terminate()
            proc.wait(10)
            srv.httpd.shutdown()
    assert not any(r.startswith('SEEDERR') for r in srv.results), srv.results
    p1 = next((r for r in results if r['phase'] == 1), None)
    p2 = next((r for r in results if r['phase'] == 2), None)
    assert p1 and p2, f'нет ответа: {results or srv.results}'
    for r in (p1, p2):
        assert not r.get('fail'), r
        assert not r['errors'], r['errors']
    assert p1['ruDefault'] == 'ru' and p1['htmlLang'] == 'en', p1
    assert p1['draftKept'] == 'http://127.0.0.1:9/draft', 'несохранённое поле настроек потеряно при смене языка'
    assert p1['homeText'].startswith('My collection'), p1['homeText']
    assert not p1['bad'], 'кириллица в английском интерфейсе:\n' + '\n'.join(p1['bad'])
    assert p1['binderPage'] == 'p. 1 of 29', p1['binderPage']
    assert 'Found 1 of 3' in p1['review'] and 'card not found' in p1['review'], p1['review']
    assert p1['reviewVariant'] == 'reverse holo', p1['reviewVariant']
    assert '1 card to buy' in p1['wish'], p1['wish']
    assert '€1.50' in p1['cardDlg'] and 'Reverse' in p1['cardDlg'] and 'p. 3, pocket 7' in p1['cardDlg'], p1['cardDlg']
    assert 'Sync could not be completed' in p1['log'] or 'Offline. Changes stay' in p1['log'], p1['log']
    assert p1['saved'] == 'en', p1['saved']
    assert not p2['bad'], p2['bad']
    assert p2['reloadLang'] == 'en' and p2['backLang'] == 'ru' and p2['saved'] == 'ru', p2
    assert p2['navRu'] == 'Коллекция Скан Покедекс Сеты Вишлист Журнал', p2['navRu']
    print('PASS: Chrome — переключатель языка в настройках, английский без перезагрузки на всех вкладках, '
          'в окне карты, «Основах», биндере, бустерах, лоте и журнале; выбор в meta переживает перезагрузку; обратно на русский')


if __name__ == '__main__':
    static_checks()
    chrome_checks()
