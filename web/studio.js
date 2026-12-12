// The owner's labeling studio (/studio): recognition test photos in the private poke-labels bucket (worker/labels.js).
// Upload (drag and drop, several files, works on a phone), pre-labeling with the app's own local pipeline (recog.js:
// detect.js + phash.js, WASM SIMD in a Web Worker) on the same 1600 px copy the app parses, then review: frames on the
// photo, the crop next to the phone's top 5, the pocket class, flags, catalog search, drawing and adjusting frames.
// Every save is a new version on the server (history), nothing is overwritten in place. Not linked from the app; noindex.
// The view turns (stored boxes stay in the photo's own coordinates), the selected pocket is compared large and upright with a
// catalog candidate, and "How Poke saw it" traces the same parse on this device step by step (web/recog-debug.js).

import { STUDIO_EN, STUDIO_RU } from './studio-i18n.js';
import { localScan } from './recog.js';
import { quadFromBox, photoPixels } from './detect.js';
import { loadIndex } from './phash.js';
import { S, VIS, boxIou, search, setCatalog, setSets } from './core.js';
import { traceScan, debugFrames, frameForBox, explainFrame, passOf, rectify, FATES } from './recog-debug.js';
import { LAYERS, drawLayers, frameAt, explainHtml, paintExplain, toView, fromView, viewMatrix, fateColor } from './studio-debug.js';

export const KINDS = ['card', 'back', 'placeholder', 'empty', 'unreadable', 'partial'];
export const FLAGS = ['glare', 'angle', 'sleeve', 'jp'];
const FLAG_KEYS = { g: 'glare', a: 'angle', s: 'sleeve', j: 'jp' };
const STATUSES = ['new', 'prelabeled', 'reviewed'];
const ISSUES = ['note', 'uncertain', 'noid', 'wrong', 'unsure', 'missed', 'noframes', 'back', 'placeholder', 'empty', 'unreadable', 'partial', 'glare', 'angle', 'sleeve'];
const SHOW = VIS.maxBest + 10;   // like localItem in core.js: a frame farther than this is not shown as a card
const APP_SIDE = 1600;           // the app downscales a photo to this before parsing (net.js shrink)
const AUTOSAVE_MS = 4000;
const MIN_BOX = 12;              // a drawn frame smaller than this (0..1000 units) is a click, not a frame
const VIEW_SIDE = 2400;          // the turned view and the crop source are drawn from a copy at most this big
const ROTS = [0, 90, 180, 270];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const clamp = v => Math.max(0, Math.min(1000, Math.round(v)));

// ---------- Language (en, ru) ----------

function pickLang() {
  try { const saved = localStorage.getItem('studio-lang'); if (saved === 'en' || saved === 'ru') return saved; } catch { /* private mode */ }
  return /^ru\b/i.test(navigator.languages?.[0] || navigator.language || '') ? 'ru' : 'en';
}
let lang = pickLang();
const tr = (key, params = {}) => String((lang === 'ru' ? STUDIO_RU : STUDIO_EN)[key] ?? STUDIO_EN[key] ?? key)
  .replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');

function applyStatic() {
  document.documentElement.lang = lang;
  document.title = tr('title');
  document.querySelectorAll('[data-s]').forEach(el => { el.textContent = tr(el.dataset.s); });
  $('langBtn').textContent = tr('lang');
  $('search').placeholder = tr('searchHint');
  $('refBtn').title = tr('refTap');
  for (const [id, key] of [['prevPhoto', 'prevPhoto'], ['nextPhoto', 'nextPhoto'], ['prevFrame', 'prevFrame'], ['nextFrame', 'nextFrame'], ['rotL', 'rotL'], ['rotR', 'rotR']]) {
    $(id).title = tr(key); $(id).setAttribute('aria-label', tr(key));
  }
}

// ---------- API ----------

async function api(path, opts = {}) {
  const r = await fetch('./api/labels/' + path, { credentials: 'same-origin', cache: 'no-store', ...opts });
  let data = {};
  try { data = await r.json(); } catch { /* not JSON */ }
  return { status: r.status, ok: r.ok, data };
}
const photoUrl = id => './api/labels/photo/' + id;
const thumbUrl = id => './api/labels/thumb/' + id;

/** An image (Blob) → a JPEG Blob at most maxSide on the long side (the EXIF orientation applied, metadata gone). */
async function toJpeg(blob, maxSide, quality) {
  const bmp = await createImageBitmap(blob);
  try {
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise(ok => c.toBlob(ok, 'image/jpeg', quality));
    return Object.assign(out, { w: bmp.width, h: bmp.height });
  } finally { bmp.close?.(); }
}

let appVersion = '';
fetch('./sw.js', { cache: 'no-store' }).then(r => r.text()).then(t => { appVersion = t.match(/VERSION = '([^']+)'/)?.[1] || ''; }).catch(() => {});

// ---------- Catalog (for candidate images and search) ----------

let catalog = 'idle';
async function loadCatalog() {
  if (catalog !== 'idle') return;
  catalog = 'loading';
  try {
    const r = await fetch('./api/catalog', { credentials: 'omit' });
    const data = await r.json();
    const cols = data.catalogCols;
    if (!Array.isArray(data.catalog) || cols?.[0] !== 'card_id') throw Error('catalog');
    setCatalog(data.catalog.map(row => { const o = {}; cols.forEach((c, i) => { o[c] = row[i]; }); o.id = o.card_id; return o; }));
    setSets(Array.isArray(data.sets) ? data.sets : []);
    catalog = 'ready';
  } catch {
    catalog = 'failed';
  }
  if (st.cur) renderSide();
}
const cardOf = id => S.byId.get(id);
function cardLine(id) {
  const c = cardOf(id);
  if (!c) return { name: id, sub: '', image: '' };
  const set = S.setMap.get(c.set_id);
  return { name: c.name, sub: `${set?.code || c.set_id} ${c.number} · ${id}`, image: c.image || '' };
}

// ---------- State ----------

const st = { items: [], status: 'all', issue: '', busy: false, cur: null, draw: false,
  debug: false, layers: new Set(['cands', 'final']), fates: new Set(FATES.filter(f => f !== 'overlap' && f !== 'polarity')), pass: 'upright' };

const filtered = () => st.items.filter(i => (st.status === 'all' || i.status === st.status) && (!st.issue || i.issues.includes(st.issue)));

async function loadQueue() {
  const items = [];
  let cursor = null;
  do {
    const r = await api('list' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));
    if (!r.ok) throw Error(r.data.error || String(r.status));
    items.push(...r.data.items);
    cursor = r.data.cursor;
  } while (cursor);
  st.items = items.sort((a, b) => a.file.localeCompare(b.file, 'en', { numeric: true }) || a.id.localeCompare(b.id));
}

