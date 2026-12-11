"""Detecting a booster's set from a photo: Python/JS feature parity, the index, parsing the Gemini answer.

  python3 tools/test_booster_scan.py               — logic and feature parity (needs Node.js)
  tools/.venv/bin/python tools/test_booster_scan.py --robust [N]
      + top1/top3 accuracy on N distorted pack photos (one per set, cyclically) and on images
        of sleeved boosters (different artwork and packaging). Needs Pillow, network or a cache
        tools/build_booster_index.py.
"""
from pathlib import Path
import json, random, subprocess, sys, tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'tools'))
import build_booster_index as bb  # noqa: E402


def node(code, *args):
    return subprocess.run(['node', '--input-type=module', '-', *args], input=code, text=True, check=True,
                          capture_output=True, cwd=root).stdout


# ---- 1. Python features == JS on the same pixels ----
rnd = random.Random(5)
images = []
for w, h in [(37, 61), (120, 200), (225, 400), (80, 50)]:
    img = {'w': w, 'h': h, **{c: [float(rnd.randrange(256)) for _ in range(w * h)] for c in 'rgb'}}
    images.append(img)
grad = {'w': 64, 'h': 112, 'r': [], 'g': [], 'b': []}
for y in range(112):
    for x in range(64):
        grad['r'].append(float((x * 4) % 256)); grad['g'].append(float((y * 2) % 256)); grad['b'].append(float((x * y) % 256))
images.append(grad)
expected = [{k: list(v) for k, v in bb.features(img).items()} for img in images]
with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f:
    json.dump(images, f)
js = node(r'''
import { features, hueBin } from './web/booster-scan.js';
import { readFileSync } from 'node:fs';
const imgs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const out = imgs.map(i => Object.fromEntries(Object.entries(features({ w: i.w, h: i.h,
  r: Float64Array.from(i.r), g: Float64Array.from(i.g), b: Float64Array.from(i.b) })).map(([k, v]) => [k, Array.from(v)])));
console.log(JSON.stringify(out));
console.log(JSON.stringify([[0,0,0],[255,255,255],[128,128,128],[255,0,0],[255,0,10],[0,255,0],[0,0,255],[200,100,250]].map(c => hueBin(...c))));
''', f.name)
Path(f.name).unlink()
lines = js.strip().split('\n')
assert json.loads(lines[0]) == expected, 'JS and Python features diverged'
assert json.loads(lines[1]) == [bb.hue_bin(*c) for c in [(0, 0, 0), (255, 255, 255), (128, 128, 128), (255, 0, 0), (255, 0, 10), (0, 255, 0), (0, 0, 255), (200, 100, 250)]]
assert json.loads(lines[1])[:4] == [12, 14, 13, 0]
print('PASS: pack features Python == JS')

