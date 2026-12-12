"""Wishlist: push/pull to the spreadsheet, last-write-wins, deletion by flag and local logic; Node.js without dependencies."""
from pathlib import Path
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402

root = Path(__file__).resolve().parents[1]
server = (root / 'src/Code.js').read_text()
server_checks = r'''
const assert = require('node:assert/strict');
// A mini spreadsheet: sheets as arrays of rows, row 1 is the header.
const sheets = {};
const formats = {};
const makeSheet = name => {
  const data = [];
  const sh = {
    data, getName: () => name, getLastRow: () => data.length, getMaxRows: () => 1000, setFrozenRows: () => {},
    getRange: (row, col, n = 1, m = 1) => ({
      getValues: () => data.slice(row - 1, row - 1 + n).map(r => r.slice(col - 1, col - 1 + m)),
      setValues: values => { values.forEach((v, i) => { const r = data[row - 1 + i] || []; v.forEach((x, j) => { r[col - 1 + j] = x; }); data[row - 1 + i] = r; }); return { setFontWeight: () => {} }; },
      setNumberFormat: f => { formats[name + ':' + col] = f; },
      getValue: () => (data[row - 1] || [])[col - 1], setValue: v => { (data[row - 1] ||= [])[col - 1] = v; },
    }),
  };
  return sh;
};
const book = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet(n)) };
global.SpreadsheetApp = { getActive: () => book, flush: () => {} };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null }) };
global.LockService = { getScriptLock: () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} }) };
global.DEX = [];
status_ = () => ({});
['Cards', 'Catalog', 'Sets'].forEach(n => { book.insertSheet(n).data.push(COLS[n]); });

// No Wishlist sheet (an old spreadsheet): pull does not fail, a push without a wishlist does not create the sheet.
assert.deepEqual(pull_({ since: 0 }).wishlist, []);
assert.equal(push_({ rows: [] }).wishlist, undefined, 'an old client without the wishlist field');
assert.deepEqual(push_({ rows: [], wishlist: [] }).wishlist, { accepted: 0, conflicts: 0 });
assert.equal(sheets.Wishlist, undefined);

const w = (o = {}) => ({ uid: 'wish:sv1-1', card_id: 'sv1-1', name: 'Sprigatito', set_id: 'sv1', set_name: 'Scarlet & Violet',
  number: '001', rarity: 'Common', priority: '', max_price: '', note: '', image: 'x', added_at: 1000, deleted: false, updated_at: 100, ...o });

// A new row: the sheet is created with a header and text columns.
let res = push_({ rows: [], wishlist: [w(), w({ updated_at: 101 })] });
assert.deepEqual(res.wishlist, { accepted: 1, conflicts: 0 }, 'a duplicate uid in one batch is one row');
const sh = sheets.Wishlist;
assert.deepEqual(sh.data[0], COLS.Wishlist);
assert.equal(sh.data.length, 2);
assert.equal(formats['Wishlist:' + (WISH.number + 1)], '@');
assert.equal(formats['Wishlist:' + (WISH.uid + 1)], '@');
assert.equal(sh.data[1][WISH.number], '001');
assert.ok(sh.data[1][WISH.added_at] instanceof Date);
assert.equal(sh.data[1][WISH.deleted], false);
const firstSync = sh.data[1][WISH.synced_at];
assert.ok(firstSync > 0);

// LWW: an older edit is a conflict, the row does not change; a newer one — deletion by flag.
res = push_({ rows: [], wishlist: [w({ updated_at: 50, deleted: true })] });
assert.deepEqual(res.wishlist, { accepted: 0, conflicts: 1 });
assert.equal(sh.data[1][WISH.deleted], false);
res = push_({ rows: [], wishlist: [w({ updated_at: 200, deleted: true })] });
assert.deepEqual(res.wishlist, { accepted: 1, conflicts: 0 });
assert.equal(sh.data.length, 2, 'deletion is a flag, the row stays');
assert.equal(sh.data[1][WISH.deleted], true);
// A repeat of the same edit (a lost response) changes nothing.
res = push_({ rows: [], wishlist: [w({ updated_at: 200, deleted: true })] });
assert.deepEqual(res.wishlist, { accepted: 0, conflicts: 0 });
// A row without a uid/card_id is dropped.
push_({ rows: [], wishlist: [{ card_id: 'x' }, { uid: 'wish:' }, null] });
assert.equal(sh.data.length, 2);

// Pull: everything at since=0, only new ones by synced_at, types restored.
let pulled = pull_({ since: 0 }).wishlist;
assert.equal(pulled.length, 1);
assert.equal(pulled[0].deleted, true); assert.equal(pulled[0].number, '001'); assert.equal(pulled[0].added_at, 1000);
assert.equal(pulled[0].updated_at, 200);
assert.equal(pull_({ since: sh.data[1][WISH.synced_at] }).wishlist.length, 0);
// A manual edit in the spreadsheet: the TRUE/FALSE text flag is understood.
const manual = COLS.Wishlist.map(() => '');
Object.assign(manual, { [WISH.card_id]: 'me1-5', [WISH.number]: 5, [WISH.deleted]: 'FALSE', [WISH.uid]: 'wish:me1-5', [WISH.updated_at]: 7, [WISH.synced_at]: Date.now() + 1000 });
sh.data.push(manual);
pulled = pull_({ since: Date.now() }).wishlist;
assert.equal(pulled.length, 1); assert.equal(pulled[0].deleted, false); assert.equal(pulled[0].number, '5');

// onEdit of the Wishlist sheet: a uid by card and fresh timestamps.
withJobLock_ = f => f();
const edited = COLS.Wishlist.map(() => ''); edited[WISH.card_id] = 'sv2-3'; sh.data.push(edited);
const r = sh.data.length;
onEdit({ range: { getSheet: () => sh, getRow: () => r, getLastRow: () => r, getColumn: () => WISH.note + 1 } });
assert.equal(sh.data[r - 1][WISH.uid], 'wish:sv2-3'); assert.ok(sh.data[r - 1][WISH.updated_at] > 0);

// The collection keeps syncing as before together with the wishlist.
const card = { uid: 'c1', card_id: 'sv1-1', name: 'Sprigatito', number: '001', dex: '906', qty: 1, updated_at: 5 };
res = push_({ rows: [card], wishlist: [] });
assert.equal(res.accepted, 1); assert.equal(sheets.Cards.data.length, 2);

// A wrong token — before reading the sheets.
global.PropertiesService = { getScriptProperties: () => ({ getProperty: () => 'correct' }) };
global.ContentService = { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => JSON.parse(s) }) };
const before = sh.data.length;
assert.equal(doPost({ postData: { contents: JSON.stringify({ action: 'push', token: 'wrong', wishlist: [w({ uid: 'wish:new', updated_at: 999 })] }) } }).error, 'bad token');
assert.equal(sh.data.length, before);
// Legacy sync: strings are written as literals, "=..." does not become a formula (numbers and flags unchanged).
{
  const evil = '=IMPORTXML("http://x","//a")';
  push_({ rows: [{ uid: 'c-evil', card_id: 'sv1-9', name: evil, number: '9', qty: 1, note: '+1+2', updated_at: 5 }],
    wishlist: [w({ uid: 'wish:evil', card_id: 'sv1-9', note: '@SUM(1)', updated_at: 5 })],
    binders: [{ uid: 'b-evil', name: '-1+1', updated_at: 5 }],
    incoming: [{ uid: 'i-evil', card_id: 'sv1-9', shop: '=1', qty: 1, updated_at: 5 }] });
  const cards = sheets.Cards.data.find(r => r[CARD.uid] === 'c-evil');
  assert.equal(cards[CARD.name], "'" + evil); assert.equal(cards[CARD.note], "'+1+2"); assert.equal(cards[CARD.qty], 1);
  assert.equal(cards[CARD.number], '9');
  assert.equal(sheets.Wishlist.data.find(r => r[WISH.uid] === 'wish:evil')[WISH.note], "'@SUM(1)");
  assert.equal(sheets.Binders.data.find(r => r[BIND.uid] === 'b-evil')[BIND.name], "'-1+1");
  assert.equal(sheets.Incoming.data.find(r => r[INC.uid] === 'i-evil')[INC.shop], "'=1");
  // Updating a row writes literals too.
  push_({ rows: [{ uid: 'c-evil', card_id: 'sv1-9', name: '=2', number: '9', qty: 2, updated_at: 6 }] });
  assert.equal(sheets.Cards.data.find(r => r[CARD.uid] === 'c-evil')[CARD.name], "'=2");
}
console.log('PASS: server: missing sheet, create+text format, batch dedupe, LWW conflict/overwrite, deletion flag, retry, pull since/types, manual edit, cards intact, bad token');
'''
subprocess.run(['node'], input=server + '\n' + server_checks, text=True, check=True)

