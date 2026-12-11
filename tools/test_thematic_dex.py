"""The themed Pokédex: migrating Catalog, pull compatibility and the local interface."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

from test_upgrade import CHROME, ROOT, Server, git

BACKEND = r"""
const assert = require('node:assert/strict');
const trainer = (name, subtypes) => ({supertype: 'Trainer', name, subtypes});
assert.deepEqual(catalogDexMetadata_(trainer('Boss’s Orders', ['Supporter']), 'swsh2-154', 'swsh2'), ['supporter', 'Giovanni']);
assert.deepEqual(catalogDexMetadata_(trainer("Boss's Orders", ['Supporter']), 'sv2-172', 'sv2'), ['supporter', 'Ghetsis']);
assert.deepEqual(catalogDexMetadata_(trainer("Boss's Orders", ['Supporter']), 'new-99', 'new'), ['supporter', '']);
assert.deepEqual(catalogDexMetadata_(trainer('Brock'), 'gym1-15', 'gym1'), ['supporter', 'Brock']);
assert.deepEqual(catalogDexMetadata_({...trainer('Potion'), rules: ['Heal.']}, 'base1-94', 'base1'), ['item', '']);
assert.deepEqual(catalogDexMetadata_(trainer('Choice Belt', ['Item', 'Pokémon Tool'])), ['tool', '']);
assert.deepEqual(catalogDexMetadata_(trainer('Head Ringer Team Flare Hyper Gear', ['Pokémon Tool F'])), ['tool', '']);
assert.deepEqual(catalogDexMetadata_(trainer('Technical Machine TS-1', ['Technical Machine'])), ['item', '']);
assert.deepEqual(catalogDexMetadata_(trainer('Celebratory Fanfare'), 'mep-028', 'mep'), ['stadium', '']);
assert.deepEqual(catalogDexMetadata_(trainer("Professor's Research"), 'svp-222', 'svp'), ['supporter', 'Professor Kukui']);
assert.deepEqual(catalogDexMetadata_(trainer("Black Belt’s Training"), 'svp-219', 'svp'), ['supporter', 'Black Belt']);
assert.deepEqual(catalogDexMetadata_(trainer('Professor Elm'), 'bp-3', 'bp'), ['supporter', 'Professor Elm']);
assert.deepEqual(catalogDexMetadata_({...trainer('Dual Ball'), rules: ['Flip two coins.']}, 'ecard1-139', 'ecard1'), ['item', '']);
assert.deepEqual(catalogDexMetadata_({category: 'Energy', name: 'Basic {R} Energy'}), ['basicEnergy', '']);
assert.deepEqual(catalogDexMetadata_({category: 'Energy', energyType: 'Special', name: 'Metal Energy'}), ['specialEnergy', '']);
assert.deepEqual(catalogDexMetadata_({supertype: 'Energy', name: 'Bubbly Water Energy',
  rules: ['As long as this card is attached to a Pokémon, it provides Water Energy.']}), ['specialEnergy', '']);

const oldWidth = CAT.dex_kind;
let width = oldWidth, backup, writes = 0;
const row = (id, setId, number, name) => {
  const values = Array(oldWidth).fill('');
  values[CAT.card_id] = id; values[CAT.set_id] = setId; values[CAT.number] = number; values[CAT.name] = name;
  values[CAT.supertype] = 'Trainer'; values[CAT.cm_trend] = 0.25; values[CAT.updated_at] = 10;
  values[CAT.price_source] = 'TCGdex'; values[CAT.price_url] = 'price-url';
  return values;
};
const values = [COLS.Catalog.slice(0, oldWidth), row('swsh2-154', 'swsh2', '154', "Boss's Orders"),
  row('sv1-1', 'sv1', '1', 'Potion'), row('svp-05', 'svp', '05', 'Technical Machine')];
