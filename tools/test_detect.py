"""Локальный поиск карт на фото (web/detect.js) и сверка по картинке без Gemini.

  python3 tools/test_detect.py            — быстрые проверки в Node на нарисованных в JS страницах
  python3 tools/test_detect.py --bench N  — N синтетических фото из картинок каталога (страницы 3×3,
      одиночные карты; поворот, перспектива, рукава, плёнка, блик, размытие, шум, JPEG). Нужны Pillow+numpy
      (tools/.venv, скрипт перезапустится в нём сам), кэш картинок и web/phash.json от tools/build_phash.py.
      Печатает: долю найденных карт, ложные рамки, top1/top5, время детектора и сверки в Node,
      и сравнение с прежним путём «рамка Gemini без выпрямления».
"""
from pathlib import Path
import json, os, random, subprocess, sys, tempfile, time

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'


def node(code, *args):
    r = subprocess.run(['node', '--input-type=module', '-', *args], input=code, text=True, capture_output=True)
    if r.returncode:
        sys.stderr.write(r.stderr)
        raise SystemExit('node завершился с ошибкой')
    return r.stdout


IMPORTS = f'''
const D = await import({json.dumps((WEB / 'detect.js').as_uri())});
const P = await import({json.dumps((WEB / 'phash.js').as_uri())});
const C = await import({json.dumps((WEB / 'core.js').as_uri())});
'''

