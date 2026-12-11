"""The booster index for detecting a set from a pack photo (web/booster-index.json).

Sources (open, no key or subscription):
  - the set list: PokemonTCG/pokemon-tcg-data sets/en.json (like web/set-art.js);
  - booster pack images: the tcgcsv.com mirror (the "<Set> Booster Pack" product in the set's group,
    the image from tcgplayer-cdn).
There are no pack prices in the index: the price comes from the price tag in the photo or is entered manually (owner's decision 2026-11-24).
Images are cached in ~/.cache/pokemon-collection/boosters.

The features are described in web/booster-scan.js and must match it (check: tools/test_booster_scan.py):
  col  — the pack's color profile: 15 bins (12 hues, dark, gray, light);
  band — the dHash of the pack's bottom strip where the set logo is printed (128 bits);
  full — the dHash of the whole pack (256 bits).
Sets without a pack image stay in the index with a logo and are chosen manually or via Gemini.

Run (needs Pillow from tools/.venv):
  SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/build_booster_index.py
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
import base64, hashlib, json, re, sys, time, urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'web/booster-index.json'
CACHE = Path.home() / '.cache/pokemon-collection/boosters'
SETS_URL = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/sets/en.json'
TCGCSV = 'https://tcgcsv.com/tcgplayer/3'

# ---- Like isBoosterCandidate in web/purchases.js; plus sets that are not sold as boosters ----
NON_BOOSTER = {'sve', 'swsh12pt5gg', 'me55c', 'cel25c', 'mee', 'svp', 'bp'}
NON_BOOSTER_RE = re.compile(r'promo|trainer kit|galarian gallery|trainer gallery|mcdonald|futsal|energies|'
                            r'kalos starter|shiny vault|radiant collection|classic collection|best of game|'
                            r'pop series|black star', re.I)
# Names written differently in the sources (normalized catalog name → source name).
ALIASES = {'base': 'base set', 'scarlet violet': 'scarlet violet base set', 'sword shield': 'sword shield base set',
           'sun moon': 'sm base set', 'xy': 'xy base set', '151': 'scarlet violet 151',
           'expedition base set': 'expedition', 'rumble': 'rumble'}


def keys(name):
    """Set name variants for searching the sources: as is, an alias, with "EX", without "HS"."""
    n = norm(name)
    return [k for k in (n, ALIASES.get(n), 'ex ' + n, re.sub(r'^hs ', '', n)) if k]

# ---- Feature parameters (duplicated in web/booster-scan.js) ----
SCAN_SIDE = 400          # the image's long side before computing
COL_SIZE = (16, 28)      # the color profile grid
BAND = (0.62, 0.97)      # the pack's bottom strip with the set logo
BAND_GRID = (17, 8)      # 16 × 8 = 128 bits
FULL_GRID = (17, 16)     # 16 × 16 = 256 bits
LOGO_GRID = (24, 10)     # the set logo template: brightness and coverage per cell


def get(url, tries=4, binary=False):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'pokemon-collection-boosters/1'})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
                return data if binary else json.loads(data)
        except Exception:  # noqa: BLE001 — sources sometimes answer 5xx
            if i == tries - 1:
                raise
            time.sleep(1 + 2 * i)


def cached(url):
    path = CACHE / (hashlib.sha1(url.encode()).hexdigest() + '.img')
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(get(url, binary=True))
    return path


def pack_image(url):
    """A large product image if any; old products sometimes have only 200w."""
    for size in ('_in_1000x1000', '_400w', '_200w'):
        try:
            return cached(url.replace('_200w', size))
        except Exception:  # noqa: BLE001
            continue
    raise FileNotFoundError(url)


def norm(name):
    s = name.lower().replace('pokémon', '').replace('pokemon', '').replace('&', ' ').replace(' and ', ' ')
    s = re.sub(r'^(?:[a-z]{2,4}\d*[a-z]?\d*|sm|xy)\s*[-:]\s*', '', s)   # «SV05: », «SM - », «XY - »
    s = re.sub(r'[^a-z0-9]+', ' ', s).strip()
    return s


def booster_sets():
    sets = get(SETS_URL)
    return [s for s in sets if s['id'] not in NON_BOOSTER and not NON_BOOSTER_RE.search(s['name'])]


# ---------- Features (plain Python, the same order of operations as in JS) ----------
# An image is a dict {w, h, r, g, b} with lists of integer channel values, as in web/booster-scan.js
# (sums are computed there via integral images — for integer pixels the result is the same).

def rnd(v):
    return int(v + 0.5) if v >= 0 else -int(-v + 0.5)


def from_pil(img):
    img = img.convert('RGB')
    data = list(img.getdata())
    return {'w': img.width, 'h': img.height, 'r': [float(p[0]) for p in data],
            'g': [float(p[1]) for p in data], 'b': [float(p[2]) for p in data]}


def sub(img, x, y, cw, ch):
    rows = range(y, y + ch)
    return {'w': cw, 'h': ch, **{c: [v for yy in rows for v in img[c][yy * img['w'] + x: yy * img['w'] + x + cw]] for c in 'rgb'}}


def area(ch, w, h, gw, gh):
    """The mean over integer blocks: block j along x is [floor(j*w/gw), floor((j+1)*w/gw)). Like area() in JS."""
    out = []
    for i in range(gh):
        y0 = i * h // gh
        y1 = max((i + 1) * h // gh, y0 + 1)
        for j in range(gw):
            x0 = j * w // gw
            x1 = max((j + 1) * w // gw, x0 + 1)
            s = 0.0
            for y in range(y0, y1):
                row = y * w
                for x in range(x0, x1):
                    s += ch[row + x]
            out.append(s / ((y1 - y0) * (x1 - x0)))
    return out


def gray_of(img):
    """Brightness without dividing by 1000: integer sums are exact in both Python and JS."""
    return [299 * r + 587 * g + 114 * b for r, g, b in zip(img['r'], img['g'], img['b'])]


def dhash(gray, w, h, gw, gh):
    cells = area(gray, w, h, gw, gh)
    bits = bytearray((gw - 1) * gh // 8)
    k = 0
    for y in range(gh):
        for x in range(gw - 1):
            if cells[y * gw + x] > cells[y * gw + x + 1]:
                bits[k >> 3] |= 1 << (k & 7)
            k += 1
    return bytes(bits)


def hue_bin(r, g, b):
    mx, mn = max(r, g, b), min(r, g, b)
    v = mx / 255
    s = (mx - mn) / mx if mx else 0
    if v < 0.18:
        return 12
    if s < 0.2:
        return 14 if v > 0.75 else 13
    d = mx - mn
    if mx == r:
        hue = (g - b) / d
    elif mx == g:
        hue = (b - r) / d + 2
    else:
        hue = (r - g) / d + 4
    if hue < 0:
        hue += 6
    return min(11, int(hue * 2))


def colour(img):
    gw, gh = COL_SIZE
    r, g, b = (area(img[c], img['w'], img['h'], gw, gh) for c in 'rgb')
    hist = [0] * 15
    for i in range(gw * gh):
        hist[hue_bin(r[i], g[i], b[i])] += 1
    return bytes(min(255, rnd(255 * v / (gw * gh))) for v in hist)


def features(img):
    y0, y1 = rnd(img['h'] * BAND[0]), rnd(img['h'] * BAND[1])
    band = sub(img, 0, y0, img['w'], max(1, y1 - y0))
    return {'col': colour(img), 'band': dhash(gray_of(band), band['w'], band['h'], *BAND_GRID),
            'full': dhash(gray_of(img), img['w'], img['h'], *FULL_GRID)}


def trim_white(img):
    """A pack on the white background of a product image → a crop by pixels noticeably different from white."""
    from PIL import ImageChops, Image
    rgb = img.convert('RGB')
    diff = ImageChops.difference(rgb, Image.new('RGB', rgb.size, (255, 255, 255))).convert('L')
    bbox = diff.point(lambda v: 255 if v > 24 else 0).getbbox()
    return rgb.crop(bbox) if bbox else rgb


def logo_template(path):
    """A logo with transparency → (aspect ratio, [R, G, B] of cells 0..255, cell coverage 0..255)."""
    from PIL import Image
    img = Image.open(path).convert('RGBA')
    bbox = img.getchannel('A').point(lambda a: 255 if a > 32 else 0).getbbox()
    img = img.crop(bbox) if bbox else img
    aspect = img.width / img.height
    k = min(1, 360 / img.width)
    if k < 1:
        img = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.BOX)
    w, h = img.size
    px = list(img.getdata())
    alpha = [p[3] / 255 for p in px]
    gw, gh = LOGO_GRID
    al = area(alpha, w, h, gw, gh)
    chans = []
    for c in range(3):   # color with transparency: channel·alpha / alpha
        acc = area([p[c] * a for p, a in zip(px, alpha)], w, h, gw, gh)
        chans.append(bytes(min(255, rnd(v / a)) if a > 0.01 else 0 for v, a in zip(acc, al)))
    cov = bytes(min(255, rnd(a * 255)) for a in al)
    return round(aspect, 3), chans, cov


def pack_pixels(path):
    """A product image → a pack crop downscaled to SCAN_SIDE on the long side (like a photo in the browser)."""
    from PIL import Image
    img = trim_white(Image.open(path))
    k = min(1, SCAN_SIDE / max(img.size))
    if k < 1:
        img = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.BOX)
    return img


# ---------- Sources ----------

def tcgplayer_packs(sets):
    groups = {norm(g['name']): g for g in get(f'{TCGCSV}/groups')['results']}
    found = {}

    def one(s):
        g = next((groups[k] for k in keys(s['name']) if k in groups), None)
        if not g:
            return s['id'], None
        products = get(f'{TCGCSV}/{g["groupId"]}/products')['results']
        packs = [p for p in products if re.search(r'\bbooster pack$', p['name'], re.I)
                 and not re.search(r'sleeved|code card|art bundle|blister', p['name'], re.I)]
        if not packs:
            packs = [p for p in products if re.search(r'\bbooster pack\b', p['name'], re.I)
                     and not re.search(r'code card|art bundle|case|blister', p['name'], re.I)]
        if not packs:
            return s['id'], {'group': g['groupId']}
        p = min(packs, key=lambda p: len(p['name']))
        return s['id'], {'group': g['groupId'], 'product': p['productId'], 'name': p['name'],
                         'image': p['imageUrl']}

    with ThreadPoolExecutor(8) as ex:
        for sid, info in ex.map(one, sets):
            if info:
                found[sid] = info
    return found


def calibrate_logos(path, images):
    """Logo normalization: each template's scores on other packs (mean and spread).

    Simple logos look like anything; without normalization they win on any photo.
    The search runs the same JS code as in the browser (needs Node.js).
    """
    import subprocess, tempfile
    from PIL import Image
    with tempfile.NamedTemporaryFile('wb', suffix='.bin', delete=False) as f:
        meta = []
        for sid, img in images:
            canvas = Image.new('RGB', (300, 400), (128, 128, 128))
            k = 360 / img.height
            img = img.resize((min(300, round(img.width * k)), 360), Image.BOX)
            canvas.paste(img, ((300 - img.width) // 2, 20))
            meta.append({'id': sid, 'off': f.tell()})
            f.write(canvas.tobytes())
    js = r'''
import { readFileSync } from 'node:fs';
import { parseBoosterIndex, logoScores } from './web/booster-scan.js';
const index = parseBoosterIndex(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const meta = JSON.parse(readFileSync(process.argv[4], 'utf8')), buf = readFileSync(process.argv[3]);
const scores = {};
for (const m of meta) {
  const n = 300 * 400, img = { w: 300, h: 400, r: new Float64Array(n), g: new Float64Array(n), b: new Float64Array(n) };
  for (let i = 0; i < n; i++) { img.r[i] = buf[m.off + 3 * i]; img.g[i] = buf[m.off + 3 * i + 1]; img.b[i] = buf[m.off + 3 * i + 2]; }
  for (const [id, sc] of logoScores(img, index.sets)) if (id !== m.id) (scores[id] ||= []).push(sc);
}
console.log(JSON.stringify(scores));
'''
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as m:
        json.dump(meta, m)
    out = subprocess.run(['node', '--input-type=module', '-', str(path), f.name, m.name], input=js, text=True,
                         capture_output=True, check=True, cwd=ROOT).stdout
    Path(f.name).unlink(); Path(m.name).unlink()
    stats = {}
    for sid, xs in json.loads(out).items():
        mean = sum(xs) / len(xs)
        sd = (sum((x - mean) ** 2 for x in xs) / len(xs)) ** 0.5
        stats[sid] = [round(mean, 3), round(max(sd, 0.05), 3)]
    return stats


def main():
    sets = booster_sets()
    tcg = tcgplayer_packs(sets)
    b64 = lambda b: base64.b64encode(b).decode()
    rows, missing_pack = [], []

    pack_images = []

    def build(s):
        row = {'id': s['id']}
        t = tcg.get(s['id'], {})
        if t.get('image'):
            try:
                img = pack_pixels(pack_image(t['image']))
                pack_images.append((s['id'], img))
                f = features(from_pil(img))
                row |= {'col': b64(f['col']), 'band': b64(f['band']), 'full': b64(f['full'])}
            except Exception as e:  # noqa: BLE001 — the product has no image
                print('  pack without an image', s['id'], e, file=sys.stderr)
        logo = s.get('images', {}).get('logo')
        if logo:
            try:
                aspect, chans, cov = logo_template(cached(logo))
                row |= {'la': aspect, 'lc': b64(b''.join(chans)), 'lm': b64(cov)}
            except Exception as e:  # noqa: BLE001
                print('  no logo', s['id'], e, file=sys.stderr)
        return row

    with ThreadPoolExecutor(8) as ex:
        rows = list(ex.map(build, sets))
    rows = [r for r in rows if len(r) > 1]
    missing_pack = [r['id'] for r in rows if 'col' not in r]
    assert sum('col' in r for r in rows) > 80, 'Too few pack images; the file was not changed'
    def write():
        OUT.write_text(json.dumps({
            'v': 1, 'built': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
            'sources': {'sets': SETS_URL, 'packs': TCGCSV, 'logos': SETS_URL},
            'sets': rows,
        }, ensure_ascii=False, separators=(',', ':')) + '\n')

    write()
    stats = calibrate_logos(OUT, sorted(pack_images, key=lambda x: x[0]))
    for r in rows:
        if r['id'] in stats:
            r['lz'] = stats[r['id']]
    write()
    print(f'Sets: {len(rows)}; with a pack image: {len(rows) - len(missing_pack)}; '
          f'logo only: {len(missing_pack)}; size {OUT.stat().st_size // 1024} KB')
    print('Without a pack image:', ' '.join(missing_pack))


if __name__ == '__main__':
    main()