function updateItem(id, label, issues) {
  const it = st.items.find(i => i.id === id);
  if (!it) return;
  Object.assign(it, { status: label.status, pockets: label.pockets.length, cards: label.pockets.filter(p => p.kind === 'card').length,
    rev: label.rev, auto: !!label.auto, ...(issues ? { issues } : {}) });
}

// ---------- Access ----------

function gate(text, link = false) {
  const g = $('gate');
  g.hidden = false;
  g.innerHTML = esc(text) + (link ? ` <a href="./">${esc(tr('gateOpenApp'))}</a>` : '');
}

async function start() {
  applyStatic();
  let me;
  try { me = await api('me'); } catch { return gate(tr('gateError')); }
  if (me.status === 404) return gate(tr('gateOff'));
  if (me.status === 401) {
    const s = await fetch('./api/drive/session', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
    return s.account ? gate(tr('gateNotOwner', { email: s.email || '', account: s.account })) : gate(tr('gateSignin'), true);
  }
  if (!me.ok) return gate(tr('gateError'));
  $('gate').hidden = true;
  try { await loadQueue(); } catch { return gate(tr('gateError')); }
  route();
  loadCatalog();
}

// ---------- Queue ----------

function renderQueue() {
  const count = s => st.items.filter(i => s === 'all' || i.status === s).length;
  $('statusChips').innerHTML = ['all', ...STATUSES].map(s => `<button type="button" class="st-chip${st.status === s ? ' on' : ''}" data-status="${s}"
    aria-pressed="${st.status === s}">${esc(s === 'all' ? tr('filterAll') : tr('st_' + s))} ${count(s)}</button>`).join('');
  const issues = ISSUES.filter(k => st.items.some(i => i.issues.includes(k)) || st.issue === k);
  $('issueFilter').innerHTML = `<option value="">${esc(tr('issueAny'))}</option>` + issues.map(k =>
    `<option value="${k}"${st.issue === k ? ' selected' : ''}>${esc(tr('is_' + k))} (${st.items.filter(i => i.issues.includes(k)).length})</option>`).join('');
  $('issueFilter').setAttribute('aria-label', tr('issues'));
  const fresh = st.items.filter(needsAuto).length;
  $('prelabelAll').hidden = !fresh;
  $('prelabelAll').disabled = st.busy;
  $('prelabelAll').textContent = tr('prelabelAll', { n: fresh });
  const list = filtered();
  $('grid').innerHTML = list.length ? list.map(i => `<li><button type="button" class="st-tile" data-open="${i.id}">
    <img class="st-thumb" loading="lazy" src="${thumbUrl(i.id)}" alt="">
    <span class="st-tile-body"><b title="${esc(i.file)}">${esc(i.file || i.id)}</b>
      <span><span class="st-pill ${i.status}">${esc(tr('st_' + i.status))}</span> <small>${esc(tr('frames', { n: i.pockets }))}</small></span>
      <span class="st-tags">${i.issues.map(k => `<span class="st-tag">${esc(tr('is_' + k))}</span>`).join('')}</span></span>
  </button></li>`).join('') : `<li class="st-status">${esc(tr('emptyQueue'))}</li>`;
}

function queueMsg(text) { $('queueStatus').textContent = text; }

async function upload(files) {
  const list = [...files].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|avif)$/i.test(f.name));
  if (!list.length || st.busy) return;
  st.busy = true;
  let added = 0, existed = 0;
  const errors = [];
  for (const [i, f] of list.entries()) {
    queueMsg(tr('uploading', { i: i + 1, n: list.length }));
    try {
      // JPEG and PNG go as they are (the server strips metadata); HEIC and others become a JPEG here (no metadata either).
      const body = /^image\/(jpeg|png)$/.test(f.type) ? f : await toJpeg(f, 8192, 0.92);
      const r = await api('photo?name=' + encodeURIComponent(f.name), { method: 'PUT', body, headers: { 'content-type': body.type || 'image/jpeg' } });
      if (!r.ok) throw Error(r.data.error || String(r.status));
      if (r.data.existed) { existed++; continue; }
      added++;
      const thumb = await toJpeg(f, 480, 0.78);
      await api('thumb/' + r.data.id, { method: 'PUT', body: thumb, headers: { 'content-type': 'image/jpeg' } });
    } catch (e) {
      errors.push(tr('uploadFailed', { name: f.name, error: e.message }));
    }
  }
  st.busy = false;
  await loadQueue().catch(() => {});
  renderQueue();
  queueMsg([tr('uploaded', { n: added, existed }), ...errors].join(' '));
  if (added) prelabelAll();
}

// ---------- Pre-labeling ----------

const topOf = visual => (visual?.top || []).slice(0, 5).map(t => [t.id, Math.round(t.d)]);

/** Parse the photo exactly as the app does: the 1600 px copy → localScan (detector + matching, in the worker). */
async function scanPhoto(id) {
  const blob = await (await fetch(photoUrl(id), { credentials: 'same-origin' })).blob();
  const small = await toJpeg(blob, APP_SIDE, 0.85);
  const t0 = performance.now();
  const scan = await localScan(small);
  return Object.assign(scan, { ms: Math.round(performance.now() - t0), photoW: small.w, photoH: small.h });
}

/** A box's corners in card order for a turned view: the view's top-left corner first (a sideways card is hashed upright). */
const turnQuad = (q, rot) => q.map((_, i) => q[(i + 4 - rot / 90) % 4]);

async function guessFor(scan, box, rot = 0) {
  try { return topOf(await scan.visualOf(turnQuad(quadFromBox(box, scan.w, scan.h), rot))); } catch { return []; }
}

/** The scan → the label's pockets. Only automatic pockets (or none): the draft is replaced by the fresh frames. With frames from
 *  a person or an import: those stay, each gets the guesses of the detector frame it overlaps (IoU ≥ 0.3) or, if the detector
 *  missed it, of its own box (det: false); extra detector frames are only counted (auto.extra). */
export async function applyScan(label, scan) {
  const found = scan.found.map(f => ({ box: f.box2d, top: topOf(f.visual) }));
  const pockets = label.pockets || [];
  let out, extra = 0;
  if (!pockets.some(p => p.src !== 'auto')) {
    out = found.map(f => ({ kind: 'card', ...(f.top[0] && f.top[0][1] <= SHOW ? { id: f.top[0][0] } : {}), box: f.box, src: 'auto',
      auto: { top: f.top, det: true } }));
  } else {
    const used = new Set();
    out = [];
    for (const p of pockets) {
      let k = -1, best = 0;
      found.forEach((f, i) => { const v = used.has(i) ? 0 : boxIou(p.box, f.box); if (v > best) { best = v; k = i; } });
      if (k >= 0 && best >= 0.3) {
        used.add(k);
        out.push({ ...p, auto: { top: found[k].top, det: true, iou: Math.round(best * 1000) / 1000 } });
      } else out.push({ ...p, auto: { top: await guessFor(scan, p.box, rotOf(label)), det: false } });
    }
    extra = found.length - used.size;
  }
  // turn: most frames came from the sideways pass — the clockwise turn that shows those cards upright (the default view).
  const side = scan.found.filter(f => f.sideways && ROTS.includes(f.turn)), turn = side.length * 2 > scan.found.length ? side[0].turn : 0;
  return { ...label, w: scan.photoW || label.w, h: scan.photoH || label.h, pockets: out, status: label.status === 'new' ? 'prelabeled' : label.status,
    auto: { at: new Date().toISOString(), app: appVersion, ms: scan.ms, frames: found.length, extra, via: scan.via, simd: !!scan.simd, turn } };
}

