// Перцептивный хэш иллюстрации карты: сравнение фото с картинками каталога без чтения мелкого номера.
// Индекс phash.json строит tools/build_phash.py тем же алгоритмом (проверка: tools/test_phash.py).
// Хэш: окно иллюстрации → 136×128 → яркость → средние блоков 8×8 (17×16) → сравнение соседей = 256 бит.

import { t } from './i18n.js';
import { parseEmbed, embedQuad, embedDistances, b64bytes } from './embed.js';
import { parseStrip, stripDistances, refineByNumber } from './numstrip.js';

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
  const raw = b64bytes(json.h);
  const pos = new Map(json.ids.map((id, i) => [id, i]));
  return { ids: json.ids, words: new Uint32Array(raw.buffer), pos };
}

/**
 * Ускорение распознавания (включено по умолчанию, результат тот же — меняется только скорость): simd — поиск по индексам
 * на WASM SIMD (web/simd.js), worker — разбор фото в Web Worker (web/recog-worker.js). Где браузер не умеет, сам уходит
 * на прежний путь (JS, главный поток). Для отладки: ?recog=js — без обоих, ?recog=simd или ?recog=worker — только один
 * (запоминается на устройстве), ?recog=default — снова по умолчанию.
 */
export const RECOG_DEFAULT = 'simd,worker';
let forcedFlags = null;
/** Флаги, заданные явно (воркер получает их сообщением от главного потока). */
export const setRecogFlags = v => { forcedFlags = v; };
export function recogFlag(name) {
  if (forcedFlags !== null) return forcedFlags.split(',').includes(name);
  let v = null;
  try {
    const q = new URLSearchParams(globalThis.location?.search || '').get('recog');
    if (q !== null) {
      if (q === 'default' || q === '') localStorage.removeItem('recog'); else localStorage.setItem('recog', q);
    }
    v = localStorage.getItem('recog');
  } catch { /* нет localStorage (воркер без флагов, приватный режим) — по умолчанию */ }
  if (v === null || v === '' || v === 'default') v = RECOG_DEFAULT;
  if (v === 'js' || v === 'off') v = '';
  return v.split(',').includes(name);
}
/** Включённые флаги — для передачи в воркер. */
export const recogFlags = () => ['simd', 'worker'].filter(recogFlag).join(',');

let indexP = null;
/**
 * Загружается только при распознавании фото; service worker кэширует файлы как часть оболочки.
 * embed.json (цветовой дескриптор, web/embed.js) необязателен: без него — только dHash, как раньше.
 */
export function loadIndex(url = 'phash.json', embedUrl = 'embed.json', stripUrl = 'strip.json') {
  if (!indexP) {
    const opt = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
    const emb = opt(embedUrl), strip = opt(stripUrl);
    indexP = fetch(url).then(r => { if (!r.ok) throw Error(t('photo.noIndex')); return r.json(); })
      .then(async j => withStrip(withEmbed(parseIndex(j), await emb), await strip))
      .catch(err => { indexP = null; throw err; });
  }
  return indexP.then(withSimd);
}

/**
 * WASM SIMD по флагу simd: подключается при первой загрузке с флагом; с ?recog=js — снимается (и возвращается обратно).
 * Без WASM SIMD (старый Safari/WebView, CSP, ошибка компиляции) attachSimd вернёт false — остаётся JS.
 */
async function withSimd(index) {
  const want = recogFlag('simd');
  if (!want) {
    if (index.fast) { index.parked = [index.fast, index.emb?.fast]; delete index.fast; if (index.emb) delete index.emb.fast; }
    return index;
  }
  if (index.parked) {
    [index.fast] = index.parked;
    if (index.emb && index.parked[1]) index.emb.fast = index.parked[1];
    delete index.parked;
  }
  if (!index.fast && !index.simdTried) {
    index.simdTried = true;
    await import('./simd.js').then(m => m.attachSimd(index)).catch(() => false);
  }
  return index;
}

/** Подключить индекс дескриптора: только если список карт совпадает с phash.json (собраны вместе). */
export function withEmbed(index, json) {
  if (json && json.ids?.length === index.ids.length && json.ids.every((id, i) => id === index.ids[i])) index.emb = parseEmbed(json);
  return index;
}

