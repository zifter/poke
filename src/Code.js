/**
 * Pokémon collection — сервер Apps Script, привязанный к Google-таблице.
 *
 * Листы:
 *   Cards   — моя коллекция: строка на (карта, вариант, состояние) с количеством;
 *   Dex     — 1025 видов Национального Покедекса с формулами «сколько есть / что в биндере»;
 *   Sets    — все английские сеты из pokemontcg.io с прогрессом по каждому;
 *   Catalog — локальный кэш карт из pokemontcg.io (API бывает недоступен — тогда работаем по кэшу).
 */

const API = 'https://api.pokemontcg.io/v2';
const CARD_FIELDS = 'id,name,number,rarity,supertype,nationalPokedexNumbers,images,set,cardmarket';

const COLS = {
  Cards: ['card_id', 'name', 'set_id', 'set_name', 'series', 'number', 'rarity', 'dex', 'qty',
    'variant', 'condition', 'in_binder', 'price_eur', 'note', 'image', 'added_at'],
  Catalog: ['card_id', 'name', 'set_id', 'number', 'rarity', 'supertype', 'dex', 'image',
    'trend_eur', 'fetched_at'],
  Sets: ['set_id', 'name', 'series', 'code', 'printed_total', 'total', 'release_date',
    'owned_unique', 'progress'],
  Dex: ['dex', 'name', 'gen', 'owned_qty', 'binder_card'],
};

// ---------- Веб-приложение и меню ----------

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Pokédex')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Pokédex')
    .addItem('Настроить таблицу', 'setup')
    .addItem('Обновить список сетов', 'refreshSets')
    .addToUi();
}

// ---------- Настройка ----------

function setup() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(COLS).forEach(name => ensureSheet_(ss, name));

  const cards = ss.getSheetByName('Cards');
  cards.getRange('F:F').setNumberFormat('@'); // номера вида TG01, 025
  cards.getRange('H:H').setNumberFormat('@'); // номера видов через запятую
  ss.getSheetByName('Catalog').getRange('D:D').setNumberFormat('@');
  ss.getSheetByName('Catalog').getRange('G:G').setNumberFormat('@');

  fillDex_(ss.getSheetByName('Dex'));
  refreshSets();
  const first = ss.getSheets()[0];
  if (first.getName() !== 'Cards' && first.getLastRow() <= 1 && first.getLastColumn() <= 1) {
    ss.deleteSheet(first); // пустой «Лист1» после создания таблицы
  }
}

function ensureSheet_(ss, name) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, COLS[name].length).setValues([COLS[name]]).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}

function fillDex_(sh) {
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Dex.length).clearContent();
  const match = r => `REGEXMATCH(","&Cards!$H$2:$H&",", ","&A${r}&",")`;
  const rows = DEX.map(([n, name, gen], i) => {
    const r = i + 2;
    return [n, name, gen,
      `=SUMPRODUCT(--${match(r)}, Cards!$I$2:$I)`,
      `=IFERROR(INDEX(FILTER(Cards!$B$2:$B&" — "&Cards!$D$2:$D&" #"&Cards!$F$2:$F, ${match(r)}, Cards!$L$2:$L=TRUE), 1), "")`];
  });
  sh.getRange(2, 1, rows.length, COLS.Dex.length).setValues(rows);
}

function refreshSets() {
  const res = apiGet_('/sets', {
    pageSize: 250, orderBy: '-releaseDate',
    select: 'id,name,series,ptcgoCode,printedTotal,total,releaseDate',
  });
  const sh = SpreadsheetApp.getActive().getSheetByName('Sets') ||
    ensureSheet_(SpreadsheetApp.getActive(), 'Sets');
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Sets.length).clearContent();
  const rows = res.data.map((s, i) => {
    const r = i + 2;
    return [s.id, s.name, s.series, s.ptcgoCode || '', s.printedTotal || s.total, s.total,
      s.releaseDate,
      `=IFERROR(COUNTUNIQUE(FILTER(Cards!$A$2:$A, Cards!$C$2:$C=A${r})), 0)`,
      `=IF(E${r}>0, H${r}/E${r}, 0)`];
  });
  sh.getRange(2, 1, rows.length, COLS.Sets.length).setValues(rows);
  sh.getRange(2, 9, rows.length, 1).setNumberFormat('0%');
  return rows.length;
}

// ---------- pokemontcg.io ----------

