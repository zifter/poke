import { generateWithFallback } from './gemini-retry.js';

// Detecting a booster's set from a pack photo — locally, offline; with network and a key, Gemini refines the answer.
// The booster-index.json index is built by tools/build_booster_index.py with the same feature functions
// (Python/JS parity and accuracy on distorted packs are checked by tools/test_booster_scan.py).
// The photo lives only in the memory of this operation: it is not saved or queued.
//
// Features of a pack crop (the image is downscaled to SCAN_SIDE on the long side):
//   col  — a color profile: 15 bins (12 hues of 30°, dark, gray, light) over a 16×28 grid;
//   band — the dHash of the pack's bottom strip where the set logo is printed (shared by all artworks of the set);
//   full — the dHash of the whole pack.

export const SCAN_SIDE = 400;
export const COL_SIZE = [16, 28];
export const BAND = [0.62, 0.97];
export const BAND_GRID = [17, 8];
export const FULL_GRID = [17, 16];
export const PACK_ASPECTS = [0.54, 0.6];  // pack width / height in the photo (with a perspective margin)
export const LOGO_GRID = [24, 10];
export const LOGO_WIDTHS = [0.4, 0.5, 0.62, 0.75, 0.9];   // logo width as a fraction of the photo width
export const WEIGHTS = { col: 1, band: 1, full: 0.5, logo: 0.05 };   // tuned with test_booster_scan --robust

const round = v => Math.floor(v + 0.5);   // the same as Python int(v + 0.5)

// ---------- Pixels ----------
// An image is { w, h, r, g, b } with integer channel values 0..255 (Float64Array).
// Sums are computed via integral images; for integer pixels they are exact, so
// the features of any frame match the direct computation in tools/build_booster_index.py.

export function fromRGBA(data, w, h) {
  const n = w * h, r = new Float64Array(n), g = new Float64Array(n), b = new Float64Array(n);
  for (let i = 0, j = 0; j < n; i += 4, j++) { r[j] = data[i]; g[j] = data[i + 1]; b[j] = data[i + 2]; }
  return { w, h, r, g, b };
}

/** Rotation by 90°: dir = 1 clockwise, -1 counterclockwise. */
export function rot90(img, dir) {
  const { w, h } = img, out = { w: h, h: w, r: new Float64Array(w * h), g: new Float64Array(w * h), b: new Float64Array(w * h) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = dir > 0 ? h - 1 - y : y, ny = dir > 0 ? x : w - 1 - x, s = y * w + x, d = ny * h + nx;
    out.r[d] = img.r[s]; out.g[d] = img.g[s]; out.b[d] = img.b[s];
  }
  return out;
}

/** Integral images of the channels and brightness y = 299r + 587g + 114b (no division — exact integers). */
export function integral(img) {
  const { w, h } = img, W = w + 1, ii = { w, h };
  for (const c of ['r', 'g', 'b', 'y']) ii[c] = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let sr = 0, sg = 0, sb = 0, sy = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, r = img.r[i], g = img.g[i], b = img.b[i], o = (y + 1) * W + x + 1;
      sr += r; sg += g; sb += b; sy += 299 * r + 587 * g + 114 * b;
      ii.r[o] = ii.r[o - W] + sr; ii.g[o] = ii.g[o - W] + sg; ii.b[o] = ii.b[o - W] + sb; ii.y[o] = ii.y[o - W] + sy;
    }
  }
  return ii;
}

