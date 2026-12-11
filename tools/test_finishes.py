"""Card finishes (master set): collection in Apps Script on TCGdex stubs and parsing in the PWA (web/finishes.js).

Backend: the finish key, tiers, the finish price (reverse — the *-holo fields), the column string; the finishes job on an
old-width sheet — the column at the end, a sheet copy once, an empty illustrator is backfilled, row timestamps, a REST failure does not
overwrite the previous row and the set is retried, the daily limit, a repeat without changes.
PWA: parsing the column, ru/en labels, the finish price without falling back to the regular price, counting slots, progress.
"""
from pathlib import Path
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]

SAMPLE = [
    {'type': 'normal', 'size': 'standard'},
    {'type': 'reverse', 'size': 'standard'},
    {'type': 'reverse', 'size': 'standard', 'foil': 'pokeball', 'pricing': {
        'cardmarket': {'unit': 'EUR', 'trend': 0.25, 'avg30': 0.28, 'low': 0.02, 'trend-holo': 0.43, 'avg30-holo': 0.3, 'low-holo': 0.02},
        'tcgplayer': {'unit': 'USD', 'holofoil': {'marketPrice': 0.3}}}},
    {'type': 'reverse', 'size': 'standard', 'foil': 'masterball', 'pricing': {
        'cardmarket': {'unit': 'EUR', 'trend': 0, 'avg30': None, 'low': 0.7, 'trend-holo': 1.44, 'avg30-holo': 1.98, 'low-holo': 0.7},
        'tcgplayer': {'unit': 'USD', 'holofoil': {'marketPrice': 1.06}}}},
    {'type': 'holo', 'size': 'jumbo', 'stamp': ['set-logo'], 'pricing': {'cardmarket': {'unit': 'EUR', 'trend': 5}}},
    {'type': 'holo', 'subtype': 'shadowless', 'stamp': ['1st-edition'], 'size': 'standard'},
    {'type': 'holo', 'subtype': 'unlimited', 'size': 'standard'},
]

