"""Binder page recognition fixes (web/phash.js, web/detect.js, web/page-scan.js): card backs are marked as backs (never shown
as cards), printed inserts and colorless empty sleeves are not cards, basic energies are re-ranked by color, a frame over two
foreshortened cards is split, a sideways shot is parsed turned by 90°, and the indexes attach only when they fit.

  python3 tools/test_binder_recog.py   (needs Node.js, Pillow and numpy — the script restarts itself in tools/.venv)

The back check uses a synthetic "back" pattern (references built by tools/build_backs.py from that pattern), so it runs
without the image cache; the insert check uses a drawn insert (white paper, a line drawing); the split and sideways checks render catalog cards and are
skipped without the image cache (make phash).
"""
from pathlib import Path
import json, os, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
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

import build_backs  # noqa: E402

JS = r'''
import fs from 'node:fs';
import assert from 'node:assert/strict';
const [webU, jobF] = process.argv.slice(2);
const D = await import(webU + 'detect.js'), P = await import(webU + 'phash.js'), S = await import(webU + 'page-scan.js');
const job = JSON.parse(fs.readFileSync(jobF, 'utf8'));
const load = f => JSON.parse(fs.readFileSync(new URL(f, webU), 'utf8'));
const base = () => P.withStrip(P.withEmbed(P.parseIndex(load('phash.json')), load('embed.json')), load('strip.json'));
const photo = j => { const raw = fs.readFileSync(j.raw), img = { data: raw, width: j.w, height: j.h, channels: 3 };
  return { img, src: P.photoSource(D.grayOf(raw, j.w, j.h, 3), j.w, j.h, img) }; };
const near = (f, q) => D.iou(D.bbox(f.quad), D.bbox(q)) > 0.5;

// ---- Card backs ----
{
  const backs = job.backs, { img, src } = photo(job.page), dets = job.page.cards.map(c => ({ quad: c.quad, inferred: false, alts: [] }));
  const plain = P.matchDetections(base(), src, dets);
  const back = job.page.cards.find(c => c.back).quad, other = job.page.cards.find(c => !c.back).quad;
  assert.ok(plain.some(f => near(f, back)), 'without back references the back is matched like a card');
  const idx = P.withBacks(base(), backs);
  assert.ok(idx.backs.p, 'the references fit the descriptor grid');
  const found = P.matchDetections(idx, P.photoSource(D.grayOf(img.data, img.width, img.height, 3), img.width, img.height, img), dets);
  const marked = found.filter(f => near(f, back));
  assert.equal(marked.length, 1, 'the back keeps its frame');
  assert.equal(marked[0].kind, 'back'); assert.equal(marked[0].visual.top.length, 0, 'a back has no card candidates');
  assert.equal(marked[0].visual.dist('base1-4'), 256);
  assert.ok(found.some(f => near(f, other) && f.kind !== 'back'), 'the other card stays a card');
  assert.deepEqual(found.map(f => near(f, back)), [true, false], 'the reading order of the detections is kept');
  // A back framed only by grid completion (dark back edges on a dark page) is still shown as a back.
  const inf = P.matchDetections(idx, src, dets.map((d, i) => ({ ...d, inferred: job.page.cards[i].back })));
  assert.ok(inf.some(f => near(f, back) && f.kind === 'back'), 'an inferred back is marked');
  assert.ok(P.backDistance(idx, src, [back]) <= P.BACK.max && P.backDistance(idx, src, [other]) > P.BACK.max,
    `back distance: back ${P.backDistance(idx, src, [back])}, card ${P.backDistance(idx, src, [other])}`);
  // References on another descriptor grid: only the dHash part attaches, nothing is dropped.
  const other_grid = P.withBacks(base(), { ...backs, grid: [8, 8] });
  assert.equal(other_grid.backs.p, null);
  assert.equal(P.backDistance(other_grid, src, [back]), 256);
  // No file — no change.
  assert.equal(P.withBacks(base(), null).backs, undefined);
  console.log('PASS: card backs — marked by the reference (no card candidates), the card stays, a mismatched grid or no file changes nothing');
}

// ---- Not a card: printed inserts and empty sleeves ----
{
  const { img, src } = photo(job.insert);
  const ins = job.insert.quads.insert, card = job.insert.quads.card, sleeve = job.insert.quads.sleeve;
  const pi = P.plainness(img, ins), pc = P.plainness(img, card), ps = P.plainness(img, sleeve);
  assert.ok(pi.white >= P.INSERT.white && pi.color <= P.INSERT.color, 'insert: ' + JSON.stringify(pi));
  assert.ok(pc.color > P.INSERT.color && pc.white < P.INSERT.white, 'card: ' + JSON.stringify(pc));
  assert.ok(ps.color <= P.INSERT.bare, 'sleeve: ' + JSON.stringify(ps));
  assert.equal(P.notACard(src, ins, 70), true, 'a weakly matched insert is not a card');
  assert.equal(P.notACard(src, ins, 40), false, 'a good match is never dropped');
  assert.equal(P.notACard(src, card, 90), false, 'a colored card stays even when weakly matched');
  assert.equal(P.notACard(src, sleeve, 80), true, 'a colorless empty sleeve is not a card');
  assert.equal(P.notACard({ ...src, img: null }, ins, 80), false, 'without color pixels nothing is dropped');
  // Through matching: the insert's frame is gone (or not a shown card), the card frame stays.
  const found = P.matchDetections(base(), src, [ins, card].map(quad => ({ quad, inferred: false, alts: [] })));
  assert.ok(!found.some(f => near(f, ins) && (f.visual.top[0]?.d ?? 256) <= 100), 'the insert is not shown as a card');
  assert.ok(found.some(f => near(f, card)), 'the card stays');
  console.log('PASS: printed inserts and colorless empty sleeves are not cards; colored cards and good matches stay');
}

// ---- Sideways shots ----
{
  // rotate90: (x, y) goes to (h - 1 - y, x).
  const tiny = { data: Uint8ClampedArray.from([1, 2, 3, 4, 5, 6]), width: 3, height: 2, channels: 1 };
  assert.deepEqual([...S.rotate90(tiny).data], [4, 1, 5, 2, 6, 3]);
  assert.equal(S.rotate90(tiny).width, 2);
  if (job.sideways) {
    const j = job.sideways, raw = fs.readFileSync(j.raw), img = { data: raw, width: j.w, height: j.h, channels: 3 };
    const px = { img, gray: D.grayOf(raw, j.w, j.h, 3), w: j.w, h: j.h };
    const idx = base();
    // The upright pass alone finds nothing good on this shot.
    const up = P.matchDetections(idx, P.photoSource(px.gray, j.w, j.h, img), D.detectCards(img));
    assert.ok(!up.some(f => j.ids.includes(f.visual.top[0]?.id) && f.visual.top[0].d <= S.SIDEWAYS.good), 'upright pass: ' + JSON.stringify(up.map(f => f.visual.top[0])));
    const { found } = S.scanPage(idx, px);
    const right = found.filter(f => f.sideways && f.visual.top[0]?.id === j.ids[j.boxes.findIndex(b => D.iou(D.bbox(f.quad), b) > 0.5)]);
    assert.ok(right.length >= j.ids.length - 1, 'sideways pass: ' + JSON.stringify(found.map(f => [f.visual.top[0], f.box2d])));
    for (const f of found) assert.ok(f.quad.every(([x, y]) => x >= -1 && y >= -1 && x <= j.w + 1 && y <= j.h + 1), 'quads in the original photo');
    // An upright page never takes the sideways pass.
    const u = job.upright, uraw = fs.readFileSync(u.raw), uimg = { data: uraw, width: u.w, height: u.h, channels: 3 };
    const ur = S.scanPage(idx, { img: uimg, gray: D.grayOf(uraw, u.w, u.h, 3), w: u.w, h: u.h });
    assert.equal(ur.timings.sideways, undefined); assert.ok(!ur.found.some(f => f.sideways));
    console.log('PASS: a sideways shot is parsed turned by 90°, frames map back to the photo; an upright page is parsed once');
  } else console.log('SKIP: sideways shot with catalog cards (no image cache)');
}

// ---- Basic energies ----
{
  const idx = P.withEnergy(base(), job.energy), { img, src } = photo(job.energyPhoto);
  assert.equal(idx.energy.cards.length, 2, 'only cards of the index attach');
  const q = job.energyPhoto.quad, d = { 'base1-99': 50, 'base1-97': 53 };
  const vis = (top) => ({ top, dist: id => d[id] ?? 200 });
  // A brown (Fighting) card whose nearest card by dHash is a Grass Energy: the color brings the Fighting Energy first.
  let v = P.energyRefine(idx, src, q, vis([{ id: 'base1-99', d: 50 }, { id: 'base1-97', d: 53 }]));
  assert.equal(v.top[0].id, 'base1-97'); assert.equal(v.top[0].d, 53, 'the visual distance is kept');
  // The nearest card is not an energy: nothing changes.
  const plain = vis([{ id: 'base1-4', d: 40 }, { id: 'base1-99', d: 50 }]);
  assert.equal(P.energyRefine(idx, src, q, plain), plain);
  // Two energies with the same colors (reprints): the dHash order stays.
  const same = P.withEnergy(base(), { ...job.energy, cards: job.energy.cards.map(c => [c[0], c[1], job.energy.cards[1][2]]) });
  v = vis([{ id: 'base1-99', d: 50 }, { id: 'base1-97', d: 53 }]);
  assert.equal(P.energyRefine(same, src, q, v), v);
  console.log('PASS: basic energies — re-ranked by color only when the nearest card is an energy and the colors disagree');
}

// ---- Splitting a frame over two cards ----
{
  const q = [[0, 0], [100, 0], [100, 200], [0, 200]];
  assert.deepEqual(P.splitQuad(q, 0.5, true), [[[0, 0], [100, 0], [100, 100], [0, 100]], [[0, 100], [100, 100], [100, 200], [0, 200]]]);
  assert.deepEqual(P.splitQuad(q, 0.25, false)[1], [[25, 0], [100, 0], [100, 200], [25, 200]]);
  if (job.split) {
    const { img, src } = photo(job.split), idx = base();
    const two = [{ quad: job.split.whole, inferred: false, alts: [] }, { quad: job.split.side, inferred: false, alts: [] }];
    const found = P.matchDetections(idx, src, two);
    const ids = found.map(f => f.visual.top[0].id).sort();
    assert.deepEqual(ids, job.split.ids.slice().sort(), 'two foreshortened cards under one frame: ' + JSON.stringify(found.map(f => f.visual.top.slice(0, 2))));
    // A single uncertain card is never split.
    assert.equal(P.matchDetections(idx, src, two.slice(0, 1)).length, 1);
    console.log('PASS: a frame over two foreshortened cards is split into both cards');
  } else console.log('SKIP: split with catalog cards (no image cache)');
}
'''