# ---- 2. Logic: index, finding a pack on a background, price hint, Gemini ----
logic = r'''
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { features, matchBooster, parseBoosterIndex, localConfidence, rot90, objectBox, integral, area,
  parseBoosterReply, mergeBoosterCandidates, BOOSTER_SCHEMA, boosterPrompt } from './web/booster-scan.js';

const index = parseBoosterIndex(JSON.parse(readFileSync('web/booster-index.json', 'utf8')));
assert.ok(index.sets.length >= 120, 'the index is incomplete');
assert.match(index.built, /^\d{4}-\d{2}-\d{2}$/);
for (const s of index.sets) {
  if (!s.col) continue;
  assert.equal(s.col.length, 15); assert.equal(s.band.length, 16); assert.equal(s.full.length, 32);
}
for (const id of ['sv3pt5', 'sv8', 'me5', 'swsh7', 'base1']) assert.ok(index.sets.find(s => s.id === id)?.col, id);
assert.ok(index.sets.every(s => !('eur' in s) && !('usd' in s)), 'no pack prices in the index');

// Synthetic "packs": different colors and strips; the photo is a pack on a gray background, lying and standing.
function pack(seed, w = 56, h = 100) {
  const n = w * h, img = { w, h, r: new Float64Array(n), g: new Float64Array(n), b: new Float64Array(n) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, t = ((x * (seed + 1) + y * (7 - seed)) % 40) / 40;
    img.r[i] = Math.floor(seed * 60 + 200 * t) % 256; img.g[i] = Math.floor(seed * 90 + 120 * (1 - t)) % 256; img.b[i] = (seed * 30 + y) % 256;
  }
  return img;
}
function onBackground(p, W, H, x0, y0, grey = 120) {
  const n = W * H, img = { w: W, h: H, r: new Float64Array(n).fill(grey), g: new Float64Array(n).fill(grey), b: new Float64Array(n).fill(grey) };
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    const s = y * p.w + x, d = (y0 + y) * W + x0 + x; img.r[d] = p.r[s]; img.g[d] = p.g[s]; img.b[d] = p.b[s];
  }
  return img;
}
const toRow = (id, f) => ({ id, col: Buffer.from(f.col).toString('base64'), band: Buffer.from(f.band).toString('base64'),
  full: Buffer.from(f.full).toString('base64') });
const packs = [0, 1, 2, 3].map(i => pack(i));
const fake = parseBoosterIndex({ built: '2026-11-24', sets: [...packs.map((p, i) => toRow('s' + i, features(p))), { id: 'nopic', eur: 3 }] });
const photo = onBackground(packs[2], 120, 160, 32, 30);
assert.deepEqual(objectBox(photo), [32, 30, 56, 100]);
let top = matchBooster(fake, photo, { k: 3 });
assert.equal(top[0].id, 's2'); assert.equal(top.length, 3);
assert.ok(!top.some(t => t.id === 'nopic'));
assert.equal(matchBooster(fake, onBackground(rot90(packs[1], 1), 160, 120, 30, 32))[0].id, 's1');
assert.equal(matchBooster(fake, photo, { allowed: new Set(['s0', 's1']) })[0].id === 's2', false);
assert.equal(localConfidence([{ id: 'a', d: 0.1 }, { id: 'b', d: 0.5 }]), 'high');
assert.equal(localConfidence([{ id: 'a', d: 0.1 }, { id: 'b', d: 0.12 }]), 'low');
assert.equal(localConfidence([]), 'none');

// Gemini: the schema is compatible with generateWithFallback (the answer in cards), parsing names and prices.
assert.equal(BOOSTER_SCHEMA.required[0], 'cards');
assert.ok(boosterPrompt.includes('price'));
const sets = [
  { id: 'sv3pt5', name: '151', code: 'MEW', series: 'Scarlet & Violet' },
  { id: 'sv8', name: 'Surging Sparks', code: 'SSP', series: 'Scarlet & Violet' },
  { id: 'sv1', name: 'Scarlet & Violet', code: 'SVI', series: 'Scarlet & Violet' },
  { id: 'me5', name: 'Pitch Black', code: 'PBL', series: 'Mega Evolution' },
  { id: 'me55', name: '30th Celebration', code: '30C', series: 'Mega Evolution' },
  { id: 'hgss2', name: 'HS—Unleashed', code: '', series: 'HeartGold & SoulSilver' },
];
let reply = parseBoosterReply([
  { set_name: 'Scarlet & Violet—151', series: 'Scarlet & Violet', confidence: 0.9, price: 6.5, currency: 'eur' },
  { set_name: 'Surging Sparks', confidence: 0.3, price: 0, currency: '' },
  { set_name: 'Pokémon Pitch Black', confidence: 0.2 },
  { set_name: 'Unknown Thing', confidence: 0.1 },
], sets);
assert.deepEqual(reply.candidates.map(c => c.id), ['sv3pt5', 'sv8', 'me5']);
assert.deepEqual(reply.price, { value: 6.5, currency: 'EUR' });
assert.deepEqual(parseBoosterReply([{ set_name: 'Scarlet & Violet', confidence: 0.8, price: '4,99', currency: '€' }], sets),
  { candidates: [{ id: 'sv1', conf: 0.8 }], price: { value: 4.99, currency: 'EUR' }, packs: null });
// A bundle: the number of boosters in the package; garbage and 0 are not a number.
assert.equal(parseBoosterReply([{ set_name: 'Surging Sparks', confidence: 0.9, packs: 6, price: 49.99, currency: 'EUR' }], sets).packs, 6);
for (const packs of [0, -1, 150, 'x']) assert.equal(parseBoosterReply([{ set_name: 'Surging Sparks', confidence: 0.9, packs }], sets).packs, null);
assert.ok(boosterPrompt.includes('packs') && BOOSTER_SCHEMA.properties.cards.items.properties.packs);
assert.equal(parseBoosterReply([{ set_name: 'Unleashed', set_code: '', confidence: 0.7 }], sets).candidates[0].id, 'hgss2');
assert.equal(parseBoosterReply([{ set_name: '', set_code: 'PBL', confidence: 0.7 }], sets).candidates[0].id, 'me5');
assert.deepEqual(parseBoosterReply([{ set_name: 'Surging Sparks', confidence: 0.6, price: -2 }], sets).price, null);
assert.deepEqual(parseBoosterReply(null, sets), { candidates: [], price: null, packs: null });

// Merging: the local answer right away, Gemini refines; no duplicates, up to k candidates.
const local = [{ id: 'sv8', d: 0.3 }, { id: 'sv1', d: 0.35 }, { id: 'me5', d: 0.4 }, { id: 'sv3pt5', d: 0.5 }];
let merged = mergeBoosterCandidates(local, null);
assert.deepEqual(merged.map(c => [c.id, c.src]), [['sv8', 'local'], ['sv1', 'local'], ['me5', 'local'], ['sv3pt5', 'local']]);
merged = mergeBoosterCandidates(local, [{ id: 'sv3pt5', conf: 0.9 }, { id: 'me55', conf: 0.2 }], 5);
assert.deepEqual(merged.map(c => [c.id, c.src]), [['sv3pt5', 'both'], ['sv8', 'local'], ['sv1', 'local'], ['me5', 'local'], ['me55', 'gemini']]);
merged = mergeBoosterCandidates([{ id: 'sv8', d: 0.1 }, { id: 'sv1', d: 0.6 }], [{ id: 'me5', conf: 0.3 }], 3);
assert.deepEqual(merged.map(c => c.id), ['sv8', 'me5', 'sv1'], 'a confident local answer is not overridden by an uncertain Gemini');
merged = mergeBoosterCandidates(local, [{ id: 'sv1', conf: 0.7 }], 3);
assert.deepEqual(merged.map(c => [c.id, c.src]), [['sv1', 'both'], ['sv8', 'local'], ['me5', 'local']]);
// Integral frame sums == direct averaging.
const ii = integral(photo);
const direct = []; for (let y = 30; y < 35; y++) for (let x = 32; x < 39; x++) direct.push(photo.r[y * 120 + x]);
assert.equal(area(ii, 'r', 32, 30, 7, 5, 1, 1)[0], direct.reduce((a, b) => a + b) / direct.length);
assert.deepEqual(features(photo, [32, 30, 56, 100]), features(packs[2]));
console.log('PASS: booster index, pack crop, no pack prices, parsing and merging the Gemini answer');
'''
print(node(logic).strip())


