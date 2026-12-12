"""Training a compact color descriptor of the card (web/embed.json) for local photo recognition.

Why: dHash (web/phash.js) looks only at the brightness of the artwork window. For cards with a smooth image
(energies, full art, gradients) it is unstable: glare or holo flips bits, and color is not taken into account.
Here is a second descriptor: the top of the rectified card (name and artwork, 60% of the height: the bottom is often cut off by the frame,
covered by a pocket or shines with reverse-holo foil) → a 16×14 brightness grid (normalized per card) + 8×7 chroma
→ 336 numbers → a linear LDA projection to 32 numbers, trained on distorted copies of cards
of the train split (artwork groups from tools/recog_bench.py; test and validation cards are not used for training).
The projection suppresses what glare, light, a sleeve, blur, compression and an inaccurate frame change, and keeps what
tells cards apart. The index has the projections of all catalog cards (int8); search is a full scan.

  tools/.venv/bin/python tools/train_embed.py --grid 16,14 --inset 0.03,0.02,0.97,0.6   → web/embed.json (training, ~3 min)
  tools/.venv/bin/python tools/train_embed.py --reuse web/embed.json  — the same index after make phash (new cards)
  tools/.venv/bin/python tools/recog_bench.py --compare baseline               — comparison on the benchmark

Feature extraction must match web/embed.js (check: tools/test_embed.py).
"""
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import argparse, base64, json, math, os, random, sys, time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import numpy as np  # noqa: E402

np.seterr(all='ignore')  # numpy 2.0 + Accelerate (macOS) prints false warnings in matmul

GRID = (16, 22)          # cells across the width and height of the area (brightness); chroma — half as dense (both even)
SUB = 3                  # subsamples per cell along each axis
INSET = (0.03, 0.025, 0.97, 0.975)   # the card area (shares): without the outer edge — the detector frame and the sleeve eat it
OFFSETS = [(0, 0, 1), (0, 0, 0.95), (0, 0, 1.05)]   # as in phash.js: the frame is known to ±3–5%
DIM = 528
AUG_VERSION = 2          # bump when augment() changes — the feature cache is rebuilt


# ---------------- Features (a copy of web/embed.js) ----------------

def level(arr, s):
    """Downscaling s times by averaging s×s blocks. arr — float32 H×W×3."""
    if s == 1:
        return arr
    H, W = arr.shape[0] // s, arr.shape[1] // s
    return arr[:H * s, :W * s].reshape(H, s, W, s, 3).mean((1, 3), dtype=np.float64).astype(np.float32)


def homography(q):
    (x0, y0), (x1, y1), (x2, y2), (x3, y3) = q
    dx1, dx2, dx3 = x1 - x2, x3 - x2, x0 - x1 + x2 - x3
    dy1, dy2, dy3 = y1 - y2, y3 - y2, y0 - y1 + y2 - y3
    g = h = 0.0
    if abs(dx3) > 1e-9 or abs(dy3) > 1e-9:
        den = dx1 * dy2 - dx2 * dy1
        g, h = (dx3 * dy2 - dx2 * dy3) / den, (dx1 * dy3 - dx3 * dy1) / den
    a, b, d, e = x1 - x0 + g * x1, x3 - x0 + h * x3, y1 - y0 + g * y1, y3 - y0 + h * y3
    return lambda u, v: ((a * u + b * v + x0) / (g * u + h * v + 1), (d * u + e * v + y0) / (g * u + h * v + 1))


def pick_scale(quad):
    cw = math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1])
    s = 1
    while cw / (2 * s) >= GRID[0] * SUB:
        s *= 2
    return s


def configure(grid, inset):
    """Another grid/area (experiments); written to embed.json, JS takes it from there."""
    global GRID, INSET, DIM, U0, V0
    GRID, INSET = tuple(grid), tuple(inset)
    DIM = GRID[0] * GRID[1] + GRID[0] * GRID[1] // 2
    U0, V0 = _uv()


def _uv():
    gw, gh = GRID
    i = (np.arange(SUB) + 0.5) / SUB
    u = ((np.arange(gw)[:, None] + i[None, :]) / gw).reshape(-1)   # gw*SUB
    v = ((np.arange(gh)[:, None] + i[None, :]) / gh).reshape(-1)
    return INSET[0] + u * (INSET[2] - INSET[0]), INSET[1] + v * (INSET[3] - INSET[1])