async function prelabelOne(id, keepScan = false) {
  const r = await api('label/' + id);
  if (!r.ok) throw Error(r.data.error || String(r.status));
  const scan = await scanPhoto(id);
  try {
    const label = await applyScan(r.data.label, scan);
    const s = await api('label/' + id, { method: 'PUT', body: JSON.stringify(label), headers: { 'content-type': 'application/json', 'if-match': r.data.etag } });
    if (!s.ok) throw Error(s.data.error || String(s.status));
    updateItem(id, s.data.label, s.data.issues);
    return { label: s.data.label, etag: s.data.etag, scan: keepScan ? scan : null };
  } finally {
    if (!keepScan) scan.release();
  }
}

// New photos, and imported labels that have no guesses of the phone yet.
const needsAuto = i => i.status === 'new' || (!i.auto && i.status !== 'reviewed');

async function prelabelAll() {
  if (st.busy) return;
  const todo = st.items.filter(needsAuto).map(i => i.id);
  st.busy = true;
  renderQueue();
  let done = 0;
  try {
    for (const [i, id] of todo.entries()) {
      queueMsg(tr('prelabeling', { i: i + 1, n: todo.length }));
      await prelabelOne(id);
      done++;
      if (!$('queueView').hidden) renderQueue();
    }
    queueMsg(tr('prelabelDone', { n: done }));
  } catch (e) {
    queueMsg(tr('prelabelFailed', { error: e.message }));
  } finally {
    st.busy = false;
    if (!$('queueView').hidden) renderQueue();
  }
}

// ---------- Photo ----------

function photoMsg(html) { $('photoMsg').innerHTML = html; }

async function openPhoto(id) {
  if (st.cur?.id === id) return;
  await leavePhoto();
  photoMsg(esc(tr('loadingPhoto')));
  const r = await api('label/' + id);
  if (!r.ok) { photoMsg(esc(tr('saveFailed', { error: r.data.error || r.status }))); return; }
  const cur = st.cur = { id, label: r.data.label, etag: r.data.etag, dirty: false, edits: 0, sel: r.data.label.pockets.length ? 0 : -1, scan: null, scanP: null,
    pix: null, cmp: 0, tried: new Set(), dbg: null, dbgP: null, dbgSel: null };
  st.draw = false;
  const v = $('view');
  v.getContext('2d').clearRect(0, 0, v.width, v.height);
  $('photo').src = photoUrl(id);
  $('historyBox').open = false;
  renderPhoto();
  photoMsg('');
  if (st.debug) setDebug(true);
  if (cur.label.status === 'new') await rerun();
}

async function leavePhoto() {
  const cur = st.cur;
  if (!cur) return;
  if (cur.dirty) await save();
  cur.scan?.release();
  cur.scanP?.then(s => s.release()).catch(() => {});
  cur.pix = cur.dbg = cur.dbgP = null;   // pixels live only while the photo is open
  st.cur = null;
}

/** The photo's scan for guesses on drawn frames (once per opened photo). */
function ensureScan(cur) {
  cur.scanP ||= cur.scan ? Promise.resolve(cur.scan) : scanPhoto(cur.id).then(s => { if (st.cur === cur) cur.scan = s; else s.release(); return s; });
  return cur.scanP;
}

async function rerun() {
  const cur = st.cur;
  if (!cur || st.busy) return;
  if (cur.dirty && !(await save())) return;
  st.busy = true;
  photoMsg(esc(tr('prelabeling', { i: 1, n: 1 })));
  try {
    const r = await prelabelOne(cur.id, true);
    if (st.cur !== cur) { r.scan?.release(); return; }
    cur.scan?.release();
    Object.assign(cur, { label: r.label, etag: r.etag, scan: r.scan, scanP: Promise.resolve(r.scan), dirty: false });
    cur.sel = r.label.pockets.length ? Math.min(Math.max(cur.sel, 0), r.label.pockets.length - 1) : -1;
    photoMsg(esc(tr('prelabelDone', { n: 1 })));
  } catch (e) {
    photoMsg(esc(tr('prelabelFailed', { error: e.message })));
  } finally {
    st.busy = false;
    renderPhoto();
  }
}

function markDirty() {
  const cur = st.cur;
  cur.dirty = true;
  cur.edits++;
  clearTimeout(cur.timer);
  cur.timer = setTimeout(() => { if (st.cur === cur && cur.dirty) save(); }, AUTOSAVE_MS);
  photoMsg(esc(tr('unsaved')));
}

async function save() {
  const cur = st.cur;
  if (!cur) return false;
  clearTimeout(cur.timer);
  const edits = cur.edits;
  photoMsg(esc(tr('saving')));
  let r;
  try {
    r = await api('label/' + cur.id, { method: 'PUT', body: JSON.stringify(cur.label), headers: { 'content-type': 'application/json', 'if-match': cur.etag } });
  } catch (e) { r = { ok: false, status: 0, data: { error: e.message } }; }
  if (r.status === 409) {
    cur.conflict = r.data;
    photoMsg(`${esc(tr('conflict'))} <button type="button" class="st-btn" data-conflict="mine">${esc(tr('keepMine'))}</button>
      <button type="button" class="st-btn" data-conflict="theirs">${esc(tr('loadTheirs'))}</button>`);
    return false;
  }
  if (!r.ok) { photoMsg(esc(tr('saveFailed', { error: r.data.error || r.status }))); return false; }
  cur.etag = r.data.etag;
  cur.label.rev = r.data.label.rev;
  cur.label.saved_at = r.data.label.saved_at;
  if (r.data.label.reviewed_at) cur.label.reviewed_at = r.data.label.reviewed_at;
  cur.dirty = cur.edits !== edits;
  updateItem(cur.id, r.data.label, r.data.issues);
  if (st.cur === cur) { photoMsg(esc(tr('saved', { rev: r.data.label.rev }))); renderBar(); }
  if (st.cur === cur && $('historyBox').open) loadHistory();
  return true;
}

