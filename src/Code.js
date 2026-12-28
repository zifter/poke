/**
 * Pokémon collection — a backend in a Google Sheet (Apps Script).
 *
 * Google Sheets are the source of truth. The collection and progress calculations are stored separately from the catalog:
 *   Cards   — my collection; a row per (card, variant, condition), qty = 0 — a deleted row;
 *   Catalog — the whole English card database (the pokemontcg.io dump from GitHub) with approximate prices;
 *   Sets    — all sets with progress;
 *   Dex     — 1025 species with formulas;
 *   Prices  — old price snapshots (cards before the R2 history, boosters, promos); nothing is deleted;
 *   PriceIds — Cardmarket and TCGplayer product ids of catalog cards: the key into the daily price exports;
 *   Wishlist — cards I want to buy; a row per card, deleted = TRUE — removed;
 *   Incoming — bought cards in transit: a row per (order, card, variant), in transit = qty − received;
 *   Binders — my binders: name, color, layout rule (Pokédex #A–#B, set, free);
 *             a card gets into a Pokédex binder by in_binder and species number, into the others — by Cards.binder_id;
 *   Packs   — booster pack market prices (Cardmarket, TCGplayer) — a reference for the shop price;
 *             snapshots — in Prices with card_id = 'pack:<set_id>'.
 *
 * The phone (PWA) keeps a copy and syncs through doPost: push its own edits, pull the others'.
 * Background jobs (catalog import, price refresh) run on the hourly `tick` trigger
 * in chunks of ~4.5 minutes — the Apps Script limit is 6 minutes per run.
 */

const PTCG_API = 'https://api.pokemontcg.io/v2';
const TCG_DATA = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master';
const TIME_BUDGET_MS = 4.5 * 60 * 1000;
const CATALOG_EVERY_DAYS = 7;
const PRICES_EVERY_DAYS = 30;       // boosters, finishes and cards without a marketplace product id
const MARKET_EVERY_DAYS = 3;        // the main price refresh and one point of the price history
const PRICE_IDS_EVERY_DAYS = 7;     // product ids of new cards
const HISTORY_DAYS = 92;            // three months; older points are dropped on every write
const DEX_METADATA_REVISION = '2';
const ILLUSTRATOR_REVISION = '1';
const FINISHES_REVISION = '1';

const COLS = {
  Cards: ['card_id', 'name', 'set_id', 'set_name', 'series', 'number', 'rarity', 'dex', 'qty',
    'variant', 'condition', 'in_binder', 'price_eur', 'note', 'image', 'added_at',
    'uid', 'updated_at', 'synced_at', 'binder_id', 'binder_slot'],
  Catalog: ['card_id', 'name', 'set_id', 'set_name', 'series', 'set_code', 'number', 'rarity',
    'supertype', 'dex', 'image', 'cm_trend', 'cm_avg30', 'cm_low', 'cm_rev_trend', 'tcg_market',
    'tcg_rev_market', 'prices_at', 'updated_at', 'price_source', 'price_url', 'dex_kind', 'trainer_character',
    'illustrator', 'finishes'],
  Sets: ['set_id', 'name', 'series', 'code', 'printed_total', 'total', 'release_date',
    'owned_unique', 'progress'],
  Dex: ['dex', 'name', 'gen', 'owned_qty', 'binder_card'],
  Settings: ['document'],
  Activity: ['id','group_id','occurred_at','received_at','device_id','category','action','details'],
  Prices: ['date', 'card_id', 'cm_trend', 'cm_avg30', 'tcg_market', 'source'],
  PriceIds: ['card_id', 'cm_product', 'tcg_product', 'tcg_rev_product', 'reverse', 'checked_at'],
  Wishlist: ['card_id', 'name', 'set_id', 'set_name', 'number', 'rarity', 'priority', 'max_price',
    'note', 'image', 'added_at', 'deleted', 'uid', 'updated_at', 'synced_at', 'variant', 'qty'],
  Binders: ['binder_id', 'name', 'color', 'kind', 'dex_from', 'dex_to', 'gen_new_page', 'set_id', 'pages',
    'sort', 'deleted', 'uid', 'updated_at', 'synced_at'],
  Incoming: ['card_id', 'name', 'set_id', 'set_name', 'number', 'rarity', 'variant', 'qty', 'received',
    'order_id', 'shop', 'price_eur', 'eta', 'note', 'image', 'added_at', 'deleted', 'uid', 'updated_at', 'synced_at'],
  Packs: ['set_id', 'set_name', 'cm_product', 'cm_trend', 'cm_avg30', 'cm_low', 'tcg_product', 'tcg_market',
    'prices_at', 'updated_at'],
};
const colIndex_ = name => {
  const idx = {};
  COLS[name].forEach((c, i) => { idx[c] = i; });
  return idx;
};
const CARD = colIndex_('Cards');
const CAT = colIndex_('Catalog');
const WISH = colIndex_('Wishlist');
const PACK = colIndex_('Packs');
const BIND = colIndex_('Binders');
const INC = colIndex_('Incoming');
// Columns appended to the end of Cards later: the old PWA does not send them — then the value in the sheet is kept.
const CARD_LATE = ['binder_id', 'binder_slot'];
const PRICE_FROM = CAT.cm_trend;
const PRICE_WIDTH = CAT.price_url - PRICE_FROM + 1;

const props = () => PropertiesService.getScriptProperties();
const ss = () => SpreadsheetApp.getActive();
const CATALOG_SPREADSHEET_ID = 'CATALOG_SPREADSHEET_ID';
const PERSONAL_SPREADSHEET_ID = 'PERSONAL_SPREADSHEET_ID';
const SET_METADATA_WIDTH = COLS.Sets.indexOf('owned_unique');
let openedCatalog_;

function catalogBook_() {
  const id = props().getProperty(CATALOG_SPREADSHEET_ID);
  if (!id) return ss();
  if (openedCatalog_?.id !== id) openedCatalog_ = { id, book: SpreadsheetApp.openById(id) };
  return openedCatalog_.book;
}

const catalogSheet_ = name => catalogBook_().getSheetByName(name);

// ---------- Menu and setup ----------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Poke')
    .addItem('Настроить таблицу', 'setup')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addItem('Показать токен синхронизации', 'showToken')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addItem('Вынести каталог в отдельную таблицу', 'migrateCatalogSpreadsheet')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addSeparator()
    .addItem('Импорт каталога сейчас', 'runCatalogNow')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addItem('Обновить цены сейчас', 'runPricesNow')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addItem('Обновить цены бустеров сейчас', 'runPacksNow')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addItem('Импортировать промо и энергии сейчас', 'runPromosNow')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addItem('Подставить картинки промо сейчас', 'runPromoImagesNow')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addItem('Статус фоновых задач', 'showStatus')  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    .addToUi();
}

/** A manual edit of the Cards sheet must also reach the phone. */
function onEdit(e) {
  const sh = e.range.getSheet();
  if (sh.getName() === 'Wishlist') return editWishlist_(sh, e.range);
  if (sh.getName() === 'Binders') return editBinders_(sh, e.range);
  if (sh.getName() === 'Incoming') return editIncoming_(sh, e.range);
  if (sh.getName() === 'Catalog' && !props().getProperty(CATALOG_SPREADSHEET_ID)) return editCatalog_(e.range);
  if (sh.getName() !== 'Cards' || e.range.getRow() < 2) return;
  // The service uid/updated_at/synced_at do not count as an edit; binder_id/binder_slot at the end do.
  if (e.range.getColumn() > CARD.uid && e.range.getLastColumn() <= CARD.synced_at + 1) return;
  return withJobLock_(()=>{
    const now=Date.now(), changes=[];
    for(let r=e.range.getRow();r<=e.range.getLastRow();r++) {
      if(!sh.getRange(r,CARD.uid+1).getValue())sh.getRange(r,CARD.uid+1).setValue(Utilities.getUuid());
      sh.getRange(r,CARD.updated_at+1,1,2).setValues([[now,now]]);
      const card=rowToCard_(sh.getRange(r,1,1,COLS.Cards.length).getValues()[0]);
      const after={qty:card.qty,variant:card.variant,condition:card.condition,in_binder:card.in_binder};
      let before=null;
      const field=COLS.Cards[e.range.getColumn()-1];
      if(e.range.getNumRows()===1 && e.range.getNumColumns()===1 && Object.prototype.hasOwnProperty.call(after,field)) {
        before={...after};before[field]=field==='qty'?Number(e.oldValue)||0:field==='in_binder'?String(e.oldValue).toLowerCase()==='true':e.oldValue||'';
      }
      changes.push({uid:card.uid,card_id:card.card_id,name:card.name,set_id:card.set_id,number:card.number,before,after});
    }
    const group=Utilities.getUuid();
    for(let i=0;i<changes.length;i+=30)appendActivity_([{id:group+'-'+i,group_id:group,occurred_at:now,device_id:'sheet',category:'collection',action:'sheet',details:{changes:changes.slice(i,i+30),unknownBefore:changes.some(c=>!c.before)}}]);
  });
}

function editCatalog_(range) {
  if (range.getLastColumn() <= CAT.dex_kind || range.getColumn() > CAT.trainer_character + 1 ||
      range.getLastRow() < 2) return;
  return withJobLock_(() => {
    const start = Math.max(2, range.getRow());
    const timestamps = range.getSheet().getRange(start, CAT.updated_at + 1, range.getLastRow() - start + 1, 1);
    const now = Date.now();
    timestamps.setValues(timestamps.getValues().map(([ts]) => [Math.max(now, (Number(ts) || 0) + 1)]));
  });
}

function onCatalogSpreadsheetEdit(e) {
  if (e.source.getId() !== props().getProperty(CATALOG_SPREADSHEET_ID)) return;
  const sheet = e.range.getSheet();
  if (sheet.getName() === 'Catalog') return editCatalog_(e.range);
  if (sheet.getName() === 'Sets') return withJobLock_(() => {
    const personal = SpreadsheetApp.openById(props().getProperty(PERSONAL_SPREADSHEET_ID));
    syncSetProgress_(sheet, personal);
  });
}

/** Run by the owner from the menu. The original tabs stay in place. */
function migrateCatalogSpreadsheet() {
  const url = withJobLock_(migrateCatalogSpreadsheet_);
  SpreadsheetApp.getUi().alert('Таблица каталога\n' + url);  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  return url;
}

function migrateCatalogSpreadsheet_() {
  const configured = props().getProperty(CATALOG_SPREADSHEET_ID);
  if (configured) return catalogBook_().getUrl();

  const source = ss();
  const target = SpreadsheetApp.create('Pokémon TCG Catalog');
  console.log('Copying the catalog: ' + target.getUrl());
  target.setSpreadsheetLocale(source.getSpreadsheetLocale());
  target.setSpreadsheetTimeZone(source.getSpreadsheetTimeZone());

  for (const [name, width] of [['Sets', SET_METADATA_WIDTH], ['Dex', 3]]) {
    const from = source.getSheetByName(name);
    const to = name === 'Sets' ? target.getSheets()[0].setName(name) : target.insertSheet(name);
    const height = from.getLastRow();
    if (height > to.getMaxRows()) to.insertRowsAfter(to.getMaxRows(), height - to.getMaxRows());
    const data = from.getRange(1, 1, height, width);
    to.getRange(1, 1, height, width).setNumberFormats(data.getNumberFormats()).setValues(data.getValues());
    to.getRange(1, 1, 1, width).setFontWeight('bold');
    to.setFrozenRows(1);
    verifyCatalogCopy_(from, to, width);
  }
  for (const name of ['Catalog', 'Prices', 'Packs']) {
    const from = source.getSheetByName(name);
    if (!from) throw new Error('В исходной таблице отсутствует лист ' + name);  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    const to = from.copyTo(target).setName(name);
    verifyCatalogCopy_(from, to, from.getLastColumn());
  }

  SpreadsheetApp.flush();
  ScriptApp.newTrigger('onCatalogSpreadsheetEdit').forSpreadsheet(target).onEdit().create();
  props().setProperties({
    [CATALOG_SPREADSHEET_ID]: target.getId(),
    [PERSONAL_SPREADSHEET_ID]: source.getId(),
  });
  return target.getUrl();
}

function verifyCatalogCopy_(source, target, width) {
  const height = source.getLastRow();
  const expectedHeader = COLS[source.getName()].slice(0, width);
  if (height < 1 || target.getLastRow() !== height || target.getLastColumn() !== width ||
      JSON.stringify(target.getRange(1, 1, 1, width).getValues()[0]) !== JSON.stringify(expectedHeader) ||
      JSON.stringify(target.getRange(height, 1, 1, width).getValues()) !==
        JSON.stringify(source.getRange(height, 1, 1, width).getValues())) {
    throw new Error('Копия листа не прошла проверку: ' + source.getName());  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  }
}

/** A manual edit of Binders: uid = binder_id (or a new one) and timestamps, so that the edit reaches the phone. */
function editBinders_(sh, range) {
  if (range.getRow() < 2 || range.getColumn() > BIND.uid) return;
  return withJobLock_(() => {
    const now = Date.now();
    for (let r = range.getRow(); r <= range.getLastRow(); r++) {
      if (!sh.getRange(r, BIND.name + 1).getValue()) continue;
      let id = sh.getRange(r, BIND.binder_id + 1).getValue();
      if (!id) { id = 'b-' + Utilities.getUuid().slice(0, 8); sh.getRange(r, BIND.binder_id + 1).setValue(id); }
      if (!sh.getRange(r, BIND.uid + 1).getValue()) sh.getRange(r, BIND.uid + 1).setValue(id);
      sh.getRange(r, BIND.updated_at + 1, 1, 2).setValues([[now, now]]);
    }
  });
}

/** A manual edit of Incoming: a uid by order, card and variant and timestamps, so that the edit reaches the phone. */
function editIncoming_(sh, range) {
  if (range.getRow() < 2 || range.getColumn() > INC.uid) return;
  return withJobLock_(() => {
    const now = Date.now();
    for (let r = range.getRow(); r <= range.getLastRow(); r++) {
      const id = sh.getRange(r, INC.card_id + 1).getValue();
      if (!id) continue;
      if (!sh.getRange(r, INC.uid + 1).getValue()) {
        const order = sh.getRange(r, INC.order_id + 1).getValue() || 'manual';
        const variant = sh.getRange(r, INC.variant + 1).getValue() || 'normal';
        sh.getRange(r, INC.uid + 1).setValue(incomingUid_(order, id, variant));
      }
      sh.getRange(r, INC.updated_at + 1, 1, 2).setValues([[now, now]]);
    }
  });
}
const incomingUid_ = (order, cardId, variant) => 'inc:' + order + ':' + cardId + ':' + (variant || 'normal');

/** A manual edit of Wishlist: a uid by card and timestamps, so that the edit reaches the phone. */
function editWishlist_(sh, range) {
  // Edits of the service columns (uid … synced_at) are ignored; the appended variant and qty are user edits.
  const column = range.getColumn();
  if (range.getRow() < 2 || (column > WISH.uid && column <= WISH.synced_at + 1)) return;
  return withJobLock_(() => {
    const now = Date.now();
    for (let r = range.getRow(); r <= range.getLastRow(); r++) {
      const id = sh.getRange(r, WISH.card_id + 1).getValue();
      if (!id) continue;
      if (!sh.getRange(r, WISH.uid + 1).getValue()) sh.getRange(r, WISH.uid + 1).setValue('wish:' + id);
      sh.getRange(r, WISH.updated_at + 1, 1, 2).setValues([[now, now]]);
    }
  });
}

function setup() {
  return withJobLock_(setup_);
}

function setup_() {
  wishlistSheet_(); // before the shared loop: a new sheet needs the text format
  incomingSheet_();
  Object.keys(COLS).forEach(ensureSheet_);
  const cards = ss().getSheetByName('Cards');
  ['number', 'dex', 'uid'].forEach(c => cards.getRange(1, CARD[c] + 1, cards.getMaxRows(), 1).setNumberFormat('@'));
  const cat = catalogSheet_('Catalog');
  ['number', 'dex'].forEach(c => cat.getRange(1, CAT[c] + 1, cat.getMaxRows(), 1).setNumberFormat('@'));
  migrateCards_();
  if (!props().getProperty(CATALOG_SPREADSHEET_ID)) migrateCatalog_();
  deduplicateCatalog_();
  fillDex_();

  if (!props().getProperty('SYNC_TOKEN')) props().setProperty('SYNC_TOKEN', Utilities.getUuid());
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'tick')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('tick').timeBased().everyHours(1).create();

  const first = ss().getSheets()[0];
  if (!COLS[first.getName()] && first.getLastRow() === 0) ss().deleteSheet(first);
  tick_(); // the first chunk of the catalog import — right away, under the shared lock
}

/** Recovery after old parallel imports; the source stays in the spreadsheet. */
function deduplicateCatalog_() {
  const sh = catalogSheet_('Catalog');
  const n = sh.getLastRow() - 1;
  if (n < 2) return;
  const rows = sh.getRange(2, 1, n, COLS.Catalog.length).getValues();
  const merged = new Map();
  let duplicates = 0;
  rows.forEach(row => {
    const id = row[CAT.card_id];
    // A race of an old import with a price write could leave a tail without identifiers.
    // It is kept in the backup, but it is not a catalog card.
    if (!id) { duplicates++; return; }
    if (!merged.has(id)) { merged.set(id, row.slice()); return; }
    duplicates++;
    const previous = merged.get(id);
    const newer = Number(row[CAT.updated_at]) >= Number(previous[CAT.updated_at]);
    row.forEach((value, i) => {
      if (value !== '' && value !== null && (newer || previous[i] === '' || previous[i] === null)) previous[i] = value;
    });
  });
  if (!duplicates) return;
  if (!merged.size) throw new Error('Catalog: нет строк с card_id; восстановление остановлено');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  sh.copyTo(catalogBook_()).setName('Catalog_backup_' + Date.now());
  const unique = Array.from(merged.values());
  const now = Date.now();
  unique.forEach(row => { row[CAT.updated_at] = now; });
  sh.getRange(2, 1, unique.length, COLS.Catalog.length).setValues(unique);
  sh.getRange(unique.length + 2, 1, n - unique.length, COLS.Catalog.length).clearContent();
  startJob_('catalog'); // a repeat pass fills the gaps of the old race
}