const empty = {getLastRow: () => 1};
const sheets = {Cards: empty, Sets: empty, Catalog: {
  getMaxColumns: () => width, getLastColumn: () => values[0].length, getLastRow: () => values.length,
  insertColumnsAfter: (index, n) => { assert.equal(index, oldWidth); width += n; },
  copyTo: () => ({setName: name => { assert.equal(writes, 0); backup = values.map(r => r.slice()); sheets[name] = {}; }}),
  getRange: (r, c, n, w) => {
    assert.ok(c + w - 1 <= width, 'range outside old physical width');
    const range = {
      getValues: () => Array.from({length: n}, (_, y) =>
        Array.from({length: w}, (_, x) => values[r + y - 1][c + x - 1] ?? '')),
      setValues: input => {
        if (r > 1) { assert.ok(backup); writes++; }
        input.forEach((line, y) => line.forEach((v, x) => { values[r + y - 1][c + x - 1] = v; }));
        return range;
      },
      setFontWeight() { return range; },
    };
    return range;
  }
}};
global.SpreadsheetApp = {getActive: () => ({getSheetByName: name => sheets[name]}), flush() {}};
const properties = new Map([['JOB_dexMetadata', JSON.stringify({queue: null})]]);
global.PropertiesService = {getScriptProperties: () => ({
  getProperty: k => properties.get(k), setProperty: (k, v) => properties.set(k, v),
})};

const old = pull_({since: 1, catalogSince: 1});
assert.equal(old.catalogCols.length, oldWidth);
assert.equal(old.catalog[0][CAT.cm_trend], .25);
ensureCatalogDexColumns_(sheets.Catalog);
ensureCatalogDexColumns_(sheets.Catalog);

let outage = true;
fetchAllJson_ = urls => urls.map(url => url.endsWith('/swsh2.json') ?
  [Object.assign(trainer('Boss’s Orders', ['Supporter']), {id: 'swsh2-154'})] :
  url.endsWith('/sv1.json') && !outage ? [Object.assign(trainer('Potion', ['Item']), {id: 'sv1-1'})] : null);
dexFetch_ = paths => paths.map(path => path === '/sets/svp' ?
  {cards: [{id: 'svp-005', localId: '005', name: 'Technical Machine'}]} :
  {id: 'svp-005', category: 'Trainer', trainerType: 'Tool', name: 'Technical Machine', set: {id: 'svp'}});