function resolveConflict(which) {
  const cur = st.cur, c = cur?.conflict;
  if (!c) return;
  cur.conflict = null;
  cur.etag = c.etag;
  if (which === 'mine') { save(); return; }
  cur.label = c.label;
  cur.dirty = false;
  cur.sel = Math.min(cur.sel, cur.label.pockets.length - 1);
  photoMsg('');
  renderPhoto();
}

function neighbour(step) {
  const list = filtered().some(i => i.id === st.cur?.id) ? filtered() : st.items;
  const k = list.findIndex(i => i.id === st.cur?.id);
  return list[k + step]?.id || null;
}
function goPhoto(step) { const id = neighbour(step); if (id) location.hash = '#/p/' + id; }

async function setStatus(status) {
  const cur = st.cur;
  cur.label.status = status;
  markDirty();
  renderBar();
  if (await save() && status === 'reviewed') goPhoto(1);
}

function renderBar() {
  const cur = st.cur;
  $('photoName').textContent = cur.label.file || cur.id;
  $('photoStatus').className = 'st-pill ' + cur.label.status;
  $('photoStatus').textContent = tr('st_' + cur.label.status);
  const reviewed = cur.label.status === 'reviewed';
  $('review').textContent = tr(reviewed ? 'reopen' : 'markReviewed');
  $('review').classList.toggle('st-primary', !reviewed);
  $('prevPhoto').disabled = !neighbour(-1);
  $('nextPhoto').disabled = !neighbour(1);
  $('rerun').disabled = st.busy;
}

function renderPhoto() {
  if (!st.cur) return;
  renderBar();
  renderView();
  renderFrames();
  renderSide();
  $('sideways').checked = !!st.cur.label.sideways;
  $('note').value = st.cur.label.note || '';
  if (st.cur.label.note) $('photoBox').open = true;
}

// ---------- The turned view ----------

const autoTurn = label => (ROTS.includes(label.auto?.turn) ? label.auto.turn : 0);
/** The view's clockwise turn: the owner's choice for this photo, else the turn the sideways pass found, else none. */
const rotOf = label => (ROTS.includes(label.rotate) ? label.rotate : autoTurn(label));

/** A stored box [ymin, xmin, ymax, xmax] (0..1000 of the photo) → the same box in the turned view, and back. */
function toViewBox(box, rot) {
  const a = toView([box[1] / 1000, box[0] / 1000], rot), b = toView([box[3] / 1000, box[2] / 1000], rot);
  return [Math.min(a[1], b[1]) * 1000, Math.min(a[0], b[0]) * 1000, Math.max(a[1], b[1]) * 1000, Math.max(a[0], b[0]) * 1000];
}
function fromViewBox(box, rot) {
  const a = fromView([box[1] / 1000, box[0] / 1000], rot), b = fromView([box[3] / 1000, box[2] / 1000], rot);
  return [Math.min(a[1], b[1]), Math.min(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[0], b[0])].map(v => clamp(v * 1000));
}

/** The photo drawn turned into the view canvas; the pixels for crops are taken once per photo. */
function renderView() {
  const cur = st.cur, img = $('photo'), c = $('view');
  if (!cur || !img.complete || !img.naturalWidth) return;
  const k = Math.min(1, VIEW_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  if (!cur.pix) {
    const t = document.createElement('canvas');
    t.width = w; t.height = h;
    const g = t.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h);
    cur.pix = { data: d.data, width: w, height: h, channels: 4 };
  }
  const rot = rotOf(cur.label);
  [c.width, c.height] = rot % 180 ? [h, w] : [w, h];
  const g = c.getContext('2d');
  g.setTransform(...viewMatrix(rot, w, h, c.width, c.height));
  g.drawImage(img, 0, 0, w, h);
  g.setTransform(1, 0, 0, 1, 0, 0);
  c.setAttribute('aria-label', cur.label.file || cur.id);
  drawDebug();
}

function turn(step) {
  const cur = st.cur;
  if (!cur) return;
  cur.label.rotate = (rotOf(cur.label) + step + 360) % 360;
  markDirty();
  photoMsg(esc(tr('turned', { deg: cur.label.rotate })));
  renderView(); renderFrames(); renderSide();
}

function frameTitle(p) {
  const mark = p.certain === false ? ' ?' : '';
  if (p.kind !== 'card') return tr('k_' + p.kind) + mark;
  return (p.id || p.name || p.match || tr('unknownCard')) + mark;
}

function renderFrames() {
  const cur = st.cur;
  $('canvas').classList.toggle('drawing', st.draw);
  const rot = rotOf(cur.label);
  $('frames').innerHTML = cur.label.pockets.map((p, i) => {
    const [y0, x0, y1, x1] = toViewBox(p.box, rot);
    const sel = i === cur.sel;
    return `<div class="st-box k-${p.kind}${p.kind === 'card' && !p.id ? ' unknown' : ''}${sel ? ' sel' : ''}" data-box="${i}"
      style="left:${x0 / 10}%;top:${y0 / 10}%;width:${(x1 - x0) / 10}%;height:${(y1 - y0) / 10}%">
      <span>${i + 1} ${esc(frameTitle(p))}</span>${sel ? ['tl', 'tr', 'br', 'bl'].map(h => `<i class="st-handle ${h}" data-handle="${h}"></i>`).join('') : ''}</div>`;
  }).join('');
}

// ---------- The big comparison: the crop rectified and upright next to a catalog candidate ----------

/** The scan frame that covers a pocket (the detector's quad in card order), if the scan is at hand. */
function scanFrameFor(cur, p) {
  const s = cur.scan;
  if (!s) return null;
  let best = null, v = 0.5;
  for (const f of s.found) { const u = boxIou(f.box2d, p.box); if (u >= v) { v = u; best = f; } }
  return best && { quad: best.quad.map(([x, y]) => [x / s.w, y / s.h]), sideways: !!best.sideways };
}

/** The pocket's card corners (0..1 of the photo) in card order: the detector's quad when the scan has one, else the box turned with the view. */
function pocketQuad(cur, p) {
  const rot = rotOf(cur.label), f = scanFrameFor(cur, p);
  if (f) return f.sideways ? f.quad : turnQuad(f.quad, rot);
  const [y0, x0, y1, x1] = p.box.map(v => v / 1000);
  return turnQuad([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], rot);
}

function paintCrop(canvas, cur, p) {
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  if (!p || !cur.pix) return false;
  const q = pocketQuad(cur, p).map(([x, y]) => [x * cur.pix.width, y * cur.pix.height]);
  const r = rectify(cur.pix, q, canvas.width, canvas.height);
  g.putImageData(new ImageData(r.data, r.width, r.height), 0, 0);
  return true;
}

/** Cards to compare with: the chosen one first, then the phone's guesses. */
function compareIds(p) {
  const ids = [];
  if (p?.kind === 'card' && p.id) ids.push(p.id);
  for (const [id] of p?.auto?.top || []) if (!ids.includes(id)) ids.push(id);
  return ids;
}

