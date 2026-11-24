// Экран «Покупки → Бустеры»: список бустеров для сравнения (по фото или вручную) и оценка пользы.
// Список хранится в meta-ключе boosterCompare (без новой версии IndexedDB, в таблицу не уходит).
// Фото пака обрабатывается сразу и только в памяти: локальный индекс, затем, если есть сеть и ключ, Gemini.

import { S, getMeta, setMeta, esc } from './core.js';
import { settings, shrink } from './net.js';
import { SET_ART } from './set-art.js';
import { boosterContents, evaluateBooster, compareBoosters, isBoosterCandidate, purchasePrice,
  PACK_COMPOSITION_SOURCE, RATES_151_SOURCE } from './purchases.js';
import { loadBoosterIndex, scanBoosterPhoto, recognizeBooster, mergeBoosterCandidates, localConfidence } from './booster-scan.js';

export const COMPARE_KEY = 'boosterCompare';
export const MAX_BOOSTERS = 8;
const $ = s => document.querySelector(s);
const euro = new Intl.NumberFormat('ru', { style: 'currency', currency: 'EUR' });
const percent = new Intl.NumberFormat('ru', { style: 'percent', maximumFractionDigits: 1 });
const num = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
const SRC = { local: 'по фото', gemini: 'Gemini', both: 'фото и Gemini' };

const state = { items: [], loaded: false, draft: null, index: null, priceOf: () => 0, ctx: null, run: 0 };

/** Сохранённый список → безопасные строки; неизвестные поля и мусор отбрасываются. */
export function sanitizeCompare(value) {
  const rows = Array.isArray(value?.items) ? value.items : [];
  return rows.filter(row => row && typeof row.id === 'string' && row.id).slice(0, MAX_BOOSTERS).map((row, i) => ({
    uid: typeof row.uid === 'string' && row.uid ? row.uid : `b${i}`,
    id: row.id,
    price: typeof row.price === 'string' ? row.price.slice(0, 12) : row.price != null ? String(row.price) : '',
    qty: Math.min(99, Math.max(1, Math.floor(Number(row.qty) || 1))),
    src: ['manual', 'local', 'gemini', 'both'].includes(row.src) ? row.src : 'manual',
  }));
}

export async function loadBoosterCompare() {
  if (state.loaded) return;
  try { state.items = sanitizeCompare(await getMeta(COMPARE_KEY, null)); } catch { state.items = []; }
  state.loaded = true;
}

