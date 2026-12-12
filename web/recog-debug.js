// "How Poke saw it": the studio's step-by-step view of one local parse (web/studio.html). Only the studio imports this module;
// the app never does. It runs the app's own pipeline (web/page-scan.js → detect.js + phash.js) with a trace object, which those
// modules fill only when it is passed, and explains a frame with the same exported functions and thresholds the pipeline uses —
// nothing here is a second copy of a recognition step. Works in Node too (tools/test_recog_debug.py): no DOM at the top level.

import { scanPage } from './page-scan.js';
import {
  ART, MID, GRID, OFFSETS, BACK, INSERT, SECOND_MAX, ENERGY, artHashQuad, hashesForQuad, nearest, hashConfident, visualForQuad,
  bestDistance, backDistance, plainness, notACard, hamming, homography,
} from './phash.js';
import { embedQuad, embedDistances } from './embed.js';
import { POCKET, texture, bbox, iou } from './detect.js';

/** Detector fates in drawing order (the studio colors and toggles them). */
export const FATES = ['overlap', 'polarity', 'nested', 'size', 'block', 'half', 'secondWeak', 'second', 'grid', 'empty', 'kept'];

/** One parse with every trace on: { page: scanPage's answer, trace: { detect, match, sideways? } }. */
export function traceScan(index, px) {
  const trace = {};
  const page = scanPage(index, px, { trace });
  return { page, trace };
}

/** A point of the photo turned 90° clockwise (the sideways pass) → the original photo; W — the turned photo's width. */
export const fromTurned = W => ([x, y]) => [y, W - x];

/** The pass whose detector layers are drawn: 'upright' or 'sideways' → { detect, match, map } in original photo pixels. */
export function passOf(trace, which = 'upright') {
  const S = trace.sideways;
  if (which === 'sideways' && S?.detect?.frames) {
    const map = fromTurned(S.w), turn = S.turn ?? 90;
    return { detect: S.detect, match: turn === 90 ? S.matchA : S.matchB, map, mapQuad: q => q.map(map), turned: true, w: S.w, h: S.h };
  }
  return { detect: trace.detect, match: trace.match, map: p => p, mapQuad: q => q, turned: false };
}

/**
 * Every frame the studio can explain, in original photo pixels: the final ones (shown cards, unsure ones, backs), the ones
 * matching dropped (insert, weak second-pass frame, lost to an overlap) and the detector's dropped empty pockets.
 * [{ quad, kind: 'final' | 'dropped' | 'empty', why?, f?, n? }]
 */
export function debugFrames(page, trace) {
  const sidewaysUsed = !!trace.sideways?.used, P = passOf(trace, sidewaysUsed ? 'sideways' : 'upright');
  const dets = P.match?.dets || [], near = (a, b) => iou(bbox(a), bbox(b)) > 0.9;
  // n — the detection a final frame came from (its taken frame, or one of its halves after a split), for the match trace.
  const out = page.found.map(f => {
    const n = dets.findIndex(t => (t.taken && near(P.mapQuad(t.taken), f.quad)) || (t.split || []).some(h => near(P.mapQuad(h.quad), f.quad))
      || (t.back === 'detector' && near(P.mapQuad(t.quad), f.quad)));
    return { quad: f.quad, kind: 'final', f, ...(n >= 0 ? { n } : {}) };
  });
  dets.forEach((t, n) => {
    for (const d of t.dropped || []) out.push({ quad: P.mapQuad(d.quad), kind: 'dropped', why: d.why, d: d.d, top: d.top, n });
    if (t.lost) out.push({ quad: P.mapQuad(t.quad), kind: 'dropped', why: t.lost, n });
  });
  for (const fr of P.detect?.frames || []) if (fr.fate === 'empty') out.push({ quad: P.mapQuad(fr.quad), kind: 'empty', why: 'empty', tex: fr.tex, inferred: fr.was === 'grid' });
  return out;
}

/** The frame of debugFrames that best covers a box [ymin, xmin, ymax, xmax] 0..1000 (IoU ≥ min), or null. */
export function frameForBox(frames, box, w, h, min = 0.3) {
  const b = [box[1] / 1000 * w, box[0] / 1000 * h, box[3] / 1000 * w, box[2] / 1000 * h];
  let best = null, v = min;
  for (const fr of frames) { const u = iou(bbox(fr.quad), b); if (u >= v) { v = u; best = fr; } }
  return best;
}

/** The 32 bytes of a catalog card's artwork hash, or null. */
export function indexHash(index, id) {
  const i = index.pos.get(id);
  return i === undefined ? null : new Uint8Array(index.words.buffer.slice(i * 32, i * 32 + 32));
}

/** The 256 hash bits as GRID rows (16 × 16: each bit — "this cell is brighter than the one to its right"). */
export function hashBits(bytes) {
  const [gw, gh] = GRID, rows = [];
  for (let y = 0, k = 0; y < gh; y++) {
    const row = [];
    for (let x = 0; x < gw - 1; x++, k++) row.push((bytes[k >> 3] >> (k & 7)) & 1);
    rows.push(row);
  }
  return rows;
}

