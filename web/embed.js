// A color descriptor of the card for local photo recognition — complements the artwork dHash (phash.js).
// A rectified card → a 16×22 brightness grid + 8×11 chroma → an LDA projection (trained by tools/train_embed.py)
// → 64 numbers; the embed.json index has the projections of all cards (int8). Extraction must match Python
// (check: tools/test_embed.py). Works in Node too: arrays only, no canvas.

// The grid, subsampling and card area come from embed.json (grid, sub, inset) — that is how the index was trained.
export const OFFSETS = [[0, 0, 1], [0, 0, 0.95], [0, 0, 1.05]];

/** base64 → bytes: the built-in Uint8Array.fromBase64 where available, otherwise a loop over atob (faster than Uint8Array.from with a function). */
export function b64bytes(s) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(s);
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const f32 = b64 => new Float32Array(b64bytes(b64).buffer);

/** An index from the train_embed.py JSON. */
export function parseEmbed(json) {
  const raw = b64bytes(json.e);
  const pos = new Map(json.ids.map((id, i) => [id, i]));
  return { ids: json.ids, pos, dim: json.dim, mu: f32(json.mu), P: f32(json.P), scale: f32(json.scale),
    e: new Int8Array(raw.buffer), calib: json.calib, grid: json.grid, sub: json.sub, inset: json.inset };
}

/**
 * Photo pixels { data, width, height, channels } → a copy downscaled s times (s×s block means), RGB float.
 * Copies are cached in the src object itself for one photo parse and do not linger in memory.
 */
export function level(img, s, cache) {
  if (cache.has(s)) return cache.get(s);
  const { data, width: w, height: h } = img, ch = img.channels || 4, W = Math.floor(w / s), H = Math.floor(h / s);
  if (s === 1) { const lv = { p: data, w, h, c: ch }; cache.set(s, lv); return lv; } // no copy of the full photo
  const out = new Float32Array(W * H * 3), n = s * s;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let yy = y * s; yy < y * s + s; yy++) { let i = (yy * w + x * s) * ch; for (let k = 0; k < s; k++, i += ch) { r += data[i]; g += data[i + 1]; b += data[i + 2]; } }
    const o = (y * W + x) * 3; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
  }
  const lv = { p: out, w: W, h: H, c: 3 };
  cache.set(s, lv);
  return lv;
}

function homography(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) { const den = dx1 * dy2 - dx2 * dy1; g = (dx3 * dy2 - dx2 * dy3) / den; h = (dx1 * dy3 - dx3 * dy1) / den; }
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  return (u, v) => { const z = g * u + h * v + 1; return [(a * u + b * v + x0) / z, (d * u + e * v + y0) / z]; };
}

export function pickScale(E, quad) {
  const cw = Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]);
  let s = 1;
  while (cw / (2 * s) >= E.grid[0] * E.sub) s *= 2;
  return s;
}

/**
 * The mean RGB of the E.grid cells (subsampling E.sub, area E.inset) over the quad from level lv.
 * Float64Array (gw·gh·3), order: rows top to bottom, left to right within a row. Shared by the descriptor and the number strip.
 */
export function gridCells(E, lv, s, quad, dx = 0, dy = 0, sc = 1) {
  const [gw, gh] = E.grid, SUB = E.sub, INSET = E.inset, H = homography(quad.map(([x, y]) => [(x + 0.5) / s - 0.5, (y + 0.5) / s - 0.5]));
  const cells = new Float64Array(gw * gh * 3), { p, w, h, c: st } = lv;
  for (let yv = 0; yv < gh * SUB; yv++) {
    const v = 0.5 - sc / 2 + dy + (INSET[1] + ((Math.floor(yv / SUB) + (yv % SUB + 0.5) / SUB) / gh) * (INSET[3] - INSET[1])) * sc;
    for (let xu = 0; xu < gw * SUB; xu++) {
      const u = 0.5 - sc / 2 + dx + (INSET[0] + ((Math.floor(xu / SUB) + (xu % SUB + 0.5) / SUB) / gw) * (INSET[2] - INSET[0])) * sc;
      let [px, py] = H(u, v);
      px = Math.max(0, Math.min(w - 1.001, px)); py = Math.max(0, Math.min(h - 1.001, py));
      const xi = px | 0, yi = py | 0, fx = px - xi, fy = py - yi, i = (yi * w + xi) * st, j = i + w * st;
      const c = (Math.floor(yv / SUB) * gw + Math.floor(xu / SUB)) * 3;
      for (let k = 0; k < 3; k++) cells[c + k] += (p[i + k] * (1 - fx) + p[i + st + k] * fx) * (1 - fy) + (p[j + k] * (1 - fx) + p[j + st + k] * fx) * fy;
    }
  }
  for (let i = 0; i < cells.length; i++) cells[i] /= SUB * SUB;
  return cells;
}

