// Локальный поиск карт на фото без сети и без библиотек: одиночная карта или страница биндера 3×3.
// Фото обрабатывается только в памяти текущей операции и никуда не сохраняется.
//
// Алгоритм (на уменьшенной до WORK пикселей копии яркости):
//   1. Собель + подавление немаксимумов → тонкие края с направлением.
//   2. Преобразование Хафа с голосованием только по направлению градиента → прямые.
//      Верх карт одного ряда лежит на одной прямой, поэтому слабые края подтверждаются соседями.
//   3. Для каждой прямой — префиксные суммы «опоры» (есть ли рядом край того же направления),
//      чтобы долю опоры любого отрезка между углами считать за O(1).
//   4. Четырёхугольник = две почти параллельные прямые × две почти перпендикулярные. Остаются
//      те, у которых пропорции карты 63:88 (с допуском на перспективу) и стороны опираются на края.
//   5. Отбор: «блоки» из нескольких карт (у 2×2 и 3×3 те же пропорции!) отбрасываются, если внутри
//      есть хотя бы две непересекающиеся карты; затем подавление пересечений; пропуски в сетке
//      достраиваются по прямым соседних карт ряда и столбца.
// Работает и в Node (tools/test_detect.py): на вход — массив яркости, без canvas.

export const CARD = 63 / 88;
export const WORK = 512;
const RATIO_TOL = 0.13;   // отклонение пропорций от 63:88 с учётом перспективы
const PAR_TOL = 12;       // градусов между «параллельными» сторонами
const MIN_SIDE = 0.1;     // короткая сторона карты ≥ 10% меньшей стороны фото
const ALTS = 8;           // запасных рамок на карту для сверки с каталогом

/** RGBA/RGB → яркость Float32 (та же формула, что у индекса). */
export function grayOf(data, w, h, channels = 4) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; j < g.length; i += channels, j++) g[j] = (299 * data[i] + 587 * data[i + 1] + 114 * data[i + 2]) / 1000;
  return g;
}

/**
 * Уменьшенные каналы для поиска краёв. img: { data (RGBA/RGB байты), width, height, channels = 4 }
 * либо { gray, width, height }. Цвет нужен: жёлтая кайма на светло-сером листе почти не отличается
 * по яркости, но сильно отличается в синем канале.
 */
export function smallPlanes(img, maxSide = WORK) {
  const { width: w, height: h } = img, ch = img.gray ? 1 : img.channels || 4;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), np = img.gray ? 1 : 3;
  const planes = Array.from({ length: np }, () => new Float32Array(W * H)), cnt = new Float32Array(W * H), xi = new Int32Array(w);
  for (let x = 0; x < w; x++) xi[x] = Math.min(W - 1, Math.floor(x * W / w));
  const src = img.gray || img.data;
  for (let y = 0; y < h; y++) {
    const ry = Math.min(H - 1, Math.floor(y * H / h)) * W;
    for (let x = 0, i = y * w * ch; x < w; x++, i += ch) {
      const j = ry + xi[x];
      for (let c = 0; c < np; c++) planes[c][j] += src[i + c];
      cnt[j]++;
    }
  }
  for (const p of planes) for (let j = 0; j < p.length; j++) p[j] /= cnt[j] || 1;
  return { planes, w: W, h: H, k: W / w };
}

function blur(g, w, h) {
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = x ? g[i - 1] : g[i], r = x < w - 1 ? g[i + 1] : g[i];
    t[i] = (l + 2 * g[i] + r) / 4;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, u = y ? t[i - w] : t[i], d = y < h - 1 ? t[i + w] : t[i];
    o[i] = (u + 2 * t[i] + d) / 4;
  }
  return o;
}