function ensureSheet_(name) {
  const shared = ['Catalog', 'Sets', 'Prices', 'Packs', 'PriceIds'].includes(name);
  const book = shared ? catalogBook_() : ss();
  const header = name === 'Sets' && props().getProperty(CATALOG_SPREADSHEET_ID)
    ? COLS.Sets.slice(0, SET_METADATA_WIDTH) : COLS[name];
  const sh = book.getSheetByName(name) || book.insertSheet(name);
  if (name === 'Catalog') ensureCatalogDexColumns_(sh);
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}

/** The Wishlist sheet is created when first needed; the number and identifiers are text. */
function wishlistSheet_() {
  const existed = ss().getSheetByName('Wishlist');
  const sh = ensureSheet_('Wishlist');
  if (!existed) ['card_id', 'number', 'uid'].forEach(c => sh.getRange(1, WISH[c] + 1, sh.getMaxRows(), 1).setNumberFormat('@'));
  return sh;
}

/** The Incoming sheet is created when first needed; the number, order and identifiers are text. */
function incomingSheet_() {
  const existed = ss().getSheetByName('Incoming');
  const sh = ensureSheet_('Incoming');
  if (!existed) ['card_id', 'number', 'order_id', 'eta', 'uid'].forEach(c => sh.getRange(1, INC[c] + 1, sh.getMaxRows(), 1).setNumberFormat('@'));
  return sh;
}

/** Old Cards rows (before sync) get a uid and timestamps. */
function migrateCards_() {
  const sh = ss().getSheetByName('Cards');
  const n = sh.getLastRow() - 1;
  if (n < 1) return;
  const rng = sh.getRange(2, CARD.uid + 1, n, 3);
  const now = Date.now();
  rng.setValues(rng.getValues().map(r => r[0] ? r : [Utilities.getUuid(), now, now]));
}

/** The old Catalog sheet was a cache of another format — it is rebuilt from scratch. */
function migrateCatalog_() {
  const sh = catalogSheet_('Catalog');
  if (sh.getLastRow() < 2) return;
  const sample = sh.getRange(2, CAT.set_code + 1).getValue();
  const hasNewLayout = props().getProperty('CATALOG_LAYOUT') === '2';
  if (!hasNewLayout) {
    sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
    props().deleteProperty('LAST_catalog');
    props().deleteProperty('JOB_catalog');
  }
  props().setProperty('CATALOG_LAYOUT', '2');
  return sample;
}

function fillDex_() {
  const sh = ss().getSheetByName('Dex');
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, COLS.Dex.length).clearContent();
  const match = r => `REGEXMATCH(","&Cards!$H$2:$H&",", ","&A${r}&",")`;
  const rows = DEX.map(([n, name, gen], i) => {
    const r = i + 2;
    return [n, name, gen,
      `=SUMPRODUCT(--${match(r)}, Cards!$I$2:$I)`,
      `=IFERROR(INDEX(FILTER(Cards!$B$2:$B&" — "&Cards!$D$2:$D&" #"&Cards!$F$2:$F, ${match(r)}, Cards!$L$2:$L=TRUE, Cards!$I$2:$I>0), 1), "")`];
  });
  sh.getRange(2, 1, rows.length, COLS.Dex.length).setValues(rows);
}

function showToken() {
  SpreadsheetApp.getUi().alert('Токен для приложения (вставить в настройки PWA):\n\n' +  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    props().getProperty('SYNC_TOKEN'));
}

function showStatus() {
  SpreadsheetApp.getUi().alert(JSON.stringify(status_(), null, 2));
}

// ---------- Background jobs ----------

function tick() {
  try { ensureCatalogPushTrigger_(); } catch (err) { console.warn('pushCatalog trigger: ' + err.message); }
  return withJobLock_(tick_);
}

function withJobLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('Фоновая задача уже выполняется. Повторите после её завершения.');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  try { return fn(); }
  finally {
    try { SpreadsheetApp.flush(); }
    finally { lock.releaseLock(); }
  }
}

function tick_() {
  const started = Date.now();
  const deadline = () => Date.now() - started > TIME_BUDGET_MS;
  const catalog = catalogSheet_('Catalog');
  ensureCatalogDexColumns_(catalog);
  try { refreshFx_(); } catch (err) { console.warn('Currency rates: ' + err.message); }
  if (props().getProperty('DEX_METADATA_REVISION') !== DEX_METADATA_REVISION) {
    startJob_('dexMetadata');
    props().setProperty('DEX_METADATA_REVISION', DEX_METADATA_REVISION);
  }
  if (jobDue_('dexMetadata', CATALOG_EVERY_DAYS)) {
    // Leave time for the existing import and price jobs.
    try { stepDexMetadata_(catalog, () => Date.now() - started > 60000); }
    catch (err) { console.warn('Catalog subtypes: ' + err.message); }
  }
  // The illustrator column appeared later: one extra catalog pass fills it for known cards.
  if (props().getProperty('ILLUSTRATOR_REVISION') !== ILLUSTRATOR_REVISION) {
    if (!jobPending_('catalog')) startJob_('catalog');
    props().setProperty('ILLUSTRATOR_REVISION', ILLUSTRATOR_REVISION);
  }
  supplementSpritzeePromo_();
  if (!deadline()) fillPromoImages_(deadline);
  if (jobDue_('catalog', CATALOG_EVERY_DAYS)) stepCatalog_(deadline);
  if (!deadline() && jobDue_('promos', CATALOG_EVERY_DAYS)) stepPromos_(deadline);
  // Prices: product ids → the daily marketplace exports → a history point; an error of one step does not stop the others.
  const guard = (name, fn) => { try { fn(); } catch (err) { console.warn(name + ': ' + err.message); } };
  if (!deadline() && !jobPending_('catalog') && jobDue_('priceIds', PRICE_IDS_EVERY_DAYS)) guard('priceIds', () => stepPriceIds_(deadline));
  if (Date.now() - started < MARKET_START_MS && !jobPending_('catalog') && hasPriceIds_() && jobDue_('market', MARKET_EVERY_DAYS)) guard('market', stepMarket_);
  if (!deadline() && jobPending_('history')) guard('history', () => stepHistory_(deadline));
  if (!deadline() && !jobPending_('catalog') && !jobPending_('priceIds') && jobDue_('prices', PRICES_EVERY_DAYS)) stepPrices_(deadline);
  if (!deadline() && jobDue_('packs', PRICES_EVERY_DAYS)) stepPacks_(deadline);
  // Card finishes (master set): right after the first release, then every 30 days, like prices.
  if (props().getProperty('FINISHES_REVISION') !== FINISHES_REVISION) {
    if (!jobPending_('finishes')) startJob_('finishes');
    props().setProperty('FINISHES_REVISION', FINISHES_REVISION);
  }
  if (!deadline() && !jobPending_('catalog') && jobDue_('finishes', PRICES_EVERY_DAYS)) {
    try { stepFinishes_(deadline); } catch (err) { console.warn('Card finishes: ' + err.message); }
  }
}

function runCatalogNow() { return withJobLock_(() => { startJob_('catalog'); tick_(); }); }
function runPricesNow() { return withJobLock_(() => { startJob_('market'); tick_(); }); }
function runPromosNow() { const r = runPromos_(); SpreadsheetApp.getActive().toast(JSON.stringify(r.energy || {}), 'Промо и энергии'); return r; }  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
function runPromoImagesNow() { return withJobLock_(() => { props().deleteProperty('PROMO_IMG_AT2'); const t = Date.now(); return fillPromoImages_(() => Date.now() - t > 300000); }); }
/** A manual start through the API: the hourly trigger does the work within its own time limit. */
function startPriceJob_(name) { return withJobLock_(() => { if (!jobPending_(name)) startJob_(name); return { jobs: status_() }; }); }
function runPacksNow() { return withJobLock_(() => { startJob_('packs'); stepPacks_(() => false); }); }

function job_(name) { return JSON.parse(props().getProperty('JOB_' + name) || 'null'); }
function saveJob_(name, job) { props().setProperty('JOB_' + name, JSON.stringify(job)); }
function jobPending_(name) { const j = job_(name); return !!(j && (j.queue === null || j.queue.length)); }
function startJob_(name) { saveJob_(name, { queue: null, started: Date.now() }); }

function jobDue_(name, everyDays) {
  if (jobPending_(name)) return true; // running or requested
  const last = Number(props().getProperty('LAST_' + name) || 0);
  if (Date.now() - last > everyDays * 864e5) { startJob_(name); return true; }
  return false;
}

function finishJob_(name) {
  const job=job_(name);
  systemActivity_('job-'+name+'-'+(job.started||Date.now()),'updates','job',{job:name,updated:job.updated||0});
  props().setProperty('LAST_' + name, String(Date.now()));
  saveJob_(name, Object.assign({}, job_(name), { queue: [], finished: Date.now() }));
}

function status_() {
  const fmt = v => v ? new Date(Number(v)).toISOString() : null;
  const out = {};
  ['catalog', 'prices', 'priceIds', 'market', 'history', 'promos', 'packs', 'dexMetadata', 'finishes'].forEach(n => {
    const j = job_(n);
    out[n] = { last: fmt(props().getProperty('LAST_' + n)), pending: j && j.queue ? j.queue.length : (j ? 'старт' : null),  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
      failed: j && j.failed || {}, noPrices: j && j.noPrices || [],
      state: j && j.queue && j.queue.length ? 'pending' : (j && j.finished ? 'finished' : 'idle') };
  });
  out.catalogCards = Math.max(0, catalogSheet_('Catalog').getLastRow() - 1);
  return out;
}

function fetchAllJson_(urls) {
  const resp = UrlFetchApp.fetchAll(urls.map(url => ({ url, muteHttpExceptions: true, headers: ptcgHeaders_(url) })));
  return resp.map(r => {
    if (r.getResponseCode() !== 200) return null;
    try { return JSON.parse(r.getContentText()); } catch (e) { return null; }
  });
}

function ptcgHeaders_(url) {
  const key = props().getProperty('PTCG_API_KEY');
  return key && url.indexOf(PTCG_API) === 0 ? { 'X-Api-Key': key } : {};
}

// --- Catalog: the pokemontcg.io dump from GitHub ---

function ensureCatalogDexColumns_(sheet) {
  if (!sheet) return;
  const width = COLS.Catalog.length;
  const max = sheet.getMaxColumns();
  if (max < width) sheet.insertColumnsAfter(max, width - max);
  // Columns appended to the end later (subtypes, illustrator): fill empty headers, a foreign one is an error.
  const expected = COLS.Catalog.slice(CAT.dex_kind);
  const range = sheet.getRange(1, CAT.dex_kind + 1, 1, expected.length);
  const [current] = range.getValues();
  if (current.some((header, i) => header && header !== expected[i])) {
    throw Error('Catalog: позиции новых колонок уже заняты');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  }
  if (current.some((header, i) => header !== expected[i])) range.setValues([expected]).setFontWeight('bold');
}

// Official checklists and cards where the database omits the name under the card title.
const SHARED_TRAINERS = {
  "boss's orders": {
    'swsh2-154': 'Giovanni', 'swsh2-189': 'Giovanni', 'swsh2-200': 'Giovanni',
    'swsh45-58': 'Lysandre', 'swsh11tg-TG24': 'Lysandre', 'swsh9-132': 'Cyrus', 'swshp-SWSH251': 'Cyrus',
    'sv2-172': 'Ghetsis', 'sv2-248': 'Ghetsis', 'sv2-265': 'Ghetsis',
    'me2pt5-183': 'Corbeau', 'me2pt5-256': 'Corbeau',
  },
  "professor's research": {
    'swsh1-178': 'Professor Magnolia', 'swsh1-201': 'Professor Magnolia',
    'swsh45-60': 'Professor Juniper', 'swshp-SWSH152': 'Professor Juniper',
    'swshp-SWSH178': 'Professor Willow',
    'sv1-189': 'Professor Sada', 'sv1-190': 'Professor Turo',
    'sv1-240': 'Professor Sada', 'sv1-241': 'Professor Turo',
    'sv4pt5-87': 'Professor Sada', 'sv4pt5-88': 'Professor Turo',
    'pgo-78': 'Professor Willow', 'pgo-84': 'Professor Willow',
    'swsh9-147': 'Professor Rowan', 'swsh12pt5-150': 'Professor Rowan',
    'sv8pt5-122': 'Professor Oak', 'sv8pt5-123': 'Professor Elm',
    'sv8pt5-124': 'Professor Rowan', 'sv8pt5-125': 'Professor Sycamore',
    'sv9-155': 'Professor Sada', 'zsv10pt5-85': 'Professor Juniper',
    'svp-221': 'Professor Birch', 'svp-222': 'Professor Kukui', 'svp-223': 'Professor Magnolia',
  },
};

function legacyTrainerCharacter_(name, setId) {
  if (['gym1', 'gym2', 'me55c'].includes(setId) &&
      /^(Blaine|Brock|Erika|Giovanni|Koga|Lt\. Surge|Misty|Sabrina)$/.test(name)) return name;
  if (!/^(?:base\d*|bp|neo\d+|cel25c)$/.test(setId)) return '';
  if (/^(Professor Elm|Professor Oak|Mr\. Fuji)$/.test(name)) return name;
  return /^Impost[eo]r Professor Oak$/.test(name) ? 'Impostor Professor Oak' : '';
}

// For this reprinted card the source dump wrongly says Trainer.
function correctCatalogPokemon_(row) {
  if (row[CAT.card_id] !== 'me55c-69' || priceName_(row[CAT.name]) !== 'erikasjigglypuff') return false;
  if (row[CAT.supertype] === 'Pokémon' && String(row[CAT.dex]) === '39' && !row[CAT.dex_kind]) return false;
  row[CAT.supertype] = 'Pokémon';
  row[CAT.dex] = '39';
  row[CAT.dex_kind] = '';
  return true;
}