# ---- 3. Accuracy on distorted photos ----
def photo(pack, rng, backgrounds):
    """A pack in a hand/on a shelf: scale, rotation, perspective, background, light, foil glare, blur, JPEG, 400px."""
    import io
    from PIL import Image, ImageEnhance, ImageFilter
    landscape = rng.random() < 0.15
    W, H = (1200, 900) if landscape else (900, 1200)
    p = pack.rotate(90 * rng.choice([1, -1]), expand=True) if landscape else pack
    scale = rng.uniform(0.55, 0.92) * (H if not landscape else W) / (p.height if not landscape else p.width)
    p = p.resize((max(8, round(p.width * scale)), max(8, round(p.height * scale))), Image.LANCZOS)
    # A light perspective: corners shifted by up to 4%.
    w, h = p.size
    j = lambda s: rng.uniform(-0.04, 0.04) * s  # noqa: E731
    quad = (j(w), j(h), j(w), h + j(h), w + j(w), h + j(h), w + j(w), j(h))
    mask = Image.new('L', p.size, 255).transform(p.size, Image.QUAD, quad, Image.BILINEAR)
    p = p.transform(p.size, Image.QUAD, quad, Image.BILINEAR)
    angle = rng.uniform(-7, 7)
    p, mask = p.rotate(angle, expand=True, resample=Image.BILINEAR), mask.rotate(angle, expand=True)
    kind = rng.random()
    if kind < 0.3:
        bg = Image.new('RGB', (W, H), tuple(rng.randrange(256) for _ in range(3)))
    elif kind < 0.6:
        bg = rng.choice(backgrounds).resize((W, H)).filter(ImageFilter.GaussianBlur(rng.uniform(4, 14)))
    else:
        bg = Image.effect_noise((W, H), rng.uniform(20, 60)).convert('RGB')
        bg = Image.blend(bg, Image.new('RGB', (W, H), tuple(rng.randrange(256) for _ in range(3))), 0.6)
    x0 = rng.randint(0, max(0, W - p.width)) if p.width < W else (W - p.width) // 2
    y0 = rng.randint(0, max(0, H - p.height)) if p.height < H else (H - p.height) // 2
    bg.paste(p, (x0, y0), mask)
    img = ImageEnhance.Brightness(bg).enhance(rng.uniform(0.7, 1.3))
    img = ImageEnhance.Contrast(img).enhance(rng.uniform(0.75, 1.2))
    cast = [rng.uniform(0.88, 1.12) for _ in range(3)]
    img = Image.merge('RGB', [ch.point(lambda v, k=k: min(255, int(v * k))) for ch, k in zip(img.split(), cast)])
    glare = Image.new('RGB', img.size, (255, 255, 255)); gm = Image.new('L', img.size, 0)
    gx, gy = rng.randint(0, W), rng.randint(0, H)
    gm.paste(int(rng.uniform(0, 140)), (gx - 120, gy - 90, gx + 120, gy + 90)); gm = gm.filter(ImageFilter.GaussianBlur(50))
    img = Image.composite(glare, img, gm).filter(ImageFilter.GaussianBlur(rng.uniform(0, 1.6)))
    buf = io.BytesIO(); img.save(buf, 'JPEG', quality=rng.randint(45, 85))
    img = Image.open(io.BytesIO(buf.getvalue())).convert('RGB')
    k = bb.SCAN_SIDE / max(img.size)
    return img.resize((round(img.width * k), round(img.height * k)), Image.BOX)


