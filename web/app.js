import { SET_ART } from './set-art.js';
import { boosterContents, evaluateBooster, evaluateLot, isBoosterCandidate, purchasePrice, PACK_COMPOSITION_SOURCE, RATES_151_SOURCE } from './purchases.js';
import {
  S, idb, getMeta, setMeta, loadAll, addCards, removeOne, setBinder, search, setCards_, parseLine, resolveItem,
  localItem, mergeReview, validBox, setLabel, dexList, money, pad4, pct, esc, setWish, toggleWish,
} from './core.js';
import { sync, settings, stageSharedSettings, priceHistory, shrink, recognize, DEFAULT_SYNC_URL, DEFAULT_MODEL } from './net.js';
import { initGuide, openGuide, decorateCard } from './guide.js';
import { loadIndex, nearest, photoSource, hashesForQuad, matchDetections } from './phash.js';
import { detectCards, photoPixels, quadFromBox } from './detect.js';

const $ = s => document.querySelector(s);
const GENS = ['', 'Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Paldea'];
const UI = { tab: 'home', scanMode: 'lookup', q: '', dexF: { mode: 'all', gen: 0, q: '' }, setsF: { q: '', started: false },
  activityFilter: 'actions', activityLimit: 50, activityOpen: new Set(), openSet: null, review: null, bulkText: '', collSort: 'value', wishSort: 'price' };
const purchase = { open: false, mode: 'packs', packs: Array.from({ length: 3 }, () => ({ id: '', price: '' })),
  lotText: '', lotPrice: '', lotItems: null };

// ---------- Цены ----------

const USD_EUR = 0.92; // для карт без цены Cardmarket — грубый пересчёт TCGplayer

/** Цена одной карты в евро: Cardmarket trend (для reverse — reverse trend), иначе avg30, иначе TCGplayer × курс. */
function priceOf(card, variant = 'normal') {
  if (!card) return { eur: 0, src: '' };
  if (variant === 'reverse' && Number(card.cm_rev_trend)) return { eur: Number(card.cm_rev_trend), src: 'CM rev' };
  if (Number(card.cm_trend)) return { eur: Number(card.cm_trend), src: 'CM' };
  if (Number(card.cm_avg30)) return { eur: Number(card.cm_avg30), src: 'CM avg30' };
  const usd = variant === 'reverse' && Number(card.tcg_rev_market) ? Number(card.tcg_rev_market) : Number(card.tcg_market);
  if (usd) return { eur: usd * USD_EUR, src: 'TCG≈' };
  return { eur: 0, src: '' };
}

function collectionValue() {
  let total = 0, priced = 0, unpriced = 0;
  S.cards.forEach(r => {
    if (!(r.qty > 0)) return;
    const p = priceOf(S.byId.get(r.card_id), r.variant);
    if (p.eur) { total += p.eur * r.qty; priced += r.qty; } else unpriced += r.qty;
  });
  return { total, priced, unpriced };
}

// ---------- Общие куски ----------

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2400);
}

let dialogRevision = 0;
function openDlg(html, card = false) { dialogRevision++; $('#dlg').dataset.card = String(card); $('#dlgBody').innerHTML = html; if (!$('#dlg').open) $('#dlg').showModal(); }
function closeDlg() { $('#dlg').close(); }
window.closeDlg = closeDlg;
$('#dlg').addEventListener('click', e => { if (e.target.id === 'dlg' && $('#dlg').dataset.card !== 'true') closeDlg(); });

$('#dlg').addEventListener('cancel', e => { if ($('#dlg').dataset.card === 'true') e.preventDefault(); });

function tile(c, i) {
  const q = S.owned.get(c.id) || 0;
  const p = priceOf(c);
  return `<div class="tile ${q ? 'owned' : 'missing'}" data-i="${i}">
    <img loading="lazy" src="${esc(c.image)}" alt="">
    <div class="t">${esc(c.name)}</div>
    <div class="s">${esc(setLabel(c))}</div>
    <div class="tile-price">${p.eur ? (p.src === 'TCG≈' ? '≈ ' : '') + money(p.eur) : 'Нет цены'}</div></div>`;
}
function bindTiles(root, list) {
  root.querySelectorAll('.tile').forEach(t => t.onclick = () => cardDlg(list[Number(t.dataset.i)]));
}

function setRow(s, n) {
  const cover = SET_ART[s.id];
  return `<div class="setrow" data-set="${esc(s.id)}"><span class="set-art"><span class="set-art-code">${esc(s.code || s.id)}</span>${cover ? `<img class="set-cover" src="${esc(cover)}" loading="lazy" alt="" onload="this.parentElement.classList.add('loaded')" onerror="this.remove()">` : ''}</span><div><div class="nm">${esc(s.name)}</div>
    <div class="meta">${esc(s.series)}, ${esc(s.code || s.id)}, ${esc(s.release)}</div>
    <div class="bar" style="margin-top:6px"><i style="width:${pct(n, s.printed)}%"></i></div></div>
    <div class="pct">${n}/${s.printed}<br><span class="muted">${pct(n, s.printed)}%</span></div></div>`;
}
function bindSetRows() { document.querySelectorAll('.setrow').forEach(r => r.onclick = () => openSet(r.dataset.set)); }

function ownedBySet() {
  const m = new Map();
  for (const id of S.owned.keys()) {
    const c = S.byId.get(id);
    if (c) m.set(c.set_id, (m.get(c.set_id) || 0) + 1);
  }
  return m;
}

// ---------- Навигация ----------

document.querySelectorAll('nav button').forEach(b => b.onclick = () => go(b.dataset.tab));
$('#gear').onclick = settingsDlg;
$('#guideBtn').onclick = () => openGuide();
$('#syncBtn').onclick = () => runSync(true);

function go(tab) {
  UI.tab = tab;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  render(); window.scrollTo(0, 0);
}
function render() {
  if (!S.catalog.length && !['scan','activity'].includes(UI.tab)) return renderEmpty();
  ({ home: rHome, scan: rScan, dex: rDex, sets: rSets, wish: rWish, activity: rActivity })[UI.tab]();
}
function renderEmpty() {
  $('#view').innerHTML = `<div class="card-box"><b>База карт ещё не загружена</b>
    <div class="muted" style="margin:6px 0 12px">Нужна сеть один раз: приложение скачает каталог из Google-таблицы и дальше работает офлайн.
    Если таблица только что настроена, каталог в ней наполняется фоном — минут 10–20.</div>
    <div class="row"><button class="btn primary" id="firstSync">Синхронизировать</button>
    <button class="btn" onclick="document.querySelector('#gear').click()">Настройки</button></div></div>`;
  $('#firstSync').onclick = () => runSync(true);
}

const unsent = () => S.cards.filter(c => c.dirty).length + S.wishlist.filter(w => w.dirty).length;

async function header() {
  const own = S.dex.filter(d => S.dexQty.get(d[0])).length;
  const dirty = unsent();
  $('#hdr').textContent = `${own}/${S.dex.length || 1025}`;
  const flags = [];
  if (!navigator.onLine) flags.push('офлайн');
  if (dirty) flags.push(`↑${dirty}`);
  $('#syncState').textContent = flags.join(', ');
}

// ---------- Коллекция ----------

