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
 * { type: 'dex', dex, name, owned } — an empty species pocket; { type: 'want', card, owned } — an empty pocket of a set card
 * (owned — copies the user has elsewhere, not in this pocket);
 * null — a skip (a generation starting a new page, or a free pocket).
 * A card slot may carry extras: further collection rows tucked behind the card in that pocket ("extra copies").
 * In a Pokédex binder an extra copy is a row with binder_id = the binder's uid (in_binder stays false): it sits behind
 * its species pocket, or fills the pocket when nothing else is there; a row without a species in the binder's range goes
 * to the end. In the white binder, a later card of an already filled theme entry sits behind the first one.
 */
export function binderSlots(b) {
  const slots = [];
  if (b.kind === 'dex') {
    const last = Math.min(S.dex.length || b.dex_to, b.dex_to), behind = new Map(), tail = [];
    for (const r of S.cards.filter(r => r.qty > 0 && r.binder_id === b.uid).sort(byAdded)) {
      const d = dexList(r.dex).find(d => d >= Math.max(1, b.dex_from) && d <= last);
      if (d) behind.set(d, [...(behind.get(d) || []), r]); else tail.push(r);
    }
    let prevGen = 0;
    for (let d = Math.max(1, b.dex_from); d <= Math.min(S.dex.length || b.dex_to, b.dex_to); d++) {
      const g = genOf(d);
      if (b.gen_new_page && prevGen && g !== prevGen) while (slots.length % POCKETS) slots.push(null);
      prevGen = g;
      const row = S.binderDex.get(d);
      const extras = behind.get(d) || [];
      // A card from a set or free binder is not placed in the Pokédex binder.
      const front = row && !row.binder_id ? row : extras.shift();
      if (front) slots.push({ type: 'card', row: front, card: S.byId.get(front.card_id), dex: d, ...(extras.length ? { extras } : {}) });
      else slots.push({ type: 'dex', dex: d, name: (S.dex[d - 1] || [])[1] || '', owned: S.dexQty.get(d) || 0 });
    }
    for (const row of tail) slots.push({ type: 'card', row, card: S.byId.get(row.card_id) });
  } else if (b.kind === 'set') {
    const mine = new Map(S.cards.filter(r => r.qty > 0 && r.binder_id === b.uid).map(r => [r.card_id, r]));
    for (const card of setCards_(b.set_id)) {
      const row = mine.get(card.id);
      slots.push(row ? { type: 'card', row, card } : { type: 'want', card, owned: S.owned.get(card.id) || 0 });
      mine.delete(card.id);
    }
    // Cards from another set put into this binder go to the end.
    for (const row of mine.values()) slots.push({ type: 'card', row, card: S.byId.get(row.card_id) });
  } else {
    let rows = S.cards.filter(r => r.qty > 0 && r.binder_id === b.uid);
    const fixedSlot = r => r.binder_slot !== '' && r.binder_slot != null && Number(r.binder_slot) >= 0;
    // The white binder holds one entry per theme: later cards of a theme go behind the first one.
    const behind = new Map();
    if (b.uid === WHITE_BINDER_UID) {
      const first = new Map();
      const order = [...rows.filter(fixedSlot).sort((x, y) => Number(x.binder_slot) - Number(y.binder_slot)),
        ...rows.filter(r => !fixedSlot(r)).sort(byAdded)];
      for (const r of order) {
        const key = whiteBinderKey(S.byId.get(r.card_id));
        if (!key) continue;
        if (first.has(key)) behind.get(first.get(key).uid).push(r); else { first.set(key, r); behind.set(r.uid, []); }
      }
      const tucked = new Set([...behind.values()].flat());
      rows = rows.filter(r => !tucked.has(r));
    }
    const fixed = rows.filter(fixedSlot).sort((x, y) => Number(x.binder_slot) - Number(y.binder_slot));
    const loose = rows.filter(r => !fixed.includes(r)).sort(byAdded);
    const item = r => ({ type: 'card', row: r, card: S.byId.get(r.card_id), ...(behind.get(r.uid)?.length ? { extras: behind.get(r.uid) } : {}) });
    for (const r of fixed) {
      const at = Math.floor(Number(r.binder_slot));
      while (slots.length <= at) slots.push(null);
      if (slots[at]) loose.unshift(r); else slots[at] = item(r);
    }
    for (const r of loose) {
      const free = slots.indexOf(null);
      if (free >= 0) slots[free] = item(r); else slots.push(item(r));
    }
  }
  return slots;
}