/** Края: orient[i] = направление градиента (от тёмного к светлому) 0..359° либо -1. */
export function edges(planes, w, h) {
  const n = w * h, mag = new Float32Array(n), ang = new Int16Array(n);
  for (const plane of planes) {
    // Для каждого пикселя — канал с самым сильным перепадом (и его направление).
    const b = blur(plane, w, h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = (b[i - w + 1] + 2 * b[i + 1] + b[i + w + 1]) - (b[i - w - 1] + 2 * b[i - 1] + b[i + w - 1]);
      const gy = (b[i + w - 1] + 2 * b[i + w] + b[i + w + 1]) - (b[i - w - 1] + 2 * b[i - w] + b[i - w + 1]);
      const m = Math.hypot(gx, gy);
      if (m <= mag[i]) continue;
      mag[i] = m;
      let a = Math.atan2(gy, gx) * 180 / Math.PI; if (a < 0) a += 360;
      ang[i] = Math.round(a) % 360;
    }
  }
  // Порог от распределения: плёнка и тусклый свет снижают контраст, поэтому относительный.
  const hist = new Uint32Array(1024);
  for (let i = 0; i < n; i++) hist[Math.min(1023, mag[i] | 0)]++;
  let acc = 0, p97 = 1023;
  for (let v = 0; v < 1024; v++) { acc += hist[v]; if (acc >= 0.97 * n) { p97 = v; break; } }
  const T = Math.max(16, 0.3 * p97);
  const orient = new Int16Array(n).fill(-1);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, m = mag[i];
    if (m < T) continue;
    const q = Math.round((ang[i] % 180) / 45) % 4;
    const o = q === 0 ? 1 : q === 1 ? w + 1 : q === 2 ? w : w - 1;
    if (m >= mag[i - o] && m > mag[i + o]) orient[i] = ang[i];
  }
  return orient;
}

const COS = new Float64Array(180), SIN = new Float64Array(180);
for (let t = 0; t < 180; t++) { COS[t] = Math.cos(t * Math.PI / 180); SIN[t] = Math.sin(t * Math.PI / 180); }
const angDiff = (a, b) => { const d = Math.abs(a - b) % 180; return d > 90 ? 180 - d : d; };
const dirDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/** Хаф: прямые {t (°), r, votes}. */
export function houghLines(orient, w, h, { spread = 3, maxLines = 90, minVotes } = {}) {
  const D = Math.ceil(Math.hypot(w, h)), NR = 2 * D + 1, acc = new Int32Array(180 * NR);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = orient[y * w + x];
    if (a < 0) continue;
    for (let d = -spread; d <= spread; d++) {
      const t = (a + d + 360) % 180;
      acc[t * NR + Math.round(x * COS[t] + y * SIN[t]) + D]++;
    }
  }
  // Наклонная прямая из-за округления ρ раскладывает голоса на 2 соседние ячейки — сглаживаем по ρ.
  const raw = acc.slice();
  for (let t = 0; t < 180; t++) for (let r = 1; r < NR - 1; r++) { const i = t * NR + r; acc[i] = raw[i - 1] + raw[i] + raw[i + 1]; }
  minVotes ??= Math.max(12, 0.07 * Math.min(w, h)) * 1.5;
  const peaks = [];
  for (let t = 0; t < 180; t++) for (let r = 0; r < NR; r++) {
    const v = acc[t * NR + r];
    if (v < minVotes) continue;
    let max = true;
    for (let dt = -2; dt <= 2 && max; dt++) {
      const tt = t + dt; if (tt < 0 || tt > 179) continue;
      for (let dr = -3; dr <= 3; dr++) {
        const rr = r + dr; if ((!dt && !dr) || rr < 0 || rr >= NR) continue;
        const u = acc[tt * NR + rr];
        if (u > v || (u === v && (dt < 0 || (dt === 0 && dr < 0)))) { max = false; break; }
      }
    }
    if (max) peaks.push({ t, r: r - D, votes: v });
  }
  peaks.sort((a, b) => b.votes - a.votes);
  const lines = [];
  for (const p of peaks) {
    // Повторы через границу 0/180°: (t, r) ≡ (t ± 180, −r).
    if (lines.some(l => angDiff(l.t, p.t) <= 2 && Math.abs((Math.abs(l.t - p.t) > 90 ? -l.r : l.r) - p.r) <= 3)) continue;
    lines.push(p);
    if (lines.length >= maxLines) break;
  }
  return lines;
}

/**
 * Префиксные суммы опоры вдоль прямой: точка p(s) = r·n + s·d, s ∈ [−D, D].
 * Отдельно для двух полярностей: светлее со стороны +n (pos) или со стороны −n (neg).
 */
function support(line, orient, w, h) {
  const D = Math.ceil(Math.hypot(w, h)), c = COS[line.t], s = SIN[line.t];
  const pos = new Float32Array(2 * D + 2), neg = new Float32Array(2 * D + 2);
  for (let k = 0; k <= 2 * D; k++) {
    const u = k - D, x = line.r * c - u * s, y = line.r * s + u * c;
    let p = 0, q = 0;
    for (let o = -1; o <= 1; o++) {
      const px = Math.round(x + o * c), py = Math.round(y + o * s);
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const a = orient[py * w + px];
      if (a < 0) continue;
      if (dirDiff(a, line.t) <= 14) p = 1; else if (dirDiff(a, line.t + 180) <= 14) q = 1;
    }
    pos[k + 1] = pos[k] + p; neg[k + 1] = neg[k] + q;
  }
  Object.assign(line, { c, s, D, pos, neg });
  return line;
}