function catalogDexMetadata_(card, id, setId) {
  const type = String(card.supertype || card.category || '').toLowerCase();
  const subtypes = (Array.isArray(card.subtypes) ? card.subtypes : [card.trainerType || card.energyType])
    .filter(Boolean).map(priceName_);
  const name = String(card.name || '').trim();
  const title = name.replace(/[’‘]/g, "'");
  if (type === 'energy') {
    if (subtypes.some(s => s === 'special' || s === 'specialenergy')) return ['specialEnergy', ''];
    if (subtypes.some(s => s === 'basic' || s === 'basicenergy') ||
        /^(?:basic\s+)?(?:grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy|\{[GRWLPFDMY]\})\s+energy$/i.test(title)) return ['basicEnergy', ''];
    if (card.rules?.some(rule => /(?:as long as|while) this card is attached/i.test(rule))) return ['specialEnergy', ''];
    return ['', ''];
  }
  if (type !== 'trainer') return ['', ''];
  const legacyTrainer = legacyTrainerCharacter_(title, setId);
  if (legacyTrainer) return ['supporter', legacyTrainer];
  const shared = title.match(/^(boss's orders|professor's research)(?:\s*(?:\(([^)]+)\)|\[([^\]]+)\]))?$/i);
  const promoSupporter = ['svp-219', 'svp-220'].includes(id) && title === "Black Belt's Training";
  if (shared || subtypes.includes('supporter') || promoSupporter) {
    if (shared) return ['supporter', shared[2] || shared[3] || SHARED_TRAINERS[shared[1].toLowerCase()][id] || ''];
    const possessive = name.match(/^(.+?)[’']s\s/);
    return ['supporter', possessive ? possessive[1] : name];
  }
  if (subtypes.includes('stadium') || ['Celebratory Fanfare', 'Paradise Resort'].includes(title)) return ['stadium', ''];
  if (subtypes.some(s => ['pokemontool', 'pokemontoolf', 'tool'].includes(s))) return ['tool', ''];
  // In early sets a regular Trainer card has no subtype, unlike Stadium and Tool.
  const legacyItem = /^(?:base(?:\d+|p)|gym\d+|neo\d+|ecard\d+|cel25c)$/.test(setId) &&
    !subtypes.length && card.rules?.length;
  if (legacyItem || subtypes.some(s => ['item', 'trainer', 'technicalmachine', 'rocketssecretmachine', 'goldenrodgamecorner'].includes(s))) return ['item', ''];
  return [subtypes.length ? 'other' : '', ''];
}

/** A small queue of sets. Only metadata and timestamps of already known cards are updated. */
function stepDexMetadata_(sheet, deadline) {
  const job = job_('dexMetadata');
  const size = sheet.getLastRow() - 1;
  if (size < 1) return;
  const rows = sheet.getRange(2, 1, size, COLS.Catalog.length).getValues();
  const pending = new Map(), corrected = [];
  rows.forEach((row, i) => {
    if (correctCatalogPokemon_(row)) { corrected.push(i); return; }
    if (!row[CAT.card_id] || !/^(trainer|energy)$/i.test(row[CAT.supertype])) return;
    const setId = row[CAT.set_id];
    if (!setId) return;
    const kind = row[CAT.dex_kind];
    if (kind && kind !== 'other' && !(kind === 'supporter' && !row[CAT.trainer_character]) &&
        !(kind === 'item' && legacyTrainerCharacter_(row[CAT.name], setId))) return;
    if (!pending.has(setId)) pending.set(setId, []);
    pending.get(setId).push(i);
  });
  if (job.queue === null) job.queue = [...pending.keys()];
  job.failed = job.failed || {};
  const changed = [], deferred = [];
  const fetchMetadata = (fetch, paths) => {
    try { return fetch(paths); }
    catch (err) { console.warn('Catalog subtypes: ' + err.message); return paths.map(() => null); }
  };
  const retry = id => {
    job.failed[id] = (job.failed[id] || 0) + 1;
    if (job.failed[id] < 3) deferred.push(id);
  };
  const update = (i, card) => {
    const row = rows[i];
    const [kind, character] = catalogDexMetadata_(card, row[CAT.card_id], row[CAT.set_id]);
    if (!kind || (kind === row[CAT.dex_kind] && (!character || row[CAT.trainer_character]))) return;
    row[CAT.dex_kind] = kind;
    if (!row[CAT.trainer_character]) row[CAT.trainer_character] = character;
    changed.push(i);
  };
  while (job.queue.length && !deadline()) {
    const batch = job.queue.slice(0, 12).filter(id => pending.has(id));
    job.queue = job.queue.slice(12);
    if (!batch.length) continue;
    const dumps = fetchMetadata(fetchAllJson_, batch.map(id => `${TCG_DATA}/cards/en/${encodeURIComponent(id)}.json`));
    batch.forEach((id, j) => {
      const cards = new Map((Array.isArray(dumps[j]) ? dumps[j] : []).map(card => [card.id, card]));
      const remaining = pending.get(id).filter(i => {
        const row = rows[i], card = cards.get(row[CAT.card_id]);
        update(i, card || { name: row[CAT.name], supertype: row[CAT.supertype] });
        return !row[CAT.dex_kind] || row[CAT.dex_kind] === 'other' || (row[CAT.dex_kind] === 'supporter' && !row[CAT.trainer_character]);
      });
      const remoteId = Object.keys(PROMO_SETS).find(key => PROMO_SETS[key][0] === id);
      if (!remaining.length) { delete job.failed[id]; return; }
      if (!remoteId) {
        if (!Array.isArray(dumps[j])) retry(id);
        return;
      }
      if (deadline()) { deferred.push(id); return; }
      const remote = fetchMetadata(dexFetch_, ['/sets/' + encodeURIComponent(remoteId)])[0];
      if (!Array.isArray(remote?.cards)) {
        if (!remote?.missing) retry(id);
        return;
      }
      const targets = remaining.flatMap(i => {
        const row = rows[i];
        const matches = remote.cards.filter(card => promoNumber_(card.localId) === promoNumber_(row[CAT.number]) &&
          priceName_(card.name) === priceName_(row[CAT.name]));
        return matches.length === 1 ? [{ i, id: matches[0].id }] : [];
      });
      let failed = false, offset = 0;
      for (; offset < targets.length && !deadline(); offset += 20) {
        const group = targets.slice(offset, offset + 20);
        fetchMetadata(dexFetch_, group.map(target => '/cards/' + encodeURIComponent(target.id))).forEach((card, k) => {
          if (!card) failed = true;
          if (card?.id === group[k].id && card.set?.id === remoteId) update(group[k].i, card);
        });
      }
      if (offset < targets.length) deferred.push(id);
      else if (failed) retry(id);
      else delete job.failed[id];
    });
  }
  if (corrected.length || changed.length) {
    const backup = 'Catalog_backup_dex_metadata';
    const book = catalogBook_();
    if (!book.getSheetByName(backup)) sheet.copyTo(book).setName(backup);
  }
  let latestCorrection = 0;
  corrected.forEach(i => {
    const range = sheet.getRange(i + 2, CAT.supertype + 1, 1, COLS.Catalog.length - CAT.supertype);
    const [values] = range.getValues();
    values[0] = rows[i][CAT.supertype];
    values[CAT.dex - CAT.supertype] = rows[i][CAT.dex];
    values[CAT.dex_kind - CAT.supertype] = '';
    const timestamp = CAT.updated_at - CAT.supertype;
    values[timestamp] = Math.max(Date.now(), (Number(values[timestamp]) || 0) + 1);
    latestCorrection = Math.max(latestCorrection, values[timestamp]);
    range.setValues([values]);
  });
  if (corrected.length) SpreadsheetApp.flush();
  if (changed.length) {
    const start = Math.min(...changed), end = Math.max(...changed) + 1;
    // In one write: pull will not see a new cursor without a subtype. Price columns are kept.
    const range = sheet.getRange(start + 2, CAT.updated_at + 1, end - start, COLS.Catalog.length - CAT.updated_at);
    const tail = range.getValues(), now = Math.max(Date.now(), latestCorrection + 1);
    changed.forEach(i => {
      const values = tail[i - start];
      values[0] = Math.max(now, (Number(values[0]) || 0) + 1);
      values[CAT.dex_kind - CAT.updated_at] = rows[i][CAT.dex_kind];
      const character = CAT.trainer_character - CAT.updated_at;
      if (!values[character]) values[character] = rows[i][CAT.trainer_character];
    });
    range.setValues(tail);
    SpreadsheetApp.flush();
  }
  job.queue.push(...deferred);
  if (!job.queue.length) {
    job.finished = Date.now();
    props().setProperty('LAST_dexMetadata', String(job.finished));
  }
  saveJob_('dexMetadata', job);
}

function stepCatalog_(deadline) {
  const job = job_('catalog');
  if (job.queue === null) {
    const sets = fetchAllJson_([`${TCG_DATA}/sets/en.json`])[0];
    if (!sets) return;
    sets.sort((a, b) => a.releaseDate < b.releaseDate ? 1 : -1);
    writeSets_(sets);
    job.queue = sets.map(s => s.id);
    job.meta = {};
    sets.forEach(s => { job.meta[s.id] = [s.name, s.series, s.ptcgoCode || '']; });
    saveJob_('catalog', job);
  }
  const sh = catalogSheet_('Catalog');
  const n = sh.getLastRow() - 1;
  const known = {};
  if (n > 0) sh.getRange(2, 1, n, 1).getValues().forEach((r, i) => { known[r[0]] = i + 1; });
  // The illustrator of already known cards is backfilled from the same dump (artist); an empty answer erases nothing.
  const artists = n > 0 ? sh.getRange(2, CAT.illustrator + 1, n, 1).getValues() : [];
  const artistRows = [];

  while (job.queue.length && !deadline()) {
    const batch = job.queue.slice(0, 12);
    const res = fetchAllJson_(batch.map(id => `${TCG_DATA}/cards/en/${id}.json`));
    const rows = [], now = Date.now();
    batch.forEach((setId, i) => {
      const [setName, series, code] = job.meta[setId];
      (res[i] || []).forEach(c => {
        const at = known[c.id];
        if (at) {
          const artist = String(c.artist || '').trim();
          if (at !== true && artist && !artists[at - 1][0]) { artists[at - 1][0] = artist; artistRows.push(at - 1); }
          return;
        }
        known[c.id] = true;
        const row = new Array(COLS.Catalog.length).fill('');
        row[CAT.card_id] = c.id; row[CAT.name] = c.name; row[CAT.set_id] = setId;
        row[CAT.set_name] = setName; row[CAT.series] = series; row[CAT.set_code] = code;
        row[CAT.number] = String(c.number); row[CAT.rarity] = c.rarity || ''; row[CAT.supertype] = c.supertype || '';
        row[CAT.dex] = (c.nationalPokedexNumbers || []).join(',');
        row[CAT.image] = (c.images && c.images.small) || '';
        row[CAT.illustrator] = String(c.artist || '').trim();
        row[CAT.updated_at] = now;
        [row[CAT.dex_kind], row[CAT.trainer_character]] = catalogDexMetadata_(c, c.id, setId);
        correctCatalogPokemon_(row);
        rows.push(row);
      });
    });
    if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, COLS.Catalog.length).setValues(rows);
    // failed sets go to the end of the queue, at most three attempts
    const failed = batch.filter((id, i) => !res[i]);
    job.queue = job.queue.slice(batch.length);
    job.retries = job.retries || {};
    failed.forEach(id => { job.retries[id] = (job.retries[id] || 0) + 1; if (job.retries[id] < 3) job.queue.push(id); });
    saveJob_('catalog', job);
  }
  writeIllustrators_(sh, artists, artistRows);
  if (!job.queue.length) finishJob_('catalog');
}

/** Illustrators of known cards: the whole column and row timestamps, so that pull by catalogSince sees the edit. */
function writeIllustrators_(sh, artists, changed) {
  if (!changed.length) return;
  const n = artists.length;
  const times = sh.getRange(2, CAT.updated_at + 1, n, 1).getValues();
  const now = Date.now();
  changed.forEach(i => { times[i][0] = Math.max(now, (Number(times[i][0]) || 0) + 1); });
  sh.getRange(2, CAT.illustrator + 1, n, 1).setValues(artists);
  sh.getRange(2, CAT.updated_at + 1, n, 1).setValues(times);
  SpreadsheetApp.flush();
}

function writeSets_(sets) {
  const sh = catalogSheet_('Sets');
  // The main dump must not delete the additional sets or reduce their completeness.
  if (sh.getLastRow()>1) {
    const old = sh.getRange(2,1,sh.getLastRow()-1,7).getDisplayValues();
    sets = sets.map(s => { const p=old.find(r=>r[0]===s.id); return p && /promo|energ/i.test(p[1]) ? {...s,total:Math.max(s.total,Number(p[5])),printedTotal:Math.max(s.printedTotal||0,Number(p[4]))} : s; });
    old.filter(p=>!sets.some(s=>s.id===p[0])).forEach(p=>sets.push({id:p[0],name:p[1],series:p[2],ptcgoCode:p[3],printedTotal:Number(p[4]),total:Number(p[5]),releaseDate:p[6]}));
  }
  const rows = sets.map(s =>
    [s.id, s.name, s.series, s.ptcgoCode || '', s.printedTotal || s.total, s.total, s.releaseDate]);
  writeSetRows_(sh, 2, rows);
}

function writeSetRows_(sh, start, rows) {
  if (!rows.length) return;
  if (props().getProperty(CATALOG_SPREADSHEET_ID)) {
    sh.getRange(start, 1, rows.length, SET_METADATA_WIDTH).setValues(rows);
    syncSetProgress_(sh);
  } else {
    writeSetProgress_(sh, start, rows);
  }
}

function syncSetProgress_(catalogSets, personalBook = ss()) {
  const personal = personalBook.getSheetByName('Sets');
  const count = catalogSets.getLastRow() - 1;
  const previous = personal.getLastRow() - 1;
  if (count > 0) writeSetProgress_(personal, 2, catalogSets.getRange(2, 1, count, SET_METADATA_WIDTH).getValues());
  if (previous > count) personal.getRange(count + 2, 1, previous - count, COLS.Sets.length).clearContent();
}

function writeSetProgress_(sh, start, rows) {
  const withProgress = rows.map((row, i) => {
    const r = start + i;
    return [...row,
      `=IFERROR(COUNTUNIQUE(FILTER(Cards!$A$2:$A, Cards!$C$2:$C=A${r}, Cards!$I$2:$I>0)), 0)`,
      `=IF(E${r}>0, H${r}/E${r}, 0)`];
  });
  sh.getRange(start, 1, rows.length, COLS.Sets.length).setValues(withProgress);
  sh.getRange(start, COLS.Sets.length, rows.length, 1).setNumberFormat('0%');
}

// --- Prices of cards without a marketplace product id: pokemontcg.io per set, a snapshot in Prices ---
// Its Cardmarket values lag by months, so a card with a product id never takes them: see stepMarket_.

function stepPrices_(deadline) {
  ensureSheet_('Catalog'); ensureSheet_('Prices');
  const job = job_('prices');
  const known = priceIds_();
  const onMarket = id => hasProduct_(known.get(id));
  if (job.queue === null) {
    const cat = catalogSheet_('Catalog');
    if (cat.getLastRow() < 2) return;
    const cards = cat.getRange(2, 1, cat.getLastRow() - 1, CAT.set_id + 1).getValues();
    job.queue = [...new Set(cards.filter(r => r[CAT.card_id] && !onMarket(r[CAT.card_id])).map(r => r[CAT.set_id]).filter(Boolean))];
    job.date = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
    saveJob_('prices', job);
  }
  const sh = catalogSheet_('Catalog');
  const n = sh.getLastRow() - 1;
  if (n < 1) return;
  const ids = sh.getRange(2, 1, n, 1).getValues().map(r => r[0]);
  const rowOf = {};
  ids.forEach((id, i) => { rowOf[id] = i; });
  const width = PRICE_WIDTH;
  const block = sh.getRange(2, PRICE_FROM + 1, n, width).getValues();
  const snapshot = [];
  const deferred = []; // errors are retried in the next run, not dropped from the queue
  job.failed = job.failed || {};
  job.noPrices = job.noPrices || [];
  const now = Date.now();
  const select = 'id,cardmarket,tcgplayer';
  const nz = v => v ? v : '';

  while (job.queue.length && !deadline()) {
    const batch = job.queue.slice(0, 4);
    const urls = batch.map(id => `${PTCG_API}/cards?q=${encodeURIComponent('set.id:' + id)}&pageSize=250&select=${select}`);
    let res;
    try { res = fetchAllJson_(urls); } catch (err) { res = batch.map(() => null); }
    res = res.map(r => r && Array.isArray(r.data) && Number.isFinite(r.totalCount) ? r : null);
    // large sets (>250 cards) — the next pages
    batch.forEach((id, i) => {
      for (let page = 2; res[i] && (page - 1) * 250 < res[i].totalCount; page++) {
        let more;
        try { more = fetchAllJson_([`${urls[i]}&page=${page}`])[0]; } catch (err) { more = null; }
        if (!more || !Array.isArray(more.data) || !more.data.length) { res[i] = null; break; }
        res[i].data = res[i].data.concat(more.data);
      }
    });
    batch.forEach((setId, i) => {
      if (!res[i] || res[i].data.length !== res[i].totalCount) { res[i] = null; return; }
      delete job.failed[setId];
      let priced = false;
      res[i].data.forEach(c => {
        const idx = rowOf[c.id];
        if (idx === undefined || onMarket(c.id)) return;
        const cm = (c.cardmarket && c.cardmarket.prices) || {};
        const tp = (c.tcgplayer && c.tcgplayer.prices) || {};
        const tcgMain = (tp.normal || tp.holofoil || tp['1stEditionHolofoil'] || tp.unlimitedHolofoil || {}).market || '';
        const tcgRev = (tp.reverseHolofoil || {}).market || '';
        const row = [nz(cm.trendPrice), nz(cm.avg30), nz(cm.lowPrice), nz(cm.reverseHoloTrend), tcgMain, tcgRev,
          [c.cardmarket && c.cardmarket.updatedAt, c.tcgplayer && c.tcgplayer.updatedAt].filter(Boolean).join(' / '), now, 'pokemontcg.io', PTCG_API + '/cards/' + c.id];
        if (!row.slice(0, 6).some(v => Number(v) > 0)) return; // do not erase old prices with an empty answer
        priced = true;
        if (block[idx][8] === 'TCGdex' && Number(block[idx][7]) > now - 29 * 864e5) return;
        block[idx] = row;
        if (row[0] || row[4]) snapshot.push([job.date, c.id, row[0], row[1], row[4], 'pokemontcg.io']);
      });
      job.noPrices = job.noPrices.filter(id => id !== setId);
      if (!priced) job.noPrices.push(setId);
    });
    const failed = batch.filter((id, i) => !res[i]);
    job.queue = job.queue.slice(batch.length);
    failed.forEach(id => { job.failed[id] = (job.failed[id] || 0) + 1; deferred.push(id); });
    Utilities.sleep(1500); // pokemontcg.io without a key limits the rate
  }
  sh.getRange(2, PRICE_FROM + 1, n, width).setValues(block);
  if (snapshot.length) {
    const ph = catalogSheet_('Prices');
    ph.getRange(ph.getLastRow() + 1, 1, snapshot.length, COLS.Prices.length).setValues(snapshot);
  }
  job.queue = job.queue.concat(deferred);
  saveJob_('prices', job);
  if (!job.queue.length) finishJob_('prices');
}

// TCGdex: prices of new promos (Cardmarket EUR / TCGplayer USD) and product ids of all cards.
const TCGDEX_API = 'https://api.tcgdex.net/v2/en';
const priceName_ = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const priceNumber_ = s => String(s).toLowerCase().replace(/^0+(?=\d)/, '');
function tcgdexPrice_(card, row) {
  if (!card || !card.set || priceName_(card.name) !== priceName_(row[CAT.name]) ||
      priceName_(card.set.name) !== priceName_(row[CAT.set_name]) ||
      priceNumber_(card.localId) !== priceNumber_(row[CAT.number])) return null;
  const pricing = card.pricing || {}, cm = pricing.cardmarket || {}, tp = pricing.tcgplayer || {};
  const pos = v => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : '';
  const market = keys => keys.map(k => pos((tp[k] || {}).marketPrice)).find(Boolean) || '';
  const eur = cm.unit === 'EUR' && !card.cmIdentityIssue, usd = tp.unit === 'USD';
  const values = [eur ? pos(cm.trend) : '', eur ? pos(cm.avg30) : '', eur ? pos(cm.low) : '',
    // The Cardmarket holo block corresponds to reverse only if such a version exists.
    eur && card.variants && card.variants.reverse ? pos(cm['trend-holo']) : '',
    usd ? market(['normal', 'holofoil', 'unlimited', 'unlimited-holofoil']) : '',
    usd ? market(['reverse-holofoil']) : ''];
  if (!values.some(Boolean) && !card.cmIdentityIssue) return null;
  return values.concat([(card.cmIdentityIssue ? ['CM: неоднозначный товар, исключён'] : eur ? ['CM ' + (cm.updated || '')] : []).concat(usd ? ['TCG ' + (tp.updated || '')] : []).join(' / '),  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    Date.now(), 'TCGdex', TCGDEX_API + '/cards/' + encodeURIComponent(card.id)]);
}
function dexFetch_(paths) {
  const res = UrlFetchApp.fetchAll(paths.map(p => ({url: TCGDEX_API + p, muteHttpExceptions: true})));
  return res.map(r => {
    if (r.getResponseCode() === 404) return { missing: true };
    if (r.getResponseCode() !== 200) return null;
    try { return JSON.parse(r.getContentText()); } catch (err) { return null; }
  });
}
// One Cardmarket product cannot vouch for different numbers of one set.
function verifyDexPrices_(cards, remote) {
  const needed = [...new Set(cards.filter(Boolean).flatMap(c=>remote.cards.filter(p=>p.id!==c.id && priceName_(p.name)===priceName_(c.name)).map(p=>p.id)))];
  const peers = needed.length ? dexFetch_(needed.map(id=>'/cards/'+encodeURIComponent(id))) : [];
  return cards.map(c=>{
    if(!c || !c.pricing?.cardmarket)return c;
    const siblings=remote.cards.filter(p=>p.id!==c.id && priceName_(p.name)===priceName_(c.name));
    const product=c.pricing.cardmarket.idProduct;
    const unsafe=siblings.some(p=>{
      const other=peers[needed.indexOf(p.id)];
      return !other || other.id!==p.id || (product && other.pricing?.cardmarket?.idProduct===product);
    });
    return unsafe?{...c,cmIdentityIssue:true}:c;
  });
}
// ---------- Market prices: product ids → the daily Cardmarket and TCGplayer exports ----------
// A card is matched to its marketplace products once, through TCGdex (PriceIds). After that a refresh of the whole catalog
// is one Cardmarket price guide file and about 220 TCGplayer group files (tcgcsv.com) instead of 21,000 card requests.
const PRICE_ID = colIndex_('PriceIds');
const PRICE_IDS_DAILY = 10000;             // TCGdex card requests per day; the UrlFetch quota is 20,000 for all jobs
const MARKET_START_MS = 90 * 1000;         // a refresh takes up to ~2.5 minutes and is not split: start it early in a run
const MARKET_SOURCE = 'Cardmarket / TCGplayer';
const CM_EXCLUDED = 'CM: неоднозначный товар, исключён';  // cyrillic-ok: catalog data marker, read by the app
// Sets whose TCGdex name differs from the catalog one.
const DEX_SETS = { base1: 'base1', hgss2: 'hgss2', hgss3: 'hgss3', hgss4: 'hgss4', cel25c: 'cel25cc', me55c: '30th-c', fut20: 'fut2020' };
// Reprint sets that TCGdex numbers in its own way (CC001 instead of the number printed on the card): matched by a name found once on both sides.
const RENUMBERED_SETS = ['cel25c', 'me55c'];
const hasProduct_ = e => !!e && !!(Number(e[PRICE_ID.cm_product]) || Number(e[PRICE_ID.tcg_product]) || Number(e[PRICE_ID.tcg_rev_product]));
const utcDate_ = ms => Utilities.formatDate(new Date(ms), 'UTC', 'yyyy-MM-dd');

