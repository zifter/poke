"""Local photo recognition time in a real browser: the phone's path in headless Chrome.

tools/recog_bench.py runs web/detect.js + web/phash.js in Node. Here the same modules run in headless Chrome,
and exactly the calls the "Photo" screen makes (web/app.js) are measured: photoPixels → photoSource → detectCards →
matchDetections. CPU throttling (Chrome DevTools Protocol, Emulation.setCPUThrottlingRate) is a rough model of a
slower phone, not a measurement on a phone.

  tools/.venv/bin/python tools/browser_bench.py                       — x1, binder + handheld + clean, 25 photos each
  ... --throttle 1,4,6 --types binder --per 10 --json out.json        — several throttle rates, other types, raw data
  ... --device mobile                  — phone emulation (Pixel 7 screen, touch, Android UA) on top of throttling
  ... --flags js | simd | worker       — the speedup mode (web/phash.js recogFlag); without the option — the app default
                                         (WASM SIMD + Web Worker), js — neither
  ... --compare origin/main            — the same run for web/ from a commit (current indexes) and the before/after difference
  ... --stages                         — one more run with the CDP profiler: time per stage (pHash, index search, …);
                                         the profiler sees the main thread, so this run is without the worker
  ... --camera                         — also shrink a 4032×3024 camera shot (like web/net.js) to 1600 px

CPU throttling via CDP applies only to the page's main thread: with the worker flag, times at --throttle > 1 are understated
(the worker runs at full speed) — the honest time there is the same as with simd alone; worker changes stall, not time.

stall — the largest gap in the main thread heartbeat (setInterval 4 ms) during a parse: how long the interface did not respond.

Photos — the synthetic recog_bench test set (built from catalog images on the first `make bench`, cached in
~/.cache/pokemon-collection/recog-bench, not in git) or your own folder with manifest.json (--photos). Modules and indexes
come from web/; nothing is saved or sent anywhere. Chrome — $CHROME (see tools/test_upgrade.py).

Per type: photos, cards, the share of cards with a correct shown top-1, medians of decoding / detector / matching,
median and p90 per photo, time per card. Index loading (in the app — once per "Photo" screen) — separately.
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
const q = new URLSearchParams(location.search);
const types = q.get('types').split(','), per = +q.get('per'), show = +q.get('show'), W = '/' + q.get('web') + '/';
const flags = (q.get('recog') || '').split(','), camera = q.get('camera') === '1';
const { loadIndex, photoSource, matchDetections } = await import(W + 'phash.js');
const { detectCards, photoPixels } = await import(W + 'detect.js');
// The app's parse (with the sideways pass) — old commits have no page-scan.js: then the three steps directly.
const PS = await import(W + 'page-scan.js').catch(() => null);
// The worker is as in the app: the worker flag or the default mode (old commits have no recog.js — then the main thread).
const R = flags.includes('worker') || flags.includes('default') ? await import(W + 'recog.js').catch(() => null) : null;
const out = { ua: navigator.userAgent, cores: navigator.hardwareConcurrency, rows: [] };
const now = () => performance.now(), pause = ms => new Promise(ok => setTimeout(ok, ms));
// shrink from web/net.js (the same code; net.js pulls in half of the app).
async function shrink(file, maxSide = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise(ok => canvas.toBlob(ok, 'image/jpeg', 0.85));
}
async function cameraShot(blob) {   // a 4032×3024 "camera shot" from a set photo
  const bmp = await createImageBitmap(blob), c = document.createElement('canvas');
  [c.width, c.height] = bmp.width > bmp.height ? [4032, 3024] : [3024, 4032];
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.92));
}
try {
  const man = await (await fetch('/p/manifest.json')).json();
  let t = now();
  // With the worker, indexes load in the worker (the first parse); the main thread only gets the card list.
  const index = R ? null : await loadIndex(W + 'phash.json', W + 'embed.json', W + 'strip.json', W + 'backs.json', W + 'energy.json');
  if (R) await R.localScan(await (await fetch('/p/' + man.samples[0].file)).blob()).then(r => r.release());
  out.indexMs = now() - t;
  out.cards = index ? index.ids.length : 0;
  out.simd = index ? !!index.fast : null;
  for (const type of types) {
    const list = man.samples.filter(s => s.type === type).slice(0, per);
    for (const [k, s] of list.entries()) {
      const blob = await (await fetch('/p/' + s.file)).blob(), shot = camera ? await cameraShot(blob) : null;
      for (let rep = 0; rep < (k === 0 ? 2 : 1); rep++) {   // the first photo of a type runs twice: the JIT warm-up run is discarded
        await pause(30);
        const row = { type, file: s.file, cards: s.cards.length };
        if (shot) { const t = now(); await shrink(shot); row.camera = now() - t; }
        // The main thread heartbeat: the largest gap between ticks is how long the interface did not respond.
        let last = now(), stall = 0;
        const beat = setInterval(() => { const x = now(); stall = Math.max(stall, x - last); last = x; }, 4);
        let found;
        const t0 = now();
        if (R) {
          const r = await R.localScan(blob, { timings: true });
          found = r.found; r.release();
          Object.assign(row, { w: r.w, h: r.h, decode: r.timings.decode, detect: r.timings.pyramid + r.timings.detect,
            match: r.timings.match + (r.timings.sideways || 0), simd: r.simd, via: r.via });
          row.total = now() - t0;
        } else {
          const px = await photoPixels(blob);
          const t1 = now();
          let t2, t3;
          if (PS) {
            const r = PS.scanPage(index, px);
            found = r.found; t3 = now(); t2 = t3 - r.timings.match - (r.timings.sideways || 0);
          } else {
            const src = { index, ...photoSource(px.gray, px.w, px.h, px.img) };
            const dets = detectCards(px.img);
            t2 = now();
            found = matchDetections(index, src, dets);
            t3 = now();
          }
          Object.assign(row, { w: px.w, h: px.h, decode: t1 - t0, detect: t2 - t1, match: t3 - t2, total: t3 - t0 });
        }
        await pause(12);
        clearInterval(beat); row.stall = Math.max(stall, now() - last);
        if (k === 0 && rep === 0) continue;
        const top = new Set(found.filter(f => (f.visual.top[0]?.d ?? 999) <= show).map(f => f.visual.top[0].id));
        Object.assign(row, { frames: found.length, correct: s.cards.filter(c => top.has(c.id)).length,
          tops: found.map(f => f.visual.top.slice(0, 3).map(x => x.id + ':' + x.d).join(',')) });
        out.rows.push(row);
      }
    }
  }
} catch (e) { out.error = String(e.stack || e); }
await fetch('/result', { method: 'POST', body: JSON.stringify(out) });
window.__done = true;
</script>
'''


# ---------------- A minimal CDP client (WebSocket on the standard library) ----------------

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


# ---------------- The run ----------------

# Mobile emulation (--device mobile): the phone's screen and UA, touch; CPU speed is set by --throttle.
DEVICES = {
    'desktop': None,
    'mobile': {'metrics': {'width': 412, 'height': 915, 'deviceScaleFactor': 2.625, 'mobile': True},
               'ua': 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'},
}

# Function → stage for --stages (the function from the list closest to the stack leaf).
STAGE_OF = {
    'nearest': 'nn-hash', 'bestDistance': 'nn-hash', 'hashDistances': 'nn-hash', 'popcount': 'nn-hash', 'combinedBest': 'nn-hash',
    'topK': 'nn-hash', 'scan': 'nn-hash', 'ham': 'nn-hash',
    'embedDistances': 'nn-embed', 'embed': 'nn-embed', 'emb': 'nn-embed',
    'stripDistances': 'numstrip', 'stripHashes': 'numstrip', 'stripBits': 'numstrip', 'refineByNumber': 'numstrip',
    'embedQuad': 'embed-feat', 'cellFeatures': 'embed-feat', 'project': 'embed-feat',
    'artHashQuad': 'phash', 'dhashGray': 'phash', 'hashesForQuad': 'phash', 'photoSource': 'pyramid',
    'smallPlanes': 'det-downscale', 'edges': 'det-edges', 'blur': 'det-edges', 'houghLines': 'det-hough', 'support': 'det-hough',
    'candidates': 'det-quads', 'select': 'det-select', 'completeGrid': 'det-select', 'refineEdges': 'det-refine',
    'dropEmptyPockets': 'det-pockets', 'detectCards': 'det-other',
    'photoPixels': 'decode', 'pixels': 'decode', 'grayOf': 'decode', 'shrink': 'camera', 'cameraShot': '(setup)',
    'matchDetections': 'match-other',
}


def stages_of(profile):
    """CDP profile samples → ms per stage (STAGE_OF), idle and GC separately."""
    from collections import Counter
    nodes = {n['id']: n for n in profile['nodes']}
    parent = {c: n['id'] for n in profile['nodes'] for c in n.get('children', [])}
    dt, out = Counter(), Counter()
    for sid, d in zip(profile['samples'], profile['timeDeltas']):
        dt[sid] += d
    for nid, t in dt.items():
        k, cat = nid, None
        while k is not None and cat is None:
            cat = STAGE_OF.get(nodes[k]['callFrame']['functionName'])
            k = parent.get(k)
        if cat is None:
            fn = nodes[nid]['callFrame']['functionName']
            cat = '(idle)' if fn in ('(idle)', '(program)') else 'gc' if fn == '(garbage collector)' else 'other'
        out[cat] += t / 1000
    return out


def serve(photos, results, roots=None):
    """Static files: /web/ — web/, /p/ — photos, roots — extra directories {'base': path} (for --compare)."""
    page = PAGE.encode()
    dirs = [('/web/', WEB), ('/p/', photos)] + [(f'/{k}/', Path(v)) for k, v in (roots or {}).items()]

    class H(http.server.SimpleHTTPRequestHandler):
        def translate_path(self, path):
            path = path.split('?', 1)[0]
            for prefix, base in dirs:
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


def run_once(chrome, port, rate, types, per, show, results, timeout, web='web', flags='', device='desktop', stages=False, camera=False):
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
            dev = DEVICES[device]
            if dev:
                cdp.call('Emulation.setDeviceMetricsOverride', **dev['metrics'])
                cdp.call('Emulation.setTouchEmulationEnabled', enabled=True, maxTouchPoints=5)
                cdp.call('Emulation.setUserAgentOverride', userAgent=dev['ua'])
            if stages:
                cdp.call('Profiler.enable')
                cdp.call('Profiler.setSamplingInterval', interval=200)
                cdp.call('Profiler.start')
            cdp.call('Page.navigate', url=f'http://127.0.0.1:{port}/bench.html?types={",".join(types)}&per={per}&show={show}'
                     f'&web={web}&recog={flags or ("default" if web == "web" else "js")}&camera={int(camera)}')
            end = time.time() + timeout
            while time.time() < end and not results:
                time.sleep(0.3)
            profile = cdp.call('Profiler.stop')['profile'] if stages and results else None
            cdp.close()
        finally:
            stop_chrome(proc)
    if not results:
        raise SystemExit(f'no result from Chrome within {timeout} s')
    r = json.loads(results[0])
    if r.get('error'):
        raise SystemExit(r['error'])
    if profile:
        r['stages'] = stages_of(profile)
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
                  **{k: q([x[k] for x in rows], 0.5) for k in ('decode', 'detect', 'match', 'stall')},
                  **({'camera': q([x['camera'] for x in rows], 0.5)} if 'camera' in rows[0] else {}),
                  'p50': q([x['total'] for x in rows], 0.5), 'p90': q([x['total'] for x in rows], 0.9),
                  'per_card': sum(x['total'] for x in rows) / max(1, cards)}
    return out


def base_web(ref, tmp):
    """web/ from the commit ref (git archive) with the current *.json indexes (they may not be in git)."""
    import shutil, subprocess
    subprocess.run(f'git -C "{ROOT}" archive {ref} web | tar -x -C "{tmp}"', shell=True, check=True)
    for f in WEB.glob('*.json'):
        shutil.copy(f, Path(tmp) / 'web' / f.name)
    return Path(tmp) / 'web'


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
    ap.add_argument('--device', default='desktop', choices=sorted(DEVICES), help='device emulation (mobile: Pixel 7 screen, touch, UA)')
    ap.add_argument('--flags', default='', help='recognition mode for the current web/: js, simd, worker (comma-separated); default = app default (simd,worker)')
    ap.add_argument('--compare', metavar='REF', help='also run web/ from this git ref (e.g. origin/main) and print the difference')
    ap.add_argument('--stages', action='store_true', help='extra run with the CDP sampling profiler: ms per stage')
    ap.add_argument('--camera', action='store_true', help='also time shrink() of a 4032x3024 camera JPEG')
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
    with tempfile.TemporaryDirectory(prefix='browser-bench-base-') as tmp:
        variants = [('web', a.flags, 'current' + (f' ?recog={a.flags}' if a.flags else ' (default: simd,worker)'))]
        roots = {}
        if a.compare:
            roots['base'] = base_web(a.compare, tmp)
            variants.insert(0, ('base', '', a.compare))
        srv = serve(photos, results, roots)
        report = {'dataset': photos.name if a.photos else f'synthetic-v{rb.VERSION}', 'device': a.device, 'runs': []}
        try:
            for rate in [float(x) for x in a.throttle.split(',')]:
                done = []
                for web, flags, label in variants:
                    r = run_once(CHROME, srv.server_address[1], rate, types, a.per, show, results, a.timeout, web, flags, a.device,
                                 camera=a.camera)
                    s = summary(r, types)
                    chrome = next((p for p in r['ua'].split() if p.startswith(('Chrome/', 'HeadlessChrome/'))), r['ua'])
                    print(f'\n[{label}] {chrome}, {r["cores"]} logical cores, device {a.device}, CPU throttle x{rate:g}; '
                          f'index {"loaded in the worker" if r["cards"] == 0 else str(r["cards"]) + " cards"} in {r["indexMs"]:.0f} ms'
                          + (f'; WASM SIMD {"on" if r["simd"] else "off"}' if r.get('simd') is not None else ''))
                    cam = 'camera' in next(iter(s.values()), {})
                    print(f'{"type":<11} {"photos":>6} {"cards":>5} {"top-1":>6}  ' + (f'{"camera":>6} ' if cam else '')
                          + f'{"decode":>6} {"detect":>6} {"match":>6} | {"p50":>6} {"p90":>6} {"ms/card":>7} {"stall":>6}')
                    for t, v in s.items():
                        print(f'{t:<11} {v["photos"]:>6} {v["cards"]:>5} {100 * v["correct"]:>5.1f}%  ' + (f'{v["camera"]:>6.0f} ' if cam else '')
                              + f'{v["decode"]:>6.0f} {v["detect"]:>6.0f} {v["match"]:>6.0f} | {v["p50"]:>6.0f} {v["p90"]:>6.0f} '
                              f'{v["per_card"]:>7.0f} {v["stall"]:>6.0f}')
                    run = {'label': label, 'web': web, 'flags': flags, 'throttle': rate, 'chrome': chrome, 'cores': r['cores'],
                           'index_ms': r['indexMs'], 'summary': s, 'rows': r['rows']}
                    if (not flags or 'worker' in flags.split(',')) and web == 'web' and rate != 1:
                        print('note: CDP throttling does not slow Web Workers — worker timings above are not throttled')
                    if a.stages:
                        # The profiler sees only the main thread: stages are taken without the worker (the same code, the same calls).
                        sflags = ','.join(f for f in (flags or 'simd').split(',') if f and f != 'worker') or 'js'
                        rp = run_once(CHROME, srv.server_address[1], rate, types, a.per, show, results, a.timeout, web, sflags,
                                      a.device, stages=True)
                        n = max(1, len(rp['rows']) + len(types))   # + warm-up runs
                        run['stages'] = {k: round(v / n, 2) for k, v in sorted(rp['stages'].items(), key=lambda x: -x[1])}
                        print('stages, ms per photo (profiler on, ~1.3x slower): ' + ', '.join(
                            f'{k} {v:.1f}' for k, v in run['stages'].items() if k not in ('(idle)', '(setup)') and v >= 0.5))
                    report['runs'].append(run)
                    done.append(run)
                if len(done) == 2:
                    b, c = done
                    same = [x['tops'] for x in b['rows']] == [x['tops'] for x in c['rows']]
                    print(f'difference, x{rate:g}: ' + '; '.join(
                        f'{t} p50 {b["summary"][t]["p50"]:.0f} → {c["summary"][t]["p50"]:.0f} ms '
                        f'({100 * (c["summary"][t]["p50"] / b["summary"][t]["p50"] - 1):+.0f}%), stall {b["summary"][t]["stall"]:.0f} → '
                        f'{c["summary"][t]["stall"]:.0f} ms' for t in b['summary'] if t in c['summary'])
                          + f'; results (top-3 of every frame) {"identical" if same else "DIFFER"}')
        finally:
            srv.shutdown()
    print('\nmedians in ms; top-1 = share of cards whose shown top-1 result is correct (as tools/recog_bench.py);'
          ' stall = longest main-thread gap while recognising')
    if a.json:
        Path(a.json).write_text(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