# ---- 1. Быстрые проверки: страницы рисуются прямо в JS ----
QUICK = IMPORTS + r'''
import assert from 'node:assert/strict';
// Псевдослучайная «карта»: светлая кайма, тёмное окно иллюстрации с узором, текстовые полосы.
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function page(w, h, bg, cards) {
  const g = new Float32Array(w * h).fill(bg);
  for (let i = 0; i < g.length; i++) g[i] += (rnd() - 0.5) * 8;
  for (const c of cards) {
    const { quad } = c, H = P.homography(quad), tone = bg > 128 ? 90 + rnd() * 60 : 150 + rnd() * 80, art = 40 + rnd() * 60, f = 3 + rnd() * 9;
    const [x0, y0, x1, y1] = D.bbox(quad);
    for (let y = Math.floor(y0); y <= y1; y++) for (let x = Math.floor(x0); x <= x1; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      // обратное отображение подбором: точка внутри, если (u,v) в [0,1]
      const uv = inv(quad, x + 0.5, y + 0.5); if (!uv) continue;
      const [u, v] = uv; let val = tone;
      if (u > 0.07 && u < 0.93 && v > 0.1 && v < 0.53) val = art + 60 * Math.sin(u * f * 6) * Math.cos(v * f * 4);
      else if (u > 0.1 && u < 0.6 && ((v > 0.62 && v < 0.645) || (v > 0.74 && v < 0.765))) val = tone - 70;
      g[y * w + x] = val;
    }
  }
  return g;
}
function inv(q, x, y) {
  // Ньютон по гомографии единичного квадрата
  const H = P.homography(q); let u = 0.5, v = 0.5;
  for (let k = 0; k < 8; k++) {
    const [px, py] = H(u, v), [ax, ay] = H(u + 1e-3, v), [bx, by] = H(u, v + 1e-3);
    const j11 = (ax - px) / 1e-3, j12 = (bx - px) / 1e-3, j21 = (ay - py) / 1e-3, j22 = (by - py) / 1e-3, det = j11 * j22 - j12 * j21;
    const ex = x - px, ey = y - py; u += (j22 * ex - j12 * ey) / det; v += (-j21 * ex + j11 * ey) / det;
  }
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [u, v] : null;
}
const rot = (pts, a, cx, cy) => pts.map(([x, y]) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]);
function grid(w, h, cw, gap, ox, oy, angle, skip = []) {
  const ch = cw * 88 / 63, out = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    if (skip.includes(r * 3 + c)) continue;
    const x = ox + c * (cw + gap), y = oy + r * (ch + gap);
    out.push({ quad: rot([[x, y], [x + cw, y], [x + cw, y + ch], [x, y + ch]], angle, w / 2, h / 2) });
  }
  return out;
}
const found = (det, truth, w, h) => truth.filter(t => det.some(d => D.iou(D.bbox(d.quad), D.bbox(t.quad)) > 0.75)).length;

// 3×3 ровно, тёмный фон.
let w = 600, h = 800, truth = grid(w, h, 170, 14, 30, 50, 0);
let det = D.detectCards({ gray: page(w, h, 25, truth), width: w, height: h });
assert.equal(found(det, truth, w, h), 9, '3×3 ровно'); assert.equal(det.length, 9);
// Порядок чтения: первая — левая верхняя.
assert.ok(det[0].box2d[1] < 100 && det[0].box2d[0] < 100, 'порядок чтения');
// Поворот 5°, светлый фон.
truth = grid(w, h, 160, 16, 50, 70, 5 * Math.PI / 180);
det = D.detectCards({ gray: page(w, h, 215, truth), width: w, height: h });
assert.ok(found(det, truth, w, h) >= 8, '3×3 повёрнуто: ' + found(det, truth, w, h)); assert.ok(det.length <= 10);
// Пустой карман: блок 2×2 не принимается за карту.
truth = grid(w, h, 170, 14, 30, 50, 0, [4]);
det = D.detectCards({ gray: page(w, h, 30, truth), width: w, height: h });
assert.ok(found(det, truth, w, h) >= 7, 'с пустым карманом'); assert.ok(det.every(d => D.bbox(d.quad)[2] - D.bbox(d.quad)[0] < 260), 'нет блоков');
// Сам пустой карман картой не считается: достроенная сеткой ячейка без рисунка убирается (dropEmptyPockets).
{
  const hole = grid(w, h, 170, 14, 30, 50, 0).find(c => !truth.some(t => t.quad[0][0] === c.quad[0][0] && t.quad[0][1] === c.quad[0][1]));
  const at = list => list.filter(d => D.iou(D.bbox(d.quad), D.bbox(hole.quad)) > 0.5);
  const raw = D.detectCards({ gray: page(w, h, 30, truth), width: w, height: h }, { pockets: false });
  assert.equal(at(raw).length, 1, 'сетка достраивает пустую ячейку'); assert.ok(at(raw)[0].inferred);
  assert.equal(at(det).length, 0, 'пустой карман убран'); assert.equal(found(det, truth, w, h), found(raw, truth, w, h), 'карты не потеряны');
  // Настоящая карта в достроенной ячейке остаётся: текстура как у соседей.
  const gp = page(w, h, 30, truth), full = page(w, h, 30, [hole]);
  const tex = D.texture({ gray: full, width: w, height: h }, hole.quad), empty = D.texture({ gray: gp, width: w, height: h }, hole.quad);
  const ref = truth.map(t => D.texture({ gray: gp, width: w, height: h }, t.quad)).sort((a, b) => a - b)[truth.length >> 1];
  assert.ok(empty < D.POCKET.ratio * ref && tex >= D.POCKET.ratio * ref, `текстура: пустой ${empty.toFixed(2)}, карта ${tex.toFixed(2)}, медиана ${ref.toFixed(2)}`);
  const kept = D.dropEmptyPockets({ gray: full, width: w, height: h }, [...truth, { ...hole, inferred: true }], f => f.quad);
  assert.equal(kept.length, 9, 'карта в достроенной ячейке не убрана');
}
// Одиночная карта с перспективой.
w = 900; h = 1200; truth = [{ quad: [[220, 260], [690, 300], [720, 950], [190, 920]] }];
det = D.detectCards({ gray: page(w, h, 90, truth), width: w, height: h });
assert.ok(found(det, truth, w, h) === 1 && det.length <= 2, 'одиночная карта');
// Пустое фото — ничего.
assert.equal(D.detectCards({ gray: page(400, 300, 120, []), width: 400, height: 300 }).length, 0);
// Выпрямление: гомография переводит углы.
const H = P.homography([[10, 20], [110, 25], [120, 160], [5, 150]]);
assert.deepEqual(H(1, 1).map(Math.round), [120, 160]); assert.deepEqual(H(0, 1).map(Math.round), [5, 150]);
// Хэш по прямоугольнику равен хэшу по тому же четырёхугольнику после поворота углов? (ориентации)
const g = page(300, 400, 60, [{ quad: [[20, 20], [280, 20], [280, 380], [20, 380]] }]);
const S0 = P.photoSource(g, 300, 400), hs = P.hashesForQuad(S0, [[20, 20], [280, 20], [280, 380], [20, 380]]);
assert.equal(hs.length, P.OFFSETS.length);
assert.equal(P.hashesForQuad(S0, [[20, 20], [280, 20], [280, 380], [20, 380]], { portrait: false }).length, 2 * P.OFFSETS.length);
// Сопоставление рамок Gemini и локальных.
assert.deepEqual(C.matchBoxes([[0, 0, 300, 300], [0, 350, 300, 650]], [[10, 360, 290, 640], [700, 0, 990, 300]]), [[1, 0]]);
assert.ok(Math.abs(C.boxIou([0, 0, 100, 100], [0, 0, 100, 50]) - 0.5) < 1e-9);
console.log('PASS: detectCards 3×3/поворот/пустой карман/одиночная, гомография, matchBoxes');

// ---- Уточнение рамки по краям (refineEdges) ----
{
  const W = 900, Hh = 1200, cq = rot([[230, 220], [690, 220], [690, 220 + 460 * 88 / 63], [230, 220 + 460 * 88 / 63]], 2.3 * Math.PI / 180, W / 2, Hh / 2);
  const gp = page(W, Hh, 70, [{ quad: cq }]), img = { gray: gp, width: W, height: Hh }, wid = 460;
  const err = q => Math.max(...q.map((p, i) => Math.hypot(p[0] - cq[i][0], p[1] - cq[i][1]))) / wid;
  // Рамка детектора с ошибкой 1–1.5% ширины (сдвиг и поворот углов) уточняется до долей процента.
  const off = [[5, -4], [-6, 3], [4, 6], [-3, -5]], rough = cq.map((p, i) => [p[0] + off[i][0], p[1] + off[i][1]]);
  const fine = D.refineEdges(img, rough);
  assert.ok(err(rough) > 0.012 && err(fine) < 0.004, `refineEdges: ${err(rough).toFixed(4)} → ${err(fine).toFixed(4)}`);
  // Без краёв (ровный фон) рамка не меняется; далёкий «край» за maxMove не принимается.
  const flat = { gray: new Float32Array(W * Hh).fill(120), width: W, height: Hh };
  assert.deepEqual(D.refineEdges(flat, rough), rough);
  // Детектор отдаёт уже уточнённую рамку; refine: false — прежнюю.
  const dq = D.detectCards(img)[0].quad, dr = D.detectCards(img, { refine: false })[0].quad;
  assert.ok(err(dq) < 0.004 && err(dq) <= err(dr), `detectCards: ${err(dr).toFixed(4)} → ${err(dq).toFixed(4)}`);
  console.log(`PASS: refineEdges — ошибка угла ${(err(rough) * 100).toFixed(2)}% → ${(err(fine) * 100).toFixed(2)}%, detectCards ${(err(dr) * 100).toFixed(2)}% → ${(err(dq) * 100).toFixed(2)}%, без краёв рамка прежняя`);
}

// ---- Локальные строки и объединение с Gemini ----
C.setSets([['me5', 'Pitch Black', 'Mega Evolution', 'PBL', 84, 129, ''], ['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, ''], ['base1', 'Base', 'Base', '', 102, 102, '']]);
C.setCatalog([['me5-12', 'me5', '12', 'Armarouge'], ['me5-72', 'me5', '72', 'Charcadet'], ['sv3pt5-25', 'sv3pt5', '25', 'Pikachu'],
  ['base1-58', 'base1', '58', 'Pikachu'], ['base1-4', 'base1', '4', 'Charizard']].map(([id, set_id, number, name]) => ({ id, set_id, number, name, dex: '1' })));
const vis = (top, extra = {}) => ({ top, dist: id => (top.find(t => t.id === id) || { d: extra[id] ?? 128 }).d });
// Уверенная картинка → отмечено; без отрыва → выбор, не отмечено; похожая картинка в другом сете → сверить.
let it = C.localItem(vis([{ id: 'me5-12', d: 30 }, { id: 'base1-4', d: 70 }]), [0, 0, 300, 300]);
assert.equal(it.card.id, 'me5-12'); assert.equal(it.checked, true); assert.equal(it.local, true);
it = C.localItem(vis([{ id: 'me5-12', d: 60 }, { id: 'base1-4', d: 64 }]), [0, 0, 300, 300]);
assert.equal(it.checked, false); assert.ok(it.alts.some(c => c.id === 'base1-4'));
it = C.localItem(vis([{ id: 'sv3pt5-25', d: 30 }, { id: 'base1-58', d: 33 }, { id: 'base1-4', d: 90 }]), [0, 0, 300, 300]);
assert.equal(it.checked, false); assert.ok(/других сетах/.test(it.warn));
assert.ok(C.localItem(vis([{ id: 'me5-12', d: 120 }]), [0, 0, 1, 1]).error);
// Объединение: правки пользователя сохраняются; новая карта Gemini дописывается; скрытая локальная рамка оживает.
const a = C.localItem(vis([{ id: 'me5-12', d: 30 }, { id: 'base1-4', d: 80 }]), [0, 0, 330, 330], 0);
const b = C.localItem(vis([{ id: 'sv3pt5-25', d: 40 }, { id: 'base1-4', d: 85 }]), [0, 340, 330, 660], 1);
b.checked = false; b.variant = 'reverse'; b.qty = 2; b.edited = { checked: true, variant: true, qty: true };
const hidden = [C.localItem(vis([{ id: 'me5-12', d: 125 }]), [0, 670, 330, 1000], 2)];
const rows = [
  { set_code: 'PBL', number: '72', name: 'Armarouge', variant: 'holo', confidence: 0.9, box_2d: [5, 10, 320, 320] },  // номер неверный, картинка верная
  { set_code: 'MEW', number: '25', name: 'Pikachu', variant: 'normal', confidence: 0.9, box_2d: [10, 350, 320, 650] },
  { set_code: '', number: '4', printed_total: '102', name: 'Charizard', variant: 'holo', confidence: 0.9, box_2d: [5, 680, 320, 990] },
  { set_code: '', number: '58', printed_total: '102', name: 'Pikachu', variant: 'normal', confidence: 0.9, box_2d: [600, 0, 990, 330] },
];
const merged = C.mergeReview([a, b], hidden, rows, r => r.name === 'Charizard' ? vis([{ id: 'base1-4', d: 35 }]) : null);
assert.equal(merged.length, 4);
assert.equal(merged[0].card.id, 'me5-12'); assert.equal(merged[0].variant, 'holo'); assert.equal(merged[0].checked, true); // текст + картинка
assert.equal(merged[1].card.id, 'sv3pt5-25'); assert.equal(merged[1].checked, false); assert.equal(merged[1].variant, 'reverse'); assert.equal(merged[1].qty, 2);
assert.equal(merged[2].card.id, 'base1-4'); assert.ok(merged[2].match.includes('photo'));
assert.equal(merged[3].card.id, 'base1-58'); assert.equal(merged[3].gemini, true);
// Выбранная вручную карта не заменяется ответом Gemini.
const c = { ...a, card: C.S.byId.get('base1-4'), edited: { card: true }, checked: true };
const m2 = C.mergeReview([c], [], [rows[0]], () => null);
assert.equal(m2[0].card.id, 'base1-4'); assert.ok(m2[0].alts.some(x => x.id === 'me5-12'));
console.log('PASS: localItem, mergeReview (правки сохраняются, новые карты Gemini дописываются)');
'''