U0, V0 = _uv()


def cells(lv, s, quad, dx=0.0, dy=0.0, sc=1.0):
    """The mean RGB of grid cells over the quad (pixels of the original photo) from level lv (scale s)."""
    H = homography([((x + 0.5) / s - 0.5, (y + 0.5) / s - 0.5) for x, y in quad])
    u = 0.5 - sc / 2 + dx + U0 * sc
    v = 0.5 - sc / 2 + dy + V0 * sc
    uu, vv = np.meshgrid(u, v)                    # (gh*SUB, gw*SUB)
    px, py = H(uu, vv)
    h, w = lv.shape[:2]
    px = np.clip(px, 0, w - 1.001)
    py = np.clip(py, 0, h - 1.001)
    xi, yi = px.astype(np.int64), py.astype(np.int64)
    fx, fy = (px - xi)[..., None], (py - yi)[..., None]
    val = (lv[yi, xi] * (1 - fx) + lv[yi, xi + 1] * fx) * (1 - fy) + (lv[yi + 1, xi] * (1 - fx) + lv[yi + 1, xi + 1] * fx) * fy
    gw, gh = GRID
    return val.reshape(gh, SUB, gw, SUB, 3).mean((1, 3))


def features(c):
    """c — (gh, gw, 3) RGB of cells → 528 features: brightness (normalized) + chroma r, g on a half-density grid."""
    L = c.mean(2).reshape(-1)
    Lz = (L - L.mean()) / (L.std() + 8)
    gh, gw = c.shape[:2]
    c2 = c.reshape(gh // 2, 2, gw // 2, 2, 3).sum((1, 3))
    S = c2.sum(2) + 120
    return np.concatenate([Lz, (c2[..., 0] / S).reshape(-1), (c2[..., 1] / S).reshape(-1)]).astype(np.float64)


def query_features(arr, quad, offsets=OFFSETS):
    s = pick_scale(quad)
    lv = level(arr, s)
    return [features(cells(lv, s, quad, *o)) for o in offsets]


def catalog_array(path):
    from PIL import Image
    with Image.open(path) as im:
        im.load()
        rgba = im.convert('RGBA')
    bg = Image.new('RGB', rgba.size, (255, 255, 255))
    bg.paste(rgba, mask=rgba.split()[3])
    return np.asarray(bg, dtype=np.float32)


def catalog_features(path):
    arr = catalog_array(path)
    h, w = arr.shape[:2]
    return query_features(arr, [(0, 0), (w, 0), (w, h), (0, h)], offsets=[(0, 0, 1)])[0]


def catalog_features_or_zero(path):
    try:
        return catalog_features(path) if path else np.zeros(DIM)
    except Exception:  # noqa: BLE001 — a broken image: the card is left without a descriptor
        return np.zeros(DIM)


# ---------------- Distorted copies (train only) ----------------

def augment(args):
    """A card on a background with perspective, light, glare, foil, a sleeve, blur, noise, JPEG and an inaccurate frame → features."""
    path, seed, n = args
    import io
    from PIL import Image, ImageDraw, ImageFilter
    import recog_bench as rb
    rng = random.Random(seed)
    out = []
    base = Image.fromarray(catalog_array(path).astype('uint8'))
    for _ in range(n):
        cw = rng.randint(140, 420)
        ch = round(cw * 88 / 63)
        card = base.resize((cw, ch), Image.LANCZOS)
        if rng.random() < 0.3:  # reverse holo / holo: the catalog has the regular version
            card = rb.foil(card, rng, reverse=rng.random() < 0.7)
        if rng.random() < 0.3:  # a sleeve, haze, camera processing: paler colors
            from PIL import ImageEnhance
            card = ImageEnhance.Color(card).enhance(rng.uniform(0.55, 0.95))
        pad = 0
        if rng.random() < 0.45:
            layer, pad = rb.sleeve(card, rng, rng.uniform(0.07, 0.11) if rng.random() < 0.3 else rng.uniform(0.01, 0.03))
        else:
            layer = card.convert('RGBA')
        lw, lh = layer.size
        W, H = round(lw * 1.6), round(lh * 1.4)
        scene = rb.background(rng, W, H, rng.choice(['plain', 'cloth', 'wood']), []).convert('RGBA')
        rot, persp = math.radians(rng.uniform(-20, 20)), rng.uniform(0, 0.1)
        src = [(0, 0), (lw, 0), (lw, lh), (0, lh)]
        dst = []
        for x, y in src:
            X, Y = x - lw / 2 + rng.uniform(-persp, persp) * lw * 0.5, y - lh / 2 + rng.uniform(-persp, persp) * lh * 0.5
            X, Y = X * math.cos(rot) - Y * math.sin(rot), X * math.sin(rot) + Y * math.cos(rot)
            dst.append((W / 2 + X, H / 2 + Y))
        fwd, back = rb.solve_h(src, dst), rb.solve_h(dst, src)
        scene.alpha_composite(layer.transform((W, H), Image.PERSPECTIVE, back, Image.BICUBIC))
        quad = [rb.apply_h(fwd, (pad + x, pad + y)) for x, y in [(0, 0), (cw, 0), (cw, ch), (0, ch)]]
        if rng.random() < 0.2:  # a finger at the edge
            e = rng.randrange(4)
            p, q = quad[e], quad[(e + 1) % 4]
            t = rng.uniform(0.2, 0.8)
            fx, fy = p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t
            r = cw * rng.uniform(0.08, 0.16)
            ImageDraw.Draw(scene).ellipse([fx - r, fy - r, fx + r, fy + r], fill=(rng.randint(170, 235), rng.randint(120, 175), rng.randint(95, 140), 255))
        arr = np.asarray(scene.convert('RGB'), dtype=np.float32)
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        if rng.random() < 0.5:
            gx, gy, rx, ry = rng.uniform(0, W), rng.uniform(0, H), rng.uniform(0.1, 0.5) * cw, rng.uniform(0.1, 0.4) * ch
            a = (np.exp(-(((xx - gx) / rx) ** 2 + ((yy - gy) / ry) ** 2)) * rng.uniform(0.3, 0.95))[..., None]
            arr = arr * (1 - a) + 255 * a
        if rng.random() < 0.3:
            ang, f = rng.uniform(0, math.pi), rng.uniform(0.01, 0.04) * 300 / cw
            ph = (xx * math.cos(ang) + yy * math.sin(ang)) * f * 2 * math.pi
            arr += np.stack([np.sin(ph), np.sin(ph + 2.1), np.sin(ph + 4.2)], -1) * rng.uniform(8, 35)
        if rng.random() < 0.15:
            arr = 255 * (arr / 255) ** rng.uniform(1.4, 2.4) * rng.uniform(0.45, 0.8)
        arr *= np.array([rng.uniform(0.85, 1.12), rng.uniform(0.92, 1.06), rng.uniform(0.78, 1.12)], np.float32) * rng.uniform(0.75, 1.15)
        arr += np.random.default_rng(rng.randint(0, 1 << 30)).normal(0, rng.uniform(1, 8), arr.shape)
        img = Image.fromarray(np.clip(arr, 0, 255).astype('uint8'))
        if rng.random() < 0.4:
            img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.5, 3) * cw / 300))
        buf = io.BytesIO()
        img.save(buf, 'JPEG', quality=rng.randint(20, 90))
        arr = np.asarray(Image.open(io.BytesIO(buf.getvalue())).convert('RGB'), dtype=np.float32)
        # An inaccurate detector frame: corner noise and sometimes one side shifted (a pocket/sleeve edge).
        qd = [[x + rng.gauss(0, 0.015) * cw, y + rng.gauss(0, 0.015) * ch] for x, y in quad]
        if rng.random() < 0.25:
            side, t = rng.randrange(4), rng.uniform(-0.05, 0.05)
            a, b, c, d = side, (side + 1) % 4, (side + 2) % 4, (side + 3) % 4
            for i, o in ((a, qd[d]), (b, qd[c])):
                qd[i] = [qd[i][0] + (qd[i][0] - o[0]) * t, qd[i][1] + (qd[i][1] - o[1]) * t]
        out.append(query_features(arr, qd, offsets=[(0, 0, 1)])[0])
    return out


