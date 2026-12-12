// One local parse of a photo: detector + index matching (web/detect.js + web/phash.js), shared by the main thread
// (web/recog.js), the Web Worker (web/recog-worker.js) and the benchmarks, so they all run the same steps.
//
// Sideways shots: the detector looks for upright cards only (a sideways frame inside an upright card is a common false frame).
// When a binder is photographed with the phone turned (the photo has no orientation tag, so it arrives rotated by 90°), the
// cards lie sideways: the detector finds halves of cards and nothing matches well. If no frame of the upright pass matches
// a card at least SIDEWAYS.good, the photo is parsed once more turned by 90° and matched in both card orientations (90° and
// 270°: the same detections with the corners shifted by two). The pass with more good matches wins; frames are returned in
// the coordinates of the original photo, corners in card order (TL of the card first).

import { photoSource, matchDetections } from './phash.js';
import { detectCards, grayOf } from './detect.js';

export const SIDEWAYS = { good: 55 };

const now = () => performance.now();
const bestD = found => Math.min(256, ...found.map(f => f.visual.top[0]?.d ?? 256));
const goodCount = found => found.filter(f => (f.visual.top[0]?.d ?? 256) <= SIDEWAYS.good).length;

/**
 * Parse photo pixels px = { img, gray, w, h } (img: ImageData or { data, width, height, channels }).
 * Returns { found, src, timings: { pyramid, detect, match, sideways? } }: src — the matching source of the original photo
 * (for visualForQuad on other frames). A frame of the sideways pass has sideways: true and turn: 90 or 270 — the clockwise
 * turn of the photo that makes that card upright.
 * trace — only the studio's debug view passes an object (web/recog-debug.js): it gets detect, match and sideways traces.
 */
export function scanPage(index, px, { trace = null } = {}) {
  const tm = {};
  let t = now();
  const src = { index, ...photoSource(px.gray, px.w, px.h, px.img) };
  tm.pyramid = now() - t; t = now();
  const dets = detectCards(px.img, trace ? { trace: (trace.detect = {}) } : {});
  tm.detect = now() - t; t = now();
  let found = matchDetections(index, src, dets, trace ? { trace: (trace.match = {}) } : {});
  tm.match = now() - t;
  if (!goodCount(found)) {
    t = now();
    const side = sidewaysPass(index, px, trace);
    const better = side && (goodCount(side) > goodCount(found) || (!found.length && side.length));
    if (trace) Object.assign(trace.sideways, { used: !!better, good: side ? goodCount(side) : 0, uprightGood: goodCount(found) });
    if (better) found = side;
    tm.sideways = now() - t;
  }
  return { found, src, timings: tm };
}

/** The photo turned by 90° clockwise: matched in both card orientations, the better one mapped back; null if nothing matched. */
function sidewaysPass(index, px, trace = null) {
  const img = rotate90(px.img), W = img.width, H = img.height;
  const src = { index, ...photoSource(grayOf(img.data, W, H, img.channels), W, H, img) };
  const T = trace ? (trace.sideways = { detect: {}, w: W, h: H }) : null;
  const dets = detectCards(img, T ? { trace: T.detect } : {});
  if (!dets.length) return null;
  const flip = q => [q[2], q[3], q[0], q[1]];
  const flipped = dets.map(d => ({ ...d, quad: flip(d.quad), alts: (d.alts || []).map(flip) }));
  // Both card orientations are matched; the one with more good matches wins (then the closer best match). Choosing it on a
  // few frames or by dHash alone failed on pages where printed inserts or stadium cards come first.
  const a = matchDetections(index, src, dets, T ? { trace: (T.matchA = {}) } : {});
  const b = matchDetections(index, src, flipped, T ? { trace: (T.matchB = {}) } : {});
  const pick = goodCount(b) > goodCount(a) || (goodCount(b) === goodCount(a) && bestD(b) < bestD(a)) ? b : a;
  // a: the cards are upright in the photo turned 90° clockwise; b: upside down there, so upright after 270°.
  const turn = pick === a ? 90 : 270;
  if (T) Object.assign(T, { turn, goodA: goodCount(a), goodB: goodCount(b), bestA: bestD(a), bestB: bestD(b) });
  // Back to the original photo: (x', y') in the turned photo is (y', h - x') in the original (h — the original height = W).
  const back = q => q.map(([x, y]) => [y, W - x]);
  const r = v => Math.round(Math.max(0, Math.min(1000, v)));
  return pick.map(f => {
    const quad = back(f.quad), xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
    return { ...f, quad, sideways: true, turn,
      box2d: [r(Math.min(...ys) / px.h * 1000), r(Math.min(...xs) / px.w * 1000), r(Math.max(...ys) / px.h * 1000), r(Math.max(...xs) / px.w * 1000)] };
  });
}

/** Pixels turned by 90° clockwise (the same channel layout): the original (x, y) goes to (h - 1 - y, x). */
export function rotate90(img) {
  const { width: w, height: h, data } = img, ch = img.channels || 4, out = new Uint8ClampedArray(w * h * ch);
  for (let y = 0; y < h; y++) {
    const nx = h - 1 - y;
    for (let x = 0, i = y * w * ch; x < w; x++, i += ch) {
      const o = (x * h + nx) * ch;
      for (let c = 0; c < ch; c++) out[o + c] = data[i + c];
    }
  }
  return { data: out, width: h, height: w, channels: ch };
}