# ---- 2. Синтетические фото из картинок каталога ----
def bench_js():
    return IMPORTS + r'''
import fs from 'node:fs';
const pages = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const idx = P.parseIndex(JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));
const out = [];
const rank = (vis, id) => { const d = vis.dist(id); return { d, top: vis.top.slice(0, 5).map(t => t.id), better: vis.top.filter(t => t.d < d).length,
  best: vis.top[0].d, second: vis.top[1].d }; };
for (const p of pages) {
  const raw = fs.readFileSync(p.file), gray = D.grayOf(raw, p.w, p.h, 3), src = P.photoSource(gray, p.w, p.h);
  let t = performance.now();
  const det = D.detectCards({ data: raw, width: p.w, height: p.h, channels: 3 });
  const tDetect = performance.now() - t; t = performance.now();
  const local = P.matchDetections(idx, src, det).map(m => ({ ...m, vis: m.visual, top: m.visual.top.slice(0, 5), orig: m.quad, alts: [] }));
  const tMatch = performance.now() - t;
  // Прежний путь: рамка как у Gemini (ось-ориентированная, ±3%), без выпрямления; и верхняя граница — точные углы.
  const gt = p.cards.map(c => {
    const b = D.bbox(c.quad), bw = b[2] - b[0], bh = b[3] - b[1], j = () => (Math.random() - 0.5) * 0.06;
    const box = [b[0] + j() * bw, b[1] + j() * bh, b[2] + j() * bw, b[3] + j() * bh];
    const old = P.nearest(idx, P.hashesForQuad(src, [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]]));
    const exact = P.nearest(idx, P.hashesForQuad(src, c.quad));
    return { old: rank(old, c.id), exact: rank(exact, c.id) };
  });
  out.push({ tDetect, tMatch, det: local.map(l => ({ box2d: l.box2d, quad: l.quad, orig: l.orig, alts: l.alts, inferred: l.inferred, top: l.top })),
    truthRank: p.cards.map((c, i) => gt[i]),
    localRank: p.cards.map(c => null) });
  // ранги истинной карты для найденных детектором (по лучшему совпадению рамок)
  const last = out[out.length - 1];
  p.cards.forEach((c, i) => {
    const cb = D.bbox(c.quad);
    let bestK = -1, bestV = 0;
    local.forEach((l, k) => { const v = D.iou(D.bbox(l.quad), cb); if (v > bestV) { bestV = v; bestK = k; } });
    last.localRank[i] = bestK >= 0 && bestV >= 0.5 ? { iou: bestV, k: bestK, ...rank(local[bestK].vis, c.id) } : null;
  });
}
console.log(JSON.stringify(out));
'''


