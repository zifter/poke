// A Web Worker for local photo parsing (the worker flag, web/recog.js): the same detect.js and phash.js code off the main thread.
// The photo arrives as a Blob and is decoded here (createImageBitmap + OffscreenCanvas); pixels live only in the worker's memory
// until release (they are needed for Gemini frames) and never get to disk or a cache.

import { loadIndex, photoSource, visualForQuad, matchDetections, setRecogFlags } from './phash.js';
import { detectCards, grayOf } from './detect.js';

const scans = new Map();
let next = 0;
const now = () => performance.now();

async function pixels(blob) {
  const bmp = await createImageBitmap(blob);
  try {
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    const img = g.getImageData(0, 0, c.width, c.height);
    return { img, gray: grayOf(img.data, c.width, c.height), w: c.width, h: c.height };
  } finally { bmp.close?.(); }
}

/** visual → data for postMessage (functions are not passed): top, distances to all cards and number strip substitutions. */
const pack = v => v && { top: v.top, all: v.all, over: v.over ? [...v.over] : null, number: v.number };

self.onmessage = async ({ data: m }) => {
  try {
    setRecogFlags(m.flags || '');
    if (m.type === 'ids') { postMessage({ id: m.id, ids: (await loadIndex()).ids }); return; }
    if (m.type === 'scan') {
      const tm = {};
      let t = now();
      const [index, px] = await Promise.all([loadIndex(), pixels(m.photo)]);
      tm.decode = now() - t; t = now();
      const src = { index, ...photoSource(px.gray, px.w, px.h, px.img) };
      tm.pyramid = now() - t; t = now();
      const dets = detectCards(px.img);
      tm.detect = now() - t; t = now();
      const found = matchDetections(index, src, dets);
      tm.match = now() - t;
      const scan = ++next;
      scans.set(scan, src);
      postMessage({ id: m.id, scan, w: src.w, h: src.h, timings: tm, simd: !!index.fast,
        found: found.map(f => ({ quad: f.quad, box2d: f.box2d, inferred: f.inferred, visual: pack(f.visual) })) });
      return;
    }
    if (m.type === 'visual') {
      const src = scans.get(m.scan);
      postMessage({ id: m.id, visual: src ? pack(visualForQuad(src.index, src, m.quad)) : null });
      return;
    }
    if (m.type === 'release') { scans.delete(m.scan); postMessage({ id: m.id }); }
  } catch (err) {
    postMessage({ id: m.id, error: String(err?.message || err), fallback: m.type === 'scan' || m.type === 'ids' });
  }
};
