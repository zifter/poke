// A perceptual hash of the card artwork: comparing a photo with catalog images without reading the small number.
// The phash.json index is built by tools/build_phash.py with the same algorithm (check: tools/test_phash.py).
// Hash: artwork window → 136×128 → brightness → 8×8 block means (17×16) → neighbor comparison = 256 bits.

import { t } from './i18n.js';
import { parseEmbed, embedQuad, embedDistances, b64bytes, cellsFeatures, project, gridCells, level, pickScale } from './embed.js';
import { parseStrip, stripDistances, refineByNumber } from './numstrip.js';

export const ART = [0.08, 0.11, 0.92, 0.52];
export const MID = [136, 128];
export const GRID = [17, 16];
const WORDS = 8; // 256 bits = 8 × uint32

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

/** An index from JSON {ids, h: base64}. */
export function parseIndex(json) {
  const raw = b64bytes(json.h);
  const pos = new Map(json.ids.map((id, i) => [id, i]));
  return { ids: json.ids, words: new Uint32Array(raw.buffer), pos };
}

/**
 * Recognition speedups (on by default; the result is the same, only the speed changes): simd — index search
 * on WASM SIMD (web/simd.js), worker — photo parsing in a Web Worker (web/recog-worker.js). Where the browser cannot, it falls back
 * to the old path (JS, main thread) by itself. For debugging: ?recog=js — neither, ?recog=simd or ?recog=worker — only one
 * (remembered on the device), ?recog=default — back to the default.
 */
export const RECOG_DEFAULT = 'simd,worker';
let forcedFlags = null;
/** Explicitly set flags (the worker gets them in a message from the main thread). */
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
  } catch { /* no localStorage (a worker without flags, private mode) — the default */ }
  if (v === null || v === '' || v === 'default') v = RECOG_DEFAULT;
  if (v === 'js' || v === 'off') v = '';
  return v.split(',').includes(name);
}
/** Enabled flags — to pass to the worker. */
export const recogFlags = () => ['simd', 'worker'].filter(recogFlag).join(',');

let indexP = null;
/**
 * Loaded only for photo recognition; the service worker caches the files as part of the shell.
 * embed.json (the color descriptor, web/embed.js) is optional: without it — dHash only, as before.
 */
export function loadIndex(url = 'phash.json', embedUrl = 'embed.json', stripUrl = 'strip.json', backsUrl = 'backs.json', energyUrl = 'energy.json') {
  if (!indexP) {
    const opt = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
    const emb = opt(embedUrl), strip = opt(stripUrl), backs = opt(backsUrl), energy = opt(energyUrl);
    indexP = fetch(url).then(r => { if (!r.ok) throw Error(t('photo.noIndex')); return r.json(); })
      .then(async j => withEnergy(withBacks(withStrip(withEmbed(parseIndex(j), await emb), await strip), await backs), await energy))
      .catch(err => { indexP = null; throw err; });
  }
  return indexP.then(withSimd);
}

/**
 * WASM SIMD with the simd flag: attached on the first load with the flag; with ?recog=js — detached (and re-attached later).
 * Without WASM SIMD (old Safari/WebView, CSP, a compile error) attachSimd returns false — JS stays.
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

/** Attach the descriptor index: only if its card list matches phash.json (they are built together). */
export function withEmbed(index, json) {
  if (json && json.ids?.length === index.ids.length && json.ids.every((id, i) => id === index.ids[i])) index.emb = parseEmbed(json);
  return index;
}

// Catalog artworks closer than SAME_ART dHash bits are one image (a reprint); like MAXD in tools/build_strip.py.
export const SAME_ART = 40;
export function catalogDistance(index, a, b) {
  const i = index.pos.get(a), j = index.pos.get(b);
  if (i === undefined || j === undefined) return 256;
  let d = 0;
  for (let w = 0; w < WORDS; w++) d += popcount(index.words[i * WORDS + w] ^ index.words[j * WORDS + w]);
  return d;
}

/** Attach the number strip index (numstrip.js, optional): cards missing from phash.json are ignored. */
export function withStrip(index, json) {
  if (json?.ids?.length && json.grid) index.strip = parseStrip(json);
  return index;
}