function rHome() {
  const v = collectionValue();
  const own = S.dex.filter(d => S.dexQty.get(d[0])).length;
  const totalCards = S.cards.reduce((a, r) => a + (r.qty > 0 ? r.qty : 0), 0);
  let gens = '';
  for (let g = 1; g <= 9; g++) {
    const list = S.dex.filter(d => d[2] === g), have = list.filter(d => S.dexQty.get(d[0])).length;
    gens += `<div class="stat-row"><span>Gen ${g}</span><div class="bar"><i style="width:${pct(have, list.length)}%"></i></div>
      <span class="n">${have}/${list.length}</span></div>`;
  }
  const sp = ownedBySet();
  const started = S.sets.filter(s => sp.get(s.id)).sort((a, b) => sp.get(b.id) / b.printed - sp.get(a.id) / a.printed);

  const rows = S.cards.filter(r => r.qty > 0).map(r => ({ r, c: S.byId.get(r.card_id), p: priceOf(S.byId.get(r.card_id), r.variant) }));
  if (UI.collSort === 'value') rows.sort((a, b) => b.p.eur * b.r.qty - a.p.eur * a.r.qty);
  else rows.sort((a, b) => Number(b.r.added_at) - Number(a.r.added_at));

  $('#view').innerHTML = `
    <section class="collection-summary">
      <div><h2>Моя коллекция</h2><div class="collection-count">${totalCards} карт${v.unpriced ? `, без цены ${v.unpriced}` : ''}</div></div>
      <div class="value"><div class="big">${money(v.total) || '0.00 €'}</div><div class="muted small">Оценка по CM / TCGplayer ≈</div></div>
    </section>
    <form id="homeSearch" class="row catalog-search"><input type="search" id="homeQuery" aria-label="Поиск карты" placeholder="Код и номер, например PBL 12" value="${esc(UI.q)}" required><button class="btn primary">Найти</button></form>
    <details class="dex-summary"><summary>Living dex <span>${own} из ${S.dex.length} видов</span></summary>
      <div class="bar" style="margin:8px 0"><i style="width:${pct(own, S.dex.length)}%"></i></div>
      ${gens}
      <div class="row" style="margin-top:10px"><select id="mGen" aria-label="Поколение"><option value="0">Все поколения</option>
        ${GENS.slice(1).map((n, i) => `<option value="${i + 1}">Gen ${i + 1}, ${n}</option>`).join('')}</select>
        <button class="btn" id="mCopy">Скопировать недостающие</button></div>
    </details>
    ${started.length ? `<h2>Сеты в работе</h2><div class="card-box">${started.slice(0, 8).map(s => setRow(s, sp.get(s.id))).join('')}</div>` : ''}
    <h2>Мои карты</h2>
    <div class="chips">${[['value', 'Дороже'], ['new', 'Новые']].map(([k, t]) =>
      `<button class="chip ${UI.collSort === k ? 'on' : ''}" data-sort="${k}">${t}</button>`).join('')}</div>
    <div class="card-box list">${rows.length ? rows.slice(0, 300).map(({ r, c, p }, i) => `
      <div class="li" data-i="${i}"><img loading="lazy" src="${esc(r.image || (c && c.image))}" alt="">
        <div><b>${esc(r.name)}</b><div class="muted">${esc(c ? setLabel(c) : r.set_name + ' ' + r.number)}, ${esc(r.variant)}${r.in_binder ? ', Б' : ''}</div></div>
        <div class="num">${r.qty > 1 ? r.qty + '× ' : ''}${money(p.eur) || '—'}</div></div>`).join('')
      : '<div class="empty">Пока пусто. Вкладка «Скан» — сфотографировать или ввести код и номер.</div>'}</div>`;
  $('#homeQuery').oninput = e => { UI.q = e.target.value; };
  $('#homeSearch').onsubmit = e => {
    e.preventDefault(); UI.q = $('#homeQuery').value.trim(); UI.scanMode = 'lookup'; go('scan');
  };
  $('#mCopy').onclick = () => {
    const g = Number($('#mGen').value);
    const miss = S.dex.filter(d => !S.dexQty.get(d[0]) && (!g || d[2] === g)).map(d => `#${pad4(d[0])} ${d[1]}`);
    copy(miss.join('\n'), `Скопировано: ${miss.length} видов`);
  };
  document.querySelectorAll('[data-sort]').forEach(b => b.onclick = () => { UI.collSort = b.dataset.sort; rHome(); });
  document.querySelectorAll('.li').forEach(el => el.onclick = () => {
    const { c, r } = rows[Number(el.dataset.i)];
    if (c) cardDlg(c); else toast(`${r.name}: нет в каталоге`);
  });
  bindSetRows();
}

function copy(text, msg) {
  navigator.clipboard.writeText(text).then(() => toast(msg), () =>
    openDlg(`<h3>Список</h3><textarea style="height:50vh">${esc(text)}</textarea>
      <div class="row end"><button class="btn" onclick="closeDlg()">Закрыть</button></div>`));
}

// ---------- Скан: код+номер, фото, список ----------

async function rScan() {
  const chips = `<h2 class="page-title">Добавить карту</h2><div class="chips" style="margin-top:0">${[['lookup', 'Код и номер'], ['photo', 'Фото'], ['bulk', 'Списком']]
    .map(([k, t]) => `<button class="chip ${UI.scanMode === k ? 'on' : ''}" data-mode="${k}">${t}</button>`).join('')}</div>`;
  if (UI.scanMode === 'photo') await rPhoto(chips);
  else if (UI.scanMode === 'bulk') rBulk(chips);
  else rLookup(chips);
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { UI.scanMode = b.dataset.mode; UI.review = null; rScan(); });
}

function rLookup(chips) {
  $('#view').innerHTML = chips + `
    <form id="sf" class="row"><input type="search" id="sq" placeholder="PBL 12, 25, pikachu" value="${esc(UI.q)}"
      autocomplete="off" autocapitalize="characters" enterkeyhint="search"><button class="btn primary">Найти</button></form>
    <div class="muted small" style="margin:6px 0 10px">Работает без сети. Код сета и номер — внизу карты слева; число — все карты вида.</div>
    <div id="sres"></div>`;
  const run = () => {
    UI.q = $('#sq').value;
    const res = search(UI.q);
    $('#sres').innerHTML = !UI.q.trim() ? '' : res.length
      ? (res.length === 1 ? '' : `<div class="muted" style="margin-bottom:8px">Найдено: ${res.length}</div>`) + `<div class="grid">${res.map(tile).join('')}</div>`
      : '<div class="empty">Ничего не нашлось. Проверь код сета (Сеты → поиск).</div>';
    bindTiles($('#sres'), res);
    // Диалог открывается только нажатием на результат, никогда при вводе или синхронизации.
  };
  $('#sq').oninput = run;
  $('#sf').onsubmit = e => { e.preventDefault(); run(); };
  if (UI.q) run(); else $('#sq').focus();
}

async function rPhoto(chips) {
  const { geminiKey } = await settings();
  const online = navigator.onLine;
  // Локальный разбор работает всегда; Gemini — только при сети и ключе. Фото живёт только в памяти.
  const note = !online ? 'Нет сети — карты распознаются на телефоне по картинке. Фото нигде не сохраняется и не ждёт сети.'
    : !geminiKey ? 'Карты распознаются на телефоне по картинке. С ключом Gemini (в настройках) результат ещё и сверяется по тексту.'
      : 'Одна карта или страница биндера (до 9). Результат с телефона появляется сразу, Gemini уточняет его. Фото нигде не сохраняется.';
  $('#view').innerHTML = chips + `
    <label class="btn primary big-btn">Сфотографировать карты
      <input type="file" id="cam" accept="image/*" capture="environment" hidden></label>
    <div class="muted small" style="margin:8px 0 12px">${note}</div>
    <div id="review"></div>`;
  loadIndex().catch(() => {}); // прогрев: индекс картинок нужен сразу после снимка
  $('#cam').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const camera = e.target, review = $('#review');
    camera.disabled = true;
    review.innerHTML = '<div class="spinner" role="status">Ищу карты на фото…</div>';
    let photo;
    try { photo = await shrink(file); }
    catch (err) { if (review.isConnected) review.innerHTML = `<div class="notice">${esc(err.message)} Фото не сохранено.</div>`; return; }
    finally { camera.disabled = false; camera.value = ''; }
    const { geminiKey: key } = await settings();
    const scan = { items: [], hidden: [], status: '', pending: false };
    UI.review = scan;
    // Запрос к Gemini уходит одновременно с локальным разбором.
    const remote = navigator.onLine && key ? recognize(photo, m => { scan.remoteStatus = m; showReviewStatus(scan); }) : null;
    scan.pending = !!remote;
    remote?.catch(() => {});
    const t0 = performance.now();
    let src = null, local = 'нет разбора';
    try {
      const [index, px] = await Promise.all([loadIndex(), photoPixels(photo)]);
      src = { index, ...photoSource(px.gray, px.w, px.h) };
      const found = matchDetections(index, src, detectCards(px.img));
      const items = found.map((f, n) => localItem(f.visual, f.box2d, n));
      // Достроенные ячейки сетки без совпадения — скорее пустой карман: не показываем.
      scan.items = items.filter(it => it.card);
      scan.hidden = items.filter((it, n) => !it.card && !found[n].inferred);
      local = `на телефоне: ${scan.items.length} за ${((performance.now() - t0) / 1000).toFixed(1).replace('.', ',')} с`;
    } catch (err) {
      local = 'на телефоне не распознано' + (err?.message ? ` (${err.message})` : '');
    }
    if (UI.review !== scan) return;
    scan.local = local;
    scan.status = remote ? 'Gemini уточняет…' : !navigator.onLine ? 'без сети — только по картинке' : !key ? 'без ключа Gemini — только по картинке' : '';
    drawReview();
    if (!remote) return;
    let rows;
    try { rows = await remote; }
    catch (err) {
      if (UI.review === scan) { scan.pending = false; scan.status = `Gemini: ${err.message} Показан разбор на телефоне.`; drawReview(); }
      return;
    }
    if (UI.review !== scan) return;
    // Сверка рамок Gemini с картинками каталога: пиксели те же, что у локального разбора (только в памяти).
    const visualOf = r => {
      if (!src || !validBox(r.box_2d)) return null;
      const hs = hashesForQuad(src, quadFromBox(r.box_2d.map(Number), src.w, src.h));
      return hs.length ? nearest(src.index, hs) : null;
    };
    scan.items = mergeReview(scan.items, scan.hidden, rows, visualOf);
    scan.hidden = [];
    scan.pending = false;
    scan.status = `Gemini: ${rows.length ? 'сверено' : 'карт не нашёл'}`;
    src = null; photo = null;
    drawReview();
  };
  if (UI.review) drawReview();
}