def card_pattern(rng, w=315, h=440, back=False):
    """A synthetic card: a colored border and blocky colored artwork (no catalog image needed)."""
    a = np.zeros((h, w, 3), np.uint8)
    a[:] = (25, 60, 160) if back else (230, 200, 60)
    cells = rng.integers(0, 255, (12, 9, 3), dtype=np.uint8)
    inner = np.asarray(Image.fromarray(cells).resize((w - 40, h - 40), Image.NEAREST))
    a[20:h - 20, 20:w - 20] = inner
    return Image.fromarray(a)


def place(canvas, card, quad):
    """Paste a card into the canvas by its corners (TL, TR, BR, BL)."""
    W, H = canvas.size
    coeffs = _perspective(quad, [(0, 0), (card.width, 0), (card.width, card.height), (0, card.height)])
    warped = card.transform((W, H), Image.PERSPECTIVE, coeffs, Image.BILINEAR)
    mask = Image.new('L', card.size, 255).transform((W, H), Image.PERSPECTIVE, coeffs, Image.BILINEAR)
    canvas.paste(warped, (0, 0), mask)


def _perspective(dst, src):
    m = []
    for (x, y), (u, v) in zip(dst, src):
        m.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); m.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    A, b = np.array(m, float), np.array([c for p in src for c in p], float)
    return np.linalg.solve(A, b).tolist()