function cross(a, b) {
  const det = a.c * b.s - a.s * b.c;
  if (Math.abs(det) < 1e-6) return null;
  return [(a.r * b.s - a.s * b.r) / det, (a.c * b.r - a.r * b.c) / det];
}

/**
 * Доля отрезка прямой между точками p и q, опирающаяся на края (концы по 6% не считаются — углы).
 * inner — точка внутри карты; bright = true: внутри светлее, чем снаружи.
 */
function coverage(l, p, q, inner, bright) {
  const plusInside = inner[0] * l.c + inner[1] * l.s > l.r, pre = plusInside === bright ? l.pos : l.neg;
  let a = -p[0] * l.s + p[1] * l.c, b = -q[0] * l.s + q[1] * l.c;
  if (a > b) [a, b] = [b, a];
  const m = (b - a) * 0.06;
  const i = Math.max(0, Math.round(a + m + l.D)), j = Math.min(l.pos.length - 1, Math.round(b - m + l.D));
  return j > i ? (pre[j] - pre[i]) / (j - i) : 0;
}

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
export function polyArea(q) { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; }
export function bbox(q) {
  const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
/** IoU прямоугольников [x0, y0, x1, y1]. */
export function iou(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const i = ix * iy, u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
}
/** Пересечение относительно меньшей рамки: деталь внутри карты конфликтует с картой. */
function clash(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const m = Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
  return iou(a, b) > 0.2 || (m > 0 && ix * iy / m > 0.5);
}
const inside = (a, b, tol) => a[0] >= b[0] - tol && a[1] >= b[1] - tol && a[2] <= b[2] + tol && a[3] <= b[3] + tol;

/** Углы по кругу → TL, TR, BR, BL (y вниз). */
export function orderQuad(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const q = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0; q.forEach((p, i) => { if (p[0] + p[1] < q[k][0] + q[k][1]) k = i; });
  return q.slice(k).concat(q.slice(0, k));
}

function convex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** Проверка четырёхугольника из прямых a ∥ b и c ∥ d; null, если не похож на карту. */
function quadOf(a, b, c, d, w, h, minSide) {
  const p = [cross(a, c), cross(b, c), cross(b, d), cross(a, d)];
  if (p.some(v => !v)) return null;
  const mx = 0.03 * w, my = 0.03 * h;
  if (p.some(([x, y]) => x < -mx || y < -my || x > w + mx || y > h + my)) return null;
  if (!convex(p)) return null;
  const q = orderQuad(p);
  const top = dist(q[0], q[1]), right = dist(q[1], q[2]), bottom = dist(q[2], q[3]), left = dist(q[3], q[0]);
  if (Math.min(top, bottom) / Math.max(top, bottom) < 0.72 || Math.min(left, right) / Math.max(left, right) < 0.72) return null;
  // Только вертикальные карты: снимок страницы и карты делается вертикально, а «лежащие боком карты»
  // внутри настоящей (верх до низа иллюстрации, блок текста, окно иллюстрации) дают ложные рамки.
  // Карту, лежащую боком, находит Gemini.
  const W = (top + bottom) / 2, H = (left + right) / 2, portrait = true, ratio = W / H;
  if (Math.abs(ratio / CARD - 1) > RATIO_TOL || W < minSide) return null;
  // Полярность едина для всех сторон: кайма карты светлее фона (или темнее) со всех сторон.
  // Рамка «карта + зазор + край соседней» этим отсекается: у неё стороны противоположной полярности.
  const m = [(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2];
  const covOf = bright => [coverage(c, p[0], p[1], m, bright), coverage(b, p[1], p[2], m, bright), coverage(d, p[2], p[3], m, bright), coverage(a, p[3], p[0], m, bright)];
  const c1 = covOf(true), c2 = covOf(false), sum = v => v[0] + v[1] + v[2] + v[3];
  // Рукав со светлым краем может перевернуть полярность одной стороны, поэтому несогласованность —
  // штраф, а не запрет; окончательно спорные рамки рассудит сверка с каталогом.
  const bright = sum(c1) >= sum(c2), cov = c1.map((v, i) => Math.max(v, c2[i]));
  const mean = sum(cov) / 4, min = Math.min(...cov), mixed = (sum(cov) - Math.max(sum(c1), sum(c2))) / 4;
  if (mean < 0.5 || min < 0.22) return null;
  return { quad: q, portrait, bright, score: mean - 0.6 * mixed - 0.25 * Math.abs(ratio / CARD - 1), cov, lines: [a, b, c, d], area: polyArea(q), box: bbox(q) };
}

function candidates(lines, w, h) {
  const minSide = MIN_SIDE * Math.min(w, h), cx = w / 2, cy = h / 2, pairs = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const A = lines[i], B = lines[j];
    if (angDiff(A.t, B.t) > PAR_TOL) continue;
    const flip = Math.abs(A.t - B.t) > 90 ? -1 : 1;
    const da = cx * A.c + cy * A.s - A.r, db = flip * (cx * B.c + cy * B.s - B.r);
    const sep = Math.abs(da - db);
    if (sep < minSide) continue;
    let t = flip < 0 ? (A.t + B.t + 180) / 2 : (A.t + B.t) / 2; t %= 180;
    pairs.push({ a: A, b: B, t, sep });
  }
  const out = [];
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    const P = pairs[i], Q = pairs[j];
    if (angDiff(P.t, Q.t) < 62) continue;
    const r = Math.min(P.sep, Q.sep) / Math.max(P.sep, Q.sep);
    if (r < CARD * 0.75 || r > CARD * 1.3) continue;
    const q = quadOf(P.a, P.b, Q.a, Q.b, w, h, minSide);
    if (q) out.push(q);
  }
  return out;
}

