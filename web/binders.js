// Binders: laying out pockets by rules and the "Binders" screen (list, editor, viewer).
// Rules: "Pokédex #A–#B" (slot by species number; a generation starts a new page — by a flag),
// "Set" (slot by card number in the set) and "Free" (the pocket is set or by order of addition).
// The 3D viewer is web/binder3d.js (three.js is loaded only when opened).

import { S, esc, dexList, pad4, setCards_, binderRow, saveBinders, setCardBinder,
  WHITE_BINDER_UID, whiteBinderKey, whiteBinderOccupant } from './core.js';
import { t } from './i18n.js';

export const POCKETS = 9;
export const KINDS = ['dex', 'set', 'free'];
export const kindName = kind => KINDS.includes(kind) ? t('binder.kind.' + kind) : '';
const COLORS = ['#e3b505', '#2f6db5', '#27643d', '#b72428', '#202020', '#7a4fa3', '#e07b24', '#8a8f98'];

const genOf = d => (S.dex[d - 1] && S.dex[d - 1][2]) || 0;
export const liveBinders = () => S.binders.filter(b => !b.deleted);

/** The Pokédex binder whose range contains the species number. */
export function binderForDex(d) {
  return liveBinders().find(b => b.kind === 'dex' && d >= b.dex_from && d <= b.dex_to) || null;
}

/**
 * Binder pockets in order: { type: 'card', row, card } — a card in place;
 * { type: 'dex', dex, name } — an empty species pocket; { type: 'want', card } — an empty pocket of a set card;
 * null — a skip (a generation starting a new page, or a free pocket).
 */
export function binderSlots(b) {
  const slots = [];
  if (b.kind === 'dex') {
    let prevGen = 0;
    for (let d = Math.max(1, b.dex_from); d <= Math.min(S.dex.length || b.dex_to, b.dex_to); d++) {
      const g = genOf(d);
      if (b.gen_new_page && prevGen && g !== prevGen) while (slots.length % POCKETS) slots.push(null);
      prevGen = g;
      const row = S.binderDex.get(d);
      // A card from a set or free binder is not placed in the Pokédex binder.
      if (row && !row.binder_id) slots.push({ type: 'card', row, card: S.byId.get(row.card_id), dex: d });
      else slots.push({ type: 'dex', dex: d, name: (S.dex[d - 1] || [])[1] || '' });
    }
  } else if (b.kind === 'set') {
    const mine = new Map(S.cards.filter(r => r.qty > 0 && r.binder_id === b.uid).map(r => [r.card_id, r]));
    for (const card of setCards_(b.set_id)) {
      const row = mine.get(card.id);
      slots.push(row ? { type: 'card', row, card } : { type: 'want', card });
      mine.delete(card.id);
    }
    // Cards from another set put into this binder go to the end.
    for (const row of mine.values()) slots.push({ type: 'card', row, card: S.byId.get(row.card_id) });
  } else {
    const rows = S.cards.filter(r => r.qty > 0 && r.binder_id === b.uid);
    const fixed = rows.filter(r => r.binder_slot !== '' && r.binder_slot != null && Number(r.binder_slot) >= 0)
      .sort((x, y) => Number(x.binder_slot) - Number(y.binder_slot));
    const loose = rows.filter(r => !fixed.includes(r)).sort((x, y) => Number(x.added_at || 0) - Number(y.added_at || 0));
    for (const r of fixed) {
      const at = Math.floor(Number(r.binder_slot));
      while (slots.length <= at) slots.push(null);
      if (slots[at]) loose.unshift(r); else slots[at] = { type: 'card', row: r, card: S.byId.get(r.card_id) };
    }
    for (const r of loose) {
      const free = slots.indexOf(null);
      const item = { type: 'card', row: r, card: S.byId.get(r.card_id) };
      if (free >= 0) slots[free] = item; else slots.push(item);
    }
  }
  return slots;
}

