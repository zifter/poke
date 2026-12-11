"""tools/browser_bench.py: headless Chrome and CPU throttling via CDP on a fixture without card images.

The fixture is two generated BMPs (a "sheet" with gray rectangles): the test needs neither the catalog image cache nor Pillow.
It checks the setup itself (the server, the CDP client, the app modules in Chrome), not accuracy — that is tools/recog_bench.py.
"""
from pathlib import Path
import json, struct, subprocess, sys, tempfile

from test_upgrade import CHROME, ROOT


def bmp(path, w, h, rects):
    """A 24-bit BMP: a light background, gray rectangles [(x0, y0, x1, y1)]."""
    row = (w * 3 + 3) & ~3
    px = bytearray()
    for y in range(h - 1, -1, -1):          # BMP rows go bottom up
        line = bytearray()
        for x in range(w):
            v = 120 if any(x0 <= x < x1 and y0 <= y < y1 for x0, y0, x1, y1 in rects) else 235
            line += bytes((v, v, v))
        px += line + bytes(row - len(line))
    head = b'BM' + struct.pack('<IHHI', 54 + len(px), 0, 0, 54) + struct.pack('<IiiHHIIiiII', 40, w, h, 1, 24, 0, len(px), 2835, 2835, 0, 0)
    path.write_bytes(head + px)


if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    bmp(tmp / 'a.bmp', 300, 400, [(60, 80, 240, 330)])
    bmp(tmp / 'b.bmp', 300, 400, [(20, 30, 140, 190), (160, 30, 280, 190)])
    samples = [{'file': f, 'type': 'clean', 'cards': [{'id': 'fixture-1'}]} for f in ('a.bmp', 'b.bmp')]
    (tmp / 'manifest.json').write_text(json.dumps({'samples': samples}))
    out = tmp / 'out.json'
    r = subprocess.run([sys.executable, str(ROOT / 'tools/browser_bench.py'), '--photos', str(tmp), '--types', 'clean',
                        '--per', '2', '--throttle', '1,2', '--timeout', '120', '--json', str(out)], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    rep = json.loads(out.read_text())
    assert [run['throttle'] for run in rep['runs']] == [1, 2], rep['runs']
    for run in rep['runs']:
        assert run['index_ms'] > 0 and len(run['rows']) == 2, run
        assert all(x['total'] >= x['detect'] >= 0 and x['w'] == 300 for x in run['rows']), run['rows']
        assert run['summary']['clean']['photos'] == 2
    assert 'CPU throttle x2' in r.stdout, r.stdout
    # The speedup flags, phone emulation, the profiler and comparison with a commit (the same web/ from HEAD).
    out2 = tmp / 'out2.json'
    r = subprocess.run([sys.executable, str(ROOT / 'tools/browser_bench.py'), '--photos', str(tmp), '--types', 'clean', '--per', '2',
                        '--device', 'mobile', '--flags', 'simd,worker', '--stages', '--compare', 'HEAD', '--timeout', '120',
                        '--json', str(out2)], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    rep = json.loads(out2.read_text())
    base, cur = rep['runs']
    assert rep['device'] == 'mobile' and base['web'] == 'base' and cur['flags'] == 'simd,worker', rep
    assert all(x['via'] == 'worker' and x['simd'] for x in cur['rows']), cur['rows']
    assert all(x['stall'] >= 0 for x in base['rows'] + cur['rows'])
    assert cur['stages'] and 'det-edges' in cur['stages'], cur['stages']
    assert 'results (top-3 of every frame) identical' in r.stdout, r.stdout
print('PASS: browser_bench — Chrome over CDP (throttle x1 and x2), app modules time decode / detect / match, report and --json; '
      'mobile emulation, --flags simd,worker (Web Worker + WASM SIMD), --stages, --compare HEAD')
