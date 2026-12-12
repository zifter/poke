"""Card back references for local photo recognition (web/backs.json, used by web/phash.js withBacks).

A card back in a binder pocket looks like a card to the detector, and the nearest catalog card is a weak but
"shown" match. The reference is the official English (international) back: scrydex returns it for a nonexistent
card number (the same image build_phash.py drops by CARD_BACK_MD5). Stored per orientation (0° and 180°, a back
in a pocket can be upside down): the artwork-window dHash and the mean colors of the embed.json grid cells; the
PWA projects the cells with the current descriptor, so retraining embed.json does not invalidate this file.
Only derived numbers are stored, never the image.

  tools/.venv/bin/python tools/build_backs.py          → web/backs.json (needs Node.js, Pillow, network once)
"""
from pathlib import Path
import argparse, hashlib, io, json, os, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
try:
    from PIL import Image
except ImportError:
    venv = ROOT / 'tools/.venv/bin/python'
    if not venv.exists():
        raise SystemExit('needs Pillow (tools/.venv)')
    os.execv(str(venv), [str(venv), *sys.argv])

import build_phash as bp  # noqa: E402

BACK_URL = 'https://images.scrydex.com/pokemon/base1-999/large'

JS = r'''
import fs from 'node:fs';
const [embedU, phashU, detectU, jobF] = process.argv.slice(2);
const E = await import(embedU), P = await import(phashU), D = await import(detectU);
const job = JSON.parse(fs.readFileSync(jobF, 'utf8')), cfg = job.cfg, refs = [];
for (const r of job.refs) {
  const raw = fs.readFileSync(r.raw), img = { data: raw, width: r.w, height: r.h, channels: 3 };
  const quad = [[0, 0], [r.w, 0], [r.w, r.h], [0, r.h]], s = E.pickScale(cfg, quad);
  const cells = E.gridCells(cfg, E.level(img, s, new Map()), s, quad);
  const src = P.photoSource(D.grayOf(raw, r.w, r.h, 3), r.w, r.h, img);
  const h = P.artHashQuad(src, quad);
  refs.push({ name: r.name, h: Buffer.from(h).toString('hex'), cells: Array.from(cells, v => +v.toFixed(2)) });
}
console.log(JSON.stringify(refs));
'''


def references(sources, cfg):
    """[(name, PIL image of a straight, tightly cropped card)] → back references (each also rotated by 180°)."""
    with tempfile.TemporaryDirectory() as tmp:
        refs = []
        for (base, img), rot in ((x, r) for x in sources for r in (0, 180)):
            name, r = base + ('-180' if rot else ''), img.convert('RGB').rotate(rot)
            f = Path(tmp) / f'{name}.rgb'
            f.write_bytes(r.tobytes())
            refs.append({'name': name, 'raw': str(f), 'w': r.width, 'h': r.height})
        (Path(tmp) / 'job.json').write_text(json.dumps({'cfg': cfg, 'refs': refs}))
        (Path(tmp) / 'run.mjs').write_text(JS)
        out = subprocess.run(['node', str(Path(tmp) / 'run.mjs'), (ROOT / 'web/embed.js').as_uri(), (ROOT / 'web/phash.js').as_uri(),
                              (ROOT / 'web/detect.js').as_uri(), str(Path(tmp) / 'job.json')], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def embed_grid():
    """The cell grid of the current descriptor (web/embed.json): the references are stored on it."""
    emb = json.loads((ROOT / 'web/embed.json').read_text())
    return {'grid': emb['grid'], 'sub': emb['sub'], 'inset': emb['inset']}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(ROOT / 'web/backs.json'))
    ap.add_argument('--extra', action='append', default=[], metavar='NAME=IMAGE',
                    help='another back from a local scan (e.g. the 1996–2001 Japanese back): a straight, tightly cropped card image')
    a = ap.parse_args()
    data = bp.get(BACK_URL, tries=3, binary=True)
    cfg = embed_grid()
    sources = [('en', Image.open(io.BytesIO(data)))] + [(e.split('=', 1)[0], Image.open(e.split('=', 1)[1])) for e in a.extra]
    res = {'about': 'Card back references for web/phash.js withBacks; built by tools/build_backs.py (derived numbers only).',
           'source': BACK_URL, 'md5': hashlib.md5(data).hexdigest(), **cfg, 'refs': references(sources, cfg)}
    Path(a.out).write_text(json.dumps(res, separators=(',', ':')) + '\n')
    print(f'{a.out}: {len(res["refs"])} references')


if __name__ == '__main__':
    main()
