"""Legacy "in transit" rows: push/pull of the Incoming sheet keeps working, the client only stores them; Node.js without dependencies."""
from pathlib import Path
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402

root = Path(__file__).resolve().parents[1]
server = (root / 'src/Code.js').read_text()
server_checks = r'''
const assert = require('node:assert/strict');
const sheets = {}, formats = {};
const makeSheet = name => {
  const data = [];
  return {
    data, getName: () => name, getLastRow: () => data.length, getMaxRows: () => 1000, setFrozenRows: () => {},
    getRange: (row, col, n = 1, m = 1) => ({
      getValues: () => data.slice(row - 1, row - 1 + n).map(r => r.slice(col - 1, col - 1 + m)),
      setValues: values => { values.forEach((v, i) => { const r = data[row - 1 + i] || []; v.forEach((x, j) => { r[col - 1 + j] = x; }); data[row - 1 + i] = r; }); return { setFontWeight: () => {} }; },
      setNumberFormat: f => { formats[name + ':' + col] = f; },
      getValue: () => (data[row - 1] || [])[col - 1], setValue: v => { (data[row - 1] ||= [])[col - 1] = v; },
    }),
  };
};
const book = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet(n)), getSpreadsheetTimeZone: () => 'UTC' };
global.SpreadsheetApp = { getActive: () => book, flush: () => {} };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null }) };
global.LockService = { getScriptLock: () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} }) };
global.Utilities = { formatDate: d => d.toISOString().slice(0, 10), getUuid: () => 'uuid' };
global.DEX = [];
status_ = () => ({});
packsSnapshot_ = () => [];
['Cards', 'Catalog', 'Sets'].forEach(n => { book.insertSheet(n).data.push(COLS[n]); });

// An old spreadsheet without the sheet: pull is empty; an old client without the incoming field gets nothing and does not create the sheet.
assert.deepEqual(pull_({ since: 0 }).incoming, []);
assert.equal(push_({ rows: [] }).incoming, undefined);
assert.deepEqual(push_({ rows: [], incoming: [] }).incoming, { accepted: 0, conflicts: 0 });
assert.equal(sheets.Incoming, undefined);

const x = (o = {}) => ({ uid: 'inc:CT 1130:sv3pt5-84:normal', card_id: 'sv3pt5-84', name: 'Doduo', set_id: 'sv3pt5', set_name: '151',
  number: '084', rarity: 'Common', variant: 'normal', qty: 1, received: 0, order_id: 'CT 1130', shop: 'CardTrader',
  price_eur: 0.19, eta: '2026-12-16', note: '', image: 'i', added_at: 1000, deleted: false, updated_at: 100, ...o });

let res = push_({ rows: [], incoming: [x(), x({ updated_at: 101, qty: 2 })] });
assert.deepEqual(res.incoming, { accepted: 1, conflicts: 0 }, 'a duplicate uid in a batch is one row');
const sh = sheets.Incoming;
assert.deepEqual(sh.data[0], COLS.Incoming);
for (const c of ['card_id', 'number', 'order_id', 'eta', 'uid']) assert.equal(formats['Incoming:' + (INC[c] + 1)], '@', c);
assert.equal(sh.data[1][INC.number], '084'); assert.equal(sh.data[1][INC.qty], 1); assert.ok(sh.data[1][INC.added_at] instanceof Date);

// LWW: an old edit is a conflict; a new one — receiving and cancellation by flag; a repeat — no changes.
res = push_({ rows: [], incoming: [x({ updated_at: 50, received: 1 })] });
assert.deepEqual(res.incoming, { accepted: 0, conflicts: 1 });
res = push_({ rows: [], incoming: [x({ updated_at: 200, received: 1 })] });
assert.deepEqual(res.incoming, { accepted: 1, conflicts: 0 }); assert.equal(sh.data[1][INC.received], 1);
res = push_({ rows: [], incoming: [x({ updated_at: 200, received: 1 })] });
assert.deepEqual(res.incoming, { accepted: 0, conflicts: 0 });
// Garbage is dropped; negative quantities do not pass.
push_({ rows: [], incoming: [null, { card_id: 'a' }, { uid: 'inc:x' }] });
assert.equal(sh.data.length, 2);
push_({ rows: [], incoming: [x({ uid: 'inc:z:a:normal', card_id: 'a', qty: -3, received: -1, order_id: '', updated_at: 1 })] });
assert.equal(sh.data[2][INC.qty], 0); assert.equal(sh.data[2][INC.received], 0); assert.equal(sh.data[2][INC.order_id], 'manual');

// Pull: types, a manual date (Date) → YYYY-MM-DD, the TRUE flag as text.
let pulled = pull_({ since: 0 }).incoming;
assert.equal(pulled.length, 2);
assert.equal(pulled[0].number, '084'); assert.equal(pulled[0].received, 1); assert.equal(pulled[0].eta, '2026-12-16');
assert.equal(pulled[0].added_at, 1000); assert.equal(pulled[0].deleted, false);
sh.data[1][INC.eta] = new Date('2026-12-28T00:00:00Z'); sh.data[1][INC.deleted] = 'TRUE';
pulled = pull_({ since: 0 }).incoming;
assert.equal(pulled[0].eta, '2026-12-28'); assert.equal(pulled[0].deleted, true);
assert.equal(pull_({ since: Date.now() + 1 }).incoming.length, 0);

// A manual row in the sheet: onEdit sets the uid by order, card and variant.
withJobLock_ = f => f();
const manual = COLS.Incoming.map(() => ''); manual[INC.card_id] = 'me1-5'; manual[INC.order_id] = 'Bazaraki'; sh.data.push(manual);
const r = sh.data.length;
onEdit({ range: { getSheet: () => sh, getRow: () => r, getLastRow: () => r, getColumn: () => INC.qty + 1 } });
assert.equal(sh.data[r - 1][INC.uid], 'inc:Bazaraki:me1-5:normal'); assert.ok(sh.data[r - 1][INC.updated_at] > 0);

// The collection and wishlist work as before in the same request.
res = push_({ rows: [{ uid: 'c1', card_id: 'sv1-1', number: '001', dex: '906', qty: 1, updated_at: 5 }], wishlist: [], incoming: [] });
assert.equal(res.accepted, 1); assert.deepEqual(res.wishlist, { accepted: 0, conflicts: 0 });
console.log('PASS: server: missing sheet, old client, create+text format, batch dedupe, LWW, received/cancel, sanitize, pull types/eta date, onEdit uid, cards intact');
'''
subprocess.run(['node'], input=server + '\n' + server_checks, text=True, check=True)

