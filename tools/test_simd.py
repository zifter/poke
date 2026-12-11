"""Photo recognition speedup (web/simd.js, web/recog.js): the result is the same as the JS path.

1. web/simd-wasm.js is built from the current tools/build_wasm.py (the build is reproducible).
2. Node: WASM SIMD = JS bit for bit — dHash distances (hashDistances, bestDistance, combinedBest) and descriptor ones
   (embedDistances, Float32 bitwise) on a random index of an odd size and on the real web/phash.json + embed.json;
   topK = a stable sort + slice; nearest with the descriptor.
3. Chrome under the web/_headers headers (CSP with 'wasm-unsafe-eval'): WASM attaches; parsing a 3×3 page in a Web Worker
   and on the main thread gives the same frames, top and distances (dist) — also for "Gemini" frames (visualOf).

  python3 tools/test_simd.py      — without Chrome the browser part is skipped (CHROME=/path/to/chrome).
"""
from pathlib import Path
import json, re, subprocess, sys, tempfile, threading, time, http.server, shutil

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome  # noqa: E402

WEB = ROOT / 'web'


def parse_headers(text):
    """web/_headers → [(path pattern, [headers])] (as in tools/test_headers.py)."""
    rules = []
    for line in text.splitlines():
        if not line.strip() or line.startswith('#'):
            continue
        if not line.startswith(' '):
            rules.append((line.strip(), []))
        else:
            rules[-1][1].append(line.strip())
    return rules

NODE = r'''
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const W = process.argv[2], dir = fileURLToPath(W);
const P = await import(W + '/phash.js'), E = await import(W + '/embed.js'), S = await import(W + '/simd.js');
assert.ok(S.simdSupported(), 'Node must have WASM SIMD');
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
const bytes = n => Uint8Array.from({ length: n }, () => rnd() * 256);
const same = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));

function check(index, label) {
  const jsIdx = { ...index, fast: undefined, emb: index.emb && { ...index.emb, fast: undefined } };
  let n = 0;
  for (const nq of [1, 3, 7, 14]) {
    const hs = Array.from({ length: nq }, () => bytes(32));
    // Hashes similar to an index card: a few differing bits — then the bestDistance and combinedBest cutoffs work.
    hs[0] = new Uint8Array(new Uint32Array(index.words.slice(8 * (nq * 5 % index.ids.length), 8 * (nq * 5 % index.ids.length) + 8)).buffer); hs[0][3] ^= 0x15;
    assert.ok(same(P.hashDistances(index, hs), P.hashDistances(jsIdx, hs)), `${label}: hashDistances nq=${nq}`);
    assert.equal(P.bestDistance(index, hs), P.bestDistance(jsIdx, hs), `${label}: bestDistance nq=${nq}`);
    if (index.emb) {
      const qs = Array.from({ length: Math.min(nq, 5) }, () => Float64Array.from({ length: index.emb.dim }, () => rnd() * 6 - 3));
      const a = E.embedDistances(index.emb, qs), b = E.embedDistances(jsIdx.emb, qs);
      assert.ok(same(a, b), `${label}: embedDistances nq=${qs.length}`);
      const va = P.nearest(index, hs, 12, a), vb = P.nearest(jsIdx, hs, 12, b);
      assert.deepEqual(va.top, vb.top, `${label}: nearest with the descriptor`);
    }
    n++;
  }
  return n;
}

// 1. A random index of an odd size (the WASM descriptor takes cards in pairs — checking the tail).
const N = 1001, dim = 64, ids = Array.from({ length: N }, (_, i) => 'x-' + i);
const words = new Uint32Array(bytes(N * 32).buffer);
const emb = { ids, pos: new Map(ids.map((id, i) => [id, i])), dim, e: new Int8Array(bytes(N * dim).buffer), scale: Float32Array.from({ length: dim }, () => rnd() * 0.2),
  calib: { gen: 1, imp: 3 } };
const idx = { ids, words, pos: new Map(ids.map((id, i) => [id, i])), emb };
assert.ok(await S.attachSimd(idx), 'attachSimd');
check(idx, 'random');
// topK = a stable sort, including k > n and many ties.
const d = Uint16Array.from({ length: 5000 }, () => Math.floor(rnd() * 40) * 7 % 257);
for (const k of [1, 12, 100, 6000]) assert.deepEqual(P.topK(d, k), Array.from(d.keys()).sort((a, b) => d[a] - d[b]).slice(0, k), 'topK k=' + k);

// 2. The real indexes.
let real = 'no web/phash.json';
if (fs.existsSync(dir + '/phash.json') && fs.existsSync(dir + '/embed.json')) {
  const index = P.withEmbed(P.parseIndex(JSON.parse(fs.readFileSync(dir + '/phash.json'))), JSON.parse(fs.readFileSync(dir + '/embed.json')));
  assert.ok(index.emb && await S.attachSimd(index));
  check(index, 'phash.json');
  real = `${index.ids.length} cards`;
}
console.log(`PASS: WASM SIMD = JS bit for bit — hashDistances, bestDistance, embedDistances, nearest (a random index of ${N} cards; ${real}); topK = a stable sort`);
'''