/** Pages of 9 pockets; the binder capacity is `pages` pages (the front and back of a sheet). */
export function binderPages(b, slots = binderSlots(b)) {
  const capacity = Math.max(1, Number(b.pages) || 40) * POCKETS;
  const total = Math.max(1, Math.ceil(Math.max(slots.length, 1) / POCKETS));
  const pages = [];
  for (let p = 0; p < total; p++) pages.push(Array.from({ length: POCKETS }, (_, i) => slots[p * POCKETS + i] ?? null));
  const filled = slots.filter(s => s && s.type === 'card').length;
  return { pages, capacity, overflow: Math.max(0, slots.length - capacity), filled, places: slots.filter(Boolean).length };
}

/** Where a collection row sits: binder, page and pocket (from 1). */
export function locate(row) {
  if (!row || !(row.qty > 0)) return null;
  let b = null;
  if (row.binder_id) b = liveBinders().find(x => x.uid === row.binder_id);
  else if (row.in_binder) b = dexList(row.dex).map(binderForDex).find(Boolean);
  if (!b) return null;
  const i = binderSlots(b).findIndex(s => s && s.type === 'card' && s.row.uid === row.uid);
  return i < 0 ? { binder: b } : { binder: b, page: Math.floor(i / POCKETS) + 1, pocket: (i % POCKETS) + 1 };
}

export const locateLabel = loc => !loc ? '' : `${loc.binder.name}${loc.page ? t('binder.place', { page: loc.page, pocket: loc.pocket }) : ''}`;

/** The owner's binders. Each Pokédex generation starts on a new page. */
export function dexPresets() {
  const groups = [[1, 2], [3, 4], [5, 6], [7, 8, 9]];
  const colors = ['#e3b505', '#2f6db5', '#34829e', '#202020'];
  const dex = groups.map(g => ({ g, nums: S.dex.filter(d => g.includes(d[2])).map(d => d[0]) })).filter(x => x.nums.length)
    .map(({ g, nums }, i) => ({
      name: `Gen ${g[0]}–${g.at(-1)}`, color: colors[i], kind: 'dex', dex_from: Math.min(...nums), dex_to: Math.max(...nums),
      gen_new_page: true, pages: 40, sort: i + 1,
    }));
  return [...dex, { uid: WHITE_BINDER_UID, name: t('binder.themes'), color: '#ffffff', kind: 'free', pages: 40, sort: 5 }];
}

// ---------- The "Binders" screen ----------

const view = { open: null, page: 0, editing: null };

function binderCard(b) {
  const { filled, places, overflow, capacity } = binderPages(b);
  const rule = b.kind === 'dex' ? `#${pad4(b.dex_from)}–#${pad4(b.dex_to)}${b.gen_new_page ? t('binder.genNewPage') : ''}`
    : b.kind === 'set' ? (S.setMap.get(b.set_id)?.name || b.set_id)
    : t(b.uid === WHITE_BINDER_UID ? 'binder.themeRule' : 'binder.freeLayout');
  return `<button class="binder-tile" data-open-binder="${esc(b.uid)}" style="--binder:${esc(b.color)}">
    <span class="binder-spine" aria-hidden="true"></span>
    <span class="binder-info"><b>${esc(b.name)}</b><span class="muted small">${esc(kindName(b.kind))} · ${esc(rule)}</span>
      <span class="small">${t('binder.filled', { filled, n: places })}${overflow ? ` · <span class="warn">${t('binder.overflow', { n: overflow, capacity })}</span>` : ''}</span></span></button>`;
}