function drawCrop(p) {
  const cur = st.cur;
  const ok = paintCrop($('crop'), cur, p);
  $('cropCaption').textContent = !ok ? '' : tr('crop') + (p.auto?.det === false ? ' · ' + tr('detMissed') : '') +
    (p.certain === false ? ' · ' + tr('guessHint') : '') + (p.kind === 'card' && !p.id && (p.name || p.match) ? ' · ' + (p.name || p.match) : '');
  renderRef(p);
}

function refLine(p) {
  const ids = compareIds(p), cur = st.cur;
  if (!ids.length) return null;
  cur.cmp = ((cur.cmp % ids.length) + ids.length) % ids.length;
  const id = ids[cur.cmp], c = cardLine(id), d = p.auto?.top?.find(t => t[0] === id)?.[1];
  return { id, image: c.image, text: tr('refOf', { i: cur.cmp + 1, n: ids.length, name: c.name + (c.sub ? ' · ' + c.sub : '') + (d === undefined ? '' : ' · ' + tr('dist', { d })) }) };
}

function renderRef(p) {
  const r = p && refLine(p), img = $('refImg');
  if (r?.image) img.src = r.image; else img.removeAttribute('src');
  img.alt = r ? r.id : '';
  $('refBtn').disabled = !r || compareIds(p).length < 2;
  $('refCaption').textContent = r ? r.text : tr('refNone');
  if ($('compareDlg').open) renderCompareBig();
}

function stepRef(step) {
  const cur = st.cur, p = cur?.label.pockets[cur.sel];
  if (!p) return;
  cur.cmp += step;
  renderRef(p);
}

function openCompare() {
  const cur = st.cur, p = cur?.label.pockets[cur.sel];
  if (!p) return;
  if (!$('compareDlg').open) $('compareDlg').showModal();
  renderCompareBig();
}

function renderCompareBig() {
  const cur = st.cur, p = cur?.label.pockets[cur.sel];
  if (!p) { $('compareDlg').close(); return; }
  paintCrop($('cropBig'), cur, p);
  const r = refLine(p), img = $('refBig');
  if (r?.image) img.src = r.image; else img.removeAttribute('src');
  img.alt = r ? r.id : '';
  $('refBigCap').textContent = r ? r.text : tr('refNone');
}

/** The phone's guesses for a frame on demand (a drawn frame, an imported one, or one without guesses yet). */
async function matchPocket(p) {
  const cur = st.cur;
  if (!cur) return;
  $('matchNow').disabled = true;
  photoMsg(esc(tr('matching')));
  try {
    const scan = await ensureScan(cur);
    const top = await guessFor(scan, p.box, rotOf(cur.label));
    if (st.cur !== cur || !cur.label.pockets.includes(p)) return;
    p.auto = { ...(p.auto || {}), top, det: p.auto?.det === true };
    markDirty();
  } catch (e) {
    photoMsg(esc(tr('prelabelFailed', { error: e.message })));
  } finally {
    $('matchNow').disabled = false;
    if (st.cur === cur && cur.label.pockets[cur.sel] === p) renderSide();
  }
}

// ---------- "How Poke saw it": the same parse traced on this device ----------

/** The traced parse of the photo (once per opened photo): the app's 1600 px copy, the indexes, the pipeline with its trace on. */
function ensureDebug(cur) {
  cur.dbgP ||= (async () => {
    const [index, blob] = await Promise.all([loadIndex(), fetch(photoUrl(cur.id), { credentials: 'same-origin' }).then(r => r.blob())]);
    const px = await photoPixels(await toJpeg(blob, APP_SIDE, 0.85));
    const t0 = performance.now();
    const { page, trace } = traceScan(index, px);
    return { index, px, page, trace, frames: debugFrames(page, trace), w: px.w, h: px.h, ms: Math.round(performance.now() - t0) };
  })();
  return cur.dbgP;
}

async function setDebug(on) {
  st.debug = on;
  const cur = st.cur;
  $('debugBtn').classList.toggle('st-primary', on);
  $('debugBtn').setAttribute('aria-pressed', String(on));
  $('dbgBar').hidden = !on;
  if (!on || !cur) { drawDebug(); renderExplain(); return; }
  if (!cur.dbg) {
    $('dbgMsg').textContent = tr('tracing');
    try {
      cur.dbg = await ensureDebug(cur);
      if (st.cur !== cur) return;
      st.pass = cur.dbg.trace.sideways?.used ? 'sideways' : 'upright';
    } catch (e) {
      cur.dbgP = null;
      $('dbgMsg').textContent = tr('traceFailed', { error: e.message });
      return;
    }
  }
  renderDbgBar();
  drawDebug();
  renderExplain();
}

function renderDbgBar() {
  const cur = st.cur, dbg = cur?.dbg;
  if (!st.debug || !dbg) return;
  const chip = (attr, value, on, label, swatch = '') => `<button type="button" class="st-chip${on ? ' on' : ''}" ${attr}="${value}" aria-pressed="${on}">${swatch}${esc(label)}</button>`;
  $('layerChips').innerHTML = LAYERS.map(l => chip('data-layer', l, st.layers.has(l), tr('L_' + l))).join('');
  const P = passOf(dbg.trace, st.pass), count = f => (P.detect?.frames || []).filter(x => x.fate === f).length;
  $('fateChips').hidden = !st.layers.has('cands');
  $('fateChips').innerHTML = FATES.filter(count).map(f => chip('data-fate', f, st.fates.has(f), `${tr('fate_' + f)} ${count(f)}`,
    `<i class="st-swatch" style="border-color:${esc(fateColor(f))}"></i>`)).join('');
  const S = dbg.trace.sideways;
  $('passChips').innerHTML = S?.detect?.frames ? `<span class="st-note-line">${esc(tr('pass'))}</span>` +
    ['upright', 'sideways'].map(k => chip('data-pass', k, st.pass === k, tr('pass_' + k))).join('') : '';
  const side = !S ? tr('sidewaysNone') : tr(S.used ? 'sidewaysUsed' : 'sidewaysTried', { turn: S.turn ?? 90, good: S.good ?? 0, upright: S.uprightGood ?? 0 });
  $('dbgMsg').textContent = `${tr('traceDone', { ms: dbg.ms, n: dbg.page.found.length, total: P.detect?.total ?? 0 })} ${side} ${tr('traceHint')}`;
}

function drawDebug() {
  const cur = st.cur, c = $('dbg'), dbg = cur?.dbg;
  c.hidden = !st.debug || !dbg;
  if (c.hidden) return;
  const v = $('view');
  if (c.width !== v.width || c.height !== v.height) { c.width = v.width; c.height = v.height; }
  drawLayers(c, dbg, { rot: rotOf(cur.label), layers: st.layers, fates: st.fates, pass: st.pass, sel: cur.dbgSel || debugFrameFor(cur) });
}

