// Локальный разбор фото (детектор + сверка с индексами) для экрана «Фото»: по умолчанию в Web Worker
// (web/recog-worker.js) — интерфейс не замирает на время разбора; без поддержки воркера, при его сбое
// или с ?recog=js — в главном потоке, как раньше (phash.recogFlag).
// Ответ одинаков: [{ quad, box2d, inferred, visual }] и visualOf(quad) для рамок Gemini по тем же пикселям.
// Пиксели фото живут только в памяти: в главном потоке — до release(), в воркере — там же, до release().

import { loadIndex, photoSource, visualForQuad, matchDetections, recogFlag, recogFlags } from './phash.js';
import { detectCards, photoPixels } from './detect.js';

const now = () => performance.now();

/**
 * Разобрать фото (Blob). timings — вернуть время этапов (мс). Возвращает
 * { found, w, h, visualOf(quad) → Promise<visual|null>, release(), timings, via: 'main' | 'worker', simd }.
 */
export async function localScan(photo, { timings = false } = {}) {
  if (useWorker()) {
    try { return await workerScan(photo); } catch (err) { if (err?.fallback !== true) throw err; workerBroken = true; }
  }
  const tm = {};
  let t = now();
  const [index, px] = await Promise.all([loadIndex(), photoPixels(photo)]);
  tm.decode = now() - t; t = now();
  let src = { index, ...photoSource(px.gray, px.w, px.h, px.img) };
  tm.pyramid = now() - t; t = now();
  const dets = detectCards(px.img);
  tm.detect = now() - t; t = now();
  const found = matchDetections(index, src, dets);
  tm.match = now() - t;
  return { found, w: src.w, h: src.h, timings: timings ? tm : undefined, via: 'main', simd: !!index.fast,
    visualOf: async quad => (src ? visualForQuad(src.index, src, quad) : null), release: () => { src = null; } };
}

/** Прогрев: загрузить индексы заранее — там, где пойдёт разбор (в воркере при флаге worker). Ошибки молча. */
export function warmup() {
  const p = useWorker() ? workerIds().catch(() => { workerBroken = true; return loadIndex(); }) : loadIndex();
  p.catch(() => {});
}

// ---------- Web Worker ----------

// Модульный воркер с OffscreenCanvas; не загрузился или упал — до перезагрузки страницы разбор в главном потоке.
const workerSupported = () => typeof Worker === 'function' && typeof OffscreenCanvas === 'function';
let workerBroken = false;
const useWorker = () => !workerBroken && recogFlag('worker') && workerSupported();
let worker = null, seq = 0, ids = null, pos = null;
const pending = new Map();

function call(msg, transfer = []) {
  if (!worker) {
    try { worker = new Worker(new URL('./recog-worker.js', import.meta.url), { type: 'module' }); }
    catch { return Promise.reject(Object.assign(Error('worker'), { fallback: true })); }
    worker.onmessage = e => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); e.data.error ? p.err(Object.assign(Error(e.data.error), { fallback: !!e.data.fallback })) : p.ok(e.data); } };
    worker.onerror = e => { for (const p of pending.values()) p.err(Object.assign(Error(e.message || 'worker'), { fallback: true })); pending.clear(); worker = null; };
  }
  const id = ++seq;
  return new Promise((ok, err) => { pending.set(id, { ok, err }); worker.postMessage({ ...msg, id, flags: recogFlags() }, transfer); });
}

/** Результат сверки из воркера → тот же объект, что у phash.nearest / numstrip.refineByNumber. */
function revive(v) {
  if (!v) return null;
  const over = new Map(v.over || []);
  return { top: v.top, number: v.number, has: id => pos.has(id),
    dist: id => (over.has(id) ? over.get(id) : pos.has(id) ? v.all[pos.get(id)] : 256) };
}

let idsP = null;
function workerIds() {
  idsP ||= call({ type: 'ids' }).then(r => { ids = r.ids; pos = new Map(ids.map((id, i) => [id, i])); })
    .catch(err => { idsP = null; throw err; });
  return idsP;
}

async function workerScan(photo) {
  await workerIds();
  const r = await call({ type: 'scan', photo });
  const scan = r.scan;
  return { found: r.found.map(f => ({ ...f, visual: revive(f.visual) })), w: r.w, h: r.h, timings: r.timings, via: 'worker', simd: r.simd,
    visualOf: async quad => revive((await call({ type: 'visual', scan, quad })).visual),
    release: () => { call({ type: 'release', scan }).catch(() => {}); } };
}
