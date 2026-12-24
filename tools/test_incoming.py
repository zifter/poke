""""In transit" rows: push/pull of the Incoming sheet keeps working, the client shows them and receives them only on request; Node.js without dependencies."""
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
setSets([['sv3pt5', '151', 'SV', 'MEW', 165, 207, '2023/09/22'], ['base1', 'Base', 'Base', 'BS', 102, 102, '1999/01/09']]);
const card = (id, name, dex) => ({ id, name, set_id: id.split('-')[0], number: id.split('-')[1], dex });
const doduo = card('sv3pt5-84', 'Doduo', '84'), oldDoduo = card('base1-48', 'Doduo', '84'), duo = card('sv3pt5-85', 'Doduo & Pikachu', '84,25');
const zard = card('sv3pt5-6', 'Charizard ex', '6'), potion = card('base1-94', 'Potion', ''), ball = card('base1-95', 'Ball', '');
setCatalog([doduo, oldDoduo, duo, zard, potion, ball]);
const row = (uid, card_id, variant, qty, received, added_at, extra = {}) => ({ uid, card_id, variant, qty, received, added_at, updated_at: 5, dirty: 0, ...extra });
const rows = [row('new', 'sv3pt5-84', 'normal', 1, 0, 20), row('old', 'sv3pt5-84', 'normal', 2, 0, 10), row('holo', 'sv3pt5-84', 'holo', 1, 0, 1),
  row('done', 'sv3pt5-84', 'normal', 1, 1, 1), row('gone', 'sv3pt5-84', 'normal', 1, 0, 1, { deleted: true }),
  row('zard', 'sv3pt5-6', 'holo', 2, 1, 1), row('trainer', 'base1-94', 'normal', 1, 0, 1),
  row('bad', 'nope', 'holo', 'bad', null, 1), row('unknown', 'nope', 'holo', 1, 0, 1)];
setIncoming(rows);
assert.deepEqual(S.incoming, rows, 'rows are stored as they are');
assert.deepEqual(rows.map(inTransit), [1, 2, 1, 0, 0, 1, 1, 0, 1]);

// The hint: this very card (older first) apart from other cards of the same species; a trainer has no species.
const ids = c => { const { same, species } = comingFor(c); return [same.map(r => r.uid), species.map(r => r.uid)]; };
assert.deepEqual(ids(doduo), [['holo', 'old', 'new'], []]);
assert.deepEqual(ids(oldDoduo), [[], ['holo', 'old', 'new']]);
assert.deepEqual(ids(duo), [[], ['holo', 'old', 'new']], 'a card of two species, each row once');
assert.deepEqual(ids(potion), [['trainer'], []]);
assert.deepEqual(ids(ball), [[], []]);
assert.equal(copiesInTransit(comingFor(doduo).same), 4);
// The index follows new rows and a new catalog.
setCatalog([doduo, { ...zard, dex: '84' }, oldDoduo]);
assert.deepEqual(ids(oldDoduo)[1].sort(), ['holo', 'new', 'old', 'zard']);
setIncoming(undefined);
assert.deepEqual(S.incoming, []); assert.deepEqual(ids(doduo), [[], []]);

// Receiving happens only on request. A separate card never touches a row, whatever its variant.
const receive = (...items) => { const r = incomingReceipts(items, rows); return [r.count, r.quantities, r.rows.map(x => x.uid + ':' + x.received)]; };
const it = extra => ({ card_id: 'sv3pt5-84', variant: 'normal', qty: 1, ...extra });
assert.deepEqual(receive(it()), [0, [1], []]);
assert.deepEqual(receive(it({ receive: false, qty: 9 })), [0, [9], []]);
// From the parcel: the same variant first, older orders first, then any variant; extra copies are still added.
assert.deepEqual(receive(it({ receive: true })), [1, [1], ['old:1']]);
assert.deepEqual(receive(it({ receive: true, qty: 9 })), [4, [9], ['old:2', 'new:1', 'holo:1']]);
assert.deepEqual(receive(it({ receive: true, variant: 'holo' })), [1, [1], ['holo:1']]);
assert.deepEqual(receive({ card_id: 'sv3pt5-6', variant: 'reverse', qty: 1, receive: true }), [1, [1], ['zard:2']]);
// Two lines of one batch do not receive the same copy twice; a separate line next to them stays separate.
assert.deepEqual(receive(it({ receive: true }), it({ receive: true }), it(), it({ receive: true })), [3, [1, 1, 1, 1], ['old:2', 'new:1']]);
// An exact order row: only it, and no more copies than it still has.
assert.deepEqual(receive(it({ incomingUid: 'new', qty: 3 })), [1, [1], ['new:1']]);
assert.deepEqual(receive(it({ incomingUid: 'done' })), [0, [0], []]);
const [changed] = incomingReceipts([it({ receive: true })], rows).rows;
assert.ok(changed.dirty === 1 && changed.updated_at > 5); assert.equal(rows[1].received, 0, 'the source row is not mutated');
console.log('PASS: client: the same card and the same species on the way, a separate card leaves rows open, receiving order, caps, exact order row');
'''
subprocess.run(['node'], input=core + '\n' + core_checks, text=True, check=True)
