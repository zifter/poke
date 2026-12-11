// The "Purchases → Boosters" screen: a list of boosters to compare (by photo or manually) and a usefulness estimate.
// The list is stored in the boosterCompare meta key (no new IndexedDB version, does not go to the sheet).
// A pack photo is processed immediately and only in memory: the local index, then, with network and a key, Gemini.

import { S, getMeta, setMeta, esc, plannedDex } from './core.js';
import { settings, shrink } from './net.js';
import { SET_ART } from './set-art.js';
import { boosterContents, evaluateBooster, compareBoosters, isBoosterCandidate, purchasePrice,
  PACK_COMPOSITION_SOURCE, RATES_151_SOURCE, missingDex } from './purchases.js';
import { loadBoosterIndex, scanBoosterPhoto, recognizeBooster, mergeBoosterCandidates, localConfidence } from './booster-scan.js';
import { openCamera } from './camera.js';
import { sendTraining, boosterLabels } from './training.js';
import { t, fmtMoney, fmtNum, fmtPercent } from './i18n.js';

export const COMPARE_KEY = 'boosterCompare';
export const MAX_BOOSTERS = 8;
const $ = s => document.querySelector(s);
// Formats follow the interface language at render time (i18n.js).
const euro = { format: v => fmtMoney(v) };
const percent = { format: v => fmtPercent(v, 1) };
const num = { format: v => fmtNum(v, { maximumFractionDigits: 2 }) };
const srcName = src => ({ local: t('booster.src.local'), gemini: 'Gemini', both: t('booster.src.both') })[src] || '';

// opened — expanded result blocks ("Which species", "How it was calculated") keyed by "booster uid|block kind":
// a recount after a sync or an edit re-renders the result, and without this the blocks would close.
const state = { items: [], loaded: false, draft: null, index: null, priceOf: () => 0, ctx: null, run: 0, opened: new Set() };

/** A saved list → safe rows; unknown fields and garbage are dropped. */
export function sanitizeCompare(value) {
  const rows = Array.isArray(value?.items) ? value.items : [];
  return rows.filter(row => row && typeof row.id === 'string' && row.id).slice(0, MAX_BOOSTERS).map((row, i) => ({
    uid: typeof row.uid === 'string' && row.uid ? row.uid : `b${i}`,
    id: row.id,
    price: typeof row.price === 'string' ? row.price.slice(0, 12) : row.price != null ? String(row.price) : '',
    qty: Math.min(99, Math.max(1, Math.floor(Number(row.qty) || 1))),
    // Old records (without the field) stored the price of one booster.
    priceFor: row.priceFor === 'total' ? 'total' : 'pack',
    src: ['manual', 'local', 'gemini', 'both'].includes(row.src) ? row.src : 'manual',
  }));
}

export async function loadBoosterCompare() {
  if (state.loaded) return;
  try { state.items = sanitizeCompare(await getMeta(COMPARE_KEY, null)); } catch { state.items = []; }
  state.loaded = true;
}