export function drawBinders(root, { onCard }) {
  const list = liveBinders();
  root.innerHTML = `<section class="binders">
    <div class="row" style="justify-content:space-between;align-items:center"><h2>${t('binder.title')}</h2>
      <button class="btn" id="binderNew">${t('binder.new')}</button></div>
    ${list.length ? `<div class="binder-list">${list.map(binderCard).join('')}</div>` : `<div class="card-box">
      <p>${t('binder.none')}</p>
      <div class="row"><button class="btn primary" id="binderPresets">${t('binder.presets')}</button></div></div>`}
    <div id="binderEdit"></div></section>`;
  root.querySelectorAll('[data-open-binder]').forEach(el => el.onclick = () => openBinder(el.dataset.openBinder, { onCard }));
  root.querySelector('#binderNew').onclick = () => { view.editing = {}; drawEditor(root, { onCard }); };
  const presets = root.querySelector('#binderPresets');
  if (presets) presets.onclick = async () => {
    await saveBinders(dexPresets().map(p => binderRow(p)));
    drawBinders(root, { onCard });
  };
}

function drawEditor(root, ctx) {
  const box = root.querySelector('#binderEdit'), e = view.editing;
  const b = e.uid ? S.binders.find(x => x.uid === e.uid) : null;
  const v = { name: '', color: COLORS[liveBinders().length % COLORS.length], kind: 'dex', dex_from: 1, dex_to: 151, gen_new_page: true, set_id: '', pages: 40, ...(b || {}) };
  const sets = S.sets.slice().sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
  box.innerHTML = `<form class="card-box binder-form" id="binderForm">
    <h3>${b ? t('binder.edit') : t('binder.newTitle')}</h3>
    <label>${t('binder.name')} <input id="bfName" required maxlength="80" value="${esc(v.name)}" placeholder="${esc(t('binder.namePlaceholder'))}"></label>
    <fieldset class="binder-colors"><legend>${t('binder.color')}</legend>${COLORS.map(c => `<label style="--c:${c}"><input type="radio" name="bfColor" value="${c}" ${c === v.color ? 'checked' : ''}><span aria-label="${c}"></span></label>`).join('')}
      <label class="binder-color-custom">${t('binder.otherColor')} <input type="color" id="bfColorCustom" value="${esc(v.color)}"></label></fieldset>
    <label>${t('binder.layout')} <select id="bfKind">${KINDS.map(k => `<option value="${k}" ${k === v.kind ? 'selected' : ''}>${kindName(k)}</option>`).join('')}</select></label>
    <div class="row" data-kind="dex"><label>${t('binder.from')} <input id="bfFrom" inputmode="numeric" value="${v.dex_from}"></label>
      <label>${t('binder.to')} <input id="bfTo" inputmode="numeric" value="${v.dex_to}"></label></div>
    <label class="row small" data-kind="dex"><input type="checkbox" id="bfGen" ${v.gen_new_page ? 'checked' : ''}> ${t('binder.genCheckbox')}</label>
    <label data-kind="set">${t('binder.kind.set')} <select id="bfSet"><option value="">${t('common.pickSet')}</option>${sets.map(s => `<option value="${esc(s.id)}" ${s.id === v.set_id ? 'selected' : ''}>${esc(s.code ? s.code + ' · ' : '')}${esc(s.name)}</option>`).join('')}</select></label>
    <label>${t('binder.pages')} <input id="bfPages" inputmode="numeric" value="${v.pages}"></label>
    <p class="muted small" data-kind="dex">${t('binder.help.dex')}</p>
    <p class="muted small" data-kind="set">${t('binder.help.set')}</p>
    <p class="muted small" data-kind="free">${t('binder.help.free')}</p>
    <div class="row end">${b ? `<button type="button" class="btn" id="bfDelete">${t('common.delete')}</button>` : ''}
      <button type="button" class="btn" id="bfCancel">${t('common.cancel')}</button><button class="btn primary">${t('common.save')}</button></div></form>`;
  const kindSync = () => box.querySelectorAll('[data-kind]').forEach(el => { el.hidden = el.dataset.kind !== box.querySelector('#bfKind').value; });
  kindSync();
  box.querySelector('#bfKind').onchange = kindSync;
  box.querySelector('#bfColorCustom').oninput = () => box.querySelectorAll('[name=bfColor]').forEach(r => { r.checked = false; });
  box.querySelector('#bfCancel').onclick = () => { view.editing = null; box.innerHTML = ''; };
  const del = box.querySelector('#bfDelete');
  if (del) del.onclick = async () => {
    if (!confirm(t('binder.confirmDelete', { name: b.name }))) return;
    await saveBinders([binderRow({ deleted: true }, b)]);
    view.editing = null; view.open = null; drawBinders(root, ctx);
  };
  box.querySelector('#binderForm').onsubmit = async ev => {
    ev.preventDefault();
    const num = (id, d) => Math.max(1, Math.floor(Number(box.querySelector(id).value) || d));
    const color = box.querySelector('[name=bfColor]:checked')?.value || box.querySelector('#bfColorCustom').value;
    const kind = box.querySelector('#bfKind').value;
    let from = num('#bfFrom', 1), to = num('#bfTo', from);
    if (to < from) [from, to] = [to, from];
    const fields = { name: box.querySelector('#bfName').value.trim() || t('binder.edit'), color, kind, pages: Math.min(200, num('#bfPages', 40)),
      dex_from: kind === 'dex' ? from : 0, dex_to: kind === 'dex' ? to : 0, gen_new_page: kind === 'dex' && box.querySelector('#bfGen').checked,
      set_id: kind === 'set' ? box.querySelector('#bfSet').value : '' };
    if (kind === 'set' && !fields.set_id) { box.querySelector('#bfSet').focus(); return; }
    await saveBinders([binderRow(fields, b)]);
    view.editing = null;
    drawBinders(root, ctx);
  };
  box.querySelector('#bfName').focus();
}