/** Block means of the frame [X, Y, w, h]: block j along x is [X+floor(j*w/gw), X+floor((j+1)*w/gw)). */
export function area(ii, c, X, Y, w, h, gw, gh) {
  const t = ii[c], W = ii.w + 1, out = new Float64Array(gw * gh);
  for (let i = 0; i < gh; i++) {
    const y0 = Y + Math.floor(i * h / gh), y1 = Y + Math.max(Math.floor((i + 1) * h / gh), Math.floor(i * h / gh) + 1);
    for (let j = 0; j < gw; j++) {
      const x0 = X + Math.floor(j * w / gw), x1 = X + Math.max(Math.floor((j + 1) * w / gw), Math.floor(j * w / gw) + 1);
      out[i * gw + j] = (t[y1 * W + x1] - t[y0 * W + x1] - t[y1 * W + x0] + t[y0 * W + x0]) / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

export function dhash(ii, X, Y, w, h, gw, gh) {
  const cells = area(ii, 'y', X, Y, w, h, gw, gh), bits = new Uint8Array((gw - 1) * gh / 8);
  let k = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw - 1; x++, k++) {
    if (cells[y * gw + x] > cells[y * gw + x + 1]) bits[k >> 3] |= 1 << (k & 7);
  }
  return bits;
}

export function hueBin(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), v = mx / 255, s = mx ? (mx - mn) / mx : 0;
  if (v < 0.18) return 12;
  if (s < 0.2) return v > 0.75 ? 14 : 13;
  const d = mx - mn;
  let hue = mx === r ? (g - b) / d : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  if (hue < 0) hue += 6;
  return Math.min(11, Math.floor(hue * 2));
}

export function colour(ii, X, Y, w, h) {
  const [gw, gh] = COL_SIZE, r = area(ii, 'r', X, Y, w, h, gw, gh), g = area(ii, 'g', X, Y, w, h, gw, gh),
    b = area(ii, 'b', X, Y, w, h, gw, gh), hist = new Array(15).fill(0);
  for (let i = 0; i < gw * gh; i++) hist[hueBin(r[i], g[i], b[i])]++;
  return Uint8Array.from(hist, v => Math.min(255, round(255 * v / (gw * gh))));
}

/** Features of a pack frame [X, Y, w, h] (the whole image by default). */
export function features(img, rect = null, ii = integral(img)) {
  const [X, Y, w, h] = rect || [0, 0, img.w, img.h];
  const y0 = round(h * BAND[0]), y1 = round(h * BAND[1]);
  return {
    col: colour(ii, X, Y, w, h),
    band: dhash(ii, X, Y + y0, w, Math.max(1, y1 - y0), ...BAND_GRID),
    full: dhash(ii, X, Y, w, h, ...FULL_GRID),
  };
}

// ---------- Where the pack is in the photo ----------

/** The object frame by difference from the color of the photo edges (a pack on a plain table or background). */
export function objectBox(img) {
  const { w, h } = img, ring = Math.max(1, round(Math.min(w, h) * 0.03)), samples = [[], [], []];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    if (x >= ring && x < w - ring && y >= ring && y < h - ring) continue;
    const i = y * w + x; samples[0].push(img.r[i]); samples[1].push(img.g[i]); samples[2].push(img.b[i]);
  }
  const bg = samples.map(s => s.sort((a, b) => a - b)[s.length >> 1]);
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (Math.max(Math.abs(img.r[i] - bg[0]), Math.abs(img.g[i] - bg[1]), Math.abs(img.b[i] - bg[2])) > 48) { rows[y]++; cols[x]++; }
  }
  const span = (counts, limit) => {
    let a = 0, b = counts.length - 1;
    while (a < b && counts[a] < limit) a++;
    while (b > a && counts[b] < limit) b--;
    return [a, b + 1];
  };
  const [y0, y1] = span(rows, w * 0.08), [x0, x1] = span(cols, h * 0.08);
  const share = (x1 - x0) * (y1 - y0) / (w * h);
  return share > 0.1 && share < 0.97 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

/** Candidate pack frames: the whole photo, the found object and a grid of pack-shaped frames of different sizes. */
export function packRects(w, h) {
  const rects = [[0, 0, w, h]];
  for (const aspect of PACK_ASPECTS) for (const s of [1, 0.88, 0.77, 0.67, 0.58, 0.5]) {
    const ch = Math.min(h * s, w / aspect), cw = Math.min(w, ch * aspect);
    const rh = round(ch), rw = round(cw), sx = Math.max(2, rw * 0.06), sy = Math.max(2, rh * 0.05);
    for (let y = 0; y + rh <= h; y += sy) for (let x = 0; x + rw <= w; x += sx) rects.push([round(x), round(y), rw, rh]);
    if (s === 1) rects.push([w - rw, h - rh, rw, rh]);
  }
  return rects.filter(([x, y, rw, rh]) => x >= 0 && y >= 0 && x + rw <= w && y + rh <= h && rw >= 8 && rh >= 8);
}