function hasPriceIds_() { const sh = catalogSheet_('PriceIds'); return !!sh && sh.getLastRow() > 1; }

/** card_id → the PriceIds row; empty while the sheet does not exist. */
function priceIds_() {
  const sh = catalogSheet_('PriceIds'), n = sh ? sh.getLastRow() - 1 : 0;
  return new Map(n > 0 ? sh.getRange(2, 1, n, COLS.PriceIds.length).getValues().filter(r => r[0]).map(r => [r[0], r]) : []);
}

/** Product ids of a TCGdex card. The main printing is chosen in the same order as tcgdexPrice_. */
function productIds_(card) {
  const pricing = (card && card.pricing) || {}, cm = pricing.cardmarket || {}, tp = pricing.tcgplayer || {};
  const id = v => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : '';
  const main = ['normal', 'holofoil', 'unlimited', 'unlimited-holofoil'].map(k => id((tp[k] || {}).productId)).find(Boolean) || '';
  return [id(cm.idProduct), main, id((tp['reverse-holofoil'] || {}).productId), !!(card && card.variants && card.variants.reverse)];
}

/** When to ask TCGdex again: no ids at all — weekly, one marketplace missing — monthly, both known — twice a year. */
function priceIdStale_(entry, now) {
  if (!entry) return true;
  const both = Number(entry[PRICE_ID.cm_product]) && (Number(entry[PRICE_ID.tcg_product]) || Number(entry[PRICE_ID.tcg_rev_product]));
  const days = !hasProduct_(entry) ? PRICE_IDS_EVERY_DAYS - 1 : both ? 180 : 30;
  return now - Number(entry[PRICE_ID.checked_at]) > days * 864e5;
}

function stepPriceIds_(deadline) {
  const cat = catalogSheet_('Catalog'), n = cat ? cat.getLastRow() - 1 : 0;
  if (n < 1) return;
  ensureSheet_('PriceIds');
  const now = Date.now(), known = priceIds_();
  const bySet = new Map();
  cat.getRange(2, 1, n, CAT.number + 1).getValues().forEach(r => {
    if (!r[CAT.card_id] || !r[CAT.set_id]) return;
    if (!bySet.has(r[CAT.set_id])) bySet.set(r[CAT.set_id], []);
    bySet.get(r[CAT.set_id]).push(r);
  });
  const job = job_('priceIds');
  if (job.queue === null) {
    const release = {};
    readSets_(catalogSheet_('Sets')).forEach(r => { release[r[0]] = String(r[6]); });
    job.queue = [...bySet.keys()].filter(id => bySet.get(id).some(r => priceIdStale_(known.get(r[CAT.card_id]), now)))
      .sort((a, b) => (release[b] || '').localeCompare(release[a] || ''));
    job.failed = {}; job.updated = 0;
  }
  const today = utcDate_(now);
  if (job.day !== today) { job.day = today; job.calls = 0; }
  const sets = job.queue.length ? dexFetch_(['/sets'])[0] : [];
  if (!Array.isArray(sets)) { saveJob_('priceIds', job); throw Error('TCGdex: the set list is unavailable, the queue is kept'); }
  const deferred = [];
  let found = 0, changed = false;
  const put = (id, products) => {
    if (products.some(Boolean) && !hasProduct_(known.get(id))) found++;
    known.set(id, [id, ...products, now]); changed = true;
  };
  // An answer without products never erases known ids.
  const blank = r => put(r[CAT.card_id], (known.get(r[CAT.card_id]) || ['', '', '', '', false]).slice(1, 5));
  // An error is retried in the next runs. After five the unanswered cards are left without ids until the next weekly pass,
  // so that one broken card does not hold back the prices of its whole set.
  const retry = id => {
    job.failed[id] = (job.failed[id] || 0) + 1;
    if (job.failed[id] < 5) deferred.push(id);
    else (bySet.get(id) || []).filter(r => priceIdStale_(known.get(r[CAT.card_id]), now)).forEach(blank);
  };
  while (job.queue.length && job.calls < PRICE_IDS_DAILY && !deadline()) {
    const setId = job.queue[0], cards = bySet.get(setId) || [];
    const todo = cards.filter(r => priceIdStale_(known.get(r[CAT.card_id]), now));
    if (!todo.length) { job.queue.shift(); continue; }
    const direct = DEX_SETS[setId] || Object.keys(PROMO_SETS).find(id => PROMO_SETS[id][0] === setId);
    const matches = sets.filter(s => direct ? s.id === direct : priceName_(s.name) === priceName_(cards[0][CAT.set_name]));
    if (matches.length !== 1) { todo.forEach(blank); job.queue.shift(); continue; }
    const remote = dexFetch_(['/sets/' + encodeURIComponent(matches[0].id)])[0];
    if (!remote || !Array.isArray(remote.cards)) { retry(job.queue.shift()); continue; }
    const targets = [], renumbered = RENUMBERED_SETS.includes(setId);
    todo.forEach(r => {
      const name = priceName_(r[CAT.name]);
      const named = remote.cards.filter(c => priceName_(c.name) === name);
      const same = renumbered ? (cards.filter(c => priceName_(c[CAT.name]) === name).length === 1 ? named : [])
        : named.filter(c => priceNumber_(c.localId) === priceNumber_(r[CAT.number]));
      if (same.length === 1) targets.push({ r, id: same[0].id }); else blank(r);
    });
    let failed = false, late = false;
    for (let k = 0; k < targets.length; k += 20) {
      if (deadline() || job.calls >= PRICE_IDS_DAILY) { late = true; break; }
      const batch = targets.slice(k, k + 20);
      job.calls += batch.length;
      dexFetch_(batch.map(t => '/cards/' + encodeURIComponent(t.id))).forEach((card, i) => {
        const { r, id } = batch[i];
        if (card && card.missing) { blank(r); return; }
        if (!card || card.id !== id) { failed = true; return; }
        const products = productIds_(card);
        if (products.slice(0, 3).some(Boolean)) put(r[CAT.card_id], products); else blank(r);
      });
    }
    if (late) break; // answered cards are saved; the rest of the set continues in the next run
    job.queue.shift();
    if (failed) retry(setId); else delete job.failed[setId];
  }
  if (changed) {
    const rows = [...known.values()];
    catalogSheet_('PriceIds').getRange(2, 1, rows.length, COLS.PriceIds.length).setValues(rows);
    SpreadsheetApp.flush();
  }
  job.updated = (job.updated || 0) + found;
  job.queue = job.queue.concat(deferred);
  saveJob_('priceIds', job);
  if (job.queue.length) return;
  finishJob_('priceIds');
  if (job.updated && !jobPending_('market')) startJob_('market'); // newly matched cards get a price right away
}

/** TCGplayer market prices of the needed products: product id → { subtype: price }. A failed group is just missing. */
function tcgMarket_(needed) {
  const groups = fetchJson_(TCGCSV + '/groups').results || [];
  const out = new Map();
  let failed = 0;
  for (let i = 0; i < groups.length; i += 10) {
    const urls = groups.slice(i, i + 10).map(g => ({ url: TCGCSV + '/' + g.groupId + '/prices', muteHttpExceptions: true }));
    let responses;
    try { responses = UrlFetchApp.fetchAll(urls); } catch (err) { failed += urls.length; continue; }
    responses.forEach(r => {
      let rows;
      try { rows = r.getResponseCode() === 200 ? JSON.parse(r.getContentText()).results : null; } catch (err) { rows = null; }
      if (!Array.isArray(rows)) { failed++; return; }
      rows.forEach(p => {
        if (!needed.has(p.productId) || !(Number(p.marketPrice) > 0)) return;
        if (!out.has(p.productId)) out.set(p.productId, {});
        out.get(p.productId)[p.subTypeName] = Number(p.marketPrice);
      });
    });
    Utilities.sleep(500); // tcgcsv.com asks for about 100 ms per request
  }
  return { prices: out, failed, groups: groups.length };
}

/** The dates of the previous marketplace values: { cm: 'CM …', tcg: 'TCG …' } from "CM a / TCG b" or "a / b" of pokemontcg.io. */
function priceDates_(text) {
  const parts = String(text || '').split(' / ').map(p => p.trim());
  const named = tag => parts.find(p => p.indexOf(tag) === 0) || '';
  const plain = parts.length === 2 && parts.every(p => /^\d{4}/.test(p));
  return plain ? { cm: 'CM ' + parts[0], tcg: 'TCG ' + parts[1] } : { cm: named('CM'), tcg: named('TCG') };
}

/** Prices of the whole catalog from both exports; a value missing in an export keeps the previous one with its old date. */
function stepMarket_() {
  const sh = catalogSheet_('Catalog'), n = sh ? sh.getLastRow() - 1 : 0;
  if (n < 1) return;
  const now = Date.now(), ids = priceIds_(), job = job_('market');
  let guide, tcg;
  try {
    const file = fetchJson_(CM_PRICE_GUIDE);
    if (!Array.isArray(file.priceGuides) || !file.priceGuides.length) throw Error('Cardmarket: an empty price guide');
    guide = { date: /^\d{4}-\d{2}-\d{2}/.test(file.createdAt) ? file.createdAt.slice(0, 10) : utcDate_(now),
      prices: new Map(file.priceGuides.map(p => [p.idProduct, p])) };
    const needed = new Set([...ids.values()].flatMap(e => [Number(e[PRICE_ID.tcg_product]), Number(e[PRICE_ID.tcg_rev_product])]).filter(Boolean));
    tcg = tcgMarket_(needed);
  } catch (err) {
    job.error = String((err && err.message) || err);
    saveJob_('market', job); // stays pending: the next hourly run repeats it, the previous prices are intact
    return;
  }
  const cards = sh.getRange(2, 1, n, CAT.set_id + 1).getValues();
  const block = sh.getRange(2, PRICE_FROM + 1, n, PRICE_WIDTH).getValues();
  // One Cardmarket product cannot vouch for different cards of one set. While some cards of a set are not matched yet,
  // a shared product may go unnoticed: such a set keeps its previous prices.
  const owners = new Map(), waiting = new Set();
  cards.forEach(r => {
    const e = ids.get(r[CAT.card_id]);
    if (!e) { waiting.add(r[CAT.set_id]); return; }
    const key = r[CAT.set_id] + ':' + Number(e[PRICE_ID.cm_product]);
    owners.set(key, (owners.get(key) || 0) + 1);
  });
  const pos = v => Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v) * 100) / 100 : '';
  const at = name => CAT[name] - PRICE_FROM;
  const cmDate = 'CM ' + guide.date, tcgDate = 'TCG ' + utcDate_(now);
  let updated = 0;
  cards.forEach((r, i) => {
    const e = ids.get(r[CAT.card_id]);
    if (!hasProduct_(e) || waiting.has(r[CAT.set_id])) return;
    const row = block[i], dates = priceDates_(row[at('prices_at')]);
    const product = Number(e[PRICE_ID.cm_product]), g = guide.prices.get(product);
    let fresh = false;
    if (product && owners.get(r[CAT.set_id] + ':' + product) > 1) {
      ['cm_trend', 'cm_avg30', 'cm_low', 'cm_rev_trend'].forEach(k => { row[at(k)] = ''; });
      fresh = dates.cm !== CM_EXCLUDED; dates.cm = CM_EXCLUDED;
    } else if (g && (pos(g.trend) || pos(g.avg30) || pos(g.low))) {
      row[at('cm_trend')] = pos(g.trend); row[at('cm_avg30')] = pos(g.avg30); row[at('cm_low')] = pos(g.low);
      // The holo fields of a product are the reverse price only if the card has such a printing.
      row[at('cm_rev_trend')] = e[PRICE_ID.reverse] === true ? pos(g['trend-holo']) : '';
      dates.cm = cmDate; fresh = true;
    }
    const main = tcg.prices.get(Number(e[PRICE_ID.tcg_product])) || {};
    const reverse = tcg.prices.get(Number(e[PRICE_ID.tcg_rev_product])) || {};
    const market = ['Normal', 'Holofoil', 'Unlimited', 'Unlimited Holofoil'].map(k => pos(main[k])).find(Boolean) || '';
    const reverseMarket = pos(reverse['Reverse Holofoil']);
    if (market || reverseMarket) {
      row[at('tcg_market')] = market; row[at('tcg_rev_market')] = reverseMarket;
      dates.tcg = tcgDate; fresh = true;
    }
    if (!fresh) return;
    row[at('prices_at')] = [dates.cm, dates.tcg].filter(Boolean).join(' / ');
    row[at('updated_at')] = Math.max(now, (Number(row[at('updated_at')]) || 0) + 1);
    row[at('price_source')] = MARKET_SOURCE; row[at('price_url')] = Number(e[PRICE_ID.tcg_product]) ? 'https://www.tcgplayer.com/product/' + e[PRICE_ID.tcg_product] : '';
    updated++;
  });
  if (updated) {
    // The first refresh replaces the prices of the previous source: one copy of the catalog stays in the spreadsheet.
    const book = catalogBook_(), backup = 'Catalog_backup_prices';
    if (!book.getSheetByName(backup)) sh.copyTo(book).setName(backup);
    sh.getRange(2, PRICE_FROM + 1, n, PRICE_WIDTH).setValues(block);
    SpreadsheetApp.flush();
  }
  saveJob_('market', { queue: [], started: job.started, updated, failed: tcg.failed ? { tcgcsv: tcg.failed } : {} });
  finishJob_('market');
  if (waiting.size && !jobPending_('priceIds')) startJob_('priceIds'); // cards added since the last weekly pass
  // An export that stopped updating must not draw a flat line: its values stay in the catalog but give no history point.
  const cmLive = now - Date.parse(guide.date) < 4 * 864e5;
  if (updated) saveJob_('history', { queue: null, started: now, date: utcDate_(now), cm: cmLive ? cmDate : '', tcg: tcgDate });
}

// ---------- Price history: one R2 file per set, the last three months ----------
// GET the set's file from the Worker (with the token — past the edge cache), add the point of this refresh, drop old points,
// PUT it back. Only values dated by this refresh get in, so a stale price never draws a line. A repeat replaces the same date.
// File: { set, dates: ['2026-12-27', …], cards: { id: { c: [cents, …], r: […], t: […], u: […] } } } — Cardmarket (trend or the
// 30-day average) and its reverse in euro cents, TCGplayer and its reverse in dollar cents; 0 — no price on that date.
const HISTORY_SERIES = ['c', 'r', 't', 'u'];

function historyPoint_(row, job) {
  const cents = k => Math.round((Number(row[CAT[k]]) || 0) * 100);
  const dates = priceDates_(row[CAT.prices_at]);
  const cm = !!job.cm && dates.cm === job.cm, tcg = dates.tcg === job.tcg;
  return { c: cm ? cents('cm_trend') || cents('cm_avg30') : 0, r: cm ? cents('cm_rev_trend') : 0,
    t: tcg ? cents('tcg_market') : 0, u: tcg ? cents('tcg_rev_market') : 0 };
}

function mergeHistory_(old, setId, date, points) {
  const cutoff = utcDate_(Date.parse(date) - HISTORY_DAYS * 864e5);
  const valid = old && Array.isArray(old.dates) && old.cards && typeof old.cards === 'object';
  const past = valid ? old.dates.map((d, i) => ({ d, i })).filter(x => x.d >= cutoff && x.d !== date) : [];
  const slots = past.concat({ d: date, i: -1 }).sort((a, b) => a.d < b.d ? -1 : 1);
  const cards = {};
  new Set([...Object.keys(valid ? old.cards : {}), ...Object.keys(points)]).forEach(id => {
    const before = (valid && old.cards[id]) || {}, card = {};
    HISTORY_SERIES.forEach(k => {
      const line = slots.map(x => x.i < 0 ? (points[id] || {})[k] || 0 : (before[k] || [])[x.i] || 0);
      if (line.some(Boolean)) card[k] = line;
    });
    if (Object.keys(card).length) cards[id] = card;
  });
  return { set: setId, dates: slots.map(x => x.d), cards };
}

function stepHistory_(deadline) {
  const job = job_('history'), config = catalogPushConfig_();
  if (!config) { finishJob_('history'); return; } // no Worker (self-hosted): the app shows "no history yet"
  const sh = catalogSheet_('Catalog');
  const sets = new Map();
  sh.getRange(2, 1, sh.getLastRow() - 1, CAT.updated_at + 1).getValues().forEach(r => {
    if (!/^[a-z0-9]{1,16}$/.test(r[CAT.set_id])) return;
    const point = historyPoint_(r, job);
    if (!sets.has(r[CAT.set_id])) sets.set(r[CAT.set_id], {});
    if (HISTORY_SERIES.some(k => point[k])) sets.get(r[CAT.set_id])[r[CAT.card_id]] = point;
  });
  if (job.queue === null) { job.queue = [...sets.keys()].filter(id => Object.keys(sets.get(id)).length); job.failed = {}; job.updated = 0; }
  const deferred = [], url = id => config.url + '/api/price-history/' + id;
  const auth = { Authorization: 'Bearer ' + config.token };
  while (job.queue.length && !deadline()) {
    const batch = job.queue.splice(0, 10);
    let read, wrote = [];
    try { read = UrlFetchApp.fetchAll(batch.map(id => ({ url: url(id), headers: auth, muteHttpExceptions: true }))); } catch (err) { read = []; }
    // Only a clear "no file yet" starts a new one: any other error must not replace three months with one point.
    const ready = batch.map((id, i) => {
      const code = read[i] ? read[i].getResponseCode() : 0;
      if (code !== 200 && code !== 404) return null;
      let old = null;
      if (code === 200) { try { old = JSON.parse(read[i].getContentText()); } catch (err) { return null; } }
      return { id, bytes: Utilities.newBlob(JSON.stringify(mergeHistory_(old, id, job.date, sets.get(id) || {}))).getBytes() };
    }).filter(Boolean);
    try {
      wrote = ready.length ? UrlFetchApp.fetchAll(ready.map(x => ({ url: url(x.id), method: 'put', contentType: 'application/json', payload: x.bytes,
        muteHttpExceptions: true, headers: { ...auth, 'X-Content-SHA256': sha256Hex_(x.bytes) } }))) : [];
    } catch (err) { wrote = []; }
    const done = new Set(ready.filter((x, i) => wrote[i] && wrote[i].getResponseCode() === 200).map(x => x.id));
    job.updated += done.size;
    Utilities.sleep(4000); // the zone rule allows 50 API requests per 10 s from one address
    batch.filter(id => !done.has(id)).forEach(id => { job.failed[id] = (job.failed[id] || 0) + 1; if (job.failed[id] < 24) deferred.push(id); });
  }
  job.queue = job.queue.concat(deferred);
  saveJob_('history', job);
  if (!job.queue.length) finishJob_('history');
}

