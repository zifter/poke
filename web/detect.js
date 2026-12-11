// Локальный поиск карт на фото без сети и без библиотек: одиночная карта или страница биндера 3×3.
// Фото обрабатывается только в памяти текущей операции и никуда не сохраняется.
//
// Алгоритм (на уменьшенной до WORK пикселей копии фото):
//   1. Собель по R, G, B (берётся канал с самым сильным перепадом) + подавление немаксимумов.
//   2. Преобразование Хафа с голосованием только по направлению градиента → прямые.
//      Верх карт одного ряда лежит на одной прямой, поэтому слабые края подтверждаются соседями.
//   3. Для каждой прямой — префиксные суммы «опоры» (есть ли рядом край того же направления),
//      чтобы долю опоры любого отрезка между углами считать за O(1).
//   4. Четырёхугольник = две почти параллельные прямые × две почти перпендикулярные. Остаются
//      вертикальные с пропорциями карты 63:88 (допуск на перспективу), стороны которых опираются на края
//      одной полярности.
//   5. Отбор: «блоки» из нескольких карт (у 2×2 и 3×3 те же пропорции!) и половинки карты отбрасываются,
//      затем жадное подавление пересечений; пропуски в сетке достраиваются по прямым соседних карт,
//      ячейки без рисунка (пустой карман) убираются по текстуре внутри рамки (dropEmptyPockets).
//      У каждой карты остаются запасные рамки: окончательно выбирает сверка с каталогом (phash.js).
//   6. Рамки уточняются по краям на фото в полном разрешении (refineEdges): Хаф на копии WORK px ошибается
//      на ~1% ширины карты, полосе номера (numstrip.js) нужны доли процента.
// Работает и в Node (tools/test_detect.py): на вход — массив пикселей, без canvas.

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
  const planes = Array.from({ length: np }, () => new Float32Array(W * H)), xi = new Int32Array(w);
  // Столбцы фото, попадающие в столбец X копии: [x0[X], x0[X + 1]); число пикселей в клетке — ширина столбца × число строк.
  // Для байтовых пикселей суммы — целые < 2^24, поэтому сумма по отрезку строки, а затем по строкам, совпадает
  // с прежним попиксельным сложением в Float32 бит в бит.
  const x0 = new Int32Array(W + 1), rowN = new Float64Array(H);
  for (let x = 0; x < w; x++) xi[x] = Math.min(W - 1, Math.floor(x * W / w));
  for (let x = w - 1; x >= 0; x--) x0[xi[x]] = x;
  x0[W] = w;
  const src = img.gray || img.data;
  for (let y = 0; y < h; y++) {
    const ry = Math.min(H - 1, Math.floor(y * H / h)), row = ry * W, base = y * w * ch;
    rowN[ry]++;
    if (np === 3) {
      const R = planes[0], G = planes[1], B = planes[2];
      for (let X = 0; X < W; X++) {
        let r = 0, g = 0, bb = 0;
        for (let i = base + x0[X] * ch, e = base + x0[X + 1] * ch; i < e; i += ch) { r += src[i]; g += src[i + 1]; bb += src[i + 2]; }
        R[row + X] += r; G[row + X] += g; B[row + X] += bb;
      }
    } else {
      const Y = planes[0];
      for (let X = 0; X < W; X++) {
        let v = 0;
        for (let i = base + x0[X] * ch, e = base + x0[X + 1] * ch; i < e; i += ch) v += src[i];
        Y[row + X] += v;
      }
    }
  }
  for (let y = 0, j = 0; y < H; y++) for (let x = 0; x < W; x++, j++) {
    const c = (x0[x + 1] - x0[x]) * rowN[y] || 1;
    for (let p = 0; p < np; p++) planes[p][j] /= c;
  }
  return { planes, w: W, h: H, k: W / w };
}