def evaluate(samples, label):
    """samples — [(set_id, PIL)] → top1/top3 via the JS matchBooster (as in the browser)."""
    with tempfile.NamedTemporaryFile('wb', suffix='.bin', delete=False) as f:
        meta = []
        for sid, img in samples:
            raw = img.tobytes()
            meta.append({'id': sid, 'w': img.width, 'h': img.height, 'off': f.tell(), 'n': len(raw)})
            f.write(raw)
        path = f.name
    out = node(r'''
import { readFileSync } from 'node:fs';
import { matchBooster, parseBoosterIndex, localConfidence } from './web/booster-scan.js';
const index = parseBoosterIndex(JSON.parse(readFileSync('web/booster-index.json', 'utf8')));
const meta = JSON.parse(process.argv[3]), buf = readFileSync(process.argv[2]);
const t0 = Date.now();
const rows = meta.map(m => {
  const n = m.w * m.h, img = { w: m.w, h: m.h, r: new Float64Array(n), g: new Float64Array(n), b: new Float64Array(n) };
  for (let i = 0; i < n; i++) { img.r[i] = buf[m.off + 3 * i]; img.g[i] = buf[m.off + 3 * i + 1]; img.b[i] = buf[m.off + 3 * i + 2]; }
  const top = matchBooster(index, img, { k: 5 });
  return { id: m.id, rank: top.findIndex(t => t.id === m.id), conf: localConfidence(top), top: top.slice(0, 3).map(t => t.id),
    gap: top[1].d - top[0].d };
});
console.log(JSON.stringify({ rows, ms: (Date.now() - t0) / meta.length }));
''', path, json.dumps(meta))
    Path(path).unlink()
    res = json.loads(out)
    rows = res['rows']
    n = len(rows)
    top1 = sum(r['rank'] == 0 for r in rows); top3 = sum(0 <= r['rank'] < 3 for r in rows); top5 = sum(r['rank'] >= 0 for r in rows)
    print(f'{label}: N={n} top1={top1 / n:.0%} top3={top3 / n:.0%} top5={top5 / n:.0%}, {res["ms"]:.0f} ms per photo (Node)')
    for th in (0.1, 0.2, 0.3, 0.5):
        part = [r for r in rows if r['gap'] >= th]
        if part:
            print(f'  margin ≥{th}: {len(part)} photos, top1 {sum(r["rank"] == 0 for r in part) / len(part):.0%}')
    for c in ('high', 'medium', 'low'):
        part = [r for r in rows if r['conf'] == c]
        if part:
            print(f'  confidence {c}: {len(part)} photos, top1 {sum(r["rank"] == 0 for r in part) / len(part):.0%}')
    miss = [f"{r['id']}→{','.join(r['top'])}" for r in rows if r['rank'] != 0]
    print('  top1 errors:', ' '.join(miss[:25]) + (' …' if len(miss) > 25 else ''))
    return top1 / n, top3 / n