// Иллюстрации каталога ближе SAME_ART бит dHash — одна картинка (перепечатка); как MAXD в tools/build_strip.py.
export const SAME_ART = 40;
export function catalogDistance(index, a, b) {
  const i = index.pos.get(a), j = index.pos.get(b);
  if (i === undefined || j === undefined) return 256;
  let d = 0;
  for (let w = 0; w < WORDS; w++) d += popcount(index.words[i * WORDS + w] ^ index.words[j * WORDS + w]);
  return d;
}

/** Подключить индекс полосы номера (numstrip.js, необязателен): карты, которых нет в phash.json, не учитываются. */
export function withStrip(index, json) {
  if (json?.ids?.length && json.grid) index.strip = parseStrip(json);
  return index;
}

// Доля цветового дескриптора в итоговом расстоянии (подобрана на валидации, tools/recog_bench.py --part val).
export const EMB_WEIGHT = 0.7;

/**
 * hashes — несколько хэшей одной карты (сдвиги рамки); расстояние до карты — минимум по ним.
 * Возвращает { top: [{id, d}], dist(id) }.
 */
export function nearest(index, hashes, k = 12, emb = null) {
  const n = index.ids.length, best = hashDistances(index, hashes);
  const wE = emb ? (index.emb.weight ?? EMB_WEIGHT) : 0;
  if (wE) for (let i = 0; i < n; i++) best[i] = Math.round((1 - wE) * best[i] + wE * emb[i]);
  const order = topK(best, k);
  // all — расстояния до всех карт (для передачи из Web Worker, web/recog.js); dist читает его же.
  return { top: order.map(i => ({ id: index.ids[i], d: best[i] })), dist: id => index.pos.has(id) ? best[index.pos.get(id)] : 256, has: id => index.pos.has(id), all: best };
}

/** Расстояние dHash до каждой карты индекса — минимум по хэшам hashes (Uint16Array по порядку index.ids). */
export function hashDistances(index, hashes) {
  const n = index.ids.length, best = new Uint16Array(n);
  if (index.fast?.scan(index, hashes, best)) return best;
  const qs = hashes.map(words), iw = index.words;
  best.fill(256);
  for (const q of qs) {
    const [q0, q1, q2, q3, q4, q5, q6, q7] = q;
    for (let i = 0, o = 0; i < n; i++, o += 8) {
      const d = popcount(q0 ^ iw[o]) + popcount(q1 ^ iw[o + 1]) + popcount(q2 ^ iw[o + 2]) + popcount(q3 ^ iw[o + 3])
        + popcount(q4 ^ iw[o + 4]) + popcount(q5 ^ iw[o + 5]) + popcount(q6 ^ iw[o + 6]) + popcount(q7 ^ iw[o + 7]);
      if (d < best[i]) best[i] = d;
    }
  }
  return best;
}

/**
 * Индексы k наименьших целых расстояний 0..256 по возрастанию, при равенстве — по порядку индекса
 * (ровно то же, что устойчивая сортировка всех и slice(0, k)), за O(n) подсчётом.
 */
