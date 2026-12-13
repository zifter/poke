"""A benchmark of local card recognition from photos (web/detect.js + web/phash.js — what runs on the phone).

One command:
  tools/.venv/bin/python tools/recog_bench.py                 — build the test set (if missing) and run it
  tools/.venv/bin/python tools/recog_bench.py --save baseline — the same and write the summary to tools/recog_bench/<name>.json
  ... --compare baseline                                      — the difference from a saved summary
  ... --only real|synthetic, --types glare,blur, --limit N    — part of the set

The set (cached in ~/.cache/pokemon-collection/recog-bench, not in git):
  * real — the owner's photos from the R2 training set (tools/pull_photos.py) with labels after "Add";
    labels and frames — tools/recog_bench/real.json. For checking only, never used for training.
  * synthetic — photos built from catalog images. Cards come only from the test split
    (see split_of): the catalog is split into groups of identical artwork (reprints), and whole groups
    go to train or test, so training on train never sees the artwork of test cards.
    Distortion types: clean, rotation, perspective, glare, blur, background, occlusion, sleeve, toploader,
    lowlight, jpeg, handheld (like real photos: a hand, a sleeve, glare, sometimes foil), binder (a 3×3 page),
    holo (reverse holo or holo artwork — the catalog has the regular version), reprint (cards that have a reprint
    with the same artwork; the photo is made from a high-resolution image, not the small index image — the number reads more fairly),
    overlap (another card lying over a third to nearly half of one side, like two cards in one blister: the frame has
    three visible sides).

Metrics: found by the detector, top-1/top-5 by id, "correct artwork" (a reprint with the same image),
correct set / number of top-1, confident answers and their precision, time per photo and per card, a per-type breakdown,
separately the "matching ceiling" — the hash at exact corners (separates detector errors from matching errors), the worst errors.

Pages (several cards in one photo): the synthetic binder and real photos of the owner's binders (binder-real,
labels in tools/recog_bench/binders.json, photos in ~/.cache/pokemon-collection/recog-bench/binders/ or an R2 key).
They get a separate table: found by the detector (recall), correctly recognized among all cards in the photo, false positives
(a frame the phone would show as a card where there is no card, or a second frame on the same card) and time per page.
How to add your own shots — tools/recog_bench/README.md; a label draft: --draft-binders.

--source studio — only the photos reviewed in the labeling studio (/studio, tools/labels.py pull into
~/.cache/pokemon-collection/recog-bench/studio); --source <folder> — photos with a hand labels.json in that folder.
Their labels mark every pocket (card, back, placeholder, empty, unreadable, partial), so besides the pages table
a per-class table shows how many backs, placeholders and empty pockets the phone would show as a card.
"""
from pathlib import Path
import argparse, hashlib, io, json, math, os, random, subprocess, sys, tempfile, time

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
BENCH = ROOT / 'tools/recog_bench'
CACHE = Path(os.environ.get('RECOG_BENCH_CACHE', Path.home() / '.cache/pokemon-collection/recog-bench'))
PHOTOS = Path.home() / '.cache/pokemon-collection/photos'
sys.path.insert(0, str(ROOT / 'tools'))

VERSION = 4          # bump when the generator changes — the set is rebuilt
# New types go only to the end of the list: photos of the existing types then do not change (cards are picked in order).
TYPES = ['clean', 'rotation', 'perspective', 'glare', 'blur', 'background', 'occlusion', 'sleeve', 'toploader',
         'lowlight', 'jpeg', 'handheld', 'binder', 'holo', 'reprint', 'overlap']
# Types added after the set was first built: each takes cards from its own queue, and a cached set gets them appended
# (build_synthetic), so adding one changes no existing photo and needs no VERSION bump.
LATE_TYPES = {'overlap': 2}   # type → its queue's seed offset
PER_TYPE = 100       # single photos per type; binder — PER_TYPE // 4 pages of 9 cards
TEST_SHARE = 0.2     # the share of artwork groups in the test split (h < 0.2)
VAL_SHARE = 0.1      # the next share — validation for tuning weights (0.2 ≤ h < 0.3), the rest — train
GROUP_D = 12         # artworks closer than this (bits out of 256) are one group (reprints)
PAGE_TYPES = ['binder', 'binder-real', 'studio']   # photos with several cards — a separate pages table
REAL_TYPES = ['real', 'binder-real', 'studio']     # the owner's real photos (not synthetic)
BINDER_DIR = CACHE / 'binders'           # the owner puts their binder page photos here (not in git)
STUDIO_DIR = CACHE / 'studio'            # tools/labels.py pull: photos/<id>.<ext>, labels/<id>.json
POCKET_KINDS = ['card', 'back', 'placeholder', 'empty', 'unreadable', 'partial']
NOT_CARD = ('back', 'placeholder', 'empty')    # a frame shown as a card here is a false positive
POCKET_FLAGS = ('glare', 'angle', 'sleeve')
APP_SIDE = 1600                          # the app downscales a photo to this long side before parsing (net.js shrink)


# ---------------- Split ----------------

def load_index(path=WEB / 'phash.json'):
    import base64
    import numpy as np
    j = json.loads(Path(path).read_text())
    return j['ids'], np.frombuffer(base64.b64decode(j['h']), dtype=np.uint64).reshape(-1, 4)


def art_groups(ids, words):
    """Union-find by closeness of artwork hashes: reprints of one image are one group."""
    import numpy as np
    n = len(ids)
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for i in range(n - 1):
        d = np.bitwise_count(words[i + 1:] ^ words[i]).sum(1)
        for j in np.nonzero(d <= GROUP_D)[0]:
            a, b = find(i), find(i + 1 + int(j))
            if a != b:
                parent[a] = b
    return [find(i) for i in range(n)]


def split_of(ids=None, words=None):
    """{card_id: 'train'|'val'|'test'}; cached next to the set (depends only on phash.json)."""
    f = CACHE / 'split.json'
    if ids is None:
        ids, words = load_index()
    key = hashlib.sha1(('\n'.join(ids)).encode()).hexdigest()
    if f.exists():
        j = json.loads(f.read_text())
        if j.get('key') == key and j.get('v') == 2:
            return j['split']
    groups = art_groups(ids, words)
    members = {}
    for cid, g in zip(ids, groups):
        members.setdefault(g, []).append(cid)
    split = {}
    for ms in members.values():
        name = min(ms)  # stable regardless of index order
        h = int(hashlib.sha1(name.encode()).hexdigest()[:8], 16) / 0xffffffff
        side = 'test' if h < TEST_SHARE else 'val' if h < TEST_SHARE + VAL_SHARE else 'train'
        for cid in ms:
            split[cid] = side
    CACHE.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps({'key': key, 'v': 2, 'split': split}))
    return split


def card_files():
    import build_phash as bp
    out = {}
    for cid, url in bp.card_list():
        p = bp.cache_path(url)
        if p.exists() and p.stat().st_size:
            out[cid] = p
    return out


# ---------------- Generator ----------------

def load_card(path, w, h):
    from PIL import Image
    with Image.open(path) as im:
        im.load()
        rgba = im.convert('RGBA')
    bg = Image.new('RGB', rgba.size, (255, 255, 255))
    bg.paste(rgba, mask=rgba.split()[3])
    return bg.resize((w, h), Image.LANCZOS)


def solve_h(fr, to):
    import numpy as np
    A, B = [], []
    for (x, y), (u, v) in zip(fr, to):
        A += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        B += [u, v]
    return list(np.linalg.solve(np.array(A, float), np.array(B, float)))