def robust(n):
    from PIL import Image
    index = json.loads((root / 'web/booster-index.json').read_text())
    ids = [s['id'] for s in index['sets'] if 'col' in s]
    sets = {s['id']: s for s in bb.booster_sets()}
    packs = bb.tcgplayer_packs([sets[i] for i in ids])
    images = {i: bb.trim_white(Image.open(bb.pack_image(packs[i]['image']))) for i in ids if packs.get(i, {}).get('image')}
    rng = random.Random(11)
    backgrounds = list(images.values())
    order = sorted(images)
    samples = [(sid, photo(images[sid], rng, backgrounds)) for sid in (order[i % len(order)] for i in range(n))]
    evaluate(samples, 'Distorted photos of index packs')

    # Different artwork and packaging: an image of a sleeved booster of the same set (not in the index).
    import re
    sleeved = []
    groups = {bb.norm(g['name']): g for g in bb.get(f'{bb.TCGCSV}/groups')['results']}
    for sid in order:
        g = next((groups[k] for k in bb.keys(sets[sid]['name']) if k in groups), None)
        if not g:
            continue
        prods = [p for p in bb.get(f'{bb.TCGCSV}/{g["groupId"]}/products')['results']
                 if re.search(r'sleeved booster pack$', p['name'], re.I) and 'Case' not in p['name']]
        if prods:
            try:
                sleeved.append((sid, bb.trim_white(Image.open(bb.pack_image(prods[0]['imageUrl'])))))
            except FileNotFoundError:
                pass
    clean = []
    for sid, img in sleeved:
        k = bb.SCAN_SIDE / max(img.size)
        clean.append((sid, img.convert('RGB').resize((round(img.width * k), round(img.height * k)), Image.BOX)))
    evaluate(clean, 'Sleeved boosters, different artwork, no distortion')
    evaluate([(sid, photo(img, rng, backgrounds)) for sid, img in sleeved], 'Sleeved boosters + photo distortion')


if '--robust' in sys.argv:
    i = sys.argv.index('--robust')
    robust(int(sys.argv[i + 1]) if len(sys.argv) > i + 1 else 260)
