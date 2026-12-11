"""Checks migrating the spreadsheet and compatibility of old push/pull requests (Node.js)."""
import pathlib
import subprocess

root = pathlib.Path(__file__).resolve().parents[1]
source = (root / 'src/Code.js').read_text()
tests = r"""
const assert = require('node:assert/strict');
const properties = new Map([['SYNC_TOKEN', 'owner'], ['LAST_prices', '123']]);
const books = new Map();
global.PropertiesService = {getScriptProperties: () => ({
  getProperty: key => properties.get(key) ?? null,
  setProperties: values => Object.entries(values).forEach(([key, value]) => properties.set(key, value)),
})};
global.ContentService = {MimeType: {JSON: 'json'}, createTextOutput: body => ({
  body, setMimeType: () => JSON.parse(body),
})};

class Sheet {
  constructor(book, name, rows = []) { this.book = book; this.name = name; this.rows = structuredClone(rows); }
  getName() { return this.name; }
  setName(name) { this.book.tabs.delete(this.name); this.book.tabs.set(name, this); this.name = name; return this; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
  getDataRange() { return this.getRange(1, 1, this.rows.length, this.getLastColumn()); }
  appendRow(row) { this.rows.push(row); }
  deleteRow(row) { this.rows.splice(row - 1, 1); }
  getMaxColumns() { return 26; }
  getMaxRows() { return 1000; }
  setFrozenRows() {}
  getRange(r, c, height = 1, width = 1) {
    const read = () => Array.from({length: height}, (_, i) =>
      Array.from({length: width}, (_, j) => this.rows[r + i - 1]?.[c + j - 1] ?? ''));
    const range = {
      getValues: read, getDisplayValues: () => read().map(row => row.map(String)),
      getNumberFormats: read, setNumberFormats: () => range, setNumberFormat: () => range,
      setFontWeight: () => range,
      setValues: rows => {
        rows.forEach((row, i) => row.forEach((value, j) => {
          (this.rows[r + i - 1] ??= [])[c + j - 1] = value;
        }));
        return range;
      },
    };
    return range;
  }
  copyTo(target) { return target.insertSheet('Copy of ' + this.name, this.rows); }
}
class Book {
  constructor(id) { this.id = id; this.tabs = new Map(); books.set(id, this); }
  getId() { return this.id; }
  getUrl() { return 'https://test/' + this.id; }
  getSheets() { return [...this.tabs.values()]; }
  getSheetByName(name) { return this.tabs.get(name); }
  insertSheet(name, rows) { const sheet = new Sheet(this, name, rows); this.tabs.set(name, sheet); return sheet; }
  getSpreadsheetLocale() { return 'en_US'; }
  getSpreadsheetTimeZone() { return 'UTC'; }
  setSpreadsheetLocale() {}
  setSpreadsheetTimeZone() {}
}
const original = new Book('personal');
let locked = false, installs = 0, created = 0;
const lock = {
  tryLock: () => { assert.equal(locked, false); return locked = true; },
  waitLock: () => { assert.equal(locked, false); locked = true; },
  releaseLock: () => { locked = false; },
};
global.LockService = {getScriptLock: () => lock};
global.SpreadsheetApp = {
  getActive: () => original, openById: id => books.get(id), flush() {},
  create: () => {
    assert.ok(locked);
    const book = new Book('catalog-' + ++created);
    book.insertSheet('Sheet1');
    return book;
  },
};
global.ScriptApp = {newTrigger: name => ({
  forSpreadsheet: target => ({onEdit: () => ({create: () => {
    assert.equal(name, 'onCatalogSpreadsheetEdit');
    assert.equal(target.getId(), 'catalog-2');
    assert.ok(locked);
    installs++;
  }})}),
})};

for (const name of Object.keys(COLS)) original.insertSheet(name, [COLS[name]]);
const card = Array(COLS.Catalog.length).fill('');
card[CAT.card_id] = 'test-001'; card[CAT.number] = '001'; card[CAT.updated_at] = 1234;
const catalog = original.getSheetByName('Catalog');
catalog.rows.push(card);
original.getSheetByName('Prices').rows.push(['2026-10-01', 'test-001', 5, 6, 8, 'TCGdex']);
original.getSheetByName('Packs').rows.push(['test', 'Test', 1, 8, 8, 8, 2, 9, '', 1234]);
original.getSheetByName('Sets').rows.push(['test', 'Test', 'Series', 'TE', 100, 100, '2026/10/01', '=Cards!A2', '=H2/E2']);
original.getSheetByName('Dex').rows.push([1, 'Bulbasaur', 1, '=Cards!A2', '=Cards!A2']);

const originalCopy = catalog.copyTo;
catalog.copyTo = () => { throw Error('copy failed'); };
assert.throws(() => withJobLock_(migrateCatalogSpreadsheet_), /copy failed/);
assert.equal(properties.has(CATALOG_SPREADSHEET_ID), false);
assert.equal(catalogSheet_('Catalog'), catalog);
assert.equal(installs, 0);
catalog.copyTo = originalCopy;
assert.equal(doGet({parameter: {catalog: '1'}}).body, 'catalog unavailable');

const before = pull_({since: 1, catalogSince: 1233});
assert.equal(withJobLock_(migrateCatalogSpreadsheet_), 'https://test/catalog-2');
assert.equal(withJobLock_(migrateCatalogSpreadsheet_), 'https://test/catalog-2');
assert.equal(installs, 1);
const target = books.get('catalog-2');
assert.deepEqual([...target.tabs.keys()].sort(), ['Catalog', 'Dex', 'Packs', 'Prices', 'Sets']);
assert.equal(target.getSheetByName('Sets').getLastColumn(), 7);
assert.equal(target.getSheetByName('Dex').getLastColumn(), 3);
assert.equal(original.getSheetByName('Sets').rows[1][7], '=Cards!A2');
assert.deepEqual(pull_({since: 1, catalogSince: 1233}), before);
assert.deepEqual(pull_({since: 1, catalogSince: 1234}).catalog, []);
assert.deepEqual(pull_({}).dex, [[1, 'Bulbasaur', 1]]);
assert.equal(properties.get('LAST_prices'), '123');
assert.equal(catalogSheet_('Prices').rows[1][5], 'TCGdex');
const publicCatalog = doGet({parameter: {catalog: '1', action: 'pull', since: '999999'}});
assert.deepEqual(Object.keys(publicCatalog).sort(), ['catalog', 'catalogCols', 'dex', 'ok', 'packs', 'sets']);
assert.equal(publicCatalog.catalog[0][CAT.number], '001');
assert.equal(publicCatalog.sets[0].length, 7);

const rows = [{uid: 'offline-1', card_id: 'test-001', qty: 1, updated_at: 2345}];
assert.deepEqual(push_({rows}), {accepted: 1, conflicts: 0});
assert.equal(pull_({since: 1, catalogSince: 1234}).cards[0].uid, 'offline-1');
writeSetRows_(catalogSheet_('Sets'), 2, [['test', 'Updated', 'Series', 'TE', 101, 101, '2026/10/01']]);
assert.equal(target.getSheetByName('Sets').getLastColumn(), 7);
assert.equal(original.getSheetByName('Sets').rows[1][1], 'Updated');
assert.match(original.getSheetByName('Sets').rows[1][7], /Cards!/);
global.Utilities = {getUuid: require('node:crypto').randomUUID};
const call = body => doPost({postData: {contents: JSON.stringify(body)}});
const manage = data => call({token:'owner', action:'shares', ...data});
assert.deepEqual(manage({op:'list'}).links, []);
assert.equal(original.getSheetByName('CollectionShares'), undefined);
assert.equal(call({action:'shares',op:'list'}).ok, false);
const create = ids => manage({op:'create', name:'=example', ids}).id;
const full = create(null), selected = create(['offline-1']);
assert.ok(full && selected && full !== selected);
push_({rows: [{uid:'another', card_id:'test-2', qty:2, note:'private', updated_at:3456}]});
const read = id => call({action:'readShare', id});
assert.equal(read(full).cards.length, 2);
assert.equal(read(selected).cards.length, 1);
assert.deepEqual(Object.keys(read(full).cards[1]).sort(), ['card_id','image','name','number','qty','set_name','variant']);
assert.equal(manage({op:'list'}).links.length, 2);
assert.equal(manage({op:'revoke',id:selected}).ok, true);
assert.equal(read(selected).ok, false);
assert.equal(read(full).name, '=example');
const mkPrice = (id, cm, rev, usd, usdRev) => {
  const row = [];
  row[CAT.card_id]=id; row[CAT.cm_avg30]=cm; row[CAT.cm_rev_trend]=rev;
  row[CAT.tcg_market]=usd; row[CAT.tcg_rev_market]=usdRev;
  return row;
};
const rankSheet = {getLastRow:()=>5, getRange:()=>({getValues:()=>[
  mkPrice('a',2,5,0,0),mkPrice('b',0,0,3,1),mkPrice('c',0,0,0,0),mkPrice('d',2,0,0,0)]})};
assert.deepEqual(catalogRanks_(rankSheet), [['a',2,4],['b',3,1],['d',2,2]]);
console.log('PASS: Apps Script full/selected sharing, private fields, existing rows and independent revocation');
console.log('PASS: migration retries, separation, old push/pull, cursors, history, prices and set progress');
"""
subprocess.run(['node'], input=source + '\n' + tests, text=True, check=True)