function save() {
  setMeta(COMPARE_KEY, { v: 1, items: state.items.map(({ uid, id, price, qty, src }) => ({ uid, id, price, qty, src })) }).catch(() => {});
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** Из карточки сета: добавить сет в сравнение, если его там нет. */
export function addBoosterSet(setId) {
  if (!setId || state.items.some(item => item.id === setId) || state.items.length >= MAX_BOOSTERS) return;
  state.items.push({ uid: uid(), id: setId, price: '', qty: 1, src: 'manual' });
  save();
}

const boosterSets = () => S.sets.filter(isBoosterCandidate);

function setArt(set) {
  const cover = SET_ART[set.id];
  return `<span class="set-art bc-art"><span class="set-art-code">${esc(set.code || set.id)}</span>${cover
    ? `<img class="set-cover" src="${esc(cover)}" loading="lazy" alt="" onload="this.parentElement.classList.add('loaded')" onerror="this.remove()">` : ''}</span>`;
}

// Цена пака — то, что просят в магазине: с ценника на фото (читает Gemini при сети) или вручную.
// Рыночная цена (лист Packs, приходит синхронизацией) — только ориентир рядом, в поле не подставляется.
const usd = new Intl.NumberFormat('ru', { style: 'currency', currency: 'USD' });

export function marketRef(setId, usdEur = 0.92) {
  const p = S.packs.get(setId);
  if (!p) return null;
  const eur = Number(p.cm_trend) || null, dollars = Number(p.tcg_market) || null;
  if (!eur && !dollars) return null;
  return { eur, usd: dollars, ref: eur || dollars * usdEur, approx: !eur, at: p.prices_at || '' };
}

/** «дороже рынка на 31%» / «дешевле рынка на 12%» / «по рынку» (±5%). */
export function overpayLabel(price, ref) {
  if (!(price > 0) || !(ref > 0)) return '';
  const d = price / ref - 1;
  if (Math.abs(d) < 0.05) return 'по рынку';
  return d > 0 ? `дороже рынка на ${Math.round(d * 100)}%` : `дешевле рынка на ${Math.round(-d * 100)}%`;
}

function marketHtml(setId, price) {
  const m = setId && marketRef(setId, state.ctx?.usdEur);
  if (!m) return setId ? '<span class="muted">Рыночной цены пака нет — сравнить цену магазина не с чем.</span>' : '';
  const parts = [m.eur ? `Cardmarket ${euro.format(m.eur)}` : '', m.usd ? `TCGplayer ${usd.format(m.usd)}` : ''].filter(Boolean);
  const verdict = overpayLabel(price, m.ref);
  return `<span class="muted">Рынок: ${esc(parts.join(' · '))}${m.at ? `, на ${esc(m.at)}` : ''}.</span>${verdict
    ? ` <b class="${/дороже/.test(verdict) ? 'warn' : ''}">В магазине ${esc(verdict)}${m.approx ? ' (по TCGplayer)' : ''}.</b>` : ''}`;
}

function hintHtml(setId, price) {
  return `<span class="muted">Цена пака — с ценника на фото (её читает Gemini, когда есть сеть) или вручную.</span> ${marketHtml(setId, price)}`;
}

function evaluate(item) {
  const set = S.setMap.get(item.id);
  if (!set) return null;
  const contents = boosterContents(set, S.setMap, S.catalog);
  return evaluateBooster(contents.set, contents.cards, S.dexQty, { owned: S.owned, price: card => state.priceOf(card) });
}

function speciesNames(ids) {
  const names = new Map(S.dex.map(([id, name]) => [Number(id), name]));
  return [...ids].sort((a, b) => a - b).map(id => names.get(id) || '#' + id).join(', ');
}

function chanceLabel(chance) {
  if (chance > 0 && chance < 0.001) return '<0,1%';
  if (chance < 1 && chance > 0.999) return '>99,9%';
  return percent.format(chance);
}

// ---------- Отрисовка ----------

export function drawBoosterComparison(panel, { priceOf }) {
  state.ctx = { priceOf };
  state.priceOf = card => priceOf(card).eur || 0;
  if (!state.items.length && !state.draft) state.draft = newDraft();
  panel.innerHTML = `<div id="bcSummary" aria-live="polite"></div>
    <div class="purchase-packs" id="bcItems">${state.items.map(itemHtml).join('')}</div>
    <div id="bcDraftBox"></div>
    <button class="btn primary" id="bcAdd" ${state.items.length >= MAX_BOOSTERS ? 'disabled' : ''}>+ Добавить бустер для сравнения</button>
    <details class="card-box small bc-help"><summary>Как считаются шансы и польза</summary>
      <p>Для стандартного пака учитываем 4 слота common и 3 uncommon. Внутри категории берём карты равновероятно без повторов, между категориями считаем выбор независимым. Три фольгированных слота за пределами этой оценки.</p>
      <p>Для 151 отдельно умножаем измеренную частоту каждой редкости на долю подходящих карт этой редкости. Тренеры входят в общее число карт категории.</p>
      <p>Средние за пак — по этим же слотам: карты с новым для living dex видом, недостающие карты сета и стоимость карт по ценам каталога (без цены — ноль, поэтому «не меньше»). Лучший вариант — больше новых видов на евро.</p>
      <p>Сет по фото определяется на устройстве по цвету, верхней и нижней части пака и логотипу сета; с сетью и ключом ответ уточняет Gemini. Фото нигде не сохраняется.</p>
      <a href="${PACK_COMPOSITION_SOURCE}" target="_blank" rel="noopener">Состав пака · Pokémon Support</a><br>
      <a href="${RATES_151_SOURCE}" target="_blank" rel="noopener">Замеры 151 · TCGplayer</a>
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
    <div class="bc-head">${setArt(set)}<div><b>${esc(set.name)}</b><div class="muted small">${esc(set.code || set.id)}${item.src !== 'manual' ? ` · ${esc(SRC[item.src] || '')}` : ''}</div></div>
      <button class="icon-btn bc-rm" data-remove="${esc(item.uid)}" aria-label="Убрать ${esc(set.name)} из сравнения">×</button></div>
    <div class="row bc-inputs"><label>Цена пака, € <input data-price="${esc(item.uid)}" inputmode="decimal" value="${esc(item.price)}" aria-label="Цена пака ${esc(set.name)}, евро"></label>
      <label>Паков <input data-qty="${esc(item.uid)}" inputmode="numeric" value="${item.qty}" aria-label="Количество паков ${esc(set.name)}"></label></div>
    <p class="small bc-hint" data-hint="${esc(item.uid)}">${marketHtml(item.id, purchasePrice(item.price))}</p>
    <div data-result="${esc(item.uid)}"></div>
  </section>`;
}

function onItemInput(e) {
  const t = e.target, key = t.dataset.price || t.dataset.qty;
  const item = state.items.find(row => row.uid === key);
  if (!item) return;
  if (t.dataset.price) { item.price = t.value; refreshHints(); }
  else item.qty = Math.min(99, Math.max(1, Math.floor(Number(t.value) || 1)));
  save();
  refreshBoosterResults();
}

function onItemClick(e) {
  const rm = e.target.closest('[data-remove]');
  if (rm) {
    state.items = state.items.filter(item => item.uid !== rm.dataset.remove);
    save();
    rm.closest('[data-item]').remove();
    $('#bcAdd')?.removeAttribute('disabled');
    refreshBoosterResults();
    return;
  }
}

function refreshHints() {
  for (const item of state.items) {
    const el = document.querySelector(`[data-hint="${CSS.escape(item.uid)}"]`);
    if (el) el.innerHTML = marketHtml(item.id, purchasePrice(item.price));
  }
  const draftHint = $('#bcHint');
  if (draftHint && state.draft) draftHint.innerHTML = hintHtml(state.draft.setId, purchasePrice(state.draft.price));
}

/** Пересчёт после правки цены, синхронизации или изменения коллекции; поля ввода не перерисовываются. */
export function refreshBoosterResults() {
  const summary = $('#bcSummary');
  if (!summary) return;
  const rows = state.items.map(item => ({ key: item.uid, item, set: S.setMap.get(item.id), result: evaluate(item), price: purchasePrice(item.price), qty: item.qty }));
  const cmp = compareBoosters(rows);
  for (const row of cmp.rows) {
    const target = document.querySelector(`[data-result="${CSS.escape(row.key)}"]`);
    if (target) target.innerHTML = resultHtml(row);
    target?.closest('[data-item]')?.classList.toggle('bc-best', row.best);
  }
  summary.innerHTML = summaryHtml(cmp);
}

function resultHtml(row) {
  const { result, item } = row;
  if (!row.set) return '<p class="warn small">Сета нет в каталоге. Синхронизируй каталог.</p>';
  if (!result) return '';
  const count = result.species.size, basic = result.basicSpecies.size, canSkip = result.complete && !count;
  let headline = `${count} новых видов в сете · ${basic} на common/uncommon`;
  if (canSkip) headline = 'Можно пропустить для living dex';
  else if (count && !basic && result.complete) headline = `${count} новых видов · только на картах другой редкости`;
  const e = row.expected;
  return `<p><strong>${headline}</strong>${row.best ? ' <span class="bc-badge">Лучший</span>' : ''}</p>
    ${result.basicChance === null
      ? (canSkip ? '' : `<p class="muted small">${result.complete ? 'По каталогу. Для этого сета нет модели слотов, средних за пак нет.' : 'Каталог сета неполный. Шанс пока неизвестен.'}</p>`)
      : `<p>≈ ${esc(chanceLabel(result.basicChance))} <span class="muted small">шанс нового вида в 7 слотах common/uncommon</span></p>`}
    ${e ? `<p class="small">За пак в среднем: ${esc(num.format(e.species))} карт с новым видом · ${esc(num.format(e.setCards))} недостающих карт сета · стоимость не меньше ${esc(euro.format(e.value))}</p>` : ''}
    ${result.basicChance > 0 && row.price !== null
      ? `<p class="small">≈ ${esc(euro.format(row.price / result.basicChance))} до первого пака с новым видом в этих слотах</p>` : ''}
    ${item.price.trim() && row.price === null ? '<p class="warn small">Укажи цену в евро, например 6,50.</p>' : ''}
    ${result.measured.length ? `<details class="small"><summary>Замеры по редким категориям</summary>
      <ul>${result.measured.map(m => `<li>${esc(m.rarity)} · ${m.wanted}/${m.total} карт · ≈ ${esc(chanceLabel(m.chance))}</li>`).join('')}</ul>
      <a href="${RATES_151_SOURCE}" target="_blank" rel="noopener">TCGplayer · 151</a></details>` : ''}
    ${count ? `<details class="small"><summary>Какие виды</summary><p>${esc(speciesNames(result.species))}</p></details>` : ''}`;
}

function marketCell(row) {
  const m = marketRef(row.item.id, state.ctx?.usdEur);
  if (!m) return '—';
  if (!(row.price > 0)) return `рынок ${euro.format(m.ref)}`;
  const d = Math.round((row.price / m.ref - 1) * 100);
  return Math.abs(d) < 5 ? 'по рынку' : `${d > 0 ? '+' : '−'}${Math.abs(d)}%`;
}

function summaryHtml(cmp) {
  if (cmp.rows.length < 2) return cmp.rows.length ? '<p class="muted small">Добавь ещё бустер, чтобы сравнить пользу.</p>' : '';
  const best = cmp.rows.find(row => row.best);
  const fmt = v => v === null || v === undefined ? '—' : num.format(v);
  const total = cmp.rows.reduce((acc, row) => ({ price: acc.price + (row.total || 0), species: acc.species + (row.totalSpecies || 0), priced: acc.priced && row.total !== null }), { price: 0, species: 0, priced: true });
  return `<section class="card-box bc-summary"><h3>Сравнение</h3>
    <div class="bc-table-wrap"><table class="bc-table"><thead><tr><th>Бустер</th><th>Видов за пак</th><th>Карт сета за пак</th><th>Стоимость за пак, ≥</th><th>Видов на 10 €</th><th>Цена к рынку</th></tr></thead><tbody>
    ${cmp.rows.map(row => `<tr class="${row.best ? 'bc-best' : ''}"><th scope="row">${esc(row.set?.code || row.set?.name || row.item.id)}${row.qty > 1 ? ` ×${row.qty}` : ''}${row.best ? ' <span class="bc-badge">Лучший</span>' : ''}</th>
      <td>${fmt(row.expected?.species)}</td><td>${fmt(row.expected?.setCards)}</td><td>${row.expected ? esc(euro.format(row.expected.value)) : '—'}</td>
      <td>${row.perEuro ? fmt(row.perEuro.species * 10) : '—'}</td><td>${esc(marketCell(row))}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="small">${best ? `Лучший для living dex: <b>${esc(best.set?.name || best.item.id)}</b>${cmp.basis === 'price' ? ' — больше новых видов на евро.' : ' — больше новых видов за пак. Укажи цены, чтобы сравнить пользу на евро.'}`
      : cmp.basis ? 'Ни один пак не даёт новых видов в подтверждённых слотах.' : 'Для выбранных сетов нет модели слотов — сравни списки видов в карточках.'}</p>
    ${total.priced && total.price > 0 ? `<p class="small muted">Всё вместе: ${esc(euro.format(total.price))} · ≈ ${esc(num.format(total.species))} карт с новым видом.</p>` : ''}
  </section>`;
}

// ---------- Добавление: фото или вручную ----------

function newDraft() {
  return { setId: '', price: '', qty: 1, cands: [], status: '', priceNote: '', touchedSet: false, touchedPrice: false, busy: false };
}

function drawDraft() {
  const box = $('#bcDraftBox');
  if (!box) return;
  const d = state.draft;
  $('#bcAdd')?.toggleAttribute('hidden', !!d);
  if (!d) { box.innerHTML = ''; return; }
  const sets = boosterSets();
  box.innerHTML = `<section class="card-box bc-draft" aria-label="Новый бустер для сравнения">
    <h3>Новый бустер</h3>
    <div class="row bc-photo"><label class="btn ${d.busy ? 'disabled' : ''}">Фото пака
      <input type="file" id="bcCam" accept="image/*" capture="environment" hidden ${d.busy ? 'disabled' : ''}></label>
      <span class="muted small">или выбери сет вручную</span></div>
    <p class="small ${d.status.startsWith('!') ? 'warn' : 'muted'}" id="bcStatus" role="status">${esc(d.status.replace(/^!/, ''))}</p>
    <div class="chips bc-cands" id="bcCands">${d.cands.map(c => {
      const set = S.setMap.get(c.id) || { id: c.id, name: c.id, code: '' };
      return `<button type="button" class="chip bc-cand ${d.setId === c.id ? 'on' : ''}" aria-pressed="${d.setId === c.id}" data-cand="${esc(c.id)}">${setArt(set)}<span>${esc(set.name)}<small>${esc(SRC[c.src] || '')}</small></span></button>`;
    }).join('')}</div>
    <label>Сет <select id="bcSet"><option value="">Выбрать сет</option>
      ${sets.map(s => `<option value="${esc(s.id)}" ${d.setId === s.id ? 'selected' : ''}>${esc(s.code ? s.code + ' · ' : '')}${esc(s.name)}</option>`).join('')}</select></label>
    <div class="row bc-inputs"><label>Цена пака, € <input id="bcPrice" inputmode="decimal" value="${esc(d.price)}"></label>
      <label>Паков <input id="bcQty" inputmode="numeric" value="${d.qty}"></label></div>
    ${d.priceNote ? `<p class="small muted">${esc(d.priceNote)}</p>` : ''}
    <p class="small bc-hint" id="bcHint">${hintHtml(d.setId, purchasePrice(d.price))}</p>
    <div class="row end"><button type="button" class="btn" id="bcCancel">Отмена</button>
      <button type="button" class="btn primary" id="bcSave" ${d.setId ? '' : 'disabled'}>Добавить</button></div>
  </section>`;
  $('#bcCam').onchange = e => { const file = e.target.files[0]; e.target.value = ''; if (file) onPhoto(file); };
  $('#bcCands').onclick = e => { const b = e.target.closest('[data-cand]'); if (b) pickSet(b.dataset.cand, true); };
  $('#bcSet').onchange = e => pickSet(e.target.value, true);
  $('#bcPrice').oninput = e => { d.price = e.target.value; d.touchedPrice = true; refreshHints(); };
  $('#bcQty').oninput = e => { d.qty = Math.min(99, Math.max(1, Math.floor(Number(e.target.value) || 1))); };
  $('#bcCancel').onclick = () => { state.run++; state.draft = null; drawDraft(); };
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
  state.items.push({ uid: uid(), id: d.setId, price: d.price, qty: d.qty, src: pick ? pick.src : 'manual' });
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

/** Фото → локальные кандидаты сразу → уточнение Gemini, если есть сеть и ключ. Фото не сохраняется. */
async function onPhoto(file) {
  const d = state.draft, run = ++state.run;
  if (!d) return;
  Object.assign(d, { busy: true, cands: [], priceNote: '', status: 'Ищу сет по фото на устройстве…' });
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
  d.status = !local.length ? 'Локально сет не определился.' : conf === 'high' ? 'Сет определён по фото.' : 'По фото есть похожие сеты — проверь выбор.';
  if (useGemini) d.status += ' Уточняю через Gemini…';
  else d.status += (navigator.onLine ? ' Ключа Gemini нет — только локальное определение.' : ' Без сети — только локальное определение.') + ' Цену с ценника введи вручную.';
  d.busy = useGemini;
  drawDraft();
  if (!useGemini) return;
  try {
    const photo = await shrink(file, 1280);
    const reply = await recognizeBooster(photo, { key: geminiKey, model, sets, onStatus: m => { if (run === state.run) setStatus(m); } });
    if (run !== state.run || !state.draft) return;
    d.cands = mergeBoosterCandidates(local, reply.candidates);
    if (!d.touchedSet && d.cands[0]) d.setId = d.cands[0].id;
    if (reply.price) {
      const { value, currency } = reply.price;
      if (!currency || currency === 'EUR') {
        if (!d.touchedPrice) d.price = String(value).replace('.', ',');
        d.priceNote = `Цена с ценника: ${euro.format(value)}. Поле можно исправить.`;
      } else d.priceNote = `На ценнике ${num.format(value)} ${currency}. Введи цену в евро.`;
    }
    d.status = reply.candidates.length ? 'Gemini уточнил сет.' : 'Gemini не узнал сет. Показан локальный результат.';
    if (!reply.price && !d.touchedPrice) d.priceNote = 'Ценник на фото не найден — введи цену вручную.';
  } catch (err) {
    if (run !== state.run || !state.draft) return;
    d.status = `!${err.message} Фото не сохранено. Показан локальный результат.`;
  }
  d.busy = false;
  drawDraft();
}