# The script is a separate file: the CSP forbids inline scripts.
PAGE_JS = r'''
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const errors = [];
  addEventListener('error', e => errors.push('ERR ' + e.message));
  addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason?.stack || e.reason)));
  // ?noworker=1 — a browser where a module worker does not load (like Firefox < 114): the error arrives in onerror.
  if (new URLSearchParams(location.search).get('noworker')) {
    window.Worker = class { constructor() { setTimeout(() => this.onerror?.({ message: 'module workers unsupported' }), 0); } postMessage() {} };
  }
  const S = await import('/simd.js'), R = await import('/recog.js'), PH = await import('/phash.js');
  const out = { wasm: S.simdSupported() };
  // A binder page: a dark sheet, 3×3 "cards" with a light border and a busy middle (deterministic).
  const c = document.createElement('canvas'); c.width = 1200; c.height = 1600;
  const g = c.getContext('2d'); g.fillStyle = '#1c1d22'; g.fillRect(0, 0, 1200, 1600);
  let seed = 3; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
  const cw = 330, ch = Math.round(cw * 88 / 63), gap = 24, x0 = (1200 - 3 * cw - 2 * gap) / 2, y0 = (1600 - 3 * ch - 2 * gap) / 2;
  for (let k = 0; k < 9; k++) {
    const x = x0 + (k % 3) * (cw + gap), y = y0 + Math.floor(k / 3) * (ch + gap);
    g.fillStyle = '#f2e27a'; g.fillRect(x, y, cw, ch);
    for (let b = 0; b < 40; b++) { g.fillStyle = `hsl(${rnd() * 360},70%,${30 + rnd() * 40}%)`; g.fillRect(x + 20 + rnd() * (cw - 80), y + 20 + rnd() * (ch - 80), 10 + rnd() * 50, 10 + rnd() * 50); }
  }
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.9));
  const pack = async r => {
    const ids = r.found.flatMap(f => f.visual.top.map(t => t.id)).concat(['nope-1']);
    const gem = await r.visualOf([[x0, y0], [x0 + cw, y0], [x0 + cw, y0 + ch], [x0, y0 + ch]]);
    return { via: r.via, simd: r.simd, quads: r.found.map(f => f.quad), tops: r.found.map(f => f.visual.top),
      dist: r.found.map(f => ids.map(id => f.visual.dist(id))), has: r.found.map(f => [f.visual.has(ids[0]), f.visual.has('nope-1')]),
      gemini: gem && { top: gem.top, dist: ids.map(id => gem.dist(id)) } };
  };
  localStorage.setItem('recog', 'js');   // the debug escape hatch: without WASM and the worker
  const a = await R.localScan(blob); out.main = await pack(a); a.release();
  localStorage.removeItem('recog');      // the default: worker + WASM SIMD
  const b = await R.localScan(blob); out.worker = await pack(b); b.release();
  out.errors = errors;
  rep('RESULT ' + JSON.stringify(out));
} catch (e) { rep('RESULT ' + JSON.stringify({ fail: String(e.stack || e) })); }
'''


