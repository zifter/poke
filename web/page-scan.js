// One local parse of a photo: detector + index matching (web/detect.js + web/phash.js), shared by the main thread
// (web/recog.js), the Web Worker (web/recog-worker.js) and the benchmarks, so they all run the same steps.
//
// Sideways shots: the detector looks for upright cards only (a sideways frame inside an upright card is a common false frame).
// When a binder is photographed with the phone turned (the photo has no orientation tag, so it arrives rotated by 90°), the
// cards lie sideways: the detector finds halves of cards and nothing matches well. If no frame of the upright pass matches
// a card at least SIDEWAYS.good, the photo is parsed once more turned by 90°. The card orientation of that pass (90° or 270°:
// the same detections with the corners shifted by two) is chosen by matching a few detections both ways, then the page is
// matched once. The pass with more good matches wins; frames are returned in the coordinates of the original photo,
// corners in card order (TL of the card first).

import { photoSource, matchDetections } from './phash.js';
import { detectCards, grayOf } from './detect.js';

export const SIDEWAYS = { good: 55, probe: 3 };

const now = () => performance.now();
const goodCount = found => found.filter(f => (f.visual.top[0]?.d ?? 256) <= SIDEWAYS.good).length;
const bestD = found => Math.min(256, ...found.map(f => f.visual.top[0]?.d ?? 256));

/**
 * Parse photo pixels px = { img, gray, w, h } (img: ImageData or { data, width, height, channels }).
 * Returns { found, src, timings: { pyramid, detect, match, sideways? } }: src — the matching source of the original photo
 * (for visualForQuad on other frames).
 */
export function scanPage(index, px) {
  const tm = {};
  let t = now();
  const src = { index, ...photoSource(px.gray, px.w, px.h, px.img) };
  tm.pyramid = now() - t; t = now();
  const dets = detectCards(px.img);
  tm.detect = now() - t; t = now();
  let found = matchDetections(index, src, dets);
  tm.match = now() - t;
  if (!goodCount(found)) {
    t = now();
    const side = sidewaysPass(index, px);
    if (side && (goodCount(side) > goodCount(found) || (!found.length && side.length))) found = side;
    tm.sideways = now() - t;
  }
  return { found, src, timings: tm };
}

/** The photo turned by 90° clockwise: matched in both card orientations, the better one mapped back; null if nothing matched. */
function sidewaysPass(index, px) {
  const img = rotate90(px.img), W = img.width, H = img.height;
  const src = { index, ...photoSource(grayOf(img.data, W, H, img.channels), W, H, img) };
  const dets = detectCards(img);
  if (!dets.length) return null;
  const flip = q => [q[2], q[3], q[0], q[1]];
  const flipped = dets.map(d => ({ ...d, quad: flip(d.quad), alts: (d.alts || []).map(flip) }));
  // The orientation is chosen on a few detections (all cards of a page lie the same way), then the page is matched once.
  const few = list => list.filter(d => !d.inferred).slice(0, SIDEWAYS.probe);
  const better = (b, a) => goodCount(b) > goodCount(a) || (goodCount(b) === goodCount(a) && bestD(b) < bestD(a));
  const pa = matchDetections(index, src, few(dets)), pb = matchDetections(index, src, few(flipped));
  const pick = matchDetections(index, src, better(pb, pa) ? flipped : dets);
  // Back to the original photo: (x', y') in the turned photo is (y', h - x') in the original (h — the original height = W).
  const back = q => q.map(([x, y]) => [y, W - x]);
  const r = v => Math.round(Math.max(0, Math.min(1000, v)));
  return pick.map(f => {
    const quad = back(f.quad), xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
    return { ...f, quad, sideways: true,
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