// ---------- Card backs (web/backs.json, tools/build_backs.py) ----------
// A card back in a pocket passes the detector and its nearest catalog card is a weak but shown match. The back is compared
// like a card: artwork dHash + color descriptor of the reference cells, combined with the same weight as cards.
// gate — only detections whose best frame is at least this far from any card by dHash are checked (a clear card is never a back);
// max — a detection with a frame at most this close to a back is a back: it skips matching and is returned with kind 'back'
// (a real card placed face down: the app shows the pocket as "card back, flip it to scan"); a weakly matched final frame
// (> gate) within max of a back is a back too (glare or a crumpled sleeve moved the detector frame); near — the fallback frames are
// checked only if the main frame is within near. On real binder photos English backs scored 36–89 and cards ≥ 96 (the detector
// frame and its fallback frames).
export const BACK = { gate: 64, max: 90, near: 105 };
const hexBytes = s => Uint8Array.from(s.match(/../g), x => parseInt(x, 16));

/** Attach card back references (after withEmbed: the color part needs the descriptor with the same grid). */
export function withBacks(index, json) {
  if (!json?.refs?.length) return index;
  const E = index.emb, same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
  const fits = E && same(json.grid, E.grid) && json.sub === E.sub && same(json.inset, E.inset);
  index.backs = { h: json.refs.map(r => hexBytes(r.h)), p: fits ? json.refs.map(r => project(E, cellsFeatures(E, Float64Array.from(r.cells)))) : null };
  return index;
}

/** The smallest combined distance (dHash + descriptor, 0..256) from any of the quads to a card back; 256 without references. */
export function backDistance(index, src, quads) {
  const B = index.backs;
  if (!B?.p || !index.emb || !src.img) return 256;
  const E = index.emb, { gen, imp } = E.calib, wE = E.weight ?? EMB_WEIGHT;
  let m = 256;
  for (const q of quads) {
    let h = 256;
    for (const x of hashesForQuad(src, q)) for (const b of B.h) h = Math.min(h, hamming(x, b));
    let e = Infinity;
    for (const a of embedQuad(E, src.img, q, src.levels3 ||= new Map())) for (const b of B.p) {
      let d = 0;
      for (let j = 0; j < a.length; j++) d += (a[j] - b[j]) ** 2;
      if (d < e) e = d;
    }
    e = Math.max(0, Math.min(256, 40 + (Math.sqrt(e) - gen) / (imp - gen) * 88));
    m = Math.min(m, Math.round((1 - wE) * h + wE * e));
  }
  return m;
}

// ---------- Basic energies (web/energy.json, tools/build_energy.py) ----------
// Basic energies of one type look alike in every era, and the dHash of an energy symbol on a gradient is weak: a Fighting
// Energy used to match a Grass Energy of another era. The type is the color. When the nearest card is a basic energy, all
// basic energies are re-ranked by dHash distance + weight × color distance of a coarse grid (chromaticity per cell).
// Only then: an energy symbol on a gradient is a generic picture and shows up among the nearest cards of ordinary cards too.
export const ENERGY = { weight: 160, margin: 6 };

/** Attach the basic energy references: cards missing from the index are skipped. */
export function withEnergy(index, json) {
  if (!json?.cards?.length) return index;
  const cards = json.cards.filter(([id]) => index.pos.has(id)).map(([id, type, sig]) => ({ id, type, chroma: chroma(sig) }));
  if (cards.length) index.energy = { grid: json.grid, inset: json.inset, sub: 4, cards, ids: new Set(cards.map(c => c.id)) };
  return index;
}

/** Mean RGB per cell → chromaticity (r, g, b shares; +30 keeps dark cells from swinging). */
function chroma(rgb) {
  const out = new Float64Array(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) { const S = rgb[i] + rgb[i + 1] + rgb[i + 2] + 30; out[i] = rgb[i] / S; out[i + 1] = rgb[i + 1] / S; out[i + 2] = rgb[i + 2] / S; }
  return out;
}

/** Among basic energies: re-rank by dHash + color (the visual keeps its distances; the energy that fits the color comes first). */
export function energyRefine(index, src, quad, v) {
  const En = index.energy;
  if (!En || !src.img || !v.top.length || !En.ids.has(v.top[0].id)) return v;
  const s = pickScale(En, quad), c = chroma(gridCells(En, level(src.img, s, src.levels3 ||= new Map()), s, quad));
  let best = null, cur = Infinity;
  for (const e of En.cards) {
    let d = 0;
    for (let i = 0; i < c.length; i++) d += Math.abs(c[i] - e.chroma[i]);
    const score = v.dist(e.id) + ENERGY.weight * d / (c.length / 3);
    if (e.id === v.top[0].id) cur = score;
    if (!best || score < best.score) best = { id: e.id, score };
  }
  // A reprint of the same energy has the same colors: the order by dHash stays unless the colors clearly disagree.
  if (!best || best.id === v.top[0].id || best.score > cur - ENERGY.margin) return v;
  const top = [{ id: best.id, d: v.dist(best.id) }, ...v.top.filter(t => t.id !== best.id)].slice(0, v.top.length);
  return { ...v, top, energy: best.id };
}