function blur(g, w, h) {
  // Края строки и кадра — отдельно, середина — без ветвлений (та же формула, тот же результат).
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const r0 = y * w, e = r0 + w - 1;
    if (w === 1) { t[r0] = (g[r0] + 2 * g[r0] + g[r0]) / 4; continue; }
    t[r0] = (g[r0] + 2 * g[r0] + g[r0 + 1]) / 4;
    for (let i = r0 + 1; i < e; i++) t[i] = (g[i - 1] + 2 * g[i] + g[i + 1]) / 4;
    t[e] = (g[e - 1] + 2 * g[e] + g[e]) / 4;
  }
  for (let y = 0; y < h; y++) {
    const r0 = y * w, up = y ? -w : 0, dn = y < h - 1 ? w : 0;
    for (let i = r0; i < r0 + w; i++) o[i] = (t[i + up] + 2 * t[i] + t[i + dn]) / 4;
  }
  return o;
}

/** Края: orient[i] = направление градиента (от тёмного к светлому) 0..359° либо -1. */
export function edges(planes, w, h) {
  const n = w * h, mag = new Float32Array(n), bs = planes.map(p => blur(p, w, h)), np = bs.length;
  // Для каждого пикселя — канал с самым сильным перепадом (и его направление), все каналы за один проход.
  // Победитель выбирается по быстрой √(gx²+gy²); Math.hypot (как раньше) — только при почти равных величинах
  // и для итоговой величины, угол — только для пикселей выше порога: результат тот же, в разы быстрее.
  const GX = new Float64Array(n), GY = new Float64Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
    let best = 0, bx = 0, by = 0;
    for (let c = 0; c < np; c++) {
      const b = bs[c];
      const gx = (b[i - w + 1] + 2 * b[i + 1] + b[i + w + 1]) - (b[i - w - 1] + 2 * b[i - 1] + b[i + w - 1]);
      const gy = (b[i + w - 1] + 2 * b[i + w] + b[i + w + 1]) - (b[i - w - 1] + 2 * b[i - w] + b[i - w + 1]);
      const m = Math.sqrt(gx * gx + gy * gy);
      if (m < best * (1 - 1e-6)) continue;
      if (!(m > best * (1 + 1e-6)) && Math.hypot(gx, gy) <= Math.fround(Math.hypot(bx, by))) continue;
      best = Math.fround(m); bx = gx; by = gy;
    }
    GX[i] = bx; GY[i] = by; mag[i] = Math.hypot(bx, by);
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
    let a = Math.atan2(GY[i], GX[i]) * 180 / Math.PI; if (a < 0) a += 360;
    a = Math.round(a) % 360;
    const q = Math.round((a % 180) / 45) % 4;
    const o = q === 0 ? 1 : q === 1 ? w + 1 : q === 2 ? w : w - 1;
    if (m >= mag[i - o] && m > mag[i + o]) orient[i] = a;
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
function coverageXY(l, px, py, qx, qy, ix, iy, bright) {
  const plusInside = ix * l.c + iy * l.s > l.r, pre = plusInside === bright ? l.pos : l.neg;
  let a = -px * l.s + py * l.c, b = -qx * l.s + qy * l.c;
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
  // Устойчивая сортировка вставками по углу (как прежний sort с atan2 в сравнении, но atan2 — по разу на точку).
  const q = [], at = [];
  for (const p of pts) {
    const a = Math.atan2(p[1] - cy, p[0] - cx);
    let i = q.length;
    while (i > 0 && at[i - 1] > a) { q[i] = q[i - 1]; at[i] = at[i - 1]; i--; }
    q[i] = p; at[i] = a;
  }
  let k = 0; q.forEach((p, i) => { if (p[0] + p[1] < q[k][0] + q[k][1]) k = i; });
  return q.slice(k).concat(q.slice(0, k));
}

/** Проверка четырёхугольника из прямых a ∥ b и c ∥ d; null, если не похож на карту. */
// Углы — в скалярах (X, Y), массивы создаются только для прошедших все проверки: функция вызывается ~10⁵ раз на страницу.
// Арифметика та же, что у прежней версии с массивами (cross, convex, dist, coverage), — результат бит в бит прежний.
// Пересечения всех упорядоченных пар прямых (как cross(a, b)) считаются один раз: X, Y и годность (есть и не за кадром).
const QX = new Float64Array(4), QY = new Float64Array(4);
function crossTable(lines, w, h) {
  const L = lines.length, X = new Float64Array(L * L), Y = new Float64Array(L * L), ok = new Uint8Array(L * L);
  const mx = 0.03 * w, my = 0.03 * h;
  for (let i = 0; i < L; i++) for (let j = 0; j < L; j++) {
    const a = lines[i], b = lines[j], det = a.c * b.s - a.s * b.c;
    if (Math.abs(det) < 1e-6) continue;
    const x = (a.r * b.s - a.s * b.r) / det, y = (a.c * b.r - a.r * b.c) / det, k = i * L + j;
    X[k] = x; Y[k] = y; ok[k] = !(x < -mx || y < -my || x > w + mx || y > h + my);
  }
  return { L, X, Y, ok };
}
function quadOf(a, b, c, d, w, h, minSide, T, [ia, ib, ic, id]) {
  const ks = [ia * T.L + ic, ib * T.L + ic, ib * T.L + id, ia * T.L + id];
  for (let k = 0; k < 4; k++) { if (!T.ok[ks[k]]) return null; QX[k] = T.X[ks[k]]; QY[k] = T.Y[ks[k]]; }
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const i1 = (i + 1) % 4, i2 = (i + 2) % 4;
    const z = (QX[i1] - QX[i]) * (QY[i2] - QY[i1]) - (QY[i1] - QY[i]) * (QX[i2] - QX[i1]);
    if (Math.abs(z) < 1e-9) return null;
    if (sign && Math.sign(z) !== sign) return null;
    sign = Math.sign(z);
  }
  // Проверки, не зависящие от того, какая сторона станет верхней (стороны p те же, что у q, со сдвигом по кругу), —
  // до orderQuad: отсеиваются здесь почти все сочетания прямых.
  const s0 = Math.hypot(QX[0] - QX[1], QY[0] - QY[1]), s1 = Math.hypot(QX[1] - QX[2], QY[1] - QY[2]);
  const s2 = Math.hypot(QX[2] - QX[3], QY[2] - QY[3]), s3 = Math.hypot(QX[3] - QX[0], QY[3] - QY[0]);
  if (Math.min(s0, s2) / Math.max(s0, s2) < 0.72 || Math.min(s1, s3) / Math.max(s1, s3) < 0.72) return null;
  const A = (s0 + s2) / 2, B = (s1 + s3) / 2;
  if ((Math.abs(A / B / CARD - 1) > RATIO_TOL || A < minSide) && (Math.abs(B / A / CARD - 1) > RATIO_TOL || B < minSide)) return null;
  // Полярность едина для всех сторон: кайма карты светлее фона (или темнее) со всех сторон.
  // Рамка «карта + зазор + край соседней» этим отсекается: у неё стороны противоположной полярности.
  const ix = (QX[0] + QX[2]) / 2, iy = (QY[0] + QY[2]) / 2;
  const a1 = coverageXY(c, QX[0], QY[0], QX[1], QY[1], ix, iy, true), b1 = coverageXY(b, QX[1], QY[1], QX[2], QY[2], ix, iy, true);
  const cc1 = coverageXY(d, QX[2], QY[2], QX[3], QY[3], ix, iy, true), d1 = coverageXY(a, QX[3], QY[3], QX[0], QY[0], ix, iy, true);
  const a2 = coverageXY(c, QX[0], QY[0], QX[1], QY[1], ix, iy, false), b2 = coverageXY(b, QX[1], QY[1], QX[2], QY[2], ix, iy, false);
  const cc2 = coverageXY(d, QX[2], QY[2], QX[3], QY[3], ix, iy, false), d2 = coverageXY(a, QX[3], QY[3], QX[0], QY[0], ix, iy, false);
  // Рукав со светлым краем может перевернуть полярность одной стороны, поэтому несогласованность —
  // штраф, а не запрет; окончательно спорные рамки рассудит сверка с каталогом.
  const t1 = a1 + b1 + cc1 + d1, t2 = a2 + b2 + cc2 + d2, bright = t1 >= t2;
  const ca = Math.max(a1, a2), cb = Math.max(b1, b2), cc = Math.max(cc1, cc2), cd = Math.max(d1, d2), sc = ca + cb + cc + cd;
  const mean = sc / 4, min = Math.min(ca, cb, cc, cd), mixed = (sc - Math.max(t1, t2)) / 4;
  if (mean < 0.5 || min < 0.22) return null;
  const cov = [ca, cb, cc, cd];
  const q = orderQuad([0, 1, 2, 3].map(k => [QX[k], QY[k]]));
  const top = dist(q[0], q[1]), right = dist(q[1], q[2]), bottom = dist(q[2], q[3]), left = dist(q[3], q[0]);
  if (Math.min(top, bottom) / Math.max(top, bottom) < 0.72 || Math.min(left, right) / Math.max(left, right) < 0.72) return null;
  // Только вертикальные карты: снимок страницы и карты делается вертикально, а «лежащие боком карты»
  // внутри настоящей (верх до низа иллюстрации, блок текста, окно иллюстрации) дают ложные рамки.
  // Карту, лежащую боком, находит Gemini.
  const W = (top + bottom) / 2, H = (left + right) / 2, ratio = W / H;
  if (Math.abs(ratio / CARD - 1) > RATIO_TOL || W < minSide) return null;
  return { quad: q, portrait: true, bright, score: mean - 0.6 * mixed - 0.25 * Math.abs(ratio / CARD - 1), cov, lines: [a, b, c, d], area: polyArea(q), box: bbox(q) };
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
    pairs.push({ a: A, b: B, t, sep, ia: i, ib: j });
  }
  const out = [], np = pairs.length, T = Float64Array.from(pairs, P => P.t), S = Float64Array.from(pairs, P => P.sep);
  const rLo = CARD * 0.75, rHi = CARD * 1.3, X = crossTable(lines, w, h);
  for (let i = 0; i < np; i++) for (let j = i + 1; j < np; j++) {
    // angDiff без остатка от деления: оба угла в [0, 180).
    let dt = Math.abs(T[i] - T[j]); if (dt > 90) dt = 180 - dt;
    if (dt < 62) continue;
    const r = Math.min(S[i], S[j]) / Math.max(S[i], S[j]);
    if (r < rLo || r > rHi) continue;
    const P = pairs[i], Q = pairs[j];
    const q = quadOf(P.a, P.b, Q.a, Q.b, w, h, minSide, X, [P.ia, P.ib, Q.ia, Q.ib]);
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
    const inner = pool.filter(B => B !== A && cell(B) &&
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
  // Карты на одном фото лежат на одном фоне: при явном большинстве убрать рамки другой полярности
  // (рамка из краёв соседних карт через зазор «темнее внутри»).
  for (const key of ['bright']) {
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
    const outer = free.filter(c => c.bright === k.bright && c.area > k.area && c.area <= 1.3 * k.area && iou(c.box, k.box) > 0.7 &&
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
    out.push({ quad: q, portrait: true, score: 0, cov: [], lines: [c.L, c.R, r.T, r.B], area: polyArea(q), box, inferred: true });
  }
  return out;
}

// ---------- Уточнение рамки по фото в полном разрешении ----------
// Хаф на копии WORK px даёт углы с точностью ~1% ширины карты, а полосе номера (numstrip.js) и хэшам важны
// доли процента. Каждая сторона уточняется отдельно: вдоль неё берутся точки, в каждой — профиль цвета по нормали,
// край — максимум перепада (с подгонкой параболой), через точки проводится прямая с отсевом выбросов.
// Углы — пересечения прямых. Скруглённые углы карты (≈5% ширины) в точки не попадают.
export const EDGE = { from: 0.1, to: 0.9, points: 40, range: 0.025, fine: 0.012, res: 400, maxMove: 0.03, minInliers: 0.5 };

function colorAt(img) {
  const { width: w, height: h } = img, ch = img.gray ? 1 : img.channels || 4, src = img.gray || img.data, nc = img.gray ? 1 : 3;
  return (x, y, out) => {
    x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = (y0 * w + x0) * ch, j = i + w * ch;
    for (let c = 0; c < nc; c++) {
      const top = src[i + c] + (src[i + ch + c] - src[i + c]) * fx, bot = src[j + c] + (src[j + ch + c] - src[j + c]) * fx;
      out[c] = top + (bot - top) * fy;
    }
    return nc;
  };
}

/** Сторона a→b: смещение α + β·τ вдоль внешней нормали (τ — расстояние от a) либо null, если край не найден. */
function fitSide(at, a, b, wid, range) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n = [u[1], -u[0]];
  const s = Math.max(0.5, wid / EDGE.res), R = Math.max(2 * s, range * wid), K = Math.ceil(R / s) + 1;
  const prof = new Float64Array(2 * K + 1), c0 = [0, 0, 0], cols = Array.from({ length: 2 * K + 1 }, () => new Float64Array(3));
  const pts = [], DT = [-1.5 * s, 0, 1.5 * s];   // сглаживание вдоль края
  for (let p = 0; p < EDGE.points; p++) {
    const tau = (EDGE.from + (EDGE.to - EDGE.from) * p / (EDGE.points - 1)) * len;
    let nc = 3;
    for (let k = -K; k <= K; k++) {
      const col = cols[k + K]; col[0] = col[1] = col[2] = 0;
      for (let q = 0; q < 3; q++) {
        const dt = DT[q];
        nc = at(a[0] + u[0] * (tau + dt) + n[0] * k * s, a[1] + u[1] * (tau + dt) + n[1] * k * s, c0);
        for (let c = 0; c < nc; c++) col[c] += c0[c] / 3;
      }
    }
    let best = -1, bk = 0;
    for (let k = -K + 1; k < K; k++) {
      let g = 0;
      for (let c = 0; c < nc; c++) { const d = cols[k + 1 + K][c] - cols[k - 1 + K][c]; g += d * d; }
      prof[k + K] = Math.sqrt(g);
      const sc = prof[k + K] * (1 - 0.3 * (k * s / R) ** 2);   // при равном перепаде — ближе к прежней прямой
      if (sc > best) { best = sc; bk = k; }
    }
    if (prof[bk + K] < 12 || bk <= -K + 1 || bk >= K - 1) continue;   // слабый край или упёрлись в границу поиска
    const l = prof[bk - 1 + K], m = prof[bk + K], r = prof[bk + 1 + K], den = l - 2 * m + r;
    pts.push([tau, (bk + (den < 0 ? 0.5 * (l - r) / den : 0)) * s]);
  }
  if (pts.length < EDGE.points * EDGE.minInliers) return null;
  let use = pts, fit = null;
  for (let it = 0; it < 3; it++) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, y] of use) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const N = use.length, den = N * sxx - sx * sx;
    if (!den) return null;
    const beta = (N * sxy - sx * sy) / den, alpha = (sy - beta * sx) / N;
    fit = { alpha, beta };
    const res = pts.map(([x, y]) => Math.abs(y - alpha - beta * x)), med = res.slice().sort((p, q) => p - q)[res.length >> 1];
    const tol = Math.max(1.5 * s, 2.5 * med);
    use = pts.filter((_, i) => res[i] <= tol);
    if (use.length < EDGE.points * EDGE.minInliers) return null;
  }
  return { a: [a[0] + n[0] * fit.alpha, a[1] + n[1] * fit.alpha], b: [b[0] + n[0] * (fit.alpha + fit.beta * len), b[1] + n[1] * (fit.alpha + fit.beta * len)] };
}