core = js('web/core.js')
core_checks = r'''
const assert = require('node:assert/strict');
global.window = { dispatchEvent: () => {} }; global.Event = class { constructor(t) { this.type = t; } };
let stored = [];
idb.putMany = async (store, rows) => { assert.equal(store, 'wishlist'); stored.push(...rows); };
setSets([['sv1', 'Scarlet & Violet', 'SV', 'SVI', 198, 258, '2023/03/31']]);
const card = { id: 'sv1-1', name: 'Sprigatito', set_id: 'sv1', number: '001', rarity: 'Common', image: 'img' };
(async () => {
  // A new row: a uid by card, set fields, dirty.
  const row = wishRow(card, true, undefined, 1000);
  assert.equal(row.uid, 'wish:sv1-1'); assert.equal(row.set_name, 'Scarlet & Violet'); assert.equal(row.deleted, false);
  assert.equal(row.dirty, 1); assert.equal(row.updated_at, 1000);
  assert.equal(wishRow(card, true, row), null, 'already in the wishlist');
  assert.equal(wishRow(card, false, undefined), null, 'nothing to remove');
  // The edit time strictly grows even with lagging clocks.
  const off = wishRow(card, false, { ...row, updated_at: 5000 }, 1000);
  assert.equal(off.deleted, true); assert.equal(off.updated_at, 5001); assert.equal(off.added_at, 1000);

  // An offline toggle: only IndexedDB and memory, no network.
  setWishlist([]);
  await toggleWish(card); assert.ok(S.wished.has('sv1-1')); assert.equal(stored.length, 1);
  await toggleWish(card); assert.ok(!S.wished.has('sv1-1')); assert.equal(S.wishlist.length, 1, 'a removed row is kept for sync');
  assert.equal(S.wishlist[0].deleted, true); assert.equal(S.wishlist[0].dirty, 1);
  await setWish(card, true);
  // A purchase: unwish removes only cards that are in the wishlist.
  assert.equal(await unwish(['sv1-1', 'sv1-1', 'other']), 1);
  assert.ok(!S.wished.has('sv1-1')); assert.equal(await unwish(['sv1-1']), 0);

  // LWW on pull: a newer unsent local edit stays, the rest is accepted.
  const local = [{ uid: 'a', updated_at: 10, dirty: 1 }, { uid: 'b', updated_at: 10, dirty: 1 }, { uid: 'c', updated_at: 99, dirty: 0 }];
  const merged = mergeRemote(local, [{ uid: 'a', updated_at: 5 }, { uid: 'b', updated_at: 20 }, { uid: 'c', updated_at: 1 }, { uid: 'd', updated_at: 1 }]);
  assert.deepEqual(merged.map(r => r.uid), ['b', 'c', 'd']); assert.ok(merged.every(r => r.dirty === 0));
  console.log('PASS: client: row shape, idempotent toggle, monotonic time, offline toggle/delete, unwish on purchase, LWW merge');
})().catch(e => { console.error(e); process.exitCode = 1; });
'''
subprocess.run(['node'], input=core + '\n' + core_checks, text=True, check=True)