// The share of the color descriptor in the final distance (tuned on validation, tools/recog_bench.py --part val).
export const EMB_WEIGHT = 0.7;

/**
 * hashes — several hashes of one card (frame shifts); the distance to a card is the minimum over them.
 * Returns { top: [{id, d}], dist(id) }.
 */
export function nearest(index, hashes, k = 12, emb = null) {
  const n = index.ids.length, best = hashDistances(index, hashes);
  const wE = emb ? (index.emb.weight ?? EMB_WEIGHT) : 0;
  if (wE) for (let i = 0; i < n; i++) best[i] = Math.round((1 - wE) * best[i] + wE * emb[i]);
  const order = topK(best, k);
  // all — distances to all cards (to pass from the Web Worker, web/recog.js); dist reads it too.
  return { top: order.map(i => ({ id: index.ids[i], d: best[i] })), dist: id => index.pos.has(id) ? best[index.pos.get(id)] : 256, has: id => index.pos.has(id), all: best };
}

/** The dHash distance to every index card — the minimum over the hashes (a Uint16Array in index.ids order). */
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
 * Indexes of the k smallest integer distances 0..256 in ascending order, ties by index order
 * (exactly the same as a stable sort of all and slice(0, k)), in O(n) by counting.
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

// ---------- Browser: cropping a card from the photo ----------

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
 * Nearest cards for a card in the photo by its quadrilateral: the artwork dHash and, if embed.json and the photo
 * pixels (src.img) are available, the color descriptor of the whole card. The distance is on the dHash scale (0..256); the VIS thresholds in core.js are the same.
 */
export function visualForQuad(index, src, quad, k = 12) {
  const hashes = hashesForQuad(src, quad), plain = nearest(index, hashes, k);
  const v = !index.emb || !src.img || hashConfident(plain) ? plain
    : nearest(index, hashes, k, embedDistances(index.emb, embedQuad(index.emb, src.img, quad, src.levels3 ||= new Map())));
  // A tie by image between reprints of one artwork is decided by the number strip (strip.json).
  const n = index.strip && src.img ? refineByNumber(index.strip, v, ids => stripDistances(index.strip, src.img, quad, ids, src.levels3 ||= new Map()),
    undefined, (a, b) => catalogDistance(index, a, b) <= SAME_ART) : v;
  return energyRefine(index, src, quad, n);
}

// A confident dHash answer (the same thresholds as VIS.maxBest and VIS.margin in core.js): the descriptor does not override it —
// on validation such answers are right in 99.9% of cases, while on real photos the descriptor sometimes pulls toward a card of similar color.
export const hashConfident = v => v.top.length > 1 && v.top[0].d <= 90 && v.top[1].d - v.top[0].d >= 12;

/** A Gemini box_2d frame [ymin, xmin, ymax, xmax] in 0..1000 fractions → artwork window hashes with ±3% shifts. */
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


// ---------- Without canvas: perspective rectification by a quadrilateral (works in Node too) ----------

/** Homography coefficients from the unit square to the quadrilateral TL, TR, BR, BL (Heckbert): [a, b, x0, d, e, y0, g, h]. */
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

/** A homography from the unit square to the quadrilateral TL, TR, BR, BL (Heckbert). */
export function homography(q) {
  const [a, b, x0, d, e, y0, g, h] = homographyCoef(q);
  return (u, v) => { const z = g * u + h * v + 1; return [(a * u + b * v + x0) / z, (d * u + e * v + y0) / z]; };
}

/**
 * The pixel source for hashes: the photo brightness and a pyramid of copies halved in size, so that rectification
 * takes a level close to the canonical card size and produces no moiré. Lives only in memory.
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
 * The dHash of a card's artwork window by the quad (TL, TR, BR, BL) straight from the photo: each MID pixel
 * is taken through the homography from the pyramid level where the window is about the size of MID (no moiré).
 * dx, dy, s — the shift and scale of the card frame (fractions of its size), as in hashesForBox.
 * out — only the studio's debug view passes it (web/recog-debug.js): it gets the hashed window (gray, MID size).
 */