// English promos of physical cards; Pocket is not part of the collection.
// Additional TCGdex sets: promos and basic energy sets (in pokemon-tcg-data SVE is incomplete, MEE is missing).
const PROMO_SETS = {miscp:['miscp','MISCP'],basep:['basep','PR'],wp:['wp','W'],np:['np','PR-NP'],dpp:['dpp','DP'],hgssp:['hsp','HGSS'],bwp:['bwp','BW'],xyp:['xyp','XY'],smp:['smp','SM'],swshp:['swshp','SWSH'],svp:['svp','SVP'],mep:['mep','MEP'],sve:['sve','SVE'],mee:['mee','MEE']};
// The number without leading zeros, as in pokemon-tcg-data (sve-1 … sve-16 are already in the catalog).
const UNPADDED_SETS = ['svp', 'sve', 'mee'];
const promoNumber_ = n => String(n).toUpperCase().replace(/^(SWSH|HGSS|SVP|MEP|SM|XY|BW|DP)/,'').replace(/^0+(?=\d)/,'');
function promoCatalogRow_(card, remote) {
  const mapping = card && card.set && PROMO_SETS[card.set.id];
  if (!mapping || !card.localId || !card.name || card.id !== card.set.id + '-' + card.localId) return null;
  const row = Array(COLS.Catalog.length).fill('');
  const number = UNPADDED_SETS.includes(card.set.id) ? promoNumber_(card.localId) : String(card.localId);
  row[CAT.card_id] = mapping[0]+'-'+number; row[CAT.name] = card.name; row[CAT.set_id] = mapping[0];
  row[CAT.set_name] = card.set.name; row[CAT.series] = remote?.serie?.name || (card.set.id==='mep'?'Mega Evolution':''); row[CAT.set_code] = mapping[1];
  row[CAT.number] = number; row[CAT.rarity] = card.rarity || (/energ/i.test(card.set.name) ? '' : 'Promo');
  row[CAT.supertype] = card.category === 'Pokemon' ? 'Pokémon' : card.category || '';
  row[CAT.dex] = (card.dexId || []).join(','); row[CAT.image] = card.image ? card.image + '/low.webp' : '';
  row[CAT.illustrator] = String(card.illustrator || '').trim();
  row[CAT.updated_at] = Date.now();
  [row[CAT.dex_kind], row[CAT.trainer_character]] = catalogDexMetadata_(card, row[CAT.card_id], mapping[0]);
  const price = tcgdexPrice_(card, row);
  if (price) price.forEach((v,i) => { row[PRICE_FROM+i] = v; });
  return row;
}

// TCGdex #2599 contains MEP 115, but the public API skips this number for now.
// The card and image were checked against https://limitlesstcg.com/cards/MEP/115.
function supplementSpritzeePromo_() {
  const key = 'CATALOG_MEP_115';
  if (props().getProperty(key)) return;
  const sets = catalogSheet_('Sets');
  const catalog = catalogSheet_('Catalog');
  if (!sets || sets.getLastRow() < 2 || !catalog || catalog.getLastRow() < 2) return;
  const values = sets.getRange(2, 1, sets.getLastRow() - 1, 6).getValues();
  const index = values.findIndex(row => row[0] === 'mep');
  if (index < 0) return;
  const id = 'mep-115';
  const exists = catalog.getRange(2, 1, catalog.getLastRow() - 1, 1)
    .createTextFinder(id).matchEntireCell(true).findNext();
  if (!exists) {
    const row = promoCatalogRow_({
      id, localId: '115', name: 'Spritzee', category: 'Pokemon', dexId: [682],
      set: { id: 'mep', name: values[index][1] },
    });
    row[CAT.image] = 'https://images.scrydex.com/pokemon/mep-115/small';
    catalog.getRange(catalog.getLastRow() + 1, 1, 1, COLS.Catalog.length).setValues([row]);
  }
  const count = catalog.getRange(2, CAT.set_id + 1, catalog.getLastRow() - 1, 1)
    .getValues().filter(row => row[0] === 'mep').length;
  const [, , , , printed, total] = values[index];
  if (count > Number(printed) || count > Number(total)) {
    sets.getRange(index + 2, 5, 1, 2).setValues([[Math.max(count, Number(printed) || 0), Math.max(count, Number(total) || 0)]]);
    if (props().getProperty(CATALOG_SPREADSHEET_ID)) syncSetProgress_(sets);
  }
  SpreadsheetApp.flush();
  props().setProperty(key, '1');
}

// TCGdex has no images for some promos (all of MEP, part of SVP/SM/SWSH…): take scrydex by card_id.
// For a nonexistent number scrydex returns a card back — such ones are skipped. Once a day, only empty images.
// scrydex takes the number without leading zeros: mep-079 → mep-79 (for mep-079 it returns a card back).
const PROMO_IMG = id => 'https://images.scrydex.com/pokemon/' + encodeURIComponent(String(id).replace(/-0+(?=\d)/, '-')) + '/small';
const CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283';
const md5Hex_ = bytes => Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes).map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
function fillPromoImages_(deadline) {
  const key = 'PROMO_IMG_AT2';
  if (Date.now() - Number(props().getProperty(key) || 0) < 864e5) return { skipped: true };
  const cat = catalogSheet_('Catalog');
  if (!cat || cat.getLastRow() < 2) return { skipped: true };
  const promo = new Set(Object.values(PROMO_SETS).map(m => m[0]));
  const ids = cat.getRange(2, 1, cat.getLastRow() - 1, COLS.Catalog.length).getValues();
  const todo = [];
  ids.forEach((r, i) => { if (promo.has(r[CAT.set_id]) && r[CAT.card_id] && !String(r[CAT.image] || '').trim()) todo.push({ row: i + 2, id: String(r[CAT.card_id]) }); });
  let filled = 0, missing = 0;
  for (let k = 0; k < todo.length; k += 20) {
    if (deadline()) return { filled, missing, left: todo.length - k };   // the next run finishes it
    const batch = todo.slice(k, k + 20);
    let res;
    try { res = UrlFetchApp.fetchAll(batch.map(t => ({ url: PROMO_IMG(t.id), muteHttpExceptions: true }))); } catch (err) { return { filled, missing, error: String(err) }; }
    const now = Date.now();
    batch.forEach((t, i) => {
      const r = res[i];
      if (!r || r.getResponseCode() !== 200 || md5Hex_(r.getContent()) === CARD_BACK_MD5) { missing++; return; }
      cat.getRange(t.row, CAT.image + 1).setValue(PROMO_IMG(t.id));
      cat.getRange(t.row, CAT.updated_at + 1).setValue(now);   // so that pull returns the row to the app
      filled++;
    });
  }
  props().setProperty(key, String(Date.now()));
  return { filled, missing };
}

function stepPromos_(deadline) {
  const job = job_('promos');
  if (job.queue === null) { try { importUnnumberedEnergy_(); } catch (err) { console.warn('unnumbered energies: ' + err); } job.queue=Object.keys(PROMO_SETS).reverse();job.failed={};job.cursor=null;saveJob_('promos',job); }
  const sh=catalogSheet_('Catalog');
  const known=new Set((sh.getLastRow()>1?sh.getRange(2,1,sh.getLastRow()-1,COLS.Catalog.length).getValues():[]).map(r=>r[CAT.set_id]+':'+promoNumber_(r[CAT.number])));
  const deferred=[];
  while(job.queue.length && !deadline()) {
    const id=job.queue[0], mapping=PROMO_SETS[id], remote=dexFetch_(['/sets/'+id])[0];
    if (!mapping || !remote || remote.id!==id || !Array.isArray(remote.cards)) {
      deferred.push(job.queue.shift());job.failed[id]=(job.failed[id]||0)+1;continue;
    }
    const sets=catalogSheet_('Sets'), values=sets.getRange(2,1,sets.getLastRow()-1,7).getDisplayValues();
    const index=values.findIndex(r=>r[0]===mapping[0]), r=index<0?sets.getLastRow()+1:index+2, old=values[index];
    const total=Math.max(remote.cards.length,Number(old?.[5])||0);
    writeSetRows_(sets, r, [[mapping[0],old?.[1]||remote.name,old?.[2]||remote.serie?.name||'',old?.[3]||mapping[1],total,total,(remote.releaseDate||'').replace(/-/g,'/')]]);
    let offset=job.cursor?.set===id?job.cursor.offset:0, failed=job.cursor?.set===id?!!job.cursor.failed:false;
    while(offset<remote.cards.length && !deadline()) {
      const batch=remote.cards.slice(offset,offset+20).filter(c=>!known.has(mapping[0]+':'+promoNumber_(c.localId)));
      const results=batch.length?verifyDexPrices_(dexFetch_(batch.map(c=>'/cards/'+encodeURIComponent(c.id))),remote):[];
      const rows=[],history=[];
      batch.forEach((c,i)=>{
        const card=results[i], row=card?.id===c.id?promoCatalogRow_(card,remote):null;
        if(!row){failed=true;return;}
        const key=mapping[0]+':'+promoNumber_(row[CAT.number]);if(known.has(key))return;
        known.add(key);rows.push(row);
        if(row[CAT.price_source])history.push([Utilities.formatDate(new Date(),'UTC','yyyy-MM-dd'),row[0],row[CAT.cm_trend],row[CAT.cm_avg30],row[CAT.tcg_market],'TCGdex']);
      });
      if(rows.length)sh.getRange(sh.getLastRow()+1,1,rows.length,COLS.Catalog.length).setValues(rows);
      if(history.length){const ph=catalogSheet_('Prices');ph.getRange(ph.getLastRow()+1,1,history.length,COLS.Prices.length).setValues(history);}
      offset+=20;job.cursor={set:id,offset,failed};saveJob_('promos',job);
    }
    if(offset<remote.cards.length)break;
    job.queue.shift();job.cursor=null;
    if(failed){deferred.push(id);job.failed[id]=(job.failed[id]||0)+1;}else delete job.failed[id];
  }
  job.queue=job.queue.concat(deferred);saveJob_('promos',job);
  if(!job.queue.length)finishJob_('promos');
}
// Unnumbered basic energies were printed in boosters of several years; the card has only the © year — it matches
// the release year of the set TCGplayer puts them in. Neither pokemon-tcg-data nor TCGdex knows them:
// we take TCGplayer products (tcgcsv) — the image and the market price. card_id = <set>-energy-<type>, the number is empty.
const UNNUMBERED_ENERGY = [{ group: 1863, set: 'sm1' }, { group: 2377, set: 'sm9' }, { group: 2585, set: 'swsh1' }, { group: 2948, set: 'swsh9' }];
const ENERGY_TYPE_RE = /^(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy) Energy(?: \(\d{4} Unnumbered\))?$/;
function unnumberedEnergyRows_(products, prices, set, now) {
  const market = {};
  (prices || []).forEach(p => { if (Number(p.marketPrice) > 0 && (!market[p.productId] || p.subTypeName === 'Normal')) market[p.productId] = Number(p.marketPrice); });
  return (products || []).flatMap(p => {
    const m = String(p.name || '').match(ENERGY_TYPE_RE);
    if (!m || (p.extendedData || []).some(e => e.name === 'Number' && String(e.value).trim())) return [];
    const row = Array(COLS.Catalog.length).fill('');
    row[CAT.card_id] = set.id + '-energy-' + m[1].toLowerCase(); row[CAT.name] = m[1] + ' Energy';
    row[CAT.set_id] = set.id; row[CAT.set_name] = set.name; row[CAT.series] = set.series; row[CAT.set_code] = set.code;
    row[CAT.number] = ''; row[CAT.rarity] = 'Common'; row[CAT.supertype] = 'Energy'; row[CAT.dex_kind] = 'basicEnergy';
    row[CAT.image] = String(p.imageUrl || '').replace(/_200w\.jpg$/, '_400w.jpg');
    row[CAT.updated_at] = now;
    if (market[p.productId]) {
      row[CAT.tcg_market] = market[p.productId]; row[CAT.prices_at] = 'TCG ' + Utilities.formatDate(new Date(now), 'UTC', 'yyyy-MM-dd');
      row[CAT.price_source] = 'TCGplayer'; row[CAT.price_url] = p.url || '';
    }
    return [row];
  });
}
/** Adds new unnumbered energies and refreshes the price of already added ones. A repeat run makes no duplicates. */
function importUnnumberedEnergy_() {
  const setSheet = catalogSheet_('Sets'), sh = catalogSheet_('Catalog');
  if (!setSheet || setSheet.getLastRow() < 2 || !sh) return { skipped: true };
  const sets = {};
  setSheet.getRange(2, 1, setSheet.getLastRow() - 1, 4).getDisplayValues().forEach(r => { sets[r[0]] = { id: r[0], name: r[1], series: r[2], code: r[3] }; });
  const todo = UNNUMBERED_ENERGY.filter(e => sets[e.set]);
  const resp = UrlFetchApp.fetchAll(todo.flatMap(e => ['/products', '/prices'].map(x => ({ url: TCGCSV + '/' + e.group + x, muteHttpExceptions: true }))));
  const n = sh.getLastRow() - 1, rowOf = {};
  if (n > 0) sh.getRange(2, 1, n, 1).getValues().forEach((r, i) => { rowOf[r[0]] = i + 2; });
  const now = Date.now(), date = Utilities.formatDate(new Date(now), 'UTC', 'yyyy-MM-dd');
  const added = [], history = [];
  let updated = 0, failed = 0;
  todo.forEach((e, j) => {
    const a = resp[2 * j], b = resp[2 * j + 1];
    if (!a || !b || a.getResponseCode() !== 200 || b.getResponseCode() !== 200) { failed++; return; }
    unnumberedEnergyRows_(JSON.parse(a.getContentText()).results, JSON.parse(b.getContentText()).results, sets[e.set], now).forEach(row => {
      const at = rowOf[row[CAT.card_id]];
      if (row[CAT.tcg_market]) history.push([date, row[CAT.card_id], '', '', row[CAT.tcg_market], 'TCGplayer']);
      if (!at) { added.push(row); rowOf[row[CAT.card_id]] = -1; return; }
      if (at < 0 || !row[CAT.tcg_market]) return;   // an empty answer does not erase the previous price
      const cur = sh.getRange(at, PRICE_FROM + 1, 1, PRICE_WIDTH).getValues()[0];
      cur[CAT.tcg_market - PRICE_FROM] = row[CAT.tcg_market]; cur[CAT.prices_at - PRICE_FROM] = row[CAT.prices_at];
      cur[CAT.updated_at - PRICE_FROM] = now; cur[CAT.price_source - PRICE_FROM] = 'TCGplayer'; cur[CAT.price_url - PRICE_FROM] = row[CAT.price_url];
      sh.getRange(at, PRICE_FROM + 1, 1, PRICE_WIDTH).setValues([cur]); updated++;
    });
  });
  if (added.length) sh.getRange(sh.getLastRow() + 1, 1, added.length, COLS.Catalog.length).setValues(added);
  if (history.length) { const ph = catalogSheet_('Prices'); ph.getRange(ph.getLastRow() + 1, 1, history.length, COLS.Prices.length).setValues(history); }
  return { added: added.length, updated, failed };
}
function runPromos_() {
  return withJobLock_(() => { ensureCatalogDexColumns_(catalogSheet_('Catalog')); supplementSpritzeePromo_(); const energy = importUnnumberedEnergy_();if (!jobPending_('promos')) startJob_('promos'); const start=Date.now();stepPromos_(()=>Date.now()-start>20000);return {jobs:status_(),energy}; });
}

// ---------- Sync API ----------

// The public catalog and price ranks: doGet returns the same JSON (the Worker fallback) and pushCatalog sends it.
function publicCatalog_(book) {
  const dex = book.getSheetByName('Dex');
  return {
    ok: true,
    ...readCatalog_(book.getSheetByName('Catalog'), 0),
    sets: readSets_(book.getSheetByName('Sets')),
    dex: dex.getRange(2, 1, dex.getLastRow() - 1, 3).getValues(),
    packs: packsSnapshot_(book.getSheetByName('Packs')),
    ...fxSnapshot_(),
  };
}
function publicRanks_(book) { return { ranks: catalogRanks_(book.getSheetByName('Catalog')) }; }

// The catalog image index for the Worker mirror (/img/ pulls only these): URL stems without the scheme and without
// the size/extension, space-separated. The same regex is IMAGE_STEM in worker/index.js (tools/test_mirror.py checks).
const IMAGE_STEM = /(?:_hires\.png|\.png|\/(?:small|medium|large)|\/(?:low|high)\.(?:webp|png|jpg))$/;
function publicImageKeys_(book) {
  const cat = book.getSheetByName('Catalog');
  const count = cat.getLastRow() - 1;
  const urls = count > 0 ? cat.getRange(2, CAT.image + 1, count, 1).getValues().map(r => String(r[0])) : [];
  return { stems: imageStems_(urls) };
}
function imageStems_(urls) {
  const stems = new Set();
  urls.forEach(url => {
    const m = /^https:\/\/([a-z0-9.-]+\/[A-Za-z0-9_.!?\/-]+)$/.exec(url);
    const stem = m && m[1].replace(IMAGE_STEM, '');
    if (stem && stem !== m[1]) stems.add(stem);
  });
  return ' ' + [...stems].join(' ') + ' ';
}