const byAdded = (x, y) => Number(x.added_at || 0) - Number(y.added_at || 0);

/** Species with an extra copy in a Pokédex binder (binder_id = a Pokédex binder): they count as "in a binder". */
export function dexWithExtras(rows = S.cards) {
  const dexUids = new Set(liveBinders().filter(b => b.kind === 'dex').map(b => b.uid));
  return new Set(rows.filter(r => r.qty > 0 && dexUids.has(r.binder_id)).flatMap(r => dexList(r.dex)));
}

/** Copies in a pocket: the card in front and the extra copies behind it. */
export const slotQty = s => !s || s.type !== 'card' ? 0
  : (Number(s.row.qty) || 1) + (s.extras || []).reduce((sum, r) => sum + (Number(r.qty) || 1), 0);

/** Pages of 9 pockets; the binder capacity is `pages` pages (the front and back of a sheet). */
export function binderPages(b, slots = binderSlots(b)) {
  const capacity = Math.max(1, Number(b.pages) || 40) * POCKETS;
  const total = Math.max(1, Math.ceil(Math.max(slots.length, 1) / POCKETS));
  const pages = [];
  for (let p = 0; p < total; p++) pages.push(Array.from({ length: POCKETS }, (_, i) => slots[p * POCKETS + i] ?? null));
  const filled = slots.filter(s => s && s.type === 'card').length;
  const extras = slots.reduce((n, s) => n + (s?.extras?.length || 0), 0);
  return { pages, capacity, overflow: Math.max(0, slots.length - capacity), filled, places: slots.filter(Boolean).length, extras };
}

/** Where a collection row sits: binder, page and pocket (from 1). */
export function locate(row) {
  if (!row || !(row.qty > 0)) return null;
  let b = null;
  if (row.binder_id) b = liveBinders().find(x => x.uid === row.binder_id);
  else if (row.in_binder) b = dexList(row.dex).map(binderForDex).find(Boolean);
  if (!b) return null;
  const slots = binderSlots(b);
  let i = slots.findIndex(s => s && s.type === 'card' && s.row.uid === row.uid);
  const behind = i < 0 && (i = slots.findIndex(s => s?.extras?.some(r => r.uid === row.uid))) >= 0;
  return i < 0 ? { binder: b } : { binder: b, page: Math.floor(i / POCKETS) + 1, pocket: (i % POCKETS) + 1, behind };
}

