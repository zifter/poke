"""Basic energy references for local photo recognition (web/energy.json, used by web/phash.js withEnergy).

Basic energy cards of one type are nearly the same picture in every era, and the artwork dHash of an energy symbol on a
gradient is weak: a photo of a Fighting Energy used to match a Grass Energy of another era. The type is the color, so
for every basic energy card of the index the file keeps its type and the mean colors of a coarse grid over the card
(the same grid web/phash.js reads from the photo); among energies the photo is matched by dHash plus color.

  tools/.venv/bin/python tools/build_energy.py     → web/energy.json (after make phash; needs the image cache and network
                                                     for the pokemon-tcg-data card lists)
"""
from pathlib import Path
import argparse, json, os, re, sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
try:
    import numpy as np
    from PIL import Image
except ImportError:
    venv = ROOT / 'tools/.venv/bin/python'
    if not venv.exists():
        raise SystemExit('needs Pillow and numpy (tools/.venv)')
    os.execv(str(venv), [str(venv), *sys.argv])

import build_phash as bp  # noqa: E402

TYPES = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal', 'Fairy']
GRID = (3, 4)                      # columns × rows of the color signature
INSET = (0.06, 0.05, 0.94, 0.95)   # the card area it covers (shares of width/height)


def energy_type(name):
    """'Basic Grass Energy', 'Grass Energy' → 'Grass'; None for anything else."""
    m = re.fullmatch(r'(?:Basic )?(\w+) Energy', name or '')
    return m.group(1) if m and m.group(1) in TYPES else None


def basic_energies():
    """{card_id: type} for basic energies: pokemon-tcg-data supertype/subtypes, plus the unnumbered ids (sm1-energy-fire)."""
    out = {}
    for s in bp.get(f'{bp.TCG_DATA}/sets/en.json'):
        for c in bp.get(f'{bp.TCG_DATA}/cards/en/{s["id"]}.json'):
            if c.get('supertype') == 'Energy' and 'Basic' in (c.get('subtypes') or []):
                t = energy_type(c.get('name'))
                if t:
                    out[c['id']] = t
    return out


def signature(img):
    """Mean RGB of GRID cells over INSET of an upright card image (rounded bytes, rows top to bottom)."""
    w, h = img.size
    box = (round(INSET[0] * w), round(INSET[1] * h), round(INSET[2] * w), round(INSET[3] * h))
    gw, gh = GRID
    a = np.asarray(img.convert('RGB').crop(box).resize((gw * 16, gh * 16), Image.BILINEAR), np.float64)
    return [int(round(v)) for v in a.reshape(gh, 16, gw, 16, 3).mean((1, 3)).reshape(-1)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(ROOT / 'web/energy.json'))
    a = ap.parse_args()
    ids = json.loads((ROOT / 'web/phash.json').read_text())['ids']
    types = basic_energies()
    for cid in ids:
        m = re.fullmatch(r'.+-energy-(\w+)', cid)
        if m and m.group(1).capitalize() in TYPES:
            types[cid] = m.group(1).capitalize()
    urls = dict(bp.card_list())
    cards = []
    for cid in ids:
        if cid not in types or cid not in urls:
            continue
        p = bp.cache_path(urls[cid])
        if not p.exists():
            continue
        with Image.open(p) as im:
            cards.append([cid, TYPES.index(types[cid]), signature(im)])
    res = {'about': 'Basic energy references for web/phash.js withEnergy; built by tools/build_energy.py.',
           'types': TYPES, 'grid': list(GRID), 'inset': list(INSET), 'cards': cards}
    Path(a.out).write_text(json.dumps(res, separators=(',', ':')) + '\n')
    print(f'{a.out}: {len(cards)} basic energies')


if __name__ == '__main__':
    main()