/** The card rectified by its quad (TL, TR, BR, BL) into W×H RGBA pixels (img: { data, width, height, channels }). */
export function rectify(img, quad, W, H) {
  const { width: w, height: h, data } = img, ch = img.channels || 4, H2 = homography(quad), out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) {
    const [px, py] = H2((x + 0.5) / W, (y + 0.5) / H);
    const xi = Math.max(0, Math.min(w - 1, Math.round(px))), yi = Math.max(0, Math.min(h - 1, Math.round(py))), i = (yi * w + xi) * ch;
    out[o] = data[i]; out[o + 1] = data[i + 1]; out[o + 2] = data[i + 2]; out[o + 3] = 255;
  }
  return { data: out, width: W, height: H };
}

/**
 * Everything the pipeline computed for one frame, recomputed with its own functions: the hashed artwork window and its hash,
 * each window offset, the top candidates (dHash, combined and final distances), the back, insert and empty-pocket checks,
 * the energy and number-strip tie-breaks, and the decision with a reason code (studio strings: why_<code>).
 * show — the app's limit for showing a frame as a card (core.js VIS.maxBest + 10); confirm, margin — VIS.confirm, VIS.margin.
 * frame — an item of debugFrames, or null for a frame the detector did not find (a box the owner drew).
 */
export function explainFrame(index, src, img, quad, { frame = null, trace = null, show = 100, confirm = 90, margin = 12 } = {}) {
  const win = {}, hash = artHashQuad(src, quad, 0, 0, 1, win);
  const hashes = hashesForQuad(src, quad), plain = nearest(index, hashes, 12);
  const useEmb = !!(index.emb && img);
  const comb = useEmb ? nearest(index, hashes, 12, embedDistances(index.emb, embedQuad(index.emb, img, quad, src.levels3 ||= new Map()))) : null;
  const confident = hashConfident(plain);
  const v = visualForQuad(index, src, quad);
  const topId = v.top[0]?.id, topHash = topId ? indexHash(index, topId) : null;
  const offsets = OFFSETS.map(([dx, dy, s], i) => ({ dx, dy, s, best: bestDistance(index, [hashes[i]]), top: topHash ? hamming(hashes[i], topHash) : null }));
  const top = v.top.slice(0, 5).map(t => ({ id: t.id, d: t.d, hash: plain.dist(t.id), combined: comb ? comb.dist(t.id) : null }));
  const d = v.top[0]?.d ?? 256, gap = v.top.length > 1 ? v.top[1].d - v.top[0].d : null;
  const back = index.backs ? backDistance(index, src, [quad]) : null;
  const paper = img ? plainness(img, quad) : null;
  const tex = img ? texture(img, quad) : null, P = trace?.detect?.pocket;
  const out = {
    window: { gray: win.gray, w: MID[0], h: MID[1], art: ART }, hash: hashBits(hash), offsets,
    top, d, margin: gap, scorer: comb && !confident ? 'combined' : 'hash', confident,
    back: back === null ? null : { d: back, gate: BACK.gate, max: BACK.max, near: BACK.near },
    insert: paper && { ...paper, minD: INSERT.minD, white: INSERT.white, color: INSERT.color, bareD: INSERT.bareD, bare: INSERT.bare,
      whiteOf: paper.white, colorOf: paper.color, dropped: notACard(src, quad, d) },
    pocket: tex === null ? null : { tex, med: P?.med ?? null, ratio: POCKET.ratio, strict: POCKET.strict,
      inferredMin: P?.med ? POCKET.ratio * P.med : null, foundMin: P?.med ? POCKET.strict * P.med : null },
    energy: v.energy ? { id: v.energy, weight: ENERGY.weight, margin: ENERGY.margin } : null,
    strip: v.number ? { from: v.number.from, to: v.number.to, strip: v.number.strip } : null,
  };
  out.decision = decide(out, frame, { show, confirm, margin });
  return out;
}

/** The decision for a frame and its reason: { code, params } (the studio shows tr('why_' + code, params)). */
export function decide(x, frame, { show, confirm, margin }) {
  const d = x.d, f = frame?.f;
  if (f?.kind === 'back') return { code: 'back', params: { d: x.back?.d ?? '—', max: BACK.max } };
  if (f) {
    const params = { id: f.visual?.top?.[0]?.id ?? '', d: Math.round(f.visual?.top?.[0]?.d ?? d), max: show, gap: x.margin ?? '—', margin, confirm };
    if (params.d > show) return { code: 'far', params };
    if (params.d <= confirm && (x.margin ?? 0) >= margin) return { code: 'card', params };
    return { code: 'unsure', params };
  }
  if (frame?.kind === 'dropped') {
    if (frame.why === 'insert') return x.insert && x.insert.whiteOf >= INSERT.white
      ? { code: 'insert', params: { white: x.insert.whiteOf.toFixed(2), wmin: INSERT.white, color: x.insert.colorOf.toFixed(2), cmax: INSERT.color, d: frame.d } }
      : { code: 'bare', params: { color: (x.insert?.colorOf ?? 0).toFixed(2), max: INSERT.bare, d: frame.d } };
    if (frame.why === 'secondWeak') return { code: 'secondWeak', params: { d: frame.d, max: SECOND_MAX } };
    return { code: frame.why, params: { d } };   // overlap, backCovered
  }
  if (frame?.kind === 'empty') {
    const min = frame.inferred ? x.pocket?.inferredMin : x.pocket?.foundMin;
    return { code: 'empty', params: { tex: (frame.tex ?? x.pocket?.tex ?? 0).toFixed(1), min: min == null ? '—' : min.toFixed(1) } };
  }
  return { code: 'missed', params: { id: x.top[0]?.id ?? '—', d } };
}
