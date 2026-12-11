"""Cards in transit: push/pull of the Incoming sheet, last-write-wins, cancellation by flag and local logic; Node.js without dependencies."""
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
global.window = { dispatchEvent: () => {} }; global.Event = class { constructor(t) { this.type = t; } };
const stored = [];
idb.putMany = async (store, rows) => { assert.equal(store, 'incoming'); stored.push(...rows); };
setSets([['sv3pt5', '151', 'SV', 'MEW', 165, 207, '2023/09/22']]);
setCatalog([{ id: 'sv3pt5-84', name: 'Doduo', set_id: 'sv3pt5', number: '84', dex: '84' },
  { id: 'sv3pt5-6', name: 'Charizard ex', set_id: 'sv3pt5', number: '6', dex: '6' }]);
const doduo = S.byId.get('sv3pt5-84'), zard = S.byId.get('sv3pt5-6');
(async () => {
  setIncoming([]);
  // An order: rows per (order, card, variant); a repeat adds to qty; order fields and the price.
  await addIncoming([{ card: doduo, price: 0.19 }, { card: doduo }, { card: zard, variant: 'holo', qty: 2 }],
    { order_id: ' CT 1130 ', shop: 'CardTrader', eta: '2026-12-28' });
  const d = S.incoming.find(r => r.uid === 'inc:CT 1130:sv3pt5-84:normal');
  assert.equal(d.qty, 2); assert.equal(d.price_eur, 0.19); assert.equal(d.shop, 'CardTrader'); assert.equal(d.eta, '2026-12-28');
  assert.equal(d.set_name, '151'); assert.equal(d.dirty, 1);
  assert.equal(S.coming.get('sv3pt5-84'), 2); assert.equal(S.coming.get('sv3pt5-6'), 2);
  assert.equal(S.comingDex.get(84), 2); assert.equal(plannedDex().get(84), 2);
  // A second, later order of the same card.
  await addIncoming([{ card: doduo }], { order_id: 'CT 1201' });
  S.incoming.find(r => r.order_id === 'CT 1201').added_at = Date.now() + 10;
  assert.equal(S.coming.get('sv3pt5-84'), 3);

  // Receiving: the same variant first, then any; older orders first; the extra does not go negative.
  assert.equal(await receiveIncoming([{ card_id: 'sv3pt5-84', variant: 'normal', qty: 2 }]), 2);
  assert.equal(inTransit(S.incoming.find(r => r.uid === 'inc:CT 1130:sv3pt5-84:normal')), 0, 'the older order is closed first');
  assert.equal(inTransit(S.incoming.find(r => r.order_id === 'CT 1201')), 1);
  assert.equal(await receiveIncoming([{ card_id: 'sv3pt5-6', variant: 'normal', qty: 5 }]), 2, 'a regular one closes holo, no more than ordered');
  assert.equal(S.coming.get('sv3pt5-6'), undefined);
  assert.equal(await receiveIncoming([{ card_id: 'nope', variant: 'normal', qty: 1 }]), 0);

  // Cancellation is a flag; the row stays for sync; adding again revives the row.
  const late = S.incoming.find(r => r.order_id === 'CT 1201');
  assert.equal(await cancelIncoming(late.uid), 1); assert.equal(await cancelIncoming(late.uid), 0);
  assert.equal(S.coming.get('sv3pt5-84'), undefined); assert.equal(S.incoming.find(r => r.uid === late.uid).deleted, true);
  await addIncoming([{ card: doduo }], { order_id: 'CT 1201' });
  const back = S.incoming.find(r => r.uid === late.uid);
  assert.equal(back.deleted, false); assert.equal(inTransit(back), 1);
  // The edit time strictly grows.
  assert.ok(back.updated_at > late.updated_at);
  // An empty order is "manual".
  await addIncoming([{ card: zard }]);
  assert.ok(S.incoming.some(r => r.uid === 'inc:manual:sv3pt5-6:normal'));
  console.log('PASS: client: order rows, merge qty, coming/comingDex/plannedDex, receive order+variant fallback, cap, cancel flag, revive, monotonic time, manual order');
})().catch(e => { console.error(e); process.exitCode = 1; });
'''
subprocess.run(['node'], input=core + '\n' + core_checks, text=True, check=True)