function save() {
  setMeta(COMPARE_KEY, { v: 1, items: state.items.map(({ uid, id, price, qty, priceFor, src }) => ({ uid, id, price, qty, priceFor, src })) }).catch(() => {});
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** From a set card: add the set to the comparison if it is not there. */
export function addBoosterSet(setId) {
  if (!setId || state.items.some(item => item.id === setId) || state.items.length >= MAX_BOOSTERS) return;
  state.items.push({ uid: uid(), id: setId, price: '', qty: 1, priceFor: 'total', src: 'manual' });
  save();
}

const boosterSets = () => S.sets.filter(isBoosterCandidate);

function setArt(set) {
  const cover = SET_ART[set.id];
  return `<span class="set-art bc-art"><span class="set-art-code">${esc(set.code || set.id)}</span>${cover
    ? `<img class="set-cover" src="${esc(cover)}" loading="lazy" alt="" onload="this.parentElement.classList.add('loaded')" onerror="this.remove()">` : ''}</span>`;
}

// The pack price is what the shop asks: from the price tag in the photo (Gemini reads it when online) or entered manually.
// The market price (the Packs sheet, arrives with sync) is only a reference next to it and is not filled into the field.
const usd = { format: v => fmtMoney(v, 'USD') };

export function marketRef(setId, usdEur = 0.92) {
  const p = S.packs.get(setId);
  if (!p) return null;
  const eur = Number(p.cm_trend) || null, dollars = Number(p.tcg_market) || null;
  if (!eur && !dollars) return null;
  return { eur, usd: dollars, ref: eur || dollars * usdEur, approx: !eur, at: p.prices_at || '' };
}

/** "31% above market" / "12% below market" / "at market" (±5%). */
export function overpayLabel(price, ref) {
  if (!(price > 0) || !(ref > 0)) return '';
  const d = price / ref - 1;
  if (Math.abs(d) < 0.05) return t('booster.atMarket');
  return d > 0 ? t('booster.aboveMarket', { n: Math.round(d * 100) }) : t('booster.belowMarket', { n: Math.round(-d * 100) });
}

// A booster price noticeably below market: at 30% — a warning, at 50% or more — a likely fake.
export const CHEAP_RATIO = 0.7, FAKE_RATIO = 0.5;
export function priceRisk(price, ref) {
  if (!(price > 0) || !(ref > 0)) return '';
  const r = price / ref;
  return r <= FAKE_RATIO + 1e-9 ? 'fake' : r <= CHEAP_RATIO + 1e-9 ? 'cheap' : '';
}

function marketHtml(setId, price) {
  const m = setId && marketRef(setId, state.ctx?.usdEur);
  if (!m) return setId ? `<span class="muted">${t('booster.noMarket')}</span>` : '';
  const parts = [m.eur ? `Cardmarket ${euro.format(m.eur)}` : '', m.usd ? `TCGplayer ${usd.format(m.usd)}` : ''].filter(Boolean);
  const verdict = overpayLabel(price, m.ref);
  const above = price > 0 && price / m.ref - 1 >= 0.05;
  return `<span class="muted">${t('booster.market', { parts: esc(parts.join(' · ')) })}${m.at ? esc(t('booster.marketAt', { at: m.at })) : ''}.</span>${verdict
    ? ` <b class="${above ? 'warn' : ''}">${esc(t('booster.inShop', { verdict }))}${m.approx ? t('booster.byTcg') : ''}.</b>` : ''}${riskHtml(priceRisk(price, m.ref))}`;
}

function riskHtml(risk) {
  if (!risk) return '';
  return `<span class="bc-risk bc-${risk}" role="note"><b>${t(`booster.${risk}`)}</b> ${t(`booster.${risk}Hint`)}</span>`;
}

/** The price of one booster: the entered price is divided by the number of boosters if it is for the whole purchase (bundle, box). */
export function packPrice({ price, qty, priceFor }) {
  const value = purchasePrice(price);
  if (value === null) return null;
  const n = Math.max(1, Math.floor(Number(qty) || 1));
  return priceFor === 'total' && n > 1 ? Math.round(value / n * 100) / 100 : value;
}

function priceForHtml(row, attr) {
  const n = row.qty;
  return `<div class="chips bc-pricefor" ${attr} ${n > 1 ? '' : 'hidden'} role="group" aria-label="${esc(t('booster.priceFor'))}">
    <span class="muted small">${t('booster.priceFor')}</span>
    <button type="button" class="chip ${row.priceFor === 'total' ? 'on' : ''}" aria-pressed="${row.priceFor === 'total'}" data-for="total">${t('booster.priceFor.total', { n })}</button>
    <button type="button" class="chip ${row.priceFor !== 'total' ? 'on' : ''}" aria-pressed="${row.priceFor !== 'total'}" data-for="pack">${t('booster.priceFor.pack')}</button></div>`;
}

function syncPriceFor(el, row) {
  if (!el) return;
  el.hidden = !(row.qty > 1);
  const [total, pack] = el.querySelectorAll('[data-for]');
  total.textContent = t('booster.priceFor.total', { n: row.qty });
  total.classList.toggle('on', row.priceFor === 'total'); total.setAttribute('aria-pressed', row.priceFor === 'total');
  pack.classList.toggle('on', row.priceFor !== 'total'); pack.setAttribute('aria-pressed', row.priceFor !== 'total');
}

/** The price hint: with a price for everything — how much it is per booster, then the market. */
function priceHtml(row) {
  const each = packPrice(row), split = row.priceFor === 'total' && row.qty > 1 && each !== null;
  return `${split ? `<b>${esc(t('booster.eachPack', { price: euro.format(each) }))}</b> ` : ''}${marketHtml(row.id || row.setId, each)}`;
}

/** Set cards with a missing species — open in the card dialog on tap (drawn by app.js). */
function speciesCards(setId) {
  const set = S.setMap.get(setId);
  if (!set) return [];
  const num = c => parseInt(c.number, 10) || 0, planned = plannedDex();
  return boosterContents(set, S.setMap, S.catalog).cards
    .filter(c => missingDex(c, planned).length)
    .sort((a, b) => (Math.min(...missingDex(a, planned)) - Math.min(...missingDex(b, planned))) || num(a) - num(b));
}

const openKey = box => box.closest('[data-item]')?.dataset.item + '|' + box.dataset.keep;

function fillSpecies(box) {
  const grid = box.querySelector('.bc-species-cards');
  if (grid && !grid.childElementCount && state.ctx?.renderCards) state.ctx.renderCards(grid, speciesCards(box.dataset.species));
}

function onResultToggle(e) {
  const box = e.target;
  if (!box?.matches?.('details[data-keep]')) return;
  if (box.open) state.opened.add(openKey(box)); else state.opened.delete(openKey(box));
  if (box.open && box.matches('.bc-species')) fillSpecies(box);
}

function evaluate(item) {
  const set = S.setMap.get(item.id);
  if (!set) return null;
  const contents = boosterContents(set, S.setMap, S.catalog);
  return evaluateBooster(contents.set, contents.cards, plannedDex(), { owned: S.owned, price: card => state.priceOf(card) });
}

function speciesNames(ids) {
  const names = new Map(S.dex.map(([id, name]) => [Number(id), name]));
  return [...ids].sort((a, b) => a - b).map(id => names.get(id) || '#' + id).join(', ');
}

function chanceLabel(chance) {
  if (chance > 0 && chance < 0.001) return '<' + percent.format(0.001);
  if (chance < 1 && chance > 0.999) return '>' + percent.format(0.999);
  return percent.format(chance);
}

// ---------- Rendering ----------

export function drawBoosterComparison(panel, { priceOf, usdEur, renderCards }) {
  state.ctx = { priceOf, usdEur, renderCards };
  state.priceOf = card => priceOf(card).eur || 0;
  // toggle does not bubble — catch it in the capture phase, once per panel.
  if (!panel.dataset.resultHook) { panel.dataset.resultHook = '1'; panel.addEventListener('toggle', onResultToggle, true); }
  if (!state.items.length && !state.draft) state.draft = newDraft();
  panel.innerHTML = `<div id="bcSummary" aria-live="polite"></div>
    <div class="purchase-packs" id="bcItems">${state.items.map(itemHtml).join('')}</div>
    <div id="bcDraftBox"></div>
    <button class="btn primary" id="bcAdd" ${state.items.length >= MAX_BOOSTERS ? 'disabled' : ''}>${t('booster.add')}</button>
    <details class="card-box small bc-help"><summary>${t('booster.help.title')}</summary>
      <p>${t('booster.help.p1')}</p>
      <p>${t('booster.help.p2')}</p>
      <p>${t('booster.help.p3')}</p>
      <p>${t('booster.help.p4')}</p>
      <a href="${PACK_COMPOSITION_SOURCE}" target="_blank" rel="noopener">${t('booster.help.composition')}</a><br>
      <a href="${RATES_151_SOURCE}" target="_blank" rel="noopener">${t('booster.help.rates')}</a>
    </details>`;
  panel.querySelector('#bcAdd').onclick = () => { state.draft = state.draft || newDraft(); drawDraft(); $('#bcSet')?.focus(); };
  panel.querySelector('#bcItems').addEventListener('input', onItemInput);
  panel.querySelector('#bcItems').addEventListener('click', onItemClick);
  drawDraft();
  refreshBoosterResults();
  if (!state.index) loadBoosterIndex().then(index => { state.index = index; refreshHints(); }).catch(() => { state.index = { sets: [], built: '' }; refreshHints(); });
}

function itemHtml(item) {
  const set = S.setMap.get(item.id) || { id: item.id, name: item.id, code: '' };
  return `<section class="card-box purchase-pack" data-item="${esc(item.uid)}">
    <div class="bc-head">${setArt(set)}<div><b>${esc(set.name)}</b><div class="muted small">${esc(set.code || set.id)}${item.src !== 'manual' ? ` · ${esc(srcName(item.src))}` : ''}</div></div>
      <button class="icon-btn bc-rm" data-remove="${esc(item.uid)}" aria-label="${esc(t('booster.removeNamed', { name: set.name }))}">×</button></div>
    <div class="row bc-inputs"><label>${t('booster.price')} <input data-price="${esc(item.uid)}" inputmode="decimal" value="${esc(item.price)}" aria-label="${esc(t('booster.priceNamed', { name: set.name }))}"></label>
      <label>${t('booster.qty')} <input data-qty="${esc(item.uid)}" inputmode="numeric" value="${item.qty}" aria-label="${esc(t('booster.qtyNamed', { name: set.name }))}"></label></div>
    ${priceForHtml(item, `data-pricefor="${esc(item.uid)}"`)}
    <p class="small bc-hint" data-hint="${esc(item.uid)}">${priceHtml(item)}</p>
    <div data-result="${esc(item.uid)}"></div>
  </section>`;
}

function onItemInput(e) {
  const t = e.target, key = t.dataset.price || t.dataset.qty;
  const item = state.items.find(row => row.uid === key);
  if (!item) return;
  if (t.dataset.price) item.price = t.value;
  else {
    item.qty = Math.min(99, Math.max(1, Math.floor(Number(t.value) || 1)));
    syncPriceFor(document.querySelector(`[data-pricefor="${CSS.escape(item.uid)}"]`), item);
  }
  refreshHints();
  save();
  refreshBoosterResults();
}

function onItemClick(e) {
  const rm = e.target.closest('[data-remove]');
  if (rm) {
    state.items = state.items.filter(item => item.uid !== rm.dataset.remove);
    for (const key of [...state.opened]) if (key.startsWith(rm.dataset.remove + '|')) state.opened.delete(key);
    save();
    rm.closest('[data-item]').remove();
    $('#bcAdd')?.removeAttribute('disabled');
    refreshBoosterResults();
    return;
  }
  const chip = e.target.closest('[data-pricefor] [data-for]');
  const item = chip && state.items.find(row => row.uid === chip.closest('[data-pricefor]').dataset.pricefor);
  if (item) {
    item.priceFor = chip.dataset.for;
    syncPriceFor(chip.closest('[data-pricefor]'), item);
    refreshHints(); save(); refreshBoosterResults();
  }
}

function refreshHints() {
  for (const item of state.items) {
    const el = document.querySelector(`[data-hint="${CSS.escape(item.uid)}"]`);
    if (el) el.innerHTML = priceHtml(item);
  }
  const draftHint = $('#bcHint');
  if (draftHint && state.draft) draftHint.innerHTML = `<span class="muted">${t('booster.priceHint')}</span> ${priceHtml(state.draft)}`;
}

/** Recount after a price edit, a sync or a collection change; input fields are not re-rendered. */
export function refreshBoosterResults() {
  const summary = $('#bcSummary');
  if (!summary) return;
  const rows = state.items.map(item => ({ key: item.uid, item, set: S.setMap.get(item.id), result: evaluate(item), price: packPrice(item), qty: item.qty }));
  const cmp = compareBoosters(rows);
  for (const row of cmp.rows) {
    const target = document.querySelector(`[data-result="${CSS.escape(row.key)}"]`);
    if (target) {
      target.innerHTML = resultHtml(row);
      target.querySelectorAll('details.bc-species[open]').forEach(fillSpecies);   // right away, without an empty block flashing
    }
    target?.closest('[data-item]')?.classList.toggle('bc-best', row.best);
  }
  summary.innerHTML = summaryHtml(cmp);
}

function resultHtml(row) {
  const { result, item } = row;
  if (!row.set) return `<p class="warn small">${t('booster.noSet')}</p>`;
  if (!result) return '';
  const count = result.species.size, basic = result.basicSpecies.size, canSkip = result.complete && !count;
  let headline = t('booster.headline', { n: count, basic });
  if (canSkip) headline = t('booster.skip');
  else if (count && !basic && result.complete) headline = t('booster.headlineRare', { n: count });
  const e = row.expected;
  const open = kind => state.opened.has(item.uid + '|' + kind) ? ' open' : '';
  return `<p><strong>${headline}</strong>${row.best ? ` <span class="bc-badge">${t('booster.best')}</span>` : ''}</p>
    ${result.basicChance === null
      ? (canSkip ? '' : `<p class="muted small">${result.complete ? t('booster.noModel') : t('booster.incomplete')}</p>`)
      : `<p>≈ ${esc(chanceLabel(result.basicChance))} <span class="muted small">${t('booster.chance')}</span></p>`}
    ${e ? `<p class="small">${t('booster.perPack', { species: esc(num.format(e.species)), setCards: esc(num.format(e.setCards)), value: esc(euro.format(e.value)) })}</p>` : ''}
    ${result.basicChance > 0 && row.price !== null
      ? `<p class="small">${t('booster.untilNew', { price: esc(euro.format(row.price / result.basicChance)) })}</p>` : ''}
    ${item.price.trim() && row.price === null ? `<p class="warn small">${t('booster.badPrice')}</p>` : ''}
    ${result.measured.length ? `<details class="small" data-keep="measured"${open('measured')}><summary>${t('booster.measured')}</summary>
      <ul>${result.measured.map(m => `<li>${esc(m.rarity)} · ${t('booster.measuredRow', { k: m.wanted, n: m.total })} · ≈ ${esc(chanceLabel(m.chance))}</li>`).join('')}</ul>
      <a href="${RATES_151_SOURCE}" target="_blank" rel="noopener">TCGplayer · 151</a></details>` : ''}
    ${count ? `<details class="small bc-species" data-keep="species" data-species="${esc(item.id)}"${open('species')}><summary>${t('booster.whichSpecies')}</summary>
      ${state.ctx?.renderCards ? '<div class="bc-species-cards"></div>' : `<p>${esc(speciesNames(result.species))}</p>`}</details>` : ''}`;
}

function marketCell(row) {
  const m = marketRef(row.item.id, state.ctx?.usdEur);
  if (!m) return '—';
  if (!(row.price > 0)) return t('booster.marketCell', { price: euro.format(m.ref) });
  const d = Math.round((row.price / m.ref - 1) * 100);
  const cell = Math.abs(d) < 5 ? t('booster.atMarket') : `${d > 0 ? '+' : '−'}${Math.abs(d)}%`;
  const risk = priceRisk(row.price, m.ref);
  return risk ? `${cell} · ${t(`booster.${risk}Short`)}` : cell;
}

function summaryHtml(cmp) {
  if (cmp.rows.length < 2) return cmp.rows.length ? `<p class="muted small">${t('booster.addMore')}</p>` : '';
  const best = cmp.rows.find(row => row.best);
  const fmt = v => v === null || v === undefined ? '—' : num.format(v);
  const total = cmp.rows.reduce((acc, row) => ({ price: acc.price + (row.total || 0), species: acc.species + (row.totalSpecies || 0), priced: acc.priced && row.total !== null }), { price: 0, species: 0, priced: true });
  return `<section class="card-box bc-summary"><h3>${t('booster.compare')}</h3>
    <div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>${t('booster.col.booster')}</th><th>${t('booster.col.species')}</th><th>${t('booster.col.setCards')}</th><th>${t('booster.col.value')}</th><th>${t('booster.col.per10', { price: euro.format(10) })}</th><th>${t('booster.col.market')}</th></tr></thead><tbody>
    ${cmp.rows.map(row => `<tr class="${row.best ? 'bc-best' : ''}"><th scope="row">${esc(row.set?.code || row.set?.name || row.item.id)}${row.qty > 1 ? ` ×${row.qty}` : ''}${row.best ? ` <span class="bc-badge">${t('booster.best')}</span>` : ''}</th>
      <td>${fmt(row.expected?.species)}</td><td>${fmt(row.expected?.setCards)}</td><td>${row.expected ? esc(euro.format(row.expected.value)) : '—'}</td>
      <td>${row.perEuro ? fmt(row.perEuro.species * 10) : '—'}</td><td>${esc(marketCell(row))}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="small">${best ? `${t('booster.bestFor')} <b>${esc(best.set?.name || best.item.id)}</b>${cmp.basis === 'price' ? t('booster.bestByPrice') : t('booster.bestByPack')}`
      : cmp.basis ? t('booster.noneUseful') : t('booster.noModels')}</p>
    ${total.priced && total.price > 0 ? `<p class="small muted">${t('booster.total', { price: esc(euro.format(total.price)), species: esc(num.format(total.species)) })}</p>` : ''}
  </section>`;
}

// ---------- Adding: by photo or manually ----------

function newDraft() {
  return { setId: '', price: '', qty: 1, priceFor: 'total', cands: [], status: '', priceNote: '', touchedSet: false, touchedPrice: false, touchedQty: false, busy: false };
}

function drawDraft() {
  const box = $('#bcDraftBox');
  if (!box) return;
  const d = state.draft;
  $('#bcAdd')?.toggleAttribute('hidden', !!d);
  if (!d) { box.innerHTML = ''; return; }
  const sets = boosterSets();
  box.innerHTML = `<section class="card-box bc-draft" aria-label="${esc(t('booster.draftLabel'))}">
    <h3>${t('booster.draft')}</h3>
    <div class="row bc-photo"><button type="button" class="btn" id="bcCamBtn" ${d.busy ? 'disabled' : ''}>${t('booster.photo')}</button>
      <input type="file" id="bcCam" accept="image/*" hidden ${d.busy ? 'disabled' : ''}>
      <span class="muted small">${t('booster.orManual')}</span></div>
    <p class="small ${d.status.startsWith('!') ? 'warn' : 'muted'}" id="bcStatus" role="status">${esc(d.status.replace(/^!/, ''))}</p>
    <div class="chips bc-cands" id="bcCands">${d.cands.map(c => {
      const set = S.setMap.get(c.id) || { id: c.id, name: c.id, code: '' };
      return `<button type="button" class="chip bc-cand ${d.setId === c.id ? 'on' : ''}" aria-pressed="${d.setId === c.id}" data-cand="${esc(c.id)}">${setArt(set)}<span>${esc(set.name)}<small>${esc(srcName(c.src))}</small></span></button>`;
    }).join('')}</div>
    <label>${t('booster.set')} <select id="bcSet"><option value="">${t('common.pickSet')}</option>
      ${sets.map(s => `<option value="${esc(s.id)}" ${d.setId === s.id ? 'selected' : ''}>${esc(s.code ? s.code + ' · ' : '')}${esc(s.name)}</option>`).join('')}</select></label>
    <div class="row bc-inputs"><label>${t('booster.price')} <input id="bcPrice" inputmode="decimal" value="${esc(d.price)}"></label>
      <label>${t('booster.qty')} <input id="bcQty" inputmode="numeric" value="${d.qty}"></label></div>
    ${priceForHtml(d, 'id="bcPriceFor"')}
    ${d.priceNote ? `<p class="small muted">${esc(d.priceNote)}</p>` : ''}
    <p class="small bc-hint" id="bcHint"><span class="muted">${t('booster.priceHint')}</span> ${priceHtml(d)}</p>
    <div class="row end"><button type="button" class="btn" id="bcCancel">${t('common.cancel')}</button>
      <button type="button" class="btn primary" id="bcSave" ${d.setId ? '' : 'disabled'}>${t('common.add')}</button></div>
  </section>`;
  $('#bcCamBtn').onclick = () => openCamera(() => document.getElementById('bcCam'));
  $('#bcCam').onchange = e => { const file = e.target.files[0]; e.target.value = ''; if (file) onPhoto(file); };
  $('#bcCands').onclick = e => { const b = e.target.closest('[data-cand]'); if (b) pickSet(b.dataset.cand, true); };
  $('#bcSet').onchange = e => pickSet(e.target.value, true);
  $('#bcPrice').oninput = e => { d.price = e.target.value; d.touchedPrice = true; refreshHints(); };
  $('#bcQty').oninput = e => {
    d.qty = Math.min(99, Math.max(1, Math.floor(Number(e.target.value) || 1))); d.touchedQty = true;
    syncPriceFor($('#bcPriceFor'), d); refreshHints();
  };
  $('#bcPriceFor').onclick = e => {
    const b = e.target.closest('[data-for]');
    if (b) { d.priceFor = b.dataset.for; syncPriceFor($('#bcPriceFor'), d); refreshHints(); }
  };
  $('#bcCancel').onclick = () => {
    d.photo = null;
    state.run++; state.draft = null; drawDraft();
  };
  $('#bcSave').onclick = saveDraft;
}

function pickSet(setId, byUser) {
  const d = state.draft;
  if (!d) return;
  d.setId = setId;
  if (byUser) d.touchedSet = true;
  drawDraft();
}

function saveDraft() {
  const d = state.draft;
  if (!d?.setId || state.items.length >= MAX_BOOSTERS) return;
  const pick = d.cands.find(c => c.id === d.setId);
  state.items.push({ uid: uid(), id: d.setId, price: d.price, qty: d.qty, priceFor: d.priceFor, src: pick ? pick.src : 'manual' });
  if (d.photo) sendTraining(d.photo, { ...boosterLabels(d), outcome: 'added' });   // once, without a queue
  save();
  state.run++;
  state.draft = null;
  const panel = $('#purchasePanel');
  if (panel && state.ctx) drawBoosterComparison(panel, state.ctx);
}

function setStatus(text) {
  if (!state.draft) return;
  state.draft.status = text;
  const el = $('#bcStatus');
  if (el) { el.textContent = text.replace(/^!/, ''); el.className = `small ${text.startsWith('!') ? 'warn' : 'muted'}`; }
}

/** Photo → local candidates right away → Gemini refinement with network and a key. The photo is not saved. */
async function onPhoto(file) {
  const d = state.draft, run = ++state.run;
  if (!d) return;
  Object.assign(d, { busy: true, cands: [], priceNote: '', tagPrice: null, tagPacks: null, photo: null, status: t('booster.st.searching') });
  // The JPEG for the training set lives only in the draft's memory, until "Add" or "Cancel".
  shrink(file).then(p => { if (state.draft === d && state.run === run) d.photo = p; }).catch(() => {});
  drawDraft();
  const sets = boosterSets(), allowed = sets.length ? new Set(sets.map(s => s.id)) : null;
  let local = [];
  try {
    state.index = state.index?.sets?.length ? state.index : await loadBoosterIndex();
    local = await scanBoosterPhoto(file, state.index, { k: 5, allowed });
  } catch {
    local = [];
  }
  if (run !== state.run) return;
  const conf = localConfidence(local);
  d.cands = mergeBoosterCandidates(local, null);
  if (!d.touchedSet && d.cands[0]) d.setId = d.cands[0].id;
  const { geminiKey, model } = await settings();
  const useGemini = navigator.onLine && !!geminiKey;
  d.status = !local.length ? t('booster.st.localNone') : conf === 'high' ? t('booster.st.localSure') : t('booster.st.localUnsure');
  if (useGemini) d.status += ' ' + t('booster.st.gemini');
  else d.status += ' ' + (navigator.onLine ? t('booster.st.noKey') : t('booster.st.offline')) + ' ' + t('booster.st.manualPrice');
  d.busy = useGemini;
  drawDraft();
  if (!useGemini) return;
  try {
    const photo = await shrink(file, 1280);
    const reply = await recognizeBooster(photo, { key: geminiKey, model, sets, onStatus: m => { if (run === state.run) setStatus(m); } });
    if (run !== state.run || !state.draft) return;
    d.cands = mergeBoosterCandidates(local, reply.candidates);
    if (!d.touchedSet && d.cands[0]) d.setId = d.cands[0].id;
    // Bundle, ETB, box: Gemini counts the boosters in the package; the price from the tag is for the whole package.
    if (reply.packs > 1) {
      d.tagPacks = reply.packs;
      if (!d.touchedQty) { d.qty = reply.packs; d.priceFor = 'total'; }
    }
    if (reply.price) {
      const { value, currency } = reply.price;
      d.tagPrice = reply.price;
      if (!currency || currency === 'EUR') {
        // An empty field is always filled: "touched the field" without a value (erased, a second photo) must not get in the way.
        if (!d.touchedPrice || !String(d.price).trim()) d.price = String(value).replace('.', ',');
        d.priceNote = t('booster.tagPrice', { price: euro.format(value) });
      } else d.priceNote = t('booster.tagForeign', { price: `${num.format(value)} ${currency}` });
    }
    d.status = reply.candidates.length ? t('booster.st.geminiDone') : t('booster.st.geminiNone');
    if (!reply.price && !d.touchedPrice) d.priceNote = t('booster.tagNone');
  } catch (err) {
    if (run !== state.run || !state.draft) return;
    d.status = `!${err.message} ${t('booster.st.geminiFailed')}`;
  }
  d.busy = false;
  drawDraft();
}
