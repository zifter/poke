"""Обратная совместимость PWA: обновление с прошлых версий на старых данных (headless Chrome).

Для каждой прошлой версии IndexedDB берётся последний коммит с этой версией из git: её же
кодом (web/core.js того коммита) записываются каталог, настройки, синхронизированная
и неотправленная строки коллекции. Затем в том же origin открывается текущее приложение.
Проверяется: база перешла на текущую версию, все хранилища есть, данные и признак dirty
не потеряны, коллекция показана, ошибок JS нет. Отдельно — обновление, которое держит
открытая старая копия: приложение ждёт и открывается само, без перезапуска.

  python3 tools/test_upgrade.py [git-ref ...]   — дополнительно проверить переход с этих коммитов
  CHROME=/path/to/chrome — другой браузер; без Chrome тест пропускается.
"""
from pathlib import Path
import http.server, json, os, re, shutil, signal, subprocess, sys, tempfile, threading, time

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get('CHROME', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')


def git(*a):
    return subprocess.run(['git', '-C', str(ROOT), *a], check=True, capture_output=True, text=True).stdout


def launch_chrome(args, **kw):
    """Chrome в своей группе процессов: stop_chrome завершает и браузер, и его дочерние процессы.

    Язык браузера — русский, если тест не задал свой --accept-lang: без сохранённого выбора приложение берёт язык
    интерфейса из языка браузера, а проверки интерфейса написаны по русским подписям."""
    if not any(str(a).startswith('--accept-lang') for a in args):
        args = [*args[:1], '--accept-lang=ru-RU,ru', *args[1:]]
    return subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, **kw)


def group_alive(pgid):
    """Есть ли в группе живые процессы. Зомби не в счёт: в контейнере CI их некому прибрать, а писать они не могут."""
    if Path('/proc/self/stat').exists():
        for stat in Path('/proc').glob('[0-9]*/stat'):
            try:
                fields = stat.read_text().rsplit(')', 1)[1].split()
            except OSError:
                continue
            if fields[0] != 'Z' and int(fields[2]) == pgid:
                return True
        return False
    try:
        os.killpg(pgid, 0)
        return True
    except (ProcessLookupError, PermissionError):   # macOS отвечает EPERM, когда в группе не осталось наших
        return False


def stop_chrome(proc, wait=0):
    """Дождаться (wait с) или убить Chrome со всей группой и вернуться, когда живых в группе не осталось.

    Иначе рендерер или crashpad ещё пишут в профиль, пока TemporaryDirectory его удаляет:
    в CI это давало OSError «Directory not empty: …/Default» то в одном, то в другом браузерном тесте.
    Профиль временный, поэтому сразу SIGKILL: на SIGTERM часть процессов в CI отвечала только через ~5 с.
    """
    if wait:
        try:
            proc.wait(wait)
        except subprocess.TimeoutExpired:
            pass
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):   # группы уже нет (macOS отвечает EPERM, когда в ней не осталось наших)
        pass
    end = time.time() + 10
    while time.time() < end:
        try:
            proc.wait(0.1)
        except subprocess.TimeoutExpired:
            pass
        if proc.returncode is not None and not group_alive(proc.pid):
            return
    raise RuntimeError('Chrome не завершился за 10 с после SIGKILL')


def db_version(src):
    m = re.search(r'indexedDB\.open\(DB_NAME,\s*(\d+)', src)
    return int(m.group(1)) if m else None


def stores(src):
    m = re.search(r'const STORES = \{([^}]*)\}', src)
    return re.findall(r'(\w+):', m.group(1))


def previous_versions():
    """Последний коммит каждой прошлой версии IndexedDB."""
    last = {}
    for c in git('log', '--reverse', '--format=%h', '--', 'web/core.js').split():
        v = db_version(git('show', f'{c}:web/core.js'))
        if v is not None:
            last[v] = c
    current = db_version((ROOT / 'web/core.js').read_text())
    return [(v, c) for v, c in sorted(last.items()) if v < current], current


SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const core = await import('./core.js');
  const { idb, setMeta } = core;
  await idb.putMany('catalog', [
    { id: 'me5-12', set_id: 'me5', set_name: 'Pitch Black', number: '12', name: 'Armarouge', dex: '936', rarity: 'Rare', image: '', cm_trend: 0.5 },
    { id: 'me5-72', set_id: 'me5', set_name: 'Pitch Black', number: '72', name: 'Charcadet', dex: '935', rarity: 'Common', image: '' }]);
  await setMeta('sets', [['me5', 'Pitch Black', 'Mega Evolution', 'PBL', 84, 129, '2026/01/30']]);
  await setMeta('syncUrl', 'http://127.0.0.1:9/unreachable');
  await setMeta('token', 'upgrade-test');
  await idb.putMany('cards', [
    { uid: 'u-synced', card_id: 'me5-12', name: 'Armarouge', set_id: 'me5', set_name: 'Pitch Black', number: '12', qty: 1,
      variant: 'normal', condition: 'NM', in_binder: true, updated_at: 1000, synced_at: 1000, dirty: 0 },
    { uid: 'u-dirty', card_id: 'me5-72', name: 'Charcadet', set_id: 'me5', set_name: 'Pitch Black', number: '72', qty: 2,
      variant: 'reverse', condition: 'NM', in_binder: false, updated_at: Date.now(), synced_at: 0, dirty: 1 }]);
  location.href = '/new/index.html';
} catch (e) { rep('SEEDERR ' + (e.stack || e)); }
</script>'''

# Старая копия держит базу и не закрывает её по versionchange (зависшая вкладка).
HOLD = r'''<!doctype html><meta charset="utf-8"><body><script>
const req = indexedDB.open('pokedex', VERSION);
req.onupgradeneeded = () => { for (const [n, k] of Object.entries(STORES)) req.result.createObjectStore(n, { keyPath: k }); };
req.onsuccess = () => {
  const d = req.result, t = d.transaction(['catalog', 'meta', 'cards'], 'readwrite');
  t.objectStore('catalog').put({ id: 'me5-12', set_id: 'me5', number: '12', name: 'Armarouge', dex: '936', image: '' });
  t.objectStore('meta').put({ key: 'sets', value: [['me5', 'Pitch Black', 'Mega Evolution', 'PBL', 84, 129, '']] });
  t.objectStore('cards').put({ uid: 'u-dirty', card_id: 'me5-12', name: 'Armarouge', set_id: 'me5', number: '12', qty: 1,
    variant: 'normal', condition: 'NM', updated_at: Date.now(), synced_at: 0, dirty: 1 });
  t.oncomplete = () => {
    const f = document.createElement('iframe'); f.src = '/new/index.html'; document.body.append(f);
    setTimeout(() => d.close(), 4000);
  };
};
</script>'''

# Встраивается в копию текущего index.html: ошибки, текст экрана, содержимое базы.
PROBE = r'''<script>
(() => {
  const rep = m => fetch('/result', { method: 'POST', body: m });
  const errors = [];
  addEventListener('error', e => errors.push('ERR ' + e.message + ' @' + e.filename + ':' + e.lineno));
  addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
  const t0 = Date.now(), seen = [];
  const tick = () => {
    const view = document.getElementById('view'), text = view ? view.innerText : '';
    if (text && seen[seen.length - 1] !== text.slice(0, 80)) seen.push(text.slice(0, 80));
    if (!/Моя коллекция/.test(text) && Date.now() - t0 < 15000) return setTimeout(tick, 300);
    setTimeout(() => {
      const req = indexedDB.open('pokedex');
      req.onsuccess = () => {
        const d = req.result, names = [...d.objectStoreNames];
        const tx = d.transaction(['cards', 'meta'], 'readonly'), out = { version: d.version, stores: names };
        tx.objectStore('cards').getAll().onsuccess = e => { out.cards = e.target.result; };
        tx.objectStore('meta').getAllKeys().onsuccess = e => { out.meta = e.target.result; };
        tx.oncomplete = () => { out.view = document.getElementById('view').innerText.slice(0, 400); out.seen = seen; out.errors = errors;
          d.close(); rep('RESULT ' + JSON.stringify(out)); };
      };
      req.onerror = () => rep('RESULT ' + JSON.stringify({ errors: errors.concat('probe: ' + req.error) }));
    }, 1500);
  };
  setTimeout(tick, 300);
})();
</script>'''


class BrowserHTTPServer(http.server.ThreadingHTTPServer):
    # Chrome открывает несколько соединений сразу для дерева ES-модулей.
    request_queue_size = 64


class Server:
    def __init__(self, root):
        self.results = []
        outer = self

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(root), **k)

            def do_POST(self):
                n = int(self.headers['Content-Length'])
                outer.results.append(self.rfile.read(n).decode())
                self.send_response(200); self.end_headers()

            def log_message(self, *a):
                pass

        self.httpd = BrowserHTTPServer(('127.0.0.1', 0), H)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def run(self, path, profile, timeout=40):
        self.results.clear()
        proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                              f'--user-data-dir={profile}', f'http://127.0.0.1:{self.port}{path}'])
        try:
            end = time.time() + timeout
            while time.time() < end:
                done = [r for r in self.results if r.startswith(('RESULT ', 'SEEDERR '))]
                if done:
                    return done[0]
                time.sleep(0.3)
            return None
        finally:
            stop_chrome(proc)


def check(case, raw, current, want_stores, want_dirty=('u-dirty',), want_cards=('u-synced', 'u-dirty')):
    assert raw, f'{case}: приложение не ответило за отведённое время'
    assert not raw.startswith('SEEDERR'), f'{case}: старая версия не записала данные: {raw}'
    r = json.loads(raw[len('RESULT '):])
    assert not r.get('errors'), f'{case}: ошибки JS: {r["errors"]}'
    assert r['version'] == current, f'{case}: версия базы {r["version"]}, ожидалась {current}'
    missing = set(want_stores) - set(r['stores'])
    assert not missing, f'{case}: нет хранилищ {missing}'
    cards = {c['uid']: c for c in r['cards']}
    for uid in want_cards:
        assert uid in cards, f'{case}: потеряна строка коллекции {uid}'
    for uid in want_dirty:
        assert cards[uid].get('dirty'), f'{case}: неотправленная правка {uid} потеряла dirty'
    assert 'sets' in r['meta'], f'{case}: потеряны сеты'
    assert 'Моя коллекция' in r['view'], f'{case}: коллекция не показана: {r["view"][:200]!r}'
    return r


def main():
    if not Path(CHROME).exists():
        print('SKIP: нет Chrome (переменная CHROME)')
        return
    prev, current = previous_versions()
    extra = [(None, ref) for ref in sys.argv[1:]]
    cur_src = (ROOT / 'web/core.js').read_text()
    want = stores(cur_src)
    with tempfile.TemporaryDirectory(prefix='pokedex-upgrade-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(ROOT / 'web', new)
        html = (new / 'index.html').read_text()
        assert '<script type="module" src="app.js"></script>' in html
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>',
                                                     PROBE + '<script type="module" src="app.js"></script>'))
        # Не регистрировать service worker: каждый случай — чистая проверка кода, без кэша прошлых прогонов.
        (new / 'sw.js').write_text('')
        srv = Server(tmp)
        checked = []
        for v, ref in prev + extra:
            name = f'old-{ref}'
            out = tmp / name
            out.mkdir()
            archive = subprocess.run(['git', '-C', str(ROOT), 'archive', ref, 'web'], check=True, capture_output=True).stdout
            subprocess.run(['tar', '-x', '-C', str(out)], input=archive, check=True)
            (out / 'web' / 'seed.html').write_text(SEED)
            r = check(f'v{v or "?"} ({ref})', srv.run(f'/{name}/web/seed.html', tmp / f'profile-{name}'), current, want)
            checked.append(f'v{v or db_version(git("show", f"{ref}:web/core.js"))} {ref}')
        # Заблокированное обновление: старая копия держит базу предыдущей версии 4 секунды.
        if prev:
            v, ref = prev[-1]
            old_stores = {s: k for s, k in re.findall(r'(\w+):\s*\'(\w+)\'', re.search(r'const STORES = \{([^}]*)\}', git('show', f'{ref}:web/core.js')).group(1))}
            (tmp / 'hold.html').write_text(HOLD.replace('VERSION', str(v)).replace('STORES', json.dumps(old_stores)))
            r = check('blocked', srv.run('/hold.html', tmp / 'profile-hold'), current, want, want_cards=('u-dirty',))
            assert any('другая открытая копия' in s for s in r['seen']), f'blocked: не было подсказки, экраны: {r["seen"]}'
            checked.append(f'blocked v{v}')
        srv.httpd.shutdown()
    print(f'PASS: обновление до IndexedDB v{current} без потерь: ' + ', '.join(checked))


if __name__ == '__main__':
    main()