// Heavy calls (catalog, price-rank and image-index snapshots; reading an old share link)
// are accepted only with the Worker secret: Script Property CATALOG_PUSH_TOKEN (= the Worker secret of the same name).
// The secret comes in the POST body (key), never in the URL. Without the secret everything works as before (self-hosted, no Worker).
function workerKeyOk_(key) {
  const secret = props().getProperty('CATALOG_PUSH_TOKEN');
  if (!secret) return true;
  if (typeof key !== 'string' || !key || key.length > 512) return false;
  const a = sha256Hex_(Utilities.newBlob(key).getBytes()), b = sha256Hex_(Utilities.newBlob(secret).getBytes());
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const SNAPSHOTS = { catalog: publicCatalog_, priceRanks: publicRanks_, imageKeys: publicImageKeys_ };
function catalogSnapshot_(which) {
  const id = props().getProperty(CATALOG_SPREADSHEET_ID);
  if (!id || !Object.prototype.hasOwnProperty.call(SNAPSHOTS, which)) return { ok: false, error: 'catalog unavailable' };
  return SNAPSHOTS[which](SpreadsheetApp.openById(id));
}

function doGet(e) {
  const which = ['catalog', 'priceRanks', 'imageKeys'].find(k => e?.parameter?.[k] === '1');
  if (which) {
    // With the secret set, snapshots are served only via POST catalogSnapshot (the Worker); GET gets a short refusal.
    if (props().getProperty('CATALOG_PUSH_TOKEN')) return json_({ ok: false, error: 'forbidden' });
    if (!props().getProperty(CATALOG_SPREADSHEET_ID)) return ContentService.createTextOutput('catalog unavailable');
    return json_(catalogSnapshot_(which));
  }
  return json_({ ok: true, app: 'pokemon-collection' });
}

// ---------- Sending the catalog snapshot to the Worker ----------
// Hourly, Apps Script itself puts the catalog and price ranks into R2 through the Worker (PUT /api/catalog, /api/price-ranks):
// the request has a known length, and the Worker streams the body into R2 without spending CPU on 6 MB.
// Setup — Script Properties: CATALOG_PUSH_URL (the Worker URL, for example https://poke.zifter.dev) and
// CATALOG_PUSH_TOKEN (the same as the Worker secret CATALOG_PUSH_TOKEN). Without them sending is off,
// and the Worker Cron still pulls the snapshot.
const CATALOG_PUSH = [
  { path: '/api/catalog', build: publicCatalog_, prefix: '{"ok":true', min: 1000 },
  { path: '/api/price-ranks', build: publicRanks_, prefix: '{"ranks":', min: 10 },
  { path: '/api/image-keys', build: publicImageKeys_, prefix: '{"stems":"', min: 10 },
];

function catalogPushConfig_() {
  const url = (props().getProperty('CATALOG_PUSH_URL') || '').replace(/\/+$/, '');
  const token = props().getProperty('CATALOG_PUSH_TOKEN');
  const id = props().getProperty(CATALOG_SPREADSHEET_ID);
  // *.workers.dev is closed (wrangler.jsonc, workers_dev: false): a snapshot will not get there — only the site address.
  if (/\.workers\.dev$/i.test(url)) console.warn('CATALOG_PUSH_URL points to *.workers.dev — set https://poke.zifter.dev');
  return /^https:\/\/[^/]+$/.test(url) && !/\.workers\.dev$/i.test(url) && token && id ? { url, token, id } : null;
}

function sha256Hex_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)
    .map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}

/** The hourly trigger: send the snapshots to the Worker. An error of one snapshot does not stop the other. */
function pushCatalog() {
  const config = catalogPushConfig_();
  if (!config) return { skipped: true };
  const book = SpreadsheetApp.openById(config.id);
  const result = {};
  CATALOG_PUSH.forEach(spec => {
    try {
      const text = JSON.stringify(spec.build(book));
      if (text.length < spec.min || !text.startsWith(spec.prefix)) { result[spec.path] = 'invalid'; return; }
      const bytes = Utilities.newBlob(text).getBytes();
      const resp = UrlFetchApp.fetch(config.url + spec.path, {
        method: 'put', contentType: 'application/json', payload: bytes, muteHttpExceptions: true,
        headers: { Authorization: 'Bearer ' + config.token, 'X-Content-SHA256': sha256Hex_(bytes) },
      });
      result[spec.path] = resp.getResponseCode();
    } catch (err) {
      result[spec.path] = String(err.message || err);
    }
  });
  if (Object.values(result).some(code => code !== 200)) console.warn('Catalog snapshot to the Worker: ' + JSON.stringify(result));
  return result;
}

/** The hourly pushCatalog trigger installs itself when sending is configured (idempotent). */
function ensureCatalogPushTrigger_() {
  if (!catalogPushConfig_()) return false;
  if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'pushCatalog')) return false;
  ScriptApp.newTrigger('pushCatalog').timeBased().everyHours(1).create();
  return true;
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad json' });
  }
  if (!req || typeof req !== 'object' || Array.isArray(req)) return json_({ ok: false, error: 'bad json' });
  if (['readShare', 'catalogSnapshot', 'shareIds'].includes(req.action)) {
    if (!workerKeyOk_(req.key)) return json_({ ok: false, error: 'forbidden' });
    try {
      if (req.action === 'catalogSnapshot') return json_(catalogSnapshot_(req.which));
      if (req.action === 'shareIds') return json_(shareIds_());
      return json_(readShare_(req.id));
    } catch { return json_({ ok: false, error: 'unavailable' }); }
  }
  if (typeof req.token !== 'string' || !req.token || req.token !== props().getProperty('SYNC_TOKEN')) return json_({ ok: false, error: 'bad token' });
  try {
    const handlers = { shares: manageShares_, activityPush: activityPush_, activityPull: activityPull_, runPromos: runPromos_, runPromoImages: () => ({ images: runPromoImagesNow() }), runFallback: () => startPriceJob_('priceIds'), settings: settingsSnapshot_, saveSettings: saveSettings_, push: push_, pull: pull_, history: history_, status: () => ({ jobs: status_() }),
      runPacks: () => withJobLock_(() => { if (!jobPending_('packs')) startJob_('packs'); const start = Date.now(); stepPacks_(() => Date.now() - start > 20000); return { jobs: status_() }; }),
      runPrices: () => startPriceJob_('market') };
    const fn = handlers[req.action];
    if (!fn) return json_({ ok: false, error: 'unknown action' });
    return json_(Object.assign({ ok: true, serverTime: Date.now() }, fn(req)));
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function rowToWish_(r) {
  const o = {};
  COLS.Wishlist.forEach((c, i) => { o[c] = r[i] instanceof Date ? r[i].getTime() : r[i]; });
  o.card_id = String(o.card_id); o.number = String(o.number);
  o.deleted = o.deleted === true || String(o.deleted).toUpperCase() === 'TRUE';
  o.updated_at = Number(o.updated_at) || 0; o.synced_at = Number(o.synced_at) || 0;
  o.variant = String(o.variant == null ? '' : o.variant).trim();
  o.qty = Number(o.qty) > 0 ? Math.floor(Number(o.qty)) : '';
  return o;
}

function rowToIncoming_(r) {
  const o = {};
  COLS.Incoming.forEach((c, i) => { o[c] = r[i] instanceof Date ? r[i].getTime() : r[i]; });
  // The spreadsheet turns a manually entered date into a Date — return it as YYYY-MM-DD.
  const eta = r[INC.eta];
  if (eta instanceof Date) o.eta = Utilities.formatDate(eta, ss().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  ['card_id', 'number', 'order_id', 'uid', 'variant', 'shop', 'note', 'name', 'set_id', 'set_name', 'rarity', 'image']
    .forEach(c => { o[c] = String(o[c] == null ? '' : o[c]); });
  o.variant = o.variant || 'normal'; o.order_id = o.order_id || 'manual';
  o.qty = Math.max(0, Number(o.qty) || 0); o.received = Math.max(0, Number(o.received) || 0);
  o.price_eur = o.price_eur === '' || o.price_eur == null ? '' : Number(o.price_eur) || 0;
  o.eta = o.eta ? String(o.eta).slice(0, 20) : '';
  o.deleted = o.deleted === true || String(o.deleted).toUpperCase() === 'TRUE';
  o.added_at = Number(o.added_at) || 0; o.updated_at = Number(o.updated_at) || 0; o.synced_at = Number(o.synced_at) || 0;
  return o;
}

function rowToCard_(r) {
  const o = {};
  COLS.Cards.forEach((c, i) => { o[c] = r[i] instanceof Date ? r[i].getTime() : r[i]; });
  o.number = String(o.number); o.dex = String(o.dex); o.qty = Number(o.qty) || 0;
  o.in_binder = o.in_binder === true; o.updated_at = Number(o.updated_at) || 0;
  o.binder_id = String(o.binder_id || ''); o.binder_slot = o.binder_slot === '' || o.binder_slot == null ? '' : Number(o.binder_slot);
  return o;
}

function rowToBinder_(r) {
  const o = {};
  COLS.Binders.forEach((c, i) => { o[c] = r[i]; });
  o.binder_id = String(o.binder_id); o.uid = String(o.uid); o.name = String(o.name); o.color = String(o.color || '');
  o.kind = String(o.kind || 'free'); o.set_id = String(o.set_id || '');
  ['dex_from', 'dex_to', 'pages', 'sort', 'updated_at', 'synced_at'].forEach(c => { o[c] = Number(o[c]) || 0; });
  o.gen_new_page = o.gen_new_page === true || String(o.gen_new_page).toLowerCase() === 'true';
  o.deleted = o.deleted === true || String(o.deleted).toLowerCase() === 'true';
  return o;
}

/** The sheet header is appended if new columns appeared in COLS (data is not touched). */
function ensureHeader_(sh, name) {
  const w = COLS[name].length;
  const head = sh.getRange(1, 1, 1, w).getValues()[0];
  if (COLS[name].some((c, i) => head[i] !== c)) sh.getRange(1, 1, 1, w).setValues([COLS[name]]);
}

/** Binders: upsert by uid, last-write-wins, deletion — deleted = TRUE; under the push_ lock. */
function pushBinders_(rows, now) {
  const sh = ss().getSheetByName('Binders') || (rows.length ? ensureSheet_('Binders') : null);
  if (!sh) return { accepted: 0, conflicts: 0 };
  const n = sh.getLastRow() - 1;
  const data = n > 0 ? sh.getRange(2, 1, n, COLS.Binders.length).getValues() : [];
  const rowOf = {};
  data.forEach((r, i) => { if (r[BIND.uid]) rowOf[r[BIND.uid]] = i; });
  const fresh = [];
  let accepted = 0, conflicts = 0;
  rows.forEach(b => {
    if (!b || !b.uid || !/^[a-zA-Z0-9_:-]{1,80}$/.test(String(b.uid))) return;
    const row = COLS.Binders.map(c => c === 'synced_at' ? now : (b[c] === undefined || b[c] === null ? '' : b[c]));
    row[BIND.uid] = String(b.uid); row[BIND.binder_id] = String(b.binder_id || b.uid);
    row[BIND.name] = String(b.name || '').slice(0, 80); row[BIND.color] = /^#[0-9a-f]{6}$/i.test(String(b.color)) ? b.color : '#b72428';
    row[BIND.deleted] = b.deleted === true; row[BIND.gen_new_page] = b.gen_new_page === true;
    row[BIND.updated_at] = Number(b.updated_at) || 0;
    const i = rowOf[b.uid];
    if (i === undefined) { fresh.push(row); rowOf[b.uid] = -1; accepted++; return; }
    if (i >= 0 && row[BIND.updated_at] < Number(data[i][BIND.updated_at])) conflicts++;
    if (i >= 0 && row[BIND.updated_at] > (Number(data[i][BIND.updated_at]) || 0)) {
      sh.getRange(i + 2, 1, 1, row.length).setValues([literalRow_(row)]);
      data[i] = row; accepted++;
    }
  });
  if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, COLS.Binders.length).setValues(fresh.map(literalRow_));
  return { accepted, conflicts };
}

// ---------- The immutable activity log ----------
function cleanActivity_(event) {
  const id = v => typeof v==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
  if(!event || !id(event.id) || !id(event.group_id) || !id(event.device_id) ||
    !Number.isSafeInteger(event.occurred_at) || event.occurred_at<=0 ||
    !['collection','binder','sync','updates'].includes(event.category) ||
    !['add','remove','edit','batch','binder','complete','error','sheet','job'].includes(event.action)) throw Error('Некорректная запись журнала');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  const raw=event.details||{}, details={};
  const text=v=>String(v??'').slice(0,400);
  if(Array.isArray(raw.changes)) {
    if(raw.changes.length>30)throw Error('Слишком большая запись журнала');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
    const state=v=>{if(v===null)return null;const o={qty:Math.max(0,Number(v?.qty)||0),variant:text(v?.variant||'normal'),condition:text(v?.condition||'NM'),in_binder:v?.in_binder===true};if(v?.binder_id){o.binder_id=text(v.binder_id);if(Number.isFinite(Number(v.binder_slot))&&v.binder_slot!==''&&v.binder_slot!=null)o.binder_slot=Math.max(0,Math.floor(Number(v.binder_slot)));}return o;};
    details.changes=raw.changes.map(c=>({uid:text(c.uid),card_id:text(c.card_id),name:text(c.name),set_id:text(c.set_id),number:text(c.number),before:state(c.before),after:state(c.after)}));
  }
  ['sent','received','conflicts','updated'].forEach(k=>{if(Number.isFinite(raw[k]))details[k]=Math.max(0,raw[k]);});
  ['reason','job'].forEach(k=>{if(raw[k])details[k]=text(raw[k]);});
  ['initial','unknownBefore'].forEach(k=>{if(raw[k]===true)details[k]=true;});
  if(JSON.stringify(details).length>45000)throw Error('Слишком большая запись журнала');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  return {id:event.id,group_id:event.group_id,occurred_at:event.occurred_at,device_id:event.device_id,category:event.category,action:event.action,details};
}
// Called only under the shared ScriptLock. A repeat after a lost response does not add a row.
function appendActivity_(events) {
  const safe=events.map(cleanActivity_);
  const sh=ss().getSheetByName('Activity')||ensureSheet_('Activity');
  const known=new Set(sh.getLastRow()>1?sh.getRange(2,1,sh.getLastRow()-1,1).getValues().flat():[]);
  const rows=[],now=Date.now();
  safe.forEach(e=>{
    if(known.has(e.id))return;known.add(e.id);
    rows.push([e.id,e.group_id,e.occurred_at,now,e.device_id,e.category,e.action,JSON.stringify(e.details)]);
  });
  if(rows.length)sh.getRange(sh.getLastRow()+1,1,rows.length,COLS.Activity.length).setValues(rows);
  return {ids:safe.map(e=>e.id)};
}
function activityPush_(req) {
  if(!Array.isArray(req.events)||req.events.length>50)throw Error('Некорректный пакет журнала');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  return withJobLock_(()=>appendActivity_(req.events));
}
function activityPull_(req) {
  let sh=ss().getSheetByName('Activity');
  if(!sh)sh=withJobLock_(()=>ensureSheet_('Activity'));
  const cursor=Number(req.cursor)||0,total=Math.max(0,sh.getLastRow()-1);
  if(!Number.isSafeInteger(cursor)||cursor<0||cursor>total)throw Error('Некорректный курсор журнала');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  const count=Math.min(200,total-cursor);
  const events=count?sh.getRange(cursor+2,1,count,COLS.Activity.length).getValues().map(r=>({
    id:r[0],group_id:r[1],occurred_at:Number(r[2]),received_at:Number(r[3]),device_id:r[4],category:r[5],action:r[6],details:JSON.parse(r[7])})):[];
  return {events,cursor:cursor+count,more:cursor+count<total};
}
function systemActivity_(id,category,action,details) {
  return appendActivity_([{id,group_id:id,occurred_at:Date.now(),device_id:'server',category,action,details}]);
}

/** Edits from the phone: upsert by uid, the later updated_at wins. */
function push_(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = ss().getSheetByName('Cards');
    ensureHeader_(sh, 'Cards');
    const n = sh.getLastRow() - 1;
    const data = n > 0 ? sh.getRange(2, 1, n, COLS.Cards.length).getValues() : [];
    const rowOf = {};
    data.forEach((r, i) => { if (r[CARD.uid]) rowOf[r[CARD.uid]] = i; });
    const now = Date.now(), fresh = [];
    let accepted = 0, conflicts = 0;
    (req.rows || []).forEach(card => {
      if (!card.uid) return;
      const row = COLS.Cards.map(c => c === 'synced_at' ? now : (card[c] === undefined || card[c] === null ? '' : card[c]));
      row[CARD.number] = String(row[CARD.number]); row[CARD.dex] = String(row[CARD.dex]);
      if (row[CARD.added_at]) row[CARD.added_at] = new Date(Number(row[CARD.added_at]));
      const i = rowOf[card.uid];
      if (i >= 0) CARD_LATE.forEach(c => { if (card[c] === undefined) row[CARD[c]] = data[i][CARD[c]]; });
      if (i === undefined) { fresh.push(row); rowOf[card.uid] = -1; accepted++; return; }
      if (i >= 0 && Number(card.updated_at) < Number(data[i][CARD.updated_at])) conflicts++;
      if (i >= 0 && Number(card.updated_at) > (Number(data[i][CARD.updated_at]) || 0)) {
        sh.getRange(i + 2, 1, 1, row.length).setValues([literalRow_(row)]);
        accepted++;
      }
    });
    if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, COLS.Cards.length).setValues(fresh.map(literalRow_));
    const out = { accepted, conflicts };
    if (Array.isArray(req.wishlist)) out.wishlist = pushWishlist_(req.wishlist, now);
    if (Array.isArray(req.binders)) out.binders = pushBinders_(req.binders, now);
    if (Array.isArray(req.incoming)) out.incoming = pushIncoming_(req.incoming, now);
    return out;
  } finally {
    lock.releaseLock();
  }
}