def raw(img, d, name):
    f = Path(d) / f'{name}.rgb'
    f.write_bytes(img.convert('RGB').tobytes())
    return {'raw': str(f), 'w': img.width, 'h': img.height}


def main():
    rng = np.random.default_rng(7)
    back, other = card_pattern(rng, back=True), card_pattern(rng)
    cfg = build_backs.embed_grid()
    backs = {**cfg, 'refs': build_backs.references([('test', back)], cfg)}
    with tempfile.TemporaryDirectory() as d:
        canvas = Image.new('RGB', (1000, 750), (235, 235, 230))
        q1, q2 = [[120, 120], [420, 120], [420, 540], [120, 540]], [[560, 130], [860, 130], [860, 550], [560, 550]]
        place(canvas, back.rotate(180), q1)
        place(canvas, other, q2)
        page = {**raw(canvas, d, 'page'), 'cards': [{'quad': q1, 'back': True}, {'quad': q2, 'back': False}]}
        brown = Image.new('RGB', (315, 440), (150, 95, 50))
        canvas = Image.new('RGB', (600, 800), (235, 235, 230))
        eq = [[150, 150], [450, 150], [450, 570], [150, 570]]
        place(canvas, brown, eq)
        sig = lambda rgb: [v for _ in range(12) for v in rgb]  # noqa: E731
        energy = {'types': ['Grass', 'Fighting'], 'grid': [3, 4], 'inset': [0.06, 0.05, 0.94, 0.95],
                  'cards': [['base1-99', 0, sig((60, 150, 60))], ['base1-97', 1, sig((150, 95, 50))], ['nope-1', 0, sig((0, 0, 0))]]}
        job = {'backs': backs, 'page': page, 'energy': energy, 'energyPhoto': {**raw(canvas, d, 'energy'), 'quad': eq}}
        job['split'] = split_job(d)
        job['insert'] = insert_job(d, rng)
        job.update(sideways_job(d) or {})
        (Path(d) / 'job.json').write_text(json.dumps(job))
        (Path(d) / 'run.mjs').write_text(JS)
        r = subprocess.run(['node', str(Path(d) / 'run.mjs'), WEB.as_uri() + '/', str(Path(d) / 'job.json')], capture_output=True, text=True)
        sys.stdout.write(r.stdout)
        if r.returncode:
            sys.stderr.write(r.stderr)
            raise SystemExit('FAIL')


