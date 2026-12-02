"""Системная «Назад» в настоящем приложении (headless Chrome, без сети к бэкенду).

Окно карты → сет → список сетов → «Коллекция» → выход; возврат кнопкой «←» не оставляет лишнего шага;
диалог «Основы» закрывается «Назад». history.back() в Chrome — тот же popstate, что и кнопка Android.

  python3 tools/test_back_nav.py  — без Chrome тест пропускается.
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
  const guard = () => !!history.state && history.state.pokedexBack === true;
  const back = async (cond, what) => { history.back(); try { await until(cond, 4000); } catch { throw Error('после «Назад» нет: ' + what); } await sleep(50); };
  const onTab = name => $(`nav [data-tab="${name}"]`).classList.contains('on');
  addEventListener('load', async () => {
    const out = {};
    try {
      const core = await import('./core.js');
      await until(() => core.S.catalog.length);
      await sleep(100);
      out.homeGuard = guard();
      // Сеты → сет → окно карты; «Назад» снимает по одному уровню.
      tab('sets'); await until(guard);
      await until(() => $('.setrow')); $('.setrow').click();
      await until(() => $('#sgrid .tile')); $('#sgrid .tile').click();
      await until(() => $('#dlg').open); await sleep(50);
      out.len1 = history.length;
      await back(() => !$('#dlg').open, 'закрыто окно карты');
      out.setAfterDlg = !!$('#sgrid');
      out.guardAfterDlg = guard();
      await back(() => $('.setrow') && !$('#sgrid'), 'список сетов');
      out.tabAfterSet = onTab('sets');
      await back(() => onTab('home'), 'вкладка Коллекция');
      await sleep(100);
      out.homeGuard2 = guard();
      // Возврат кнопкой «←» не оставляет лишнего шага: следующий «Назад» — на Коллекцию.
      tab('sets'); await until(guard);
      await until(() => $('.setrow')); $('.setrow').click();
      await until(() => $('#back')); $('#back').click();
      await until(() => $('.setrow')); await sleep(50);
      await back(() => onTab('home'), 'Коллекция после «←»');
      out.noReopen = !$('#sgrid');
      await sleep(100);
      out.homeGuard3 = guard();
      // «Основы» поверх Коллекции: «Назад» закрывает диалог и снимает заглушку.
      $('#guideBtn').click(); await until(guard);
      const g = [...document.querySelectorAll('dialog')].find(d => d.open);
      out.guideOpen = !!g;
      await back(() => !g.open, 'закрыты «Основы»');
      await sleep(100);
      out.homeGuard4 = guard();
      out.stillHome = onTab('home') && location.pathname.endsWith('index.html');
      // Карты покемона по номеру: «Последний выпуск» со ссылкой на сет; «Назад» из сета — к поиску.
      tab('scan'); await until(() => $('#sq'));
      input('#sq', '1');
      await until(() => $('[data-latest-set]'));
      out.latest = $('.latest-release').innerText;
      $('[data-latest-set]').click();
      await until(() => $('#sgrid'));
      out.latestOpened = onTab('sets');
      await back(() => $('.setrow') && !$('#sgrid'), 'список сетов после ссылки');
      await back(() => onTab('home'), 'Коллекция после ссылки');
      tab('scan'); await until(() => $('#sq'));
      input('#sq', 'pikachu'); await sleep(50);
      out.noLatestByName = !$('[data-latest-set]');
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
    assert r['homeGuard'] is False, 'на Коллекции без диалогов «Назад» должна уходить из приложения'
    assert r['setAfterDlg'] and r['guardAfterDlg'], r
    assert r['tabAfterSet'], r
    assert r['homeGuard2'] is False and r['homeGuard3'] is False and r['homeGuard4'] is False, r
    assert r['noReopen'], r
    assert r['guideOpen'] and r['stillHome'], r
    assert r['latest'].startswith('Последний выпуск: 151 (MEW), 22 сентября 2023'), r['latest']
    assert r['latestOpened'] and r['noLatestByName'], r
    print('PASS: «Последний выпуск» по номеру покемона, ссылка на сет; «Назад» — окно карты, сет, список сетов, Коллекция, выход; «←» без лишнего шага; диалог «Основы»')


if __name__ == '__main__':
    main()