export const locateLabel = loc => !loc ? '' : `${loc.binder.name}${loc.page ? t('binder.place', { page: loc.page, pocket: loc.pocket }) : ''}${loc.behind ? ' · ' + t('binder.extraCopy') : ''}`;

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
  const { filled, places, overflow, capacity, extras } = binderPages(b);
  const rule = b.kind === 'dex' ? `#${pad4(b.dex_from)}–#${pad4(b.dex_to)}${b.gen_new_page ? t('binder.genNewPage') : ''}`
    : b.kind === 'set' ? (S.setMap.get(b.set_id)?.name || b.set_id)
    : t(b.uid === WHITE_BINDER_UID ? 'binder.themeRule' : 'binder.freeLayout');
  return `<button class="binder-tile" data-open-binder="${esc(b.uid)}" style="--binder:${esc(b.color)}">
    <span class="binder-spine" aria-hidden="true"></span>
    <span class="binder-info"><b>${esc(b.name)}</b><span class="muted small">${esc(kindName(b.kind))} · ${esc(rule)}</span>
      <span class="small">${t('binder.filled', { filled, n: places })}${extras ? ' · ' + t('binder.extras', { n: extras }) : ''}${overflow ? ` · <span class="warn">${t('binder.overflow', { n: overflow, capacity })}</span>` : ''}</span></span></button>`;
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
  // Owned marks: a check (and the count from two copies) on a card in its pocket; an outlined check on an empty
  // pocket whose card or species the user owns elsewhere (not in this binder).
  const badge = (q, elsewhere) => q ? `<span class="own-badge${elsewhere ? ' elsewhere' : ''}" aria-hidden="true">✓${q > 1 && !elsewhere ? `<b>${q}</b>` : ''}</span>` : '';
  const cell = s => !s ? '<div class="pocket empty"></div>'
    : s.type === 'card' ? `<button class="pocket owned" data-slot aria-label="${esc(`${s.row.name}, ${t('filter.owned')} · ${slotQty(s)}`)}"><img src="${esc(s.card?.image || s.row.image || '')}" alt="" loading="lazy">${badge(slotQty(s))}</button>`
    : s.type === 'want' ? `<button class="pocket want" data-slot aria-label="${esc(`${s.card.name}, ${s.owned ? t('binder.ownedElsewhere') : t('binder.missing')}`)}"><img src="${esc(s.card.image || '')}" alt="" loading="lazy"><span class="pocket-note">${s.owned ? t('binder.ownedElsewhere') : t('binder.missing')}</span>${badge(s.owned, true)}</button>`
    : `<button class="pocket placeholder" data-slot><b>#${pad4(s.dex)}</b><span>${esc(s.name)}</span>${badge(s.owned, true)}</button>`;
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
  const extra = liveBinders().filter(b => b.kind === 'dex');
  return `<select class="binder-select" data-binder-row="${esc(row.uid)}" aria-label="${esc(t('binder.select'))}">
    <option value="" ${value === '' ? 'selected' : ''}>${t('filter.noBinder')}</option>
    ${dex.length ? `<option value="dex" ${value === 'dex' ? 'selected' : ''}>${dexB ? esc(dexB.name) + t('binder.byNumber') : t('binder.dexBinder')}</option>` : ''}
    ${others.map(b => `<option value="${esc(b.uid)}" ${value === b.uid ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
    ${extra.map(b => `<option value="${esc(b.uid)}" ${value === b.uid ? 'selected' : ''}>${esc(b.name)} · ${esc(t('binder.extraCopy'))}</option>`).join('')}
  </select>`;
}

export const assignBinder = (uid, target) => setCardBinder(uid, target);

// ---------- "Where to put it?": the binder sheet when cards are added ----------
// Offline and in memory: the suggestion is computed from the binders and the collection on the device.
// Order: the suggested place on top (a set binder of the card's set, otherwise a free Pokédex pocket for its species,
// otherwise a free white-binder entry), then every other binder, then "Without binder". Every live binder is offered:
// where the card has no free pocket it goes in as an extra copy (behind the taken pocket, or at the end of the binder).

const matchingRow = (it, rows) => rows.find(r => r.card_id === it.card.id && r.variant === (it.variant || 'normal') &&
  r.condition === (it.condition || 'NM'));

/** Where a further copy already goes: the row of this card and variant is in a live binder (one place per row). */
export function keptPlace(it, rows = S.cards) {
  const row = matchingRow(it, rows);
  if (!row) return null;
  if (row.binder_id) return liveBinders().find(b => b.uid === row.binder_id) || null;
  return row.in_binder ? dexList(row.dex).map(binderForDex).find(Boolean) || null : null;
}

/**
 * The places for one card: [{ target, binder, replaces, taken, extra }] — target 'dex' (the Pokédex binder's pocket by
 * species number; replaces — the card now in that pocket), otherwise a binder uid. extra: 'behind' — the pocket (or the
 * white-binder theme entry) is taken, the card is tucked behind it as an extra copy; 'end' — the binder has no pocket for
 * this card (another Pokédex range, no species number), it goes to the end. Every live binder is listed once, except the
 * Pokédex binder of the card's species with a taken pocket: its extra copy and "replace" are both offered.
 */
export function binderChoices(card, rows = S.cards) {
  const out = [];
  const dex = dexList(card.dex), dexB = dex.map(binderForDex).find(Boolean);
  const live = liveBinders();
  for (const b of live.filter(b => b.kind === 'set' && b.set_id === card.set_id)) out.push({ target: b.uid, binder: b });
  if (dexB) {
    const occupant = dex.map(d => S.binderDex.get(d)).find(r => r && r.qty > 0 && !r.binder_id);
    const pocket = { target: 'dex', binder: dexB, replaces: occupant && occupant.card_id !== card.id ? occupant : null, taken: !!occupant };
    if (occupant) out.push({ target: dexB.uid, binder: dexB, extra: 'behind' });
    out.push(pocket);
  }
  for (const b of live) {
    if ((b.kind === 'set' && b.set_id === card.set_id) || b === dexB) continue;
    const extra = b.kind === 'dex' ? 'end'
      : b.uid === WHITE_BINDER_UID && whiteBinderKey(card) && whiteBinderOccupant(card, rows) ? 'behind' : undefined;
    out.push({ target: b.uid, binder: b, ...(extra ? { extra } : {}) });
  }
  return out;
}

/** The suggested target: a set binder of the card's set, a free Pokédex pocket, a free white-binder entry, else ''. */
export function suggestTarget(card, choices = binderChoices(card), claimed = new Set()) {
  const set = choices.find(c => c.binder.kind === 'set' && c.binder.set_id === card.set_id);
  if (set) return set.target;
  const dex = choices.find(c => c.target === 'dex');
  if (dex && !dex.taken && !dexList(card.dex).some(d => claimed.has('dex:' + d))) return 'dex';
  const key = whiteBinderKey(card);
  if (key && choices.some(c => c.target === WHITE_BINDER_UID && !c.extra) && !claimed.has('white:' + key)) return WHITE_BINDER_UID;
  return '';
}

/**
 * A plan for the cards being added: per item { it, keep (the binder the row is already in), choices, target }.
 * Cards earlier in the batch claim their Pokédex pocket and white-binder entry, so two copies of a species
 * do not both get the same pocket suggested.
 */
export function planBinders(items, rows = S.cards) {
  const claimed = new Set();
  return items.map(it => {
    const keep = keptPlace(it, rows);
    if (keep) return { it, keep, choices: [], target: 'keep' };
    const choices = binderChoices(it.card, rows);
    const target = suggestTarget(it.card, choices, claimed);
    if (target === 'dex') dexList(it.card.dex).forEach(d => claimed.add('dex:' + d));
    if (target === WHITE_BINDER_UID) claimed.add('white:' + whiteBinderKey(it.card));
    return { it, keep: null, choices, target };
  });
}

/**
 * Targets for "All into <binder>": a Pokédex binder takes each card into its free species pocket (the first card of
 * a species in the batch claims it), the rest as extra copies; any other binder takes the cards as they are.
 */
export function allInto(plan, uid) {
  const claimed = new Set();
  return plan.map(p => {
    if (p.keep) return 'keep';
    if (!uid) return '';
    const pocket = p.choices.find(c => c.target === 'dex' && c.binder.uid === uid && !c.taken);
    const species = dexList(p.it.card.dex);
    if (!pocket || species.some(d => claimed.has(d))) return uid;
    species.forEach(d => claimed.add(d));
    return 'dex';
  });
}

/** Whether to ask at all: with no binders, or when every card already has its place, cards are added at once. */
export const needsBinderSheet = plan => liveBinders().length > 0 && plan.some(p => !p.keep);

const targetName = (p, target) => target === 'keep' ? p.keep?.name || ''
  : !target ? t('sheet.none') : (p.choices.find(c => c.target === target)?.binder.name || '');

/**
 * One selectable place: a radio row (role="radio"); a tap only selects it, the "Add" button commits the choice.
 * value — what the option stands for ('t:<target>' for one card, 'suggested', 'all:<target>' or 'each' for several).
 */
function optionHtml({ target, binder, replaces, extra: place }, { value, suggested = false, label, note: extra = '', blank = false } = {}) {
  const note = [suggested ? `<span class="sheet-tag">${t('sheet.suggested')}</span>` : '',
    extra || (place ? esc(t(place === 'behind' ? 'sheet.extraCopy' : 'sheet.atEnd'))
      : binder ? esc(kindName(binder.kind) + (target === 'dex' ? t('binder.byNumber') : '')) : esc(t('sheet.noneNote'))),
    replaces ? esc(t('sheet.replaces', { name: `${replaces.name} ${replaces.set_name || ''}`.trim() })) : ''].filter(Boolean).join(' · ');
  return `<button type="button" class="sheet-opt${suggested ? ' suggested' : ''}" role="radio" aria-checked="false" tabindex="-1" data-opt="${esc(value)}">
    <span class="sheet-swatch${blank ? ' blank' : ''}" style="--binder:${esc(binder?.color || 'transparent')}" aria-hidden="true"></span>
    <span class="sheet-text"><b>${esc(label || (binder ? binder.name : t('sheet.none')))}</b><span class="small">${note}</span></span>
    <span class="sheet-radio" aria-hidden="true"></span></button>`;
}

function sheetDialog() {
  let dlg = document.getElementById('binderSheet');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'binderSheet'; dlg.className = 'sheet';
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
  }
  return dlg;
}

/**
 * Asks where to put the cards being added. Resolves to the items with target (and replace) set, or null when
 * the user cancelled. Without binders, or when every card already has its place, resolves at once without a sheet.
 * The places are a radio group with the suggestion preselected: a tap selects a place, "Add" commits it (Enter on
 * a place selects and adds). One card: its places. Several: "As suggested" (each card to its own suggestion),
 * "All into <binder>", "All without binder" and "Choose for each card" (a picker per card, shown when selected).
 */
export function chooseBinders(items, { title } = {}) {
  const plan = planBinders(items);
  const done = targets => plan.map((p, i) => {
    const target = targets ? targets[i] : p.target;
    return { ...p.it, target, replace: target === 'dex' && target !== p.target };
  });
  // Without binders the items keep their own binder flag (the Pokédex "in binder" mark of a living dex).
  if (!liveBinders().length) return Promise.resolve(items);
  if (!needsBinderSheet(plan)) return Promise.resolve(done(null));
  const dlg = sheetDialog();
  const open = plan.filter(p => !p.keep);
  const single = plan.length === 1;
  const heading = single ? t('sheet.title') : t('sheet.titleMany', { n: plan.length });
  const head = `<h3 id="binderSheetTitle">${heading}</h3>
    ${title ? `<p class="muted small sheet-sub">${esc(title)}</p>` : ''}`;
  const bar = addLabel => `<div class="sheet-bar"><button type="button" class="btn" data-sheet-cancel>${t('common.cancel')}</button>
    <button type="button" class="btn primary" data-sheet-add>${addLabel}</button></div>`;
  const group = html => `<div class="sheet-options" role="radiogroup" aria-labelledby="binderSheetTitle">${html}</div>`;
  let initial, commit;
  if (single) {
    const p = plan[0], suggested = p.choices.find(c => c.target === p.target);
    const none = { target: '', binder: null };
    const ordered = suggested ? [suggested, ...p.choices.filter(c => c !== suggested), none] : [none, ...p.choices];
    dlg.innerHTML = `${head}${group(ordered.map((c, k) => optionHtml(c, { value: 't:' + c.target, suggested: k === 0 })).join(''))}
      ${bar(t('common.add'))}`;
    initial = 't:' + ordered[0].target;
    commit = value => done([value.slice(2)]);
  } else {
    const counts = new Map();
    for (const p of plan) {
      const name = targetName(p, p.target), key = p.target === 'keep' ? 'keep' : name;
      counts.set(key, { name, keep: p.target === 'keep', n: (counts.get(key)?.n || 0) + 1 });
    }
    const breakdown = [...counts.values()].sort((a, b) => a.keep - b.keep).map(c => c.keep ? t('sheet.kept', { n: c.n }) : `${esc(c.name)}: ${c.n}`).join(' · ');
    const shared = liveBinders();
    const eachRow = (p, i) => p.keep ? '' : `<label class="sheet-each-row">
      ${p.it.card.image ? `<img src="${esc(p.it.card.image)}" alt="" loading="lazy">` : '<span></span>'}
      <span class="small"><b>${esc(p.it.card.name)}</b> ${esc(p.it.card.number ? `#${p.it.card.number}` : '')}</span>
      <select data-each="${i}" aria-label="${esc(t('binder.select'))} — ${esc(p.it.card.name)}">
        ${[...p.choices.map(c => [c.target, c.binder.name + (c.replaces ? ' · ' + t('sheet.replaces', { name: c.replaces.name })
          : c.extra ? ' · ' + t(c.extra === 'behind' ? 'binder.extraCopy' : 'binder.atEnd') : '')]), ['', t('sheet.none')]]
          .map(([v, name]) => `<option value="${esc(v)}" ${v === p.target ? 'selected' : ''}>${esc(name)}</option>`).join('')}
      </select></label>`;
    dlg.innerHTML = `${head}${group(`${optionHtml({ target: 'suggested', binder: null }, { value: 'suggested', suggested: true, blank: true, label: t('sheet.asSuggested'), note: breakdown })}
      ${shared.map(b => optionHtml({ target: b.uid, binder: b }, { value: 'all:' + b.uid, label: t('sheet.allInto', { name: b.name }) })).join('')}
      ${optionHtml({ target: '', binder: null }, { value: 'all:', label: t('sheet.allNone') })}
      ${open.length > 1 ? optionHtml({ target: 'each', binder: null }, { value: 'each', blank: true, label: t('sheet.each'), note: esc(t('sheet.eachNote')) }) : ''}`)}
      ${open.length > 1 ? `<div class="sheet-each-list" hidden>${plan.map(eachRow).join('')}</div>` : ''}
      ${bar(t('sheet.addN', { n: plan.length }))}`;
    initial = 'suggested';
    // "All into a binder": only cards without a place yet move (allInto picks a free pocket or an extra copy per card).
    commit = value => value === 'suggested' ? done(null)
      : value === 'each' ? done(plan.map((p, i) => p.keep ? 'keep' : dlg.querySelector(`[data-each="${i}"]`).value))
      : done(allInto(plan, value.slice(4)));
  }
  const opts = [...dlg.querySelectorAll('[data-opt]')];
  const eachList = dlg.querySelector('.sheet-each-list');
  let chosen = initial;
  const select = (value, focus = false) => {
    chosen = value;
    for (const o of opts) {
      const on = o.dataset.opt === value;
      o.classList.toggle('selected', on);
      o.setAttribute('aria-checked', String(on));
      o.tabIndex = on ? 0 : -1;
      if (on && focus) o.focus();
    }
    if (eachList) eachList.hidden = value !== 'each';
  };
  select(initial);
  return new Promise(resolve => {
    let result = null;
    const finish = value => { result = value; dlg.close(); };
    dlg.onclose = () => { dlg.onclose = null; resolve(result); };
    dlg.querySelector('[data-sheet-cancel]').onclick = () => finish(null);
    dlg.querySelector('[data-sheet-add]').onclick = () => finish(commit(chosen));
    opts.forEach((o, k) => {
      o.onclick = () => {
        select(o.dataset.opt);
        if (o.dataset.opt === 'each') eachList.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      };
      // A radio group: arrows move the choice, Enter adds the focused place.
      o.onkeydown = e => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (step) { e.preventDefault(); select(opts[(k + step + opts.length) % opts.length].dataset.opt, true); }
        else if (e.key === 'Enter') { e.preventDefault(); select(o.dataset.opt); finish(commit(chosen)); }
      };
    });
    if (!dlg.open) dlg.showModal();
    opts.find(o => o.dataset.opt === chosen)?.focus();
  });
}
