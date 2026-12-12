"""An index of perceptual hashes of card artwork for photo recognition (web/phash.json).

The card list source is the same as the spreadsheet catalog's: the PokemonTCG/pokemon-tcg-data dump
and TCGdex promo sets (ids as in Code.js/promoCatalogRow_). Or the exact catalog: --pull pull.json.
Images are cached in ~/.cache/pokemon-collection/img (a repeat run downloads only new ones).

Run (needs Pillow; the tools/.venv environment):
  python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt
  SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/build_phash.py [--pull pull.json]

The hash algorithm is described in web/phash.js and must match it (check: tools/test_phash.py).
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse, base64, hashlib, json, sys, time, urllib.request

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path.home() / '.cache/pokemon-collection/img'
TCG_DATA = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master'
TCGDEX = 'https://api.tcgdex.net/v2/en'
# Like PROMO_SETS in src/Code.js: a TCGdex set id → a catalog set id.
PROMO_SETS = {'miscp': 'miscp', 'basep': 'basep', 'wp': 'wp', 'np': 'np', 'dpp': 'dpp', 'hgssp': 'hsp',
              'bwp': 'bwp', 'xyp': 'xyp', 'smp': 'smp', 'swshp': 'swshp', 'svp': 'svp', 'mep': 'mep',
              'sve': 'sve', 'mee': 'mee'}
UNPADDED = {'svp', 'sve', 'mee'}  # the number without leading zeros, like UNPADDED_SETS in Code.js
PROMO_IMAGES = {'mep-115': 'https://images.scrydex.com/pokemon/mep-115/small'}

# ---- Hash parameters (duplicated in web/phash.js) ----
ART = (0.08, 0.11, 0.92, 0.52)   # the artwork window: shares of the card width/height (x0, y0, x1, y1)
MID = (136, 128)                 # the intermediate size, then exact averaging in 8×8 blocks
GRID = (17, 16)                  # 16 rows × 16 neighbor comparisons = 256 bits


def get(url, tries=5, binary=False):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'pokemon-collection-phash/1', 'Accept': '*/*'})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read()
                return data if binary else json.loads(data)
        except Exception:  # noqa: BLE001 — sources often answer 5xx
            if i == tries - 1:
                raise
            time.sleep(1 + 2 * i)


def promo_number(n):
    import re
    return re.sub(r'^0+(?=\d)', '', re.sub(r'^(SWSH|HGSS|SVP|MEP|SM|XY|BW|DP)', '', str(n).upper()))


# Like UNNUMBERED_ENERGY in src/Code.js: unnumbered energies are TCGplayer products (tcgcsv), card_id <set>-energy-<type>.
UNNUMBERED_ENERGY = {1863: 'sm1', 2377: 'sm9', 2585: 'swsh1', 2948: 'swsh9'}
TCGCSV = 'https://tcgcsv.com/tcgplayer/3'


def unnumbered_energy(seen):
    import re
    out = []
    for group, set_id in UNNUMBERED_ENERGY.items():
        try:
            products = get(f'{TCGCSV}/{group}/products')['results']
        except Exception:  # noqa: BLE001
            print('no tcgcsv group', group, file=sys.stderr)
            continue
        for p in products:
            m = re.match(r'^(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy) Energy(?: \(\d{4} Unnumbered\))?$', p['name'])
            numbered = any(e['name'] == 'Number' and str(e['value']).strip() for e in p.get('extendedData', []))
            cid = f'{set_id}-energy-{m[1].lower()}' if m else None
            if m and not numbered and p.get('imageUrl') and cid not in seen:
                out.append((cid, p['imageUrl'].replace('_200w.jpg', '_400w.jpg')))
                seen.add(cid)
    return out


CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283'   # scrydex returns a card back for a nonexistent number


def scrydex(cid):
    import re
    return 'https://images.scrydex.com/pokemon/' + re.sub(r'-0+(?=\d)', '-', cid) + '/small'


def card_list(pull=None):
    if pull:
        p = json.loads(Path(pull).read_text())
        cols = p['catalogCols']
        return [(r[0], r[cols.index('image')]) for r in p['catalog'] if r[cols.index('image')]]
    listing = CACHE.parent / 'cards.json'
    if listing.exists() and time.time() - listing.stat().st_mtime < 86400:
        return list((PROMO_IMAGES | dict(json.loads(listing.read_text()))).items())
    cards, seen = [], set()
    for s in get(f'{TCG_DATA}/sets/en.json'):
        for c in get(f'{TCG_DATA}/cards/en/{s["id"]}.json'):
            if c.get('images', {}).get('small'):
                cards.append((c['id'], c['images']['small']))
                seen.add(c['id'])
    for remote, local in PROMO_SETS.items():
        try:
            data = get(f'{TCGDEX}/sets/{remote}')
        except Exception:  # noqa: BLE001
            print('no TCGdex set', remote, file=sys.stderr)
            continue
        for c in data.get('cards', []):
            num = promo_number(c['localId']) if local in UNPADDED else str(c['localId'])
            cid = f'{local}-{num}'
            if cid not in seen:
                # Without an image in TCGdex (all of MEP, MEE, SVE 17–24…) — scrydex, like fillPromoImages_ in Code.js.
                cards.append((cid, c['image'] + '/low.webp' if c.get('image') else scrydex(cid)))
                seen.add(cid)
    cards += unnumbered_energy(seen)
    listing.parent.mkdir(parents=True, exist_ok=True)
    listing.write_text(json.dumps(cards))
    return list((PROMO_IMAGES | dict(cards)).items())


def cache_path(url):
    return CACHE / (hashlib.sha1(url.encode()).hexdigest() + Path(url.split('?')[0]).suffix)


def download(url):
    p = cache_path(url)
    if p.exists() and p.stat().st_size:
        return True
    try:
        data = get(url, tries=4, binary=True)
    except Exception:  # noqa: BLE001
        return False
    p.write_bytes(data)
    return True


# ---- The hash: the same order of operations as in the browser ----

def art_crop(img, box=None):
    """img — an RGB PIL image; box — the card frame in pixels (x0,y0,x1,y1), the whole image by default."""
    x0, y0, x1, y1 = box or (0, 0, img.width, img.height)
    w, h = x1 - x0, y1 - y0
    return img.crop((round(x0 + ART[0] * w), round(y0 + ART[1] * h), round(x0 + ART[2] * w), round(y0 + ART[3] * h)))


def gray_mid(crop):
    """Downscaling to MID (in the browser — a canvas with imageSmoothingQuality high) and brightness."""
    from PIL import Image
    small = crop.convert('RGB').resize(MID, Image.BOX)
    px = small.tobytes()
    return [(299 * px[i] + 587 * px[i + 1] + 114 * px[i + 2]) / 1000 for i in range(0, len(px), 3)]


def dhash_gray(gray, w=MID[0], h=MID[1]):
    """An exact copy of dhashGray from web/phash.js: block mean down to GRID, then neighbor comparison."""
    gw, gh = GRID
    bw, bh = w // gw, h // gh
    cells = []
    for gy in range(gh):
        for gx in range(gw):
            s = 0.0
            for y in range(gy * bh, gy * bh + bh):
                row = y * w
                for x in range(gx * bw, gx * bw + bw):
                    s += gray[row + x]
            cells.append(s / (bw * bh))
    bits = bytearray(32)
    k = 0
    for gy in range(gh):
        for gx in range(gw - 1):
            if cells[gy * gw + gx] > cells[gy * gw + gx + 1]:
                bits[k >> 3] |= 1 << (k & 7)
            k += 1
    return bytes(bits)


def hash_image(img, box=None):
    return dhash_gray(gray_mid(art_crop(img, box)))


def hash_file(path):
    from PIL import Image
    with Image.open(path) as im:
        im.load()
        bg = Image.new('RGB', im.size, (255, 255, 255))
        rgba = im.convert('RGBA')
        bg.paste(rgba, mask=rgba.split()[3])
        return hash_image(bg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pull', help='pull.json from the app — the exact catalog card list')
    ap.add_argument('--out', default=str(ROOT / 'web/phash.json'))
    ap.add_argument('--workers', type=int, default=24)
    ap.add_argument('--download-only', action='store_true')
    a = ap.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    cards = card_list(a.pull)
    print('cards in the list:', len(cards), flush=True)
    ok = 0
    with ThreadPoolExecutor(a.workers) as ex:
        for i, good in enumerate(ex.map(download, [u for _, u in cards])):
            ok += good
            if i % 2000 == 0:
                print(f'  downloaded {i}/{len(cards)}', flush=True)
    print('images in the cache:', ok, flush=True)
    if a.download_only:
        return
    ids, blob, bad = [], bytearray(), []
    for cid, url in cards:
        p = cache_path(url)
        try:
            if hashlib.md5(p.read_bytes()).hexdigest() == CARD_BACK_MD5:
                raise ValueError('card back')
            h = hash_file(p)
        except Exception:  # noqa: BLE001
            bad.append(cid)
            continue
        ids.append(cid)
        blob += h
    out = {'v': 1, 'art': ART, 'mid': MID, 'grid': GRID, 'built': time.strftime('%Y-%m-%d'),
           'ids': ids, 'h': base64.b64encode(bytes(blob)).decode()}
    Path(a.out).write_text(json.dumps(out, separators=(',', ':')))
    print(f'index: {len(ids)} cards, without an image/broken: {len(bad)}, {Path(a.out).stat().st_size // 1024} KB')
    if bad:
        print('  sample of the misses:', bad[:10])


if __name__ == '__main__':
    main()
