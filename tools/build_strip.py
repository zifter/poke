"""The number strip index (web/strip.json) — telling reprints with the same artwork apart (web/numstrip.js).

The code of the card's bottom strip (number, set code and symbol, rarity, year): the brightness of a 48×8 grid, normalized per strip,
4 bits per cell. Stored only for cards that have an artwork in the catalog closer than MAXD dHash bits
(by web/phash.json): only those are confused by image matching. The code must match web/numstrip.js
(check: tools/test_numstrip.py).

  tools/.venv/bin/python tools/build_strip.py        (part of make phash)
"""
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import argparse, base64, json, os, sys, time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import numpy as np  # noqa: E402
import train_embed as te  # noqa: E402

np.seterr(all='ignore')
GRID = (48, 8)
SUB = 3
INSET = (0.05, 0.88, 0.95, 0.965)
MAXD = 40


def setup():
    te.configure(GRID, INSET)
    te.SUB = SUB
    te.U0, te.V0 = te._uv()


def strip_bits(c):
    """c — (gh, gw, 3) the mean RGB of cells → brightness normalized per strip (z), 4 bits per cell
    (like stripCode in numstrip.js): q = clamp(round(z·3 + 7.5), 0, 15), two cells per byte (the lower one first)."""
    L = c.mean(2).reshape(-1)
    z = (L - L.mean()) / (L.std() + 4)
    q = np.clip(np.floor(z * 3 + 8), 0, 15).astype(np.uint8)
    if len(q) % 2:
        q = np.append(q, 0)
    return (q[0::2] | (q[1::2] << 4)).tobytes()


def strip_hash(arr, quad, dx=0.0, dy=0.0, sc=1.0):
    s = te.pick_scale(quad)
    return strip_bits(te.cells(te.level(arr, s), s, quad, dx, dy, sc))


def catalog_strip(path):
    try:
        a = te.catalog_array(path)
    except Exception:  # noqa: BLE001
        return None
    h, w = a.shape[:2]
    return strip_hash(a, [(0, 0), (w, 0), (w, h), (0, h)])


def tie_prone(words):
    """Cards that have another card closer than MAXD bits by artwork dHash."""
    n = len(words)
    keep = np.zeros(n, bool)
    for i in range(n):
        d = np.bitwise_count(words ^ words[i]).sum(1)
        d[i] = 256
        keep[i] = d.min() <= MAXD
    return keep


def main():
    import recog_bench as rb
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(ROOT / 'web/strip.json'))
    ap.add_argument('--workers', type=int, default=max(2, (os.cpu_count() or 4) - 2))
    a = ap.parse_args()
    t0 = time.time()
    setup()
    ids, words = rb.load_index()
    files = rb.card_files()
    sel = [c for c, k in zip(ids, tie_prone(words)) if k and files.get(c)]
    with ProcessPoolExecutor(a.workers, initializer=setup) as ex:
        hs = list(ex.map(catalog_strip, [str(files[c]) for c in sel], chunksize=32))
    out_ids, blob = [], bytearray()
    for c, h in zip(sel, hs):
        if h:
            out_ids.append(c)
            blob += h
    out = {'v': 2, 'grid': GRID, 'sub': SUB, 'inset': INSET, 'maxd': MAXD, 'built': time.strftime('%Y-%m-%d'),
           'ids': out_ids, 'h': base64.b64encode(bytes(blob)).decode()}
    Path(a.out).write_text(json.dumps(out, separators=(',', ':')))
    print(f'index {Path(a.out).name}: {len(out_ids)} cards with a similar artwork (dHash ≤ {MAXD}), '
          f'{Path(a.out).stat().st_size // 1024} KB, {time.time() - t0:.0f} s')


if __name__ == '__main__':
    main()
