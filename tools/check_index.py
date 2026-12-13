"""Index freshness: every catalog card with a working image must be in the photo recognition index (web/phash.json).

New promos get their image days after they enter the catalog (scrydex), and the index is rebuilt by hand (`make phash`):
without this check a new card stays in search but can never be recognized from a photo (Seel MEP 116 lagged that way).

  python3 tools/check_index.py [--catalog URL|file] [--index web/phash.json]

The catalog is the live snapshot (/api/catalog) or a saved file with the same JSON. A catalog card is "missing" when it has
an image, is not in the index, and its image downloads and is not the scrydex card back (build_phash.py drops those too).
Cards whose image is dead (404, card back) are listed as a note: rebuilding would not add them. Exit 1 when any card is missing.
Run daily by .github/workflows/index-freshness.yml; fix with `make phash` and a PR (see AGENTS.md, Deploy).
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse, hashlib, json, sys, time, urllib.error, urllib.request

ROOT = Path(__file__).resolve().parents[1]
CATALOG = 'https://poke.zifter.dev/api/catalog'
CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283'   # like build_phash.py: scrydex answers a card back for a nonexistent number
UA = {'User-Agent': 'pokemon-collection-index-check/1', 'Accept': '*/*'}


def fetch(url, tries=4):
    """Bytes of the URL; None on 404/410 (a dead image); other errors are retried (sources often answer 5xx), then raised."""
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                return None
            if i == tries - 1:
                raise
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
        time.sleep(1 + 2 * i)


def load_catalog(src):
    raw = Path(src).read_bytes() if Path(src).exists() else fetch(src)
    data = json.loads(raw)
    cols = data['catalogCols']
    cid, img = cols.index('card_id'), cols.index('image')
    return [(r[cid], r[img]) for r in data['catalog']]


def image_ok(url):
    """True — the image downloads and is a real card; False — dead (404, card back, empty)."""
    data = fetch(url)
    return bool(data) and hashlib.md5(data).hexdigest() != CARD_BACK_MD5


def check(catalog, index_ids, probe=image_ok, workers=16):
    """→ (missing, dead): catalog cards with an image that are not in the index, split by whether the image works."""
    lagging = [(cid, url) for cid, url in catalog if url and cid not in index_ids]
    with ThreadPoolExecutor(workers) as ex:
        ok = list(ex.map(lambda c: probe(c[1]), lagging))
    missing = [cid for (cid, _), good in zip(lagging, ok) if good]
    dead = [cid for (cid, _), good in zip(lagging, ok) if not good]
    return missing, dead


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--catalog', default=CATALOG, help='the /api/catalog URL or a saved snapshot file')
    ap.add_argument('--index', default=str(ROOT / 'web/phash.json'))
    a = ap.parse_args()
    catalog = load_catalog(a.catalog)
    index = json.loads(Path(a.index).read_text())
    missing, dead = check(catalog, set(index['ids']))
    print(f'catalog: {len(catalog)} cards, index: {len(index["ids"])} cards (built {index.get("built")})')
    if dead:
        print(f'note: {len(dead)} catalog cards have a dead image and cannot be indexed: {", ".join(dead[:20])}'
              + (' …' if len(dead) > 20 else ''))
    if missing:
        print(f'FAIL: {len(missing)} catalog cards with a working image are not in the index: {", ".join(missing)}\n'
              'Rebuild the recognition indexes: `make phash`, bump the cache version in web/sw.js, open a PR, deploy the PWA.')
        sys.exit(1)
    print('PASS: every catalog card with a working image is in the recognition index')


if __name__ == '__main__':
    main()