/** Features of all photo frames; a landscape photo is also checked rotated by 90°. */
export function photoQueries(img) {
  const views = img.w > img.h * 1.1 ? [img, rot90(img, 1), rot90(img, -1)] : [img];
  const out = [];
  for (const view of views) {
    const ii = integral(view), rects = packRects(view.w, view.h), box = objectBox(view);
    if (box) rects.push(box);
    for (const rect of rects) out.push(features(view, rect, ii));
  }
  return out;
}

// ---------- Index and comparison ----------

const POP = Uint8Array.from({ length: 256 }, (_, i) => { let c = 0; for (let v = i; v; v >>= 1) c += v & 1; return c; });
export function hamming(a, b) { let d = 0; for (let i = 0; i < a.length; i++) d += POP[a[i] ^ b[i]]; return d; }
export function colDist(a, b) { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / 510; }

const bytes = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));

export function parseBoosterIndex(json) {
  return {
    built: json.built || '', sources: json.sources || {},
    sets: (json.sets || []).map(row => ({
      id: row.id,
      col: row.col ? bytes(row.col) : null, band: row.band ? bytes(row.band) : null, full: row.full ? bytes(row.full) : null,
      logo: row.lc ? logoTemplate(Number(row.la), bytes(row.lc), bytes(row.lm)) : null,
      lz: Array.isArray(row.lz) ? row.lz.map(Number) : null,
    })),
  };
}

/** A logo template: cell weights (coverage ≥ 50%) and centered R, G, B for correlation. */
function logoTemplate(aspect, rgb, cov) {
  const n = cov.length, w = new Float64Array(n), t = new Float64Array(3 * n);
  let S = 0, S2 = 0, v = 0;
  for (let i = 0; i < n; i++) { w[i] = cov[i] >= 128 ? cov[i] / 255 : 0; S += w[i]; S2 += w[i] * w[i]; }
  for (let c = 0; c < 3; c++) {
    let T = 0;
    for (let i = 0; i < n; i++) T += w[i] * rgb[c * n + i];
    const mean = S ? T / S : 0;
    for (let i = 0; i < n; i++) { const d = rgb[c * n + i] - mean; t[c * n + i] = w[i] * d; v += w[i] * d * d; }
  }
  const idx = Uint16Array.from([...w.keys()].filter(i => w[i] > 0));
  // Dense arrays over opaque cells only: the inner search loop has no gaps.
  const ww = Float64Array.from(idx, i => w[i]), tt = new Float64Array(3 * idx.length);
  for (let c = 0; c < 3; c++) idx.forEach((i, k) => { tt[c * idx.length + k] = t[c * n + i]; });
  return { aspect, w, t, S, v, neff: S2 ? S * S / S2 : 0, idx, ww, tt };
}

/**
 * Finding the set logo in a photo: sliding windows of the logo's shape, correlating cell colors
 * only where the logo is opaque. The logo is shared by all pack artworks of the set.
 * Returns a Map id → best score: correlation × √(number of cells), so that small templates
 * do not win by chance.
 */
export function logoScores(img, sets) {
  const views = img.w > img.h * 1.1 ? [img, rot90(img, 1), rot90(img, -1)] : [img];
  const [gw, gh] = LOGO_GRID, n = gw * gh, best = new Map(), buckets = new Map();
  for (const s of sets) if (s.logo?.S > 0 && s.logo.v > 0) {
    const key = Math.round(s.logo.aspect * 5) / 5;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(s);
  }
  for (const view of views) {
    const ii = integral(view);
    for (const [aspect, group] of buckets) for (const fw of LOGO_WIDTHS) {
      const w = round(view.w * fw), h = round(w / aspect);
      if (h < gh || h > view.h) continue;
      const sx = Math.max(1, w * 0.05), sy = Math.max(1, h * 0.1);
      for (let y = 0; y + h <= view.h; y += sy) for (let x = 0; x + w <= view.w; x += sx) {
        const X = round(x), Y = round(y);
        const ch = [area(ii, 'r', X, Y, w, h, gw, gh), area(ii, 'g', X, Y, w, h, gw, gh), area(ii, 'b', X, Y, w, h, gw, gh)];
        for (const s of group) {
          const L = s.logo, idx = L.idx, m = idx.length, ww = L.ww, tt = L.tt;
          let tv = 0, varV = 0;
          for (let c = 0; c < 3; c++) {
            const v = ch[c], o = c * m;
            let wv = 0, wv2 = 0;
            for (let k = 0; k < m; k++) { const vi = v[idx[k]], wi = ww[k]; tv += tt[o + k] * vi; wv += wi * vi; wv2 += wi * vi * vi; }
            varV += wv2 - wv * wv / L.S;
          }
          const score = varV > 1e-6 ? tv / Math.sqrt(varV * L.v) * Math.sqrt(L.neff) : 0;
          if (!(best.get(s.id) >= score)) best.set(s.id, score);
        }
      }
    }
  }
  return best;
}