// ---------- Viewer: 3D (three.js) or flat pages ----------

export async function openBinder(uid, { onCard, page = 0 } = {}) {
  const b = S.binders.find(x => x.uid === uid);
  if (!b) return;
  view.open = uid; view.page = page;
  let dlg = document.getElementById('binderView');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'binderView'; dlg.className = 'binder-view';
    document.body.append(dlg);
    dlg.addEventListener('close', () => { dlg._viewer?.dispose(); dlg._viewer = null; view.open = null; });
  }
  const { pages, filled, places } = binderPages(b);
  dlg.style.setProperty('--binder', b.color);
  dlg.innerHTML = `<header class="binder-view-head"><b>${esc(b.name)}</b><span class="muted small">${t('common.nOfM', { k: filled, n: places })}</span>
      <button class="btn" id="bvEdit">${t('common.edit')}</button><button class="icon-btn" id="bvClose" aria-label="${esc(t('common.close'))}">✕</button></header>
    <div class="binder-stage" id="bvStage" aria-label="${esc(t('binder.stage', { name: b.name }))}"></div>
    <footer class="binder-view-foot"><button class="btn" id="bvPrev" aria-label="${esc(t('binder.prev'))}">‹</button>
      <span id="bvPage" class="small"></span>
      ${b.kind === 'dex' ? `<form id="bvJump" class="row"><input id="bvDex" inputmode="numeric" placeholder="#" aria-label="${esc(t('binder.jump'))}" style="width:64px"></form>` : ''}
      <button class="btn" id="bvNext" aria-label="${esc(t('binder.next'))}">›</button></footer>`;
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('#bvClose').onclick = () => dlg.close();
  dlg.querySelector('#bvEdit').onclick = () => {
    dlg.close();
    const root = document.querySelector('.binders')?.parentElement;
    if (root) { view.editing = { uid }; drawEditor(root, { onCard }); root.querySelector('#binderEdit')?.scrollIntoView(); }
  };
  const stage = dlg.querySelector('#bvStage');
  const spreads = Math.ceil((pages.length + 1) / 2); // spread 0: inside of the cover + p. 1; then two pages each
  const label = () => {
    const s = view.page, left = s * 2, right = s * 2 + 1;
    dlg.querySelector('#bvPage').textContent = t('binder.pageOf', { page: s === 0 ? '1' : `${left}${right <= pages.length ? '–' + right : ''}`, n: pages.length });
  };
  const go = s => { view.page = Math.max(0, Math.min(spreads - 1, s)); dlg._viewer?.show(view.page); label(); };
  dlg.querySelector('#bvPrev').onclick = () => go(view.page - 1);
  dlg.querySelector('#bvNext').onclick = () => go(view.page + 1);
  dlg.onkeydown = e => { if (e.key === 'ArrowRight') go(view.page + 1); if (e.key === 'ArrowLeft') go(view.page - 1); };
  const jump = dlg.querySelector('#bvJump');
  if (jump) jump.onsubmit = e => {
    e.preventDefault();
    const d = Number(dlg.querySelector('#bvDex').value);
    const i = binderSlots(b).findIndex(s => s && s.dex === d);
    if (i >= 0) go(Math.floor((Math.floor(i / POCKETS) + 1) / 2));
  };
  const pick = slot => {
    if (!slot) return;
    const card = slot.card || (slot.type === 'dex' ? null : null);
    if (card) onCard(card);
    else if (slot.type === 'dex') onCard(null, slot.dex);
  };
  try {
    const { createBinderViewer } = await import('./binder3d.js');
    dlg._viewer = await createBinderViewer(stage, { binder: b, pages, onPick: pick });
  } catch (err) {
    dlg._viewer = flatViewer(stage, pages, pick);
  }
  go(page);
}