/** The debug frame for the selected pocket: one clicked on the photo, else the one covering the pocket's box. */
function debugFrameFor(cur) {
  const p = cur.label.pockets[cur.sel];
  return cur.dbgSel || (p && cur.dbg ? frameForBox(cur.dbg.frames, p.box, cur.dbg.w, cur.dbg.h) : null);
}

function renderExplain() {
  const cur = st.cur, el = $('explain'), dbg = cur?.dbg;
  el.hidden = !st.debug || !dbg;
  if (el.hidden) return;
  const p = cur.label.pockets[cur.sel], frame = debugFrameFor(cur);
  if (!frame && !p) { el.innerHTML = `<p class="st-note-line">${esc(tr('traceHint'))}</p>`; return; }
  const quad = frame ? frame.quad : pocketQuad(cur, p).map(([x, y]) => [x * dbg.w, y * dbg.h]);
  const x = explainFrame(dbg.index, dbg.page.src, dbg.px.img, quad, { frame, trace: dbg.trace, show: SHOW, confirm: VIS.confirm, margin: VIS.margin });
  const P = passOf(dbg.trace, dbg.trace.sideways?.used ? 'sideways' : 'upright');
  const det = frame && frame.n !== undefined ? P.match?.dets?.[frame.n] : null;
  el.innerHTML = explainHtml(x, frame, det, { tr, esc, cardName: id => cardOf(id)?.name || '' });
  paintExplain(el, x, dbg.px.img, quad);
}