export function topK(d, k) {
  const n = d.length, cnt = new Uint32Array(258);
  for (let i = 0; i < n; i++) cnt[Math.min(d[i], 257)]++;
  let lim = 0, acc = 0;
  while (lim < 257 && acc + cnt[lim] < k) acc += cnt[lim++];
  const below = Array.from({ length: lim }, () => []), eq = [], room = k - acc;
  for (let i = 0; i < n; i++) { const v = d[i]; if (v < lim) below[v].push(i); else if (v === lim && eq.length < room) eq.push(i); }
  return below.flat().concat(eq);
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

/**
 * Ближайшие карты для карты на фото по четырёхугольнику: dHash иллюстрации и, если есть embed.json и пиксели
 * фото (src.img), цветовой дескриптор всей карты. Расстояние — в шкале dHash (0..256), пороги VIS в core.js те же.
 */
export function visualForQuad(index, src, quad, k = 12) {
  const hashes = hashesForQuad(src, quad), plain = nearest(index, hashes, k);
  const v = !index.emb || !src.img || hashConfident(plain) ? plain
    : nearest(index, hashes, k, embedDistances(index.emb, embedQuad(index.emb, src.img, quad, src.levels3 ||= new Map())));
  // Ничья по картинке между перепечатками одной иллюстрации — решает полоса номера (strip.json).
  return index.strip && src.img ? refineByNumber(index.strip, v, ids => stripDistances(index.strip, src.img, quad, ids, src.levels3 ||= new Map()),
    undefined, (a, b) => catalogDistance(index, a, b) <= SAME_ART) : v;
}

// Уверенный ответ dHash (те же пороги, что VIS.maxBest и VIS.margin в core.js): дескриптор его не перебивает —
// на валидации такие ответы верны в 99.9% случаев, а дескриптор на реальных фото иногда тянет к похожей по цвету карте.
export const hashConfident = v => v.top.length > 1 && v.top[0].d <= 90 && v.top[1].d - v.top[0].d >= 12;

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


// ---------- Без canvas: выпрямление перспективы по четырёхугольнику (работает и в Node) ----------

/** Коэффициенты гомографии единичного квадрата в четырёхугольник TL, TR, BR, BL (Heckbert): [a, b, x0, d, e, y0, g, h]. */
export function homographyCoef(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den; h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}

/** Гомография единичного квадрата в четырёхугольник TL, TR, BR, BL (Heckbert). */
export function homography(q) {
  const [a, b, x0, d, e, y0, g, h] = homographyCoef(q);
  return (u, v) => { const z = g * u + h * v + 1; return [(a * u + b * v + x0) / z, (d * u + e * v + y0) / z]; };
}

/**
 * Источник пикселей для хэшей: яркость фото и пирамида уменьшенных вдвое копий, чтобы выпрямление
 * брало уровень, близкий к размеру канонической карты, и не давало муара. Живёт только в памяти.
 */
export function photoSource(gray, w, h, img = null) {
  const levels = [{ g: gray, w, h, s: 1 }];
  while (Math.min(levels[levels.length - 1].w, levels[levels.length - 1].h) > 300) {
    const p = levels[levels.length - 1], W = p.w >> 1, H = p.h >> 1, g = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = 2 * y * p.w + 2 * x;
      g[y * W + x] = (p.g[i] + p.g[i + 1] + p.g[i + p.w] + p.g[i + p.w + 1]) / 4;
    }
    levels.push({ g, w: W, h: H, s: p.s * 2 });
  }
  return { levels, w, h, img };
}

/**
 * dHash окна иллюстрации карты по четырёхугольнику quad (TL, TR, BR, BL) прямо из фото: каждый пиксель
 * MID берётся через гомографию из уровня пирамиды, где окно примерно в размер MID (без муара).
 * dx, dy, s — сдвиг и масштаб рамки карты (доли её размера), как в hashesForBox.
 */
export function artHashQuad(src, quad, dx = 0, dy = 0, s = 1) {
  const [MW, MH] = MID, side = Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]) * (ART[2] - ART[0]) * s / MW;
  let L = src.levels[0];
  for (const l of src.levels) if (side / l.s >= 0.9) L = l;
  const [a, b, x0, d, e, y0, g, h] = homographyCoef(quad.map(([x, y]) => [(x + 0.5) / L.s - 0.5, (y + 0.5) / L.s - 0.5]));
  const u0 = 0.5 - s / 2 + dx + ART[0] * s, v0 = 0.5 - s / 2 + dy + ART[1] * s, du = (ART[2] - ART[0]) * s / MW, dv = (ART[3] - ART[1]) * s / MH;
  const gray = new Float64Array(MW * MH), G = L.g, w = L.w, xm = L.w - 1.001, ym = L.h - 1.001;
  // То же, что homography + bilinear, без промежуточных массивов (результат бит в бит прежний).
  for (let y = 0, j = 0; y < MH; y++) {
    const v = v0 + (y + 0.5) * dv;
    for (let x = 0; x < MW; x++, j++) {
      const u = u0 + (x + 0.5) * du, z = g * u + h * v + 1;
      let px = (a * u + b * v + x0) / z, py = (d * u + e * v + y0) / z;
      px = Math.max(0, Math.min(xm, px)); py = Math.max(0, Math.min(ym, py));
      const xi = px | 0, yi = py | 0, fx = px - xi, fy = py - yi, i = yi * w + xi;
      gray[j] = (G[i] * (1 - fx) + G[i + 1] * fx) * (1 - fy) + (G[i + w] * (1 - fx) + G[i + w + 1] * fx) * fy;
    }
  }
  return dhashGray(gray);
}

