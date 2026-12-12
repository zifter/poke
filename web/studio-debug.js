// Drawing for the studio's "How Poke saw it" view (web/studio.js): the photo-level layers over the photo and the pocket-level
// explanation. The data comes from web/recog-debug.js (the app's own pipeline with its trace on); this file only draws it.
// Colors are web/theme.css tokens read at draw time, so both themes work.

import { FATES, passOf, rectify } from './recog-debug.js';
import { ART } from './phash.js';

const FATE_TOKEN = {
  kept: '--ok', second: '--link', grid: '--focus', empty: '--warn', block: '--accent', half: '--warn-ink', secondWeak: '--sym-gold',
  size: '--master', nested: '--way', polarity: '--line', overlap: '--muted',
};
export const LAYERS = ['work', 'edges', 'lines', 'cands', 'final'];

const token = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'gray';
export const fateColor = fate => token(FATE_TOKEN[fate] || '--muted');

/** A point of the photo (0..1 of its width and height) in the view turned by rot degrees clockwise (0..1 of the view). */
export function toView([u, v], rot) {
  return rot === 90 ? [1 - v, u] : rot === 180 ? [1 - u, 1 - v] : rot === 270 ? [v, 1 - u] : [u, v];
}
export function fromView([u, v], rot) {
  return rot === 90 ? [v, 1 - u] : rot === 180 ? [1 - u, 1 - v] : rot === 270 ? [1 - v, u] : [u, v];
}

/** The canvas transform from photo pixels (w × h) to the turned view's canvas pixels (DW × DH). */
export function viewMatrix(rot, w, h, DW, DH) {
  const P = p => { const [x, y] = toView(p, rot); return [x * DW, y * DH]; };
  const p0 = P([0, 0]), p1 = P([1, 0]), p2 = P([0, 1]);
  return [(p1[0] - p0[0]) / w, (p1[1] - p0[1]) / w, (p2[0] - p0[0]) / h, (p2[1] - p0[1]) / h, p0[0], p0[1]];
}

function hueRgb(deg) {
  const h = deg / 60, x = 1 - Math.abs((h % 2) - 1), c = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6];
  return c.map(v => Math.round(60 + 195 * v));
}

function bitmap(w, h, fill) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d'), im = g.createImageData(w, h);
  fill(im.data);
  g.putImageData(im, 0, 0);
  return c;
}

const quadPath = (g, q) => { g.beginPath(); q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };

/**
 * Draw the photo-level layers. dbg: { trace, frames, w, h } from the studio's trace; opts: { rot, layers: Set, fates: Set,
 * pass: 'upright' | 'sideways', sel: the selected debug frame }.
 */
export function drawLayers(canvas, dbg, { rot, layers, fates, pass, sel }) {
  const g = canvas.getContext('2d'), DW = canvas.width, DH = canvas.height;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, DW, DH);
  const base = viewMatrix(rot, dbg.w, dbg.h, DW, DH), px = 1 / Math.hypot(base[0], base[1]);
  const P = passOf(dbg.trace, pass), D = P.detect;
  const inPass = () => { g.setTransform(...base); if (P.turned) g.transform(0, -1, 1, 0, 0, P.w); };
  const W = P.turned ? P.w : dbg.w, H = P.turned ? P.h : dbg.h;
  if (D?.work && layers.has('work')) {
    const { planes, w, h } = D.work;
    const c = bitmap(w, h, d => { for (let i = 0, o = 0; i < w * h; i++, o += 4) { d[o] = planes[0][i]; d[o + 1] = planes[1 % planes.length][i]; d[o + 2] = planes[2 % planes.length][i]; d[o + 3] = 255; } });
    inPass(); g.imageSmoothingEnabled = false; g.drawImage(c, 0, 0, W, H);
  }
  if (D?.orient && layers.has('edges')) {
    const { w, h } = D.work, o = D.orient;
    const c = bitmap(w, h, d => { for (let i = 0; i < w * h; i++) if (o[i] >= 0) { const [r, gg, b] = hueRgb(o[i]); d.set([r, gg, b, 255], i * 4); } });
    inPass(); g.imageSmoothingEnabled = false; g.drawImage(c, 0, 0, W, H);
  }
  if (D?.lines && layers.has('lines')) {
    inPass();
    g.strokeStyle = token('--link'); g.globalAlpha = 0.55; g.lineWidth = px;
    const L = Math.hypot(W, H);
    for (const l of D.lines) {
      const c = Math.cos(l.t * Math.PI / 180), s = Math.sin(l.t * Math.PI / 180), x = l.r * c, y = l.r * s;
      g.beginPath(); g.moveTo(x + L * s, y - L * c); g.lineTo(x - L * s, y + L * c); g.stroke();
    }
    g.globalAlpha = 1;
  }
  if (D?.frames && layers.has('cands')) {
    inPass();
    g.lineWidth = 1.5 * px;
    for (const fate of FATES) {
      if (!fates.has(fate)) continue;
      g.strokeStyle = fateColor(fate); g.globalAlpha = fate === 'overlap' || fate === 'polarity' ? 0.35 : 0.85;
      for (const f of D.frames) if (f.fate === fate) { quadPath(g, f.quad); g.stroke(); }
    }
    g.globalAlpha = 1;
  }
  if (layers.has('final')) {
    g.setTransform(...base);
    dbg.frames.forEach(fr => {
      const final = fr.kind === 'final';
      g.strokeStyle = fr === sel ? token('--focus') : final ? token(fr.f.kind === 'back' ? '--muted' : '--ok') : token('--warn');
      g.lineWidth = (fr === sel ? 4 : 2.5) * px;
      g.setLineDash(final ? [] : fr.kind === 'empty' ? [2 * px, 4 * px] : [8 * px, 5 * px]);
      quadPath(g, fr.quad); g.stroke();
    });
    g.setLineDash([]);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}