stepDexMetadata_(sheets.Catalog, () => false);
const migrated = pull_({since: 1, catalogSince: 10});
assert.deepEqual(migrated.catalogCols.slice(oldWidth), ['dex_kind', 'trainer_character', 'illustrator', 'finishes']);
assert.deepEqual(migrated.catalog.map(r => r.slice(oldWidth)), [['supporter', 'Giovanni', '', ''], ['tool', '', '', '']]);
assert.equal(migrated.catalog[0][CAT.price_source], 'TCGdex');
assert.equal(migrated.catalog[0][CAT.price_url], 'price-url');
assert.equal(migrated.catalog[0][CAT.cm_trend], .25);
assert.equal(backup[1][CAT.updated_at], 10);
assert.equal(backup[1][CAT.dex_kind], undefined);
assert.equal(writes, 1);
stepDexMetadata_(sheets.Catalog, () => false);
assert.equal(writes, 1);
outage = false;
startJob_('dexMetadata');
stepDexMetadata_(sheets.Catalog, () => false);
assert.equal(values[2][CAT.dex_kind], 'item');
assert.equal(writes, 2);
const wrongType = row('me55c-69', 'me55c', '69', "Erika’s Jigglypuff");
wrongType[CAT.dex_kind] = 'other';
values.push(wrongType);
const promo = row('svp-222', 'svp', '222', "Professor's Research");
promo[CAT.dex_kind] = 'supporter';
values.push(promo);
startJob_('dexMetadata');
stepDexMetadata_(sheets.Catalog, () => false);
assert.equal(wrongType[CAT.supertype], 'Pokémon');
assert.equal(wrongType[CAT.dex], '39');
assert.equal(wrongType[CAT.dex_kind], '');
assert.equal(wrongType[CAT.cm_trend], .25);
assert.equal(promo[CAT.trainer_character], 'Professor Kukui');
assert.ok(promo[CAT.updated_at] > wrongType[CAT.updated_at]);
assert.equal(writes, 4);
console.log('PASS: typed imports, old pull, additive migration, backup, delta, price preservation and retry');
"""

OLD = r"""<!doctype html><meta charset="utf-8"><script type="module">
try {
  const {idb, setMeta} = await import('./core.js');
  const rows = CARDS.map(({dex_kind, trainer_character, ...old}) => ({...old, updated_at: 10}));
  await idb.putMany('catalog', rows);
  await setMeta('catalogSince', 10);
  await setMeta('since', 1);
  await setMeta('dex', [[95, 'Onix', 1]]);
  await idb.putMany('cards', [{uid:'local', card_id:'x-1', name:'Temple of Sinnoh', qty:1, dirty:1, updated_at:9}]);
  location.href = '/new/index.html';
} catch (error) { fetch('/result', {method:'POST', body:'SEEDERR '+error.stack}); }
</script>"""

PROBE = r"""<script type="module">
const {$, assert} = { $: s => document.querySelector(s), assert: (condition, m) => { if (!condition) throw Error(m); } };
const {S, idb, setMeta} = await import('./core.js');
const {sync} = await import('./net.js');
const until = async fn => {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('Timed out: ' + fn);
};
const actualFetch = window.fetch;
const fixture = CARDS;
let legacy = false, pushes = 0, pulls = 0, offline = false, losePush = true;
Object.defineProperty(navigator, 'onLine', {get: () => !offline});
window.fetch = async (url, init) => {
  if (!String(url).endsWith('/fake-api')) return actualFetch(url, init);
  assert(!offline, 'API called offline');
  const req = JSON.parse(init.body);
  const reply = {ok: true, serverTime: 100};
  if (req.action === 'settings') reply.document = null;
  if (req.action === 'push') {
    pushes++;
    assert(req.rows.some(r => r.uid === 'local'), 'dirty row missing from push');
    if (losePush) throw Error('Lost push response');
    reply.accepted = 1;
  }
  if (req.action === 'activityPush') reply.ids = req.events.map(e => e.id);
  if (req.action === 'activityPull') Object.assign(reply, {cursor: 0, events: []});
  if (req.action === 'pull') {
    assert(req.catalogSince === (legacy ? 20 : 10), 'catalog cursor reset');
    pulls++;
    const catalogCols = Object.keys(fixture[0]).filter(k => k !== 'id' && (!legacy || !['dex_kind', 'trainer_character'].includes(k)));
    const cards = legacy ? [{...fixture[2], cm_trend: .42, updated_at: 30}] : fixture;
    Object.assign(reply, {cards: [], catalogCols, catalog: cards.map(card => catalogCols.map(key => card[key] ?? ''))});
  }
  return new Response(JSON.stringify(reply));
};
const section = name => $('[data-dex-section="' + name + '"]').click();
const find = name => [...document.querySelectorAll('[data-dex-entry]')].find(button => button.querySelector('b').textContent === name);
const check = async () => {
  await until(() => S.catalog.length && $('#view').innerText.includes('Моя коллекция'));  // cyrillic-ok: Russian UI
  $('nav [data-tab=dex]').click();
  assert($('[data-n="95"]'), 'species Pokédex broken');
  section('stadiums');
  assert(!$('#dexIncomplete').hidden, 'missing metadata should show loading text');
  await setMeta('syncUrl', '/fake-api');
  await setMeta('token', 'test');
  await sync().then(() => { throw Error('Lost push should reject'); }, error => assert(error.message === 'Lost push response', error.message));
  assert((await idb.all('cards'))[0].dirty === 1, 'dirty cleared without ACK');
  losePush = false;
  $('#syncBtn').click();
  await until(() => find('Temple of Sinnoh'));
  assert(pushes === 2 && pulls === 1, 'unexpected sync sequence');
  assert((await idb.all('cards'))[0].dirty === 0, 'acknowledged row stayed dirty');
  assert(find('Temple of Sinnoh').textContent.includes('1/2'), 'stadium editions not grouped');
  assert($('#themedDexList').innerText.includes('Собрано 1 из 1'), 'stadium progress wrong');  // cyrillic-ok: Russian UI
  legacy = true;
  await sync();
  assert(S.byId.get('x-3').dex_kind === 'supporter' && S.byId.get('x-3').trainer_character === 'Brock', 'old pull removed metadata');
  assert(S.byId.get('x-3').cm_trend === .42, 'old pull did not update the price');
  await navigator.serviceWorker.ready;
  assert(await caches.match(new URL('thematic-dex.js', location)), 'thematic module missing from offline shell');
  offline = true;
  section('trainers');
  const input = $('#themedDexQuery');
  input.value = 'brock';
  input.dispatchEvent(new Event('input'));
  assert(find('Brock') && !find('Giovanni'), 'search did not filter characters');
  S.setMap.set('x', { id: 'x', name: 'Test', code: 'X', release: '2024/03/22' });
  find('Brock').click();
  assert($('#dexTeam').innerText.includes('Onix'), 'trainer team missing');
  assert(/Последний выпуск: Test \(X\), 22 марта 2024/.test($('.latest-release')?.innerText) && $('.latest-release [data-latest-set=x]'), 'latest release: ' + ($('.latest-release')?.innerText || 'none'));  // cyrillic-ok: Russian UI
  assert($('#dexEditions .tile-price').textContent.includes('42'), 'cached price missing');
  $('#dexEditions .tile').click();
  assert($('#dlg').open, 'existing card dialog failed');
  $('#bAdd').click();
  await until(() => S.owned.get('x-3') && $('#dexEditions .tile.owned'));
  await until(() => $('#bAdd').innerText === '+1');
  closeDlg();
  $('#dexBack').click();
  $('[data-dex-mode=own]').click();
  assert(find('Brock')?.classList.contains('own') && (await idb.all('cards')).some(c => c.card_id === 'x-3' && c.dirty),
    'offline addition not reflected');
  section('items');
  $('[data-dex-kind=tool]').click();
  assert(find('Choice Belt') && !find('Potion'), 'Pokémon Tool filter broken');
  section('energies');
  assert(find('Fire Energy').textContent.includes('0/2'), 'basic energy editions not grouped by type');
  $('[data-dex-kind=specialEnergy]').click();
  assert(find('Metal Energy') && !find('Fire Energy'), 'special energy filter broken');
  section('trainers');
  document.querySelector('[data-dex-mode=all]').click();
  const query = $('#themedDexQuery');
  query.value = 'boss';
  query.dispatchEvent(new Event('input'));
  assert(find('Giovanni') && find('Ghetsis') && find("Boss's Orders"), 'shared Supporters lost');
  assert($('#themedDexList').innerText.includes('Собрано 1 из 3'), 'unattributed print counted as a character');  // cyrillic-ok: Russian UI
};
try {
  await check();
  await actualFetch('/result', {method: 'POST', body: 'RESULT OK'});
} catch (error) { await actualFetch('/result', {method: 'POST', body: 'RESULT ' + error.stack}); }
</script>"""


def ui_test():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    fixtures = [
        ('Temple of Sinnoh', 'Trainer', 'stadium', ''),
        ('Temple of Sinnoh', 'Trainer', 'stadium', ''),
        ('Brock', 'Trainer', 'supporter', 'Brock'),
        ("Brock’s Onix", 'Pokémon', '', ''),
        ("Boss's Orders", 'Trainer', 'supporter', 'Giovanni'),
        ("Boss's Orders", 'Trainer', 'supporter', 'Ghetsis'),
        ("Boss's Orders", 'Trainer', 'supporter', ''),
        ('Potion', 'Trainer', 'item', ''),
        ('Choice Belt', 'Trainer', 'tool', ''),
        ('Fire Energy', 'Energy', 'basicEnergy', ''),
        ('Basic {R} Energy', 'Energy', 'basicEnergy', ''),
        ('Metal Energy', 'Energy', 'specialEnergy', ''),
    ]
    cards = json.dumps([
        dict(id=f'x-{i}', card_id=f'x-{i}', set_id='x', set_name='Test', set_code='X', number=str(i),
             name=name, dex='95' if i == 4 else '', image='', cm_trend=.20, supertype=supertype, updated_at=20,
             dex_kind=kind, trainer_character=character)
        for i, (name, supertype, kind, character) in enumerate(fixtures, 1)
    ])
    with tempfile.TemporaryDirectory(prefix='pokedex-thematic-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        old = tmp / 'old'
        shutil.copytree(ROOT / 'web', new)
        old.mkdir()
        (old / 'i18n').mkdir()
        for filename in ('core.js', 'i18n.js', 'langs.js', 'i18n/ru.js', 'i18n/en.js'):
            try:
                (old / filename).write_text(git('show', f'HEAD:web/{filename}'))
            except subprocess.CalledProcessError:   # before the dictionaries were split into files there were none
                pass
        (old / 'seed.html').write_text(OLD.replace('CARDS', cards))
        path = new / 'index.html'
        html = path.read_text()
        path.write_text(html.replace('</body>', PROBE.replace('CARDS', cards) + '</body>'))
        server = Server(tmp)
        try:
            result = server.run('/old/seed.html', tmp / 'profile')
        finally:
            server.httpd.shutdown()
    assert result == 'RESULT OK', result
    print('PASS: old IndexedDB data, delta and rollback pull, dirty without ACK, thematic filters, offline cache and collection edits')


if __name__ == '__main__':
    subprocess.run(['node'], input=(ROOT / 'src/Code.js').read_text() + '\n' + BACKEND, text=True, check=True)
    ui_test()
