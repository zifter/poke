"""Interface localization (web/i18n.js, the web/i18n/<code>.js dictionaries) and the English interface in headless Chrome.

Without Chrome (Node is required):
- every dictionary (LANGS) has the same keys as en, no empty values, plural forms complete per the language's
  Intl.PluralRules, {name} substitutions match, Cyrillic only in ru, long phrases translated; each language's file
  is in the service worker shell; detectLang picks a language by the browser languages;
- every t('…') / tIn(…, '…') call in web/*.js, data-i18n* in index.html, string keys from lists
  (chips, filters, statuses) and dynamic families (variants, binder kinds, the log, "Basics") exist in the dictionary.
With Chrome — the real app (modeled on test_binders_ui.py): the switch in settings turns on
English without a reload; all tabs, the card dialog, "Basics", the binder, boosters, the lot and the log
have no Cyrillic (except the «Русский» label of the switch itself); the choice is stored in meta and survives
a reload; switching back returns Russian.

  python3 tools/test_i18n.py  — without Chrome the second part is skipped.
"""
from pathlib import Path
import json, re, shutil, subprocess, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

WEB = ROOT / 'web'
CYR = re.compile('[А-Яа-яЁё]')  # cyrillic-ok: the Cyrillic range


def node(code):
    return subprocess.run(['node', '--input-type=module'], input=code, cwd=ROOT, text=True, check=True, capture_output=True).stdout