# ---------------- Training ----------------

def lda(Xc, Xa, la, dim, reg=1e-3):
    """Xc — clean card features (classes), Xa — distorted copies with labels la (indexes into Xc)."""
    mu = Xc.mean(0)
    R = Xa - Xc[la]                                     # what the distortions change
    Sw = R.T @ R / len(R)
    Sw += np.eye(Sw.shape[0]) * reg * np.trace(Sw) / Sw.shape[0]
    B = Xc - mu
    Sb = B.T @ B / len(B)
    ev, U = np.linalg.eigh(Sw)
    Wh = U / np.sqrt(ev)                                # whitening the within-class spread
    ev2, V = np.linalg.eigh(Wh.T @ Sb @ Wh)
    order = np.argsort(ev2)[::-1][:dim]
    return mu, Wh @ V[:, order], ev2[order]


def b64(a):
    return base64.b64encode(np.ascontiguousarray(a, dtype=np.float32).tobytes()).decode()


def reindex(a):
    """The existing projection, the index over the current phash.json card list (ids must match, otherwise the PWA does not use it)."""
    import recog_bench as rb
    old = json.loads(Path(a.reuse).read_text())
    cfg = (old['grid'], old['inset'])
    configure(*cfg)
    f = lambda k: np.frombuffer(base64.b64decode(old[k]), dtype=np.float32)  # noqa: E731
    mu, P, scale = f('mu').astype(np.float64), f('P').astype(np.float64).reshape(-1, old['dim']), f('scale')
    ids, _ = rb.load_index()
    files = rb.card_files()
    with ProcessPoolExecutor(a.workers, initializer=configure, initargs=cfg) as ex:
        X = np.array(list(ex.map(catalog_features_or_zero, [str(files.get(i) or '') for i in ids], chunksize=64)))
    E = np.clip(np.round(((X - mu) @ P) / scale), -127, 127).astype(np.int8)
    out = {**old, 'built': time.strftime('%Y-%m-%d'), 'ids': ids, 'e': base64.b64encode(E.tobytes()).decode()}
    Path(a.out).write_text(json.dumps(out, separators=(',', ':')))
    print(f'index {Path(a.out).name} recomputed with the existing projection: {len(ids)} cards (was {len(old["ids"])}), '
          f'without an image {int((np.abs(X).sum(1) == 0).sum())}')