function select(cands) {
  cands.sort((a, b) => b.score - a.score);
  const pool = cands.slice(0, 600);
  // Блок из нескольких карт (2×2, 3×3) имеет те же пропорции, что и карта. Признак блока — внутри него
  // есть угловые ячейки: карты той же ориентации, у которых две смежные стороны совпадают со сторонами
  // блока. Детали рисунка карты так не лежат: от края их отделяет кайма.
  const blocks = new Set();
  for (const A of pool) {
    const W = A.box[2] - A.box[0], H = A.box[3] - A.box[1], tx = 0.025 * W, ty = 0.025 * H;
    const corner = B => {
      const l = Math.abs(B.box[0] - A.box[0]) < tx, r = Math.abs(B.box[2] - A.box[2]) < tx;
      const t = Math.abs(B.box[1] - A.box[1]) < ty, b = Math.abs(B.box[3] - A.box[3]) < ty;
      return (l || r) && (t || b) && !(l && r) && !(t && b);
    };
    // Ячейка блока N×N занимает около 1/N ширины и высоты (минус зазор): 2×2 → 0.48, 3×3 → 0.31.
    const cell = B => { const fw = (B.box[2] - B.box[0]) / W, fh = (B.box[3] - B.box[1]) / H; return fw >= 0.27 && fw <= 0.52 && fh >= 0.27 && fh <= 0.52; };
    const inner = pool.filter(B => B !== A && B.portrait === A.portrait && cell(B) &&
      B.score >= 0.8 * A.score && inside(B.box, A.box, Math.max(tx, ty)) && corner(B));
    let found = false;
    for (let i = 0; i < inner.length && !found; i++) for (let j = i + 1; j < inner.length && !found; j++)
      if (iou(inner[i].box, inner[j].box) < 0.1 && Math.min(inner[i].area, inner[j].area) >= 0.7 * Math.max(inner[i].area, inner[j].area)) found = true;
    if (found) blocks.add(A);
  }
  // Жадный выбор по опоре сторон с поправкой на площадь: внутренние линии рисунка (низ окна иллюстрации,
  // полосы текста) лежат на одной прямой у всего ряда и дают ложные рамки меньше карты.
  // Низ окна иллюстрации делит карту на две «лежащие боком карты» (верх и текст). Рамка, у которой
  // три стороны совпадают со сторонами большей рамки-карты, — половина карты, а не карта.
  const halves = new Set();
  for (const A of pool) {
    if (blocks.has(A)) continue;
    const tx = 0.03 * (A.box[2] - A.box[0]), ty = 0.03 * (A.box[3] - A.box[1]);
    for (const B of pool) {
      if (B === A || B.area >= 0.8 * A.area || B.area < 0.2 * A.area || A.score < 0.7 * B.score || !inside(B.box, A.box, Math.max(tx, ty))) continue;
      const same = [0, 1, 2, 3].filter(k => Math.abs(B.box[k] - A.box[k]) < (k % 2 ? ty : tx)).length;
      if (same >= 3) halves.add(B);
    }
  }
  const free = pool.filter(c => !blocks.has(c) && !halves.has(c));
  const maxArea = Math.max(1, ...free.map(c => c.area));
  const greedy = list => {
    const sorted = list.map(c => [c, c.score + 0.1 * Math.sqrt(c.area / maxArea)]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
    const out = [];
    for (const c of sorted) if (!out.some(k => clash(k.box, c.box))) out.push(c);
    return out;
  };
  let keep = greedy(free);
  // Карты на одном фото лежат одинаково и на одном фоне: при явном большинстве убрать рамки
  // другой ориентации и другой полярности (рамка из краёв соседних карт через зазор «темнее внутри»).
  for (const key of ['portrait', 'bright']) {
    const yes = keep.filter(c => c[key]).length;
    if (keep.length >= 3 && (yes * 3 >= keep.length * 2 || yes * 3 <= keep.length)) {
      const want = yes * 2 > keep.length;
      keep = greedy(free.filter(c => c[key] === want));
      free.splice(0, free.length, ...free.filter(c => c[key] === want));
    }
  }
  // Вложенные почти совпадающие рамки (внешний край карты и внутренняя кайма) — берём внешнюю.
  for (let i = 0; i < keep.length; i++) {
    const k = keep[i];
    const outer = free.filter(c => c.portrait === k.portrait && c.bright === k.bright && c.area > k.area && c.area <= 1.3 * k.area && iou(c.box, k.box) > 0.7 &&
      c.score >= k.score - 0.02 && keep.every(o => o === k || !clash(o.box, c.box)))
      .sort((a, b) => b.area - a.area)[0];
    if (outer) keep[i] = outer;
  }
  // Сильно меньшие соседей — скорее деталь рисунка.
  if (keep.length >= 3) {
    const med = keep.map(k => k.area).sort((a, b) => a - b)[keep.length >> 1];
    keep = keep.filter(k => k.area >= 0.45 * med && k.area <= 2.2 * med);
  }
  // Альтернативные рамки того же места: окончательный выбор делает сверка с каталогом (pickQuads),
  // она отличает край карты от коллинеарного низа иллюстрации соседней карты.
  for (const k of keep) {
    // Разнообразные: почти совпадающие с уже взятыми (все углы ближе 1.5% диагонали) пропускаются.
    const diag = Math.hypot(k.box[2] - k.box[0], k.box[3] - k.box[1]), near = (a, b) => a.quad.every((p, i) => dist(p, b.quad[i]) < 0.015 * diag);
    k.alts = [];
    for (const c of free.filter(c => c !== k && iou(c.box, k.box) > 0.25).sort((a, b) => b.score - a.score)) {
      if (near(c, k) || k.alts.some(a => near(a, c))) continue;
      k.alts.push(c);
      if (k.alts.length >= ALTS) break;
    }
  }
  return keep;
}

/** Сетка биндера: недостающие ячейки по прямым карт того же ряда и столбца. */
function completeGrid(found, w, h) {
  if (found.length < 3) return found;
  const portrait = found.filter(f => f.portrait).length * 2 >= found.length;
  const sides = f => {
    // Прямые карты: две «вертикальные» и две «горизонтальные» по положению на фото.
    const [a, b, c, d] = f.lines, vert = l => Math.abs(l.c) > Math.abs(l.s);
    const V = [a, b, c, d].filter(vert), Hh = [a, b, c, d].filter(l => !vert(l));
    if (V.length !== 2 || Hh.length !== 2) return null;
    const cx = (f.box[0] + f.box[2]) / 2, cy = (f.box[1] + f.box[3]) / 2;
    const xAt = l => (l.r - cy * l.s) / l.c, yAt = l => (l.r - cx * l.c) / l.s;
    V.sort((p, q) => xAt(p) - xAt(q)); Hh.sort((p, q) => yAt(p) - yAt(q));
    return { L: V[0], R: V[1], T: Hh[0], B: Hh[1], cx, cy };
  };
  const S = found.map(sides);
  if (S.some(s => !s)) return found;
  const mw = found.map(f => f.box[2] - f.box[0]).sort((a, b) => a - b)[found.length >> 1];
  const mh = found.map(f => f.box[3] - f.box[1]).sort((a, b) => a - b)[found.length >> 1];
  const cluster = (vals, tol) => {
    const order = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), groups = [];
    for (const [v, i] of order) { const g = groups[groups.length - 1]; if (g && v - g.v < tol) { g.ids.push(i); g.v = v; } else groups.push({ v, ids: [i] }); }
    return groups;
  };
  const cols = cluster(S.map(s => s.cx), 0.5 * mw), rows = cluster(S.map(s => s.cy), 0.5 * mh);
  if (cols.length < 2 || rows.length < 2 || cols.length > 4 || rows.length > 4) return found;
  const out = found.slice();
  for (const row of rows) for (const col of cols) {
    if (row.ids.some(i => col.ids.includes(i))) continue;
    const r = S[row.ids[0]], c = S[col.ids[0]];
    const p = [cross(c.L, r.T), cross(c.R, r.T), cross(c.R, r.B), cross(c.L, r.B)];
    if (p.some(v => !v)) continue;
    const q = orderQuad(p), box = bbox(q);
    if (box[0] < -0.02 * w || box[1] < -0.02 * h || box[2] > 1.02 * w || box[3] > 1.02 * h) continue;
    if (out.some(o => clash(o.box, box))) continue;
    out.push({ quad: q, portrait, score: 0, cov: [], lines: [c.L, c.R, r.T, r.B], area: polyArea(q), box, inferred: true });
  }
  return out;
}

