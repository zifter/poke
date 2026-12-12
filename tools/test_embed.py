"""The card color descriptor: web/embed.js features match tools/train_embed.py, the index attaches
only when the card list matches, without embed.json recognition works by dHash as before.

  python3 tools/test_embed.py   (needs Node.js, Pillow and numpy — the script restarts itself in tools/.venv)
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

import train_embed as te  # noqa: E402

np.seterr(all='ignore')  # numpy 2.0 + Accelerate (macOS) prints false warnings in matmul

JS = r'''
import fs from 'node:fs';
import assert from 'node:assert/strict';
const E = await import(process.argv[2]);
const P = await import(process.argv[3]);
const job = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
const raw = fs.readFileSync(job.raw), img = { data: raw, width: job.w, height: job.h, channels: 3 };
const out = { feats: [] };
const cache = new Map(), cfg = { grid: job.embed.grid, sub: job.embed.sub, inset: job.embed.inset };
for (const q of job.quads) {
  const s = E.pickScale(cfg, q.quad);
  // the level comes through embedQuad (the cache), the features directly
  E.embedQuad({ ...cfg, dim: 1, mu: new Float32Array(528), P: new Float32Array(528) }, img, q.quad, cache, [[0, 0, 1]]);
  out.feats.push({ s, f: Array.from(E.cellFeatures(cfg, cache.get(s), s, q.quad, ...q.off)) });
}
// The index attaches only when the card list matches; without it nearest is plain dHash.
const idx = P.parseIndex(job.phash);
assert.equal(P.withEmbed(P.parseIndex(job.phash), { ...job.embed, ids: job.embed.ids.slice().reverse() }).emb, undefined);
P.withEmbed(idx, job.embed);
assert.ok(idx.emb);
const h = [new Uint8Array(32)];
const plain = P.nearest(idx, h), mixed = P.nearest(idx, h, 12, E.embedDistances(idx.emb, [E.project(idx.emb, out.feats[0].f)]));
assert.equal(plain.top[0].d, 0); // the card with a zero hash
out.mixed = mixed.top.map(t => [t.id, t.d]);
out.proj = Array.from(E.project(idx.emb, out.feats[0].f));
console.log(JSON.stringify(out));
'''


def main():
    files = [p for p in sorted((Path.home() / '.cache/pokemon-collection/img').glob('*.png'))[:3]]
    if not files:
        print('SKIP: no image cache (make phash)')
        return
    rng = np.random.default_rng(5)
    # A photo: a catalog card stretched onto a canvas with perspective (as in the benchmark).
    card = te.catalog_array(files[0])
    H, W = 900, 700
    canvas = Image.new('RGB', (W, H), (40, 60, 80))
    src = [(0, 0), (card.shape[1], 0), (card.shape[1], card.shape[0]), (0, card.shape[0])]
    dst = [(120, 90), (560, 140), (600, 780), (90, 720)]
    import recog_bench as rb
    back = rb.solve_h(dst, src)
    canvas.paste(Image.fromarray(card.astype('uint8')).transform((W, H), Image.PERSPECTIVE, back, Image.BICUBIC), (0, 0))
    arr = np.asarray(canvas, dtype=np.float32)
    quads = [{'quad': [list(p) for p in dst], 'off': [0, 0, 1]}, {'quad': [list(p) for p in dst], 'off': [0.01, -0.02, 0.95]},
             {'quad': [[10, 10], [60, 12], [62, 80], [8, 78]], 'off': [0, 0, 1]}]          # a small card: level s=1
    py = []
    for q in quads:
        s = te.pick_scale(q['quad'])
        py.append((s, te.features(te.cells(te.level(arr, s), s, q['quad'], *q['off']))))
    # A small index of three cards: the projection and calibration as in train_embed.py.
    k = 8
    mu, P = rng.normal(0, 0.1, te.DIM).astype(np.float32), rng.normal(0, 0.05, (te.DIM, k)).astype(np.float32)
    Y = np.stack([(te.catalog_features(f) - mu) @ P for f in files])
    scale = (np.abs(Y).max(0) / 127).astype(np.float32)
    E = np.clip(np.round(Y / scale), -127, 127).astype(np.int8)
    ids = ['a-1', 'b-2', 'c-3']
    b64 = lambda a: base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()  # noqa: E731
    embed = {'v': 1, 'dim': k, 'grid': te.GRID, 'sub': te.SUB, 'inset': te.INSET, 'ids': ids, 'mu': b64(mu), 'P': b64(P), 'scale': b64(scale), 'e': b64(E), 'calib': {'gen': 0.5, 'imp': 3.0}}
    hashes = np.zeros((3, 32), np.uint8)
    hashes[1:] = 255
    phash = {'ids': ids, 'h': b64(hashes)}
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / 'p.rgb').write_bytes(arr.astype('uint8').tobytes())
        (Path(tmp) / 'job.json').write_text(json.dumps({'raw': str(Path(tmp) / 'p.rgb'), 'w': W, 'h': H, 'quads': quads, 'embed': embed, 'phash': phash}))
        (Path(tmp) / 't.mjs').write_text(JS)
        r = subprocess.run(['node', str(Path(tmp) / 't.mjs'), (ROOT / 'web/embed.js').as_uri(), (ROOT / 'web/phash.js').as_uri(), str(Path(tmp) / 'job.json')],
                           capture_output=True, text=True)
    if r.returncode:
        sys.stderr.write(r.stderr)
        raise SystemExit('FAIL: node')
    out = json.loads(r.stdout)
    for (s, f), j in zip(py, out['feats']):
        assert s == j['s'], (s, j['s'])
        diff = np.abs(f - np.array(j['f'])).max()
        # Python takes the level from a float32 copy of the photo (the same bytes), JS from bytes: only rounding differs.
        assert diff < 2e-3, f'JS and Python features differ: {diff}'
    proj = (py[0][1] - mu.astype(np.float64)) @ P.astype(np.float64)
    assert np.abs(proj - np.array(out['proj'])).max() < 1e-3
    assert out['mixed'][0][0] == 'a-1'
    print(f'PASS: features JS = Python (3 frames, levels {[s for s, _ in py]}), the projection, the index attaches only when the cards match; '
          f'mixed distance {out["mixed"]}')



def cache_without_pickle():
    """train_embed feature cache: explicit dtypes, read without pickle, a foreign or old file is recomputed."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / 'cache.npz'
        X, Xa, la = np.ones((3, 4)), np.zeros((5, 4)), np.arange(5)
        te.save_cache(path, 'k1', X, Xa, la)
        got = te.load_cache(path, 'k1')
        assert got and np.array_equal(got[0], X) and got[2].dtype == np.int64
        assert te.load_cache(path, 'other') is None, 'another key means a recompute'
        # A file with an object array (what a tampered cache could look like) is not read: allow_pickle=False.
        np.savez(path, key=np.array(['k1'], dtype=object), X=X, Xa=Xa, la=la)
        assert te.load_cache(path, 'k1') is None
        assert te.load_cache(Path(tmp) / 'missing.npz', 'k1') is None
    print('PASS: train_embed feature cache: explicit dtypes, no pickle, a foreign file is not read')


if __name__ == '__main__':
    cache_without_pickle()
    main()