/** Строка состояния разбора без перерисовки списка: не сбивает открытый выбор в строках. */
function showReviewStatus(r) {
  const el = $('#rvStatus');
  if (el && UI.review === r) el.textContent = reviewStatus(r);
}
const reviewStatus = r => [r.local ? r.local[0].toUpperCase() + r.local.slice(1) : '', r.pending && r.remoteStatus ? `Gemini: ${r.remoteStatus}` : r.status]
  .filter(Boolean).join(' · ');

function rBulk(chips) {
  $('#view').innerHTML = chips + `
    <div class="muted small" style="margin-bottom:8px">По строке на карту: <code>PBL 12</code>, <code>MEW 025/165 reverse</code>, <code>me5 TG01 x2</code>. Работает без сети.</div>
    <textarea id="bulkText" placeholder="PBL 12&#10;PBL 45 reverse&#10;MEW 25 x2">${esc(UI.bulkText)}</textarea>
    <div class="row end" style="margin-top:8px"><button class="btn primary" id="bulkGo">Сопоставить</button></div>
    <div id="review"></div>`;
  $('#bulkText').oninput = e => { UI.bulkText = e.target.value; };
  $('#bulkGo').onclick = () => {
    const lines = UI.bulkText.split(/[\n;]+/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) return toast('Список пуст');
    UI.review = { items: lines.map(l => resolveItem(parseLine(l))) };
    drawReview();
  };
  if (UI.review) drawReview();
}

function drawReview() {
  const r = UI.review, box = $('#review');
  if (!box) return;
  if (!r) { box.innerHTML = ''; return; }
  const ok = r.items.filter(it => it.card).length, status = reviewStatus(r);
  const statusLine = status || r.pending ? `<div class="muted small" id="rvStatus" role="status">${esc(status)}</div>` : '';
  if (!r.items.length) {
    box.innerHTML = statusLine + (r.pending ? '<div class="spinner">Карт пока не нашлось, жду Gemini…</div>' : '<div class="notice">Карт на фото не нашлось. Сними ближе и ровнее или введи код и номер.</div>');
    return;
  }
  box.innerHTML = `<div class="card-box"><div class="muted" style="margin-bottom:4px">Найдено ${ok} из ${r.items.length}</div>${statusLine}` +
    r.items.map((it, i) => {
      if (!it.card) return `<div class="rv err"><div><b>${esc(it.line)}</b> — ${esc(it.error || 'не найдено')}</div></div>`;
      const all = [it.card].concat(it.alts || []);
      const have = S.owned.get(it.card.id) || 0;
      if (it.checked === undefined) it.checked = !it.needsCheck;
      const p = priceOf(it.card, it.variant);
      return `<div class="rv" data-i="${i}">
        <input type="checkbox" class="rvChk" ${it.checked ? 'checked' : ''}>
        ${it.card.image ? `<button type="button" class="rv-thumb" data-review-card aria-label="Открыть карточку ${esc(it.card.name)}"><img src="${esc(it.card.image)}" alt=""></button>` : '<span></span>'}
        <div><button type="button" class="rv-name" data-review-card>${esc(it.card.name)}</button>
          <span class="muted">${esc(setLabel(it.card))}${p.eur ? ', ' + money(p.eur) : ''}${have ? ', есть ' + have : ''}</span>
          ${it.lowConf ? '<div class="warn small">распознано неуверенно — сверь номер</div>' : ''}
          ${it.warn ? `<div class="warn small">${esc(it.warn)}</div>` : ''}
          ${it.match?.includes('photo') && !it.warn ? '<div class="muted small">совпала картинка</div>' : ''}
          <div class="ctl">
            ${all.length > 1 ? `<select class="rvAlt">${all.map((c, k) => `<option value="${k}">${esc(c.name)}, ${esc(setLabel(c))}</option>`).join('')}</select>` : ''}
            <select class="rvVar">${['normal', 'holo', 'reverse', 'promo'].map(v => `<option ${it.variant === v ? 'selected' : ''}>${v}</option>`).join('')}</select>
            <input class="rvQty" type="number" min="1" value="${it.qty || 1}" style="width:56px">
          </div></div></div>`;
    }).join('') +
    `<div class="row" style="justify-content:space-between;margin-top:10px"><button class="btn" id="rvClear">Скрыть</button>
      <button class="btn primary" id="rvAdd">Добавить отмеченные</button></div></div>`;
  box.querySelectorAll('.rv[data-i]').forEach(row => {
    const it = r.items[Number(row.dataset.i)];
    row.querySelectorAll('[data-review-card]').forEach(button => {
      button.onclick = () => cardDlg(it.card, { variant: it.variant || 'normal' });
    });
    // edited: ручные правки переживают ответ Gemini, пришедший позже (keepEdits в core.js).
    const edit = key => { (it.edited ||= {})[key] = true; };
    row.querySelector('.rvChk').onchange = e => { it.checked = e.target.checked; edit('checked'); };
    row.querySelector('.rvVar').onchange = e => { it.variant = e.target.value; edit('variant'); };
    row.querySelector('.rvQty').onchange = e => { it.qty = Math.max(1, Number(e.target.value) || 1); edit('qty'); };
    const alt = row.querySelector('.rvAlt');
    if (alt) alt.onchange = e => {
      const all = [it.card].concat(it.alts || []), k = Number(e.target.value);
      it.card = all[k]; it.alts = all.filter((_, j) => j !== k); edit('card'); drawReview();
    };
  });
  $('#rvClear').onclick = () => { UI.review = null; drawReview(); };
  $('#rvAdd').onclick = async () => {
    const pick = r.items.filter(it => it.card && it.checked)
      .map(it => ({ card: it.card, variant: it.variant || 'normal', qty: it.qty || 1, condition: 'NM', binder: 'auto' }));
    if (!pick.length) return toast('Ничего не отмечено');
    const { unwished } = await addCards(pick);
    toast(`Добавлено: ${pick.length}${unwished ? `, из вишлиста убрано: ${unwished}` : ''}`);
    UI.review = null; UI.bulkText = '';
    rScan();
  };
}

// ---------- Карточка ----------