def static_checks():
    data = json.loads(node(r'''
import { DICTS, LANGS, LANG_LOCALES, loadLang, detectLang, langReviewed } from './web/i18n.js';
import { guideKeys } from './web/guide.js';
for (const code of LANGS) if (!await loadLang(code)) throw Error('dictionary did not load: ' + code);
// Plural forms: those chosen by at least one integer 0…1000 are required (fr/it/es/pt "many" is only for millions).
const forms = Object.fromEntries(LANGS.map(code => {
  const rules = new Intl.PluralRules(LANG_LOCALES[code]);
  const all = rules.resolvedOptions().pluralCategories;
  const used = new Set(Array.from({ length: 1001 }, (_, n) => rules.select(n)));
  return [code, { all, required: all.filter(f => used.has(f)) }];
}));
const detect = {
  deAT: detectLang(['de-AT', 'en']), ptPT: detectLang(['pt-PT']), zh: detectLang(['zh-CN', 'ja']), ruFirst: detectLang(['uk', 'ru-RU', 'en']),
  empty: detectLang([]), en: detectLang(['en-US']),
};
console.log(JSON.stringify({ dicts: DICTS, langs: LANGS, forms, detect, reviewed: Object.fromEntries(LANGS.map(c => [c, langReviewed(c)])), guide: guideKeys() }));
'''))
    dicts, langs = data['dicts'], data['langs']
    ru, en = dicts['ru'], dicts['en']
    assert data['detect'] == {'deAT': 'de' if 'de' in langs else 'en', 'ptPT': 'pt' if 'pt' in langs else 'en', 'zh': 'en',
                              'ruFirst': 'ru', 'empty': 'en', 'en': 'en'}, data['detect']
    assert {'en', 'ru'} <= set(langs)
    files = sorted(f.stem for f in (WEB / 'i18n').glob('*.js'))
    assert files == sorted(langs), f'web/i18n files {files} ≠ LANGS {sorted(langs)}'
    shell = (WEB / 'sw.js').read_text()
    for code in langs:
        assert f"'i18n/{code}.js'" in shell, f'web/sw.js: i18n/{code}.js is missing from SHELL_FILES (offline)'
    names = lambda v: set(re.findall(r'\{(\w+)\}', v if isinstance(v, str) else ' '.join(v.values())))
    for code in langs:
        d = dicts[code]
        assert set(d) == set(en), f'{code}: keys differ from en: extra {sorted(set(d) - set(en))[:10]}, missing {sorted(set(en) - set(d))[:10]}'
        forms = data['forms'][code]
        same = 0
        for k, v in d.items():
            if isinstance(v, dict):
                assert set(forms['required']) <= set(v) <= set(forms['all']), f'{code} {k}: plural forms {sorted(v)}, required {forms["required"]} (allowed {forms["all"]})'
                assert all(isinstance(x, str) and x.strip() for x in v.values()), f'{code} {k}: an empty form'
                assert all('{n}' in x for x in v.values()), f'{code} {k}: a form without {{n}}'
            else:
                assert isinstance(v, str) and v.strip(), f'{code} {k}: an empty value'
            assert names(v) == names(en[k]), f'{code} {k}: substitutions {names(v)} ≠ en {names(en[k])}'
            assert isinstance(v, dict) == isinstance(en[k], dict), f'{code} {k}: plural in one language only'
            text = v if isinstance(v, str) else ' '.join(v.values())
            if code != 'ru':
                assert not CYR.search(text), f'{code} {k}: Cyrillic in the translation: {text!r}'
            if code != 'en' and v == en[k] and len(str(v).split()) >= 4:
                same += 1
        # Untranslated phrases: long strings equal to the English ones (names and terms are shorter).
        assert code == 'en' or same <= len(en) * 0.03, f'{code}: {same} phrases not translated (equal to en)'
    assert data['reviewed']['en'] and data['reviewed']['ru']

    used = {}
    for f in sorted(WEB.glob('*.js')):
        src = f.read_text()
        for m in re.finditer(r"""\b(?:t\(|tIn\(\s*'\w+'\s*,)\s*(['"`])([^'"`$]+)\1""", src):
            used.setdefault(m.group(2), f.name)
        # Keys as strings in label lists: ['value', 'sort.value'], { k: 'photo.localDone' }…
        for m in re.finditer(r"""['"]([a-z]+(?:\.[A-Za-z0-9-]+)+)['"]""", src):
            key = m.group(1)
            if key.split('.')[0] in {k.split('.')[0] for k in ru} and not re.search(r'\.(js|json|png|jpg|css|html|webmanifest|io|com|net|dev)$', key):
                used.setdefault(key, f.name)
    for m in re.finditer(r'data-i18n(?:-title|-aria)?="([^"]+)"', (WEB / 'index.html').read_text()):
        used.setdefault(m.group(1), 'index.html')
    # The static index.html text (visible before the modules start) matches the Russian dictionary.
    for tag in re.finditer(r'<[a-z]+\b([^>]*data-i18n[^>]*)>([^<]*)', (WEB / 'index.html').read_text()):
        attrs, text = tag.group(1), tag.group(2)
        pairs = {'data-i18n': text, 'data-i18n-title': re.search(r'\btitle="([^"]*)"', attrs), 'data-i18n-aria': re.search(r'aria-label="([^"]*)"', attrs)}
        for name, value in pairs.items():
            key = re.search(name + r'="([^"]+)"', attrs)
            if key:
                value = value if isinstance(value, str) else value and value.group(1)
                assert value == ru.get(key.group(1)), f'index.html {name}={key.group(1)}: {value!r} ≠ dictionary {ru.get(key.group(1))!r}'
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
    assert not missing, f'keys missing from the dictionary: {missing}'
    assert len(used) > 300, f'suspiciously few keys found: {len(used)}'
    print(f'PASS: dictionaries {", ".join(langs)} — {len(en)} keys, plural forms, substitutions, no Cyrillic outside ru; '
          f'{len(used)} used keys exist')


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
  const CYR = /[А-Яа-яЁё]/;  // cyrillic-ok: the Cyrillic range
  // Visible text and labels (aria-label, title, placeholder, option) — except the «Русский» label of the switch.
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
  function openTab(name) {
    if (name === 'sets' || name === 'dex') {
      $('nav [data-tab=home]').click();
    }
    document.querySelector(`[data-tab="${name}"]`).click();
  }
  const tab = async (name, text) => { openTab(name); await until(() => text.test($('#view').innerText)); await sleep(150); };
  addEventListener('load', async () => {
    const out = { bad: [] };
    const check = (where, root) => { out.bad.push(...cyrillic(where, root)); };
    try {
      const phase = await meta('lang');
      if (phase !== 'en') {
        // Phase 1: Russian by default → switching to English in settings.
        await until(() => /Моя коллекция/.test($('#view').innerText));  // cyrillic-ok: Russian UI
        out.ruDefault = document.documentElement.lang;
        $('#gear').click();
        await until(() => $('#dlg').open && $('[data-lang="en"]'));
        if (document.activeElement !== $('#sClose')) throw Error('unsafe initial focus');
        $('[data-setting=recognition]').click();
        if ($('#sTrain').checked) throw Error('training requires opt-in');
        $('#sTrain').click();
        await until(() => !$('#sTrain').disabled);
        if (await meta('trainingUpload') !== true) throw Error('training opt-in not saved');
        $('#sModel').value = 'draft-model';
        $('#sBack').click();
        if (document.activeElement !== $('[data-setting=recognition]')) throw Error('lost row focus');
        $('[data-setting=language]').click();
        if (document.querySelectorAll('[data-lang]').length !== 9) throw Error('language list');
        $('[data-lang="en"]').click();
        await until(() => /Settings/.test($('#dlgBody').innerText) && $('[data-lang="en"]').classList.contains('on'));
        $('[data-setting=recognition]').click();
        if (!$('#sTrain').checked) throw Error('lost training consent');
        $('#sTrain').click();
        await until(() => !$('#sTrain').disabled);
        if (await meta('trainingUpload') !== false) throw Error('training opt-out not saved');
        out.draftKept = $('#sModel').value;
        $('#sBack').click();
        out.htmlLang = document.documentElement.lang;
        check('settings', $('#dlgBody'));
        $('#sClose').click();
        await until(() => !$('#dlg').open);
        out.homeText = $('#view').innerText.slice(0, 40);
        check('header+nav', document.querySelector('header'));
        check('nav', document.querySelector('nav'));
        await until(() => $('#homeSearch'));
        check('home', $('#view'));
        $('nav [data-tab=binders]').click();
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
        // Scan: photo, code and number, list.
        await tab('scan', /Add a card/);
        await until(() => $('#camBtn'));
        if (!$('[data-mode]').matches('[data-mode=photo].on')) throw Error('Photo must be first and active');
        check('scan photo', $('#view'));
        $('[data-mode=lookup]').click();
        $('#sq').value = 'MEW 25'; $('#sq').dispatchEvent(new Event('input'));
        await until(() => document.querySelector('#sres .tile'));
        check('scan lookup', $('#view'));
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
        // Dex, wishlist, sets.
        await tab('dex', /species/);
        check('dex', $('#view'));
        out.navEn = document.querySelector('nav').innerText.replace(/\s+/g, ' ').trim();
        out.dexText = $('#view').innerText;
        await tab('wish', /to buy/);
        out.wish = $('#view').innerText;
        check('wishlist', $('#view'));
        await tab('sets', /sets in the catalog/);
        check('sets', $('#view'));
        document.querySelector('.setrow[data-set="sv3pt5"]').click();
        await until(() => $('#sgrid .tile'));
        check('set', $('#view'));
        // The card dialog and "Basics" over it.
        [...document.querySelectorAll('#sgrid .tile')].find(el => /Pikachu/.test(el.innerText)).click();
        await until(() => $('#dlg').open && $('#bAdd'));
        out.cardDlg = $('#dlgBody').innerText;
        check('card dialog', $('#dlgBody'));
        $('#cardReference').open = true;
        $('#hist').click();
        await until(() => !/Loading/.test($('#histBox').innerText) && $('#histBox').innerText.trim());
        check('price history', $('#histBox'));
        document.querySelector('.guide-q').click();
        await until(() => $('#guide')?.open);
        check('guide', $('#guide'));
        $('#guide .guide-close').click();
        $('#dlgBody .btn[onclick]').click();
        await until(() => !$('#dlg').open);
        // Purchase evaluation: boosters and a lot.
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
        // Log: adding a card and a sync error (the reason is written in Russian, shown in English).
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
      // Phase 2: after a reload the language is kept; back to Russian without a reload.
      await until(() => /My collection/.test($('#view').innerText));
      out.reloadLang = document.documentElement.lang;
      check('home after reload', $('#view'));
      // Exercise the same language switch with a connected account and safe initial focus.
      const profile = { account: 'demo', email: 'alex@example.org', spreadsheetId: 'demo' };
      const { setMeta } = await import('./core.js');
      await setMeta('driveProfile', profile);
      const realFetch = window.fetch;
      window.fetch = (url, opts) => String(url).endsWith('/drive/session')
        ? Response.json({ enabled: true, ...profile }) : realFetch(url, opts);
      $('#gear').click();
      await until(() => $('#dlg').open && $('[data-lang="ru"]'));
      if (document.activeElement !== $('#sClose') || $('#sReset')) throw Error('unsafe account index');
      $('[data-setting=drive]').click();
      if (document.activeElement !== $('#sBack') || $('#driveStart') || !$('#driveLogout') || !$('#driveDisconnect')
          || !$('#dlg').innerText.includes(profile.email) || $('#dlg').innerText.includes('Connect Google Drive')) throw Error('account screen');
      const confirmations = [];
      window.confirm = text => { confirmations.push(text); return false; };
      $('#driveLogout').click();
      $('#driveDisconnect').click();
      if (new Set(confirmations).size !== 2) throw Error('missing account confirmations');
      const cancel = new Event('cancel', { cancelable: true });
      $('#dlg').dispatchEvent(cancel);
      if (!cancel.defaultPrevented || document.activeElement !== $('[data-setting=drive]')) throw Error('settings back');
      $('[data-setting=language]').click();
      $('[data-lang="ru"]').click();
      await until(() => /Настройки/.test($('#dlgBody').innerText));  // cyrillic-ok: Russian UI
      $('#sClose').click();
      await until(() => /Моя коллекция/.test($('#view').innerText));  // cyrillic-ok: Russian UI
      out.backLang = document.documentElement.lang;
      out.navRu = [...document.querySelectorAll('nav [data-i18n]')].map(el => el.textContent).join(' ');
      out.saved = await meta('lang');
    } catch (e) { out.fail = String(e.stack || e); }
    rep('RESULT ' + JSON.stringify({ phase: 2, ...out, errors }));
  });
})();
</script>'''


def chrome_checks():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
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
        proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                 f'--user-data-dir={tmp / "profile"}', f'http://127.0.0.1:{srv.port}/new/seed.html'])
        try:
            end, results = time.time() + 120, []
            while time.time() < end:
                results = [json.loads(r[len('RESULT '):]) for r in srv.results if r.startswith('RESULT ')]
                if any(r['phase'] == 2 for r in results) or any(r.get('fail') for r in results) or any(r.startswith('SEEDERR') for r in srv.results):
                    break
                time.sleep(0.3)
        finally:
            stop_chrome(proc)
            srv.httpd.shutdown()
    assert not any(r.startswith('SEEDERR') for r in srv.results), srv.results
    p1 = next((r for r in results if r['phase'] == 1), None)
    p2 = next((r for r in results if r['phase'] == 2), None)
    assert p1 and p2, f'no response: {results or srv.results}'
    for r in (p1, p2):
        assert not r.get('fail'), r
        assert not r['errors'], r['errors']
    assert p1['ruDefault'] == 'ru' and p1['htmlLang'] == 'en', p1
    assert p1['draftKept'] == 'draft-model', 'an unsaved settings field was lost on a language change'
    assert p1['homeText'].startswith('My collection'), p1['homeText']
    assert not p1['bad'], 'Cyrillic in the English interface:\n' + '\n'.join(p1['bad'])
    assert p1['binderPage'] == 'p. 1 of 29', p1['binderPage']
    assert 'Found 1 of 3' in p1['review'] and 'card not found' in p1['review'], p1['review']
    assert p1['reviewVariant'] == 'reverse holo', p1['reviewVariant']
    assert '1 card to buy' in p1['wish'], p1['wish']
    # The app interface uses the neutral "Dex" name, not the brand name.
    assert 'Dex' in p1['navEn'].split() and 'Pokédex' not in p1['navEn'] + p1['dexText'], (p1['navEn'], p1['dexText'])
    assert '€1.50' in p1['cardDlg'] and 'Reverse' in p1['cardDlg'] and 'p. 3, pocket 7' in p1['cardDlg'], p1['cardDlg']
    assert 'Sync could not be completed' in p1['log'] or 'Offline. Changes stay' in p1['log'], p1['log']
    assert p1['saved'] == 'en', p1['saved']
    assert not p2['bad'], p2['bad']
    assert p2['reloadLang'] == 'en' and p2['backLang'] == 'ru' and p2['saved'] == 'ru', p2
    assert p2['navRu'] == 'Коллекция Скан Декс Биндеры Вишлист', p2['navRu']  # cyrillic-ok: Russian UI
    print('PASS: Chrome — the language switch in settings, English without a reload on all tabs, '
          'in the card dialog, "Basics", the binder, boosters, the lot and the log; the choice in meta survives a reload; back to Russian')


DETECT = r'''<script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
const meta = key => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').get(key); q.onsuccess = () => { ok(q.result && q.result.value); r.result.close(); }; }; });
try {
  for (let i = 0; i < 150 && !(await meta('lang')); i++) await new Promise(r => setTimeout(r, 100));
  await new Promise(r => setTimeout(r, 500));
  // A narrow screen (320 px): the page is not wider than the window, navigation and header labels do not overflow their buttons (by how many px).
  const clipped = [...document.querySelectorAll('nav button, header button, header h1')].map(el => [el.textContent.trim(), el.scrollWidth - el.clientWidth]).filter(([, d]) => d > 0);
  rep('RESULT ' + JSON.stringify({ html: document.documentElement.lang, saved: await meta('lang'), nav: document.querySelector('nav').innerText.replace(/\s+/g, ' ').trim(),
    width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth, clipped }));
} catch (e) { rep('RESULT ' + JSON.stringify({ fail: String(e.stack || e) })); }
</script>'''

# A clean profile without a language choice: the interface language follows the browser language and is saved in meta.
DETECT_CASES = (('en-US,en', 'en', 'Collection'), ('ru-RU,ru', 'ru', 'Коллекция'), ('ja-JP,ja', 'en', 'Collection'),  # cyrillic-ok: Russian UI
                ('de-AT,de', 'de', 'Sammlung'), ('fr-BE', 'fr', 'Collection'), ('it-IT', 'it', 'Collezione'), ('es-MX', 'es', 'Colección'),
                ('pl-PL', 'pl', 'Kolekcja'), ('el-GR', 'el', 'Συλλογή'), ('pt-PT', 'pt', 'Coleção'))


def detect_checks():
    if not Path(CHROME).exists():
        return
    import time
    with tempfile.TemporaryDirectory(prefix='pokedex-i18n-detect-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(WEB, new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('</body>', DETECT + '</body>'))
        (new / 'sw.js').write_text('')
        # The headless Chrome window is no narrower than ~500 px, so a 320 px phone is an iframe of that width.
        (new / 'frame.html').write_text('<!doctype html><body style="margin:0"><iframe src="index.html" width="320" height="760" style="border:0"></iframe>')
        srv = Server(tmp)
        try:
            for i, (accept, want, nav) in enumerate(DETECT_CASES):
                srv.results.clear()
                proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                      f'--accept-lang={accept}', f'--user-data-dir={tmp / f"profile{i}"}',
                                      f'http://127.0.0.1:{srv.port}/new/frame.html'])
                try:
                    end = time.time() + 40
                    while time.time() < end and not any(r.startswith('RESULT ') for r in srv.results):
                        time.sleep(0.2)
                finally:
                    stop_chrome(proc)
                res = next((json.loads(r[7:]) for r in srv.results if r.startswith('RESULT ')), None)
                assert res and not res.get('fail'), (accept, res or srv.results)
                assert res['html'] == want and res['saved'] == want and nav in res['nav'], (accept, res)
                # Up to 4 px of a label overflowing its button is not visible (neighboring labels are shorter); the Russian «Коллекция» — 2 px.
                too_wide = [c for c in res['clipped'] if c[1] > 4]
                assert res['width'] == 320 and not res['overflow'] and not too_wide, f'{want}: the text does not fit at 320 px: {res}'
        finally:
            srv.httpd.shutdown()
    print('PASS: Chrome — a new device\'s language by the browser language (' + ', '.join(f'{a.split(",")[0]} → {w}' for a, w, _ in DETECT_CASES) + '), '
          'the choice is saved, the header and navigation fit at 320 px')


if __name__ == '__main__':
    static_checks()
    chrome_checks()
    detect_checks()