export function packDistance(q, s, weights = WEIGHTS) {
  return weights.col * colDist(q.col, s.col) + weights.band * hamming(q.band, s.band) / 128 +
    weights.full * hamming(q.full, s.full) / 256;
}

/**
 * Set candidates for a photo. img — photo pixels (downscaled to SCAN_SIDE).
 * allowed — the set of set ids that may be suggested (catalog sets), otherwise all index sets.
 * Returns [{ id, d }] by ascending distance; d ∈ [0, ~2.5], smaller is closer.
 */
export function matchBooster(index, img, { k = 5, allowed = null, weights = WEIGHTS } = {}) {
  const queries = photoQueries(img);
  const sets = index.sets.filter(s => (s.col || s.logo) && (!allowed || allowed.has(s.id)));
  const logos = weights.logo ? logoScores(img, sets) : new Map();
  const rows = [];
  for (const s of sets) {
    let d = s.col ? Infinity : 1.5;
    if (s.col) for (const q of queries) d = Math.min(d, packDistance(q, s, weights));
    // Logo: how much the score is above the usual for this template on other packs (z), weighted.
    if (weights.logo && s.lz && logos.has(s.id)) d -= weights.logo * (logos.get(s.id) - s.lz[0]) / s.lz[1];
    rows.push({ id: s.id, d });
  }
  return rows.sort((a, b) => a.d - b.d).slice(0, k);
}

/** Confidence of the local answer: the margin of the first candidate over the second. */
export function localConfidence(top) {
  if (!top.length) return 'none';
  const gap = top.length > 1 ? top[1].d - top[0].d : 1;
  return gap >= 0.12 ? 'high' : gap >= 0.05 ? 'medium' : 'low';
}

let indexP = null;
/** Loaded on the first photo or price hint; the service worker caches the file as part of the shell. */
export function loadBoosterIndex(url = 'booster-index.json') {
  if (!indexP) indexP = fetch(url).then(r => { if (!r.ok) throw Error('no booster index'); return r.json(); })
    .then(parseBoosterIndex).catch(err => { indexP = null; throw err; });
  return indexP;
}

/** Browser: photo → SCAN_SIDE pixels → candidates. The canvas lives only inside the call. */
export async function scanBoosterPhoto(blob, index, options) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, SCAN_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  await new Promise(resolve => setTimeout(resolve, 0));   // let the status render before the computation (~1–3 s)
  return matchBooster(index, fromRGBA(g.getImageData(0, 0, w, h).data, w, h), options);
}

// ---------- Gemini: the set and the price from the price tag ----------

export const boosterPrompt = `You see a photo of an English Pokémon TCG booster pack or a sealed product with booster packs
(booster bundle, Elite Trainer Box, booster box, blister, collection box), maybe with a shop price tag.
Identify the expansion (set) of the packs from the set logo printed on it.
Return {"cards": [...]} where each item is one candidate set for the pack, most likely first, at most 3 items:
- set_name: the expansion name as printed in the logo, without the series (e.g. "Surging Sparks", "151", "Pitch Black");
- series: the series line if printed (e.g. "Scarlet & Violet", "Mega Evolution", "Sword & Shield");
- set_code: the 3-letter set abbreviation only if you know it for sure, otherwise empty;
- confidence: 0..1;
- packs: how many booster packs this product contains (1 for a single pack; read it from the box, e.g. "6 booster packs";
  booster bundle 6, Elite Trainer Box 9, booster box 36), 0 if unsure;
- price: the price from a price tag or sticker clearly attached to this product or its shelf slot — the price of the whole
  product shown (the whole bundle/box, not divided per pack), 0 if none is visible;
- currency: ISO code of that price (EUR, USD, GBP…), empty if no price.
Do not invent a price. If the photo shows no booster pack, return {"cards": []}.`;