function candButton(id, d, { on = false, key = '' } = {}) {
  const c = cardLine(id);
  return `<li><button type="button" class="st-cand${on ? ' on' : ''}" data-pick="${esc(id)}">
    ${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy">` : '<img alt="">'}
    <span><b>${esc(c.name)}</b><small>${esc(c.sub || id)}</small></span>
    <small>${d === null ? '' : esc(tr('dist', { d }))}${key ? ` <kbd>${esc(key)}</kbd>` : ''}</small></button></li>`;
}

function renderSide() {
  const cur = st.cur;
  if (!cur) return;
  const n = cur.label.pockets.length, p = cur.label.pockets[cur.sel];
  $('frameNo').textContent = p ? tr('frameOf', { i: cur.sel + 1, n }) : tr('frames', { n });
  $('framePanel').hidden = !p;
  $('delFrame').disabled = !p;
  $('addFrame').classList.toggle('st-primary', st.draw);
  $('prevFrame').disabled = cur.sel <= 0;
  $('nextFrame').disabled = cur.sel >= n - 1;
  if (!p) {
    photoMsgIfEmpty(st.draw ? tr('drawing') : tr('noFrame'));
    drawCrop(null);
    renderExplain(); drawDebug();
    return;
  }
  if (st.draw) photoMsgIfEmpty(tr('drawing'));
  drawCrop(p);
  renderExplain(); drawDebug();
  if ($('pocketNote') !== document.activeElement) $('pocketNote').value = p.note || '';
  const top = p.auto?.top || [];
  // A frame never matched (imported, or drawn before a scan) is matched once on its own; a back the phone matched to no card
  // keeps its empty guesses (the button still matches it on demand).
  if (!p.auto && !cur.tried.has(p) && !drag) { cur.tried.add(p); matchPocket(p); }
  const chosen = p.kind === 'card' && p.id && !top.some(t => t[0] === p.id) ? candButton(p.id, null, { on: true }) : '';
  $('cands').innerHTML = chosen + (top.length ? top.map((t, i) => candButton(t[0], t[1], { on: p.kind === 'card' && p.id === t[0], key: i ? '' : '↵' })).join('')
    : `<li class="st-note-line">${esc(tr('noCandidates'))}</li>`) +
    (catalog === 'loading' ? `<li class="st-note-line">${esc(tr('catalogLoading'))}</li>` : catalog === 'failed' ? `<li class="st-note-line">${esc(tr('catalogFailed'))}</li>` : '');
  $('kinds').innerHTML = KINDS.map((k, i) => `<button type="button" class="st-chip${p.kind === k ? ' on' : ''}" data-kind="${k}" aria-pressed="${p.kind === k}"><kbd>${i + 1}</kbd>${esc(tr('k_' + k))}</button>`).join('');
  $('flags').innerHTML = FLAGS.map(f => `<button type="button" class="st-chip${p[f] ? ' on' : ''}" data-flag="${f}" aria-pressed="${!!p[f]}"><kbd>${f[0].toUpperCase()}</kbd>${esc(tr('f_' + f))}</button>`).join('');
  renderResults();
}
function photoMsgIfEmpty(text) { if (!$('photoMsg').textContent) photoMsg(esc(text)); }

function renderResults() {
  const q = $('search').value.trim();
  if (!q) { $('results').innerHTML = ''; return; }
  if (catalog !== 'ready') { $('results').innerHTML = `<li class="st-note-line">${esc(tr(catalog === 'failed' ? 'catalogFailed' : 'catalogLoading'))}</li>`; return; }
  const hits = S.byId.has(q) ? [S.byId.get(q)] : search(q, 30);
  const p = st.cur?.label.pockets[st.cur.sel];
  $('results').innerHTML = hits.length ? hits.slice(0, 30).map(c => candButton(c.id, null, { on: p?.kind === 'card' && p.id === c.id })).join('')
    : `<li class="st-note-line">${esc(tr('noResults'))}</li>`;
}

// ---------- Edits ----------

function edit(fn) {
  const cur = st.cur, p = cur?.label.pockets[cur.sel];
  if (!p) return;
  fn(p);
  // A person touched the frame: it is theirs now (the automatic guesses stay for the bench and the issues),
  // and an imported guess is confirmed.
  if (p.src === 'auto') p.src = 'human';
  delete p.certain;
  markDirty();
  renderFrames();
  renderSide();
}
const setKind = kind => edit(p => { p.kind = kind; if (kind !== 'card') delete p.id; });
const pick = id => edit(p => { p.kind = 'card'; p.id = id; });
const toggleFlag = f => edit(p => { if (p[f]) delete p[f]; else p[f] = true; });

function selectFrame(i, dbgSel = null) {
  const cur = st.cur;
  if (!cur) return;
  if (cur.sel !== i) cur.cmp = 0;
  cur.dbgSel = dbgSel;
  cur.sel = Math.max(-1, Math.min(cur.label.pockets.length - 1, i));
  photoMsg(cur.dirty ? esc(tr('unsaved')) : '');
  renderFrames();
  renderSide();
}

function acceptTop() {
  const p = st.cur?.label.pockets[st.cur.sel];
  const top = p?.auto?.top?.[0];
  if (!top) return;
  pick(top[0]);
  if (st.cur.sel < st.cur.label.pockets.length - 1) selectFrame(st.cur.sel + 1);
}

function deleteFrame() {
  const cur = st.cur;
  if (!cur?.label.pockets[cur.sel]) return;
  cur.label.pockets.splice(cur.sel, 1);
  cur.sel = Math.min(cur.sel, cur.label.pockets.length - 1);
  markDirty();
  renderFrames();
  renderSide();
}

/** Guesses for a frame a person drew or moved (the detector did not see it there). */
async function refreshGuess(p) {
  const cur = st.cur;
  if (!cur || p.auto?.det === true) return;
  cur.tried.add(p);
  try {
    const scan = await ensureScan(cur);
    const top = await guessFor(scan, p.box, rotOf(cur.label));
    if (st.cur !== cur || !cur.label.pockets.includes(p)) return;
    p.auto = { top, det: false };
    markDirty();
    if (cur.label.pockets[cur.sel] === p) renderSide();
  } catch { /* the guesses are a help, not required */ }
}

// ---------- Drawing and adjusting frames (pointer events: mouse, pen, touch) ----------

let drag = null;
/** The pointer in the turned view: [y, x] in 0..1000 of the view (drags work there; boxes are stored in photo coordinates). */
function pointAt(e) {
  const r = $('view').getBoundingClientRect();
  return [clamp((e.clientY - r.top) / r.height * 1000), clamp((e.clientX - r.left) / r.width * 1000)];
}

function onPointerDown(e) {
  const cur = st.cur;
  if (!cur || e.button > 0) return;
  const [y, x] = pointAt(e), rot = rotOf(cur.label);
  const handle = e.target.closest('[data-handle]'), boxEl = e.target.closest('[data-box]');
  if (st.draw && !handle) {
    const p = { kind: 'card', box: fromViewBox([y, x, y, x], rot), src: 'human' };
    cur.label.pockets.push(p);
    cur.sel = cur.label.pockets.length - 1;
    drag = { mode: 'new', p, y, x, rot, moved: false };
  } else if (handle) {
    const p = cur.label.pockets[cur.sel];
    drag = { mode: handle.dataset.handle, p, start: toViewBox(p.box, rot), y, x, rot, moved: false };
  } else if (boxEl) {
    const i = Number(boxEl.dataset.box);
    if (i !== cur.sel) { selectFrame(i); return; }
    const p = cur.label.pockets[i];
    drag = { mode: 'move', p, start: toViewBox(p.box, rot), y, x, rot, moved: false };
  } else {
    // How Poke saw it: a click on a frame of the trace (a dropped insert, an empty pocket) explains that frame.
    const fr = st.debug && cur.dbg ? frameAt(cur.dbg, rot, [x / 1000, y / 1000]) : null;
    if (fr) selectFrame(cur.sel, fr);
    return;
  }
  try { $('canvas').setPointerCapture(e.pointerId); } catch { /* a synthetic event without an active pointer */ }
  e.preventDefault();
}

function onPointerMove(e) {
  if (!drag) return;
  const [y, x] = pointAt(e), d = drag, b = d.start;
  if (Math.abs(y - d.y) + Math.abs(x - d.x) > 3) d.moved = true;
  if (!d.moved) return;
  let vb;
  if (d.mode === 'new') vb = [Math.min(d.y, y), Math.min(d.x, x), Math.max(d.y, y), Math.max(d.x, x)];
  else if (d.mode === 'move') {
    const dy = Math.max(-b[0], Math.min(1000 - b[2], y - d.y)), dx = Math.max(-b[1], Math.min(1000 - b[3], x - d.x));
    vb = [b[0] + dy, b[1] + dx, b[2] + dy, b[3] + dx];
  } else {
    const nb = [...b];
    if (d.mode.includes('t')) nb[0] = y; else nb[2] = y;
    if (d.mode.includes('l')) nb[1] = x; else nb[3] = x;
    vb = [Math.min(nb[0], nb[2]), Math.min(nb[1], nb[3]), Math.max(nb[0], nb[2]), Math.max(nb[1], nb[3])];
  }
  d.p.box = fromViewBox(vb, d.rot);
  renderFrames();
}

function onPointerUp() {
  const d = drag, cur = st.cur;
  drag = null;
  if (!d || !cur) return;
  const [y0, x0, y1, x1] = d.p.box;
  if (d.mode === 'new' && (!d.moved || y1 - y0 < MIN_BOX || x1 - x0 < MIN_BOX)) {
    cur.label.pockets.splice(cur.label.pockets.indexOf(d.p), 1);
    cur.sel = Math.min(cur.sel, cur.label.pockets.length - 1);
    renderFrames(); renderSide();
    return;
  }
  if (!d.moved) return;
  if (d.mode === 'new') { st.draw = false; photoMsg(''); }
  if (d.p.src === 'auto') d.p.src = 'human';
  markDirty();
  renderFrames(); renderSide();
  refreshGuess(d.p);
}

// ---------- History ----------

async function loadHistory() {
  const cur = st.cur;
  const r = await api('history/' + cur.id);
  if (st.cur !== cur) return;
  const versions = r.data.versions || [];
  $('history').innerHTML = versions.length ? versions.map(v => {
    const [rev, ms] = v.version.split('-');
    return `<li><span>v${Number(rev)} · ${esc(new Date(Number(ms)).toLocaleString(lang))}</span>
      <button type="button" class="st-btn" data-restore="${esc(v.version)}">${esc(tr('restore'))}</button></li>`;
  }).join('') : `<li>${esc(tr('historyEmpty'))}</li>`;
}

async function restore(version) {
  const cur = st.cur;
  const r = await api(`history/${cur.id}/${version}`);
  if (!r.ok || st.cur !== cur) return;
  cur.label = { ...r.data.label, rev: cur.label.rev };
  cur.sel = cur.label.pockets.length ? 0 : -1;
  markDirty();
  renderPhoto();
  photoMsg(esc(tr('restored', { version: Number(version.split('-')[0]) })));
}

// ---------- Routing and events ----------

function route() {
  const m = /^#\/p\/([0-9a-f]{20})$/.exec(location.hash);
  $('queueView').hidden = !!m;
  $('photoView').hidden = !m;
  $('toQueue').hidden = !m;
  if (m) openPhoto(m[1]);
  else { leavePhoto().then(() => { renderQueue(); }); renderQueue(); }
}

function bind() {
  $('langBtn').addEventListener('click', () => {
    lang = lang === 'ru' ? 'en' : 'ru';
    try { localStorage.setItem('studio-lang', lang); } catch { /* private mode */ }
    applyStatic();
    if (!$('queueView').hidden) renderQueue();
    if (st.cur) renderPhoto();
  });
  $('toQueue').addEventListener('click', () => { location.hash = '#/'; });
  addEventListener('hashchange', route);
  $('statusChips').addEventListener('click', e => { const b = e.target.closest('[data-status]'); if (b) { st.status = b.dataset.status; renderQueue(); } });
  $('issueFilter').addEventListener('change', e => { st.issue = e.target.value; renderQueue(); });
  $('grid').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) location.hash = '#/p/' + b.dataset.open; });
  $('grid').addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.removeAttribute('src'); }, true);
  $('prelabelAll').addEventListener('click', prelabelAll);
  $('files').addEventListener('change', e => { upload(e.target.files); e.target.value = ''; });
  const drop = $('drop');
  for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); upload(e.dataTransfer.files); });
  // A drop anywhere on the queue page uploads too (instead of the browser opening the photo).
  addEventListener('dragover', e => { if (!$('queueView').hidden) e.preventDefault(); });
  addEventListener('drop', e => { if (!$('queueView').hidden && !drop.contains(e.target)) { e.preventDefault(); upload(e.dataTransfer.files); } });

  $('prevPhoto').addEventListener('click', () => goPhoto(-1));
  $('nextPhoto').addEventListener('click', () => goPhoto(1));
  $('rerun').addEventListener('click', rerun);
  $('rotL').addEventListener('click', () => turn(-90));
  $('rotR').addEventListener('click', () => turn(90));
  $('debugBtn').addEventListener('click', () => setDebug(!st.debug));
  $('layerChips').addEventListener('click', e => { const b = e.target.closest('[data-layer]'); if (!b) return; const l = b.dataset.layer; if (st.layers.has(l)) st.layers.delete(l); else st.layers.add(l); renderDbgBar(); drawDebug(); });
  $('fateChips').addEventListener('click', e => { const b = e.target.closest('[data-fate]'); if (!b) return; const f = b.dataset.fate; if (st.fates.has(f)) st.fates.delete(f); else st.fates.add(f); renderDbgBar(); drawDebug(); });
  $('passChips').addEventListener('click', e => { const b = e.target.closest('[data-pass]'); if (b) { st.pass = b.dataset.pass; renderDbgBar(); drawDebug(); } });
  $('refBtn').addEventListener('click', () => stepRef(1));
  $('refPrev').addEventListener('click', () => stepRef(-1));
  $('refNext').addEventListener('click', () => stepRef(1));
  $('refBig').addEventListener('click', () => stepRef(1));
  $('compareFull').addEventListener('click', openCompare);
  $('dlgClose').addEventListener('click', () => $('compareDlg').close());
  $('matchNow').addEventListener('click', () => { const p = st.cur?.label.pockets[st.cur.sel]; if (p) matchPocket(p); });
  $('pocketNote').addEventListener('input', e => {
    const p = st.cur?.label.pockets[st.cur.sel];
    if (!p) return;
    if (e.target.value) p.note = e.target.value; else delete p.note;
    markDirty();
  });
  $('save').addEventListener('click', save);
  $('review').addEventListener('click', () => setStatus(st.cur.label.status === 'reviewed' ? 'prelabeled' : 'reviewed'));
  $('photoMsg').addEventListener('click', e => { const b = e.target.closest('[data-conflict]'); if (b) resolveConflict(b.dataset.conflict); });
  $('prevFrame').addEventListener('click', () => selectFrame(st.cur.sel - 1));
  $('nextFrame').addEventListener('click', () => selectFrame(st.cur.sel + 1));
  $('addFrame').addEventListener('click', () => { st.draw = !st.draw; photoMsg(st.draw ? esc(tr('drawing')) : ''); renderFrames(); renderSide(); });
  $('delFrame').addEventListener('click', deleteFrame);
  $('kinds').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (b) setKind(b.dataset.kind); });
  $('flags').addEventListener('click', e => { const b = e.target.closest('[data-flag]'); if (b) toggleFlag(b.dataset.flag); });
  for (const list of ['cands', 'results']) $(list).addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (b) pick(b.dataset.pick); });
  let searchTimer = 0;
  $('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderResults, 150); });
  $('search').addEventListener('focus', loadCatalog);
  $('sideways').addEventListener('change', e => { st.cur.label.sideways = e.target.checked; markDirty(); });
  $('note').addEventListener('input', e => { st.cur.label.note = e.target.value; markDirty(); });
  $('historyBox').addEventListener('toggle', () => { if ($('historyBox').open && st.cur) loadHistory(); });
  $('history').addEventListener('click', e => { const b = e.target.closest('[data-restore]'); if (b) restore(b.dataset.restore); });
  $('photo').addEventListener('load', () => { renderView(); renderSide(); });
  for (const id of ['refImg', 'refBig']) $(id).addEventListener('error', e => e.target.removeAttribute('src'));
  const canvas = $('canvas');
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && st.cur?.dirty) save(); });
  addEventListener('beforeunload', e => { if (st.cur?.dirty) e.preventDefault(); });
}

function onKey(e) {
  if (!st.cur || $('photoView').hidden) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 's') { e.preventDefault(); save(); return; }
  if (k === 'Escape') {
    if (typing) e.target.blur();
    if (st.draw) { st.draw = false; photoMsg(''); renderFrames(); renderSide(); }
    return;
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || $('compareDlg').open && !/^(ArrowLeft|ArrowRight|c|C)$/.test(k)) return;
  if ($('compareDlg').open) {
    if (k === 'ArrowLeft') stepRef(-1); else if (k === 'ArrowRight') stepRef(1); else $('compareDlg').close();
    e.preventDefault();
    return;
  }
  const n = Number(k);
  let done = true;
  if (n >= 1 && n <= KINDS.length) setKind(KINDS[n - 1]);
  else if (k === 'Enter') acceptTop();
  else if (k === 'ArrowRight') selectFrame(st.cur.sel + 1);
  else if (k === 'ArrowLeft') selectFrame(st.cur.sel - 1);
  else if (k === 'ArrowDown' || k === 'PageDown') goPhoto(1);
  else if (k === 'ArrowUp' || k === 'PageUp') goPhoto(-1);
  else if (FLAG_KEYS[k.toLowerCase()]) toggleFlag(FLAG_KEYS[k.toLowerCase()]);
  else if (k === 'Delete' || k === 'Backspace') deleteFrame();
  else if (k.toLowerCase() === 'n') { st.draw = !st.draw; photoMsg(st.draw ? esc(tr('drawing')) : ''); renderFrames(); renderSide(); }
  else if (k.toLowerCase() === 'r') setStatus(st.cur.label.status === 'reviewed' ? 'prelabeled' : 'reviewed');
  else if (k === 't') turn(90);
  else if (k === 'T') turn(-90);
  else if (k.toLowerCase() === 'c') openCompare();
  else if (k.toLowerCase() === 'd') setDebug(!st.debug);
  else if (k === '/') { $('search').focus(); }
  else done = false;
  if (done) e.preventDefault();
}

if (typeof document !== 'undefined' && document.getElementById('gate')) {
  bind();
  start();
}
