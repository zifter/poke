"""Illustrator: the Catalog.illustrator column (Apps Script) and the filter in search and the Pokédex (PWA).

The backend on stubs: the column is appended to the end of an old sheet, the catalog import fills it for new cards and
backfills known ones without overwriting, row timestamps grow (pull by catalogSince sees the edit), TCGdex promos
get the illustrator. PWA: "artist: name" in search, the "Illustrators" section in the Pokédex, an old catalog without the field.
"""
from pathlib import Path
import re
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]

BACKEND = r"""
const assert = require('node:assert/strict');
systemActivity_ = () => {};
assert.equal(COLS.Catalog[CAT.trainer_character + 1], 'illustrator', 'appended after the previous last column');
stepFinishes_ = () => {};
assert.deepEqual(COLS.Catalog.slice(0, CAT.illustrator), ['card_id', 'name', 'set_id', 'set_name', 'series', 'set_code', 'number', 'rarity',
  'supertype', 'dex', 'image', 'cm_trend', 'cm_avg30', 'cm_low', 'cm_rev_trend', 'tcg_market',
  'tcg_rev_market', 'prices_at', 'updated_at', 'price_source', 'price_url', 'dex_kind', 'trainer_character'], 'old columns keep their order');

// A sheet of the previous version: columns up to trainer_character.
const oldWidth = CAT.illustrator;
let width = oldWidth;
const row = (id, setId, number, name, extra = {}) => {
  const values = Array(oldWidth).fill('');
  Object.assign(values, { [CAT.card_id]: id, [CAT.set_id]: setId, [CAT.number]: number, [CAT.name]: name,
    [CAT.cm_trend]: 1.5, [CAT.updated_at]: 10, [CAT.dex_kind]: '' });
  for (const [k, v] of Object.entries(extra)) values[CAT[k]] = v;
  return values;
};
const values = [COLS.Catalog.slice(0, oldWidth), row('sv1-1', 'sv1', '1', 'Sprigatito'), row('sv1-2', 'sv1', '2', 'Floragato'),
  row('sv2-1', 'sv2', '1', 'Pineco')];
const sheet = {
  getMaxColumns: () => width, getLastRow: () => values.length, getLastColumn: () => values[0].length,
  insertColumnsAfter: (index, n) => { assert.equal(index, oldWidth); width += n; },
  getRange: (r, c, n, w) => {
    assert.ok(c + w - 1 <= width, 'range outside physical width');
    const range = {
      getValues: () => Array.from({ length: n }, (_, y) => Array.from({ length: w }, (_, x) => values[r + y - 1]?.[c + x - 1] ?? '')),
      setValues: input => { input.forEach((line, y) => { values[r + y - 1] ||= []; line.forEach((v, x) => { values[r + y - 1][c + x - 1] = v; }); }); return range; },
      setFontWeight() { return range; },
    };
    return range;
  },
};
const sets = { getLastRow: () => 1, getRange: () => ({ getValues: () => [], getDisplayValues: () => [], setValues() {}, setNumberFormat() {} }) };
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: name => ({ Catalog: sheet, Sets: sets })[name] }), flush() {} };
const properties = new Map();
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => properties.get(k), setProperty: (k, v) => properties.set(k, v), deleteProperty: k => properties.delete(k) }) };

ensureCatalogDexColumns_(sheet);
ensureCatalogDexColumns_(sheet);
assert.equal(values[0][CAT.illustrator], 'illustrator', 'header added once');
values[0][CAT.illustrator] = 'something else';
assert.throws(() => ensureCatalogDexColumns_(sheet), /заняты/, 'foreign header is not overwritten');  // cyrillic-ok: Russian UI
values[0][CAT.illustrator] = 'illustrator';
values[2][CAT.illustrator] = 'Kept Name';

// The catalog import: a pokemon-tcg-data dump with the artist field.
writeSets_ = () => {};
properties.set('JOB_catalog', JSON.stringify({ queue: ['sv1', 'sv2'], meta: { sv1: ['Scarlet & Violet', 'SV', 'SVI'], sv2: ['Paldea Evolved', 'SV', 'PAL'] } }));
fetchAllJson_ = urls => urls.map(url => url.endsWith('/sv1.json') ? [
  { id: 'sv1-1', name: 'Sprigatito', number: '1', artist: 'Mitsuhiro Arita' },
  { id: 'sv1-2', name: 'Floragato', number: '2', artist: 'Someone Else' },
  { id: 'sv1-3', name: 'Meowscarada', number: '3', artist: 'Akira Komayama', images: { small: 'x.png' } }]
  : url.endsWith('/sv2.json') ? [{ id: 'sv2-1', name: 'Pineco', number: '1' }] : null);
const before = Date.now();
stepCatalog_(() => false);
const byId = new Map(values.slice(1).map(v => [v[CAT.card_id], v]));
assert.equal(byId.get('sv1-1')[CAT.illustrator], 'Mitsuhiro Arita', 'backfilled');
assert.ok(byId.get('sv1-1')[CAT.updated_at] >= before, 'row time bumped for incremental pull');
assert.equal(byId.get('sv1-1')[CAT.cm_trend], 1.5, 'prices kept');
assert.equal(byId.get('sv1-2')[CAT.illustrator], 'Kept Name', 'existing value not overwritten');
assert.equal(byId.get('sv1-2')[CAT.updated_at], 10);
assert.equal(byId.get('sv2-1')[CAT.illustrator], '', 'missing artist does not erase');
assert.equal(byId.get('sv2-1')[CAT.updated_at], 10);
assert.equal(byId.get('sv1-3')[CAT.illustrator], 'Akira Komayama', 'new card');
assert.ok(properties.get('LAST_catalog'));

// A repeat pass changes nothing.
const snapshot = JSON.stringify(values);
properties.set('JOB_catalog', JSON.stringify({ queue: ['sv1', 'sv2'], meta: { sv1: ['Scarlet & Violet', 'SV', 'SVI'], sv2: ['Paldea Evolved', 'SV', 'PAL'] } }));
stepCatalog_(() => false);
assert.equal(JSON.stringify(values), snapshot, 'idempotent');

// Pull by an old and a new client: the column at the end, old positions the same.
const pulled = readCatalog_(sheet, 0);
assert.equal(pulled.catalogCols[CAT.illustrator], 'illustrator');
assert.equal(pulled.catalog.find(r => r[0] === 'sv1-1')[CAT.illustrator], 'Mitsuhiro Arita');

// Promos from TCGdex.
const promo = promoCatalogRow_({ id: 'mep-079', localId: '079', name: 'Charmeleon', illustrator: 'Kouki Saitou ', set: { id: 'mep', name: 'MEP Black Star Promos' }, category: 'Pokemon', dexId: [5] });
assert.equal(promo[CAT.illustrator], 'Kouki Saitou');

// The one-off catalog pass after a release — once.
properties.set('LAST_catalog', String(Date.now())); properties.set('JOB_catalog', JSON.stringify({ queue: [], finished: 1 }));
properties.set('DEX_METADATA_REVISION', DEX_METADATA_REVISION); properties.set('LAST_dexMetadata', String(Date.now()));
['promos', 'fallback', 'prices', 'packs'].forEach(n => properties.set('LAST_' + n, String(Date.now())));
let catalogRuns = 0;
stepCatalog_ = () => { catalogRuns++; };
supplementSpritzeePromo_ = () => {}; fillPromoImages_ = () => {};
tick_();
assert.equal(properties.get('ILLUSTRATOR_REVISION'), ILLUSTRATOR_REVISION);
assert.equal(catalogRuns, 1, 'catalog job started for the backfill');
properties.set('JOB_catalog', JSON.stringify({ queue: [], finished: 1 }));
tick_();
assert.equal(catalogRuns, 1, 'only once');
console.log('PASS: Apps Script — column appended, backfill without overwrite, row time for pull, idempotent, TCGdex promos, one-off catalog pass');
"""

