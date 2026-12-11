"""The number strip (web/numstrip.js): the strip code JS = Python (tools/build_strip.py), reordering a tie,
the margin threshold, only cards with the same artwork; without strip.json recognition works as before.

  python3 tools/test_numstrip.py   (needs Node.js, Pillow and numpy — the script restarts itself in tools/.venv)
"""
from pathlib import Path
import base64, json, os, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
try:
    import numpy as np
    from PIL import Image
except ImportError:
    venv = ROOT / 'tools/.venv/bin/python'
    if not venv.exists():
        print('SKIP: needs Pillow and numpy (tools/.venv)')
        sys.exit(0)
    os.execv(str(venv), [str(venv), *sys.argv])

import build_strip as bs  # noqa: E402
import train_embed as te  # noqa: E402

JS = r'''
import fs from 'node:fs';
import assert from 'node:assert/strict';
const N = await import(process.argv[2]);
const P = await import(process.argv[3]);
const E = await import(process.argv[4]);
const job = JSON.parse(fs.readFileSync(process.argv[5], 'utf8'));
const raw = fs.readFileSync(job.raw), img = { data: raw, width: job.w, height: job.h, channels: 3 };
const S = N.parseStrip(job.strip);
const out = { codes: [] };
for (const q of job.quads) {
  const s = E.pickScale(S, q.quad), lv = E.level(img, s, new Map());
  out.codes.push({ s, c: Array.from(N.stripBits(E.gridCells(S, lv, s, q.quad, ...q.off), S.grid[0], S.grid[1])) });
}
// A tie: a-1 (the leader) and b-2 (the same image); the strip is closer to b-2 → b-2 first, distances per position unchanged.
const vis = { top: [{ id: 'a-1', d: 30 }, { id: 'b-2', d: 33 }, { id: 'c-3', d: 60 }], dist: id => ({ 'a-1': 30, 'b-2': 33, 'c-3': 60 })[id] ?? 256 };
const dists = m => ids => new Map(ids.map(id => [id, m[id]]));
let r = N.refineByNumber(S, vis, dists({ 'a-1': 9, 'b-2': 4 }));
assert.deepEqual(r.top.map(t => [t.id, t.d]), [['b-2', 30], ['a-1', 33], ['c-3', 60]]);
assert.equal(r.dist('b-2'), 30); assert.equal(r.dist('c-3'), 60); assert.equal(r.number.to, 'b-2');
// A margin below the threshold — the order does not change.
assert.equal(N.refineByNumber(S, vis, dists({ 'a-1': 4.3, 'b-2': 4 })), vis);
// A different artwork (sameArt = false) is not reordered.
assert.equal(N.refineByNumber(S, vis, dists({ 'a-1': 9, 'b-2': 4 }), 0.5, () => false), vis);
// No tie (the second is farther than NEAR) — no changes and no strip computation.
let called = false;
const far = { top: [{ id: 'a-1', d: 30 }, { id: 'b-2', d: 45 }], dist: vis.dist };
assert.equal(N.refineByNumber(S, far, ids => { called = true; return new Map(); }), far); assert.equal(called, false);
// The index attaches to phash; without strip.json — as before.
const idx = P.parseIndex(job.phash);
assert.equal(idx.strip, undefined); P.withStrip(idx, job.strip); assert.ok(idx.strip);
assert.ok(P.catalogDistance(idx, 'a-1', 'b-2') <= P.SAME_ART); assert.ok(P.catalogDistance(idx, 'a-1', 'c-3') > P.SAME_ART);
console.log(JSON.stringify(out));
'''


def main():
    files = sorted((Path.home() / '.cache/pokemon-collection/img').glob('*.png'))[:1]
    if not files:
        print('SKIP: no image cache (make phash)')
        return
    bs.setup()
    import recog_bench as rb
    card = te.catalog_array(files[0])
    H, W = 1000, 760
    canvas = Image.new('RGB', (W, H), (60, 50, 40))
    src = [(0, 0), (card.shape[1], 0), (card.shape[1], card.shape[0]), (0, card.shape[0])]
    dst = [(110, 80), (640, 120), (680, 930), (80, 880)]
    canvas.paste(Image.fromarray(card.astype('uint8')).transform((W, H), Image.PERSPECTIVE, rb.solve_h(dst, src), Image.BICUBIC), (0, 0))
    arr = np.asarray(canvas, dtype=np.float32)
    quads = [{'quad': [list(p) for p in dst], 'off': [0, 0, 1]}, {'quad': [list(p) for p in dst], 'off': [0.01, -0.02, 0.98]},
             {'quad': [[10, 10], [70, 12], [72, 95], [8, 92]], 'off': [0, 0, 1]}]
    py = []
    for q in quads:
        s = te.pick_scale(q['quad'])
        raw = bs.strip_bits(te.cells(te.level(arr, s), s, q['quad'], *q['off']))
        codes = [v for b in raw for v in (b & 15, b >> 4)][:bs.GRID[0] * bs.GRID[1]]
        py.append((s, codes))
    n = bs.GRID[0] * bs.GRID[1]
    blob = bytes(np.zeros((3, (n + 1) // 2), np.uint8).tobytes())
    strip = {'v': 2, 'grid': bs.GRID, 'sub': bs.SUB, 'inset': bs.INSET, 'ids': ['a-1', 'b-2', 'c-3'], 'h': base64.b64encode(blob).decode()}
    hashes = np.zeros((3, 32), np.uint8)
    hashes[2] = 255
    phash = {'ids': ['a-1', 'b-2', 'c-3'], 'h': base64.b64encode(hashes.tobytes()).decode()}
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / 'p.rgb').write_bytes(arr.astype('uint8').tobytes())
        (Path(tmp) / 'job.json').write_text(json.dumps({'raw': str(Path(tmp) / 'p.rgb'), 'w': W, 'h': H, 'quads': quads, 'strip': strip, 'phash': phash}))
        (Path(tmp) / 't.mjs').write_text(JS)
        r = subprocess.run(['node', str(Path(tmp) / 't.mjs'), *[(ROOT / f'web/{m}').as_uri() for m in ('numstrip.js', 'phash.js', 'embed.js')],
                            str(Path(tmp) / 'job.json')], capture_output=True, text=True)
    if r.returncode:
        sys.stderr.write(r.stderr)
        raise SystemExit('FAIL: node')
    out = json.loads(r.stdout)
    for (s, c), j in zip(py, out['codes']):
        assert s == j['s'], (s, j['s'])
        diff = sum(1 for a, b in zip(c, j['c']) if a != b)
        # float32/float64 rounding can shift a cell at a quantization step boundary.
        assert diff <= 2, f'JS and Python strip codes differ in {diff} cells'
    print(f'PASS: strip code JS = Python (3 frames, levels {[s for s, _ in py]}), a tie reordered by the strip, '
          'the margin threshold and "the same artwork" are respected, without a tie the strip is not computed')


if __name__ == '__main__':
    main()