core = js('web/core.js')
core_checks = r'''
const assert = require('node:assert/strict');
setSets([['sv3pt5', '151', 'SV', 'MEW', 165, 207, '2023/09/22']]);
setCatalog([{ id: 'sv3pt5-84', name: 'Doduo', set_id: 'sv3pt5', number: '84', dex: '84' }]);
// Legacy rows are kept as they are (for sync and export) and no longer counted anywhere.
const rows = [{ uid: 'inc:CT 1130:sv3pt5-84:normal', card_id: 'sv3pt5-84', qty: 2, received: 0, order_id: 'CT 1130', dirty: 1 },
  { uid: 'inc:x:nope:holo', card_id: 'nope', qty: 'bad', received: null, deleted: true }];
setIncoming(rows);
assert.deepEqual(S.incoming, rows);
setIncoming(undefined);
assert.deepEqual(S.incoming, []);
assert.equal(S.coming, undefined); assert.equal(S.comingDex, undefined);
assert.deepEqual([typeof addIncoming, typeof cancelIncoming, typeof receiveIncoming, typeof inTransit, typeof plannedDex],
  Array(5).fill('undefined'), 'the creation and receiving functions are gone');
console.log('PASS: client: legacy in-transit rows are stored as they are, never counted; the creation and receiving functions are gone');
'''
subprocess.run(['node'], input=core + '\n' + core_checks, text=True, check=True)
