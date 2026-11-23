// Перцептивный хэш иллюстрации карты: сравнение фото с картинками каталога без чтения мелкого номера.
// Индекс phash.json строит tools/build_phash.py тем же алгоритмом (проверка: tools/test_phash.py).
// Хэш: окно иллюстрации → 136×128 → яркость → средние блоков 8×8 (17×16) → сравнение соседей = 256 бит.

export const ART = [0.08, 0.11, 0.92, 0.52];
export const MID = [136, 128];
export const GRID = [17, 16];
const WORDS = 8; // 256 бит = 8 × uint32

export function dhashGray(gray, w = MID[0], h = MID[1]) {
  const [gw, gh] = GRID, bw = Math.floor(w / gw), bh = Math.floor(h / gh);
  const cells = new Float64Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let s = 0;
    for (let y = gy * bh; y < gy * bh + bh; y++) { const row = y * w; for (let x = gx * bw; x < gx * bw + bw; x++) s += gray[row + x]; }
    cells[gy * gw + gx] = s / (bw * bh);
  }
  const bits = new Uint8Array(32);
  let k = 0;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw - 1; gx++, k++) {
    if (cells[gy * gw + gx] > cells[gy * gw + gx + 1]) bits[k >> 3] |= 1 << (k & 7);
  }
  return bits;
}

const popcount = v => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
const words = bytes => new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + 32));
export function hamming(a, b) { const x = words(a), y = words(b); let d = 0; for (let i = 0; i < WORDS; i++) d += popcount(x[i] ^ y[i]); return d; }

/** Индекс из JSON {ids, h: base64}. */
export function parseIndex(json) {
  const raw = Uint8Array.from(atob(json.h), ch => ch.charCodeAt(0));
  const pos = new Map(json.ids.map((id, i) => [id, i]));
  return { ids: json.ids, words: new Uint32Array(raw.buffer), pos };
}

let indexP = null;
/** Загружается только при распознавании фото; service worker кэширует файл как часть оболочки. */
export function loadIndex(url = 'phash.json') {
  if (!indexP) indexP = fetch(url).then(r => { if (!r.ok) throw Error('нет индекса картинок'); return r.json(); }).then(parseIndex)
    .catch(err => { indexP = null; throw err; });
  return indexP;
}

/**
 * hashes — несколько хэшей одной карты (сдвиги рамки); расстояние до карты — минимум по ним.
 * Возвращает { top: [{id, d}], dist(id) }.
 */
export function nearest(index, hashes, k = 12) {
  const qs = hashes.map(words), n = index.ids.length, best = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    let m = 256;
    for (const q of qs) {
      let d = 0;
      for (let w = 0; w < WORDS; w++) d += popcount(q[w] ^ index.words[i * WORDS + w]);
      if (d < m) m = d;
    }
    best[i] = m;
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => best[a] - best[b]).slice(0, k);
  return { top: order.map(i => ({ id: index.ids[i], d: best[i] })), dist: id => index.pos.has(id) ? best[index.pos.get(id)] : 256 };
}

// ---------- Браузер: вырезка карты из фото ----------

function grayOf(source, sx, sy, sw, sh) {
  const c = document.createElement('canvas');
  [c.width, c.height] = MID;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(source, sx, sy, sw, sh, 0, 0, MID[0], MID[1]);
  const px = g.getImageData(0, 0, MID[0], MID[1]).data, gray = new Float64Array(MID[0] * MID[1]);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) gray[j] = (299 * px[i] + 587 * px[i + 1] + 114 * px[i + 2]) / 1000;
  return gray;
}

/** Рамка Gemini box_2d [ymin, xmin, ymax, xmax] в долях 0..1000 → хэши окна иллюстрации со сдвигами ±3%. */
export function hashesForBox(bitmap, box) {
  if (!Array.isArray(box) || box.length !== 4) return [];
  const [y0, x0, y1, x1] = box.map(v => Number(v) / 1000);
  const W = bitmap.width, H = bitmap.height, cw = (x1 - x0) * W, ch = (y1 - y0) * H;
  if (!(cw > 20 && ch > 20)) return [];
  const out = [];
  for (const [dx, dy, s] of [[0, 0, 1], [-0.03, 0, 1], [0.03, 0, 1], [0, -0.03, 1], [0, 0.03, 1], [0, 0, 0.94], [0, 0, 1.06]]) {
    const w = cw * s, h = ch * s, bx = x0 * W + (cw - w) / 2 + dx * cw, by = y0 * H + (ch - h) / 2 + dy * ch;
    const sx = Math.max(0, bx + ART[0] * w), sy = Math.max(0, by + ART[1] * h);
    const sw = Math.min(W, bx + ART[2] * w) - sx, sh = Math.min(H, by + ART[3] * h) - sy;
    if (sw < 8 || sh < 8) continue;
    out.push(dhashGray(grayOf(bitmap, sx, sy, sw, sh)));
  }
  return out;
}