/** A flat spread without WebGL: two 3×3 pages. */
function flatViewer(stage, pages, onPick) {
  stage.classList.add('flat');
  const cell = s => !s ? '<div class="pocket empty"></div>'
    : s.type === 'card' ? `<button class="pocket" data-slot><img src="${esc(s.card?.image || s.row.image || '')}" alt="${esc(s.row.name)}" loading="lazy"></button>`
    : s.type === 'want' ? `<button class="pocket want" data-slot><img src="${esc(s.card.image || '')}" alt="${esc(s.card.name)}" loading="lazy"><span>${t('binder.missing')}</span></button>`
    : `<button class="pocket placeholder" data-slot><b>#${pad4(s.dex)}</b><span>${esc(s.name)}</span></button>`;
  let current = [];
  return {
    show(spread) {
      const left = spread === 0 ? null : pages[spread * 2 - 1], right = pages[spread * 2] ?? null;
      current = [...(left || Array(POCKETS).fill(null)), ...(right || Array(POCKETS).fill(null))];
      stage.innerHTML = `<div class="flat-spread"><div class="flat-page ${left ? '' : 'cover'}">${left ? left.map(cell).join('') : ''}</div>
        <div class="flat-page ${right ? '' : 'cover'}">${right ? right.map(cell).join('') : ''}</div></div>`;
      let k = 0;
      stage.querySelectorAll('.pocket').forEach((el, i) => { if (el.hasAttribute('data-slot')) el.onclick = () => onPick(current[i]); k++; });
    },
    dispose() { stage.innerHTML = ''; },
  };
}

/** Choosing a binder for a collection row in the card dialog. */
export function binderSelectHtml(row) {
  const card = S.byId.get(row.card_id), occupied = whiteBinderOccupant(card);
  const others = liveBinders().filter(b => b.kind !== 'dex' && (b.uid !== WHITE_BINDER_UID ||
    row.binder_id === b.uid || (whiteBinderKey(card) && !occupied)));
  const dex = dexList(row.dex), dexB = dex.map(binderForDex).find(Boolean);
  const value = row.binder_id || (row.in_binder ? 'dex' : '');
  return `<select class="binder-select" data-binder-row="${esc(row.uid)}" aria-label="${esc(t('binder.select'))}">
    <option value="" ${value === '' ? 'selected' : ''}>${t('filter.noBinder')}</option>
    ${dex.length ? `<option value="dex" ${value === 'dex' ? 'selected' : ''}>${dexB ? esc(dexB.name) + t('binder.byNumber') : t('binder.dexBinder')}</option>` : ''}
    ${others.map(b => `<option value="${esc(b.uid)}" ${value === b.uid ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
  </select>`;
}

export const assignBinder = (uid, target) => setCardBinder(uid, target);
