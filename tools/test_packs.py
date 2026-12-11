"""Booster pack prices (the Packs sheet) without Google or network: sources, writing, history, retries, pull."""
import pathlib, subprocess

source = (pathlib.Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests = r'''
const assert = require('node:assert/strict');
systemActivity_ = () => {};
let properties = {};
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => properties[k], setProperty: (k, v) => properties[k] = v }) };
// A simple in-memory spreadsheet: sheet → array of rows (the first is the header).
const sheets = {
  Sets: [['set_id', 'name'], ['sv3pt5', '151'], ['me5', 'Pitch Black'], ['svp', 'Scarlet & Violet Black Star Promos'], ['base1', 'Base']],
  Prices: [['date', 'card_id', 'cm_trend', 'cm_avg30', 'tcg_market', 'source']],
  Catalog: [['card_id']], Cards: [['card_id']],
};
function sheet(name) {
  if (!sheets[name]) return null;
  const rows = sheets[name];
  return {
    getLastRow: () => rows.length,
    getRange(r, c, n = 1, w = 1) {
      const range = {
        getValues: () => rows.slice(r - 1, r - 1 + n).map(x => { const o = x.slice(c - 1, c - 1 + w); while (o.length < w) o.push(''); return o; }),
        setValues: v => { v.forEach((row, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; row.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = x; }); }); return range; },
        setFontWeight: () => range,
      };
      return range;
    },
    setFrozenRows: () => {},
  };
}
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: sheet, insertSheet: n => { sheets[n] = []; return sheet(n); } }) };
global.Utilities = { sleep: () => {}, formatDate: () => '2026-11-24' };
const json = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
let tcgDown = false, cmEmpty = false;
const routes = {
  [CM_NONSINGLES]: () => json(200, { products: cmEmpty ? [] : [
    { idProduct: 1, name: '151 Booster', categoryName: 'Pokémon Booster' },
    { idProduct: 2, name: 'Pitch Black Booster', categoryName: 'Pokémon Booster' },
    { idProduct: 3, name: 'Pitch Black Booster Box', categoryName: 'Pokémon Booster' },
    { idProduct: 4, name: 'Base Set Booster', categoryName: 'Pokémon Booster' }] }),
  [CM_PRICE_GUIDE]: () => json(200, { priceGuides: [{ idProduct: 1, trend: 24.42, avg30: 23.1, low: 17.88 }, { idProduct: 2, trend: 4.97, low: 3.9 }, { idProduct: 4, trend: 0 }] }),
  [TCGCSV + '/groups']: () => json(200, { results: [{ groupId: 10, name: 'SV: Scarlet & Violet 151' }, { groupId: 11, name: 'ME05: Pitch Black' }, { groupId: 12, name: 'Base Set' }] }),
  [TCGCSV + '/10/products']: () => json(200, { results: [{ productId: 100, name: '151 Booster Pack' }, { productId: 101, name: '151 Sleeved Booster Pack' }] }),
  [TCGCSV + '/10/prices']: () => json(200, { results: [{ productId: 100, marketPrice: 27.52, subTypeName: 'Normal' }] }),
  [TCGCSV + '/11/products']: () => tcgDown ? json(502, {}) : json(200, { results: [{ productId: 110, name: 'Pitch Black Booster Pack' }] }),
  [TCGCSV + '/11/prices']: () => tcgDown ? json(502, {}) : json(200, { results: [{ productId: 110, marketPrice: 5.94 }] }),
  [TCGCSV + '/12/products']: () => json(200, { results: [{ productId: 120, name: 'Base Set Booster Pack' }] }),
  [TCGCSV + '/12/prices']: () => json(200, { results: [] }),
};
global.UrlFetchApp = { fetch: u => routes[u](), fetchAll: reqs => reqs.map(r => routes[r.url]()) };

// Set selection: a promo is not a booster.
assert.deepEqual(packSets_().map(s => s.id), ['sv3pt5', 'me5', 'base1']);
assert.equal(packNorm_('SV: Scarlet & Violet 151'), 'scarlet violet 151');
assert.ok(packKeys_('151').includes('scarlet violet 151'));

// The first pass: TCGplayer for Pitch Black is unavailable → CM is written, the set stays in the queue.
tcgDown = true;
startJob_('packs'); stepPacks_(() => false);
const P = () => Object.fromEntries(sheets.Packs.slice(1).map(r => [r[PACK.set_id], r]));
assert.equal(P().sv3pt5[PACK.cm_trend], 24.42); assert.equal(P().sv3pt5[PACK.tcg_market], 27.52); assert.equal(P().sv3pt5[PACK.cm_avg30], 23.1);
assert.equal(P().me5[PACK.cm_trend], 4.97); assert.equal(P().me5[PACK.tcg_market], '');
assert.ok(!P().base1, 'a zero CM price and empty TCG prices — no row');
assert.deepEqual(job_('packs').queue, ['me5']); assert.equal(properties.LAST_packs, undefined);
assert.deepEqual(sheets.Prices.slice(1).map(r => r[1]), ['pack:sv3pt5', 'pack:me5']);
assert.equal(sheets.Prices[1][5], 'packs');
// A repeat: Cardmarket is already done and is not downloaded again (an empty answer would not erase the price); TCG is appended.
tcgDown = false; cmEmpty = true;
stepPacks_(() => false);
assert.equal(P().me5[PACK.cm_trend], 4.97); assert.equal(P().me5[PACK.tcg_market], 5.94);
assert.deepEqual(job_('packs').queue, []); assert.ok(properties.LAST_packs);
// A new cycle with an empty Cardmarket does not erase prices.
startJob_('packs'); stepPacks_(() => false);
assert.equal(P().sv3pt5[PACK.cm_trend], 24.42);
// A source error — the queue is kept, the job does not finish.
const last = properties.LAST_packs;
startJob_('packs'); routes[CM_NONSINGLES] = () => json(500, {});
stepPacks_(() => false);
assert.ok(job_('packs').error); assert.equal(properties.LAST_packs, last); assert.equal(job_('packs').queue.length, 3);
// Pull returns the whole snapshot; the status sees the job.
const snap = packsSnapshot_();
assert.equal(snap.length, 2); assert.equal(snap.find(p => p.set_id === 'me5').tcg_market, 5.94);
assert.ok(status_().packs);
console.log('PASS: set selection, CM/TCG, error retries, an empty answer does not erase, pack:* history, the pull snapshot, status');
'''
subprocess.run(['node'], input=source + '\n' + tests, text=True, check=True)