function cardDlg(c, selection = null) {
  const set = S.setMap.get(c.set_id) || {};
  const mine = S.cards.filter(r => r.card_id === c.id && r.qty > 0);
  const dexNames = dexList(c.dex).map(d => {
    const e = S.dex[d - 1], label = `#${pad4(d)}${e ? ' ' + e[1] : ''}`;
    return `<a href="#pokemon-${d}" data-pokemon="${d}">${esc(label)}</a>`;
  }).join(', ');
  const binderNow = dexList(c.dex).map(d => S.binderDex.get(d)).find(b => b && b.card_id !== c.id);
  const usd = v => Number(v) ? `$${Number(v).toFixed(2)}` : '—';
  const eur = v => money(v) || '—';
  const big = c.image ? c.image.replace(/\.png$/, '_hires.png').replace(/\/small$/, '/large') : '';
  openDlg(`
    ${c.image ? `<img class="cardimg" src="${esc(big)}" onerror="this.onerror=null;this.src='${esc(c.image)}'" alt="">` : ''}
    <h3>${esc(c.name)}</h3>
    <div class="muted"><a href="#sets" id="cardSet">${esc(set.name || c.set_name)}</a>, ${esc(set.series || c.series || '')}, ${esc(setLabel(c))}</div>
    <div class="muted small"><span class="card-rarity">${esc(c.rarity || '')}</span>${dexNames ? ', ' + dexNames : ''}</div>
    <table class="prices card-prices">
      <thead><tr><th></th><th scope="col">Цена</th><th scope="col">Реверс</th></tr></thead>
      <tbody><tr><th scope="row">Cardmarket</th><td>${eur(c.cm_trend)}</td><td>${eur(c.cm_rev_trend)}</td></tr>
      <tr><th scope="row">TCGplayer</th><td>${usd(c.tcg_market)}</td><td>${usd(c.tcg_rev_market)}</td></tr></tbody>
    </table>
    ${String(c.prices_at).includes('неоднозначный') ? `<div class="muted small">Cardmarket исключён: неоднозначная версия.${priceOf(c).eur ? ` Оценка ≈ ${money(priceOf(c).eur)} по TCGplayer.` : ''}</div>` : ''}
    <div class="muted small price-details">CM: от ${eur(c.cm_low)} · за 30 дней ${eur(c.cm_avg30)}</div>
    <div class="small price-links"><a href="#" id="hist">История цен</a> ·
      <a href="https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=${encodeURIComponent(c.name)}" target="_blank" rel="noopener">Cardmarket</a>
      <details><summary>Даты цен</summary><span class="muted">${esc(c.prices_at || 'Нет данных')}</span></details></div>
    <div id="histBox"></div>
    ${mine.length ? `<div class="owned-list">${mine.map(m => `<div>
      <span>${m.qty} × ${esc(m.variant)}${m.in_binder ? ', <b>в биндере</b>' : ''}</span>
      <span class="row">${m.in_binder ? '' : `<button class="btn" data-bind="${m.uid}">В биндер</button>`}
      <button class="btn" data-rm="${m.uid}">−1</button></span></div>`).join('')}</div>` : ''}
    <fieldset class="variant-picker"><legend>Вариант</legend>
      ${[['normal', 'Обычная'], ['holo', 'Холо'], ['reverse', 'Реверс'], ['promo', 'Промо']].map(([value, label]) => `
        <label><input type="radio" name="cardVariant" value="${value}" ${value === 'normal' ? 'checked' : ''}><span>${label}</span></label>`).join('')}
    </fieldset>
    <label class="row small" style="margin-bottom:12px"><input type="checkbox" id="fBinder" ${!binderNow && !mine.some(m => m.in_binder) ? 'checked' : ''}>
      В биндер${binderNow ? ` <span class="muted">(сейчас там ${esc(binderNow.name)}, ${esc(binderNow.set_name)})</span>` : ''}</label>
    <div class="row end"><button class="btn" id="bWish" aria-pressed="${S.wished.has(c.id)}">${S.wished.has(c.id) ? 'В вишлисте ✓' : 'В вишлист'}</button>
      <button class="btn" onclick="closeDlg()">Закрыть</button>
      <button class="btn primary" id="bAdd">${mine.length ? '+1' : 'Есть у меня'}</button></div>`, true);
  decorateCard($('#dlgBody'), c);
  if (selection?.variant) {
    document.querySelectorAll('[name=cardVariant]').forEach(r => { r.checked = r.value === selection.variant; });
  }
  if (selection?.binder !== undefined) $('#fBinder').checked = selection.binder;
  $('#cardSet').onclick = e => { e.preventDefault(); closeDlg(); openSet(c.set_id); };
  document.querySelectorAll('[data-pokemon]').forEach(a => a.onclick = e => {
    e.preventDefault(); closeDlg(); openPokemon(a.dataset.pokemon);
  });
  $('#bAdd').onclick = () => updateCardDlg(c, () => addCards([{ card: c,
    variant: document.querySelector('[name=cardVariant]:checked').value, binder: $('#fBinder').checked }]),
    `${c.name}: добавлена${S.wished.has(c.id) ? ', убрана из вишлиста' : ''}`);
  $('#bWish').onclick = () => updateCardDlg(c, () => toggleWish(c), S.wished.has(c.id) ? 'Убрана из вишлиста' : 'Добавлена в вишлист');
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => updateCardDlg(c, () => removeOne(b.dataset.rm), '−1'));
  document.querySelectorAll('[data-bind]').forEach(b => b.onclick = () => updateCardDlg(c, () => setBinder(b.dataset.bind), 'В биндере'));
  $('#hist').onclick = async e => {
    e.preventDefault();
    $('#histBox').innerHTML = '<div class="spinner">Загружаю…</div>';
    const h = await priceHistory(c.id);
    $('#histBox').innerHTML = historyHtml(h);
  };
}

async function updateCardDlg(c, mutate, message) {
  const revision = dialogRevision, scroll = $('#dlg').scrollTop;
  const selection = { variant: document.querySelector('[name=cardVariant]:checked').value, binder: $('#fBinder').checked };
  const buttons = [...document.querySelectorAll('#bAdd, #bWish, [data-rm], [data-bind]')];
  buttons.forEach(b => { b.disabled = true; });
  try {
    await mutate(); render(); toast(message);
    // Закрытое пользователем окно не открываем заново после асинхронной записи.
    if ($('#dlg').open && dialogRevision === revision) {
      cardDlg(c, selection); $('#dlg').scrollTop = scroll;
    }
  } catch (error) { toast(`Не удалось сохранить: ${error.message || error}`); }
  finally { buttons.forEach(b => { b.disabled = false; }); }
}

function historyHtml({ history, cached, error }) {
  if (!history) return `<div class="notice">Нет сети и нет сохранённой истории${error ? ` (${esc(error)})` : ''}.</div>`;
  if (!history.length) return '<div class="muted small">Истории пока нет — снимок цен делается раз в 30 дней.</div>';
  const vals = history.map(h => Number(String(h.cm_trend).replace(',', '.')) || 0);
  const max = Math.max(...vals, 0.01), w = 280, hgt = 60;
  const pts = vals.map((v, i) => `${vals.length === 1 ? w / 2 : (i / (vals.length - 1)) * w},${hgt - (v / max) * (hgt - 6) - 3}`).join(' ');
  return `${cached ? '<div class="muted small">Офлайн — сохранённая история.</div>' : ''}
    <svg viewBox="0 0 ${w} ${hgt}" class="spark"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2"/></svg>
    <table class="prices">${history.slice(-12).reverse().map(h =>
      `<tr><td>${esc(h.date)}</td><td>${esc(money(String(h.cm_trend).replace(',', '.')) || '—')}</td><td>avg30</td><td>${esc(money(String(h.cm_avg30).replace(',', '.')) || '—')}</td></tr>`).join('')}</table>`;
}

// ---------- Покедекс ----------

function openPokemon(number) { UI.scanMode = 'lookup'; UI.q = String(number); go('scan'); }