def split_job(d):
    """Two catalog cards one above the other, foreshortened (a close-up at an angle): one quad covers both."""
    import build_phash as bp
    try:
        cards = dict(bp.card_list())
    except Exception:  # noqa: BLE001 — no network and no listing: skip
        return None
    pick = [c for c in ('base1-4', 'base1-2', 'base1-15') if c in cards and bp.cache_path(cards[c]).exists()]
    if len(pick) < 3:
        return None
    canvas = Image.new('RGB', (1000, 900), (40, 40, 45))
    side = [[720, 200], [960, 200], [960, 535], [720, 535]]   # an ordinary card next to them: a page, not a single card
    place(canvas, Image.open(bp.cache_path(cards[pick[2]])).convert('RGB'), side)
    # Each card 360 wide and 250 tall (instead of 503): two of them stacked are close to the 63:88 card shape.
    top, bot = [[320, 160], [680, 160], [680, 410], [320, 410]], [[320, 420], [680, 420], [680, 670], [320, 670]]
    for cid, q in zip(pick, (top, bot)):
        place(canvas, Image.open(bp.cache_path(cards[cid])).convert('RGB'), q)
    return {**raw(canvas, d, 'split'), 'whole': [[320, 160], [680, 160], [680, 670], [320, 670]], 'side': side, 'ids': pick}


