"""Время локального распознавания фото в настоящем браузере: путь телефона в headless Chrome.

tools/recog_bench.py гоняет web/detect.js + web/phash.js в Node. Здесь те же модули работают в headless Chrome,
и замеряются ровно те вызовы, что делает экран «Фото» (web/app.js): photoPixels → photoSource → detectCards →
matchDetections. Замедление CPU (Chrome DevTools Protocol, Emulation.setCPUThrottlingRate) — грубая модель более
медленного телефона, а не замер на телефоне.

  tools/.venv/bin/python tools/browser_bench.py                       — x1, binder + handheld + clean, по 25 фото
  ... --throttle 1,4,6 --types binder --per 10 --json out.json        — несколько замедлений, другие типы, сырые данные

Фото — синтетический тестовый набор recog_bench (собирается из картинок каталога при первом `make bench`, кэш
~/.cache/pokemon-collection/recog-bench, в git не попадает) или своя папка с manifest.json (--photos). Модули и индексы
берутся из web/; ничего не сохраняется и никуда не отправляется. Chrome — $CHROME (см. tools/test_upgrade.py).

По каждому типу: фото, карт, доля карт с верным показанным top-1, медианы декодирования / детектора / сверки,
медиана и p90 на фото, время на карту. Загрузка индексов (в приложении — один раз на экран «Фото») — отдельно.
"""
from pathlib import Path
import argparse, base64, http.server, json, os, socket, struct, sys, tempfile, threading, time, urllib.request

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
sys.path.insert(0, str(ROOT / 'tools'))

PAGE = r'''<!doctype html>
<meta charset="utf-8">
<title>browser bench</title>
<script type="module">
import { loadIndex, photoSource, matchDetections } from '/web/phash.js';
import { detectCards, photoPixels } from '/web/detect.js';

const q = new URLSearchParams(location.search);
const types = q.get('types').split(','), per = +q.get('per'), show = +q.get('show');
const out = { ua: navigator.userAgent, cores: navigator.hardwareConcurrency, rows: [] };
try {
  const man = await (await fetch('/p/manifest.json')).json();
  const t = performance.now();
  const index = await loadIndex('/web/phash.json', '/web/embed.json', '/web/strip.json');
  out.indexMs = performance.now() - t;
  out.cards = index.ids.length;
  for (const type of types) {
    const list = man.samples.filter(s => s.type === type).slice(0, per);
    for (const [k, s] of list.entries()) {
      const blob = await (await fetch('/p/' + s.file)).blob();
      for (let rep = 0; rep < (k === 0 ? 2 : 1); rep++) {   // первое фото типа — дважды: прогон для прогрева JIT отбрасывается
        const t0 = performance.now();
        const px = await photoPixels(blob);
        const t1 = performance.now();
        const src = { index, ...photoSource(px.gray, px.w, px.h, px.img) };
        const dets = detectCards(px.img);
        const t2 = performance.now();
        const found = matchDetections(index, src, dets);
        const t3 = performance.now();
        if (k === 0 && rep === 0) continue;
        const top = new Set(found.filter(f => (f.visual.top[0]?.d ?? 999) <= show).map(f => f.visual.top[0].id));
        out.rows.push({ type, file: s.file, w: px.w, h: px.h, cards: s.cards.length, frames: found.length,
          correct: s.cards.filter(c => top.has(c.id)).length, decode: t1 - t0, detect: t2 - t1, match: t3 - t2, total: t3 - t0 });
      }
    }
  }
} catch (e) { out.error = String(e.stack || e); }
await fetch('/result', { method: 'POST', body: JSON.stringify(out) });
</script>
'''


# ---------------- Минимальный клиент CDP (WebSocket на стандартной библиотеке) ----------------