function rDex() {
  const f = UI.dexF;
  $('#view').innerHTML = `
    <div class="row"><input type="search" id="dq" placeholder="Имя или номер" value="${esc(f.q)}" style="flex:1">
      <select id="dg"><option value="0">Все</option>${GENS.slice(1).map((n, i) => `<option value="${i + 1}" ${f.gen === i + 1 ? 'selected' : ''}>Gen ${i + 1}</option>`).join('')}</select></div>
    <div class="chips">${[['all', 'Все'], ['miss', 'Нет'], ['own', 'Есть'], ['nobinder', 'Не в биндере']]
      .map(([k, t]) => `<button class="chip ${f.mode === k ? 'on' : ''}" data-m="${k}">${t}</button>`).join('')}</div>
    <div id="dlist"></div>`;
  $('#dq').oninput = e => { f.q = e.target.value; drawDex(); };
  $('#dg').onchange = e => { f.gen = Number(e.target.value); drawDex(); };
  document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { f.mode = b.dataset.m; rDex(); });
  drawDex();
}

function drawDex() {
  const f = UI.dexF, q = f.q.trim().toLowerCase();
  const list = S.dex.filter(d => {
    const own = S.dexQty.get(d[0]);
    if (f.gen && d[2] !== f.gen) return false;
    if (f.mode === 'miss' && own) return false;
    if (f.mode === 'own' && !own) return false;
    if (f.mode === 'nobinder' && (!own || S.binderDex.get(d[0]))) return false;
    return !q || d[1].toLowerCase().includes(q) || String(d[0]) === q.replace(/^#?0*/, '');
  });
  $('#dlist').innerHTML = `<div class="muted" style="margin-bottom:8px">${list.length} видов</div>
    <div class="dexgrid">${list.map(d => `<div class="dx ${S.dexQty.get(d[0]) ? 'own' : ''}" data-n="${d[0]}">
      <b>#${pad4(d[0])}${S.dexQty.get(d[0]) ? ', ' + S.dexQty.get(d[0]) : ''}${S.binderDex.get(d[0]) ? ', Б' : ''}</b>${esc(d[1])}</div>`).join('')}</div>`;
  document.querySelectorAll('.dx').forEach(t => t.onclick = () => openPokemon(t.dataset.n));
}

// ---------- Сеты ----------

function rSets() {
  if (purchase.open) return rPurchases();
  if (UI.openSet) return drawSet();
  const f = UI.setsF;
  $('#view').innerHTML = `<div class="row section-heading"><h2 class="page-title">Сеты</h2><button class="btn" id="purchaseOpen">Оценить покупку</button></div>
    <p class="page-intro">${S.sets.length} сетов в каталоге</p><input type="search" id="tq" placeholder="Сет, серия или код" value="${esc(f.q)}" style="width:100%">
    <div class="chips"><button class="chip ${f.started ? '' : 'on'}" data-st="0">Все</button>
      <button class="chip ${f.started ? 'on' : ''}" data-st="1">Начатые</button></div><div id="tlist"></div>`;
  $('#tq').oninput = e => { f.q = e.target.value; drawSets(); };
  $('#purchaseOpen').onclick = () => openPurchases();
  document.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { f.started = b.dataset.st === '1'; rSets(); });
  drawSets();
}

function drawSets() {
  const f = UI.setsF, q = f.q.trim().toLowerCase(), sp = ownedBySet();
  const list = S.sets.filter(s => (!f.started || sp.get(s.id)) &&
    (!q || [s.name, s.series, s.code, s.id].join(' ').toLowerCase().includes(q)));
  let html = '', series = null;
  list.forEach(s => {
    if (s.series !== series) { series = s.series; html += `<h2>${esc(series)}</h2>`; }
    html += setRow(s, sp.get(s.id) || 0);
  });
  $('#tlist').innerHTML = html || '<div class="empty">Нет сетов.</div>';
  bindSetRows();
}

function openSet(id) {
  purchase.open = false;
  UI.openSet = { id, mode: 'all', sort: 'number' };
  if (UI.tab !== 'sets') go('sets'); else drawSet();
}

function drawSet() {
  const o = UI.openSet, s = S.setMap.get(o.id) || { name: o.id, printed: 0, total: 0 };
  const all = setCards_(o.id);
  const main = all.filter(c => /^\d+$/.test(c.number) && Number(c.number) <= s.printed);
  const have = all.filter(c => S.owned.get(c.id)), haveMain = main.filter(c => S.owned.get(c.id));
  const list = all.filter(c => o.mode === 'all' || (o.mode === 'miss' ? !S.owned.get(c.id) : S.owned.get(c.id)));
  if (o.sort === 'price') list.sort((a,b) => priceOf(b).eur-priceOf(a).eur || String(a.number).localeCompare(String(b.number),undefined,{numeric:true}));
  const missCost = main.filter(c => !S.owned.get(c.id)).reduce((a, c) => a + priceOf(c).eur, 0);
  $('#view').innerHTML = `<div class="row" style="margin-bottom:8px"><button class="btn" id="back">← Сеты</button><b style="flex:1">${esc(s.name)}</b></div>
    <div class="card-box set-summary"><div class="row" style="justify-content:space-between">
      <div class="big">${haveMain.length}<span class="muted"> / ${s.printed}</span></div>
      <div class="row"><button class="btn" id="copyMiss">Недостающие</button>
        ${isBoosterCandidate(s) ? '<button class="btn" id="purchaseOpen">Оценить бустер</button>' : ''}</div></div>
      <div class="muted small" style="margin-top:8px">С секретками ${have.length}/${s.total} · докупить ≈ ${money(missCost) || '0 €'}</div>
      <div class="bar" style="margin-top:8px"><i style="width:${pct(haveMain.length, s.printed)}%"></i></div></div>
    <div class="set-controls"><div class="chips">${[['all', 'Все'], ['miss', 'Нет'], ['own', 'Есть']].map(([k, t]) =>
      `<button class="chip ${o.mode === k ? 'on' : ''}" data-sm="${k}">${t}</button>`).join('')}</div>
      <select id="setSort" aria-label="Сортировка карт"><option value="number" ${o.sort !== 'price' ? 'selected' : ''}>По номеру</option><option value="price" ${o.sort === 'price' ? 'selected' : ''}>Сначала дорогие</option></select></div>
    <div class="grid" id="sgrid">${list.map(tile).join('')}</div>`;
  $('#back').onclick = () => { UI.openSet = null; rSets(); };
  const purchaseButton = $('#purchaseOpen');
  if (purchaseButton) purchaseButton.onclick = () => openPurchases(o.id);
  document.querySelectorAll('[data-sm]').forEach(b => b.onclick = () => { o.mode = b.dataset.sm; drawSet(); });
  $('#setSort').onchange = e => { o.sort=e.target.value; drawSet(); };
  bindTiles($('#sgrid'), list);
  $('#copyMiss').onclick = () => {
    const miss = main.filter(c => !S.owned.get(c.id));
    copy(miss.map(c => `${s.code || s.id} ${c.number} ${c.name}${priceOf(c).eur ? ' — ' + money(priceOf(c).eur) : ''}`).join('\n'),
      `Скопировано ${miss.length} карт, ≈ ${money(missCost) || '0 €'}`);
  };
}

// ---------- Вишлист ----------

