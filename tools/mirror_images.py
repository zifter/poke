"""A mirror of card images in R2 (the pokedex-images bucket), served by worker/index.js at /img/<host>/<path>.

The key is the source image URL without the scheme (images.pokemontcg.io/pgo/17.png), so the service worker
swaps the source for the mirror without changing the catalog. The list is the same as the recognition index's
(tools/build_phash.py: pokemon-tcg-data + TCGdex promos), plus promos without an image in TCGdex — scrydex
by card_id (like fillPromoImages_ in the backend); the scrydex card-back placeholder is dropped.
Images come from the shared cache ~/.cache/pokemon-collection/img (missing ones are downloaded); only
new keys are uploaded (tracked in ~/.cache/pokemon-collection/mirror-uploaded.json).

  make images                               — download and upload what is new
  tools/.venv/bin/python tools/mirror_images.py --dry-run   — only count
"""
import argparse, hashlib, json, re, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_phash as bp  # noqa: E402

BUCKET = 'pokedex-images'
CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283'
KEEP = 'public, max-age=31536000, immutable'
DONE = bp.CACHE.parent / 'mirror-uploaded.json'
ROOT = Path(__file__).resolve().parents[1]
# The same exact version as WRANGLER_VERSION in the Makefile (tools/test_pins.py checks).
WRANGLER = 'wrangler@4.173.1'


def scrydex(cid):
    """Like PROMO_IMG in the backend: the number without leading zeros (mep-079 → mep-79)."""
    return 'https://images.scrydex.com/pokemon/' + re.sub(r'-0+(?=\d)', '-', cid) + '/small'


def promo_without_image(known):
    """card_ids of promos that TCGdex returns without an image (all of MEP, part of SVP/SM/SWSH…)."""
    out = []
    for remote, local in bp.PROMO_SETS.items():
        try:
            data = bp.get(f'{bp.TCGDEX}/sets/{remote}')
        except Exception:  # noqa: BLE001
            print('no TCGdex set', remote, file=sys.stderr)
            continue
        for c in data.get('cards', []):
            num = bp.promo_number(c['localId']) if local in bp.UNPADDED else str(c['localId'])
            cid = f'{local}-{num}'
            if cid not in known and not c.get('image'):
                out.append((cid, scrydex(cid)))
    return out


def kind(data):
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return 'image/png'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    if data[:3] == b'\xff\xd8\xff':
        return 'image/jpeg'
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--limit', type=int, default=0, help='upload at most N (a check)')
    ap.add_argument('--chunk', type=int, default=250, help='a batch: small, so that a one-off R2 500 does not repeat many files')
    a = ap.parse_args()

    cards = bp.card_list()
    known = {cid for cid, _ in cards}
    cards += promo_without_image(known)
    print(f'cards in the list: {len(cards)}')
    with ThreadPoolExecutor(12) as ex:
        ok = list(ex.map(lambda c: bp.download(c[1]), cards))
    # The source answers 404 (52 old images.pokemontcg.io cards) — the same card from scrydex under the original key:
    # the catalog refers to the old URL, and the service worker takes it from the mirror.
    subst = {}
    for i, ((cid, url), got) in enumerate(zip(cards, ok)):
        if not got and 'scrydex' not in url and bp.download(scrydex(cid)):
            subst[url] = bp.cache_path(scrydex(cid)); ok[i] = True
    done = set(json.loads(DONE.read_text())) if DONE.exists() else set()
    todo, backs, failed = {}, 0, 0
    for (cid, url), got in zip(cards, ok):
        key = url.split('://', 1)[1].split('?')[0]
        if not got:
            failed += 1
            continue
        if key in done:
            continue
        p = subst.get(url) or bp.cache_path(url)
        data = p.read_bytes()
        if hashlib.md5(data).hexdigest() == CARD_BACK_MD5:
            backs += 1
            continue
        t = kind(data)
        if not t:
            failed += 1
            continue
        todo.setdefault(t, []).append({'key': key, 'file': str(p)})
    n = sum(map(len, todo.values()))
    print(f'already mirrored: {len(done)}, new: {n}, card backs (no image): {backs}, failed download/not an image: {failed}')
    if a.dry_run or not n:
        return
    left = a.limit or n
    for t, items in todo.items():
        for i in range(0, len(items), a.chunk):
            part = items[i:i + a.chunk][:left]
            if not part:
                break
            with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f:
                json.dump(part, f)
            print(f'{t}: {i + len(part)}/{len(items)}', flush=True)
            started = time.time()
            for attempt in range(6):   # 429 Too Many Requests — wait for the limit window and repeat the batch (writes are idempotent)
                r = subprocess.run(['npx', '-y', WRANGLER, 'r2', 'bulk', 'put', BUCKET, '--remote', '-f', f.name,
                                    '--ct', t, '--cc', KEEP, '--concurrency', '4'], cwd=ROOT,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
                if r.returncode == 0:
                    break
                print(f'  error (attempt {attempt + 1}), pausing 5 min: {r.stderr.strip().splitlines()[-1:]}', flush=True)
                time.sleep(300)
            else:
                sys.exit('upload failed; a repeat run continues from where it stopped')
            Path(f.name).unlink()
            done.update(x['key'] for x in part)
            DONE.write_text(json.dumps(sorted(done)))
            left -= len(part)
            if left <= 0:
                return
            # The Cloudflare API: ~1200 requests per 5 minutes — at most 1000 files per limit window
            time.sleep(max(0, 300 * len(part) / 1000 - (time.time() - started)))


if __name__ == '__main__':
    main()