class CDP:
    def __init__(self, ws_url):
        host, _, path = ws_url[len('ws://'):].partition('/')
        h, _, p = host.partition(':')
        self.sock = socket.create_connection((h, int(p)), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f'GET /{path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                           f'Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n').encode())
        head = b''
        while b'\r\n\r\n' not in head:
            head += self.sock.recv(1)
        if b' 101 ' not in head.split(b'\r\n')[0]:
            raise RuntimeError('CDP handshake failed: ' + head.split(b'\r\n')[0].decode())
        self.n = 0

    def _recv(self, n):
        buf = b''
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                raise RuntimeError('CDP connection closed')
            buf += chunk
        return buf

    def _frame(self):
        b0, b1 = self._recv(2)
        size = b1 & 0x7f
        if size == 126:
            size = struct.unpack('>H', self._recv(2))[0]
        elif size == 127:
            size = struct.unpack('>Q', self._recv(8))[0]
        return b0 & 0x0f, self._recv(size)

    def call(self, method, **params):
        self.n += 1
        data = json.dumps({'id': self.n, 'method': method, 'params': params}).encode()
        mask = os.urandom(4)
        size = len(data)
        head = bytes([0x81]) + (bytes([0x80 | size]) if size < 126 else bytes([0x80 | 126]) + struct.pack('>H', size))
        self.sock.sendall(head + mask + bytes(c ^ mask[i % 4] for i, c in enumerate(data)))
        while True:
            op, payload = self._frame()
            if op == 1:
                msg = json.loads(payload)
                if msg.get('id') == self.n:
                    if 'error' in msg:
                        raise RuntimeError(f'{method}: {msg["error"]}')
                    return msg.get('result', {})

    def close(self):
        self.sock.close()


# ---------------- Прогон ----------------

def serve(photos, results):
    page = PAGE.encode()

    class H(http.server.SimpleHTTPRequestHandler):
        def translate_path(self, path):
            path = path.split('?', 1)[0]
            for prefix, base in (('/web/', WEB), ('/p/', photos)):
                if path.startswith(prefix):
                    target = (base / path[len(prefix):]).resolve()
                    return str(target) if target.is_relative_to(base.resolve()) else ''
            return ''

        def do_GET(self):
            if self.path.startswith('/bench.html'):
                self.send_response(200)
                self.send_header('content-type', 'text/html; charset=utf-8')
                self.end_headers()
                self.wfile.write(page)
                return
            super().do_GET()

        def do_POST(self):
            results.append(self.rfile.read(int(self.headers['Content-Length'])).decode())
            self.send_response(200)
            self.end_headers()

        def log_message(self, *a):
            pass

    from test_upgrade import BrowserHTTPServer
    srv = BrowserHTTPServer(('127.0.0.1', 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def run_once(chrome, port, rate, types, per, show, results, timeout):
    from test_upgrade import launch_chrome, stop_chrome
    results.clear()
    with tempfile.TemporaryDirectory(prefix='browser-bench-') as prof:
        proc = launch_chrome([chrome, '--headless=new', '--no-first-run', '--no-default-browser-check',
                              f'--user-data-dir={prof}', '--remote-debugging-port=0', 'about:blank'])
        try:
            active = Path(prof) / 'DevToolsActivePort'
            end = time.time() + 30
            while time.time() < end and not (active.exists() and active.read_text().count('\n') >= 1):
                time.sleep(0.1)
            dport = active.read_text().split('\n')[0].strip()
            pages = json.load(urllib.request.urlopen(f'http://127.0.0.1:{dport}/json', timeout=10))
            cdp = CDP(next(p for p in pages if p['type'] == 'page')['webSocketDebuggerUrl'])
            cdp.call('Emulation.setCPUThrottlingRate', rate=rate)
            cdp.call('Page.navigate', url=f'http://127.0.0.1:{port}/bench.html?types={",".join(types)}&per={per}&show={show}')
            end = time.time() + timeout
            while time.time() < end and not results:
                time.sleep(0.3)
            cdp.close()
        finally:
            stop_chrome(proc)
    if not results:
        raise SystemExit(f'no result from Chrome within {timeout} s')
    r = json.loads(results[0])
    if r.get('error'):
        raise SystemExit(r['error'])
    return r


def q(values, p):
    s = sorted(values)
    return s[min(len(s) - 1, int(p * len(s)))]


def summary(r, types):
    out = {}
    for t in types:
        rows = [x for x in r['rows'] if x['type'] == t]
        if not rows:
            continue
        cards = sum(x['cards'] for x in rows)
        out[t] = {'photos': len(rows), 'cards': cards, 'correct': sum(x['correct'] for x in rows) / max(1, cards),
                  **{k: q([x[k] for x in rows], 0.5) for k in ('decode', 'detect', 'match')},
                  'p50': q([x['total'] for x in rows], 0.5), 'p90': q([x['total'] for x in rows], 0.9),
                  'per_card': sum(x['total'] for x in rows) / max(1, cards)}
    return out


def main():
    import recog_bench as rb
    from test_upgrade import CHROME
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--throttle', default='1', help='CPU slowdown rates, comma-separated (1 = none)')
    ap.add_argument('--types', default='binder,handheld,clean', help='recog_bench photo types')
    ap.add_argument('--per', type=int, default=25, help='photos per type')
    ap.add_argument('--timeout', type=int, default=900, help='seconds per run')
    ap.add_argument('--json', help='write summary and raw rows to this file')
    ap.add_argument('--photos', help='another photo folder with a recog_bench-style manifest.json (default: the synthetic test set)')
    a = ap.parse_args()
    if not Path(CHROME).exists():
        raise SystemExit('Chrome not found: set CHROME=/path/to/chrome')
    photos = Path(a.photos).resolve() if a.photos else rb.CACHE / f'synthetic-v{rb.VERSION}'
    if not a.photos and not (photos / 'manifest.json').exists():
        print('building the recog_bench synthetic set (first run; needs the catalog image cache, see make phash)…', flush=True)
        rb.build_synthetic(rb.split_of(), rb.card_files())
    types = a.types.split(',')
    show = rb.show_limit()
    results = []
    srv = serve(photos, results)
    report = {'dataset': photos.name if a.photos else f'synthetic-v{rb.VERSION}', 'runs': []}
    try:
        for rate in [float(x) for x in a.throttle.split(',')]:
            r = run_once(CHROME, srv.server_address[1], rate, types, a.per, show, results, a.timeout)
            s = summary(r, types)
            chrome = next((p for p in r['ua'].split() if p.startswith(('Chrome/', 'HeadlessChrome/'))), r['ua'])
            print(f'\n{chrome}, {r["cores"]} logical cores, CPU throttle x{rate:g}; '
                  f'index {r["cards"]} cards loaded and parsed in {r["indexMs"]:.0f} ms')
            print(f'{"type":<11} {"photos":>6} {"cards":>5} {"top-1":>6}  {"decode":>6} {"detect":>6} {"match":>6} | '
                  f'{"p50":>6} {"p90":>6} {"ms/card":>7}')
            for t, v in s.items():
                print(f'{t:<11} {v["photos"]:>6} {v["cards"]:>5} {100 * v["correct"]:>5.1f}%  {v["decode"]:>6.0f} '
                      f'{v["detect"]:>6.0f} {v["match"]:>6.0f} | {v["p50"]:>6.0f} {v["p90"]:>6.0f} {v["per_card"]:>7.0f}')
            report['runs'].append({'throttle': rate, 'chrome': chrome, 'cores': r['cores'], 'index_ms': r['indexMs'],
                                   'summary': s, 'rows': r['rows']})
    finally:
        srv.shutdown()
    print('\nmedians in ms; top-1 = share of cards whose shown top-1 result is correct (as tools/recog_bench.py)')
    if a.json:
        Path(a.json).write_text(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