function rWish() {
  const rows = S.wishlist.filter(w => !w.deleted).map(w => {
    const c = S.byId.get(w.card_id);
    return { w, c, p: priceOf(c), have: S.owned.get(w.card_id) || 0 };
  });
  const setOrder = new Map(S.sets.map((s, i) => [s.id, i]));
  const byNumber = (a, b) => String(a.w.number).localeCompare(String(b.w.number), undefined, { numeric: true });
  if (UI.wishSort === 'price') rows.sort((a, b) => b.p.eur - a.p.eur || byNumber(a, b));
  else if (UI.wishSort === 'set') rows.sort((a, b) => (setOrder.get(a.w.set_id) ?? 1e9) - (setOrder.get(b.w.set_id) ?? 1e9) || byNumber(a, b));
  else rows.sort((a, b) => Number(b.w.added_at) - Number(a.w.added_at));
  const need = rows.filter(r => !r.have);
  const total = need.reduce((a, r) => a + r.p.eur, 0), unpriced = need.filter(r => !r.p.eur).length;
  const label = r => r.c ? setLabel(r.c) : `${r.w.set_name || r.w.set_id} ${r.w.number}`;
  $('#view').innerHTML = `<h2 class="page-title">Вишлист</h2>
    <div class="card-box wish-summary"><div><div class="big">${money(total) || '0.00 €'}</div>
      <div class="muted small">${need.length} карт к покупке${unpriced ? `, без цены ${unpriced}` : ''}${rows.length > need.length ? ` · уже есть ${rows.length - need.length}` : ''}</div></div>
      ${need.length ? '<button class="btn" id="wishCopy">Скопировать</button>' : ''}</div>
    <div class="chips">${[['price', 'Дороже'], ['set', 'По сету'], ['new', 'Новые']].map(([k, t]) =>
      `<button class="chip ${UI.wishSort === k ? 'on' : ''}" data-wsort="${k}">${t}</button>`).join('')}</div>
    <div class="card-box list">${rows.length ? rows.map((r, i) => `
      <div class="li wish-li" data-w="${i}"><img loading="lazy" src="${esc(r.w.image || (r.c && r.c.image))}" alt="">
        <div><b>${esc(r.w.name)}</b><div class="muted">${esc(label(r))}${Number(r.w.max_price) ? `, до ${esc(money(r.w.max_price))}` : ''}${r.w.note ? `, ${esc(r.w.note)}` : ''}</div>
          ${r.have ? `<div class="wish-have">✓ Есть${r.have > 1 ? ' ' + r.have : ''}</div>` : ''}</div>
        <div class="num">${r.p.eur ? (r.p.src === 'TCG≈' ? '≈ ' : '') + money(r.p.eur) : '—'}</div>
        <button class="icon-btn wish-rm" data-wrm="${i}" aria-label="Убрать ${esc(r.w.name)} из вишлиста" title="Убрать из вишлиста">×</button></div>`).join('')
      : '<div class="empty">Пока пусто. Открой карту и нажми «В вишлист» — работает и без сети.</div>'}</div>`;
  document.querySelectorAll('[data-wsort]').forEach(b => b.onclick = () => { UI.wishSort = b.dataset.wsort; rWish(); });
  document.querySelectorAll('.wish-li').forEach(el => el.onclick = e => {
    if (e.target.closest('[data-wrm]')) return;
    const r = rows[Number(el.dataset.w)];
    if (r.c) cardDlg(r.c); else toast(`${r.w.name}: нет в каталоге`);
  });
  document.querySelectorAll('[data-wrm]').forEach(b => b.onclick = async () => {
    const r = rows[Number(b.dataset.wrm)];
    b.disabled = true;
    try { await setWish(r.c || { id: r.w.card_id }, false); toast(`${r.w.name}: убрана из вишлиста`); }
    catch (error) { toast(`Не удалось сохранить: ${error.message || error}`); }
    if (UI.tab === 'wish') rWish();
  });
  if ($('#wishCopy')) $('#wishCopy').onclick = () => copy(need.map(r => `${label(r)} ${r.w.name}${r.p.eur ? ' — ' + money(r.p.eur) : ''}`).join('\n'),
    `Скопировано ${need.length} карт, ≈ ${money(total) || '0 €'}`);
}

// ---------- Оценка покупки ----------

const percentFormat = new Intl.NumberFormat('ru', { style: 'percent', maximumFractionDigits: 1 });
const euroFormat = new Intl.NumberFormat('ru', { style: 'currency', currency: 'EUR' });

function chanceLabel(chance) {
  if (chance > 0 && chance < 0.001) return '<0,1%';
  if (chance < 1 && chance > 0.999) return '>99,9%';
  return percentFormat.format(chance);
}

function openPurchases(setId) {
  if (setId) {
    purchase.mode = 'packs';
    if (!purchase.packs.some(pack => pack.id === setId)) {
      const slot = purchase.packs.find(pack => !pack.id) || purchase.packs[0];
      Object.assign(slot, { id: setId, price: '' });
    }
  }
  purchase.open = true;
  rPurchases();
  window.scrollTo(0, 0);
}

function rPurchases() {
  $('#view').innerHTML = `<div class="row section-heading">
    <h2 class="page-title">Оценить покупку</h2><button class="btn" id="purchaseBack">← ${UI.openSet ? 'К сету' : 'Сеты'}</button></div>
    <div class="chips" aria-label="Тип покупки">
      ${[['packs', 'Бустеры'], ['lot', 'Лот или биндер']].map(([id, title]) =>
        `<button class="chip ${purchase.mode === id ? 'on' : ''}" aria-pressed="${purchase.mode === id}" data-purchase-mode="${id}">${title}</button>`).join('')}
    </div><div id="purchasePanel"></div>`;
  $('#purchaseBack').onclick = () => { purchase.open = false; rSets(); };
  document.querySelectorAll('[data-purchase-mode]').forEach(button => {
    button.onclick = () => { purchase.mode = button.dataset.purchaseMode; rPurchases(); };
  });
  if (purchase.mode === 'packs') drawBoosterComparison(); else drawLotForm();
}

function drawBoosterComparison() {
  const sets = S.sets.filter(isBoosterCandidate);
  $('#purchasePanel').innerHTML = `<div class="purchase-packs">
    ${purchase.packs.map((pack, i) => `<section class="card-box purchase-pack">
      <label>Сет <select data-pack-set="${i}" aria-label="Сет бустера ${i + 1}">
        <option value="">Выбрать сет</option>
        ${sets.map(s => `<option value="${esc(s.id)}" ${pack.id === s.id ? 'selected' : ''}>${esc(s.code ? s.code + ' · ' : '')}${esc(s.name)}</option>`).join('')}
      </select></label>
      <label>Цена пака, € <input data-pack-price="${i}" aria-label="Цена бустера ${i + 1}, евро" inputmode="decimal" value="${esc(pack.price)}"></label>
      <div id="packResult${i}"></div>
    </section>`).join('')}</div>
    <details class="card-box small"><summary>Как считаются шансы</summary>
      <p>Для стандартного пака учитываем 4 слота common и 3 uncommon. Внутри категории берём карты равновероятно без повторов, между категориями считаем выбор независимым. Три фольгированных слота за пределами этой оценки.</p>
      <p>Для 151 отдельно умножаем измеренную частоту каждой редкости на долю подходящих карт этой редкости. Тренеры входят в общее число карт категории.</p>
      <p>Средние расходы делят цену пака на шанс успеха в семи слотах. Модель предполагает, что следующие паки независимы.</p>
      <a href="${PACK_COMPOSITION_SOURCE}" target="_blank" rel="noopener">Состав пака · Pokémon Support</a><br>
      <a href="${RATES_151_SOURCE}" target="_blank" rel="noopener">Замеры 151 · TCGplayer</a>
    </details>`;
  document.querySelectorAll('[data-pack-set]').forEach(select => {
    select.onchange = () => {
      const i = Number(select.dataset.packSet);
      Object.assign(purchase.packs[i], { id: select.value, price: '' });
      const priceInput = document.querySelector(`[data-pack-price="${i}"]`);
      priceInput.value = '';
      priceInput.disabled = !select.value;
      refreshBoosterResults();
    };
  });
  document.querySelectorAll('[data-pack-price]').forEach(input => {
    const pack = purchase.packs[Number(input.dataset.packPrice)];
    input.disabled = !pack.id;
    input.oninput = () => { pack.price = input.value; refreshBoosterResults(); };
  });
  refreshBoosterResults();
}

function speciesNames(ids) {
  const names = new Map(S.dex.map(([id, name]) => [Number(id), name]));
  return [...ids].sort((a, b) => a - b).map(id => names.get(id) || '#' + id).join(', ');
}