/** Wishlist: the same upsert by uid and last-write-wins; called under the push_ lock. */
function pushWishlist_(rows, now) {
  const sh = rows.length ? wishlistSheet_() : ss().getSheetByName('Wishlist');
  if (!sh) return { accepted: 0, conflicts: 0 };
  const n = sh.getLastRow() - 1;
  const data = n > 0 ? sh.getRange(2, 1, n, COLS.Wishlist.length).getValues() : [];
  const rowOf = {};
  data.forEach((r, i) => { if (r[WISH.uid]) rowOf[r[WISH.uid]] = i; });
  const fresh = [];
  let accepted = 0, conflicts = 0;
  rows.forEach(w => {
    if (!w || !w.uid || !w.card_id) return;
    const row = COLS.Wishlist.map(c => c === 'synced_at' ? now : (w[c] === undefined || w[c] === null ? '' : w[c]));
    row[WISH.card_id] = String(row[WISH.card_id]); row[WISH.number] = String(row[WISH.number]);
    row[WISH.deleted] = w.deleted === true;
    row[WISH.updated_at] = Number(w.updated_at) || 0;
    row[WISH.variant] = String(row[WISH.variant]).slice(0, 80);
    row[WISH.qty] = Number(w.qty) > 0 ? Math.min(99, Math.floor(Number(w.qty))) : '';
    if (row[WISH.added_at]) row[WISH.added_at] = new Date(Number(row[WISH.added_at]));
    const i = rowOf[w.uid];
    if (i === undefined) { fresh.push(row); rowOf[w.uid] = -1; accepted++; return; }
    if (i >= 0 && row[WISH.updated_at] < Number(data[i][WISH.updated_at])) conflicts++;
    if (i >= 0 && row[WISH.updated_at] > (Number(data[i][WISH.updated_at]) || 0)) {
      sh.getRange(i + 2, 1, 1, row.length).setValues([literalRow_(row)]);
      data[i] = row;
      accepted++;
    }
  });
  if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, COLS.Wishlist.length).setValues(fresh.map(literalRow_));
  return { accepted, conflicts };
}

/** Cards in transit: upsert by uid, last-write-wins, cancellation — deleted = TRUE; under the push_ lock. */
function pushIncoming_(rows, now) {
  const sh = rows.length ? incomingSheet_() : ss().getSheetByName('Incoming');
  if (!sh) return { accepted: 0, conflicts: 0 };
  const n = sh.getLastRow() - 1;
  const data = n > 0 ? sh.getRange(2, 1, n, COLS.Incoming.length).getValues() : [];
  const rowOf = {};
  data.forEach((r, i) => { if (r[INC.uid]) rowOf[r[INC.uid]] = i; });
  const fresh = [];
  let accepted = 0, conflicts = 0;
  rows.forEach(x => {
    if (!x || !x.uid || !x.card_id || String(x.uid).length > 200) return;
    const row = COLS.Incoming.map(c => c === 'synced_at' ? now : (x[c] === undefined || x[c] === null ? '' : x[c]));
    ['card_id', 'number', 'order_id', 'uid'].forEach(c => { row[INC[c]] = String(row[INC[c]]); });
    row[INC.order_id] = row[INC.order_id].slice(0, 80) || 'manual';
    row[INC.variant] = String(row[INC.variant] || 'normal');
    row[INC.qty] = Math.max(0, Math.floor(Number(x.qty) || 0));
    row[INC.received] = Math.max(0, Math.floor(Number(x.received) || 0));
    row[INC.deleted] = x.deleted === true;
    row[INC.updated_at] = Number(x.updated_at) || 0;
    if (row[INC.added_at]) row[INC.added_at] = new Date(Number(row[INC.added_at]));
    const i = rowOf[x.uid];
    if (i === undefined) { fresh.push(row); rowOf[x.uid] = -1; accepted++; return; }
    if (i >= 0 && row[INC.updated_at] < Number(data[i][INC.updated_at])) conflicts++;
    if (i >= 0 && row[INC.updated_at] > (Number(data[i][INC.updated_at]) || 0)) {
      sh.getRange(i + 2, 1, 1, row.length).setValues([literalRow_(row)]);
      data[i] = row; accepted++;
    }
  });
  if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, COLS.Incoming.length).setValues(fresh.map(literalRow_));
  return { accepted, conflicts };
}

/**
 * Everything that changed on the server: the collection and wishlist with synced_at > since,
 * the catalog with updated_at > catalogSince; on the first request also sets and the species list.
 */
function pull_(req) {
  const since = Number(req.since) || 0, catalogSince = Number(req.catalogSince) || 0;
  const cards = ss().getSheetByName('Cards');
  const cn = cards.getLastRow() - 1;
  const coll = cn > 0 ? cards.getRange(2, 1, cn, COLS.Cards.length).getValues()
    .filter(r => r[CARD.uid] && (Number(r[CARD.synced_at]) || 0) > since).map(rowToCard_) : [];

  const wish = ss().getSheetByName('Wishlist');
  const wn = wish ? wish.getLastRow() - 1 : 0;
  const wishlist = wn > 0 ? wish.getRange(2, 1, wn, COLS.Wishlist.length).getValues()
    .filter(r => r[WISH.uid] && (Number(r[WISH.synced_at]) || 0) > since).map(rowToWish_) : [];

  const bsh = ss().getSheetByName('Binders');
  const bn = bsh ? bsh.getLastRow() - 1 : 0;
  const binders = bn > 0 ? bsh.getRange(2, 1, bn, COLS.Binders.length).getValues()
    .filter(r => r[BIND.uid] && (Number(r[BIND.synced_at]) || 0) > since).map(rowToBinder_) : [];
  const ish = ss().getSheetByName('Incoming');
  const inn = ish ? ish.getLastRow() - 1 : 0;
  const incoming = inn > 0 ? ish.getRange(2, 1, inn, COLS.Incoming.length).getValues()
    .filter(r => r[INC.uid] && (Number(r[INC.synced_at]) || 0) > since).map(rowToIncoming_) : [];
  const out = { cards: coll, wishlist, binders, incoming,
    ...readCatalog_(catalogSheet_('Catalog'), catalogSince), packs: packsSnapshot_() };
  out.sets = readSets_(catalogSheet_('Sets'));
  if (!since) {
    if (props().getProperty(CATALOG_SPREADSHEET_ID)) {
      const dex = catalogSheet_('Dex');
      out.dex = dex.getRange(2, 1, dex.getLastRow() - 1, 3).getValues();
    } else {
      out.dex = DEX;
    }
  }
  Object.assign(out, fxSnapshot_());
  out.jobs = status_();
  return out;
}

// The order of market prices per copy by the same sources as priceOf in the PWA.
function catalogRanks_(sheet) {
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  const values = sheet.getRange(2, 1, count, CAT.tcg_rev_market + 1).getValues();
  const prices = [];
  const amounts = new Set();
  for (const row of values) {
    if (!row[CAT.card_id]) continue;
    const cm = Number(row[CAT.cm_trend]) || Number(row[CAT.cm_avg30]);
    const tcg = Number(row[CAT.tcg_market]) || 0;
    const regular = cm || tcg * 0.92;
    const reverse = Number(row[CAT.cm_rev_trend]) || cm || (Number(row[CAT.tcg_rev_market]) || tcg) * 0.92;
    if (regular > 0) amounts.add(regular);
    if (reverse > 0) amounts.add(reverse);
    if (regular > 0 || reverse > 0) prices.push([String(row[CAT.card_id]), regular, reverse]);
  }
  const ranks = new Map([...amounts].sort((a,b) => a-b).map((price,i) => [price, i+1]));
  return prices.map(([id, regular, reverse]) => [id, ranks.get(regular) || 0, ranks.get(reverse) || 0]);
}

function readCatalog_(cat, since) {
  const count = cat.getLastRow() - 1;
  const catalogCols = count > 0 ? COLS.Catalog.slice(0, cat.getLastColumn()) : COLS.Catalog;
  const catalog = count > 0 ? cat.getRange(2, 1, count, catalogCols.length).getValues()
    .filter(row => (Number(row[CAT.updated_at]) || 0) > since)
    .map(row => row.map((value, i) => i === CAT.number || i === CAT.dex ? String(value) : value)) : [];
  return { catalog, catalogCols };
}

function readSets_(sets) {
  const count = sets.getLastRow() - 1;
  return count > 0 ? sets.getRange(2, 1, count, SET_METADATA_WIDTH).getDisplayValues() : [];
}

/** The price history of one card from the Prices sheet. */
function history_(req) {
  const sh = catalogSheet_('Prices');
  const n = sh.getLastRow() - 1;
  if (n < 1) return { history: [] };
  const found = sh.getRange(2, 2, n, 1).createTextFinder(String(req.card_id)).matchEntireCell(true).findAll();
  const rows = found.map(c => sh.getRange(c.getRow(), 1, 1, COLS.Prices.length).getDisplayValues()[0]);
  return { history: rows.map(r => ({ date: r[0], cm_trend: r[2], cm_avg30: r[3], tcg_market: r[4] })) };
}

// Encrypted shared settings. doPost checked the token before getting here.
function readSettings_() {
  const sh = ss().getSheetByName('Settings');
  const raw = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1).getValue() : '';
  return raw ? JSON.parse(raw) : null;
}
function saveSettings_(req) {
  const value = req.settings, e = value && value.envelope;
  const base64 = (s, n) => typeof s === 'string' && s.length === n && /^[A-Za-z0-9+/]+={0,2}$/.test(s);
  if (!value || !Number.isSafeInteger(value.updatedAt) || value.updatedAt <= 0 || value.updatedAt > Date.now() + 300000 ||
      typeof value.id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(value.id) || !e || e.v !== 1 ||
      !base64(e.salt, 24) || !base64(e.iv, 16) || typeof e.data !== 'string' ||
      e.data.length < 24 || e.data.length > 16000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(e.data)) {
    throw new Error('Некорректный зашифрованный документ настроек');  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  }
  // Write only allowed fields; there must be no plain secrets in the sheet.
  const safe = { updatedAt: value.updatedAt, id: value.id,
    envelope: { v: 1, salt: e.salt, iv: e.iv, data: e.data } };
  return withJobLock_(() => {
    const old = readSettings_();
    if (!old || safe.updatedAt > old.updatedAt || (safe.updatedAt === old.updatedAt && safe.id > old.id)) {
      ensureSheet_('Settings');
      ss().getSheetByName('Settings').getRange(2, 1).setValue(JSON.stringify(safe));
      return { settings: safe };
    }
    return { settings: old };
  });
}

function settingsSnapshot_() {
  if (!ss().getSheetByName('Settings')) withJobLock_(() => ensureSheet_('Settings'));
  return { settings: readSettings_() };
}

// ---------- Card finishes for the master set: TCGdex variants_detailed ----------
// The Catalog.finishes column is a compact string: "normal|reverse|reverse.pokeball:0.25:0.28:0.02:0.3".
// The finish key: type, foil, subtype (except unlimited) as print-*, stamps as stamp-*, a non-standard size; joined by dots.
// The keys normal / holo / reverse are the old collection variants, with prices in their own columns. Special finishes have,
// separated by ":", the CM trend, the CM 30-day average, the CM low, the TCGplayer market (empty — none).
// The finish list — GraphQL, one request per set; prices — REST per card, only for cards with special finishes.
const TCGDEX_GRAPHQL = 'https://api.tcgdex.net/v2/graphql';
const BASE_FINISHES = ['normal', 'holo', 'reverse'];
const FINISHES_DAILY_CARDS = 3000;

function finishKey_(v) {
  const clean = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const type = clean(v && v.type);
  const parts = [BASE_FINISHES.includes(type) ? type : 'normal'];
  if (v && v.foil && clean(v.foil)) parts.push(clean(v.foil));
  if (v && v.subtype && clean(v.subtype) && clean(v.subtype) !== 'unlimited') parts.push('print-' + clean(v.subtype));
  ((v && v.stamp) || []).map(clean).filter(Boolean).forEach(stamp => parts.push('stamp-' + stamp));
  if (v && v.size && clean(v.size) && clean(v.size) !== 'standard') parts.push(clean(v.size));
  return parts.join('.');
}

function finishPrice_(v) {
  const cm = (v.pricing && v.pricing.cardmarket) || {}, tp = (v.pricing && v.pricing.tcgplayer) || {};
  const pos = x => Number.isFinite(Number(x)) && Number(x) > 0 ? Math.round(Number(x) * 100) / 100 : '';
  const reverse = v.type === 'reverse';
  // In Cardmarket the *-holo fields of a reverse product are the reverse holo price.
  const pick = k => cm.unit !== 'EUR' ? '' : reverse ? pos(cm[k + '-holo']) || pos(cm[k]) : pos(cm[k]) || pos(cm[k + '-holo']);
  const keys = reverse ? ['reverse-holofoil', 'holofoil', 'normal'] : v.type === 'holo' ? ['holofoil', 'unlimited-holofoil', 'normal'] : ['normal', 'holofoil'];
  const market = tp.unit === 'USD' ? keys.map(k => pos(tp[k] && tp[k].marketPrice)).find(Boolean) || '' : '';
  return [pick('trend'), pick('avg30'), pick('low'), market];
}

function finishesCell_(entries, withPrices) {
  const seen = new Map();
  (entries || []).forEach(v => { const key = finishKey_(v); if (!seen.has(key)) seen.set(key, v); });
  const order = key => BASE_FINISHES.includes(key) ? BASE_FINISHES.indexOf(key) : BASE_FINISHES.length;
  return [...seen.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0])).map(([key, v]) => {
    if (BASE_FINISHES.includes(key) || !withPrices || !v.pricing) return key;
    const prices = finishPrice_(v);
    while (prices.length && prices[prices.length - 1] === '') prices.pop();
    return prices.length ? key + ':' + prices.join(':') : key;
  }).join('|');
}

/** Cards of a TCGdex set with finishes (without prices) in one GraphQL request; null — a failure. */
function dexGraphqlCards_(setId) {
  const out = [];
  for (let page = 1; page <= 3; page++) {
    const query = '{ cards(filters: { id: ' + JSON.stringify(setId + '-') + ' }, pagination: { page: ' + page +
      ', itemsPerPage: 500 }) { id localId name illustrator variants_detailed { type subtype foil stamp size } } }';
    const r = UrlFetchApp.fetch(TCGDEX_GRAPHQL, { method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ query }), muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return null;
    let cards;
    try { cards = JSON.parse(r.getContentText()).data.cards; } catch (err) { return null; }
    if (!Array.isArray(cards)) return null;
    out.push(...cards);
    if (cards.length < 500) break;
  }
  return out.filter(c => c && String(c.id).indexOf(setId + '-') === 0);
}

function stepFinishes_(deadline) {
  const sh = catalogSheet_('Catalog'), n = sh ? sh.getLastRow() - 1 : 0;
  if (n < 1) return;
  ensureCatalogDexColumns_(sh);
  const rows = sh.getRange(2, 1, n, COLS.Catalog.length).getValues();
  const job = job_('finishes');
  if (job.queue === null) {
    const setSheet = catalogSheet_('Sets');
    const release = setSheet && setSheet.getLastRow() > 1 ? Object.fromEntries(setSheet.getRange(2, 1, setSheet.getLastRow() - 1, 7)
      .getDisplayValues().map(r => [r[0], r[6]])) : {};
    job.queue = [...new Set(rows.map(r => r[CAT.set_id]).filter(Boolean))]
      .sort((a, b) => String(release[b] || '').localeCompare(String(release[a] || '')));
    job.failed = {}; job.noData = []; job.updated = 0;
  }
  const today = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
  if (job.day !== today) { job.day = today; job.calls = 0; }
  const sets = dexFetch_(['/sets'])[0];
  if (!Array.isArray(sets)) { saveJob_('finishes', job); throw Error('TCGdex: список сетов недоступен, очередь сохранена'); }  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
  const cells = rows.map(r => [r[CAT.finishes]]), artists = rows.map(r => [r[CAT.illustrator]]);
  const changed = new Set(), deferred = [];
  const retry = id => { job.failed[id] = (job.failed[id] || 0) + 1; if (job.failed[id] < 3) deferred.push(id); };
  while (job.queue.length && !deadline()) {
    const setId = job.queue[0];
    const local = rows.map((r, i) => ({ r, i })).filter(x => x.r[CAT.set_id] === setId);
    const promoRemote = Object.keys(PROMO_SETS).find(id => PROMO_SETS[id][0] === setId);
    const matches = local.length ? sets.filter(s => promoRemote ? s.id === promoRemote : priceName_(s.name) === priceName_(local[0].r[CAT.set_name])) : [];
    if (matches.length !== 1) { job.noData.push(setId); job.queue.shift(); continue; }
    const cards = dexGraphqlCards_(matches[0].id);
    if (!cards) { retry(job.queue.shift()); continue; }
    const pairs = [];
    cards.forEach(card => {
      const hits = local.filter(x => priceNumber_(x.r[CAT.number]) === priceNumber_(card.localId) && priceName_(x.r[CAT.name]) === priceName_(card.name));
      if (hits.length === 1) pairs.push({ i: hits[0].i, card });
    });
    const special = pairs.filter(p => (p.card.variants_detailed || []).some(v => !BASE_FINISHES.includes(finishKey_(v))));
    if (job.calls + special.length > FINISHES_DAILY_CARDS) break; // the UrlFetch quota is shared with prices: continue tomorrow
    const priced = new Map();
    let failed = false, late = false;
    for (let k = 0; k < special.length; k += 20) {
      if (deadline()) { late = true; break; }
      const group = special.slice(k, k + 20);
      job.calls += group.length;
      dexFetch_(group.map(p => '/cards/' + encodeURIComponent(p.card.id))).forEach((card, j) => {
        if (card && card.id === group[j].card.id && Array.isArray(card.variants_detailed)) priced.set(card.id, card);
        else failed = true;
      });
    }
    if (late) break; // the whole set — in the next run
    pairs.forEach(({ i, card }) => {
      const isSpecial = special.some(p => p.i === i);
      if (isSpecial && !priced.has(card.id)) return; // without prices do not overwrite the previous row
      const cell = finishesCell_((priced.get(card.id) || card).variants_detailed, isSpecial);
      if (cell && cell !== String(cells[i][0] || '')) { cells[i][0] = cell; changed.add(i); }
      const artist = String(card.illustrator || '').trim();
      if (artist && !artists[i][0]) { artists[i][0] = artist; changed.add(i); }
    });
    job.queue.shift();
    if (failed) retry(setId); else delete job.failed[setId];
  }
  if (changed.size) {
    const book = catalogBook_(), backup = 'Catalog_backup_finishes';
    if (!book.getSheetByName(backup)) sh.copyTo(book).setName(backup);
    const times = sh.getRange(2, CAT.updated_at + 1, n, 1).getValues(), now = Date.now();
    changed.forEach(i => { times[i][0] = Math.max(now, (Number(times[i][0]) || 0) + 1); });
    sh.getRange(2, CAT.finishes + 1, n, 1).setValues(cells);
    sh.getRange(2, CAT.illustrator + 1, n, 1).setValues(artists);
    sh.getRange(2, CAT.updated_at + 1, n, 1).setValues(times);
    SpreadsheetApp.flush();
    job.updated = (job.updated || 0) + changed.size;
  }
  job.queue = job.queue.concat(deferred);
  saveJob_('finishes', job);
  if (!job.queue.length) finishJob_('finishes');
}