def chrome(mode=''):
    """mode: '' — regular Chrome, 'nowasm' — a CSP without 'wasm-unsafe-eval' (WASM compilation forbidden, as in a browser without support), 'noworker' — the worker does not load."""
    if not Path(CHROME).exists():
        print('SKIP: the browser part — no Chrome')
        return
    rules = parse_headers((WEB / '_headers').read_text())
    with tempfile.TemporaryDirectory(prefix='pokedex-simd-') as tmp:
        root = Path(tmp) / 'web'
        shutil.copytree(WEB, root)
        (root / 'sw.js').write_text('')
        (root / 'simd-test.js').write_text(PAGE_JS)
        (root / 'simd-test.html').write_text('<!doctype html><meta charset="utf-8"><body><script type="module" src="/simd-test.js"></script>')
        results = []

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(root), **k)

            def end_headers(self):
                path = self.path.split('?')[0]
                for pattern, headers in rules:
                    if re.match('^' + re.escape(pattern).replace(r'\*', '.*') + '$', path):
                        for header in headers:
                            if not header.startswith('!'):
                                key, value = header.split(':', 1)
                                if mode == 'nowasm':
                                    value = value.replace(" 'wasm-unsafe-eval'", '')
                                self.send_header(key, value.strip())
                super().end_headers()

            def do_POST(self):
                results.append(self.rfile.read(int(self.headers['Content-Length'])).decode())
                self.send_response(200)
                self.end_headers()

            def log_message(self, *a):
                pass
        srv = BrowserHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        extra = []
        page = '/simd-test.html' + ('?noworker=1' if mode == 'noworker' else '')
        proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', *extra,
                              f'--user-data-dir={Path(tmp) / "profile"}', f'http://127.0.0.1:{srv.server_address[1]}{page}'])
        try:
            end = time.time() + 90
            while time.time() < end and not results:
                time.sleep(0.2)
        finally:
            stop_chrome(proc)
            srv.shutdown()
    assert results, 'the browser did not answer'
    r = json.loads(results[0][len('RESULT '):])
    assert not r.get('fail'), r['fail']
    assert not r['errors'], r['errors']
    m, w = r['main'], r['worker']
    assert m['via'] == 'main' and not m['simd'], m['via']
    assert len(m['quads']) >= 6, f'the detector found too few cards: {len(m["quads"])}'
    for k in ('quads', 'tops', 'dist', 'has', 'gemini'):
        assert m[k] == w[k], f'{k} ({mode or "default"}): ?recog=js and the default path differ'
    if mode == 'nowasm':
        assert w['via'] == 'worker' and not w['simd'], (w['via'], w['simd'])
        print(f'PASS: Chrome, WASM forbidden by CSP — by default the worker on JS, the same result ({len(m["quads"])} frames), no errors')
    elif mode == 'noworker':
        assert w['via'] == 'main' and w['simd'], (w['via'], w['simd'])
        print('PASS: Chrome, the module worker does not load — parsing on the main thread with WASM SIMD, the same result, no errors')
    else:
        assert r['wasm'], 'WASM SIMD is unavailable under the CSP from web/_headers (needs wasm-unsafe-eval)'
        assert w['via'] == 'worker' and w['simd'], 'by default parsing must run in the worker with WASM SIMD'
        print(f'PASS: Chrome under the CSP from _headers — by default Web Worker + WASM SIMD = ?recog=js on the main thread '
              f'({len(m["quads"])} frames: corners, top, dist, has and a "Gemini" frame through the worker), no errors')


def main():
    r = subprocess.run([sys.executable, str(ROOT / 'tools/build_wasm.py'), '--check'], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    print('PASS: web/simd-wasm.js is built from the current tools/build_wasm.py')
    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / 't.mjs'
        js.write_text(NODE)
        r = subprocess.run(['node', str(js), WEB.as_uri()], capture_output=True, text=True)
        assert r.returncode == 0, r.stdout + r.stderr
        print(r.stdout.strip())
    chrome()
    chrome('nowasm')
    chrome('noworker')


if __name__ == '__main__':
    main()