function refreshBoosterResults() {
  purchase.packs.forEach((pack, i) => {
    const target = $(`#packResult${i}`);
    const set = S.setMap.get(pack.id);
    if (!set) { target.textContent = ''; return; }
    const contents = boosterContents(set, S.setMap, S.catalog);
    const result = evaluateBooster(contents.set, contents.cards, S.dexQty);
    const count = result.species.size;
    const basic = result.basicSpecies.size;
    const price = purchasePrice(pack.price);
    const canSkip = result.complete && !count;
    let headline = `${count} новых видов · ${basic} на common/uncommon`;
    if (canSkip) headline = 'Можно пропустить для living dex';
    else if (count && !basic && result.complete) headline = `${count} новых видов · только на картах другой редкости`;
    target.innerHTML = `<p><strong>${headline}</strong></p>
      ${result.basicChance === null
        ? (canSkip ? '' : `<p class="muted small">${result.complete ? 'По каталогу. Для этого сета нет модели слотов.' : 'Каталог сета неполный. Шанс пока неизвестен.'}</p>`)
        : `<p>≈ ${esc(chanceLabel(result.basicChance))} <span class="muted small">в 7 слотах common/uncommon</span></p>`}
      ${result.basicChance > 0 && price !== null
        ? `<p class="small">≈ ${esc(euroFormat.format(price / result.basicChance))} до первого пака с новым видом в этих слотах</p>` : ''}
      ${pack.price.trim() && price === null ? '<p class="warn small">Укажи цену в евро, например 6,50.</p>' : ''}
      ${result.measured.length ? `<details class="small"><summary>Замеры по редким категориям</summary>
        <ul>${result.measured.map(row => `<li>${esc(row.rarity)} · ${row.wanted}/${row.total} карт · ≈ ${esc(chanceLabel(row.chance))}</li>`).join('')}</ul>
        <a href="${RATES_151_SOURCE}" target="_blank" rel="noopener">TCGplayer · 151</a>
      </details>` : ''}
      ${count ? `<details class="small"><summary>Какие виды</summary><p>${esc(speciesNames(result.species))}</p></details>` : ''}`;
  });
}

function drawLotForm() {
  $('#purchasePanel').innerHTML = `<form id="lotForm" class="card-box purchase-lot">
    <label>Список карт <textarea id="lotText" rows="6" placeholder="MEW 025&#10;PBL 12&#10;PBL 45 x2" required>${esc(purchase.lotText)}</textarea></label>
    <div class="row"><label>Цена с доставкой, € <input id="lotPrice" inputmode="decimal" value="${esc(purchase.lotPrice)}"></label>
      <button class="btn primary">Оценить список</button></div>
  </form><div id="lotResult" aria-live="polite"></div>`;
  $('#lotText').oninput = e => {
    purchase.lotText = e.target.value;
    purchase.lotItems = null;
    $('#lotResult').textContent = '';
  };
  $('#lotPrice').oninput = e => { purchase.lotPrice = e.target.value; refreshLotResult(); };
  $('#lotForm').onsubmit = e => {
    e.preventDefault();
    purchase.lotItems = purchase.lotText.split(/[\n;]+/).map(line => line.trim()).filter(Boolean);
    refreshLotResult();
  };
  refreshLotResult();
}

function refreshLotResult() {
  if (!purchase.lotItems?.length) return;
  const price = purchasePrice(purchase.lotPrice);
  const items = purchase.lotItems.map(line => resolveItem(parseLine(line), { strictSet: true }));
  const lot = evaluateLot(items, S.dexQty, price);
  $('#lotResult').innerHTML = `<section class="card-box">
    <strong>${lot.species.size} новых видов</strong>
    <p class="small muted">Подтверждённые позиции ${lot.matched.length} из ${items.length}</p>
    ${lot.perSpecies !== null ? `<p>${esc(euroFormat.format(lot.perSpecies))} за подтверждённый новый вид</p>` : ''}
    ${purchase.lotPrice.trim() && price === null ? '<p class="warn small">Укажи цену в евро, например 12,50.</p>' : ''}
    ${lot.species.size ? `<p>${esc(speciesNames(lot.species))}</p>` : ''}
    ${lot.unresolved.length ? `<h3>Нужно уточнить</h3><ul>${lot.unresolved.map(item =>
      `<li>${esc(item.line)} · ${esc(item.reason)}</li>`).join('')}</ul>` : ''}
  </section>`;
}

// ---------- Журнал ----------
const activityVariant = v => ({normal:'обычная',holo:'холо',reverse:'реверс',promo:'промо'}[v] || v || '—');
function activityChangeHtml(change, event) {
  const before=change.before, after=change.after, lines=[];
  if(!before && event.action==='sheet') lines.push('Изменено в таблице; прежние значения неизвестны');
  if(after) {
    if(!before || before.qty!==after.qty) lines.push(`Количество: ${before?before.qty:event.action==='sheet'?'?':0} → ${after.qty}`);
    if(before && before.variant!==after.variant) lines.push(`Вариант: ${activityVariant(before.variant)} → ${activityVariant(after.variant)}`);
    else lines.push(`Вариант: ${activityVariant(after.variant)}`);
    if(before && before.condition!==after.condition)lines.push(`Состояние: ${before.condition} → ${after.condition}`);
    if((before?.in_binder||false)!==after.in_binder)lines.push(`В биндере: ${!before && event.action==='sheet'?'?':before?.in_binder?'да':'нет'} → ${after.in_binder?'да':'нет'}`);
  }
  const label=`${change.name || change.card_id} · ${S.setMap.get(change.set_id)?.code || change.set_id} ${change.number}`;
  return `<div class="activity-change">${S.byId.has(change.card_id)?`<a href="#card" data-log-card="${esc(change.card_id)}">${esc(label)}</a>`:esc(label)}
    <div class="muted small">${lines.map(esc).join('<br>')}</div></div>`;
}
function rActivity() {
  const groups=new Map();
  S.activity.forEach(event=>{
    const key=event.device_id+':'+event.group_id;
    if(!groups.has(key))groups.set(key,{...event,changes:[],pending:false});
    const g=groups.get(key);g.changes.push(...(event.details.changes||[]));g.pending ||= !!event.dirty;
  });
  const filter=UI.activityFilter;
  const events=[...groups.values()].filter(e=>filter==='all' ||
    (filter==='actions' && ['collection','binder'].includes(e.category)) ||
    (filter==='binder' && e.changes.some(c=>!!c.before?.in_binder!==!!c.after?.in_binder)) || e.category===filter)
    .sort((a,b)=>b.occurred_at-a.occurred_at || b.id.localeCompare(a.id));
  const titles={add:'Добавление карты',remove:'Изменение количества',batch:'Добавление пачки карт',binder:'Изменение биндера',edit:'Изменение карты',sheet:'Правка в таблице',complete:'Синхронизация завершена',error:'Ошибка синхронизации',job:'Обновление базы'};
  const jobs={catalog:'Каталог карт',promos:'Промокарты',prices:'Цены',fallback:'Резервные цены'};
  $('#view').innerHTML=`<h2>Журнал</h2><p class="muted small">История записывается с установки обновления. ${navigator.onLine?'':'Офлайн — сохранённая копия.'}</p>
    <label class="activity-filter">Показать<select id="activityFilter">${[['actions','Мои действия'],['binder','Биндер'],['sync','Синхронизации'],['updates','Обновления базы'],['all','Всё']].map(([v,t])=>`<option value="${v}" ${filter===v?'selected':''}>${t}</option>`).join('')}</select></label>
    <div class="activity-list">${events.slice(0,UI.activityLimit).map(e=>{
      const date=new Date(e.occurred_at).toLocaleString('ru-RU',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
      const device=e.device_id===S.deviceId?'Это устройство':e.device_id==='server'?'Фоновая задача':e.device_id==='sheet'?'Google-таблица':'Другое устройство · '+e.device_id.slice(-6);
      const changes=e.changes.map(c=>activityChangeHtml(c,e)).join('');
      const info=e.category==='sync'?(e.action==='error'?esc(e.details.reason):`${e.details.initial?'Первая загрузка. ':''}Отправлено строк: ${e.details.sent||0}; получено изменений: ${e.details.received||0}.${e.details.conflicts?` Конфликтов: ${e.details.conflicts}; сохранены более поздние правки таблицы.`:''}`):e.category==='updates'?`${esc(jobs[e.details.job]||e.details.job||'База')} — задача завершена${e.details.updated?`, обновлено: ${e.details.updated}`:''}.`:'';
      return `<article class="activity-entry"><div class="muted small">${esc(date)} · ${esc(device)}${e.pending?' · <span class="activity-pending">Ожидает отправки</span>':''}</div>
        <h3>${esc(titles[e.action]||'Изменение')}</h3>${info?`<p class="small">${info}</p>`:''}
        ${e.changes.length>1?`<details data-log-group="${esc(e.group_id)}" ${UI.activityOpen.has(e.group_id)?'open':''}><summary>Изменений: ${e.changes.length}</summary>${changes}</details>`:changes}</article>`;
    }).join('')||'<div class="empty">Пока нет записей для этого фильтра.</div>'}</div>
    ${events.length>UI.activityLimit?'<button class="btn" id="moreActivity">Показать ещё</button>':''}`;
  $('#activityFilter').onchange=e=>{UI.activityFilter=e.target.value;UI.activityLimit=50;rActivity();};
  if($('#moreActivity'))$('#moreActivity').onclick=()=>{UI.activityLimit+=50;rActivity();};
  document.querySelectorAll('[data-log-card]').forEach(a=>a.onclick=e=>{e.preventDefault();cardDlg(S.byId.get(a.dataset.logCard));});
  document.querySelectorAll('[data-log-group]').forEach(d=>d.ontoggle=()=>{if(d.open)UI.activityOpen.add(d.dataset.logGroup);else UI.activityOpen.delete(d.dataset.logGroup);});
}
window.addEventListener('activity-changed',()=>{if(UI.tab==='activity')rActivity();});