function apiGet_(path, params) {
  const qs = Object.keys(params || {})
    .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`).join('&');
  const headers = {};
  const key = PropertiesService.getScriptProperties().getProperty('PTCG_API_KEY');
  if (key) headers['X-Api-Key'] = key;
  let last = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    const resp = UrlFetchApp.fetch(`${API}${path}?${qs}`, { headers, muteHttpExceptions: true });
    const code = resp.getResponseCode();
    if (code === 200) return JSON.parse(resp.getContentText());
    last = `HTTP ${code}`;
    if (code < 500 && code !== 429) break;
    Utilities.sleep(800 * (attempt + 1));
  }
  throw new Error(`pokemontcg.io недоступен (${last})`);
}

function fromApi_(c) {
  const trend = c.cardmarket && c.cardmarket.prices
    ? (c.cardmarket.prices.trendPrice || c.cardmarket.prices.averageSellPrice || '') : '';
  return {
    id: c.id, name: c.name, set_id: c.set.id, number: String(c.number),
    rarity: c.rarity || '', supertype: c.supertype || '',
    dex: (c.nationalPokedexNumbers || []).join(','),
    image: (c.images && c.images.small) || '', trend: trend,
  };
}

function fetchCards_(q, orderBy, maxPages) {
  const out = [];
  for (let page = 1; page <= (maxPages || 4); page++) {
    const res = apiGet_('/cards', { q, orderBy, page, pageSize: 250, select: CARD_FIELDS });
    res.data.forEach(c => out.push(fromApi_(c)));
    if (page * 250 >= res.totalCount) break;
  }
  saveToCatalog_(out);
  return out;
}

// ---------- Кэш карт ----------

function readCatalog_() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Catalog');
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Catalog.length).getValues().map(r => ({
    id: r[0], name: r[1], set_id: r[2], number: String(r[3]), rarity: r[4], supertype: r[5],
    dex: String(r[6]), image: r[7], trend: r[8],
  }));
}

function saveToCatalog_(cards) {
  if (!cards.length) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = SpreadsheetApp.getActive().getSheetByName('Catalog');
    const n = sh.getLastRow() - 1;
    const ids = n > 0 ? sh.getRange(2, 1, n, 1).getValues().map(r => r[0]) : [];
    const rowById = {};
    ids.forEach((id, i) => { rowById[id] = i + 2; });
    const now = new Date();
    const toRow = c => [c.id, c.name, c.set_id, c.number, c.rarity, c.supertype, c.dex, c.image, c.trend, now];
    const fresh = [];
    cards.forEach(c => {
      if (rowById[c.id]) sh.getRange(rowById[c.id], 9, 1, 2).setValues([[c.trend, now]]);
      else { fresh.push(toRow(c)); rowById[c.id] = -1; }
    });
    if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, COLS.Catalog.length).setValues(fresh);
  } finally {
    lock.releaseLock();
  }
}

// ---------- API для страницы ----------

function getState() {
  return { cards: readCards_(), sets: readSets_(), dex: DEX };
}

function readSets_() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Sets');
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues().map(r => ({
    id: r[0], name: r[1], series: r[2], code: r[3], printed: Number(r[4]) || 0,
    total: Number(r[5]) || 0, release: r[6] instanceof Date
      ? Utilities.formatDate(r[6], 'UTC', 'yyyy/MM/dd') : String(r[6]),
  }));
}

/**
 * Поиск: «PBL 12», «me5 12», «PBL 012/084» — сет + номер (быстрее всего: код и номер
 * напечатаны внизу карты); «25» или «#25» — все карты вида; иначе — по имени.
 */
function searchCards(query) {
  query = String(query || '').trim();
  if (!query) return { cards: [], offline: false };
  const parsed = parseQuery_(query);
  try {
    return { cards: fetchCards_(parsed.q, '-set.releaseDate', 1), offline: false };
  } catch (e) {
    return { cards: readCatalog_().filter(parsed.local), offline: true, error: e.message };
  }
}

function parseQuery_(query) {
  const dexM = query.match(/^#?(\d{1,4})$/);
  if (dexM) {
    const n = String(Number(dexM[1]));
    return {
      q: `nationalPokedexNumbers:${n}`,
      local: c => (',' + c.dex + ',').indexOf(',' + n + ',') >= 0,
    };
  }
  const setM = query.match(/^([a-z0-9.]+)[\s\-#]+([a-z0-9]+)(?:\s*\/\s*\w+)?$/i);
  if (setM) {
    const token = setM[1].toLowerCase();
    const sets = readSets_().filter(s => s.id.toLowerCase() === token || String(s.code).toLowerCase() === token);
    if (sets.length) {
      const num = setM[2].replace(/^0+(?=\w)/, '');
      const ids = sets.map(s => s.id);
      const setQ = ids.length === 1 ? `set.id:${ids[0]}` : `(${ids.map(i => `set.id:${i}`).join(' OR ')})`;
      return {
        q: `${setQ} number:${num}`,
        local: c => ids.indexOf(c.set_id) >= 0 && c.number.toLowerCase() === num.toLowerCase(),
      };
    }
  }
  const safe = query.replace(/["\\]/g, '');
  const q = /\s/.test(safe) ? `name:"${safe}"` : `name:*${safe}*`;
  const low = safe.toLowerCase();
  return { q, local: c => c.name.toLowerCase().indexOf(low) >= 0 };
}

/** Все карты сета — из кэша, если он полный, иначе из API. */
function getSetCards(setId) {
  const set = readSets_().filter(s => s.id === setId)[0];
  const cached = readCatalog_().filter(c => c.set_id === setId);
  const sortNum = list => list.sort((a, b) =>
    (parseInt(a.number.replace(/\D/g, ''), 10) || 0) - (parseInt(b.number.replace(/\D/g, ''), 10) || 0) ||
    a.number.localeCompare(b.number));
  if (set && cached.length >= set.total) return { cards: sortNum(cached), offline: false };
  try {
    return { cards: sortNum(fetchCards_(`set.id:${setId}`, 'number')), offline: false };
  } catch (e) {
    return { cards: sortNum(cached), offline: true, error: e.message };
  }
}

// ---------- Коллекция ----------

function cardsSheet_() {
  return SpreadsheetApp.getActive().getSheetByName('Cards');
}

function readCards_() {
  const sh = cardsSheet_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Cards.length).getValues().map((r, i) => ({
    row: i + 2, id: r[0], name: r[1], set_id: r[2], set_name: r[3], series: r[4],
    number: String(r[5]), rarity: r[6], dex: String(r[7]), qty: Number(r[8]) || 0,
    variant: r[9], condition: r[10], binder: r[11] === true, price: r[12], note: r[13],
    image: r[14], added: r[15] instanceof Date ? r[15].toISOString() : String(r[15]),
  }));
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    fn();
  } finally {
    lock.releaseLock();
  }
  return readCards_();
}

/**
 * card — объект из поиска/сета (id, name, set_id, number, rarity, dex, image);
 * opts — { variant, condition, price, note, binder }.
 */
function addCard(card, opts) {
  opts = opts || {};
  const variant = opts.variant || 'normal';
  const condition = opts.condition || 'NM';
  return withLock_(() => {
    const sh = cardsSheet_();
    const set = readSets_().filter(s => s.id === card.set_id)[0] || {};
    const same = readCards_().filter(r => r.id === card.id && r.variant === variant && r.condition === condition)[0];
    if (same) {
      sh.getRange(same.row, 9).setValue(same.qty + 1);
    } else {
      sh.appendRow([card.id, card.name, card.set_id, card.set_name || set.name || '', set.series || '',
        String(card.number), card.rarity || '', String(card.dex || ''), 1, variant, condition, false,
        opts.price === '' || opts.price == null ? '' : Number(opts.price), opts.note || '',
        card.image || '', new Date()]);
    }
    if (opts.binder) setBinder_(card.id, true);
  });
}

/** Карта, которой нет в pokemontcg.io (японская, промо): set_name, number, name, dex. */
function addManual(fields, opts) {
  const card = {
    id: 'manual-' + Date.now(), name: fields.name, set_id: 'manual', set_name: fields.set_name || '',
    number: fields.number || '', rarity: '', dex: fields.dex || '', image: '',
  };
  return addCard(card, opts);
}

function removeOne(cardId, variant, condition) {
  return withLock_(() => {
    const row = readCards_().filter(r => r.id === cardId &&
      (!variant || r.variant === variant) && (!condition || r.condition === condition))[0];
    if (!row) return;
    if (row.qty > 1) cardsSheet_().getRange(row.row, 9).setValue(row.qty - 1);
    else cardsSheet_().deleteRow(row.row);
  });
}

/** Поставить карту в биндер: с остальных карт тех же видов отметка снимается. */
function setBinder(cardId, on) {
  return withLock_(() => setBinder_(cardId, on));
}

function setBinder_(cardId, on) {
  const sh = cardsSheet_();
  const rows = readCards_();
  const target = rows.filter(r => r.id === cardId);
  if (!target.length) return;
  const dex = target[0].dex.split(',').filter(Boolean);
  rows.forEach(r => {
    let val = r.binder;
    if (r.id === cardId) val = !!on && r === target[0];
    else if (on && r.binder && r.dex.split(',').some(d => dex.indexOf(d) >= 0)) val = false;
    if (val !== r.binder) sh.getRange(r.row, 12).setValue(val);
  });
}

// ---------- Пачкой: список строк или результат распознавания фото ----------

const VARIANT_WORDS_ = { rev: 'reverse', reverse: 'reverse', rh: 'reverse', holo: 'holo', promo: 'promo', stamp: 'promo' };

/**
 * Строка: «PBL 12», «PBL 012/084 reverse», «MEW 25 x2», «me5 TG01 Pikachu».
 * Возвращает { line, setIds, number, variant, qty, nameHint } или { line, error }.
 */
function parseLine_(line, sets) {
  const m = line.match(/^([a-z0-9.]+)[\s\-#]+([a-z0-9]+)(?:\s*\/\s*\w+)?\s*(.*)$/i);
  if (!m) return { line, error: 'нужен формат «КОД НОМЕР»' };
  const token = m[1].toLowerCase();
  const setIds = sets.filter(s => s.id.toLowerCase() === token || String(s.code).toLowerCase() === token).map(s => s.id);
  if (!setIds.length) return { line, error: `сет «${m[1]}» не найден` };
  let variant = 'normal', qty = 1;
  const rest = [];
  m[3].split(/\s+/).filter(Boolean).forEach(w => {
    const lw = w.toLowerCase();
    const q = lw.match(/^x(\d+)$|^(\d+)x$/);
    if (VARIANT_WORDS_[lw]) variant = VARIANT_WORDS_[lw];
    else if (q) qty = Number(q[1] || q[2]);
    else rest.push(w);
  });
  return { line, setIds, number: m[2].replace(/^0+(?=\w)/, ''), variant, qty, nameHint: rest.join(' ') };
}

/** Сопоставляет строки с картами (по сетам, через кэш Catalog). */
function resolveList(text) {
  const sets = readSets_();
  const items = String(text || '').split(/[\n;]+/).map(s => s.trim()).filter(Boolean)
    .map(l => parseLine_(l, sets));
  return resolveItems_(items);
}

function resolveItems_(items) {
  const cardsBySet = {}, offlineSets = [];
  items.forEach(it => (it.setIds || []).forEach(id => {
    if (cardsBySet[id]) return;
    const res = getSetCards(id);
    cardsBySet[id] = res.cards;
    if (res.offline) offlineSets.push(id);
  }));
  const out = items.map(it => {
    if (it.error) return it;
    const num = it.number.toLowerCase();
    let matches = [];
    it.setIds.forEach(id => (cardsBySet[id] || []).forEach(c => {
      if (c.number.toLowerCase() === num) matches.push(c);
    }));
    if (matches.length > 1 && it.nameHint) {
      const hint = it.nameHint.toLowerCase();
      const byName = matches.filter(c => c.name.toLowerCase().indexOf(hint) >= 0 || hint.indexOf(c.name.toLowerCase()) >= 0);
      if (byName.length) matches = byName;
    }
    if (!matches.length) return Object.assign({}, it, { error: 'карта с таким номером не найдена' });
    return Object.assign({}, it, { card: matches[0], alts: matches.slice(1) });
  });
  return { items: out, offlineSets };
}

/**
 * Добавить пачку: items — [{ card, variant, qty, condition }].
 * Если у вида ещё нет карты в биндере, новая карта встаёт туда сама.
 */
function addMany(items) {
  return withLock_(() => {
    const sh = cardsSheet_();
    const sets = {};
    readSets_().forEach(s => { sets[s.id] = s; });
    const rows = readCards_();
    const key = (id, v, c) => `${id}|${v}|${c}`;
    const byKey = {};
    rows.forEach(r => { byKey[key(r.id, r.variant, r.condition)] = r; });
    const binderDex = {};
    rows.forEach(r => { if (r.binder) r.dex.split(',').filter(Boolean).forEach(d => { binderDex[d] = true; }); });
    const fresh = [], now = new Date();
    items.forEach(it => {
      const c = it.card, variant = it.variant || 'normal', condition = it.condition || 'NM';
      const qty = Math.max(1, Number(it.qty) || 1);
      const existing = byKey[key(c.id, variant, condition)];
      if (existing && existing.fresh) { existing.fresh[8] += qty; return; }
      if (existing) {
        existing.qty += qty;
        sh.getRange(existing.row, 9).setValue(existing.qty);
        return;
      }
      const dex = String(c.dex || '').split(',').filter(Boolean);
      const toBinder = dex.length > 0 && dex.some(d => !binderDex[d]);
      if (toBinder) dex.forEach(d => { binderDex[d] = true; });
      const set = sets[c.set_id] || {};
      const row = [c.id, c.name, c.set_id, set.name || '', set.series || '', String(c.number), c.rarity || '',
        String(c.dex || ''), qty, variant, condition, toBinder, '', it.note || '', c.image || '', now];
      fresh.push(row);
      byKey[key(c.id, variant, condition)] = { fresh: row };
    });
    if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, COLS.Cards.length).setValues(fresh);
  });
}