BACKEND = r"""
const assert = require('node:assert/strict');
systemActivity_ = () => {};
const SAMPLE = %s;
assert.deepEqual(SAMPLE.map(finishKey_), ['normal', 'reverse', 'reverse.pokeball', 'reverse.masterball',
  'holo.stamp-set-logo.jumbo', 'holo.print-shadowless.stamp-1st-edition', 'holo']);
assert.equal(finishKey_({ type: 'Reverse', foil: 'Cracked Ice!', size: 'standard' }), 'reverse.cracked-ice');
assert.equal(finishKey_({ type: 'weird' }), 'normal');
assert.deepEqual(finishPrice_(SAMPLE[2]), [0.43, 0.3, 0.02, 0.3], 'reverse finish takes the reverse holo fields');
assert.deepEqual(finishPrice_(SAMPLE[3]), [1.44, 1.98, 0.7, 1.06]);
assert.deepEqual(finishPrice_({ type: 'holo', pricing: { cardmarket: { unit: 'USD', trend: 3 }, tcgplayer: { unit: 'USD', holofoil: { marketPrice: 2 } } } }), ['', '', '', 2]);
assert.equal(finishesCell_(SAMPLE, true), 'normal|holo|reverse|holo.print-shadowless.stamp-1st-edition|holo.stamp-set-logo.jumbo:5|reverse.masterball:1.44:1.98:0.7:1.06|reverse.pokeball:0.43:0.3:0.02:0.3');
assert.equal(finishesCell_(SAMPLE, false), 'normal|holo|reverse|holo.print-shadowless.stamp-1st-edition|holo.stamp-set-logo.jumbo|reverse.masterball|reverse.pokeball');
assert.equal(finishesCell_([], true), '');
assert.equal(COLS.Catalog.at(-1), 'finishes');
assert.equal(CAT.finishes, CAT.illustrator + 1, 'appended after illustrator');

// A sheet of the previous version (up to and including illustrator).
const oldWidth = CAT.finishes;
let width = oldWidth;
const row = (id, setId, setName, number, name, extra = {}) => {
  const values = Array(oldWidth).fill('');
  Object.assign(values, { [CAT.card_id]: id, [CAT.set_id]: setId, [CAT.set_name]: setName, [CAT.number]: number,
    [CAT.name]: name, [CAT.cm_trend]: 1.5, [CAT.updated_at]: 10 });
  for (const [k, v] of Object.entries(extra)) values[CAT[k]] = v;
  return values;
};
const values = [COLS.Catalog.slice(0, oldWidth),
  row('sv8pt5-1', 'sv8pt5', 'Prismatic Evolutions', '1', 'Exeggcute'),
  row('sv8pt5-2', 'sv8pt5', 'Prismatic Evolutions', '2', 'Exeggutor', { illustrator: 'Kept' }),
  row('sv8pt5-3', 'sv8pt5', 'Prismatic Evolutions', '3', 'Durant'),
  row('svp-1', 'svp', 'Scarlet & Violet Black Star Promos', '1', 'Sprigatito'),
  row('xy1-1', 'xy1', 'Unknown Set Name', '1', 'Venusaur')];
let backups = 0;
const sheet = {
  getMaxColumns: () => width, getLastRow: () => values.length, getLastColumn: () => values[0].length,
  insertColumnsAfter: (index, n) => { assert.equal(index, oldWidth); width += n; },
  copyTo: () => ({ setName: name => { assert.equal(name, 'Catalog_backup_finishes'); backups++; book[name] = {}; } }),
  getRange: (r, c, n, w) => {
    assert.ok(c + w - 1 <= width, 'range outside physical width');
    const range = {
      getValues: () => Array.from({ length: n }, (_, y) => Array.from({ length: w }, (_, x) => values[r + y - 1]?.[c + x - 1] ?? '')),
      setValues: input => { input.forEach((line, y) => line.forEach((v, x) => { values[r + y - 1][c + x - 1] = v; })); return range; },
      setFontWeight() { return range; },
    };
    return range;
  },
};
const sets = { getLastRow: () => 3, getRange: () => ({ getDisplayValues: () => [['svp', 'SVP', 'SV', 'SVP', 1, 1, '2023/01/01'], ['sv8pt5', 'PRE', 'SV', 'PRE', 3, 3, '2025/01/17']] }) };
const book = { Catalog: sheet, Sets: sets };
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: name => book[name] }), flush() {} };
global.Utilities = { formatDate: () => '2026-12-11' };
const properties = new Map();
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => properties.get(k), setProperty: (k, v) => properties.set(k, v), deleteProperty: k => properties.delete(k) }) };
ensureCatalogDexColumns_(sheet);
assert.equal(values[0][CAT.finishes], 'finishes');

const gql = {
  'sv08.5': [
    { id: 'sv08.5-001', localId: '001', name: 'Exeggcute', illustrator: 'Arita', variants_detailed: SAMPLE.slice(0, 4).map(({ pricing, ...v }) => v) },
    { id: 'sv08.5-002', localId: '002', name: 'Exeggutor', illustrator: 'Other', variants_detailed: [{ type: 'normal', size: 'standard' }, { type: 'reverse', size: 'standard' }] },
    { id: 'sv08.5-003', localId: '003', name: 'Durant', illustrator: '', variants_detailed: [{ type: 'reverse', foil: 'pokeball', size: 'standard' }] },
    { id: 'sv08.5-099', localId: '099', name: 'Not in our catalog', variants_detailed: [{ type: 'normal' }] },
    { id: 'sv08.5x-001', localId: '001', name: 'Exeggcute', variants_detailed: [{ type: 'holo' }] }],
  svp: [{ id: 'svp-001', localId: '001', name: 'Sprigatito', illustrator: 'Promo Artist', variants_detailed: [{ type: 'holo', size: 'standard' }] }],
};
let graphqlCalls = 0, restCalls = 0, restDown = new Set();
global.UrlFetchApp = { fetch: (url, options) => {
  graphqlCalls++;
  assert.equal(url, TCGDEX_GRAPHQL);
  const id = JSON.parse(options.payload).query.match(/id: "([^"]+)-"/)[1];
  return { getResponseCode: () => gql[id] ? 200 : 500, getContentText: () => JSON.stringify({ data: { cards: gql[id] } }) };
} };
dexFetch_ = paths => paths.map(path => {
  if (path === '/sets') return [{ id: 'sv08.5', name: 'Prismatic Evolutions' }, { id: 'svp', name: 'SVP Black Star Promos' }];
  restCalls++;
  const id = decodeURIComponent(path.replace('/cards/', ''));
  if (restDown.has(id)) return null;
  const card = gql['sv08.5'].find(c => c.id === id);
  return card && { ...card, variants_detailed: id === 'sv08.5-001' ? SAMPLE.slice(0, 4) : card.variants_detailed.map(v => ({ ...v, pricing: { cardmarket: { unit: 'EUR', 'trend-holo': 2 } } })) };
});

restDown.add('sv08.5-003');
const before = Date.now();
startJob_('finishes');
stepFinishes_(() => false);
const byId = id => values.find(v => v[CAT.card_id] === id);
assert.equal(byId('sv8pt5-1')[CAT.finishes], 'normal|reverse|reverse.masterball:1.44:1.98:0.7:1.06|reverse.pokeball:0.43:0.3:0.02:0.3');
assert.equal(byId('sv8pt5-1')[CAT.illustrator], 'Arita', 'empty illustrator filled');
assert.ok(byId('sv8pt5-1')[CAT.updated_at] >= before, 'row time bumped');
assert.equal(byId('sv8pt5-1')[CAT.cm_trend], 1.5, 'prices kept');
assert.equal(byId('sv8pt5-2')[CAT.finishes], 'normal|reverse', 'base finishes need no REST call');
assert.equal(byId('sv8pt5-2')[CAT.illustrator], 'Kept', 'existing illustrator kept');
assert.equal(byId('sv8pt5-3')[CAT.finishes] || '', '', 'failed REST keeps the previous value');
assert.equal(byId('sv8pt5-3')[CAT.updated_at], 10);
assert.equal(byId('svp-1')[CAT.finishes], 'holo', 'promo set mapped through PROMO_SETS');
assert.equal(byId('xy1-1')[CAT.finishes] || '', '', 'set without a TCGdex match is skipped');
assert.equal(backups, 1);
let job = job_('finishes');
assert.deepEqual(job.queue, ['sv8pt5'], 'set with a failed card is retried');
assert.deepEqual(job.noData, ['xy1']);
assert.equal(job.calls, 2, 'REST only for cards with special finishes');

restDown.clear();
const cell1 = byId('sv8pt5-1')[CAT.finishes];
stepFinishes_(() => false);
assert.equal(byId('sv8pt5-3')[CAT.finishes], 'reverse.pokeball:2');
assert.equal(byId('sv8pt5-1')[CAT.finishes], cell1, 'unchanged');
assert.equal(backups, 1, 'backup only once');
assert.ok(properties.get('LAST_finishes'), 'job finished');

// A repeat without changes does not write row timestamps.
const snapshot = JSON.stringify(values);
startJob_('finishes');
stepFinishes_(() => false);
assert.equal(JSON.stringify(values), snapshot, 'idempotent');

// The daily request limit: a set is postponed whole.
startJob_('finishes');
properties.set('JOB_finishes', JSON.stringify({ ...job_('finishes'), day: '2026-12-11', calls: FINISHES_DAILY_CARDS - 1 }));
const restBefore = restCalls;
stepFinishes_(() => false);
assert.equal(restCalls, restBefore, 'no REST over the daily limit');
assert.ok(job_('finishes').queue.includes('sv8pt5'), 'set waits for the next day');

// The one-off run after a release — once.
['catalog', 'promos', 'fallback', 'prices', 'packs', 'dexMetadata'].forEach(n => properties.set('LAST_' + n, String(Date.now())));
properties.set('JOB_catalog', JSON.stringify({ queue: [], finished: 1 }));
properties.set('DEX_METADATA_REVISION', DEX_METADATA_REVISION); properties.set('ILLUSTRATOR_REVISION', ILLUSTRATOR_REVISION);
properties.set('FX', JSON.stringify({ at: Date.now(), rates: {} }));
properties.set('LAST_finishes', String(Date.now())); properties.set('JOB_finishes', JSON.stringify({ queue: [], finished: 1 }));
let runs = 0;
stepFinishes_ = () => { runs++; };
supplementSpritzeePromo_ = () => {}; fillPromoImages_ = () => {};
tick_();
assert.equal(runs, 1);
assert.equal(properties.get('FINISHES_REVISION'), FINISHES_REVISION);
properties.set('JOB_finishes', JSON.stringify({ queue: [], finished: 1 }));
tick_();
assert.equal(runs, 1, 'only once, then every 30 days');
console.log('PASS: Apps Script — finish keys and tiers, reverse prices from *-holo, compact cell, old sheet gets the column, backup once, illustrator fill, failed REST keeps value and retries, daily limit, idempotent, one-off run');
""" % json.dumps(SAMPLE)