def insert_page(rng, w=315, h=440):
    """A printed binder insert: white paper, a thin frame, a number block and a line drawing on white (no real artwork)."""
    from PIL import ImageDraw
    im = Image.new('RGB', (w, h), (246, 246, 242)); g = ImageDraw.Draw(im)
    g.rounded_rectangle([12, 12, w - 12, h - 12], 14, outline=(150, 120, 120), width=2)
    g.rectangle([30, 30, 120, 62], fill=(120, 60, 70))                         # "#123"
    g.rounded_rectangle([40, 80, w - 40, 300], 10, outline=(210, 210, 210), width=2)
    for _ in range(14):                                                        # the drawing: thin colored strokes
        x, y = rng.integers(70, w - 70), rng.integers(110, 270)
        g.line([x, y, x + rng.integers(-40, 40), y + rng.integers(-40, 40)], fill=tuple(int(v) for v in rng.integers(40, 200, 3)), width=3)
    g.rectangle([90, 330, w - 90, 352], fill=(60, 60, 60))                     # the name
    return im


def insert_job(d, rng):
    """An insert, a colored card and an empty gray sleeve with a glare streak on a dark page."""
    from PIL import ImageDraw
    canvas = Image.new('RGB', (1100, 600), (35, 35, 38))
    qi, qc, qs = [[60, 80], [360, 80], [360, 500], [60, 500]], [[400, 80], [700, 80], [700, 500], [400, 500]], [[740, 80], [1040, 80], [1040, 500], [740, 500]]
    place(canvas, insert_page(rng), qi)
    place(canvas, card_pattern(rng), qc)
    sl = Image.new('RGB', (315, 440), (70, 70, 72)); g = ImageDraw.Draw(sl)
    g.polygon([(60, 0), (120, 0), (250, 440), (190, 440)], fill=(215, 215, 218))
    place(canvas, sl, qs)
    return {**raw(canvas, d, 'insert'), 'quads': {'insert': qi, 'card': qc, 'sleeve': qs}}


def sideways_job(d):
    """A 3×3 page of catalog cards shot with the phone turned: the cards lie sideways in the photo. Also the same page upright."""
    import build_phash as bp
    try:
        cards = dict(bp.card_list())
    except Exception:  # noqa: BLE001 — no network and no listing: skip
        return None
    ids = [c for c in ('base1-2', 'base1-4', 'base1-15', 'base1-58', 'base1-1', 'base1-10', 'base1-16', 'base1-5', 'base1-63')
           if c in cards and bp.cache_path(cards[c]).exists()][:6]
    if len(ids) < 6:
        return None
    page = Image.new('RGB', (1000, 1200), (30, 30, 34)); quads = []
    for k, cid in enumerate(ids):
        x, y = 40 + (k % 3) * 320, 60 + (k // 3) * 430
        q = [[x, y], [x + 290, y], [x + 290, y + 405], [x, y + 405]]
        place(page, Image.open(bp.cache_path(cards[cid])).convert('RGB'), q); quads.append(q)
    up = raw(page, d, 'upright')
    side = page.rotate(90, expand=True)   # counterclockwise: the cards' tops point left
    W, H = side.size                      # the original (x, y) → (y, 1000 - x)
    boxes = []
    for q in quads:
        pts = [(y, 1000 - x) for x, y in q]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        boxes.append([min(xs), min(ys), max(xs), max(ys)])
    return {'sideways': {**raw(side, d, 'sideways'), 'ids': ids, 'boxes': boxes}, 'upright': up}


if __name__ == '__main__':
    main()