function meet(p1, p2, p3, p4) {
  const d1 = [p2[0] - p1[0], p2[1] - p1[1]], d2 = [p4[0] - p3[0], p4[1] - p3[1]], den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((p3[0] - p1[0]) * d2[1] - (p3[1] - p1[1]) * d2[0]) / den;
  return [p1[0] + d1[0] * t, p1[1] + d1[1] * t];
}

/**
 * Уточнить рамку карты по краям на фото в полном разрешении. quad — TL, TR, BR, BL в пикселях фото.
 * Сторона без уверенного края остаётся прежней; если угол уходит дальше maxMove ширины — рамка не меняется.
 */
export function refineEdges(img, quad, { rounds = 2 } = {}) {
  const at = colorAt(img);
  let q = quad.map(p => p.slice());
  const wid0 = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
  for (let r = 0; r < rounds; r++) {
    const wid = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), range = r ? EDGE.fine : EDGE.range;
    const L = [0, 1, 2, 3].map(i => fitSide(at, q[i], q[(i + 1) % 4], wid, range) || { a: q[i], b: q[(i + 1) % 4] });
    const nq = [0, 1, 2, 3].map(i => { const A = L[(i + 3) % 4], B = L[i]; return meet(A.a, A.b, B.a, B.b); });
    if (nq.some(p => !p || !Number.isFinite(p[0]))) break;
    q = nq;
  }
  return q.some((p, i) => Math.hypot(p[0] - quad[i][0], p[1] - quad[i][1]) > EDGE.maxMove * wid0) ? quad : q;
}