/** The debug frame under a view point (0..1 of the view), smallest first; null if none. */
export function frameAt(dbg, rot, point) {
  const [u, v] = fromView(point, rot), x = u * dbg.w, y = v * dbg.h;
  const inside = q => { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; const z = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); if (z !== 0) { if (s && Math.sign(z) !== s) return false; s = Math.sign(z); } } return true; };
  const area = q => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % 4]; return s + p[0] * n[1] - n[0] * p[1]; }, 0));
  return dbg.frames.filter(fr => inside(fr.quad)).sort((a, b) => area(a.quad) - area(b.quad))[0] || null;
}

const num = v => (v === null || v === undefined ? '—' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v));
const sign = v => (v > 0 ? '+' : '') + Math.round(v * 100) + '%';

/**
 * The pocket-level explanation as HTML (canvases are painted by paintExplain). x — explainFrame's answer; frame — the debug frame
 * or null; det — its detection in the match trace; helpers: { tr, esc, cardName }.
 */
export function explainHtml(x, frame, det, { tr, esc, cardName }) {
  const kind = !frame ? 'ex_frameDrawn' : frame.kind === 'final' ? 'ex_frameFinal' : frame.kind === 'empty' ? 'ex_frameEmpty' : 'ex_frameDropped';
  const rows = x.offsets.map(o => `<tr><td>${esc(o.dx || o.dy ? `${o.dx ? 'x' + sign(o.dx) : ''}${o.dy ? ' y' + sign(o.dy) : ''}` : o.s !== 1 ? '×' + o.s : '0')}</td><td>${o.best}</td><td>${num(o.top)}</td></tr>`).join('');
  const cands = x.top.map((t, i) => `<tr${i ? '' : ' class="on"'}><td><b>${esc(t.id)}</b> <small>${esc(cardName(t.id))}</small></td><td>${t.hash}</td><td>${t.combined === null ? '—' : Math.round(t.combined)}</td><td>${t.d}</td></tr>`).join('');
  const checks = [];
  checks.push(x.back ? tr('ex_back', { d: x.back.d, max: x.back.max, gate: x.back.gate }) : tr('ex_backNone'));
  if (x.insert) {
    checks.push(tr('ex_insert', { white: num(x.insert.whiteOf), wmin: x.insert.white, color: num(x.insert.colorOf), cmax: x.insert.color, minD: x.insert.minD }));
    checks.push(tr('ex_bare', { color: num(x.insert.colorOf), art: num(x.insert.artColor), max: x.insert.bare, minD: x.insert.bareD }));
  }
  if (x.pocket) checks.push(x.pocket.med ? tr('ex_pocket', { tex: num(x.pocket.tex), found: num(x.pocket.foundMin), inferred: num(x.pocket.inferredMin) }) : tr('ex_pocketNone', { tex: num(x.pocket.tex) }));
  if (x.energy) checks.push(tr('ex_energy', { id: x.energy.id }));
  if (x.strip) checks.push(tr('ex_strip', { from: x.strip.from, to: x.strip.to }));
  const steps = [];
  const r = v => Math.round(v);
  if (det?.frames) steps.push(tr('ex_detFrames', { list: det.frames.slice(0, 6).map(c => r(c.d) + (c.main ? '*' : '')).join(', ') }));
  if (det?.refined) steps.push(tr('ex_refined', { from: r(det.refined.from), d: r(det.refined.d), how: det.refined.combined ? tr('ex_refinedComb') : '' }));
  if (det?.yielded) steps.push(tr('ex_yielded'));
  if (det?.split) steps.push(tr('ex_split', { list: det.split.map(h => 'd ' + r(h.d)).join(', ') }));
  return `<h3>${esc(tr('ex_title'))}</h3>
    <p class="st-ex-decision"><b>${esc(tr('ex_decision'))}:</b> ${esc(tr('why_' + x.decision.code, x.decision.params))}</p>
    <p class="st-note-line">${esc(tr(kind))}</p>
    <div class="st-ex-pics">
      <figure><canvas data-x="rect" width="126" height="176"></canvas><figcaption>${esc(tr('ex_rectified'))}</figcaption></figure>
      <figure><canvas data-x="win" width="136" height="128"></canvas><figcaption>${esc(tr('ex_window'))}</figcaption></figure>
      <figure><canvas data-x="hash" width="128" height="128"></canvas><figcaption>${esc(tr('ex_hash'))}</figcaption></figure>
    </div>
    ${steps.length ? `<ul class="st-ex-list">${steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
    <h4>${esc(tr('ex_cands'))}</h4>
    <table class="st-ex-table"><thead><tr><th></th><th>${esc(tr('ex_hashD'))}</th><th>${esc(tr('ex_combD'))}</th><th>${esc(tr('ex_finalD'))}</th></tr></thead><tbody>${cands}</tbody></table>
    <p class="st-note-line">${esc(tr('ex_margin', { gap: num(x.margin) }))} · ${esc(tr(x.scorer === 'combined' ? 'ex_scorer_combined' : 'ex_scorer_hash'))}</p>
    <h4>${esc(tr('ex_offsets'))}</h4>
    <table class="st-ex-table"><thead><tr><th>${esc(tr('ex_offset'))}</th><th>${esc(tr('ex_best'))}</th><th>${esc(tr('ex_toTop'))}</th></tr></thead><tbody>${rows}</tbody></table>
    <h4>${esc(tr('ex_checks'))}</h4>
    <ul class="st-ex-list">${checks.map(s => `<li>${esc(s)}</li>`).join('')}</ul>`;
}

/** Paint the explanation's canvases: the rectified card with the art window, the hashed window, the hash grid. */
export function paintExplain(root, x, img, quad) {
  const rect = root.querySelector('[data-x="rect"]'), win = root.querySelector('[data-x="win"]'), hash = root.querySelector('[data-x="hash"]');
  if (rect && img) {
    const r = rectify(img, quad, rect.width, rect.height), g = rect.getContext('2d');
    g.putImageData(new ImageData(r.data, r.width, r.height), 0, 0);
    g.strokeStyle = token('--focus'); g.lineWidth = 2;
    g.strokeRect(ART[0] * rect.width, ART[1] * rect.height, (ART[2] - ART[0]) * rect.width, (ART[3] - ART[1]) * rect.height);
  }
  if (win) {
    const { gray, w, h } = x.window, im = new ImageData(w, h);
    for (let i = 0; i < w * h; i++) { const v = gray[i]; im.data.set([v, v, v, 255], i * 4); }
    win.getContext('2d').putImageData(im, 0, 0);
  }
  if (hash) {
    const g = hash.getContext('2d'), n = x.hash.length, s = hash.width / n, on = token('--ink'), off = token('--surface');
    x.hash.forEach((row, y) => row.forEach((b, k) => { g.fillStyle = b ? on : off; g.fillRect(k * s, y * s, s - 0.5, s - 0.5); }));
  }
}