// ---------- Currency rates for showing prices: ECB (USD, GBP, PLN), once a day ----------
// Catalog prices stay in euros and dollars; the rate travels in the catalog snapshot, conversion happens on the device.
// A source error does not erase the previous rate.
const FX_ECB = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const FX_CURRENCIES = ['USD', 'GBP', 'PLN'];
const FX_EVERY_MS = 20 * 3600 * 1000;

function parseEcb_(xml) {
  const date = (String(xml).match(/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]/) || [])[1];
  const rates = {};
  FX_CURRENCIES.forEach(code => {
    const m = String(xml).match(new RegExp("<Cube\\s+currency=['\"]" + code + "['\"]\\s+rate=['\"]([\\d.]+)['\"]"));
    if (m && Number(m[1]) > 0) rates[code] = Number(m[1]);
  });
  return date && Object.keys(rates).length ? { date, rates } : null;
}

/** Refresh the rates if more than 20 hours have passed. Stored in Script Properties (FX), not in a sheet. */
function refreshFx_(force) {
  const saved = JSON.parse(props().getProperty('FX') || 'null') || { base: 'EUR', rates: {}, dates: {}, source: {} };
  if (!force && Date.now() - (Number(saved.at) || 0) < FX_EVERY_MS) return saved;
  const response = UrlFetchApp.fetch(FX_ECB, { muteHttpExceptions: true });
  const result = parseEcb_(response.getResponseCode() === 200 ? response.getContentText() : '');
  if (result) {
    Object.assign(saved.rates, result.rates);
    Object.keys(result.rates).forEach(code => { saved.source[code] = 'ECB'; });
    saved.dates.ECB = result.date;
  }
  saved.at = Date.now();
  props().setProperty('FX', JSON.stringify(saved));
  return saved;
}

/** The catalog snapshot field: { fx: { base: 'EUR', rates, dates, source } } or empty while there are no rates. */
function fxSnapshot_() {
  const saved = JSON.parse(props().getProperty('FX') || 'null');
  if (!saved || !saved.rates || !Object.keys(saved.rates).length) return {};
  return { fx: { base: 'EUR', rates: saved.rates, dates: saved.dates || {}, source: saved.source || {} } };
}

// ---------- Booster pack prices: a reference for the shop price ----------
// Cardmarket — open exports (the sealed products catalog + the price guide), TCGplayer — the tcgcsv.com mirror.
// No subscription or keys. An empty answer does not erase the previous price; errors stay in the queue until success.

const CM_NONSINGLES = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json';
const CM_PRICE_GUIDE = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json';
const TCGCSV = 'https://tcgcsv.com/tcgplayer/3';
// Like isBoosterCandidate in web/purchases.js and tools/build_booster_index.py.
const PACK_NON_BOOSTER = ['sve', 'swsh12pt5gg', 'me55c', 'cel25c', 'mee', 'svp', 'bp'];
const PACK_NON_BOOSTER_RE = /promo|trainer kit|galarian gallery|trainer gallery|mcdonald|futsal|energies|kalos starter|shiny vault|radiant collection|classic collection|best of game|pop series|black star/i;
const PACK_ALIASES = { 'base': 'base set', 'scarlet violet': 'scarlet violet base set', 'sword shield': 'sword shield base set',
  'sun moon': 'sm base set', 'xy': 'xy base set', '151': 'scarlet violet 151', 'expedition base set': 'expedition' };

function packNorm_(name) {
  let s = String(name).toLowerCase().replace(/pokémon|pokemon/g, '').replace(/&/g, ' ').replace(/ and /g, ' ');
  s = s.replace(/^(?:[a-z]{2,4}\d*[a-z]?\d*|sm|xy)\s*[-:]\s*/, '');
  return s.replace(/[^a-z0-9]+/g, ' ').trim();
}
function packKeys_(name) {
  const n = packNorm_(name);
  return [n, PACK_ALIASES[n], 'ex ' + n, n.replace(/^hs /, '')].filter(Boolean);
}
function packSets_() {
  const sh = catalogSheet_('Sets');
  const n = sh ? sh.getLastRow() - 1 : 0;
  return n > 0 ? sh.getRange(2, 1, n, 2).getValues().map(r => ({ id: String(r[0]), name: String(r[1]) }))
    .filter(s => s.id && !PACK_NON_BOOSTER.includes(s.id) && !PACK_NON_BOOSTER_RE.test(s.name)) : [];
}
function fetchJson_(url) {
  for (let i = 0; i < 3; i++) {
    const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) return JSON.parse(r.getContentText());
    Utilities.sleep(1000 * (i + 1));
  }
  throw Error('нет ответа ' + url);  // cyrillic-ok: user-facing (sheet UI, errors shown in the app)
}

/** Cardmarket: the "<Set> Booster" product → trend/avg30/low in euros. */
function cardmarketPacks_(sets) {
  const products = fetchJson_(CM_NONSINGLES).products || [];
  const guide = {};
  (fetchJson_(CM_PRICE_GUIDE).priceGuides || []).forEach(p => { guide[p.idProduct] = p; });
  const byName = {};
  products.forEach(p => {
    if (p.categoryName === 'Pokémon Booster' && / Booster$/.test(p.name)) {
      const k = packNorm_(p.name.replace(/\s+Booster$/, ''));
      if (!byName[k]) byName[k] = p;
    }
  });
  const out = {};
  sets.forEach(s => {
    const p = packKeys_(s.name).map(k => byName[k]).find(Boolean);
    const g = p && guide[p.idProduct];
    if (g && Number(g.trend) > 0) out[s.id] = { product: p.idProduct, trend: Number(g.trend), avg30: Number(g.avg30) || '', low: Number(g.low) || '' };
  });
  return out;
}

/** TCGplayer via tcgcsv: in the set's group the "… Booster Pack" product → marketPrice in dollars. */
function tcgPacks_(sets, groups) {
  const want = sets.map(s => ({ s, g: packKeys_(s.name).map(k => groups[k]).find(Boolean) }));
  const out = {}, failed = [];
  for (let i = 0; i < want.length; i += 15) {
    const part = want.slice(i, i + 15).filter(w => w.g);
    const reqs = [];
    part.forEach(w => { reqs.push({ url: TCGCSV + '/' + w.g.groupId + '/products', muteHttpExceptions: true },
      { url: TCGCSV + '/' + w.g.groupId + '/prices', muteHttpExceptions: true }); });
    const resp = reqs.length ? UrlFetchApp.fetchAll(reqs) : [];
    part.forEach((w, j) => {
      const a = resp[2 * j], b = resp[2 * j + 1];
      if (!a || !b || a.getResponseCode() !== 200 || b.getResponseCode() !== 200) { failed.push(w.s.id); return; }
      const products = JSON.parse(a.getContentText()).results || [], prices = {};
      (JSON.parse(b.getContentText()).results || []).forEach(p => { if (!prices[p.productId] || p.subTypeName === 'Normal') prices[p.productId] = p; });
      let packs = products.filter(p => /\bbooster pack$/i.test(p.name) && !/sleeved|code card|art bundle|blister/i.test(p.name));
      if (!packs.length) packs = products.filter(p => /\bbooster pack\b/i.test(p.name) && !/code card|art bundle|case|blister/i.test(p.name));
      if (!packs.length) return;
      const p = packs.sort((x, y) => x.name.length - y.name.length)[0], m = prices[p.productId];
      if (m && Number(m.marketPrice) > 0) out[w.s.id] = { product: p.productId, market: Number(m.marketPrice) };
    });
  }
  return { out, failed };
}

function packsSheet_() {
  const sh = catalogSheet_('Packs') || ensureSheet_('Packs');
  if (sh.getLastRow() < 1) ensureSheet_('Packs');
  return sh;
}

/** Updates the found prices without erasing the previous ones; a snapshot of each updated pack goes to Prices. */
function writePacks_(sets, cm, tcg) {
  const sh = packsSheet_(), now = Date.now(), date = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
  const n = sh.getLastRow() - 1;
  const rows = n > 0 ? sh.getRange(2, 1, n, COLS.Packs.length).getValues() : [];
  const at = {};
  rows.forEach((r, i) => { at[r[PACK.set_id]] = i; });
  const history = [];
  let updated = 0;
  sets.forEach(s => {
    const c = cm[s.id], t = tcg[s.id];
    if (!c && !t) return;
    let i = at[s.id];
    if (i === undefined) { i = rows.length; at[s.id] = i; rows.push(Array(COLS.Packs.length).fill('')); }
    const r = rows[i];
    r[PACK.set_id] = s.id; r[PACK.set_name] = s.name;
    if (c) { r[PACK.cm_product] = c.product; r[PACK.cm_trend] = c.trend; r[PACK.cm_avg30] = c.avg30; r[PACK.cm_low] = c.low; }
    if (t) { r[PACK.tcg_product] = t.product; r[PACK.tcg_market] = t.market; }
    r[PACK.prices_at] = date; r[PACK.updated_at] = now;
    history.push([date, 'pack:' + s.id, c ? c.trend : '', c ? c.avg30 : '', t ? t.market : '', 'packs']);
    updated++;
  });
  if (rows.length) sh.getRange(2, 1, rows.length, COLS.Packs.length).setValues(rows);
  if (history.length) {
    const ph = catalogSheet_('Prices');
    ph.getRange(ph.getLastRow() + 1, 1, history.length, COLS.Prices.length).setValues(history);
  }
  return updated;
}

function stepPacks_(deadline) {
  const job = job_('packs') || { queue: null };
  const sets = packSets_();
  if (job.queue === null) { job.queue = sets.map(s => s.id); job.failed = {}; job.updated = 0; job.cm = false; }
  const pending = sets.filter(s => job.queue.includes(s.id));
  try {
    const cm = job.cm ? {} : cardmarketPacks_(pending);
    const groups = {};
    (fetchJson_(TCGCSV + '/groups').results || []).forEach(g => { const k = packNorm_(g.name); if (!groups[k]) groups[k] = g; });
    const tcg = tcgPacks_(pending, groups);
    job.updated = (job.updated || 0) + writePacks_(pending, cm, tcg.out);
    job.cm = true;
    // Sets with a TCGplayer error are retried in the next run; no product in the sources is not an error.
    tcg.failed.forEach(id => { job.failed[id] = (job.failed[id] || 0) + 1; });
    job.queue = tcg.failed.filter(id => job.failed[id] < 5);
  } catch (err) {
    job.error = String(err && err.message || err);
    saveJob_('packs', job);
    return;
  }
  saveJob_('packs', job);
  if (!job.queue.length) finishJob_('packs');
}

/** All pack prices for the app (≈150 rows) — returned whole in every pull. */
function packsSnapshot_(sh = catalogSheet_('Packs')) {
  const n = sh ? sh.getLastRow() - 1 : 0;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, COLS.Packs.length).getValues().filter(r => r[PACK.set_id]).map(r => {
    const o = {};
    COLS.Packs.forEach((c, i) => { o[c] = r[i] instanceof Date ? Utilities.formatDate(r[i], 'UTC', 'yyyy-MM-dd') : r[i]; });
    o.set_id = String(o.set_id);
    return o;
  });
}

// Each row describes a link. Long uid lists are split across cells.
// Optional link expiry: a separate CollectionShareExpiry sheet (id, expires_at ms, days), because CollectionShares
// spreads a selection over a variable number of columns. A link without a row there never expires (every old link).
const SHARE_EXPIRY_DAYS_ = [7, 30, 90];
const SHARE_EXPIRY_COLS_ = ['id', 'expires_at', 'days'];
function shareExpiry_() {
  const sh = ss().getSheetByName('CollectionShareExpiry');
  const map = new Map();
  if (sh) sh.getDataRange().getValues().slice(1).forEach(r => { if (r[0]) map.set(String(r[0]), { expires: Number(r[1]) || null, days: Number(r[2]) || null }); });
  return map;
}
function setShareExpiry_(id, days) {
  if (!days) return null;
  let sh = ss().getSheetByName('CollectionShareExpiry');
  if (!sh) {
    sh = ss().insertSheet('CollectionShareExpiry');
    sh.appendRow(SHARE_EXPIRY_COLS_);
  }
  const expires = Date.now() + days * 864e5;
  sh.appendRow([id, expires, days]);
  return expires;
}
function dropShareExpiry_(id) {
  const sh = ss().getSheetByName('CollectionShareExpiry');
  if (!sh) return;
  const i = sh.getDataRange().getValues().findIndex((r, n) => n > 0 && r[0] === id);
  if (i > 0) sh.deleteRow(i + 1);
}
const shareExpired_ = (entry, now = Date.now()) => Boolean(entry?.expires) && now >= entry.expires;

function manageShares_(req) {
  return withJobLock_(() => {
    let sh = ss().getSheetByName('CollectionShares');
    const rows = sh ? sh.getDataRange().getValues().slice(1) : [];
    if (req.op === 'list') {
      const expiry = shareExpiry_();
      // expiry and reissue tell the PWA this backend supports them.
      return { expiry: true, reissue: true, links: rows.filter(r => r[0]).map(r => ({ id: r[0], name: JSON.parse(r[1]),
        expires: expiry.get(r[0])?.expires || null, days: expiry.get(r[0])?.days || null })) };
    }
    if (req.op === 'revoke') {
      const i = rows.findIndex(r => r[0] === req.id);
      if (i >= 0) sh.deleteRow(i + 2);
      dropShareExpiry_(req.id);
      reportShareRevoked_(req.id);
      return {};
    }
    // Reissue: a new id with the same name, cards and lifetime (from now); the old link is revoked in the same step.
    if (req.op === 'reissue') {
      const i = rows.findIndex(r => r[0] === req.id);
      if (i < 0) throw Error('missing');
      const days = shareExpiry_().get(req.id)?.days || null;
      const id = Utilities.getUuid();
      const values = [id, ...rows[i].slice(1)];
      while (values.length > 1 && values[values.length - 1] === '') values.pop();
      sh.getRange(sh.getLastRow() + 1, 1, 1, values.length).setValues([values]);
      setShareExpiry_(id, days);
      sh.deleteRow(i + 2);
      dropShareExpiry_(req.id);
      reportShareRevoked_(req.id);
      return { id };
    }
    if (req.op !== 'create' || typeof req.name !== 'string' || !req.name.trim() || req.name.length > 100)
      throw Error('bad-request');
    if (req.ids !== null && (!Array.isArray(req.ids) || !req.ids.length ||
        req.ids.some(id => typeof id !== 'string' || !id || id.length > 256))) throw Error('bad-selection');
    if (req.expiresDays != null && !SHARE_EXPIRY_DAYS_.includes(req.expiresDays)) throw Error('bad-request');
    if (!sh) {
      sh = ss().insertSheet('CollectionShares');
      sh.appendRow(['id', 'name_json', 'selection_json_parts']);
    }
    const parts = JSON.stringify(req.ids).match(/[\s\S]{1,20000}/gu);
    const id = Utilities.getUuid();
    // The prefix also protects the inner parts of the JSON from being taken for a formula.
    const values = [id, JSON.stringify(req.name.trim()), ...parts.map(part => ':' + part)];
    if (values.length > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), values.length - sh.getMaxColumns());
    sh.getRange(sh.getLastRow() + 1, 1, 1, values.length).setValues([values]);
    setShareExpiry_(id, req.expiresDays || null);
    return { id };
  });
}

// Only catalog image URLs go to a link recipient (the same pattern as SHARE_IMAGE in worker/edge.js).
const SHARE_IMAGE_ = /^https:\/\/(?:images\.pokemontcg\.io|images\.scrydex\.com|assets\.tcgdex\.net|tcgplayer-cdn\.tcgplayer\.com)\/[^\s"'<>\\]{1,500}$/i;
const shareImage_ = value => typeof value === 'string' && SHARE_IMAGE_.test(value) ? value : '';

function shareCards_(id) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return null;
  const sh = ss().getSheetByName('CollectionShares');
  const definition = sh?.getDataRange().getValues().slice(1).find(r => r[0] === id);
  if (!definition || shareExpired_(shareExpiry_().get(id))) return null;
  const ids = JSON.parse(definition.slice(2).filter(Boolean).map(part => part.slice(1)).join(''));
  const selected = ids && new Set(ids);
  const cards = ss().getSheetByName('Cards').getDataRange().getValues().slice(1).map(rowToCard_)
    .filter(r => r.qty > 0 && (!selected || selected.has(r.uid)))
    .map(({ card_id, name, set_name, number, variant, qty, image }) => ({ card_id, name, set_name, number, variant, qty, image: shareImage_(image) }));
  return { name: JSON.parse(definition[1]), cards };
}

// The ids of live links, for the Worker: it calls readShare only for an id from this list (worker/index.js, legacyIds).
function shareIds_() {
  const sh = ss().getSheetByName('CollectionShares');
  const expiry = shareExpiry_();
  const ids = sh ? sh.getDataRange().getValues().slice(1).map(r => r[0])
    .filter(id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id) && !shareExpired_(expiry.get(id))) : [];
  return { ok: true, ids };
}

// A revoked link leaves the Worker's edge cache at once: POST /api/shared/legacy-revoked with the CATALOG_PUSH_TOKEN
// Bearer token. Without CATALOG_PUSH_URL/CATALOG_PUSH_TOKEN, or on an error, the Worker still drops it within a minute
// (its list of link ids expires).
function reportShareRevoked_(id) {
  const url = (props().getProperty('CATALOG_PUSH_URL') || '').replace(/\/+$/, '');
  const token = props().getProperty('CATALOG_PUSH_TOKEN');
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !/^https:\/\/[^/]+$/.test(url) || !token) return false;
  try {
    const resp = UrlFetchApp.fetch(url + '/api/shared/legacy-revoked', { method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ id }), muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token } });
    return resp.getResponseCode() === 200;
  } catch (err) {
    console.warn('Revoked link report to the Worker: ' + (err.message || err));
    return false;
  }
}

function readShare_(id) {
  const share = shareCards_(id);
  return share ? { ok: true, ...share } : { ok: false };
}

const plain_ = value => /^[=+\-@]/.test(value) ? "'" + value : value;
// String cells of a sheet row are written as literals, so "=…", "+…", "-…", "@…" never become formulas. Numbers, dates and flags stay as they are.
const literalRow_ = row => row.map(value => typeof value === 'string' ? plain_(value) : value);