// ---------- Пустые карманы ----------
// В пустом кармане биндера нет рисунка и текста: внутри рамки — ровный фон листа, плёнка и блик (плавные перепады).
// Текстура — средний перепад яркости соседних точек сетки 32×45 внутри рамки (без каймы). Сравнивается с медианой
// найденных по краям карт той же страницы: так не важны освещение, размытие и размер карт на фото.
// Достроенная ячейка сетки (inferred) с текстурой ниже ratio медианы — пустой карман; найденная по краям — ниже
// strict (рамку дали края кармана). На валидации: пустые 0.01–0.37, достроенные карты ≥ 0.78, найденные карты ≥ 0.41.
export const POCKET = { gw: 32, gh: 45, ratio: 0.5, strict: 0.25, minCards: 3 };

/** Средний перепад яркости внутри рамки quad (пиксели фото, TL, TR, BR, BL). */
export function texture(img, quad) {
  const at = colorAt(img), { gw, gh } = POCKET, g = new Float64Array(gw * gh), c = [0, 0, 0];
  const [tl, tr, br, bl] = quad;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const u = 0.08 + 0.84 * (x + 0.5) / gw, v = 0.06 + 0.88 * (y + 0.5) / gh;
    const px = (tl[0] * (1 - u) + tr[0] * u) * (1 - v) + (bl[0] * (1 - u) + br[0] * u) * v;
    const py = (tl[1] * (1 - u) + tr[1] * u) * (1 - v) + (bl[1] * (1 - u) + br[1] * u) * v;
    g[y * gw + x] = at(px, py, c) === 1 ? c[0] : (299 * c[0] + 587 * c[1] + 114 * c[2]) / 1000;
  }
  let s = 0, n = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    if (x + 1 < gw) { s += Math.abs(g[i + 1] - g[i]); n++; }
    if (y + 1 < gh) { s += Math.abs(g[i + gw] - g[i]); n++; }
  }
  return s / n;
}