/** The mean RGB of grid cells → descriptor features (order as in tools/train_embed.py). */
export function cellFeatures(E, lv, s, quad, dx = 0, dy = 0, sc = 1) {
  return cellsFeatures(E, gridCells(E, lv, s, quad, dx, dy, sc));
}

/** Mean grid cell colors (gridCells) → descriptor features; also used for reference images (web/backs.json). */
export function cellsFeatures(E, cells) {
  const [gw, gh] = E.grid, n = gw * gh, L = new Float64Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) { L[i] = (cells[i * 3] + cells[i * 3 + 1] + cells[i * 3 + 2]) / 3; m += L[i]; }
  m /= n;
  let sd = 0;
  for (let i = 0; i < n; i++) sd += (L[i] - m) ** 2;
  sd = Math.sqrt(sd / n) + 8;
  const hw = gw / 2, hh = gh / 2, out = new Float64Array(n + 2 * hw * hh);
  for (let i = 0; i < n; i++) out[i] = (L[i] - m) / sd;
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
    let r = 0, g = 0, b = 0;
    for (const [yy, xx] of [[2 * y, 2 * x], [2 * y, 2 * x + 1], [2 * y + 1, 2 * x], [2 * y + 1, 2 * x + 1]]) { const c = (yy * gw + xx) * 3; r += cells[c]; g += cells[c + 1]; b += cells[c + 2]; }
    const S = r + g + b + 120;
    out[n + y * hw + x] = r / S; out[n + hw * hh + y * hw + x] = g / S;
  }
  return out;
}

/** Features → the LDA projection (dim numbers). */
export function project(E, f) {
  const D = f.length, k = E.dim, y = new Float64Array(k);
  for (let i = 0; i < D; i++) { const v = f[i] - E.mu[i]; if (!v) continue; const row = i * k; for (let j = 0; j < k; j++) y[j] += v * E.P[row + j]; }
  return y;
}

/** Card projections by a quad for several frame shifts. img — photo pixels, cache — a Map of levels. */
export function embedQuad(E, img, quad, cache = new Map(), offsets = OFFSETS) {
  const s = pickScale(E, quad), lv = level(img, s, cache);
  return offsets.map(([dx, dy, sc]) => project(E, cellFeatures(E, lv, s, quad, dx, dy, sc)));
}

/**
 * Distances to all index cards on the "bits out of 256" scale, like dHash: median of same cards → 40, of different → 128.
 * qs — projections (several shifts); the distance to a card is the minimum over them. A Float32Array in E.ids order.
 */
export function embedDistances(E, qs) {
  const n = E.ids.length, k = E.dim, { e, scale } = E, out = new Float32Array(n).fill(Infinity);
  if (!E.fast?.embed(E, qs, out)) {
    for (const q of qs) {
      for (let i = 0, o = 0; i < n; i++, o += k) {
        let d = 0;
        for (let j = 0; j < k; j++) { const t = q[j] - e[o + j] * scale[j]; d += t * t; }
        if (d < out[i]) out[i] = d;
      }
    }
  }
  const { gen, imp } = E.calib;
  for (let i = 0; i < n; i++) out[i] = Math.max(0, Math.min(256, 40 + (Math.sqrt(out[i]) - gen) / (imp - gen) * 88));
  return out;
}