export const BOOSTER_SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          set_name: { type: 'string' }, series: { type: 'string' }, set_code: { type: 'string' },
          confidence: { type: 'number' }, packs: { type: 'integer' }, price: { type: 'number' }, currency: { type: 'string' },
        },
        required: ['set_name', 'confidence'],
      },
    },
  },
  required: ['cards'],
};

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/pokemon/g, ' ').replace(/&/g, ' ').replace(/\band\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
  .replace(/^hs /, '');
const CURRENCY = { '€': 'EUR', '$': 'USD', '£': 'GBP', 'EURO': 'EUR', 'EUROS': 'EUR' };

function replyPrice(item) {
  const text = String(item?.price ?? '').trim().replace(',', '.');
  const value = Number(text);
  if (!text || !Number.isFinite(value) || value <= 0 || value >= 1000) return null;
  const raw = String(item.currency || '').trim().toUpperCase();
  const currency = CURRENCY[raw] || (/^[A-Z]{3}$/.test(raw) ? raw : '');
  return { value: Math.round(value * 100) / 100, currency };
}

function replySet(item, sets) {
  const name = fold(item.set_name), series = fold(item.series), code = String(item.set_code || '').trim().toUpperCase();
  const full = series && name && !name.startsWith(series) ? series + ' ' + name : name;
  for (const s of sets) {
    const own = fold(s.name), withSeries = fold(s.series + ' ' + s.name);
    if (name && (name === own || full === withSeries || name === withSeries)) return s;
  }
  if (name && series && name.startsWith(series + ' ')) {
    const rest = name.slice(series.length + 1);
    const s = sets.find(set => fold(set.name) === rest);
    if (s) return s;
  }
  if (code) {
    const s = sets.find(set => set.code && set.code.toUpperCase() === code);
    if (s) return s;
  }
  if (!name) return null;
  let best = null;
  for (const s of sets) {
    const own = fold(s.name);
    if (own.length >= 4 && ` ${name} `.includes(` ${own} `) && (!best || own.length > fold(best.name).length)) best = s;
  }
  return best;
}

/** Gemini answer → candidates among booster sets, the price from the tag (for the whole package) and the number of boosters in it. */
export function parseBoosterReply(items, sets) {
  const candidates = [], seen = new Set();
  let price = null, packs = null;
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue;
    price = price || replyPrice(item);
    const n = Math.floor(Number(item.packs));
    if (!packs && n >= 1 && n <= 99) packs = n;
    const set = replySet(item, sets);
    if (!set || seen.has(set.id)) continue;
    seen.add(set.id);
    const conf = Math.max(0, Math.min(1, Number(item.confidence) || 0));
    candidates.push({ id: set.id, conf });
  }
  return { candidates, price, packs };
}

/**
 * Local candidates are shown immediately; the Gemini answer refines them.
 * Gemini leads if it is confident (≥0.5) or the local answer is uncertain; otherwise its first option goes second.
 */
export function mergeBoosterCandidates(local, gemini, k = 5) {
  const localIds = new Set(local.map(c => c.id)), geminiIds = new Set((gemini || []).map(c => c.id));
  const src = id => localIds.has(id) && geminiIds.has(id) ? 'both' : localIds.has(id) ? 'local' : 'gemini';
  let order;
  if (!gemini?.length) order = local.map(c => c.id);
  else {
    const confidence = localConfidence(local), lead = gemini[0].conf >= 0.5 || confidence === 'low' || confidence === 'none';
    order = lead ? [gemini[0].id, ...local.map(c => c.id), ...gemini.slice(1).map(c => c.id)]
      : [local[0].id, gemini[0].id, ...local.slice(1).map(c => c.id), ...gemini.slice(1).map(c => c.id)];
  }
  return [...new Set(order)].slice(0, k).map(id => ({ id, src: src(id) }));
}

const toBase64 = blob => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1]);
  r.onerror = () => fail(r.error);
  r.readAsDataURL(blob);
});

/** Online only and immediately: the photo goes out in one request and is not saved. */
export async function recognizeBooster(blob, { key, model, sets, onStatus }) {
  const parts = [{ text: boosterPrompt }, { inlineData: { mimeType: 'image/jpeg', data: await toBase64(blob) } }];
  const items = await generateWithFallback({ key, model, parts, schema: BOOSTER_SCHEMA, onStatus });
  return parseBoosterReply(items, sets);
}
