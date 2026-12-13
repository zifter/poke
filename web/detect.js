// Local card finding in a photo, offline and without libraries: a single card or a 3×3 binder page.
// The photo is processed only in the memory of the current operation and is never saved.
//
// Algorithm (on a copy of the photo downscaled to WORK pixels):
//   1. Sobel over R, G, B (the channel with the strongest difference is taken) + non-maximum suppression.
//   2. A Hough transform voting only along the gradient direction → lines.
//      The tops of cards in one row lie on one line, so weak edges are confirmed by neighbors.
//   3. For each line — prefix sums of "support" (whether there is an edge of the same direction nearby),
//      so that the support share of any segment between corners is computed in O(1).
//   4. A quadrilateral = two nearly parallel lines × two nearly perpendicular ones. What remains are
//      upright ones with the 63:88 card aspect ratio (with a perspective tolerance) whose sides rest on edges
//      of the same polarity.
//   5. Selection: "blocks" of several cards (2×2 and 3×3 have the same aspect ratio!) and card halves are dropped,
//      then greedy overlap suppression; a second pass looks for more cards beyond the best candidates (secondPass);
//      gaps in the grid are completed from the lines of neighboring cards, per page on a two-page spread (splitPages),
//      cells without artwork (an empty pocket) are removed by the texture inside the frame (dropEmptyPockets).
//      With at most two frames (a single card), a card partly covered by another card gets a three-side frame: two
//      parallel lines and one across them, the hidden side placed by 63:88 (partialCandidates, withPartial).
//      Each card keeps fallback frames: the final choice is made by matching against the catalog (phash.js); a frame that
//      misses 63:88 also keeps larger frames of the same place that fit it (fitAlts: a dark card bottom in a sleeve).
//   6. Frames are refined by edges on the full-resolution photo (refineEdges): Hough on the WORK px copy is off
//      by ~1% of the card width, while the number strip (numstrip.js) needs fractions of a percent.
// Works in Node too (tools/test_detect.py): the input is a pixel array, no canvas.

export const CARD = 63 / 88;
export const WORK = 512;
const RATIO_TOL = 0.13;   // deviation of the aspect ratio from 63:88, allowing for perspective
const PAR_TOL = 12;       // degrees between "parallel" sides
const MIN_SIDE = 0.1;     // the short card side ≥ 10% of the photo's smaller side
const ALTS = 8;           // fallback frames per card for matching against the catalog
// A card frame that misses the 63:88 ratio has usually taken an inner line for a side: the weakness bar of a card whose
// bottom border is dark in a sleeve, an artwork edge. Frames of the same place that fit the ratio closely score lower (their
// dark side has little contrast) and fall behind the ALTS best-scoring variants of the wrong line, so a few of them are added
// as fallback frames of their own; matching against the catalog decides (owner's sleeve photo of Seel MEP 116: 5th, d=80 → top-1, d=56).
export const FIT = { alts: 3, tol: 0.03, iou: 0.5, score: 0.75 };

/** RGBA/RGB → Float32 brightness (the same formula as the index). */
export function grayOf(data, w, h, channels = 4) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; j < g.length; i += channels, j++) g[j] = (299 * data[i] + 587 * data[i + 1] + 114 * data[i + 2]) / 1000;
  return g;
}

/**
 * Downscaled channels for edge finding. img: { data (RGBA/RGB bytes), width, height, channels = 4 }
 * or { gray, width, height }. Color is needed: a yellow border on a light gray sheet barely differs
 * in brightness but differs a lot in the blue channel.
 */
export function smallPlanes(img, maxSide = WORK) {
  const { width: w, height: h } = img, ch = img.gray ? 1 : img.channels || 4;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), np = img.gray ? 1 : 3;
  const planes = Array.from({ length: np }, () => new Float32Array(W * H)), xi = new Int32Array(w);
  // Photo columns that fall into column X of the copy: [x0[X], x0[X + 1]); pixels per cell = column width × row count.
  // For byte pixels the sums are integers < 2^24, so summing a row segment and then the rows matches
  // the old per-pixel Float32 summation bit for bit.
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
  // Row and frame edges separately, the middle without branches (the same formula, the same result).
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