/** Порядок чтения: ряды сверху вниз, в ряду слева направо. */
function readingOrder(list) {
  if (!list.length) return list;
  const mh = list.map(f => f.box[3] - f.box[1]).sort((a, b) => a - b)[list.length >> 1];
  const cy = f => (f.box[1] + f.box[3]) / 2, cx = f => (f.box[0] + f.box[2]) / 2;
  const sorted = list.slice().sort((a, b) => cy(a) - cy(b)), rows = [];
  for (const f of sorted) { const r = rows[rows.length - 1]; if (r && cy(f) - cy(r[0]) < 0.5 * mh) r.push(f); else rows.push([f]); }
  return rows.flatMap(r => r.sort((a, b) => cx(a) - cx(b)));
}

/**
 * Поиск карт. img — пиксели фото (см. smallPlanes). Возвращает
 * [{ quad: [[x,y]×4] TL,TR,BR,BL в пикселях фото, portrait, score, inferred, box2d: [ymin,xmin,ymax,xmax] 0..1000 }].
 */
export function detectCards(img, opts = {}) {
  const { width: w, height: h } = img, small = smallPlanes(img, opts.work || WORK);
  const orient = edges(small.planes, small.w, small.h);
  const lines = houghLines(orient, small.w, small.h).map(l => support(l, orient, small.w, small.h));
  const found = readingOrder(completeGrid(select(candidates(lines, small.w, small.h)), small.w, small.h));
  return found.map(f => {
    const quad = f.quad.map(([x, y]) => [x / small.k, y / small.k]), [x0, y0, x1, y1] = bbox(quad);
    const n = v => Math.round(Math.max(0, Math.min(1000, v)));
    return { quad, portrait: f.portrait, score: +f.score.toFixed(3), inferred: !!f.inferred,
      alts: (f.alts || []).map(a => a.quad.map(([x, y]) => [x / small.k, y / small.k])),
      box2d: [n(y0 / h * 1000), n(x0 / w * 1000), n(y1 / h * 1000), n(x1 / w * 1000)] };
  });
}

/** Рамка Gemini [ymin, xmin, ymax, xmax] (0..1000) → четырёхугольник в пикселях. */
export function quadFromBox(box, w, h) {
  const [y0, x0, y1, x1] = box.map(Number);
  const X0 = x0 / 1000 * w, X1 = x1 / 1000 * w, Y0 = y0 / 1000 * h, Y1 = y1 / 1000 * h;
  return [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]];
}

// ---------- Браузер ----------

/** Фото (Blob) → пиксели и яркость в памяти текущей операции. Ничего не сохраняется. */
export async function photoPixels(blob) {
  const bmp = await createImageBitmap(blob);
  try {
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    const img = g.getImageData(0, 0, c.width, c.height);
    return { img, gray: grayOf(img.data, c.width, c.height), w: c.width, h: c.height };
  } finally { bmp.close?.(); }
}
export const _debug = { candidates, select, support, completeGrid };