export function artHashQuad(src, quad, dx = 0, dy = 0, s = 1, out = null) {
  const [MW, MH] = MID, side = Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]) * (ART[2] - ART[0]) * s / MW;
  let L = src.levels[0];
  for (const l of src.levels) if (side / l.s >= 0.9) L = l;
  const [a, b, x0, d, e, y0, g, h] = homographyCoef(quad.map(([x, y]) => [(x + 0.5) / L.s - 0.5, (y + 0.5) / L.s - 0.5]));
  const u0 = 0.5 - s / 2 + dx + ART[0] * s, v0 = 0.5 - s / 2 + dy + ART[1] * s, du = (ART[2] - ART[0]) * s / MW, dv = (ART[3] - ART[1]) * s / MH;
  const gray = new Float64Array(MW * MH), G = L.g, w = L.w, xm = L.w - 1.001, ym = L.h - 1.001;
  // The same as homography + bilinear, without intermediate arrays (the result is bit-for-bit the same).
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
  if (out) out.gray = gray;
  return dhashGray(gray);
}

// Window shifts and scales: the card frame is known to ±3%, and the outer edge of a sleeve/border to ±6%.
export const OFFSETS = [[0, 0, 1], [-0.03, 0, 1], [0.03, 0, 1], [0, -0.03, 1], [0, 0.03, 1], [0, 0, 0.94], [0, 0, 1.06]];

/** Card hashes by a quadrilateral; for a sideways card — both orientations. */
export function hashesForQuad(src, quad, { portrait = true, offsets = OFFSETS } = {}) {
  const variants = portrait ? [quad] : [[quad[1], quad[2], quad[3], quad[0]], [quad[3], quad[0], quad[1], quad[2]]];
  const out = [];
  for (const q of variants) for (const [dx, dy, s] of offsets) out.push(artHashQuad(src, q, dx, dy, s));
  return out;
}

/** The minimum distance to the index (without sorting) — for a fast frame choice. */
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
 * The main and fallback frames of a card, ordered by how close the artwork window is to the catalog
 * (the central hash and two scales): [{ quad, d }], the first is the best.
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
 * Local matching of the cards found by the detector (web/detect.js) against the index: for each card the frame
 * that matched the catalog best is chosen; for frames overlapping after the choice, the best one wins;
 * for the rest — full hashes and nearest cards. Returns [{ quad, box2d, inferred, visual }].
 */
/**
 * Frame variants completed by the 63:88 aspect ratio from the top or bottom edge: the bottom of a card is often
 * confused with the bottom text line or the pocket edge, and the top with the name strip.
 */
export function anchored(q) {
  const [tl, tr, br, bl] = q, len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const along = (a, b, l) => { const k = l / len(a, b); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; };
  const hTop = len(tl, tr) * 88 / 63, hBottom = len(bl, br) * 88 / 63;
  return [[tl, tr, along(tr, br, hTop), along(tl, bl, hTop)], [along(bl, tl, hBottom), along(br, tr, hBottom), br, bl]];
}

/**
 * Adjusting a frame by the catalog: the sides are shifted one by one along the normal by ±2–4% of the card size,
 * and a shift stays if the artwork window got closer to some index card. Needed when an edge
 * is confused with the edge of a pocket, a sleeve or an inner line of the card. Only for uncertain matches.
 */