/** Edges: orient[i] = gradient direction (dark to light) 0..359° or -1. */
export function edges(planes, w, h) {
  const n = w * h, mag = new Float32Array(n), bs = planes.map(p => blur(p, w, h)), np = bs.length;
  // For each pixel — the channel with the strongest difference (and its direction), all channels in one pass.
  // The winner is picked by a fast √(gx²+gy²); Math.hypot (as before) — only for nearly equal magnitudes
  // and for the final magnitude, the angle — only for pixels above the threshold: the same result, many times faster.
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
  // The threshold comes from the distribution: film and dim light lower the contrast, so it is relative.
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

/** Hough: lines {t (°), r, votes}. */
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
  // Because of ρ rounding, a slanted line spreads its votes over 2 neighboring cells — smooth along ρ.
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
    // Repeats across the 0/180° boundary: (t, r) ≡ (t ± 180, −r).
    if (lines.some(l => angDiff(l.t, p.t) <= 2 && Math.abs((Math.abs(l.t - p.t) > 90 ? -l.r : l.r) - p.r) <= 3)) continue;
    lines.push(p);
    if (lines.length >= maxLines) break;
  }
  return lines;
}

/**
 * Prefix sums of support along a line: the point p(s) = r·n + s·d, s ∈ [−D, D].
 * Separately for two polarities: brighter on the +n side (pos) or on the −n side (neg).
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
 * The share of the line segment between points p and q that rests on edges (6% at each end is not counted — corners).
 * inner — a point inside the card; bright = true: brighter inside than outside.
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
/** Width / height of a frame (TL, TR, BR, BL): the mean of opposite sides. */
export function ratioOf(q) {
  return (dist(q[0], q[1]) + dist(q[3], q[2])) / (dist(q[0], q[3]) + dist(q[1], q[2]));
}