# The feature cache holds only numeric arrays and a key string of explicit dtypes and is read with allow_pickle=False,
# so a cache file cannot run code. An old cache (or a foreign file) with object arrays is not read; features are recomputed.
def save_cache(path, key, X, Xa, la):
    np.savez(path, key=np.array(key, dtype=np.str_), X=np.asarray(X, dtype=np.float64),
             Xa=np.asarray(Xa, dtype=np.float64), la=np.asarray(la, dtype=np.int64))


def load_cache(path, key):
    if not Path(path).exists():
        return None
    try:
        with np.load(path, allow_pickle=False) as z:
            if z['key'].dtype.kind != 'U' or str(z['key']) != key:
                return None
            X, Xa, la = z['X'], z['Xa'], z['la']
    except (ValueError, KeyError, OSError) as err:
        print('feature cache unreadable, recomputing:', err)
        return None
    if X.dtype != np.float64 or Xa.dtype != np.float64 or la.dtype.kind not in 'iu':
        return None
    return X, Xa, la


def main():
    import recog_bench as rb
    ap = argparse.ArgumentParser()
    ap.add_argument('--cards', type=int, default=6000, help='train cards for distorted copies')
    ap.add_argument('--aug', type=int, default=4, help='copies per card')
    ap.add_argument('--dim', type=int, default=32)
    ap.add_argument('--grid', default=','.join(map(str, GRID)), help='cells across the width,height (even)')
    ap.add_argument('--inset', default=','.join(map(str, INSET)), help='the card area x0,y0,x1,y1 (shares)')
    ap.add_argument('--reg', type=float, default=1e-3)
    ap.add_argument('--out', default=str(ROOT / 'web/embed.json'))
    ap.add_argument('--reuse', help='take the trained projection from this embed.json and only recompute the index '
                    '(new sets after make phash: fast, without retraining)')
    ap.add_argument('--workers', type=int, default=max(2, (os.cpu_count() or 4) - 2))
    ap.add_argument('--cache', default=str(rb.CACHE / 'embed-train.npz'), help='the feature cache (retraining without generation)')
    a = ap.parse_args()
    t0 = time.time()
    if a.reuse:
        return reindex(a)
    cfg = ([int(v) for v in a.grid.split(',')], [float(v) for v in a.inset.split(',')])
    configure(*cfg)
    ids, _ = rb.load_index()
    split = rb.split_of()
    files = rb.card_files()
    cache = Path(a.cache)
    key = f'{AUG_VERSION}:{rb.VERSION}:{a.cards}:{a.aug}:{len(ids)}:{GRID}:{SUB}:{INSET}'
    cached = load_cache(cache, key)
    if cached:
        X, Xa, la = cached
        print('features from the cache', cache)
    else:
        with ProcessPoolExecutor(a.workers, initializer=configure, initargs=cfg) as ex:
            X = np.array(list(ex.map(catalog_features_or_zero, [str(files.get(i) or '') for i in ids], chunksize=64)))
            print(f'catalog: {len(ids)} cards, {time.time() - t0:.0f} s', flush=True)
            pos = {c: k for k, c in enumerate(ids)}
            train = sorted(c for c in ids if split.get(c) == 'train' and files.get(c))
            random.Random(1).shuffle(train)
            train = train[:a.cards]
            jobs = [(str(files[c]), 1000 + k, a.aug) for k, c in enumerate(train)]
            Xa, la = [], []
            for k, feats in enumerate(ex.map(augment, jobs, chunksize=16)):
                Xa += feats
                la += [pos[train[k]]] * len(feats)
            Xa, la = np.array(Xa), np.array(la)
        print(f'distorted copies: {len(Xa)} ({len(train)} train cards), {time.time() - t0:.0f} s', flush=True)
        cache.parent.mkdir(parents=True, exist_ok=True)
        save_cache(cache, key, X, Xa, la)
    tr = np.array([split.get(c) == 'train' for c in ids])
    # The between-class spread — over all train cards; the within-class spread — over the distorted copies.
    tr_idx = np.nonzero(tr)[0]
    remap = {int(g): k for k, g in enumerate(tr_idx)}
    mu, P, ev = lda(X[tr_idx], Xa, np.array([remap[int(i)] for i in la]), a.dim, a.reg)
    Y = (X - mu) @ P
    # Calibration to the "bits out of 256" scale like dHash: the median of same cards → 40, of different cards → 128 (on train copies).
    rng = np.random.default_rng(0)
    sel = rng.choice(len(Xa), min(4000, len(Xa)), replace=False)
    Q = (Xa[sel] - mu) @ P
    gen = np.sqrt(((Q - Y[la[sel]]) ** 2).sum(1))
    imp = np.sqrt(((Q - Y[rng.choice(len(Y), len(sel))]) ** 2).sum(1))
    g50, i50 = float(np.median(gen)), float(np.median(imp))
    # Quantization: int8 per dimension.
    scale = np.abs(Y).max(0) / 127
    E = np.clip(np.round(Y / scale), -127, 127).astype(np.int8)
    # Accuracy on train copies (a sanity check) — a full scan over the whole catalog.
    Yq = E.astype(np.float32) * scale
    d = ((Q[:, None, :] - Yq[None, :, :]) ** 2).sum(2) if len(Q) * len(Yq) < 3e7 else None
    if d is not None:
        print(f'train copies: top1 {np.mean(d.argmin(1) == la[sel]):.1%}')
    out = {'v': 1, 'grid': GRID, 'sub': SUB, 'inset': INSET, 'dim': a.dim, 'built': time.strftime('%Y-%m-%d'),
           'trained': {'cards': int(len(set(la.tolist()))), 'aug': int(len(Xa)), 'split': 'train (tools/recog_bench.py)', 'date': time.strftime('%Y-%m-%d')},
           'calib': {'gen': round(g50, 4), 'imp': round(i50, 4)},
           'mu': b64(mu), 'P': b64(P), 'scale': b64(scale), 'ids': ids, 'e': base64.b64encode(E.tobytes()).decode()}
    Path(a.out).write_text(json.dumps(out, separators=(',', ':')))
    print(f'index {Path(a.out).name}: {len(ids)} cards × {a.dim}, {Path(a.out).stat().st_size // 1024} KB; calibration same {g50:.2f} / different {i50:.2f}; '
          f'{time.time() - t0:.0f} s')


if __name__ == '__main__':
    main()