/** Убрать пустые карманы. list — рамки детектора, quadOf(f) — рамка в пикселях фото. */
export function dropEmptyPockets(img, list, quadOf) {
  const tex = list.map(f => texture(img, quadOf(f)));
  const ref = tex.filter((_, i) => !list[i].inferred).sort((a, b) => a - b);
  if (ref.length < POCKET.minCards) return list;
  const med = ref[ref.length >> 1];
  return list.filter((f, i) => tex[i] >= (f.inferred ? POCKET.ratio : POCKET.strict) * med);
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
  const scale = q => q.map(([x, y]) => [x / small.k, y / small.k]);
  let found = readingOrder(completeGrid(select(candidates(lines, small.w, small.h)), small.w, small.h));
  if (opts.pockets !== false) found = dropEmptyPockets(img, found, f => scale(f.quad));
  return found.map(f => {
    const toPhoto = q => (opts.refine === false ? scale(q) : refineEdges(img, scale(q)));
    const quad = toPhoto(f.quad), [x0, y0, x1, y1] = bbox(quad);
    const n = v => Math.round(Math.max(0, Math.min(1000, v)));
    return { quad, portrait: f.portrait, score: +f.score.toFixed(3), inferred: !!f.inferred,
      alts: (f.alts || []).map(a => toPhoto(a.quad)),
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