// Сдвиги и масштабы окна: рамка карты известна с точностью ±3%, а внешний край рукава/каймы — ±6%.
export const OFFSETS = [[0, 0, 1], [-0.03, 0, 1], [0.03, 0, 1], [0, -0.03, 1], [0, 0.03, 1], [0, 0, 0.94], [0, 0, 1.06]];

/** Хэши карты по четырёхугольнику; для лежащей боком карты — обе ориентации. */
export function hashesForQuad(src, quad, { portrait = true, offsets = OFFSETS } = {}) {
  const variants = portrait ? [quad] : [[quad[1], quad[2], quad[3], quad[0]], [quad[3], quad[0], quad[1], quad[2]]];
  const out = [];
  for (const q of variants) for (const [dx, dy, s] of offsets) out.push(artHashQuad(src, q, dx, dy, s));
  return out;
}

/** Минимальное расстояние до индекса (без сортировки) — для быстрого выбора рамки. */
export function bestDistance(index, hashes) {
  if (index.fast) { const d = hashDistances(index, hashes); let m = 256; for (let i = 0; i < d.length; i++) if (d[i] < m) m = d[i]; return m; }
  const qs = hashes.map(words), n = index.ids.length, iw = index.words;
  let m = 256;
  for (const q of qs) {
    const [q0, q1, q2, q3, q4, q5, q6, q7] = q;
    for (let i = 0, o = 0; i < n; i++, o += 8) {
      let d = popcount(q0 ^ iw[o]) + popcount(q1 ^ iw[o + 1]) + popcount(q2 ^ iw[o + 2]) + popcount(q3 ^ iw[o + 3]);
      if (d >= m) continue;
      d += popcount(q4 ^ iw[o + 4]) + popcount(q5 ^ iw[o + 5]) + popcount(q6 ^ iw[o + 6]) + popcount(q7 ^ iw[o + 7]);
      if (d < m) m = d;
    }
  }
  return m;
}

/**
 * Основная и запасные рамки карты, упорядоченные по близости окна иллюстрации к каталогу
 * (центральный хэш и два масштаба): [{ quad, d }], первая — лучшая.
 */
export function rankQuads(index, src, quads) {
  return quads.map(quad => ({ quad, d: bestDistance(index, hashesForQuad(src, quad, { offsets: [[0, 0, 1], [0, 0, 0.95], [0, 0, 1.05]] })) }))
    .sort((a, b) => a.d - b.d);
}
export const pickQuad = (index, src, quads) => rankQuads(index, src, quads)[0];