export function refineQuad(index, src, quad, d0, { rounds = 2, steps = [0.07, -0.07, 0.035, -0.035], score = null } = {}) {
  let best = { quad, d: d0 };
  const evalQ = score || (q => bestDistance(index, [artHashQuad(src, q)]));
  for (let r = 0; r < rounds; r++) {
    let moved = false;
    for (let side = 0; side < 4; side++) for (const t of steps) {
      const q = best.quad.map(p => p.slice()), a = side, b = (side + 1) % 4;
      // Side a→b; the normal points away from the opposite side (outward), the length is the adjacent side.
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
 * The best combined distance (dHash + descriptor, as in visualForQuad) from a frame to some card
 * of the index. More expensive than bestDistance (a full scan of both indexes), so only for uncertain frames.
 */
export function combinedBest(index, src, quad, offsets = [[0, 0, 1]]) {
  const E = index.emb, projs = embedQuad(E, src.img, quad, src.levels3 ||= new Map(), offsets);
  if (!E.fast) return combinedBestJs(index, src, quad, offsets, projs);
  const wE = E.weight ?? EMB_WEIGHT, emb = embedDistances(E, projs);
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

/**
 * combinedBest without WASM: the same minimum, but a card is skipped as soon as it cannot beat the current one —
 * first by its dHash part, then while summing the descriptor distance (the calibration is monotonic, so the bound on the
 * calibrated distance is a bound on the squared one). The distance of the cards that are computed is exactly as in embedDistances.
 */
function combinedBestJs(index, src, quad, offsets, projs) {
  const E = index.emb, wE = E.weight ?? EMB_WEIGHT, { gen, imp } = E.calib, k = E.dim, ee = E.e, sc = E.scale;
  const qs = hashesForQuad(src, quad, { offsets }).map(words), n = index.ids.length, iw = index.words;
  const cal = d => Math.fround(Math.max(0, Math.min(256, 40 + (Math.sqrt(d) - gen) / (imp - gen) * 88)));
  let m = 256;
  for (let i = 0, o = 0, eo = 0; i < n; i++, o += 8, eo += k) {
    let h = 256;
    for (const q of qs) {
      const d = popcount(q[0] ^ iw[o]) + popcount(q[1] ^ iw[o + 1]) + popcount(q[2] ^ iw[o + 2]) + popcount(q[3] ^ iw[o + 3])
        + popcount(q[4] ^ iw[o + 4]) + popcount(q[5] ^ iw[o + 5]) + popcount(q[6] ^ iw[o + 6]) + popcount(q[7] ^ iw[o + 7]);
      if (d < h) h = d;
    }
    const rest = m - (1 - wE) * h;
    if (rest <= 0) continue;
    // The calibrated descriptor distance must stay below rest / wE: a squared-distance limit (with a little slack).
    const eMax = rest / wE, lim = eMax >= 256 ? Infinity : eMax <= 40 + (0 - gen) / (imp - gen) * 88 ? -1
      : ((eMax - 40) / 88 * (imp - gen) + gen) ** 2 * 1.000001 + 1e-9;
    let best = Infinity;
    for (const q of projs) {
      let d = 0;
      for (let j = 0; j < k && d <= lim; j++) { const t = q[j] - ee[eo + j] * sc[j]; d += t * t; }
      if (d < best) best = d;
    }
    if (best > lim && lim !== Infinity) continue;
    const c = (1 - wE) * h + wE * cal(Math.fround(best));
    if (c < m) m = c;
  }
  return m;
}

// ---------- Frames that cover two cards ----------
// Under strong perspective (a close-up at an angle) a card looks wider than 63:88, and two neighboring cards together look
// like one card: the detector returns one frame over both. Such a frame matches nothing well; its halves (cut across the
// middle, top/bottom or left/right) match the two cards.
// gate — only frames whose best match is at least this far are tried; a half is accepted if it is within max of some card
// and at least margin closer than the whole frame, while the other half is within keep.
export const SPLIT = { gate: 66, max: 56, margin: 12, keep: 72, cuts: [0.5] };

/** The two halves of a quad (TL, TR, BR, BL) cut at share t: vertical = top/bottom, otherwise left/right. */
export function splitQuad(q, t, vertical) {
  const lerp = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const [tl, tr, br, bl] = q;
  if (vertical) { const l = lerp(tl, bl), r = lerp(tr, br); return [[tl, tr, r, l], [l, r, br, bl]]; }
  const top = lerp(tl, tr), bot = lerp(bl, br);
  return [[tl, top, bot, bl], [top, tr, br, bot]];
}

const halfDistance = (index, src, q) => bestDistance(index, hashesForQuad(src, q, { offsets: [[0, 0, 1]] }));

/** Halves [{quad, d}] of an uncertain frame that covers two cards, or null. */
function splitFrame(index, src, quad, d0) {
  let best = null;
  for (const vertical of [true, false]) for (const t of SPLIT.cuts) {
    const hs = splitQuad(quad, t, vertical).map(q => ({ quad: q, d: halfDistance(index, src, q) }));
    const m = Math.min(hs[0].d, hs[1].d);
    // Both halves must look like cards: a single uncertain card gives one lucky half, never two.
    if (m <= SPLIT.max && Math.max(hs[0].d, hs[1].d) <= SPLIT.keep && m + SPLIT.margin <= d0 && (!best || m < best.m)) best = { m, hs };
  }
  return best && best.hs;
}

// A fallback frame much larger or smaller than the main one is either the real card (the main frame is half of it) or a
// different object (a frame over two or three pockets): it stays only if it matches some card well, otherwise with an
// uncertain card it used to win by chance and cover the neighbors.
const polyArea = q => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;
export const OFF_SIZE = { lo: 0.6, hi: 1.6, maxD: 60 };
/** The main frame of a detection, its top/bottom-anchored variants and the fallback frames. */
export const framesOf = det => [det.quad, ...anchored(det.quad), ...(det.alts || [])];
/** rankQuads over the frames of a detection, without off-size fallback frames that do not match a card well. */
function rankFrames(index, src, det) {
  const a = polyArea(det.quad), off = new Set((det.alts || []).filter(q => { const r = polyArea(q) / a; return r < OFF_SIZE.lo || r > OFF_SIZE.hi; }));
  return rankQuads(index, src, framesOf(det)).filter(c => !off.has(c.quad) || c.d <= OFF_SIZE.maxD);
}


export function matchDetections(index, src, dets, { refineAbove = 48, trace = null } = {}) {
  const useEmb = !!(index.emb && src.img);
  const parts = [], backs = [];
  // trace — only the studio's debug view passes it (web/recog-debug.js): what happened to every detection, by its index.
  const T = trace ? (trace.dets = dets.map(det => ({ quad: det.quad, inferred: !!det.inferred, second: !!det.second }))) : null;
  dets.forEach((det, n) => {
    const list = rankFrames(index, src, det);
    if (T) T[n].frames = list.map(c => ({ quad: c.quad, d: c.d, main: c.quad === det.quad }));
    // A card back skips the expensive matching (it has no card to find); it is returned as a marked frame, never as a card.
    if (index.backs && list[0].d > BACK.gate && isBack(index, src, det)) { backs.push({ det, n }); if (T) T[n].back = 'detector'; return; }
    parts.push({ det, n, list });
  });
  const ranked = parts.map(({ det, n, list: ranked0 }) => {
    let list = ranked0;
    if (list[0].d > refineAbove) {
      const combined = useEmb && !hashConfident(nearest(index, hashesForQuad(src, list[0].quad), 2));
      if (combined) {
        // An uncertain frame: the variants are re-scored and adjusted by the combined distance —
        // the color of the whole card tells the right frame from a frame along a sleeve edge or half a card more reliably than dHash.
        list = list.map(c => ({ quad: c.quad, d: combinedBest(index, src, c.quad) })).sort((a, b) => a.d - b.d);
        // The side adjustment re-scores ~30 nearby frames: against the cards nearest to the best frame, not the whole index.
        const near = combinedShortlist(index, src, list[0].quad);
        list.unshift(refineQuad(index, src, list[0].quad, list[0].d, { score: q => combinedOver(index, src, q, near) }));
      } else list.unshift(refineQuad(index, src, list[0].quad, bestDistance(index, [artHashQuad(src, list[0].quad)])));
      if (T) T[n].refined = { from: ranked0[0].d, d: list[0].d, combined };
    }
    return { det, n, list };
  }).sort((a, b) => (a.det.second ? 1 : 0) - (b.det.second ? 1 : 0) || a.list[0].d - b.list[0].d);   // second-pass frames yield
  // The best matches take their place first; a frame overlapping an already taken card yields
  // to its own next frame (so a frame shifted onto a neighbor does not swallow a whole card).
  const keep = [];
  for (const r of ranked) {
    const free = r.list.find(c => !keep.some(k => boxIou(quadBox(k.quad), quadBox(c.quad)) > 0.2));
    if (free) keep.push({ det: r.det, n: r.n, quad: free.quad });
    if (T) Object.assign(T[r.n], free ? { taken: free.quad, yielded: free !== r.list[0] } : { lost: 'overlap' });
  }
  keep.sort((a, b) => a.n - b.n); // the detector's reading order
  const r = v => Math.round(Math.max(0, Math.min(1000, v)));
  const out = k => {
    const [x0, y0, x1, y1] = quadBox(k.quad);
    return { det: { ...k.det, n: k.n }, quad: k.quad, inferred: !!k.det.inferred, ...(k.det.second ? { second: true } : {}),
      box2d: [r(y0 / src.h * 1000), r(x0 / src.w * 1000), r(y1 / src.h * 1000), r(x1 / src.w * 1000)], visual: k.visual || visualForQuad(index, src, k.quad) };
  };
  // A frame that stays uncertain after matching may cover two cards: its halves replace it if both look like cards.
  const matched = keep.flatMap(k => {
    const f = out(k), d = f.visual.top[0]?.d ?? 256;
    if (d <= SPLIT.gate || keep.length < 2) return [f];   // a single uncertain card is not split
    const halves = splitFrame(index, src, k.quad, d) || (k.det.quad !== k.quad ? splitFrame(index, src, k.det.quad, d) : null);
    if (T && halves) T[k.n].split = halves.map(h => ({ quad: h.quad, d: h.d }));
    return halves ? halves.map(h => out({ det: { quad: h.quad, inferred: k.det.inferred, alts: [] }, n: k.n, quad: h.quad })) : [f];
  });
  const drop = (f, why) => { if (T) (T[f.det.n].dropped ||= []).push({ quad: f.quad, why, d: f.visual.top[0]?.d ?? 256, top: f.visual.top.slice(0, 5) }); return false; };
  const cards = matched.filter(f => !(f.second && (f.visual.top[0]?.d ?? 256) > SECOND_MAX) || drop(f, 'secondWeak'))
    // A printed insert or a colorless empty sleeve is not a card: it is dropped, never shown (see notACard).
    .filter(f => !notACard(src, f.quad, f.visual.top[0]?.d ?? 256) || drop(f, 'insert'))
    // A back whose detector frame missed the reference (glare, a crumpled sleeve) but whose matched frame is close to it.
    .map(f => {
      if (!(index.backs && (f.visual.top[0]?.d ?? 256) > BACK.gate && backDistance(index, src, [f.quad]) <= BACK.max)) return f;
      if (T) T[f.det.n].back = 'matched';
      return { ...f, visual: NO_MATCH, kind: 'back' };
    });
  // Card backs keep their place unless another frame already covers it; they go back into the reading order. A back framed
  // only by grid completion counts too: its dark edges often give no frame of their own on a dark page.
  const marked = backs.filter(b => {
    const ok = !cards.some(f => boxIou(quadBox(f.quad), quadBox(b.det.quad)) > 0.2);
    if (T && !ok) T[b.n].lost = 'backCovered';
    return ok;
  }).map(b => ({ ...out({ det: b.det, n: b.n, quad: b.det.quad, visual: NO_MATCH }), kind: 'back' }));
  return cards.concat(marked).sort((a, b) => a.det.n - b.det.n).map(({ det, ...f }) => f);
}

/** The visual answer of a frame that has no card to find (a card back): no candidates, every distance is the maximum. */
export const NO_MATCH = Object.freeze({ top: Object.freeze([]), dist: () => 256 });

// ---------- Not a card: printed inserts and empty sleeves ----------
// Collectors keep placeholders in empty pockets: a printed sheet with the Pokemon's number, a line drawing on white and its
// name. Its nearest catalog card is a weak but shown match (owner's binder photos: 64–87). A card is never plain paper: its artwork
// window is painted and the card has colored areas, while an insert is mostly white (relative to the brightest part of the
// frame) with almost no saturated color. An empty sleeve whose glare passes the pocket check has no color at all.
// Checked only for weak matches (d ≥ minD). On the owner's binder photos (110 inserts, upright and sideways) the shown
// inserts had an art window white 0.55–0.92 and a colored share ≤ 0.135; recognized cards with an art window white ≥ 0.54
// had d ≤ 55 or a colored share ≥ 0.15 (web and synthetic binder pages: none below 0.15 with d ≥ 60).
export const INSERT = { minD: 60, white: 0.54, color: 0.14, bareD: 70, bare: 0.01, gw: 24, gh: 34 };

/** Plainness of the frame: white share of the artwork window, colored share of the whole frame and of the artwork window. */
export function plainness(img, quad) {
  const { width: w, height: h, data } = img, ch = img.channels || 4, { gw, gh } = INSERT, [tl, tr, br, bl] = quad;
  const L = new Float32Array(gw * gh), C = new Float32Array(gw * gh), art = new Uint8Array(gw * gh);
  for (let y = 0, k = 0; y < gh; y++) for (let x = 0; x < gw; x++, k++) {
    const u = 0.05 + 0.9 * (x + 0.5) / gw, v = 0.04 + 0.92 * (y + 0.5) / gh;
    const px = (tl[0] * (1 - u) + tr[0] * u) * (1 - v) + (bl[0] * (1 - u) + br[0] * u) * v;
    const py = (tl[1] * (1 - u) + tr[1] * u) * (1 - v) + (bl[1] * (1 - u) + br[1] * u) * v;
    const i = (Math.max(0, Math.min(h - 1, py | 0)) * w + Math.max(0, Math.min(w - 1, px | 0))) * ch;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    L[k] = (299 * r + 587 * g + 114 * b) / 1000; C[k] = Math.max(r, g, b) - Math.min(r, g, b);
    art[k] = v > 0.14 && v < 0.52 && u > 0.1 && u < 0.9 ? 1 : 0;
  }
  const p95 = Float32Array.from(L).sort()[Math.floor(0.95 * L.length)];
  let nArt = 0, wArt = 0, cAll = 0, cArt = 0;
  for (let k = 0; k < L.length; k++) {
    const colored = C[k] > 40;
    cAll += colored;
    if (art[k]) { nArt++; cArt += colored; wArt += L[k] >= 0.82 * p95 && C[k] < 0.12 * p95 + 8; }
  }
  return { white: wArt / nArt, color: cAll / L.length, artColor: cArt / nArt };
}

/** A weakly matched frame that is a printed insert (paper) or a colorless empty sleeve, not a card. */
export function notACard(src, quad, d) {
  if (!src.img || d < INSERT.minD) return false;
  const p = plainness(src.img, quad);
  return (p.white >= INSERT.white && p.color <= INSERT.color) || (d >= INSERT.bareD && p.color <= INSERT.bare && p.artColor <= INSERT.bare);
}

// A frame from the detector's second pass (detect.js secondPass: places the first pass left empty) is kept only if it matches
// some card at least this well: on real binder photos such frames within 70 were right in 24 of 26 cases, above 72 never.
export const SECOND_MAX = 72;

/**
 * A detection that is a card back: its main frame is close to a back reference, or close enough that one of its fallback
 * frames is checked too (on real binder photos a back's main frame scored ≤ 98, a card's ≥ 110).
 */
function isBack(index, src, det) {
  const one = backDistance(index, src, [det.quad]);
  return one <= BACK.max || (one <= BACK.near && backDistance(index, src, framesOf(det)) <= BACK.max);
}

/** Indexes of the SHORTLIST cards nearest to a frame by the combined distance (one full scan of both indexes). */
const SHORTLIST = 256;
function combinedShortlist(index, src, quad) {
  const E = index.emb, wE = E.weight ?? EMB_WEIGHT;
  const emb = embedDistances(E, embedQuad(E, src.img, quad, src.levels3 ||= new Map(), [[0, 0, 1]]));
  const hd = hashDistances(index, hashesForQuad(src, quad, { offsets: [[0, 0, 1]] })), c = new Uint16Array(hd.length);
  for (let i = 0; i < hd.length; i++) c[i] = Math.min(256, Math.round((1 - wE) * hd[i] + wE * emb[i]));
  return topK(c, SHORTLIST);
}

/** combinedBest over the given card indexes only (the same distance as combinedBest for each of them). */
function combinedOver(index, src, quad, ids, offsets = [[0, 0, 1]]) {
  const E = index.emb, wE = E.weight ?? EMB_WEIGHT, { gen, imp } = E.calib, k = E.dim, ee = E.e, sc = E.scale, iw = index.words;
  const projs = embedQuad(E, src.img, quad, src.levels3 ||= new Map(), offsets), qs = hashesForQuad(src, quad, { offsets }).map(words);
  let m = 256;
  for (const i of ids) {
    const o = i * 8, eo = i * k;
    let h = 256;
    for (const q of qs) {
      const d = popcount(q[0] ^ iw[o]) + popcount(q[1] ^ iw[o + 1]) + popcount(q[2] ^ iw[o + 2]) + popcount(q[3] ^ iw[o + 3])
        + popcount(q[4] ^ iw[o + 4]) + popcount(q[5] ^ iw[o + 5]) + popcount(q[6] ^ iw[o + 6]) + popcount(q[7] ^ iw[o + 7]);
      if (d < h) h = d;
    }
    let best = Infinity;
    for (const q of projs) { let d = 0; for (let j = 0; j < k; j++) { const t = q[j] - ee[eo + j] * sc[j]; d += t * t; } if (d < best) best = d; }
    const e = Math.fround(Math.max(0, Math.min(256, 40 + (Math.sqrt(Math.fround(best)) - gen) / (imp - gen) * 88)));
    const c = (1 - wE) * h + wE * e;
    if (c < m) m = c;
  }
  return m;
}
