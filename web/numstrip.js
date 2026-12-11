// The number strip: telling reprints with the same artwork apart by the bottom strip of the card (number, set code and
// symbol, rarity, year) — by comparing with catalog candidates, without recognizing letters. The strip.json index (tools/build_strip.py)
// stores the strip hash only for cards that have a similar artwork in the catalog (those are what image matching confuses).
// The strip code: the rectified strip → brightness of grid cells, normalized per strip, 4 bits per cell; the distance is
// the mean squared difference (which is 2·(1 − correlation) up to quantization). Parity with Python —
// tools/test_numstrip.py. Works in Node too: arrays only.

import { level, gridCells, pickScale, b64bytes } from './embed.js';

// Candidates within NEAR of the best (like VIS.near in core.js) count as a tie by image.
export const NEAR = 8;
// Strip alignment search: the detector frame (after refineEdges — fractions of a percent, but sometimes 1–5%) is inaccurate, while the strip is narrow and the text small —
// without a shift search matching breaks. First a coarse grid of shifts and scales, then refinement around the best ones.
const range = (a, b, st) => { const out = []; for (let v = a; v <= b + 1e-9; v += st) out.push(+v.toFixed(4)); return out; };
export const COARSE = [];
for (const sc of [0.96, 1, 1.04]) for (const dy of range(-0.04, 0.04, 0.01)) for (const dx of range(-0.03, 0.03, 0.015)) COARSE.push([dx, dy, sc]);
const FINE = [];
for (const sc of [-0.013, 0, 0.013]) for (const dy of [-0.005, 0, 0.005]) for (const dx of [-0.0075, 0, 0.0075]) FINE.push([dx, dy, sc]);

/** An index from the build_strip.py JSON. */
export function parseStrip(json) {
  const raw = b64bytes(json.h);
  const [gw, gh] = json.grid, n = gw * gh, bytes = Math.ceil(n / 2), codes = new Uint8Array(json.ids.length * n);
  for (let k = 0; k < json.ids.length; k++) for (let i = 0; i < n; i++) codes[k * n + i] = (raw[k * bytes + (i >> 1)] >> ((i & 1) * 4)) & 15;
  return { grid: json.grid, sub: json.sub, inset: json.inset, n, codes, pos: new Map(json.ids.map((id, i) => [id, i])) };
}

/** A strip code from the mean cell colors (like strip_bits in tools/build_strip.py): 0..15 per cell. */
export function stripBits(cells, gw, gh) {
  const n = gw * gh, L = new Float64Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) { L[i] = (cells[i * 3] + cells[i * 3 + 1] + cells[i * 3 + 2]) / 3; m += L[i]; }
  m /= n;
  let sd = 0;
  for (let i = 0; i < n; i++) sd += (L[i] - m) ** 2;
  sd = Math.sqrt(sd / n) + 4;
  const q = new Uint8Array(n);
  for (let i = 0; i < n; i++) q[i] = Math.max(0, Math.min(15, Math.floor((L[i] - m) / sd * 3 + 8)));
  return q;
}

/** A card's strip codes by a quad for the given shifts [dx, dy, scale]. img — photo pixels, cache — a Map of levels. */
export function stripHashes(S, img, quad, cache = new Map(), offsets = COARSE) {
  const s = pickScale(S, quad), lv = level(img, s, cache);
  return offsets.map(([dx, dy, sc]) => stripBits(gridCells(S, lv, s, quad, dx, dy, sc), S.grid[0], S.grid[1]));
}

/**
 * Distances from the photo strip to the cards ids with an alignment search: a coarse grid, then refinement around the three best
 * shifts (by any of the cards). A Map id → distance (in tenths; ~3 — the same strip, ~18 — a different one).
 */
export function stripDistances(S, img, quad, ids, cache = new Map()) {
  const one = (q, k) => { let d = 0; for (let i = 0, o = k * S.n; i < S.n; i++, o++) { const t = q[i] - S.codes[o]; d += t * t; } return d; };
  const ks = ids.map(id => S.pos.get(id)).filter(k => k !== undefined), best = new Map(ks.map(k => [k, Infinity]));
  const run = offs => stripHashes(S, img, quad, cache, offs).map((q, n) => {
    let m = Infinity;
    for (const k of ks) { const d = one(q, k); if (d < best.get(k)) best.set(k, d); if (d < m) m = d; }
    return { o: offs[n], m };
  });
  const lead = run(COARSE).sort((a, b) => a.m - b.m).slice(0, 3);
  for (const { o } of lead) run(FINE.map(([dx, dy, sc]) => [o[0] + dx, o[1] + dy, o[2] + sc]));
  return new Map(ids.map(id => [id, S.pos.has(id) ? Math.round(best.get(S.pos.get(id)) / S.n * 100) / 10 : Infinity]));
}

/** The strip distance to an index card: the minimum over shifts of the mean squared code difference; Infinity — no such card. */
export function stripDistance(S, qs, id) {
  const k = S.pos.get(id);
  if (k === undefined) return Infinity;
  let m = Infinity;
  for (const q of qs) {
    let d = 0;
    for (let i = 0, o = k * S.n; i < S.n; i++, o++) { const t = q[i] - S.codes[o]; d += t * t; }
    if (d < m) m = d;
  }
  return Math.round(m / S.n * 100) / 10; // in tenths: ~0 — the same strip, ~18 — a different one
}

/**
 * Reorder a tie by image using the number strip. visual — { top, dist, has } from phash.nearest;
 * getDistances(ids) — distances from the photo strip to these cards (computed only on a tie); sameArt(a, b) — the same artwork in the catalog (only such cards are reordered). The leader changes only if another card's strip is closer
 * by at least margin (tenths of the strip distance). Image distances stay the same per position (the VIS thresholds do not change):
 * a tie stays a tie and the row still asks for a check, but the card with the matching number comes first.
 */
export function refineByNumber(S, visual, getDistances, margin = S.margin ?? 0.5, sameArt = () => true) {
  const top = visual.top;
  if (!top.length) return visual;
  const best = top[0].d, tied = top.filter(t => t.d <= best + NEAR && S.pos.has(t.id) && (t === top[0] || sameArt(top[0].id, t.id)));
  if (tied.length < 2) return visual;
  const sd = getDistances(tied.map(t => t.id));
  const order = tied.slice().sort((a, b) => sd.get(a.id) - sd.get(b.id) || a.d - b.d);
  if (order[0].id === tied[0].id || sd.get(order[0].id) + margin > sd.get(tied[0].id)) return visual;
  const slots = top.map((t, i) => (sd.has(t.id) ? i : -1)).filter(i => i >= 0), out = top.slice(), over = new Map();
  slots.forEach((i, j) => { out[i] = { id: order[j].id, d: top[i].d }; over.set(order[j].id, top[i].d); });
  return { ...visual, top: out, over, dist: id => (over.has(id) ? over.get(id) : visual.dist(id)),
    number: { from: tied[0].id, to: order[0].id, strip: Object.fromEntries(sd) } };
}