def apply_h(m, p):
    x, y = p
    z = m[6] * x + m[7] * y + 1
    return [(m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z]


def background(rng, W, H, kind, others):
    """Background: plain with noise, "wood", fabric/carpet, busy (pieces of other cards — false edges)."""
    import numpy as np
    from PIL import Image, ImageFilter
    nr = np.random.default_rng(rng.randint(0, 1 << 30))
    if kind == 'busy' and others:
        bg = Image.new('RGB', (W, H), tuple(rng.randint(30, 200) for _ in range(3)))
        for p in others:
            w = rng.randint(250, 520)
            c = load_card(p, w, round(w * 88 / 63)).rotate(rng.uniform(0, 360), expand=True, fillcolor=None)
            m = Image.new('L', c.size, 0)
            m.paste(255, (0, 0, c.width, c.height))
            bg.paste(c, (rng.randint(-200, W - 100), rng.randint(-200, H - 100)))
        return bg.filter(ImageFilter.GaussianBlur(rng.uniform(0, 2.5)))
    base = np.array([rng.randint(20, 230) for _ in range(3)], np.float32)
    if kind == 'wood':
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        a = rng.uniform(0, math.pi)
        t = xx * math.cos(a) + yy * math.sin(a)
        grain = np.sin(t * rng.uniform(0.02, 0.06) + 3 * np.sin(t * 0.004)) * 18 + nr.normal(0, 6, (H, W))
        base = np.array([rng.randint(90, 170), rng.randint(60, 110), rng.randint(30, 70)], np.float32)
        arr = base + grain[..., None]
    elif kind == 'cloth':
        n = nr.normal(0, 30, (H // 4, W // 4)).astype(np.float32)
        tex = np.asarray(Image.fromarray(n).resize((W, H), Image.BILINEAR))
        arr = base + tex[..., None] + nr.normal(0, 12, (H, W, 1))
    else:
        arr = base + nr.normal(0, rng.uniform(3, 12), (H, W, 1))
    return Image.fromarray(np.clip(arr, 0, 255).astype('uint8'))


def foil(card, rng, reverse=True, strength=None):
    """Foil: reverse — reverse holo (the whole card shines except the artwork window), otherwise holo artwork.
    Rainbow stripes, sparkles and a glow over the card; the catalog has the regular version without foil."""
    import numpy as np
    from PIL import Image
    w, h = card.size
    arr = np.asarray(card, dtype=np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    ang, f = rng.uniform(0, math.pi), rng.uniform(1.5, 6) / w
    ph = (xx * math.cos(ang) + yy * math.sin(ang)) * f * 2 * math.pi + rng.uniform(0, 6.3)
    rainbow = np.stack([np.sin(ph), np.sin(ph + 2.1), np.sin(ph + 4.2)], -1)
    nr = np.random.default_rng(rng.randint(0, 1 << 30))
    sparkle = (nr.random((h, w)) > 0.985).astype(np.float32)[..., None] * rng.uniform(80, 200)
    sheen = np.exp(-(((xx - rng.uniform(0, w)) / (w * rng.uniform(0.3, 0.8))) ** 2))[..., None]
    k = strength if strength is not None else rng.uniform(0.25, 0.6)
    layer = arr + k * (rainbow * 70 + sheen * 120) + sparkle
    ax0, ay0, ax1, ay1 = 0.08 * w, 0.11 * h, 0.92 * w, 0.52 * h   # the artwork window, like ART in phash.js
    inside = ((xx >= ax0) & (xx < ax1) & (yy >= ay0) & (yy < ay1)).astype(np.float32)[..., None]
    m = (1 - inside) if reverse else inside
    return Image.fromarray(np.clip(arr * (1 - m) + layer * m, 0, 255).astype('uint8'))


def sleeve(card, rng, thick):
    """A sleeve or a toploader: a transparent border around the card and a whitish haze over it. thick — a share of the width."""
    from PIL import Image, ImageDraw
    w, h = card.size
    pad = max(2, round(w * thick))
    out = Image.new('RGBA', (w + 2 * pad, h + 2 * pad), (235, 238, 242, rng.randint(40, 110)))
    out.paste(card, (pad, pad))
    haze = Image.new('RGBA', out.size, (255, 255, 255, rng.randint(10, 45)))
    out = Image.alpha_composite(out, haze)
    d = ImageDraw.Draw(out)
    if thick > 0.05:  # toploader: light edges
        for k in range(3):
            d.rectangle([k, k, out.width - 1 - k, out.height - 1 - k], outline=(250, 250, 250, 160 - 40 * k))
    return out, pad


def render(rng, files, kind, others):
    """A single card in a 1200×1600 photo with the distortion kind. Returns (PIL RGB, truth)."""
    import numpy as np
    from PIL import Image, ImageDraw, ImageEnhance, ImageFilter
    W, H = 1200, 1600
    hard = lambda t: kind == t or (kind == 'handheld' and t in ('sleeve', 'occlusion', 'glare', 'background'))  # noqa: E731
    bgk = rng.choice(['busy', 'wood', 'cloth']) if hard('background') else rng.choice(['plain', 'plain', 'wood', 'cloth'])
    scene = background(rng, W, H, bgk, others if bgk == 'busy' else [])
    cid, path = files[0]
    k = rng.uniform(0.55, 0.85) if kind != 'jpeg' else rng.uniform(0.35, 0.55)
    ch = round(H * k * (0.85 if hard('perspective') else 1))
    cw = round(ch * 63 / 88)
    card = load_card(path, cw, ch)
    if kind == 'holo' or (kind == 'handheld' and rng.random() < 0.4):
        card = foil(card, rng, reverse=rng.random() < 0.7)
    pad = 0
    if hard('sleeve') or kind == 'toploader':
        layer, pad = sleeve(card, rng, rng.uniform(0.07, 0.11) if kind == 'toploader' else rng.uniform(0.012, 0.03))
    else:
        layer = card.convert('RGBA')
    # Geometry: rotation, perspective (corner offsets), position.
    rot = rng.uniform(-25, 25) if hard('rotation') else rng.uniform(-12, 12) if kind == 'handheld' else rng.uniform(-4, 4)
    persp = rng.uniform(0.08, 0.16) if hard('perspective') else rng.uniform(0.0, 0.04)
    lw, lh = layer.size
    cx, cy = W / 2 + rng.uniform(-0.12, 0.12) * W, H / 2 + rng.uniform(-0.1, 0.1) * H
    a = math.radians(rot)
    src = [(0, 0), (lw, 0), (lw, lh), (0, lh)]
    tilt = rng.choice([(1, 0), (0, 1)])  # a tilt "toward you" along one axis, like a phone over a table
    dst = []
    for i, (x, y) in enumerate(src):
        X, Y = x - lw / 2, y - lh / 2
        if persp:  # one side narrowed + corner noise
            sgn = -1 if (y == 0 if tilt[1] else x == 0) else 1
            if tilt[1]:
                X *= 1 - persp * (0.5 - 0.5 * sgn) * 1.2
            else:
                Y *= 1 - persp * (0.5 - 0.5 * sgn) * 1.2
            X += rng.uniform(-persp, persp) * lw * 0.3
            Y += rng.uniform(-persp, persp) * lh * 0.3
        X, Y = X * math.cos(a) - Y * math.sin(a), X * math.sin(a) + Y * math.cos(a)
        dst.append((cx + X, cy + Y))
    fwd, back = solve_h(src, dst), solve_h(dst, src)
    warped = layer.transform((W, H), Image.PERSPECTIVE, back, Image.BICUBIC)
    shadow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([tuple(p) for p in dst], fill=(0, 0, 0, 90))
    shadow = shadow.filter(ImageFilter.GaussianBlur(12))
    scene = scene.convert('RGBA')
    scene.alpha_composite(shadow, (8, 10))
    scene.alpha_composite(warped)
    quad = [apply_h(fwd, (pad + x, pad + y)) for x, y in [(0, 0), (cw, 0), (cw, ch), (0, ch)]]
    d = ImageDraw.Draw(scene)
    if hard('occlusion'):  # a finger at the edge or a corner of another card
        if kind == 'handheld' or rng.random() < 0.6:
            e = rng.randrange(4)
            p, q = quad[e], quad[(e + 1) % 4]
            t = rng.uniform(0.2, 0.8)
            fx, fy = p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t
            r = cw * rng.uniform(0.09, 0.15) * (1.3 if kind == 'occlusion' else 1)
            skin = (rng.randint(170, 235), rng.randint(120, 175), rng.randint(95, 140), 255)
            # The fingertip covers the card by 0.3–0.8 of the radius, the rest is outside.
            mx, my = sum(v[0] for v in quad) / 4, sum(v[1] for v in quad) / 4
            nx, ny = mx - fx, my - fy
            nl = math.hypot(nx, ny) or 1
            inset = r * rng.uniform(0.3, 0.8)
            ox, oy = -nx / nl * (r * 1.6 - inset), -ny / nl * (r * 1.6 - inset)
            finger = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            ImageDraw.Draw(finger).ellipse([fx - r * 1.6 + ox, fy - r * 1.6 + oy, fx + r * 1.6 + ox, fy + r * 1.6 + oy], fill=skin)
            scene.alpha_composite(finger.filter(ImageFilter.GaussianBlur(3)))
        else:
            o = load_card(others[0], round(cw * 0.9), round(ch * 0.9)) if others else Image.new('RGB', (cw, ch), (200, 60, 60))
            o = o.rotate(rng.uniform(-40, 40), expand=True).convert('RGBA')
            corner = quad[rng.randrange(4)]
            scene.alpha_composite(o, (int(corner[0] - o.width * rng.uniform(0.75, 0.9)) if corner[0] < W / 2 else int(corner[0] - o.width * rng.uniform(0.1, 0.25)),
                                      int(corner[1] - o.height * rng.uniform(0.75, 0.9)) if corner[1] < H / 2 else int(corner[1] - o.height * rng.uniform(0.1, 0.25))))
    if kind == 'overlap':  # another card over one side: two cards in a blister, a stack on the table
        o = load_card(others[0], round(cw * rng.uniform(0.9, 1.05)), round(ch * rng.uniform(0.9, 1.05))).convert('RGBA')
        o = o.rotate(rng.uniform(-14, 14), expand=True, resample=Image.BICUBIC)
        bx0, by0 = min(p[0] for p in quad), min(p[1] for p in quad)
        bx1, by1 = max(p[0] for p in quad), max(p[1] for p in quad)
        side, cover = rng.choice(['right', 'right', 'left', 'bottom']), rng.uniform(0.3, 0.45)
        if side == 'right':
            ox, oy = bx1 - cover * (bx1 - bx0), by0 + rng.uniform(0.2, 0.45) * (by1 - by0)
        elif side == 'left':
            ox, oy = bx0 + cover * (bx1 - bx0) - o.width, by0 + rng.uniform(0.2, 0.45) * (by1 - by0)
        else:
            ox, oy = bx0 + rng.uniform(-0.3, 0.3) * (bx1 - bx0), by1 - cover * (by1 - by0)
        top = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        top.paste(o, (int(ox), int(oy)), o)
        shade = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        shade.paste(Image.new('RGBA', o.size, (0, 0, 0, 110)), (int(ox) + 8, int(oy) + 10), o)
        scene.alpha_composite(shade.filter(ImageFilter.GaussianBlur(10)))
        scene.alpha_composite(top)
    del d
    arr = np.asarray(scene.convert('RGB'), dtype=np.float32)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    nr = np.random.default_rng(rng.randint(0, 1 << 30))
    if hard('glare') or kind == 'toploader':  # glare (an ellipse) and holo rainbow stripes
        for _ in range(rng.randint(1, 2)):
            gx, gy = rng.uniform(quad[0][0], quad[2][0]), rng.uniform(quad[0][1], quad[2][1])
            rx, ry = rng.uniform(60, 240), rng.uniform(40, 200)
            alpha = (np.exp(-(((xx - gx) / rx) ** 2 + ((yy - gy) / ry) ** 2)) * rng.uniform(0.5, 0.95))[..., None]
            arr = arr * (1 - alpha) + 255 * alpha
        if rng.random() < 0.6:
            ang, f = rng.uniform(0, math.pi), rng.uniform(0.004, 0.012)
            ph = (xx * math.cos(ang) + yy * math.sin(ang)) * f * 2 * math.pi
            rainbow = np.stack([np.sin(ph), np.sin(ph + 2.1), np.sin(ph + 4.2)], -1) * rng.uniform(12, 35)
            arr += rainbow
    elif rng.random() < 0.3:
        gx, gy, r = rng.uniform(0, W), rng.uniform(0, H), rng.uniform(40, 120)
        arr += (np.exp(-(((xx - gx) / r) ** 2 + ((yy - gy) / r) ** 2)) * rng.uniform(40, 90))[..., None]
    if kind == 'lowlight':
        arr = 255 * (arr / 255) ** rng.uniform(1.6, 2.4) * rng.uniform(0.45, 0.7)
        arr *= np.array([1.08, 0.98, 0.78], np.float32)  # a warm lamp
        arr += nr.normal(0, rng.uniform(5, 10), arr.shape)
    else:
        arr *= np.array([rng.uniform(0.92, 1.08), rng.uniform(0.95, 1.05), rng.uniform(0.9, 1.08)], np.float32) * rng.uniform(0.85, 1.1)
        arr += nr.normal(0, rng.uniform(1, 4), arr.shape)
    photo = Image.fromarray(np.clip(arr, 0, 255).astype('uint8'))
    if kind == 'blur':
        if rng.random() < 0.5:
            photo = photo.filter(ImageFilter.GaussianBlur(rng.uniform(2.5, 4.5)))
        else:  # motion blur
            n, a = rng.randint(9, 17), rng.uniform(0, math.pi)
            acc = np.zeros_like(np.asarray(photo, np.float32))
            base = np.asarray(photo, np.float32)
            for i in range(n):
                s = i - n // 2
                acc += np.roll(np.roll(base, round(s * math.sin(a)), 0), round(s * math.cos(a)), 1)
            photo = Image.fromarray(np.clip(acc / n, 0, 255).astype('uint8'))
    else:
        photo = photo.filter(ImageFilter.GaussianBlur(rng.uniform(0, 1.0)))
    photo = ImageEnhance.Contrast(photo).enhance(rng.uniform(0.8, 1.1))
    q = rng.randint(80, 92)
    if kind == 'jpeg':
        s = rng.uniform(0.35, 0.5)
        photo = photo.resize((round(W * s), round(H * s)), Image.BILINEAR).resize((W, H), Image.BILINEAR)
        q = rng.randint(18, 35)
    buf = io.BytesIO()
    photo.save(buf, 'JPEG', quality=q)
    return buf.getvalue(), [{'id': cid, 'quad': quad}]


def hires_url(url):
    """A high-resolution image at the source: pokemontcg.io _hires, scrydex large, TCGdex high."""
    if 'images.pokemontcg.io' in url:
        return url.replace('.png', '_hires.png')
    if 'images.scrydex.com' in url:
        return url.replace('/small', '/large')
    if 'assets.tcgdex.net' in url:
        return url.replace('/low.webp', '/high.webp')
    return None


def hires_file(cid):
    """Download (once) a high-resolution image into the set cache; None — the source does not have it."""
    import build_phash as bp
    url = hires_url(dict(bp.card_list()).get(cid, ''))
    if not url:
        return None
    p = CACHE / 'hires' / (cid + Path(url.split('?')[0]).suffix if Path(url.split('?')[0]).suffix else cid + '.png')
    if not p.exists():
        try:
            data = bp.get(url, tries=3, binary=True)
        except Exception:  # noqa: BLE001
            return None
        if hashlib.md5(data).hexdigest() == bp.CARD_BACK_MD5 or len(data) < 5000:
            return None
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    return p


def build_synthetic(split, files, seed=None, part='test'):
    """The synthetic set: for each type PER_TYPE photos from cards of the part split (deterministic by seed).
    part='test' — the benchmark; part='val' — validation for tuning weights (cards in neither test nor training)."""
    import test_detect as td
    seed = seed or (7 if part == 'test' else 11)
    out_dir = CACHE / (f'synthetic-v{VERSION}' if part == 'test' else f'synthetic-v{VERSION}-{part}')
    man = out_dir / 'manifest.json'
    cached = json.loads(man.read_text()) if man.exists() else None
    if cached and all(any(x['type'] == t for x in cached['samples']) for t in LATE_TYPES):
        return cached
    out_dir.mkdir(parents=True, exist_ok=True)
    test = sorted(c for c, s in split.items() if s == part and c in files)
    # Backgrounds and overlapping cards are not from the checked split: its artwork appears only as the target.
    train = sorted(c for c, s in split.items() if (s != 'test' if part == 'test' else s == 'train') and c in files)
    print(f'split {part}: {len(test)} cards; backgrounds from {len(train)} cards (whole artwork groups)', flush=True)
    rng = random.Random(seed)
    pool = test[:]
    rng.shuffle(pool)
    # Reprints: split cards that have a card with the same artwork in the catalog (a separate queue — the existing types do not change).
    ids, words = load_index()
    groups = art_groups(ids, words)
    size = {}
    for g in groups:
        size[g] = size.get(g, 0) + 1
    reprints = sorted(c for c, g in zip(ids, groups) if size[g] > 1 and c in set(test))
    random.Random(seed + 1).shuffle(reprints)
    samples = cached['samples'] if cached else []
    for kind in TYPES:
        if cached and (kind not in LATE_TYPES or any(x['type'] == kind for x in samples)):
            continue
        if kind in LATE_TYPES:
            queue = test[:]
            random.Random(seed + LATE_TYPES[kind]).shuffle(queue)
        n = PER_TYPE // 4 if kind == 'binder' else PER_TYPE
        for i in range(n):
            srng = random.Random(f'{seed}:{kind}:{i}')
            take = 9 if kind == 'binder' else 1
            if kind == 'reprint':
                src = None
                while reprints and not src:
                    cid = reprints.pop()
                    src = hires_file(cid)
                if not src:
                    break
                others = [files[c] for c in srng.sample(train, 6)]
                data, truth = render(srng, [(cid, src)], kind, others)
                name = f'{kind}-{i:03d}.jpg'
                (out_dir / name).write_bytes(data)
                samples.append({'file': name, 'type': kind, 'cards': truth})
                continue
            if kind in LATE_TYPES:
                chosen = [queue.pop()]
            else:
                if len(pool) < take:
                    pool = test[:]
                    rng.shuffle(pool)
                chosen = [pool.pop() for _ in range(take)]
            others = [files[c] for c in srng.sample(train, 6)]
            if kind == 'binder':
                photo, truth = td.make_page(srng, [(c, files[c]) for c in chosen], 'binder')
                buf = io.BytesIO()
                photo.save(buf, 'JPEG', quality=85)
                data = buf.getvalue()
            else:
                data, truth = render(srng, [(chosen[0], files[chosen[0]])], kind, others)
            name = f'{kind}-{i:03d}.jpg'
            (out_dir / name).write_bytes(data)
            samples.append({'file': name, 'type': kind, 'cards': truth})
        print(f'  {kind}: {n} photos', flush=True)
    man.write_text(json.dumps({'version': VERSION, 'seed': seed, 'samples': samples}))
    return json.loads(man.read_text())


BINDERS_ABOUT = ('Real photos of the owner\'s binder pages for page metrics (several cards per photo). '
                 'file — the photo name in ~/.cache/pokemon-collection/recog-bench/binders/ (not in git) or key — an R2 pokedex-photos key; '
                 'cards — all cards in the photo: id and box [ymin,xmin,ymax,xmax] 0..1000 of the photo size; empty — the number of empty pockets; '
                 'check: true — labels not reviewed, the page is skipped. Instructions — tools/recog_bench/README.md.')


def real_samples():
    """Real photos: labels from tools/recog_bench/real.json, files from the pull_photos.py cache."""
    lab = json.loads((BENCH / 'real.json').read_text())
    out = []
    for s in lab['samples']:
        p = next((q for q in (PHOTOS / s['key'], PHOTOS / 'photos' / s['key']) if q.exists()), None)
        if not p:
            continue
        out.append({'path': str(p), 'file': s['key'], 'type': 'real', 'cards': s['cards']})
    if len(out) < len(lab['samples']):
        print(f'real photos in the cache: {len(out)} of {len(lab["samples"])}: tools/.venv/bin/python tools/pull_photos.py', file=sys.stderr)
    return out


def binder_path(s):
    """A binder page photo file: file — from BINDER_DIR, key — from the R2 cache (pull_photos.py)."""
    if s.get('file'):
        p = BINDER_DIR / s['file']
        return p if p.exists() else None
    return next((q for q in (PHOTOS / s['key'], PHOTOS / 'photos' / s['key']) if q.exists()), None)


def binder_samples():
    """Real binder pages: labels in tools/recog_bench/binders.json; drafts (check: true) are skipped."""
    f = BENCH / 'binders.json'
    if not f.exists():
        return []
    lab = json.loads(f.read_text())
    out, draft, missing = [], 0, 0
    for s in lab.get('samples', []):
        if s.get('check'):
            draft += 1
            continue
        p = binder_path(s)
        if not p:
            missing += 1
            continue
        out.append({'path': str(p), 'file': s.get('file') or s['key'], 'type': 'binder-real', 'cards': s['cards']})
    if draft:
        print(f'binder pages with unreviewed labels (check: true) — {draft}, skipped', file=sys.stderr)
    if missing:
        print(f'binder page photos not found: {missing} (the {BINDER_DIR} folder or pull_photos.py)', file=sys.stderr)
    return out


def pocket_sample(path, name, label):
    """A photo with every pocket labeled (the studio or a hand labels.json) → a page sample. Pockets that are not a card
    go to the Node run as pseudo cards '~<kind>' (so a frame on them is matched, not counted as a false positive there);
    split_pockets takes them back out of the card metrics."""
    cards, kinds = [], []
    for p in label.get('pockets', []):
        kind = p.get('kind')
        if kind == 'card' and not p.get('id'):
            kind = 'unreadable'
        if kind not in POCKET_KINDS or not isinstance(p.get('box'), list) or len(p['box']) != 4:
            continue
        cards.append({'id': p['id'] if kind == 'card' else '~' + kind, 'box': p['box']})
        kinds.append({'kind': kind, 'flags': [f for f in POCKET_FLAGS if p.get(f)], **({'note': note(p)} if note(p) else {})})
    return {'path': str(path), 'file': name, 'type': 'studio', 'cards': cards, 'kinds': kinds, 'orient': True, 'max_side': APP_SIDE,
            **({'note': note(label)} if note(label) else {})}


def note(entry):
    """The owner's hint on a photo or a pocket (the studio's note field), one line."""
    return ' '.join(str(entry.get('note') or '').split())


def studio_samples(source):
    """'studio' — reviewed labels pulled by tools/labels.py; a folder — its labels.json (the hand-label format) and photos."""
    out = []
    if source == 'studio':
        labels = sorted((STUDIO_DIR / 'labels').glob('*.json'))
        for f in labels:
            label = json.loads(f.read_text())
            photo = next(iter(sorted((STUDIO_DIR / 'photos').glob(f.stem + '.*'))), None)
            if label.get('status') == 'reviewed' and photo:
                out.append(pocket_sample(photo, label.get('file') or f.stem, label))
        if not out:
            print(f'no reviewed studio photos in {STUDIO_DIR}: tools/labels.py pull', file=sys.stderr)
        return out
    folder = Path(source).expanduser()
    from labels import read_labels
    for name, entry in sorted(read_labels(folder).items()):
        if (folder / name).exists():
            out.append(pocket_sample(folder / name, name, entry))
    if not out:
        print(f'no photos with labels in {folder}/labels.json', file=sys.stderr)
    return out


def split_pockets(samples, results):
    """Pseudo cards of non-card pockets out of the card results: r['pockets'] — every pocket with its class, whether the phone
    framed it and showed it as a card (and right for a card); a back, placeholder or empty pocket shown as a card joins r['fp']."""
    show = show_limit()
    for s, r in zip(samples, results):
        if 'kinds' not in s:
            continue
        cards, pockets = [], []
        for k, c in zip(s['kinds'], r['cards']):
            framed = 'top' in c
            shown = framed and bool(c['top']) and c['top'][0][1] <= show
            row = {'kind': k['kind'], 'flags': k['flags'], 'framed': framed, 'shown': shown}
            if k.get('note'):
                c['note'] = k['note']
            if k['kind'] == 'card':
                cards.append(c)
                row['right'] = shown and c['top'][0][0] == c['id']
                row['top5'] = framed and any(i == c['id'] for i, _ in c['top'][:5])
            elif shown and k['kind'] in NOT_CARD:
                r.setdefault('fp', []).append({'kind': k['kind'], 'id': c['top'][0][0], 'd': c['top'][0][1], **({'note': k['note']} if k.get('note') else {})})
            pockets.append(row)
        r['cards'], r['pockets'] = cards, pockets
    return results


def class_metrics(results):
    """Per pocket class over the photos with every pocket labeled; flags — cards with glare, angle, sleeve."""
    rows = [p for r in results for p in r.get('pockets', [])]
    if not rows:
        return {}

    def one(sel):
        n = len(sel)
        return {'n': n, 'framed': sum(p['framed'] for p in sel) / n, 'shown': sum(p['shown'] for p in sel) / n,
                **({'right': sum(p.get('right', False) for p in sel) / n, 'top5': sum(p.get('top5', False) for p in sel) / n}
                   if sel and sel[0]['kind'] == 'card' else {})}
    out = {k: one([p for p in rows if p['kind'] == k]) for k in POCKET_KINDS if any(p['kind'] == k for p in rows)}
    for f in POCKET_FLAGS:
        sel = [p for p in rows if p['kind'] == 'card' and f in p['flags']]
        if sel:
            out['card+' + f] = one(sel)
    return out


def class_report(classes):
    if not classes:
        return []
    lines = ['pockets by class (photos with every pocket labeled):',
             f"{'class':<14}{'pockets':>8}{'framed':>9}{'shown':>9}{'correct':>9}{'top-5':>9}"]
    for k, m in classes.items():
        lines.append(f"{k:<14}{m['n']:>8}{pct(m['framed']):>9}{pct(m['shown']):>9}{pct(m.get('right')):>9}{pct(m.get('top5')):>9}")
    lines.append('framed — the detector put a frame on the pocket (IoU ≥ 0.3); shown — the phone would show that frame as a card')
    lines.append('(for back, placeholder and empty that is a false positive, lower is better); correct — a card with the right top-1')
    return lines


# ---------------- A run in Node (the same code as in the PWA) ----------------

RUN_JS = r'''
import fs from 'node:fs';
const D = await import(process.argv[4]);
const P = await import(process.argv[5]);
// web/page-scan.js (the sideways pass) — when present next to phash.js; older commits (--compare) run the three steps directly.
const S = await import(new URL('page-scan.js', process.argv[5]).href).catch(() => null);
const pages = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const idx = P.parseIndex(JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));
if (process.argv[6] && P.withEmbed) { P.withEmbed(idx, JSON.parse(fs.readFileSync(process.argv[6], 'utf8'))); if (!idx.emb) throw Error('embed.json does not match phash.json'); }
if (process.argv[7] && idx.emb) idx.emb.weight = +process.argv[7];
if (process.argv[8] && P.withStrip) P.withStrip(idx, JSON.parse(fs.readFileSync(process.argv[8], 'utf8')));
if (process.argv[9] && idx.strip) idx.strip.margin = +process.argv[9];
if (process.argv[11] && P.withBacks) P.withBacks(idx, JSON.parse(fs.readFileSync(process.argv[11], 'utf8')));
if (process.argv[12] && P.withEnergy) P.withEnergy(idx, JSON.parse(fs.readFileSync(process.argv[12], 'utf8')));
const bbox = q => D.bbox(q);
const boxOf = (b, w, h) => [b[1] / 1000 * w, b[0] / 1000 * h, b[3] / 1000 * w, b[2] / 1000 * h];
const rank = (vis, id) => { const d = vis.dist(id); return { d, top: vis.top.slice(0, 5).map(t => [t.id, t.d]),
  better: vis.top.filter(t => t.d < d).length + (vis.top.length && d > vis.top[vis.top.length - 1].d ? 100 : 0) }; };
const out = [];
const SHOW = +process.argv[10] || 100;  // like localItem: a frame whose best distance is higher is "not recognized" and not shown as a card
for (const p of pages) {
  const raw = fs.readFileSync(p.raw), img = { data: raw, width: p.w, height: p.h, channels: 3 };
  let t = performance.now(), src, found, tDetect, tMatch;
  if (S) {
    const r = S.scanPage(idx, { img, gray: D.grayOf(raw, p.w, p.h, 3), w: p.w, h: p.h });
    ({ src, found } = r);
    const total = performance.now() - t;
    tMatch = r.timings.match + (r.timings.sideways || 0); tDetect = total - tMatch;
  } else {
    const gray = D.grayOf(raw, p.w, p.h, 3); src = P.photoSource(gray, p.w, p.h, img);
    const det = D.detectCards(img);
    tDetect = performance.now() - t; t = performance.now();
    found = P.matchDetections(idx, src, det);
    tMatch = performance.now() - t;
  }
  const claimed = new Set();
  const cards = p.cards.map(c => {
    const tb = c.quad ? bbox(c.quad) : boxOf(c.box, p.w, p.h);
    let k = -1, v = 0;
    found.forEach((f, i) => { const u = D.iou(bbox(f.quad), tb); if (u > v) { v = u; k = i; } });
    const res = { id: c.id, iou: +v.toFixed(3) };
    if (k >= 0 && v >= p.minIou) { claimed.add(k); Object.assign(res, rank(found[k].visual, c.id), { second: found[k].visual.top[1]?.d ?? 256 }); }
    // Frame error: the farthest corner of the found frame from the exact one, as a share of the card width (only synthetic photos with exact corners).
    if (k >= 0 && v >= p.minIou && c.quad) {
      const q = found[k].quad, wid = Math.hypot(c.quad[1][0] - c.quad[0][0], c.quad[1][1] - c.quad[0][1]);
      res.corner = +(Math.max(...c.quad.map((t, i) => Math.hypot(q[i][0] - t[0], q[i][1] - t[1]))) / wid).toFixed(4);
    }
    if (c.quad) res.exact = rank(P.visualForQuad ? P.visualForQuad(idx, src, c.quad) : P.nearest(idx, P.hashesForQuad(src, c.quad)), c.id);
    return res;
  });
  // False positives: a frame that would be shown as a card matched no labeled card (or is a second one on the same card).
  const shown = found.map(f => (f.visual.top[0]?.d ?? 999) <= SHOW);
  const fp = found.map((f, i) => shown[i] && !claimed.has(i) ? { inferred: !!f.inferred, id: f.visual.top[0]?.id, d: f.visual.top[0]?.d } : null).filter(Boolean);
  const o = { file: p.file, tDetect, tMatch, dets: found.length, shown: shown.filter(Boolean).length, fp, cards,
    backs: found.filter(f => f.kind === 'back').length };
  if (p.draft) o.draft = found.filter((f, i) => shown[i]).map(f => ({ id: f.visual.top[0].id, box: f.box2d, d: f.visual.top[0].d }));
  out.push(o);
}
console.log(JSON.stringify(out));
'''


def show_limit():
    """The threshold for showing a frame as a card — like localItem in web/core.js: VIS.maxBest + 10."""
    import re
    m = re.search(r'VIS = \{[^}]*maxBest: (\d+)', (WEB / 'core.js').read_text())
    return int(m.group(1)) + 10 if m else 100


def app_view(im, s):
    """The pixels the app would parse: the EXIF orientation applied and the long side downscaled (studio samples only)."""
    from PIL import Image, ImageOps
    if s.get('orient'):
        im = ImageOps.exif_transpose(im)
    im = im.convert('RGB')
    k = s.get('max_side', 0) / max(im.size) if s.get('max_side') else 1
    return im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS) if k < 1 else im


def run_pages(samples, index_path, embed_path=None, weight=None, chunk=12, strip_path=None, margin=None, backs_path=None, energy_path=None):
    from PIL import Image
    res = []
    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / 'run.mjs'
        js.write_text(RUN_JS)
        for s0 in range(0, len(samples), chunk):
            pages = []
            for k, s in enumerate(samples[s0:s0 + chunk]):
                with Image.open(s['path']) as im:
                    im = app_view(im, s)
                    f = Path(tmp) / f'{k}.rgb'
                    f.write_bytes(im.tobytes())
                    pages.append({'raw': str(f), 'w': im.width, 'h': im.height, 'file': s['file'], 'cards': s['cards'],
                                  'minIou': 0.3 if s['type'] in REAL_TYPES else 0.5, 'draft': bool(s.get('draft'))})
            (Path(tmp) / 'pages.json').write_text(json.dumps(pages))
            r = subprocess.run(['node', str(js), str(Path(tmp) / 'pages.json'), str(index_path),
                                (WEB / 'detect.js').as_uri(), (WEB / 'phash.js').as_uri(), str(embed_path or ''), str(weight or ''),
                                str(strip_path or ''), '' if margin is None else str(margin), str(show_limit()), str(backs_path or ''), str(energy_path or '')],
                               capture_output=True, text=True)
            if r.returncode:
                sys.stderr.write(r.stderr)
                raise SystemExit('node exited with an error')
            res += json.loads(r.stdout)
            print(f'\r  ran {min(len(samples), s0 + chunk)}/{len(samples)}', end='', flush=True)
    print()
    for s, r in zip(samples, res):
        r['type'] = s['type']
    return split_pockets(samples, res)


# ---------------- Metrics ----------------

def setnum(cid):
    s, _, n = cid.rpartition('-')
    return s, n


def metrics(rows):
    """rows — [{type, file, card:{...}, t}] per card."""
    n = len(rows)
    if not n:
        return {}
    found = [r for r in rows if 'd' in r['card']]
    # Strict: the first in the list is exactly this card (with equal distances the index order does not work in our favor).
    top1 = [r for r in found if r['card']['top'] and r['card']['top'][0][0] == r['card']['id']]
    top5 = [r for r in found if any(i == r['card']['id'] for i, _ in r['card']['top'][:5])]
    art = [r for r in found if r['card']['top'] and r['card']['d'] <= r['card']['top'][0][1] + 2]
    pred = [(r, r['card']['top'][0][0]) for r in found if r['card']['top']]
    set_ok = sum(1 for r, p in pred if setnum(p)[0] == setnum(r['card']['id'])[0])
    num_ok = sum(1 for r, p in pred if setnum(p)[1] == setnum(r['card']['id'])[1])
    conf = [r for r in found if r['card']['top'] and r['card']['top'][0][1] <= 90 and r['card']['second'] - r['card']['top'][0][1] >= 12]
    conf_ok = sum(1 for r in conf if r['card']['top'][0][0] == r['card']['id'])
    ex = [r for r in rows if 'exact' in r['card']]
    cor = sorted(r['card']['corner'] for r in found if 'corner' in r['card'])
    return {
        'cards': n, 'found': len(found) / n, 'top1': len(top1) / n, 'top5': len(top5) / n, 'art_top1': len(art) / n,
        'set_top1': set_ok / n, 'number_top1': num_ok / n,
        'confident': len(conf) / n, 'confident_precision': conf_ok / len(conf) if conf else None,
        'exact_top1': sum(1 for r in ex if r['card']['exact']['top'][0][0] == r['card']['id']) / len(ex) if ex else None,
        'corner': cor[len(cor) // 2] if cor else None,
        'exact_top5': sum(1 for r in ex if any(i == r['card']['id'] for i, _ in r['card']['exact']['top'][:5])) / len(ex) if ex else None,
    }


def page_metrics(pairs):
    """Pages with several cards: the share of found and correctly recognized among all cards in the photo, false positives, time."""
    cards = sum(len(r['cards']) for _, r in pairs)
    found = sum(1 for _, r in pairs for c in r['cards'] if 'd' in c)
    right = sum(1 for _, r in pairs for c in r['cards'] if 'd' in c and c['top'] and c['top'][0][0] == c['id'])
    fp = [f for _, r in pairs for f in r.get('fp', [])]
    shown = sum(r.get('shown', r['dets']) for _, r in pairs)
    ms = sorted(r['tDetect'] + r['tMatch'] for _, r in pairs)
    full = sum(1 for _, r in pairs if r['cards'] and all('d' in c and c['top'] and c['top'][0][0] == c['id'] for c in r['cards']) and not r.get('fp'))
    return {
        'pages': len(pairs), 'cards': cards, 'recall': found / cards if cards else None, 'correct': right / cards if cards else None,
        'false_pos': len(fp), 'fp_per_page': len(fp) / len(pairs) if pairs else None,
        'fp_inferred': sum(1 for f in fp if f.get('inferred')),
        'precision': right / shown if shown else None, 'perfect_pages': full / len(pairs) if pairs else None,
        'page_ms_median': ms[len(ms) // 2] if ms else None, 'page_ms_p90': ms[min(len(ms) - 1, int(0.9 * len(ms)))] if ms else None,
    }


def page_report(pages, base=None):
    """The pages table; base — a previous summary (the difference in percentage points / items / ms)."""
    if not pages:
        return []
    cols = [('recall', 'found', '%'), ('correct', 'correct', '%'), ('precision', 'shown prec.', '%'), ('perfect_pages', 'no errors', '%'),
            ('false_pos', 'false', 'n'), ('fp_inferred', 'empty pkt', 'n'), ('fp_per_page', 'false/page', 'f'), ('page_ms_median', 'ms median', 'ms'), ('page_ms_p90', 'ms 90%', 'ms')]
    lines = ['pages (several cards per photo):', f"{'type':<12}{'pages':>5}{'cards':>6}" + ''.join(f'{h:>12}' for _, h, _ in cols)]
    for t, m in pages.items():
        b = (base or {}).get(t) or {}
        cell = []
        for k, _, kind in cols:
            v, bv = m.get(k), b.get(k)
            if v is None:
                txt = '—'
            elif kind == '%':
                txt = f'{v * 100:.1f}' + ('' if bv is None else '=' if abs(v - bv) < 0.0005 else f'{(v - bv) * 100:+.1f}')
            elif kind == 'n':
                txt = f'{v}' + ('' if bv is None else '=' if v == bv else f'{v - bv:+d}')
            elif kind == 'f':
                txt = f'{v:.2f}' + ('' if bv is None else '=' if abs(v - bv) < 0.005 else f'{v - bv:+.2f}')
            else:
                txt = f'{v:.0f}' + ('' if bv is None else f' ({bv:.0f})')
            cell.append(f'{txt:>12}')
        lines.append(f'{t:<12}{m["pages"]:>5}{m["cards"]:>6}' + ''.join(cell))
    lines.append('found — the share of cards in the photo that the detector found; correct — the share of all cards in the photo with a correct top-1;')
    lines.append('shown prec. — correct among the frames the phone would show as a card; false — shown frames not on a card or repeated;')
    lines.append('empty pkt — of the false ones: completed grid cells (an empty pocket) that matched a similar card;')
    lines.append('no errors — pages where all cards are correct and there are no false positives; time — detector + matching per page (Node)')
    return lines


def summarize(samples, results):
    rows, times = [], []
    for s, r in zip(samples, results):
        times.append({'type': s['type'], 'ms': r['tDetect'] + r['tMatch'], 'detect': r['tDetect'], 'match': r['tMatch'], 'cards': len(r['cards'])})
        for c in r['cards']:
            rows.append({'type': s['type'], 'file': s['file'], 'card': c, 'dets': r['dets'], 'photo_note': s.get('note', '')})
    by_type = {t: metrics([x for x in rows if x['type'] == t]) for t in ['real', *TYPES, 'binder-real', 'studio'] if any(x['type'] == t for x in rows)}
    synth = [x for x in rows if x['type'] not in REAL_TYPES]
    ms = sorted(t['ms'] for t in times)
    per_card = sum(t['ms'] for t in times) / max(1, sum(t['cards'] for t in times))
    q = lambda p: ms[min(len(ms) - 1, int(p * len(ms)))] if ms else 0  # noqa: E731
    ok = lambda x: 'd' in x['card'] and x['card']['top'] and x['card']['top'][0][0] == x['card']['id']  # noqa: E731
    # Matching errors first (the card was found, the answer is wrong) — by the margin of the wrong answer, then detector misses.
    wrong = sorted((x for x in rows if 'd' in x['card'] and not ok(x)), key=lambda x: x['card']['top'][0][1] - x['card']['d'])
    missed = [x for x in rows if 'd' not in x['card']]
    return {
        'all_synthetic': metrics(synth), 'real': by_type.get('real', {}), 'by_type': by_type,
        'pages': {t: page_metrics([(s, r) for s, r in zip(samples, results) if s['type'] == t])
                  for t in PAGE_TYPES if any(s['type'] == t for s in samples)},
        'classes': class_metrics(results),
        'time_ms': {'photo_median': q(0.5), 'photo_p90': q(0.9), 'per_card_mean': per_card},
        'errors': {'wrong_match': len(wrong), 'missed_by_detector': len(missed)},
        'worst': [{'type': x['type'], 'file': x['file'], 'truth': x['card']['id'],
                   'why': 'not found by the detector' if 'd' not in x['card'] else f"d={x['card']['d']}, " + (f"rank {x['card']['better'] + 1}" if x['card']['better'] < 100 else 'outside top-12'),
                   'pred': x['card'].get('top', [])[:3], 'iou': x['card']['iou'],
                   'note': x['card'].get('note', ''), 'photo_note': x['photo_note']} for x in wrong[:30] + missed[:10]],
        # The owner's hints from the studio (tools/labels.py pull): every photo or pocket note, for whoever works on recognition.
        'notes': [{'file': s['file'], 'note': s['note']} for s in samples if s.get('note')]
        + [{'file': s['file'], 'pocket': i + 1, 'kind': k['kind'], 'note': k['note']}
           for s in samples for i, k in enumerate(s.get('kinds', [])) if k.get('note')],
    }


def pct(v):
    return '—' if v is None else f'{v * 100:5.1f}%'


def report(s, base=None):
    cols = [('found', 'found'), ('top1', 'top-1'), ('top5', 'top-5'), ('art_top1', 'artwork'), ('set_top1', 'set'),
            ('number_top1', 'number'), ('confident', 'confident'), ('confident_precision', 'conf.prec.'), ('exact_top1', 'ceiling'), ('corner', 'corners')]
    lines = [f"{'type':<12}{'cards':>6}" + ''.join(f'{h:>11}' for _, h in cols)]

    def row(name, m, b):
        if not m:
            return
        cell = []
        for k, _ in cols:
            v = m.get(k)
            nd = 2 if k == 'corner' else 1  # the corner error is in fractions of a percent
            txt = '—' if v is None else f'{v * 100:5.{nd}f}%'
            if b and b.get(k) is not None and v is not None:
                dv = (v - b[k]) * 100
                txt = f'{v * 100:4.{nd}f}{dv:+.{nd}f}' if abs(dv) >= 0.5 * 10 ** -nd else f'{v * 100:5.{nd}f}='
            cell.append(f'{txt:>11}')
        lines.append(f'{name:<12}{m["cards"]:>6}' + ''.join(cell))
    bb = (base or {}).get('by_type', {})
    for t, m in s['by_type'].items():
        row(t, m, bb.get(t))
    row('synthetic', s['all_synthetic'], (base or {}).get('all_synthetic'))
    t = s['time_ms']
    lines.append(f"time (Node, M-series): photo median {t['photo_median']:.0f} ms, 90% {t['photo_p90']:.0f} ms; per card {t['per_card_mean']:.0f} ms"
                 + (f" (was {base['time_ms']['per_card_mean']:.0f})" if base else ''))
    lines.append('ceiling — the hash top-1 at the exact card corners (without detector errors); artwork — the correct image allowing for reprints')
    lines.append('corners — the median frame error: the farthest corner from the exact one, % of the card width (lower is better)')
    lines += page_report(s.get('pages'), (base or {}).get('pages'))
    lines += class_report(s.get('classes'))
    e = s['errors']
    lines.append(f"errors: wrong answer {e['wrong_match']}, not found by the detector {e['missed_by_detector']}; the worst:")
    for w in s['worst'][:15]:
        hint = w.get('note') or w.get('photo_note')
        lines.append(f"  [{w['type']}] {w['file']}: {w['truth']} — {w['why']}; answer {', '.join(f'{i}({d})' for i, d in w['pred'])}"
                     + (f"  | note: {hint}" if hint else ''))
    lines += notes_report(s.get('notes'))
    return '\n'.join(lines)


def notes_report(notes):
    """The owner's notes as a table: photo, pocket (— for the whole photo), class, note."""
    if not notes:
        return []
    lines = [f"owner notes ({len(notes)}):", f"  {'photo':<32}{'pocket':>7}  {'class':<12}note"]
    for n in notes:
        lines.append(f"  {n['file'][:32]:<32}{n.get('pocket', '—')!s:>7}  {n.get('kind', ''):<12}{n['note']}")
    return lines


def draft_binders(a):
    """A label draft: new binder page photos → frames and the local recognition top-1 with the check: true mark.
    The owner fixes ids (and frames of missed cards), removes extra rows and clears check — after that the page
    takes part in the benchmark. R2 photos with "Add" labels (4+ cards) are taken from those labels, already reviewed by the owner."""
    f = BENCH / 'binders.json'
    lab = json.loads(f.read_text()) if f.exists() else {'about': BINDERS_ABOUT, 'samples': []}
    have = {s.get('file') or s.get('key') for s in lab['samples']}
    BINDER_DIR.mkdir(parents=True, exist_ok=True)
    new = []
    for p in sorted(BINDER_DIR.iterdir()):
        if p.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp') and p.name not in have:
            new.append({'path': str(p), 'file': p.name, 'type': 'binder-real', 'cards': [], 'draft': True})
    added = 0
    for m in sorted(PHOTOS.glob('**/cards/**/*.json')):
        meta = json.loads(m.read_text())
        items = [x for x in meta.get('items', []) if x.get('card_id') and x.get('box') and not x.get('wrong')]
        key = str(m.relative_to(PHOTOS)).removeprefix('photos/')[:-len('.json')] + '.jpg'
        if len(items) >= 4 and key not in have and meta.get('outcome') == 'added':
            sure = all(x.get('checked') for x in items)
            lab['samples'].append({'key': key, 'cards': [{'id': x['card_id'], 'box': x['box']} for x in items],
                                   'empty': 0, 'check': not sure, 'note': 'from the app\'s "Add" labels'})
            added += 1
    if new:
        emb = WEB / 'embed.json' if (WEB / 'embed.json').exists() else None
        strip = WEB / 'strip.json' if (WEB / 'strip.json').exists() else None
        opt = lambda f: f if f.exists() else None  # noqa: E731
        res = run_pages(new, WEB / 'phash.json', emb, None, strip_path=strip, backs_path=opt(WEB / 'backs.json'), energy_path=opt(WEB / 'energy.json'))
        for s, r in zip(new, res):
            # d — the distance to top-1 (above ~60 — most likely an error): a hint which rows to check first.
            cards = [{'id': d['id'], 'box': d['box'], 'd': d['d']} for d in r['draft']]
            lab['samples'].append({'file': s['file'], 'cards': cards, 'empty': 0, 'check': True,
                                   'note': 'draft: check each card id, remove extra ones, add missed ones, then remove check'})
            added += 1
    f.write_text(json.dumps(lab, ensure_ascii=False, indent=1) + '\n')
    print(f'pages added to {f}: {added}' + ('' if added else f' (no new photos in {BINDER_DIR})'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--index', default=str(WEB / 'phash.json'))
    ap.add_argument('--embed', default=str(WEB / 'embed.json'), help="the color descriptor; 'none' — dHash only")
    ap.add_argument('--strip', default=str(WEB / 'strip.json'), help="the number strip; 'none' — without it")
    ap.add_argument('--backs', default=str(WEB / 'backs.json'), help="card back references; 'none' — without them")
    ap.add_argument('--energy', default=str(WEB / 'energy.json'), help="basic energy references; 'none' — without them")
    ap.add_argument('--margin', type=float, help='the strip margin (tenths of the distance) to change the leader; numstrip.js by default')
    ap.add_argument('--weight', type=float, help='the descriptor share of the distance (phash.js by default)')
    ap.add_argument('--only', choices=['real', 'synthetic'])
    ap.add_argument('--types')
    ap.add_argument('--limit', type=int)
    ap.add_argument('--save')
    ap.add_argument('--compare')
    ap.add_argument('--json', help='the full result to a file')
    ap.add_argument('--rescore', help='recompute the metrics from a previous run\'s --json file, without a run')
    ap.add_argument('--part', default='test', choices=['test', 'val'], help='val — the validation set for tuning weights')
    ap.add_argument('--source', default='default',
                    help="default — the usual set; studio — photos reviewed in the labeling studio (tools/labels.py pull); "
                         "<folder> — photos with a hand labels.json there")
    ap.add_argument('--draft-binders', action='store_true',
                    help=f'a binders.json label draft for new photos in {BINDER_DIR} and R2 photos with 4+ cards')
    a = ap.parse_args()
    t0 = time.time()
    if a.draft_binders:
        return draft_binders(a)
    if a.rescore:
        j = json.loads(Path(a.rescore).read_text())
        res = j['results']
        samples = [{'file': r['file'], 'type': r.get('type') or ('real' if r['file'].startswith('cards/') else r['file'].rsplit('-', 1)[0])} for r in res]
        s = summarize(samples, res)
        s.update({k: j['summary'].get(k) for k in ('index', 'embed', 'dataset')})
        base = json.loads((BENCH / f'{a.compare}.json').read_text()) if a.compare else None
        print(report(s, base))
        if a.save:
            (BENCH / f'{a.save}.json').write_text(json.dumps(s, ensure_ascii=False, indent=1))
        return
    samples = []
    if a.source != 'default':
        samples = studio_samples(a.source)
        if not samples:
            raise SystemExit(1)
    if a.source == 'default' and a.only != 'synthetic' and a.part == 'test':
        samples += real_samples() + binder_samples()
    if a.source == 'default' and a.only != 'real':
        files = card_files()
        split = split_of()
        man = build_synthetic(split, files, part=a.part)
        d = CACHE / (f'synthetic-v{VERSION}' if a.part == 'test' else f'synthetic-v{VERSION}-{a.part}')
        samples += [{**s, 'path': str(d / s['file'])} for s in man['samples']]
    if a.types:
        keep = set(a.types.split(','))
        samples = [s for s in samples if s['type'] in keep]
    if a.limit:
        per = {}
        samples = [s for s in samples if per.setdefault(s['type'], []).append(1) or len(per[s['type']]) <= a.limit]
    print(f'photos: {len(samples)}, cards: {sum(len(s["cards"]) for s in samples)}', flush=True)
    emb = None if a.embed == 'none' or not Path(a.embed).exists() else a.embed
    print('descriptor:', Path(emb).name if emb else 'none (dHash only)', flush=True)
    strip = None if a.strip == 'none' or not Path(a.strip).exists() else a.strip
    print('number strip:', Path(strip).name if strip else 'none', flush=True)
    opt = lambda v: None if v == 'none' or not Path(v).exists() else v  # noqa: E731
    backs, energy = opt(a.backs), opt(a.energy)
    print('card backs:', Path(backs).name if backs else 'none', '; basic energies:', Path(energy).name if energy else 'none', flush=True)
    res = run_pages(samples, a.index, emb, a.weight, strip_path=strip, margin=a.margin, backs_path=backs, energy_path=energy)
    s = summarize(samples, res)
    s['index'] = Path(a.index).name
    s['embed'] = Path(emb).name if emb else None
    s['strip'] = Path(strip).name if strip else None
    s['dataset'] = {'version': VERSION, 'photos': len(samples)}
    base = json.loads((BENCH / f'{a.compare}.json').read_text()) if a.compare else None
    print(report(s, base))
    if a.json:
        Path(a.json).write_text(json.dumps({'summary': s, 'results': res}, ensure_ascii=False))
    if a.save:
        BENCH.mkdir(exist_ok=True)
        (BENCH / f'{a.save}.json').write_text(json.dumps(s, ensure_ascii=False, indent=1))
    print(f'total {time.time() - t0:.0f} s')


if __name__ == '__main__':
    try:
        import PIL, numpy  # noqa: F401,E401
    except ImportError:
        venv = ROOT / 'tools/.venv/bin/python'
        if not venv.exists():
            raise SystemExit('Pillow and numpy are needed: python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt')
        os.execv(str(venv), [str(venv), *sys.argv])
    main()