const quadBox = q => { const xs = q.map(p => p[0]), ys = q.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
const boxIou = (a, b) => {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const i = ix * iy, u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
};

/**
 * Локальная сверка найденных детектором карт (web/detect.js) с индексом: для каждой карты выбирается
 * рамка, лучше всего совпавшая с каталогом; пересекающиеся после выбора рамки — побеждает лучшая;
 * для оставшихся — полные хэши и ближайшие карты. Возвращает [{ quad, box2d, inferred, visual }].
 */
/**
 * Варианты рамки, достроенные по пропорциям 63:88 от верхнего или нижнего края: низ карты часто
 * путается с нижней строкой текста или краем кармана, а верх — с полосой имени.
 */
export function anchored(q) {
  const [tl, tr, br, bl] = q, len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const along = (a, b, l) => { const k = l / len(a, b); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; };
  const hTop = len(tl, tr) * 88 / 63, hBottom = len(bl, br) * 88 / 63;
  return [[tl, tr, along(tr, br, hTop), along(tl, bl, hTop)], [along(bl, tl, hBottom), along(br, tr, hBottom), br, bl]];
}

/**
 * Подстройка рамки по каталогу: стороны по очереди сдвигаются по нормали на ±2–4% размера карты,
 * сдвиг остаётся, если окно иллюстрации стало ближе к какой-либо карте индекса. Нужна, когда край
 * спутан с краем кармана, рукава или с внутренней линией карты. Только для неуверенных совпадений.
 */
export function refineQuad(index, src, quad, d0, { rounds = 2, steps = [0.07, -0.07, 0.035, -0.035], score = null } = {}) {
  let best = { quad, d: d0 };
  const evalQ = score || (q => bestDistance(index, [artHashQuad(src, q)]));
  for (let r = 0; r < rounds; r++) {
    let moved = false;
    for (let side = 0; side < 4; side++) for (const t of steps) {
      const q = best.quad.map(p => p.slice()), a = side, b = (side + 1) % 4;
      // Сторона a→b; нормаль — от противоположной стороны (наружу), длина — соседняя сторона.
      const c = q[(side + 2) % 4], e = q[(side + 3) % 4];
      for (const [i, o] of [[a, e], [b, c]]) { q[i][0] += (q[i][0] - o[0]) * t; q[i][1] += (q[i][1] - o[1]) * t; }
      const d = evalQ(q);
      if (d < best.d) { best = { quad: q, d }; moved = true; }
    }
    if (!moved) break;
  }
  return best;
}

/**
 * Лучшее комбинированное расстояние (dHash + дескриптор, как в visualForQuad) от рамки до какой-либо карты
 * индекса. Дороже bestDistance (полный перебор обоих индексов), поэтому — только для неуверенных рамок.
 */
export function combinedBest(index, src, quad, offsets = [[0, 0, 1]]) {
  const wE = index.emb.weight ?? EMB_WEIGHT, emb = embedDistances(index.emb, embedQuad(index.emb, src.img, quad, src.levels3 ||= new Map(), offsets));
  const hashes = hashesForQuad(src, quad, { offsets }), qs = hashes.map(words), n = index.ids.length, iw = index.words;
  const hd = index.fast ? hashDistances(index, hashes) : null;
  let m = 256;
  for (let i = 0, o = 0; i < n; i++, o += 8) {
    const e = wE * emb[i];
    if (e >= m) continue;
    if (hd) { const c = (1 - wE) * hd[i] + e; if (c < m) m = c; continue; }
    let h = 256;
    for (const q of qs) {
      const d = popcount(q[0] ^ iw[o]) + popcount(q[1] ^ iw[o + 1]) + popcount(q[2] ^ iw[o + 2]) + popcount(q[3] ^ iw[o + 3])
        + popcount(q[4] ^ iw[o + 4]) + popcount(q[5] ^ iw[o + 5]) + popcount(q[6] ^ iw[o + 6]) + popcount(q[7] ^ iw[o + 7]);
      if (d < h) h = d;
    }
    const c = (1 - wE) * h + e;
    if (c < m) m = c;
  }
  return m;
}

export function matchDetections(index, src, dets, { refineAbove = 48 } = {}) {
  const useEmb = !!(index.emb && src.img);
  const ranked = dets.map((det, n) => {
    let list = rankQuads(index, src, [det.quad, ...anchored(det.quad), ...(det.alts || [])]);
    if (list[0].d > refineAbove) {
      if (useEmb && !hashConfident(nearest(index, hashesForQuad(src, list[0].quad), 2))) {
        // Неуверенная рамка: варианты переоцениваются и подстраиваются по комбинированному расстоянию —
        // цвет всей карты отличает правильную рамку от рамки по краю рукава или половине карты надёжнее dHash.
        const score = q => combinedBest(index, src, q);
        list = list.map(c => ({ quad: c.quad, d: score(c.quad) })).sort((a, b) => a.d - b.d);
        list.unshift(refineQuad(index, src, list[0].quad, list[0].d, { score }));
      } else list.unshift(refineQuad(index, src, list[0].quad, bestDistance(index, [artHashQuad(src, list[0].quad)])));
    }
    return { det, n, list };
  }).sort((a, b) => a.list[0].d - b.list[0].d);
  // Лучшие совпадения занимают место первыми; рамка, наехавшая на уже занятую карту, уступает
  // следующей своей рамке (так сдвинутая на соседа рамка не съедает карту целиком).
  const keep = [];
  for (const r of ranked) {
    const free = r.list.find(c => !keep.some(k => boxIou(quadBox(k.quad), quadBox(c.quad)) > 0.2));
    if (free) keep.push({ det: r.det, n: r.n, quad: free.quad });
  }
  keep.sort((a, b) => a.n - b.n); // порядок чтения детектора
  const r = v => Math.round(Math.max(0, Math.min(1000, v)));
  return keep.map(({ det, quad }) => {
    const [x0, y0, x1, y1] = quadBox(quad);
    return { quad, inferred: !!det.inferred, box2d: [r(y0 / src.h * 1000), r(x0 / src.w * 1000), r(y1 / src.h * 1000), r(x1 / src.w * 1000)],
      visual: visualForQuad(index, src, quad) };
  });
}