CLIENT = r"""
import assert from 'node:assert/strict';
import { setLang } from './web/i18n.js';
import { finishesOf, finishTier, finishLabel, finishPrice, masterSlots, ownedSlots, masterProgress, isFinishKey } from './web/finishes.js';
const keys = %s;
for (const key of keys) assert.ok(key === 'normal' || key === 'holo' || key === 'reverse' || isFinishKey(key), key);
const card = { id: 'pre-1', finishes: 'normal|reverse|reverse.masterball:1.44:1.98:0.7:1.06|reverse.pokeball:0.43:0.3:0.02:0.3|holo.stamp-set-logo.jumbo:5|bad key|reverse.pokeball:9|<x>' };
assert.deepEqual(finishesOf(card).map(f => [f.key, f.tier]), [['normal', 'base'], ['reverse', 'base'], ['reverse.masterball', 'master'],
  ['reverse.pokeball', 'master'], ['holo.stamp-set-logo.jumbo', 'grand']]);
assert.deepEqual(finishesOf(card)[3].price, { cm_trend: 0.43, cm_avg30: 0.3, cm_low: 0.02, tcg_market: 0.3 });
assert.deepEqual(finishesOf({}), []);
assert.equal(finishTier('holo.print-shadowless'), 'grand');
setLang('en');
assert.equal(finishLabel('reverse.pokeball'), 'Reverse · Poké Ball');
assert.equal(finishLabel('holo.stamp-set-logo.jumbo'), 'Holo · stamp: set logo · Jumbo');
assert.equal(finishLabel('holo.print-shadowless.stamp-1st-edition'), 'Holo · shadowless · stamp: 1st edition');
assert.equal(finishLabel('normal'), 'Normal');
assert.equal(finishLabel('promo', true), 'promo');
assert.equal(finishLabel('Something odd'), 'Something odd', 'unknown value as is');
setLang('ru');
assert.equal(finishLabel('reverse.masterball', true), 'реверс · Master Ball');  // cyrillic-ok: Russian UI
assert.match(finishLabel('holo.gold'), /золотая/);  // cyrillic-ok: Russian UI
assert.deepEqual(finishPrice(card, 'reverse.pokeball', 0.9), { eur: 0.43, src: 'CM' });
assert.deepEqual(finishPrice({ finishes: 'reverse.pokeball::::2' }, 'reverse.pokeball', 0.9), { eur: 1.8, src: 'TCG≈' });
assert.deepEqual(finishPrice({ finishes: 'reverse.pokeball' }, 'reverse.pokeball', 0.9), { eur: 0, src: '' }, 'no price — not the normal price');
assert.deepEqual(finishPrice({}, 'reverse.pokeball', 0.9), { eur: 0, src: '' });
assert.deepEqual(masterSlots(card), ['normal', 'reverse', 'reverse.masterball', 'reverse.pokeball'], 'grand tier excluded');
assert.deepEqual(masterSlots({ id: 'old' }), ['*']);
const holoOnly = { id: 'h', finishes: 'holo|holo.cosmos:3' };
assert.deepEqual([...ownedSlots(holoOnly, ['normal'])], [['holo', true], ['holo.cosmos', false]], 'holo rare stored as normal');
assert.deepEqual([...ownedSlots(holoOnly, ['promo', 'holo.cosmos'])], [['holo', true], ['holo.cosmos', true]]);
assert.deepEqual([...ownedSlots(card, ['reverse'])], [['normal', false], ['reverse', true], ['reverse.masterball', false], ['reverse.pokeball', false]], 'reverse is strict');
assert.deepEqual([...ownedSlots(card, ['normal', 'normal'])].filter(x => x[1]).length, 1);
assert.deepEqual([...ownedSlots({ id: 'old' }, ['reverse'])], [['*', true]]);
const progress = masterProgress([card, holoOnly, { id: 'old' }], new Map([['pre-1', ['normal', 'reverse.pokeball']], ['h', ['normal']]]));
assert.deepEqual(progress, { have: 3, total: 7, known: 2 });
console.log('PASS: PWA — parse, tiers, labels ru/en, own price without the normal fallback, slots (holo as normal, strict reverse), progress');
""" % json.dumps(['normal', 'reverse', 'reverse.pokeball', 'reverse.masterball', 'holo.stamp-set-logo.jumbo',
                  'holo.print-shadowless.stamp-1st-edition', 'holo', 'reverse.cracked-ice', 'normal.print-1999-2000-copyright'])


def main():
    code = (ROOT / 'src/DexData.js').read_text() + (ROOT / 'src/Code.js').read_text() + '\n' + BACKEND
    subprocess.run(['node'], input=code, text=True, check=True)
    subprocess.run(['node', '--input-type=module'], input=CLIENT, text=True, check=True, cwd=ROOT)
    app = (ROOT / 'web/app.js').read_text()
    price = app[app.index('function priceOf('):app.index('// "No prices"')]
    assert "includes('.')) return finishPrice(card, variant, USD_EUR)" in price, 'priceOf uses the finish price'
    assert "'finishes.js'" in (ROOT / 'web/sw.js').read_text()
    for f in ('gallery.js', 'trade.js', 'sharing.js'):
        assert 'finishLabel' in (ROOT / 'web' / f).read_text(), f
    print('PASS: priceOf, offline shell and labels in gallery, trade and sharing use finishes.js')


if __name__ == '__main__':
    main()
