"""CSV export (web/export.js): cell format, columns, collection, wishlist and "in transit" rows."""
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]

TEST = r'''
import assert from 'node:assert/strict';
import { CSV_COLUMNS, csvCell, toCsv, exportRows, csvFileName } from './web/export.js';

// Cells: RFC 4180, formulas are not executed in a spreadsheet, numbers and booleans as is.
assert.equal(csvCell('Pikachu'), 'Pikachu');
assert.equal(csvCell('Pikachu, "Surfing"'), '"Pikachu, ""Surfing"""');
assert.equal(csvCell('line\nbreak'), '"line\nbreak"');
assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
assert.equal(csvCell('+1'), "'+1");
assert.equal(csvCell('-5'), "'-5");
assert.equal(csvCell('@me'), "'@me");
assert.equal(csvCell(' padded'), '" padded"');
assert.equal(csvCell(-5), '-5');
assert.equal(csvCell(1.5), '1.5');
assert.equal(csvCell(NaN), '');
assert.equal(csvCell(true), 'true');
assert.equal(csvCell(null), '');
assert.equal(csvCell(''), '');

// Columns: a stable order, keys for future import at the start.
for (const cols of Object.values(CSV_COLUMNS)) {
  assert.deepEqual(cols.slice(0, 3), ['card_id', 'set_code', 'number']);
  assert.equal(new Set(cols).size, cols.length);
}
assert.deepEqual(CSV_COLUMNS.collection, ['card_id', 'set_code', 'number', 'name', 'set_name', 'rarity', 'variant',
  'condition', 'quantity', 'in_binder', 'purchase_price_eur', 'note', 'added_at', 'market_price_eur', 'binder_id']);

const sets = new Map([['sv3pt5', { code: 'MEW' }], ['me5', { code: 'PBL' }]]);
const byId = new Map([
  ['sv3pt5-25', { id: 'sv3pt5-25', set_id: 'sv3pt5', number: '25', name: 'Pikachu', set_name: '151', rarity: 'Common' }],
  ['sv3pt5-6', { id: 'sv3pt5-6', set_id: 'sv3pt5', number: '6', name: 'Charizard ex', set_name: '151', rarity: 'Double Rare' }],
  ['me5-12', { id: 'me5-12', set_id: 'me5', number: '12', name: 'Armarouge', set_name: 'Pitch Black' }],
]);
const price = (card, variant) => !card ? 0 : card.id === 'sv3pt5-25' ? (variant === 'reverse' ? 2.345 : 1) : card.id === 'me5-12' ? 0 : 20;
const ctx = { sets, byId, price };
const day = Date.UTC(2026, 11, 11, 15);

const collection = exportRows('collection', [
  { uid: 'a', card_id: 'sv3pt5-25', set_id: 'sv3pt5', name: 'Pikachu', number: '25', qty: 2, variant: 'reverse', condition: 'NM',
    in_binder: true, price_eur: '', note: '=cmd', added_at: day },
  { uid: 'b', card_id: 'sv3pt5-6', set_id: 'sv3pt5', name: 'Charizard ex', number: '6', qty: 1, variant: 'holo', condition: 'LP',
    in_binder: false, binder_id: 'b-1', price_eur: 15, added_at: day },
  { uid: 'c', card_id: 'me5-12', set_id: 'me5', name: 'Armarouge', number: '12', qty: 0, variant: 'normal' },
  { uid: 'd', card_id: 'gone-1', set_id: 'gone', set_name: 'Old set', name: 'Missing', number: '1', qty: 1 },
], ctx);
assert.deepEqual(collection.map(r => r.card_id), ['gone-1', 'sv3pt5-6', 'sv3pt5-25'], 'qty 0 skipped, sorted by set code and number');
assert.deepEqual(collection[2], { card_id: 'sv3pt5-25', set_code: 'MEW', number: '25', name: 'Pikachu', set_name: '151',
  rarity: 'Common', note: '=cmd', added_at: '2026-12-11', variant: 'reverse', condition: 'NM', quantity: 2, in_binder: true,
  purchase_price_eur: '', market_price_eur: 2.35, binder_id: 'dex' });
assert.equal(collection[1].in_binder, true, 'set or free binder counts as in binder');
assert.deepEqual(collection.map(r => r.binder_id), ['', 'b-1', 'dex'], 'the binder itself for import');
assert.equal(collection[1].purchase_price_eur, 15);
assert.equal(collection[0].set_code, 'gone', 'card missing from catalog keeps its row');
assert.equal(collection[0].variant, 'normal');
assert.equal(collection[0].condition, 'NM');

const text = toCsv(CSV_COLUMNS.collection, collection);
assert.ok(text.startsWith('﻿card_id,set_code,number,name,'), 'BOM and header');
assert.ok(text.endsWith('\r\n'));
const lines = text.slice(1).trim().split('\r\n');
assert.equal(lines.length, 4);
assert.equal(lines[3], "sv3pt5-25,MEW,25,Pikachu,151,Common,reverse,NM,2,true,,'=cmd,2026-12-11,2.35,dex");

const wish = exportRows('wishlist', [
  { uid: 'wish:sv3pt5-6', card_id: 'sv3pt5-6', set_id: 'sv3pt5', name: 'Charizard ex', number: '6', priority: 1, max_price: 18.5, added_at: day },
  { uid: 'wish:me5-12', card_id: 'me5-12', set_id: 'me5', name: 'Armarouge', number: '12', deleted: true },
], ctx);
assert.deepEqual(wish, [{ card_id: 'sv3pt5-6', set_code: 'MEW', number: '6', name: 'Charizard ex', set_name: '151',
  rarity: 'Double Rare', note: '', added_at: '2026-12-11', priority: 1, max_price_eur: 18.5, market_price_eur: 20,
  variant: 'any', quantity: 1 }], 'an old wish: any variant, one copy');
const wish2 = exportRows('wishlist', [{ uid: 'wish:sv3pt5-25', card_id: 'sv3pt5-25', set_id: 'sv3pt5', name: 'Pikachu', number: '25',
  variant: 'reverse', qty: 2 }], ctx);
assert.deepEqual([wish2[0].variant, wish2[0].quantity, wish2[0].market_price_eur], ['reverse', 2, 2.35], 'the wished variant and its price');
assert.ok(CSV_COLUMNS.wishlist.join(',').endsWith('added_at,market_price_eur,variant,quantity'), 'new columns only at the end');

const incoming = exportRows('incoming', [
  { uid: 'inc:o1:me5-12:normal', card_id: 'me5-12', set_id: 'me5', name: 'Armarouge', number: '12', variant: 'normal', qty: 3,
    received: 1, order_id: 'o1', shop: 'Shop, Ltd', price_eur: 0.5, eta: '2026-12-20', added_at: day },
  { uid: 'inc:o2:sv3pt5-6:normal', card_id: 'sv3pt5-6', set_id: 'sv3pt5', qty: 1, received: 1, order_id: 'o2' },
  { uid: 'inc:o3:sv3pt5-25:normal', card_id: 'sv3pt5-25', set_id: 'sv3pt5', qty: 2, received: 0, deleted: true, order_id: 'o3' },
], ctx);
assert.equal(incoming.length, 1, 'only cards still in transit');
assert.deepEqual(incoming[0], { card_id: 'me5-12', set_code: 'PBL', number: '12', name: 'Armarouge', set_name: 'Pitch Black',
  rarity: '', note: '', added_at: '2026-12-11', variant: 'normal', quantity: 3, received: 1, in_transit: 2, order_id: 'o1',
  shop: 'Shop, Ltd', price_eur: 0.5, eta: '2026-12-20' });
assert.match(toCsv(CSV_COLUMNS.incoming, incoming), /,"Shop, Ltd",0\.5,2026-12-20,,2026-12-11\r\n$/);

assert.throws(() => exportRows('binders', [], ctx));
assert.equal(csvFileName('collection', day), 'pokemon-collection-2026-12-11.csv');
console.log('PASS: CSV cells (quotes, formulas, numbers), stable columns, collection/wishlist/in-transit rows, file name');
'''


def main():
    subprocess.run(['node', '--input-type=module'], input=TEST, cwd=ROOT, text=True, check=True)
    app = (ROOT / 'web/app.js').read_text()
    # Export in settings is available to everyone, including a guest, and does not use the network.
    dialog = app[app.index('async function settingsDlg('):app.index('async function runSync(')]
    assert 'data-export' in dialog and 'exportKinds().map(' in dialog
    # "In transit" is offered only while rows from older versions are still in transit; collection and wishlist always.
    kinds = app[app.index('const exportKinds = '):]
    kinds = kinds[:kinds.index('\n')]
    assert "['collection', 'wishlist']" in kinds and "['incoming']" in kinds and 'S.incoming.some(inTransit)' in kinds, kinds
    export = app[app.index('function exportCsv('):app.index('async function runSync(')]
    assert 'fetch(' not in export and 'sync(' not in export, 'export must stay on the device'
    assert "'export.js'" in (ROOT / 'web/sw.js').read_text(), 'export.js must be in the offline shell'
    print('PASS: export buttons in settings for every mode, no network, module in the offline shell')


if __name__ == '__main__':
    main()