CLIENT = r"""
const assert = require('node:assert/strict');
const catalog = [
  { id: 'a-1', set_id: 'old', number: '1', name: 'Pikachu', illustrator: 'Mitsuhiro Arita' },
  { id: 'b-2', set_id: 'new', number: '2', name: 'Raichu', illustrator: 'mitsuhiro arita' },
  { id: 'b-10', set_id: 'new', number: '10', name: 'Eevee', illustrator: 'Atsuko Nishida' },
  { id: 'c-3', set_id: 'new', number: '3', name: 'Arita Fan' },
];
setCatalog(catalog);
setSets([['old', 'Old', 'S', 'OLD', 10, 10, '1999/01/09'], ['new', 'New', 'S', 'NEW', 10, 10, '2026/01/09']]);
assert.deepEqual(search('artist: Arita').map(c => c.id), ['b-2', 'a-1'], 'case-insensitive, newest set first');
assert.deepEqual(search('Illustrator:ATSUKO').map(c => c.id), ['b-10']);
assert.deepEqual(search('иллюстратор: nishida').map(c => c.id), ['b-10']);  // cyrillic-ok: Russian UI
assert.deepEqual(search('arita').map(c => c.id), ['c-3'], 'plain search still by card name');
const groups = thematicDex(catalog, 'illustrators');
assert.deepEqual(groups.map(g => [g.name, g.cards.length]), [['Atsuko Nishida', 1], ['Mitsuhiro Arita', 2]]);
assert.equal(groups[1].key, illustratorKey('MITSUHIRO ARITA'));
assert.deepEqual(thematicDex([{ id: 'x', name: 'Old row without the field' }], 'illustrators'), [], 'old catalog without illustrator');
console.log('PASS: PWA — «artist:» search, illustrator groups for the dex, old catalog without the field');
"""


def main():
    code = (ROOT / 'src/DexData.js').read_text() + (ROOT / 'src/Code.js').read_text() + '\n' + BACKEND
    subprocess.run(['node'], input=code, text=True, check=True)
    subprocess.run(['node'], input=js('web/core.js', 'web/thematic-dex.js') + CLIENT, text=True, check=True, cwd=ROOT)
    app = (ROOT / 'web/app.js').read_text()
    assert "['illustrators', 'dex.illustrators']" in app and 'openIllustrator(c.illustrator)' in app
    assert re.search(r"for \(const key of \[[^\]]*'illustrator'", (ROOT / 'web/net.js').read_text()), 'old snapshot without the field keeps the local value'
    print('PASS: card window links to the illustrator dex; applyCatalog keeps illustrator from an older snapshot')


if __name__ == '__main__':
    main()