// ---------- Настройки и синхронизация ----------

async function settingsDlg() {
  const st = await settings();
  const lastSync = await getMeta('lastSync', 0);
  const jobs = await getMeta('jobs', null);
  const sharedState = await getMeta('sharedSettings', null);
  openDlg(`<h3>Настройки</h3><p class="muted small">На новом устройстве введи токен синхронизации. Ключ Gemini и модель загрузятся из таблицы. Копия ключа хранится там в зашифрованном виде.</p>
    <fieldset class="settings-group grid1"><legend>Подключение этого устройства</legend>
      <label>Адрес таблицы (Apps Script)<input id="sUrl" value="${esc(st.url)}"></label>
      <label>Токен синхронизации<input type="password" autocomplete="off" id="sTok" value="${esc(st.token)}" placeholder="из меню таблицы Pokédex → Показать токен"></label>
    </fieldset><fieldset class="settings-group grid1"><legend>Распознавание на всех устройствах</legend><div class="muted small">${sharedState?.dirty ? 'Изменения ждут синхронизации' : sharedState ? 'Настройки синхронизированы' : 'Настройки перенесутся при синхронизации'}</div>
      <label>Ключ Gemini<input type="password" autocomplete="off" id="sKey" value="${esc(st.geminiKey)}" placeholder="aistudio.google.com → Get API key"></label>
      <label>Модель Gemini<input id="sModel" value="${esc(st.model)}"></label>
    </fieldset>
    <div class="muted small" style="margin:10px 0">
      Последняя синхронизация: ${lastSync ? new Date(lastSync).toLocaleString('ru') : 'никогда'}<br>
      Карт в базе: ${S.catalog.length}, в коллекции строк: ${S.cards.length}, не отправлено: ${unsent()}<br>
      ${jobs ? `<br>Таблица: каталог обновлён ${esc(jobs.catalog && jobs.catalog.last || '—')}, цены ${esc(jobs.prices && jobs.prices.last || '—')}${jobs.prices && jobs.prices.pending ? ' (идёт обновление)' : ''}` : ''}
      ${jobs?.fallback ? `<br>TCGdex: ${jobs.fallback.pending ? 'сбор продолжается, сетов в очереди ' + esc(jobs.fallback.pending) : 'сбор завершён'}${Object.keys(jobs.fallback.failed || {}).length ? ', с ошибками ' + Object.keys(jobs.fallback.failed).length : ''}` : ''}
    </div>
    <div class="row" style="justify-content:space-between">
      <button class="btn" id="sReset">Сбросить локальное</button>
      <div class="row"><button class="btn" onclick="closeDlg()">Закрыть</button><button class="btn primary" id="sSave">Сохранить и синхронизировать</button></div>
    </div>`);
  $('#sSave').onclick = async () => {
    const saveButton = $('#sSave'); saveButton.disabled = true;
    try {
      await setMeta('syncUrl', $('#sUrl').value.trim() || DEFAULT_SYNC_URL);
      await setMeta('token', $('#sTok').value.trim());
      const geminiKey = $('#sKey').value.trim(), model = $('#sModel').value.trim() || DEFAULT_MODEL;
      const connectionChanged = st.token !== $('#sTok').value.trim() || st.url !== ($('#sUrl').value.trim() || DEFAULT_SYNC_URL);
      if (geminiKey !== st.geminiKey || model !== st.model || (connectionChanged && geminiKey)) {
        await stageSharedSettings({ geminiKey, model });
      }
      closeDlg(); runSync(true);
    } catch (error) { toast(error.message); }
    finally { saveButton.disabled = false; }
  };
  $('#sReset').onclick = async () => {
    const dirty = unsent();
    if (dirty) return toast(`Сначала синхронизируй: ${dirty} правок не отправлено`);
    for (const s of ['catalog', 'cards', 'wishlist']) await idb.clear(s);
    for (const k of ['since', 'catalogSince', 'sets', 'dex', 'lastSync']) await idb.del('meta', k);
    await loadAll(); closeDlg(); render(); toast('Локальные данные сброшены');
  };
}

async function runSync(manual) {
  const { token } = await settings();
  if (!token) { if (manual) settingsDlg(); return; }
  if (!navigator.onLine) { if (manual) toast('Нет сети — синхронизирую, когда появится'); return; }
  $('#syncBtn').classList.add('spin');
  $('#syncBtn').setAttribute('aria-busy', 'true');
  try {
    await sync();
    if (manual) toast('Синхронизировано');
  } catch (e) {
    toast('Синхронизация: ' + e.message);
  } finally {
    $('#syncBtn').classList.remove('spin');
    $('#syncBtn').setAttribute('aria-busy', 'false');
    header(); refreshAfterSync();
  }
}

function refreshAfterSync() {
  if (UI.tab === 'sets' && purchase.open) {
    if (purchase.mode === 'packs') refreshBoosterResults(); else refreshLotResult();
    return;
  }
  const active = document.activeElement;
  if ($('#view').contains(active) && active.matches('input, textarea, select')) return;
  render();
}

window.addEventListener('sync-status', e => { $('#syncState').textContent = e.detail || ''; if (!e.detail) header(); });
window.addEventListener('online', () => { runSync(false); if (UI.tab === 'scan') refreshAfterSync(); });
window.addEventListener('offline', () => { header(); if (UI.tab === 'scan') refreshAfterSync(); });
let pushTimer = null;
window.addEventListener('collection-changed', () => {
  header();
  clearTimeout(pushTimer);
  if (S.cards.some(c => c.dirty) || S.wishlist.some(w => w.dirty)) {
    pushTimer = setTimeout(() => { if (navigator.onLine) runSync(false); }, 4000);
  }
});

// ---------- Старт ----------

initGuide({ onCard: c => cardDlg(c) });

window.addEventListener('db-blocked', () => {
  $('#view').innerHTML = '<div class="notice">Обновляю локальную базу. Её держит другая открытая копия трекера — закрой её (вкладку Chrome или второе окно приложения), и загрузка продолжится сама.</div>';
});
async function start() {
  try { await loadAll(); } catch (error) {
    $('#view').innerHTML = `<div class="notice">${esc(error.message || 'Не удалось открыть локальную базу')}</div><button class="btn" id="dbRetry">Повторить</button>`;
    $('#dbRetry').onclick = () => { $('#view').innerHTML = '<div class="spinner">Загрузка…</div>'; start(); };
    return;
  }
  header(); render();
  runSync(false);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
start();