export function bbox(q) {
  const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
/** IoU of rectangles [x0, y0, x1, y1]. */
export function iou(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const i = ix * iy, u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
}
/** Intersection relative to the smaller frame: a detail inside a card conflicts with the card. */
function clash(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const m = Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
  return iou(a, b) > 0.2 || (m > 0 && ix * iy / m > 0.5);
}
const inside = (a, b, tol) => a[0] >= b[0] - tol && a[1] >= b[1] - tol && a[2] <= b[2] + tol && a[3] <= b[3] + tol;

/** Corners around the circle → TL, TR, BR, BL (y down). */
export function orderQuad(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  // A stable insertion sort by angle (like the old sort with atan2 in the comparator, but atan2 once per point).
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

/** Checks a quadrilateral from lines a ∥ b and c ∥ d; null if it does not look like a card. */
// Corners are scalars (X, Y); arrays are created only for those that pass all checks: the function is called ~10⁵ times per page.
// The arithmetic is the same as in the old array version (cross, convex, dist, coverage) — the result is bit-for-bit the same.
// Intersections of all ordered line pairs (like cross(a, b)) are computed once: X, Y and validity (exists and not off-frame).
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
  // Checks that do not depend on which side becomes the top (the sides of p are those of q, shifted around the circle) —
  // before orderQuad: almost all line combinations are filtered out here.
  const s0 = Math.hypot(QX[0] - QX[1], QY[0] - QY[1]), s1 = Math.hypot(QX[1] - QX[2], QY[1] - QY[2]);
  const s2 = Math.hypot(QX[2] - QX[3], QY[2] - QY[3]), s3 = Math.hypot(QX[3] - QX[0], QY[3] - QY[0]);
  if (Math.min(s0, s2) / Math.max(s0, s2) < 0.72 || Math.min(s1, s3) / Math.max(s1, s3) < 0.72) return null;
  const A = (s0 + s2) / 2, B = (s1 + s3) / 2;
  if ((Math.abs(A / B / CARD - 1) > RATIO_TOL || A < minSide) && (Math.abs(B / A / CARD - 1) > RATIO_TOL || B < minSide)) return null;
  // Polarity is the same for all sides: the card border is brighter (or darker) than the background on all sides.
  // This rejects a "card + gap + edge of the neighbor" frame: its sides have opposite polarity.
  const ix = (QX[0] + QX[2]) / 2, iy = (QY[0] + QY[2]) / 2;
  const a1 = coverageXY(c, QX[0], QY[0], QX[1], QY[1], ix, iy, true), b1 = coverageXY(b, QX[1], QY[1], QX[2], QY[2], ix, iy, true);
  const cc1 = coverageXY(d, QX[2], QY[2], QX[3], QY[3], ix, iy, true), d1 = coverageXY(a, QX[3], QY[3], QX[0], QY[0], ix, iy, true);
  const a2 = coverageXY(c, QX[0], QY[0], QX[1], QY[1], ix, iy, false), b2 = coverageXY(b, QX[1], QY[1], QX[2], QY[2], ix, iy, false);
  const cc2 = coverageXY(d, QX[2], QY[2], QX[3], QY[3], ix, iy, false), d2 = coverageXY(a, QX[3], QY[3], QX[0], QY[0], ix, iy, false);
  // A sleeve with a light edge can flip the polarity of one side, so inconsistency is
  // a penalty, not a ban; matching against the catalog settles the disputed frames in the end.
  const t1 = a1 + b1 + cc1 + d1, t2 = a2 + b2 + cc2 + d2, bright = t1 >= t2;
  const ca = Math.max(a1, a2), cb = Math.max(b1, b2), cc = Math.max(cc1, cc2), cd = Math.max(d1, d2), sc = ca + cb + cc + cd;
  const mean = sc / 4, min = Math.min(ca, cb, cc, cd), mixed = (sc - Math.max(t1, t2)) / 4;
  if (mean < 0.5 || min < 0.22) return null;
  const cov = [ca, cb, cc, cd];
  const q = orderQuad([0, 1, 2, 3].map(k => [QX[k], QY[k]]));
  const top = dist(q[0], q[1]), right = dist(q[1], q[2]), bottom = dist(q[2], q[3]), left = dist(q[3], q[0]);
  if (Math.min(top, bottom) / Math.max(top, bottom) < 0.72 || Math.min(left, right) / Math.max(left, right) < 0.72) return null;
  // Upright cards only: a page and cards are shot upright, while "sideways cards"
  // inside a real one (top down to the bottom of the artwork, a text block, the artwork window) give false frames.
  // Gemini finds a card lying sideways.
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
    // angDiff without a modulo: both angles are in [0, 180).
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

// Selection works on the POOL best frames by score (near-duplicates of a card are its fallback frames). On a busy two-page
// spread there are ~20k candidates and the best few hundred are variants of a few cards, which crowds the other cards out of the
// pool entirely. So a second pass (secondPass) looks at up to EXTRA further frames, at most PER_PLACE nearly identical ones
// (IoU > 0.7) per place, away from the cards already found, and adds card-sized frames from there.
const POOL = 600, EXTRA = 600, PER_PLACE = 12;
// A second-pass frame must score at least this share of the median first-pass card (lower is the noise of an artwork or a sleeve).
export const SECOND_SCORE = 0.65;
function extraPool(cands, taken) {
  const out = [], cell = 24, grid = new Map(), key = (x, y) => (x << 16) | y;
  const place = c => {
    const cx = ((c.box[0] + c.box[2]) / 2 / cell) | 0, cy = ((c.box[1] + c.box[3]) / 2 / cell) | 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const r of grid.get(key(cx + dx, cy + dy)) || []) if (iou(r.box, c.box) > 0.7) return r;
    const r = { box: c.box, n: 0 }, k = key(cx, cy);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(r);
    return r;
  };
  for (let i = POOL; i < cands.length && out.length < EXTRA; i++) {
    const c = cands[i];
    if (taken.some(k => clash(k.box, c.box))) continue;
    const r = place(c);
    if (r.n >= PER_PLACE) continue;
    r.n++;
    out.push(c);
  }
  return out;
}

/** More cards of the same page: card-sized frames of the found polarity in places the first pass left empty. */
function secondPass(cands, keep, trace = null) {
  if (keep.length < 3 || cands.length <= POOL) return keep;
  const area = keep.map(k => k.area).sort((a, b) => a - b)[keep.length >> 1];
  const score = keep.map(k => k.score).sort((a, b) => a - b)[keep.length >> 1];
  const bright = keep.filter(k => k.bright).length * 2 > keep.length;
  const picked = selectFrom(extraPool(cands, keep), trace, 2);
  const more = picked
    .filter(c => c.bright === bright && c.area >= 0.6 * area && c.area <= 1.6 * area && c.score >= SECOND_SCORE * score && !keep.some(k => clash(k.box, c.box)));
  for (const c of more) c.second = true;
  if (trace) for (const c of picked) trace.fate.set(c, { fate: c.second ? 'second' : 'secondWeak', pass: 2 });
  return keep.concat(more);
}

function select(cands, trace = null) {
  cands.sort((a, b) => b.score - a.score);
  return secondPass(cands, selectFrom(cands.slice(0, POOL), trace, 1), trace);
}

/**
 * The fate of every frame in the pool (only with a trace: the studio's "How Poke saw it" view, web/recog-debug.js):
 * block, half, polarity, nested (an inner frame replaced by the outer one), size, overlap (lost the greedy choice) or kept.
 */
function traceFates(trace, pass, pool, { blocks, halves, polar, nested, sized, keep }) {
  const kept = new Set(keep), big = new Set(sized), inner = new Set(nested), same = new Set(polar);
  for (const c of pool) {
    const fate = blocks.has(c) ? 'block' : halves.has(c) ? 'half' : !same.has(c) ? 'polarity' : kept.has(c) ? 'kept'
      : inner.has(c) ? 'nested' : big.has(c) ? 'size' : 'overlap';
    trace.fate.set(c, { fate, pass });
  }
}

function selectFrom(pool, trace = null, pass = 1) {
  // A block of several cards (2×2, 3×3) has the same aspect ratio as a card. A block's sign is that it contains
  // corner cells: cards of the same orientation whose two adjacent sides coincide with the sides
  // of the block. Artwork details do not lie like that: the border separates them from the edge.
  const blocks = new Set();
  for (const A of pool) {
    const W = A.box[2] - A.box[0], H = A.box[3] - A.box[1], tx = 0.025 * W, ty = 0.025 * H;
    const corner = B => {
      const l = Math.abs(B.box[0] - A.box[0]) < tx, r = Math.abs(B.box[2] - A.box[2]) < tx;
      const t = Math.abs(B.box[1] - A.box[1]) < ty, b = Math.abs(B.box[3] - A.box[3]) < ty;
      return (l || r) && (t || b) && !(l && r) && !(t && b);
    };
    // A cell of an N×N block takes about 1/N of the width and height (minus the gap): 2×2 → 0.48, 3×3 → 0.31.
    const cell = B => { const fw = (B.box[2] - B.box[0]) / W, fh = (B.box[3] - B.box[1]) / H; return fw >= 0.27 && fw <= 0.52 && fh >= 0.27 && fh <= 0.52; };
    const inner = pool.filter(B => B !== A && cell(B) &&
      B.score >= 0.8 * A.score && inside(B.box, A.box, Math.max(tx, ty)) && corner(B));
    let found = false;
    for (let i = 0; i < inner.length && !found; i++) for (let j = i + 1; j < inner.length && !found; j++)
      if (iou(inner[i].box, inner[j].box) < 0.1 && Math.min(inner[i].area, inner[j].area) >= 0.7 * Math.max(inner[i].area, inner[j].area)) found = true;
    if (found) blocks.add(A);
  }
  // A greedy choice by side support with an area correction: inner artwork lines (the bottom of the artwork window,
  // text strips) lie on one line across the whole row and give false frames smaller than a card.
  // The bottom of the artwork window splits a card into two "sideways cards" (top and text). A frame whose
  // three sides coincide with the sides of a larger card frame is half a card, not a card.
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
  // Cards in one photo lie on one background: with a clear majority, drop frames of the other polarity
  // (a frame from the edges of neighboring cards across a gap is "darker inside").
  for (const key of ['bright']) {
    const yes = keep.filter(c => c[key]).length;
    if (keep.length >= 3 && (yes * 3 >= keep.length * 2 || yes * 3 <= keep.length)) {
      const want = yes * 2 > keep.length;
      keep = greedy(free.filter(c => c[key] === want));
      free.splice(0, free.length, ...free.filter(c => c[key] === want));
    }
  }
  const polar = trace && free.slice(), nested = [];
  // Nested nearly identical frames (the outer card edge and the inner border) — take the outer one.
  for (let i = 0; i < keep.length; i++) {
    const k = keep[i];
    const outer = free.filter(c => c.bright === k.bright && c.area > k.area && c.area <= 1.3 * k.area && iou(c.box, k.box) > 0.7 &&
      c.score >= k.score - 0.02 && keep.every(o => o === k || !clash(o.box, c.box)))
      .sort((a, b) => b.area - a.area)[0];
    if (outer) { if (trace) nested.push(keep[i]); keep[i] = outer; }
  }
  const sized = trace && keep.slice();
  // Much smaller than the neighbors — most likely an artwork detail.
  if (keep.length >= 3) {
    const med = keep.map(k => k.area).sort((a, b) => a - b)[keep.length >> 1];
    keep = keep.filter(k => k.area >= 0.45 * med && k.area <= 2.2 * med);
  }
  // Alternative frames of the same place: the final choice is made by matching against the catalog (pickQuads),
  // which tells the card edge from the collinear bottom of a neighbor card's artwork.
  for (const k of keep) {
    // Diverse ones: those nearly coinciding with already taken ones (all corners closer than 1.5% of the diagonal) are skipped.
    const diag = Math.hypot(k.box[2] - k.box[0], k.box[3] - k.box[1]), near = (a, b) => a.quad.every((p, i) => dist(p, b.quad[i]) < 0.015 * diag);
    k.alts = [];
    for (const c of free.filter(c => c !== k && iou(c.box, k.box) > 0.25).sort((a, b) => b.score - a.score)) {
      if (near(c, k) || k.alts.some(a => near(a, c))) continue;
      k.alts.push(c);
      if (k.alts.length >= ALTS) break;
    }
    k.alts.push(...fitAlts(k, free, near));
  }
  if (trace) traceFates(trace, pass, pool, { blocks, halves, polar, nested, sized, keep });
  return keep;
}

/**
 * Fallback frames that fit 63:88 (see FIT) for a kept frame k that misses it: larger frames of the same place, best score first.
 * near(a, b) — two frames nearly coincide (those already in k.alts are skipped). Frames are { quad, box, area, score }.
 */
export function fitAlts(k, free, near = () => false) {
  if (Math.abs(ratioOf(k.quad) / CARD - 1) <= FIT.tol) return [];
  const out = [];
  for (const c of free.filter(c => c !== k && c.area > k.area && iou(c.box, k.box) > FIT.iou && c.score >= FIT.score * k.score &&
    Math.abs(ratioOf(c.quad) / CARD - 1) <= FIT.tol).sort((a, b) => b.score - a.score)) {
    if (near(c, k) || (k.alts || []).concat(out).some(a => near(a, c))) continue;
    out.push(c);
    if (out.length >= FIT.alts) break;
  }
  return out;
}

/**
 * Binder grid: missing cells from the lines of cards in the same row and column. A two-page spread (two binder pages
 * side by side) is split at the widest gap between card columns and each page is completed on its own: the pages are
 * shifted against each other, so a row of one page does not continue on the other.
 */
function completeGrid(found, w, h) {
  const pages = splitPages(found);
  if (pages.length < 2) return completeGridPage(found, w, h);
  let out = [];
  for (const p of pages) out = out.concat(completeGridPage(p, w, h, out.concat(found)));
  return out;
}

/** Cards of a two-page spread → [left page, right page]; one page → [found]. */
export function splitPages(found) {
  if (found.length < 4) return [found];
  const mw = found.map(f => f.box[2] - f.box[0]).sort((a, b) => a - b)[found.length >> 1];
  const cx = f => (f.box[0] + f.box[2]) / 2;
  const xs = found.map(cx).sort((a, b) => a - b), cols = [];
  for (const x of xs) { const c = cols[cols.length - 1]; if (c && x - c.last < 0.5 * mw) { c.last = x; c.n++; c.sum += x; } else cols.push({ last: x, n: 1, sum: x }); }
  if (cols.length < 4) return [found];
  const centers = cols.map(c => c.sum / c.n), gaps = centers.slice(1).map((v, i) => v - centers[i]);
  let k = 0;
  gaps.forEach((g, i) => { if (g > gaps[k]) k = i; });
  const rest = gaps.filter((_, i) => i !== k).sort((a, b) => a - b), med = rest[rest.length >> 1];
  // The page gap (the binder rings and two sleeve margins) is clearly wider than the pitch between pockets; each page keeps ≥ 2 columns.
  if (!(gaps[k] >= 1.3 * med) || k < 1 || k > cols.length - 3) return [found];
  const cut = (centers[k] + centers[k + 1]) / 2;
  return [found.filter(f => cx(f) < cut), found.filter(f => cx(f) >= cut)];
}

function completeGridPage(found, w, h, others = found) {
  if (found.length < 3) return found;
  const sides = f => {
    // Card lines: two "vertical" and two "horizontal" by position in the photo.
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
    if (out.some(o => clash(o.box, box)) || others.some(o => clash(o.box, box))) continue;
    out.push({ quad: q, portrait: true, score: 0, cov: [], lines: [c.L, c.R, r.T, r.B], area: polyArea(q), box, inferred: true });
  }
  return out;
}

// ---------- A card partly covered by another card ----------
// Two cards in one blister, a card lying over another: one side of the lower card is hidden, so no four-line frame forms
// and the detector keeps details of the visible part instead (an artwork window, the text box), often as two false frames.
// A three-side frame is two parallel lines and one line across them that rest on edges; the hidden fourth side is placed by
// the 63:88 ratio (the pair's distance gives the other side's length). It is tried only when the first pass keeps at most
// maxKeep frames (single-card photos, not binder pages), and it replaces the kept frames it encloses when they are much
// smaller than a card there (the visible details). A lone enclosed frame stays as its fallback frame, so matching against
// the catalog still picks it when it was the card (a card lying on a larger rectangle).
export const PARTIAL = { lines: 90, maxKeep: 2, across: 0.7, along: 0.45, mean: 0.65, enclose: 0.6, penalty: 0.1, alts: 4 };

export function partialCandidates(lines, w, h) {
  const minSide = MIN_SIDE * Math.min(w, h), cx = w / 2, cy = h / 2, out = [];
  const L = lines.slice().sort((a, b) => b.votes - a.votes).slice(0, PARTIAL.lines), vert = l => Math.abs(l.c) > Math.abs(l.s);
  const mx = 0.03 * w, my = 0.03 * h, off = p => p[0] < -mx || p[1] < -my || p[0] > w + mx || p[1] > h + my;
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const A = L[i], B = L[j];
    if (angDiff(A.t, B.t) > PAR_TOL || vert(A) !== vert(B)) continue;
    const flip = Math.abs(A.t - B.t) > 90 ? -1 : 1;
    const sep = Math.abs((cx * A.c + cy * A.s - A.r) - flip * (cx * B.c + cy * B.s - B.r));
    if (sep < minSide) continue;
    // A and B are the card's sides (the height follows from the width) or its top and bottom (the width from the height).
    const len = vert(A) ? sep / CARD : sep * CARD;
    for (const C of L) {
      if (C === A || C === B || angDiff(C.t, A.t) < 90 - PAR_TOL) continue;
      const ac = cross(A, C), bc = cross(B, C);
      if (!ac || !bc || off(ac) || off(bc)) continue;
      for (const sg of [1, -1]) {
        const E = { t: C.t, c: C.c, s: C.s, r: C.r + sg * len }, ae = cross(A, E), be = cross(B, E);
        if (!ae || !be || off(ae) || off(be)) continue;
        const q = orderQuad([ac, bc, be, ae]), ix = (ac[0] + be[0]) / 2, iy = (ac[1] + be[1]) / 2;
        const cov = bright => [coverageXY(C, ac[0], ac[1], bc[0], bc[1], ix, iy, bright),
          coverageXY(A, ac[0], ac[1], ae[0], ae[1], ix, iy, bright), coverageXY(B, bc[0], bc[1], be[0], be[1], ix, iy, bright)];
        const c1 = cov(true), c2 = cov(false), bright = c1[0] + c1[1] + c1[2] >= c2[0] + c2[1] + c2[2], [cc, ca, cb] = bright ? c1 : c2;
        const mean = (cc + ca + cb) / 3;
        // The side across from the hidden one is whole; the two along it may be cut where the other card starts.
        if (cc < PARTIAL.across || Math.min(ca, cb) < PARTIAL.along || mean < PARTIAL.mean) continue;
        const top = dist(q[0], q[1]), bottom = dist(q[2], q[3]), left = dist(q[3], q[0]), right = dist(q[1], q[2]);
        const W = (top + bottom) / 2, ratio = W / ((left + right) / 2);
        if (Math.abs(ratio / CARD - 1) > RATIO_TOL || W < minSide) continue;
        out.push({ quad: q, portrait: true, bright, score: mean - PARTIAL.penalty, cov: [cc, ca, cb], lines: [A, B, C, E],
          area: polyArea(q), box: bbox(q), partial: true });
      }
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * Kept frames with a three-side frame (see PARTIAL) where it encloses kept frames much smaller than a card. Two or more
 * enclosed frames are pieces of one card: the three-side frame takes their place, the pieces stay its fallback frames.
 * A single enclosed frame stays: the three-side frame becomes its fallback frame. Matching against the catalog decides.
 */
export function withPartial(keep, parts) {
  for (const P of parts) {
    const tol = 0.03 * (P.box[2] - P.box[0]);
    const enclosed = keep.filter(f => inside(f.box, P.box, tol) && f.area <= PARTIAL.enclose * P.area);
    // Another kept frame may lie across it (the covering card), but not inside it (then P is wrong) or around it.
    if (!enclosed.length || keep.some(f => !enclosed.includes(f) && (inside(f.box, P.box, tol) || inside(P.box, f.box, tol)))) continue;
    const diag = Math.hypot(P.box[2] - P.box[0], P.box[3] - P.box[1]), near = (a, b) => a.quad.every((p, i) => dist(p, b.quad[i]) < 0.015 * diag);
    const variants = [P];
    for (const c of parts) {
      if (variants.length > PARTIAL.alts || c === P || iou(c.box, P.box) < 0.7 || variants.some(a => near(a, c))) continue;
      variants.push(c);
    }
    if (enclosed.length === 1) {
      enclosed[0].alts = (enclosed[0].alts || []).concat(variants);
      return keep;
    }
    P.alts = variants.slice(1).concat(enclosed.flatMap(f => [f, ...(f.alts || [])]));
    const out = keep.filter(f => !enclosed.includes(f));
    out.splice(keep.indexOf(enclosed[0]), 0, P);
    return out;
  }
  return keep;
}

// ---------- Refining the frame on the full-resolution photo ----------
// Hough on the WORK px copy gives corners accurate to ~1% of the card width, while the number strip (numstrip.js) and the hashes need
// fractions of a percent. Each side is refined separately: points are taken along it, at each a color profile along the normal,
// the edge is the maximum difference (fitted with a parabola), and a line is fitted through the points with outlier rejection.
// Corners are the line intersections. The rounded card corners (≈5% of the width) do not get into the points.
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

/** Side a→b: an offset α + β·τ along the outer normal (τ — the distance from a), or null if no edge is found. */
function fitSide(at, a, b, wid, range) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n = [u[1], -u[0]];
  const s = Math.max(0.5, wid / EDGE.res), R = Math.max(2 * s, range * wid), K = Math.ceil(R / s) + 1;
  const prof = new Float64Array(2 * K + 1), c0 = [0, 0, 0], cols = Array.from({ length: 2 * K + 1 }, () => new Float64Array(3));
  const pts = [], DT = [-1.5 * s, 0, 1.5 * s];   // smoothing along the edge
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
      const sc = prof[k + K] * (1 - 0.3 * (k * s / R) ** 2);   // with an equal difference — closer to the previous line
      if (sc > best) { best = sc; bk = k; }
    }
    if (prof[bk + K] < 12 || bk <= -K + 1 || bk >= K - 1) continue;   // a weak edge or hit the search bound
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
 * Refine a card frame by its edges on the full-resolution photo. quad — TL, TR, BR, BL in photo pixels.
 * A side without a confident edge stays as it was; if a corner moves more than maxMove of the width, the frame does not change.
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

// ---------- Empty pockets ----------
// An empty binder pocket has no artwork or text: inside the frame there is the even sheet background, film and glare (smooth differences).
// Texture is the mean brightness difference between neighboring points of a 32×45 grid inside the frame (without the border). It is compared with the median
// of the edge-found cards on the same page: so lighting, blur and the size of cards in the photo do not matter.
// A completed grid cell (inferred) with texture below ratio of the median is an empty pocket; an edge-found one — below
// strict (the frame came from the pocket edges). On validation: empty 0.01–0.37, completed cards ≥ 0.78, found cards ≥ 0.41.
export const POCKET = { gw: 32, gh: 45, ratio: 0.5, strict: 0.25, minCards: 3 };

/** The mean brightness difference inside the quad frame (photo pixels, TL, TR, BR, BL). */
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

/** Remove empty pockets. list — detector frames, quadOf(f) — the frame in photo pixels. */
export function dropEmptyPockets(img, list, quadOf, trace = null) {
  const tex = list.map(f => texture(img, quadOf(f)));
  const ref = tex.filter((_, i) => !list[i].inferred).sort((a, b) => a - b);
  if (trace) trace.pockets = { tex: new Map(list.map((f, i) => [f, tex[i]])), med: ref.length >= POCKET.minCards ? ref[ref.length >> 1] : null };
  if (ref.length < POCKET.minCards) return list;
  const med = ref[ref.length >> 1];
  return list.filter((f, i) => tex[i] >= (f.inferred ? POCKET.ratio : POCKET.strict) * med);
}

/** Reading order: rows top to bottom, left to right within a row. */
function readingOrder(list) {
  if (!list.length) return list;
  const mh = list.map(f => f.box[3] - f.box[1]).sort((a, b) => a - b)[list.length >> 1];
  const cy = f => (f.box[1] + f.box[3]) / 2, cx = f => (f.box[0] + f.box[2]) / 2;
  const sorted = list.slice().sort((a, b) => cy(a) - cy(b)), rows = [];
  for (const f of sorted) { const r = rows[rows.length - 1]; if (r && cy(f) - cy(r[0]) < 0.5 * mh) r.push(f); else rows.push([f]); }
  return rows.flatMap(r => r.sort((a, b) => cx(a) - cx(b)));
}

/**
 * Finding cards. img — photo pixels (see smallPlanes). Returns
 * [{ quad: [[x,y]×4] TL,TR,BR,BL in photo pixels, portrait, score, inferred, box2d: [ymin,xmin,ymax,xmax] 0..1000 }].
 */
export function detectCards(img, opts = {}) {
  const { width: w, height: h } = img, small = smallPlanes(img, opts.work || WORK);
  const orient = edges(small.planes, small.w, small.h);
  const lines = houghLines(orient, small.w, small.h).map(l => support(l, orient, small.w, small.h));
  const scale = q => q.map(([x, y]) => [x / small.k, y / small.k]);
  // opts.trace — an object the studio's debug view passes (web/recog-debug.js); the app never does, so nothing is kept.
  const trace = opts.trace ? Object.assign(opts.trace, { fate: new Map() }) : null;
  const cands = candidates(lines, small.w, small.h);
  let kept = select(cands, trace);
  if (kept.length <= PARTIAL.maxKeep && opts.partial !== false) kept = withPartial(kept, partialCandidates(lines, small.w, small.h));
  const grid = completeGrid(kept, small.w, small.h);
  let found = readingOrder(grid);
  if (opts.pockets !== false) found = dropEmptyPockets(img, found, f => scale(f.quad), trace);
  if (trace) traceDetect(trace, { small, orient, lines, cands, grid, found, scale });
  return found.map(f => {
    const toPhoto = q => (opts.refine === false ? scale(q) : refineEdges(img, scale(q)));
    const quad = toPhoto(f.quad), [x0, y0, x1, y1] = bbox(quad);
    const n = v => Math.round(Math.max(0, Math.min(1000, v)));
    return { quad, portrait: f.portrait, score: +f.score.toFixed(3), inferred: !!f.inferred, ...(f.second ? { second: true } : {}),
      alts: (f.alts || []).map(a => toPhoto(a.quad)),
      box2d: [n(y0 / h * 1000), n(x0 / w * 1000), n(y1 / h * 1000), n(x1 / w * 1000)] };
  });
}

/** The detector trace in photo pixels: the working copy, edges, lines, every ranked frame with its fate, the texture check. */
function traceDetect(trace, { small, orient, lines, cands, grid, found, scale }) {
  const kept = new Set(found), P = trace.pockets;
  for (const f of grid) {
    if (f.inferred) trace.fate.set(f, { fate: 'grid', pass: 1 });
    if (!kept.has(f)) trace.fate.set(f, { fate: 'empty', pass: trace.fate.get(f)?.pass || 1, was: trace.fate.get(f)?.fate });
  }
  const frames = [...trace.fate].map(([c, v]) => ({ quad: scale(c.quad), ...v, score: +c.score.toFixed(3), bright: c.bright,
    ...(P?.tex.has(c) ? { tex: +P.tex.get(c).toFixed(2) } : {}) }));
  Object.assign(trace, {
    work: { planes: small.planes, w: small.w, h: small.h, k: small.k }, orient,
    lines: lines.map(l => ({ t: l.t, r: l.r / small.k, votes: l.votes })),
    total: cands.length, frames,
    pocket: P ? { med: P.med, ratio: POCKET.ratio, strict: POCKET.strict, minCards: POCKET.minCards } : null,
  });
  delete trace.fate; delete trace.pockets;
}

/** A Gemini frame [ymin, xmin, ymax, xmax] (0..1000) → a quadrilateral in pixels. */
export function quadFromBox(box, w, h) {
  const [y0, x0, y1, x1] = box.map(Number);
  const X0 = x0 / 1000 * w, X1 = x1 / 1000 * w, Y0 = y0 / 1000 * h, Y1 = y1 / 1000 * h;
  return [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]];
}

// ---------- Browser ----------

/** A photo (Blob) → pixels and brightness in the memory of the current operation. Nothing is saved. */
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