def make_page(rng, files, kind, W=1200, H=1600):
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter, ImageEnhance
    cw, ch = 300, 419
    cards = []
    if kind == 'binder':
        gap, margin = rng.randint(10, 26), rng.randint(16, 60)
        bg = rng.choice([(18, 18, 22), (30, 36, 58), (52, 30, 30), (205, 205, 210), (235, 234, 228), (70, 70, 72)])
        pw, ph = 3 * cw + 2 * gap + 2 * margin, 3 * ch + 2 * gap + 2 * margin
        page = Image.new('RGB', (pw, ph), bg)
        d = ImageDraw.Draw(page)
        sleeve = rng.random() < 0.6
        for r in range(3):
            for c in range(3):
                x, y = margin + c * (cw + gap), margin + r * (ch + gap)
                pocket = tuple(min(255, v + 18) for v in bg)
                d.rectangle([x - gap // 3, y - gap // 3, x + cw + gap // 3, y + ch + gap // 3], outline=pocket, width=2)
                if rng.random() < 0.08 or not files:
                    continue
                cid, path = files.pop()
                with Image.open(path) as im:
                    card = im.convert('RGB').resize((cw, ch), Image.LANCZOS)
                if sleeve:  # рукав: чуть больше карты, полупрозрачный светлый край
                    s = 5
                    d.rectangle([x - s, y - s, x + cw + s, y + ch + s], fill=tuple(int(v * 0.7 + 255 * 0.3) for v in bg))
                page.paste(card, (x, y))
                cards.append((cid, [(x, y), (x + cw, y), (x + cw, y + ch), (x, y + ch)]))
        jitter, rot = 0.07, rng.uniform(-6, 6)
        fill = tuple(max(0, v - 10) for v in bg)
        scale = rng.uniform(0.88, 1.0)
    else:
        bg = rng.choice([(120, 90, 60), (40, 40, 45), (210, 210, 205), (90, 110, 130)])
        pw, ph = 1000, 1300
        page = Image.new('RGB', (pw, ph), bg)
        noise = (np.random.default_rng(rng.randint(0, 1 << 30)).normal(0, 10, (ph, pw, 1))).repeat(3, 2)
        page = Image.fromarray(np.clip(np.asarray(page, dtype=np.float32) + noise, 0, 255).astype('uint8'))
        cid, path = files.pop()
        k = rng.uniform(1.3, 1.9)
        w, h = round(cw * k), round(ch * k)
        with Image.open(path) as im:
            card = im.convert('RGB').resize((w, h), Image.LANCZOS)
        x, y = (pw - w) // 2 + rng.randint(-80, 80), (ph - h) // 2 + rng.randint(-80, 80)
        page.paste(card, (x, y))
        cards.append((cid, [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]))
        jitter, rot, fill, scale = 0.06, rng.uniform(-15, 15), bg, rng.uniform(0.95, 1.1)

    # Перспектива: углы страницы → углы на фото с поворотом и смещением.
    import math
    s = min(W / pw, H / ph) * scale
    cx, cy = W / 2 + rng.uniform(-30, 30), H / 2 + rng.uniform(-30, 30)
    a = math.radians(rot)
    src = [(0, 0), (pw, 0), (pw, ph), (0, ph)]
    dst = []
    for (x, y) in src:
        X, Y = (x - pw / 2) * s, (y - ph / 2) * s
        X, Y = X * math.cos(a) - Y * math.sin(a), X * math.sin(a) + Y * math.cos(a)
        dst.append((cx + X + rng.uniform(-jitter, jitter) * pw * s, cy + Y + rng.uniform(-jitter, jitter) * ph * s))

    def solve(fr, to):
        A, B = [], []
        for (x, y), (u, v) in zip(fr, to):
            A += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
            B += [u, v]
        return list(np.linalg.solve(np.array(A, float), np.array(B, float)))

    fwd, back = solve(src, dst), solve(dst, src)
    photo = page.transform((W, H), Image.PERSPECTIVE, back, Image.BICUBIC, fillcolor=fill)

    def apply(p):
        x, y = p
        z = fwd[6] * x + fwd[7] * y + 1
        return [(fwd[0] * x + fwd[1] * y + fwd[2]) / z, (fwd[3] * x + fwd[4] * y + fwd[5]) / z]
    truth = [{'id': cid, 'quad': [apply(p) for p in q]} for cid, q in cards]

    arr = np.asarray(photo, dtype=np.float32)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    if kind == 'binder' or rng.random() < 0.5:  # плёнка/лист: белёсый слой и диагональные полосы
        base = rng.uniform(0.04, 0.16)
        ang, freq = rng.uniform(0, math.pi), rng.uniform(0.002, 0.008)
        stripes = np.clip(np.sin((xx * math.cos(ang) + yy * math.sin(ang)) * freq * 2 * math.pi), 0, 1) ** 4 * rng.uniform(0.05, 0.25)
        alpha = (base + stripes)[..., None]
        arr = arr * (1 - alpha) + 255 * alpha
    if rng.random() < 0.8:  # блик
        gx, gy = rng.uniform(0, W), rng.uniform(0, H)
        rx, ry = rng.uniform(60, 260), rng.uniform(40, 200)
        alpha = (np.exp(-(((xx - gx) / rx) ** 2 + ((yy - gy) / ry) ** 2)) * rng.uniform(0.4, 0.95))[..., None]
        arr = arr * (1 - alpha) + 255 * alpha
    gain = np.array([rng.uniform(0.85, 1.12), rng.uniform(0.9, 1.08), rng.uniform(0.82, 1.12)], np.float32)
    arr = arr * gain * rng.uniform(0.75, 1.15)
    arr += np.random.default_rng(rng.randint(0, 1 << 30)).normal(0, rng.uniform(1, 6), arr.shape)
    photo = Image.fromarray(np.clip(arr, 0, 255).astype('uint8'))
    photo = ImageEnhance.Contrast(photo).enhance(rng.uniform(0.75, 1.15))
    photo = photo.filter(ImageFilter.GaussianBlur(rng.uniform(0, 1.6)))
    import io
    buf = io.BytesIO()
    photo.save(buf, 'JPEG', quality=rng.randint(55, 85))
    photo = Image.open(io.BytesIO(buf.getvalue())).convert('RGB')
    return photo, truth


def bench(n, seed=3):
    import build_phash as bp
    idx = json.loads((WEB / 'phash.json').read_text())
    known = set(idx['ids'])
    cards = dict(bp.card_list())
    pool = [(i, bp.cache_path(u)) for i, u in cards.items() if i in known and bp.cache_path(u).exists()]
    rng = random.Random(seed)
    rng.shuffle(pool)
    kinds = ['binder' if i % 4 else 'single' for i in range(n)]
    results, truths = [], []
    with tempfile.TemporaryDirectory() as tmp:
        for start in range(0, n, 10):
            pages = []
            for i in range(start, min(n, start + 10)):
                files = [pool.pop() for _ in range(9 if kinds[i] == 'binder' else 1)]
                photo, truth = make_page(rng, files, kinds[i])
                f = Path(tmp) / f'p{i}.rgb'
                f.write_bytes(photo.tobytes())
                if os.environ.get('KEEP_PAGES'):
                    photo.save(Path(os.environ['KEEP_PAGES']) / f'p{i}.jpg', quality=85)
                pages.append({'file': str(f), 'w': photo.width, 'h': photo.height, 'cards': truth, 'kind': kinds[i]})
            lst = Path(tmp) / 'pages.json'
            lst.write_text(json.dumps(pages))
            results += json.loads(node(bench_js(), str(lst), str(WEB / 'phash.json')))
            truths += pages
            if os.environ.get('KEEP_PAGES'):
                Path(os.environ['KEEP_PAGES'], 'results.json').write_text(json.dumps([{'truth': p['cards'], 'det': r['det']} for p, r in zip(truths, results)]))
            for p in pages:
                Path(p['file']).unlink()

    def stats(kind):
        sel = [(p, r) for p, r in zip(truths, results) if kind in (None, p['kind'])]
        total = sum(len(p['cards']) for p, _ in sel)
        found = sum(1 for _, r in sel for x in r['localRank'] if x)
        dets = sum(len(r['det']) for _, r in sel)
        loc = [x for _, r in sel for x in r['localRank'] if x]
        old = [t['old'] for _, r in sel for t in r['truthRank']]
        exact = [t['exact'] for _, r in sel for t in r['truthRank']]
        top1 = lambda xs: sum(1 for x in xs if x['better'] == 0)  # noqa: E731
        # Перепечатка с той же иллюстрацией (другой сет): истинная карта не дальше лучшей на 2 бита.
        art1 = lambda xs: sum(1 for x in xs if x['d'] <= x['best'] + 2)  # noqa: E731
        top5 = lambda xs: sum(1 for x in xs if x['better'] < 5)  # noqa: E731
        # «Уверенно»: первая карта оторвалась от второй на ≥12 бит (как VIS.margin, без учёта имён — строже).
        conf = [x for x in loc if x['second'] - x['best'] >= 12]
        conf_ok = sum(1 for x in conf if x['better'] == 0)
        td = sorted(r['tDetect'] for _, r in sel)
        tm = sorted(r['tMatch'] for _, r in sel)
        q = lambda xs, p: xs[min(len(xs) - 1, int(p * len(xs)))]  # noqa: E731
        name = kind or 'все'
        print(f'[{name}] фото: {len(sel)}, карт: {total}')
        print(f'  детектор: найдено {found}/{total} = {found / total:.1%}, лишних рамок {dets - found}')
        print(f'  локально (детектор + выпрямление): top1 {top1(loc)}/{total} = {top1(loc) / total:.1%} от всех карт, '
              f'{top1(loc) / max(1, len(loc)):.1%} от найденных; top5 {top5(loc) / total:.1%}; '
              f'верная иллюстрация (с перепечатками) {art1(loc) / total:.1%}')
        print(f'    уверенных (отрыв ≥12): {len(conf)} = {len(conf) / total:.1%}, из них верных {conf_ok}/{len(conf)}')
        print(f'  прежний путь (рамка Gemini ±3%, без выпрямления): top1 {top1(old) / total:.1%}, top5 {top5(old) / total:.1%}, '
              f'верная иллюстрация {art1(old) / total:.1%}')
        print(f'  точные углы + выпрямление (потолок хэша): top1 {top1(exact) / total:.1%}, top5 {top5(exact) / total:.1%}, '
              f'верная иллюстрация {art1(exact) / total:.1%}')
        print(f'  время Node, мс на фото: детектор медиана {q(td, .5):.0f} / 90% {q(td, .9):.0f}; '
              f'хэши+поиск медиана {q(tm, .5):.0f} / 90% {q(tm, .9):.0f}')
    stats(None)
    stats('binder')
    stats('single')


# ---- 3. Браузер: экран «Фото» без сети/ключа на снимке страницы из картинок каталога ----
CHROME = os.environ.get('CHROME', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import launch_chrome, stop_chrome  # noqa: E402
CACHE = Path(os.environ.get('POKEDEX_IMAGE_CACHE', Path.home() / '.cache/pokemon-collection'))

SEED = r'''<!doctype html><meta charset="utf-8"><script type="module">
const core = await import('./core.js');
await core.idb.putMany('catalog', CARDS);
await core.setMeta('sets', [['test', 'Test', 'Test', 'TST', 9, 9, '']]);
if (GEMINI) await core.setMeta('geminiKey', 'test-key');
if (FLAGS) localStorage.setItem('recog', FLAGS);  // js — без ускорения (web/phash.js recogFlag); пусто — по умолчанию
location.href = '/index.html';
</script>'''

PROBE = r'''<script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
const errors = [];
addEventListener('error', e => errors.push('ERR ' + e.message + ' @' + e.filename + ':' + e.lineno));
addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
const $ = s => document.querySelector(s), sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = f(); if (v) return v; await sleep(50); } return null; };
try {
  await until(() => $('#binderPresets'));
  $('[data-tab="scan"]').click();
  (await until(() => $('[data-mode="photo"]'))).click();
  const cam = await until(() => $('#cam'));
  const imgs = await Promise.all(FILES.map(f => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = f; })));
  // Страница биндера: тёмный лист, 3×3 с зазорами, поворот 3°, слабая плёнка.
  const c = document.createElement('canvas'); c.width = 1200; c.height = 1600;
  const g = c.getContext('2d'); g.fillStyle = '#1c1d22'; g.fillRect(0, 0, 1200, 1600);
  g.translate(600, 800); g.rotate(3 * Math.PI / 180); g.translate(-600, -800);
  const cw = 330, ch = Math.round(cw * 88 / 63), gap = 24, x0 = (1200 - 3 * cw - 2 * gap) / 2, y0 = (1600 - 3 * ch - 2 * gap) / 2;
  imgs.forEach((im, k) => g.drawImage(im, x0 + (k % 3) * (cw + gap), y0 + Math.floor(k / 3) * (ch + gap), cw, ch));
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, 0, 1200, 1600);
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.85));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'page.jpg', { type: 'image/jpeg' }));
  // Подставной Gemini: ответ через 1.5 с; первые три карты, плюс одна вне сетки (её локальный разбор не видел).
  let geminiCalls = 0;
  if (GEMINI) {
    const real = window.fetch;
    window.fetch = async (url, opt) => {
      if (!String(url).includes('generativelanguage')) return real(url, opt);
      geminiCalls++;
      await sleep(1500);
      const box = k => { const x = x0 + (k % 3) * (cw + gap), y = y0 + Math.floor(k / 3) * (ch + gap);
        return [Math.round(y / 1.6), Math.round(x / 1.2), Math.round((y + ch) / 1.6), Math.round((x + cw) / 1.2)]; };
      const cards = [0, 1, 2].map(k => ({ set_code: 'TST', number: String(k + 1), name: NAMES[k], variant: 'holo', confidence: 0.95, box_2d: box(k) }))
        .concat([{ set_code: 'TST', number: '9', name: NAMES[8], variant: 'normal', confidence: 0.9, box_2d: [0, 0, 20, 20] }]);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ cards }) }] } }] }), { status: 200 });
    };
  }
  const t0 = performance.now();
  cam.files = dt.files; cam.dispatchEvent(new Event('change'));
  const status = await until(() => /На телефоне/.test($('#rvStatus')?.textContent || '') && $('#rvStatus').textContent);
  const ms = performance.now() - t0;
  const read = () => [...document.querySelectorAll('.rv[data-i]')].map(r => ({ name: r.querySelector('.rv-name')?.textContent,
    checked: r.querySelector('.rvChk').checked, qty: r.querySelector('.rvQty').value, variant: r.querySelector('.rvVar').value }));
  const rows = read();
  let after = null, final = '', upload = null, wrongRow = null;
  if (GEMINI) {
    // Правки до ответа Gemini: снять отметку со 2-й строки, количество 3 у 1-й.
    const rv = [...document.querySelectorAll('.rv[data-i]')];
    rv[1].querySelector('.rvChk').click();
    const q = rv[0].querySelector('.rvQty'); q.value = '3'; q.dispatchEvent(new Event('change'));
    final = await until(() => /Gemini: сверено/.test($('#rvStatus')?.textContent || '') && $('#rvStatus').textContent, 15000);
    after = read();
    // «Добавить отмеченные» → фото и разметка в обучающий набор (подставной /api/photo, токен задан).
    const core = await import('/core.js'); await core.setMeta('token', 'test-token');
    const real2 = window.fetch;
    window.fetch = async (url, opt) => {
      if (!String(url).endsWith('/api/photo')) return real2(url, opt);
      const f = opt.body;
      // The token goes in the Authorization header (the Worker checks it before parsing the body), not in the body.
      upload = { token: f.get('token') === null ? (opt.headers?.authorization || '').replace(/^Bearer /, '') : 'in-body', photo: f.get('photo').size, type: f.get('photo').type, meta: JSON.parse(f.get('meta')) };
      return new Response('{"ok":true}', { status: 200 });
    };
    // «Не та карта» на 3-й строке: снимает отметку, попадает в разметку; затем «Добавить отмеченные».
    document.querySelectorAll('.rv[data-i]')[2].querySelector('.rvWrong').click();
    wrongRow = { checked: document.querySelectorAll('.rv[data-i]')[2].querySelector('.rvChk').checked,
      cls: document.querySelectorAll('.rv[data-i]')[2].className };
    $('#rvAdd').click();
    await until(() => upload, 5000);
  }
  rep('RESULT ' + JSON.stringify({ ms, status, rows, after, final, geminiCalls, upload, wrongRow, errors }));
} catch (e) { rep('RESULT ' + JSON.stringify({ errors: errors.concat(String(e.stack || e)) })); }
</script>'''


def chrome_photo(gemini=False, flags='js'):
    if not Path(CHROME).exists():
        print('SKIP: браузерная проверка фото — нет Chrome')
        return
    listing = CACHE / 'cards.json'
    if not listing.exists() or not (WEB / 'phash.json').exists():
        print('SKIP: браузерная проверка фото — нет кэша картинок (make phash)')
        return
    import hashlib, http.server, shutil, threading
    known = set(json.loads((WEB / 'phash.json').read_text())['ids'])
    path = lambda u: CACHE / 'img' / (hashlib.sha1(u.encode()).hexdigest() + Path(u.split('?')[0]).suffix)  # noqa: E731 — как build_phash.cache_path
    pool = [(i, path(u)) for i, u in json.loads(listing.read_text()) if i in known and path(u).suffix in ('.png', '.jpg') and path(u).exists()]
    if len(pool) < 9:
        print('SKIP: браузерная проверка фото — мало картинок в кэше')
        return
    pick = random.Random(11).sample(pool, 9)
    with tempfile.TemporaryDirectory(prefix='pokedex-photo-') as tmp:
        tmp = Path(tmp)
        shutil.copytree(WEB, tmp, dirs_exist_ok=True)
        (tmp / 'sw.js').write_text('')
        files = []
        for k, (cid, p) in enumerate(pick):
            shutil.copy(p, tmp / f'img{k}{p.suffix}')
            files.append(f'/img{k}{p.suffix}')
        cards = [{'id': cid, 'set_id': 'test', 'number': str(k + 1), 'name': cid, 'dex': '1', 'image': files[k]} for k, (cid, _) in enumerate(pick)]
        (tmp / 'seed.html').write_text(SEED.replace('CARDS', json.dumps(cards)).replace('GEMINI', json.dumps(gemini)).replace('FLAGS', json.dumps(flags)))
        html = (tmp / 'index.html').read_text()
        probe = PROBE.replace('FILES', json.dumps(files)).replace('GEMINI', json.dumps(gemini)).replace('NAMES', json.dumps([c for c, _ in pick]))
        (tmp / 'index.html').write_text(html.replace('</body>', probe + '</body>'))
        results = []

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(tmp), **k)

            def do_POST(self):
                results.append(self.rfile.read(int(self.headers['Content-Length'])).decode())
                self.send_response(200)
                self.end_headers()

            def log_message(self, *a):
                pass
        from test_upgrade import BrowserHTTPServer
        srv = BrowserHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                 f'--user-data-dir={tmp / "profile"}', f'http://127.0.0.1:{srv.server_address[1]}/seed.html'])
        try:
            end = time.time() + 60
            while time.time() < end and not results:
                time.sleep(0.3)
        finally:
            stop_chrome(proc)
            srv.shutdown()
    assert results, 'браузер не ответил'
    r = json.loads(results[0][len('RESULT '):])
    assert not r.get('errors'), r['errors']
    names = [x['name'] for x in r['rows']]
    hit = sum(1 for cid, _ in pick if cid in names)
    assert names[:3] == [c for c, _ in pick[:3]], f'порядок чтения нарушен: {names}'
    assert hit >= 7, f'в браузере опознано {hit} из 9: {names}'
    via = ' (по умолчанию: Web Worker + WASM SIMD)' if not flags else '' if flags == 'js' else f' (?recog={flags})'
    if not gemini:
        assert 'без ключа Gemini' in r['status'], r['status']
        print(f'PASS: Chrome{via}, экран «Фото» без ключа Gemini: опознано {hit}/9 '
              f'(отмечено {sum(x["checked"] for x in r["rows"])}), от выбора файла до результата {r["ms"]:.0f} мс; «{r["status"]}»')
        return
    a = r['after']
    assert r['geminiCalls'] == 1 and 'Gemini' in r['status'], r
    assert a, f'ответ Gemini не объединён: {r["final"]!r}'
    assert len(a) == len(r['rows']) + 1, f'карта Gemini вне сетки не добавлена: {len(r["rows"])} → {len(a)}'
    assert [x['name'] for x in a[:len(r['rows'])]] == names, 'строки переставлены или заменены'
    assert a[1]['checked'] is False and a[0]['qty'] == '3', f'правки пользователя сброшены: {a[:2]}'
    assert a[0]['variant'] == 'holo' and a[2]['variant'] == 'holo', f'вариант из Gemini не применён: {a}'
    u = r['upload']
    assert u and u['token'] == 'test-token' and u['type'] == 'image/jpeg' and u['photo'] > 10000, f'фото не отправлено: {u}'
    m = u['meta']
    assert m['kind'] == 'cards' and len(m['items']) == len(a) and len(m['gemini_rows']) == 4, m
    assert m['items'][1]['checked'] is False and m['items'][0]['qty'] == 3 and m['items'][0]['edited'].get('qty'), m['items'][:2]
    assert m['items'][0]['local'] and m['items'][0]['gemini'] and m['items'][0]['box'], m['items'][0]
    assert m['outcome'] == 'added', m['outcome']
    assert r['wrongRow'] == {'checked': False, 'cls': 'rv wrong'}, r['wrongRow']
    assert m['items'][2]['wrong'] is True and m['items'][2]['checked'] is False, m['items'][2]
    assert not any(x.get('wrong') for i, x in enumerate(m['items']) if i != 2)
    print(f'PASS: Chrome{via}, «Добавить отмеченные» отправляет фото ({u["photo"] // 1024} КБ) и разметку {len(m["items"])} строк в обучающий набор')
    print(f'PASS: Chrome{via}, локально {len(r["rows"])} строк сразу, затем Gemini: +1 строка, правки (отметка, количество) сохранены, '
          f'вариант holo из ответа; «{r["final"]}»')


if __name__ == '__main__':
    if '--bench' in sys.argv:
        try:
            import PIL, numpy  # noqa: F401,E401
        except ImportError:
            venv = ROOT / 'tools/.venv/bin/python'
            if not venv.exists():
                raise SystemExit('Pillow and numpy are needed: python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt')
            os.execv(str(venv), [str(venv), *sys.argv])
        sys.path.insert(0, str(ROOT / 'tools'))
        i = sys.argv.index('--bench')
        n = int(sys.argv[i + 1]) if len(sys.argv) > i + 1 and sys.argv[i + 1].isdigit() else 40
        t = time.time()
        bench(n)
        print(f'всего {time.time() - t:.0f} с')
    else:
        print(node(QUICK).strip())
        chrome_photo()
        chrome_photo(gemini=True)
        # Тот же экран по умолчанию: разбор в воркере, поиск на WASM SIMD, рамки Gemini через воркер.
        chrome_photo(flags='')
        chrome_photo(gemini=True, flags='')
