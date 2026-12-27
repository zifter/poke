"""CSV import (web/import.js, web/import-ui.js): formats, matching, repeated files, undo — and the screen in the real app.

Node: a fixture per format in tools/import_fixtures/ (real headers, invented rows; where the headers were confirmed —
openspec/changes/csv-import/design.md), delimiters, quoting, encodings, our own export round trip, the plan of quantities,
20,000 rows, the log entries in the Apps Script backend and the rows in the Drive sheet.
Chrome (offline): settings → file → total → add → repeat → undo in both themes, picking a card for a skipped row; orders on the way,
the wishlist and "Recently added" stay; an unknown layout; bad files; HTML in a file is text; no overflow at 320 px.

  python3 tools/test_import.py [--shots DIR]  — without Chrome only the Node part runs.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import base64, http.server, json, shutil, subprocess, sys, tempfile, threading, time, urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome  # noqa: E402

FIXTURES = ROOT / 'tools/import_fixtures'

SETS = [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22'], ['base1', 'Base', 'Base', 'BS', 102, 102, '1999/01/09'],
        ['sm1', 'Sun & Moon', 'Sun & Moon', 'SUM', 149, 173, '2017/02/03'], ['sve', 'Scarlet & Violet Energies', 'Scarlet & Violet', 'SVE', 24, 24, '2023/03/31'],
        ['sv1', 'Scarlet & Violet', 'Scarlet & Violet', 'SVI', 198, 258, '2023/03/31'],
        ['svp', 'Scarlet & Violet Black Star Promos', 'Scarlet & Violet', 'PR-SV', 226, 226, '2023/01/01'],
        ['swsh12pt5', 'Crown Zenith', 'Sword & Shield', 'CRZ', 159, 160, '2023/01/20'],
        ['swsh12pt5gg', 'Crown Zenith Galarian Gallery', 'Sword & Shield', 'CRZ', 70, 70, '2023/01/20'],
        ['swsh9', 'Brilliant Stars', 'Sword & Shield', 'BRS', 172, 186, '2022/02/25'], ['xy11', 'Steam Siege', 'XY', 'STS', 114, 116, '2016/08/03'],
        ['cel25', 'Celebrations', 'Sword & Shield', 'CEL', 25, 25, '2021/10/08'],
        ['cel25c', 'Celebrations: Classic Collection', 'Sword & Shield', 'CEL', 25, 25, '2021/10/08']]
CARDS = [[f'{s}-{n}', s, n, name, dex, finishes] for s, n, name, dex, finishes in [
    ('sv3pt5', '25', 'Pikachu', '25', 'normal|reverse|reverse.pokeball:1:1:1:1'), ('sv3pt5', '6', 'Charizard ex', '6', 'holo'),
    ('sv3pt5', '1', 'Bulbasaur', '1', 'normal|reverse'), ('base1', '58', 'Pikachu', '25', 'normal|normal.stamp-1st-edition:1:1:1:1'),
    ('base1', '47', 'Diglett', '50', 'normal'), ('sm1', '47', 'Pyukumuku', '771', 'normal'), ('sve', '1', 'Basic Grass Energy', '', 'normal|holo|reverse'),
    ('sv1', '1', 'Pineco', '204', 'normal|reverse'), ('svp', '156', 'Quagsire', '195', 'holo.cosmos:1:1:1:1'),
    ('swsh12pt5gg', 'GG27', 'Swablu', '333', 'holo'), ('swsh9', '49', 'Pikachu', '25', 'normal|reverse'), ('xy11', '65', 'Yveltal', '717', 'normal'),
    ('cel25', '4', 'Flying Pikachu V', '25', 'holo'), ('cel25c', '4_A', 'Charizard', '6', 'holo')]]

UNIT = r'''
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { setCatalog, setSets, setCards, collectionChanges, activityEvents, S } from './web/core.js';
import * as I from './web/import.js';
import { CSV_COLUMNS, exportRows, toCsv } from './web/export.js';
import { mergeTable } from './worker/google-collection.js';

setSets(SETS);
setCatalog(CARDS.map(([id, set_id, number, name, dex, finishes]) => ({ id, set_id, number, name, dex, finishes })));
const bytes = text => new TextEncoder().encode(text);
const load = (data, mapping) => {
  const table = I.parseCsv(I.decodeText(data)), found = I.detectFormat(table[0].cells);
  return { id: found.format?.id, items: I.matchRows(I.readRows(table, mapping ? { mapping: mapping(table[0].cells) } : found)) };
};
const brief = items => items.map(i => i.card ? `${i.card.id} ${i.variant} ${i.row.condition} x${i.row.qty}`
  : `? ${i.reason}${i.final ? '' : ' ' + i.options.map(o => o.card.id + ':' + o.variant).slice(0, 2).join(',')}`);
const fixture = name => load(new Uint8Array(fs.readFileSync(`tools/import_fixtures/${name}.csv`)));
const expect = (name, id, rows) => { const r = fixture(name); assert.equal(r.id, id); assert.deepEqual(brief(r.items), rows, name); return r.items; };

// ---- Formats ----
const collectr = expect('collectr', 'collectr', ['sv3pt5-25 normal NM x2', 'sv3pt5-25 normal NM x1', 'sv3pt5-6 holo LP x1', '? graded sv3pt5-6:holo',
  'swsh12pt5gg-GG27 holo NM x1', 'svp-156 holo.cosmos NM x1', '? language ', '? set sv3pt5-25:normal', '? sealed', '? game', '? wanted']);
expect('collectr-2025', 'collectr', ['base1-58 normal NM x1', 'sv3pt5-25 reverse.pokeball NM x1']);
expect('tcgplayer', 'tcgplayer', ['sv3pt5-25 reverse NM x2', 'base1-58 normal.stamp-1st-edition HP x1', 'sm1-47 normal NM x1', '? finish sm1-47:reverse,sm1-47:normal',
  '? set xy11-65:normal', '? language ', '? name sve-1:normal,sv1-1:normal']);
expect('tcg-collector', 'tcgcollector', ['sv3pt5-25 normal NM x2', 'sv3pt5-25 normal NM x1', 'sv3pt5-6 holo NM x1', '? finish sve-1:normal,sve-1:holo', '? set ', '? language ']);
const pc = expect('pricecharting', 'pricecharting', ['sv3pt5-25 normal NM x1', 'sv3pt5-25 normal NM x1', 'sv3pt5-25 reverse NM x1', 'svp-156 holo.cosmos NM x1',
  '? graded sv3pt5-6:holo', '? set swsh9-49:normal', '? language ', '? game']);
assert.equal(new Date(pc[0].row.addedAt).toISOString().slice(0, 10), '2026-05-02');
expect('dragon-shield', 'dragonshield', ['sv3pt5-25 normal NM x1', '? finish sv3pt5-6:holo', '? set ']);
expect('sorted', 'sorted', ['sv3pt5-25 normal NM x3', '? list sv3pt5-25:normal,sv3pt5-25:reverse', '? game']);
// An unknown layout: German headers are not guessed, the user maps them; no finish — certain only if the card has a single one.
assert.equal(I.detectFormat(['Karte', 'Erweiterung', 'Nr']).format, null);
const generic = load(new Uint8Array(fs.readFileSync('tools/import_fixtures/generic.csv')), () => ({ name: 0, set: 1, number: 2, qty: 3, finish: 4 }));
assert.deepEqual(brief(generic.items), ['sv3pt5-25 reverse NM x2', '? nofinish sv3pt5-25:normal,sv3pt5-25:reverse', 'sv3pt5-6 holo NM x1', '? number ']);
assert.deepEqual(I.guessMapping(['Card Name', 'Set', 'No.', 'Qty', 'x', 'Language']), { name: 0, set: 1, number: 2, qty: 3, finish: -1, code: -1, condition: -1, language: 5, grade: -1 });
assert.deepEqual(I.guessMapping(['Karte', 'Erweiterung', 'Nr', 'Anzahl']), { name: 0, set: 1, number: 2, qty: 3, finish: -1, code: -1, condition: -1, language: -1, grade: -1 });
// A column nobody asked about still keeps a foreign or graded card out.
assert.deepEqual(brief(load(bytes('name,set,number,x,y\nCharizard ex,151,6,Japanisch,\nCharizard ex,151,6,,PSA 10\nCharizard ex,151,6,englisch,old\n'), I.guessMapping).items),
  ['? language ', '? graded sv3pt5-6:holo', 'sv3pt5-6 holo NM x1']);
// Bad quantities are reported, never read as 1.
const q = qty => brief(load(bytes(`name,set,number,qty\nCharizard ex,151,6,${qty}\n`), I.guessMapping).items)[0];
assert.deepEqual(['2', '0', '', '1.5', '-1', 'two', '99999'].map(q), ['sv3pt5-6 holo NM x2', '? zero', '? qty', '? qty', '? qty', '? qty', '? qty']);
// "SM Base Set" is not the 1999 Base Set; a wrong name under a right number is only asked about; a subset of the set is found by name.
const one = (set, name, number) => brief(load(bytes(`name,set,number\n"${name}",${set},${number}\n`), I.guessMapping).items)[0];
assert.equal(one('SM Base Set', 'Diglett', '47'), '? name base1-47:normal,sm1-47:normal');
assert.equal(one('Celebrations', 'Flying Pikachu V', '4/25'), 'cel25-4 holo NM x1');
assert.equal(one('Celebrations: Classic Collection', 'Charizard', '4/102'), '? number cel25c-4_A:holo');
assert.equal(one('Constructor', '__proto__', '1'), '? set ');

// ---- CSV: delimiters, quotes, line ends, encodings ----
const cells = text => I.parseCsv(text).map(r => r.cells);
for (const d of [',', ';', '\t', '|']) assert.deepEqual(cells(`a${d}b\r\n"x${d}""y"""${d}"2\n3"\r\n\r\n`), [['a', 'b'], [`x${d}"y"`, '2\n3']], JSON.stringify(d));
assert.deepEqual(I.parseCsv('"sep=;"\na;b,c\r1;2').map(r => [r.line, r.cells]), [[2, ['a', 'b,c']], [3, ['1', '2']]]);
assert.deepEqual(I.parseCsv('a,b\n"1\n2",3\n4,5').map(r => r.line), [1, 2, 4], 'line numbers with a break inside quotes');
assert.deepEqual(cells('a,b\n"open,1\n2'), [['a', 'b'], ['open,1\n2']], 'an unclosed quote does not hang');
const utf16 = (text, be) => { const out = new Uint8Array(text.length * 2); [...text].forEach((c, i) => { const n = c.charCodeAt(0); out[i * 2 + (be ? 0 : 1)] = n >> 8; out[i * 2 + (be ? 1 : 0)] = n & 255; }); return out; };
for (const [name, data] of Object.entries({ utf8: bytes('Pokémon,b'), bom: bytes('\uFEFFPokémon,b'), le: utf16('\uFEFFPokémon,b'), be: utf16('\uFEFFPokémon,b', true),
  leNoBom: utf16('Pokémon,b'), ansi: Uint8Array.from('Pokémon,b', c => c.charCodeAt(0)) })) assert.deepEqual(cells(I.decodeText(data)), [['Pokémon', 'b']], name);
assert.throws(() => I.decodeText(Uint8Array.of(0x50, 0x4b, 3, 4)), /zip/); assert.throws(() => I.decodeText(Uint8Array.of(1, 2, 3, 0, 0, 0, 9, 9, 9, 9, 9, 9)), /binary/);
assert.throws(() => I.parseCsv('a\n'.repeat(I.MAX_ROWS + 3)), /rows/);

// ---- Quantities ----
const card = id => S.byId.get(id), day = Date.UTC(2026, 1, 1);
const g = (id, variant, qty, condition = 'NM', extra = {}) => ({ card: card(id), variant, condition, qty, paid: 0, priced: 0, addedAt: 0, note: '', binder: '', ...extra });
const own = (uid, id, variant, qty, condition = 'NM', extra = {}) => ({ uid, card_id: id, name: card(id).name, set_id: card(id).set_id, number: card(id).number,
  dex: card(id).dex, variant, condition, qty, in_binder: false, price_eur: '', note: '', added_at: day, updated_at: 5, ...extra });
const adds = (groups, cards) => I.planImport(groups, cards).map(x => x.add);
assert.deepEqual(adds([g('sv3pt5-25', 'normal', 3)], [own('a', 'sv3pt5-25', 'normal', 1)]), [2], 'topped up');
assert.deepEqual(adds([g('sv3pt5-25', 'normal', 1)], [own('a', 'sv3pt5-25', 'normal', 5)]), [0], 'never removes');
assert.deepEqual(adds([g('sv3pt5-25', 'reverse', 1)], [own('a', 'sv3pt5-25', 'normal', 5)]), [1], 'another finish is another copy');
assert.deepEqual(adds([g('sv3pt5-25', 'normal', 1, 'LP')], [own('a', 'sv3pt5-25', 'normal', 1)]), [0], 'the same copy graded LP elsewhere');
assert.deepEqual(adds([g('sv3pt5-25', 'normal', 1), g('sv3pt5-25', 'normal', 2, 'LP')], [own('a', 'sv3pt5-25', 'normal', 1)]), [0, 2], 'the missing condition gets the copies');
assert.deepEqual(adds([g('sv3pt5-6', 'holo', 1)], [own('a', 'sv3pt5-6', 'normal', 1)]), [0], 'a holo-only card saved as normal');
const groups = I.groupPicks(collectr.filter(i => i.card));
assert.equal(groups.length, 4); assert.equal(groups[0].qty, 3);
assert.deepEqual(I.planTotals(I.planImport(groups, [own('a', 'sv3pt5-25', 'normal', 1)]), [own('a', 'sv3pt5-25', 'normal', 1)]), { copies: 5, fresh: 3, extra: 2, have: 1 });
assert.deepEqual(I.planTotals(I.planImport(groups, []), []), { copies: 6, fresh: 4, extra: 2, have: 0 }, 'new cards and extra copies add up to the total');
const orders = [own('a', 'sv3pt5-25', 'normal', 1, 'NM', { price_eur: 9, note: 'mine' }), own('z', 'sv3pt5-6', 'holo', 0, 'LP')];
const rows = I.importedRows(groups, orders, []);
assert.deepEqual(rows.map(r => [r.uid === 'a' || r.uid === 'z' ? r.uid : 'new', r.card_id, r.qty, r.price_eur, r.note]),
  [['a', 'sv3pt5-25', 3, 9, 'mine'], ['z', 'sv3pt5-6', 1, '', ''], ['new', 'swsh12pt5gg-GG27', 1, '', ''], ['new', 'svp-156', 1, '', '']]);
assert.deepEqual(I.importedRows(groups, rows, []), [], 'the same file again adds nothing');

// ---- Round trip of our own export ----
const mine = [own('1', 'sv3pt5-25', 'reverse.pokeball', 2, 'LP', { price_eur: 1.25, note: '=1+1', in_binder: true }), own('2', 'sv3pt5-6', 'promo', 1, 'NM', { binder_id: 'b-1', note: "it's, \"ok\"" }),
  own('3', 'base1-58', 'normal', 4), own('4', 'sv3pt5-1', 'normal', 0)];
const csv = toCsv(CSV_COLUMNS.collection, exportRows('collection', mine, { sets: S.setMap, byId: S.byId }));
const poke = load(bytes(csv)); assert.equal(poke.id, 'poke'); assert.ok(poke.items.every(i => i.card));
const restored = I.importedRows(I.groupPicks(poke.items), [], [{ uid: 'b-1' }]);
const shape = r => [r.card_id, r.variant, r.condition, r.qty, r.in_binder, r.binder_id || '', r.price_eur, r.note, new Date(r.added_at).toISOString().slice(0, 10)];
const sorted = list => list.map(shape).sort((a, b) => a[0].localeCompare(b[0]));
assert.deepEqual(sorted(restored), sorted(mine.filter(r => r.qty)));
assert.equal(I.importedRows(I.groupPicks(poke.items), [], []).find(r => r.card_id === 'sv3pt5-6').binder_id, undefined, 'an unknown binder is not invented');
const other = own('x', 'swsh9-49', 'normal', 1, 'NM', { in_binder: true });
assert.equal(I.importedRows(I.groupPicks(poke.items), [other], []).find(r => r.card_id === 'sv3pt5-25').in_binder, false, 'a taken pocket stays');
for (const kind of ['wishlist', 'incoming']) assert.throws(() => load(bytes(toCsv(CSV_COLUMNS[kind], []))), new RegExp(kind));

// ---- The log, undo, backends ----
const id = '123e4567-e89b-12d3-a456-426614174000', group = I.importGroup(id);
const before = [own('a', 'sv3pt5-25', 'normal', 1)], next = I.importedRows(groups, before, []);
const log = activityEvents('collection', 'batch', { changes: collectionChanges(before, next) }, 'dev', group);
assert.equal(I.lastImport(log, next), group); assert.equal(I.lastImport(log, before.map(r => ({ ...r, qty: 0 }))), '', 'nothing left to undo');
// Undo takes back only the added copies: one bought later stays, one already removed is not taken twice.
const later = next.map(r => r.uid === 'a' ? { ...r, qty: r.qty + 1 } : r.card_id === 'svp-156' ? { ...r, qty: 0 } : r);
const undone = I.undoneRows(group, log, later);
assert.deepEqual(undone.map(r => [r.card_id, r.qty]), [['sv3pt5-25', 2], ['sv3pt5-6', 0], ['swsh12pt5gg-GG27', 0]]);
const undoLog = activityEvents('collection', 'edit', { changes: collectionChanges(later, undone) }, 'dev', I.undoGroup(group));
assert.equal(I.lastImport([...log, ...undoLog], later), '', 'undone once');
// The released Apps Script backend accepts both entries as they are and keeps the group id.
const code = fs.readFileSync('src/Code.js', 'utf8'), from = code.indexOf('function cleanActivity_('), clean = code.slice(from, code.indexOf('\nfunction appendActivity_(', from));
assert.ok(from > 0); const cleanActivity = vm.runInNewContext(`(${clean.slice(0, clean.lastIndexOf('}') + 1)})`);
for (const event of [...log, ...undoLog]) assert.equal(cleanActivity(event).group_id, event.group_id);
// The Drive sheet: text from a file is written as a string, never as a formula.
const noteRow = { ...next[0], note: '=HYPERLINK("http://x")', updated_at: 9 };
const { updates } = mergeTable({ store: 'cards', columns: ['uid', 'note', 'updated_at'], key: 'uid' }, { values: [['uid', 'note', 'updated_at']] }, [noteRow], 1);
assert.deepEqual(updates.at(-1).values.values[1], { userEnteredValue: { stringValue: noteRow.note } });

// ---- Thousands of rows ----
const big = 'name,set,number,qty,variant\n' + Array.from({ length: 20000 }, (_, i) => `Pikachu,${i % 2 ? '151' : 'Base'},${i % 2 ? 25 : 58},1,${i % 3 ? 'normal' : 'odd'}`).join('\n');
const started = performance.now(), many = load(bytes(big), I.guessMapping).items; I.planImport(I.groupPicks(many.filter(i => i.card)), []);
assert.equal(many.length, 20000); assert.ok(performance.now() - started < 5000, `20,000 rows took ${performance.now() - started} ms`);
console.log('PASS: Node — eight layouts, matching, delimiters and encodings, quantities, round trip, log and undo, backends, 20,000 rows');
'''

SEED = r'''<!doctype html><meta charset="utf-8"><script type="module">
const { idb, setMeta } = await import('./core.js');
localStorage.setItem('theme', THEME);
await setMeta('lang', 'en'); await setMeta('sets', SETS); await setMeta('introSeen', true);
await setMeta('fx', { base: 'EUR', rates: { USD: 2 }, dates: {}, source: {} });
await setMeta('guestCatalogAt', Date.now());
await idb.putMany('catalog', CARDS.map(([id, set_id, number, name, dex, finishes]) => ({ id, set_id, number, name, dex, finishes, image: '', rarity: 'Common', cm_trend: 1 })));
const t = Date.now() - 864e5, row = { uid: 'own', card_id: 'sv3pt5-25', name: 'Pikachu', set_id: 'sv3pt5', set_name: '151', number: '25', dex: '25', qty: 1,
  variant: 'normal', condition: 'NM', in_binder: false, price_eur: '', note: '', image: '', added_at: t, updated_at: t, dirty: 0 };
await idb.putMany('cards', [row]);
await idb.putMany('activity', [{ id: 'g-0', group_id: 'g', occurred_at: t, received_at: 0, device_id: 'd', category: 'collection', action: 'add', dirty: 0,
  details: { changes: [{ uid: 'own', card_id: 'sv3pt5-25', name: 'Pikachu', set_id: 'sv3pt5', number: '25', before: null, after: { qty: 1, variant: 'normal', condition: 'NM', in_binder: false } }] } }]);
await idb.putMany('incoming', [{ uid: 'inc', card_id: 'sv3pt5-6', name: 'Charizard ex', set_id: 'sv3pt5', number: '6', variant: 'holo', qty: 1, received: 0, order_id: 'o', shop: 's', added_at: t, updated_at: t, dirty: 0 }]);
await idb.putMany('wishlist', [{ uid: 'wish:sv3pt5-6', card_id: 'sv3pt5-6', name: 'Charizard ex', set_id: 'sv3pt5', number: '6', qty: 1, variant: '', added_at: t, updated_at: t, dirty: 0 }]);
location.href = 'index.html';
</script>'''

HELPERS = r'''
window.__errors = []; window.__requests = [];
addEventListener('error', e => { if (e.message) __errors.push(e.message + ' @' + e.lineno); });
addEventListener('unhandledrejection', e => __errors.push('REJ ' + (e.reason?.stack || e.reason)));
window.$ = s => document.querySelector(s); window.$$ = s => document.querySelectorAll(s);
window.until = (f, ms = 10000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = async () => { let v; try { v = await f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f + ' | ' + __errors.join(' | '))); else setTimeout(k, 50); }; k(); });
window.db = store => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const t = r.result.transaction(store); t.objectStore(store).getAll().onsuccess = e => { ok(e.target.result); r.result.close(); }; }; });
window.cards = async () => (await db('cards')).filter(c => c.qty > 0).map(c => `${c.card_id} ${c.variant} ${c.condition} x${c.qty}${c.price_eur ? ' €' + c.price_eur : ''}`).sort();
window.pick = async (text, name = 'file.csv') => { const d = new DataTransfer(); d.items.add(new File([text], name, { type: 'text/csv' })); $('#impFile').files = d.files; $('#impFile').dispatchEvent(new Event('change')); };
window.open_ = async () => { $('#gear').click(); await until(() => $('#sImport')); $('#sImport').click(); await until(() => $('#impPick')); };
window.stats = () => [$('.import .added-total').innerText, $('#impLine')?.innerText || ''];
window.tapRow = text => [...document.querySelectorAll('.import button.import-row')].find(b => b.innerText.includes(text)).click();
window.change = (el, value) => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); };
'''


def browser(theme, shots):
    from browser_bench import CDP
    with tempfile.TemporaryDirectory(prefix='poke-import-') as tmp:
        tmp = Path(tmp)
        web = tmp / 'web'
        shutil.copytree(ROOT / 'web', web)
        (web / 'sw.js').write_text('')
        (web / 'seed.html').write_text(SEED.replace('THEME', json.dumps(theme)).replace('SETS', json.dumps(SETS)).replace('CARDS', json.dumps(CARDS)))

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(web), **k)

            def log_message(self, *a):
                pass

        httpd = BrowserHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        prof = tmp / 'profile'
        proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', '--no-default-browser-check',
                              f'--user-data-dir={prof}', '--remote-debugging-port=0', 'about:blank'])
        try:
            active = prof / 'DevToolsActivePort'
            end = time.time() + 30
            while time.time() < end and not (active.exists() and active.read_text().count('\n') >= 1):
                time.sleep(0.1)
            pages = json.load(urllib.request.urlopen(f"http://127.0.0.1:{active.read_text().split(chr(10))[0].strip()}/json", timeout=10))
            cdp = CDP(next(p for p in pages if p['type'] == 'page')['webSocketDebuggerUrl'])
            cdp.call('Page.enable')

            def width(px):
                cdp.call('Emulation.setDeviceMetricsOverride', width=px, height=844, deviceScaleFactor=2, mobile=True)
            width(390)
            cdp.call('Page.addScriptToEvaluateOnNewDocument', source=HELPERS)

            def ev(expr):
                r = cdp.call('Runtime.evaluate', expression=f'(async () => {{ {expr} }})()', returnByValue=True, awaitPromise=True)
                assert 'exceptionDetails' not in r, (expr, r.get('exceptionDetails'))
                return r['result'].get('value')

            def shot(name):
                if shots:
                    time.sleep(0.4)
                    (shots / f'{name}-{theme}.png').write_bytes(base64.b64decode(cdp.call('Page.captureScreenshot', format='png')['data']))

            def fits():
                for px in (320, 390):
                    width(px)
                    assert ev("await new Promise(r => setTimeout(r, 80)); const d = $('#dlg'); return d.scrollWidth <= d.clientWidth && document.documentElement.scrollWidth <= innerWidth"), f'horizontal overflow at {px}px'

            cdp.call('Page.navigate', url=f'http://127.0.0.1:{httpd.server_address[1]}/seed.html')
            end = time.time() + 20
            while time.time() < end:
                try:
                    if ev("return !!document.querySelector('#homeSearch')"):
                        break
                except AssertionError:
                    pass
                time.sleep(0.1)
            # From here on there is no network: the import needs none.
            cdp.call('Network.enable')
            cdp.call('Network.emulateNetworkConditions', offline=True, latency=0, downloadThroughput=0, uploadThroughput=0)
            untouched = "JSON.stringify([await db('incoming'), await db('wishlist')])"
            ev(f"window.start = {untouched}; window.session = $('#addedTile').innerText; return true;")

            # Bad files say what is wrong and leave the screen usable.
            ev("await open_(); return true;")
            shot('import-1-choose')
            for text, words in (("'PK\\x03\\x04zip'", 'ZIP'), ("'a,b'", 'no rows'), ("'card_id,priority,max_price_eur\\nx,1,2'", 'wishlist export')):
                ev(f"$('#impError').hidden = true; await pick({text}); await until(() => !$('#impError').hidden && !$('#impPick').disabled); return true;")
                assert words in ev("return $('#impError').innerText"), (text, ev("return $('#impError').innerText"))

            # A Collectr file with one owned card: the total, nothing written yet. One tap from here to the result.
            collectr = json.dumps((FIXTURES / 'collectr.csv').read_text())
            ev(f"await pick({collectr}, 'export.csv'); await until(() => $('#impAdd')); return true;")
            assert ev("return stats()") == ['+5 cards', '3 new, 2 extra copies, 6 will not be added'], ev("return stats()")
            assert ev("return cards()") == ['sv3pt5-25 normal NM x1'], 'nothing is written before the confirmation'
            assert 'Collectr' in ev("return $('.import').innerText") and ev("return $('#impAdd').innerText") == 'Add 5 cards'
            assert ev("return $$('.import details, .import select, .import input').length") == 0, 'no questions, nothing collapsed'
            # The skipped rows are one list; other games and sealed products are only counted.
            assert ev("return [$$('#impOut button.import-row').length, $('#impOut').innerText.includes('Luffy'), $('#impOut').innerText.includes('sealed products: 2')]") == [3, False, True], ev("return $('#impOut').innerText")
            fits()
            shot('import-2-total')
            # A skipped row opens the choice of a card: a suggested one, a search, a change of mind; Back returns to the total.
            ev("tapRow('Charizard ex'); return true;")
            assert ev("return [$$('[data-option]').length, $('[data-option]').innerText]") == [1, 'Charizard ex · MEW 6/165 · holo']
            shot('import-3-choose-card')
            ev("$('#sBack').click(); tapRow('Charizard ex'); $('[data-option]').click(); return true;")
            assert ev("return stats()") == ['+6 cards', '3 new, 3 extra copies, 5 will not be added'], ev("return stats()")
            ev("""tapRow('✓ Charizard ex'); $('#impSkip').click(); tapRow('Charizard ex'); $('[data-option]').click(); tapRow('Hitmonlee');
              const input = $('#impFind'); input.value = 'MEW 1'; input.dispatchEvent(new Event('input', { bubbles: true })); return true;""")
            fits()
            ev("[...$$('[data-option]')].find(b => b.innerText.includes('reverse')).click(); return true;")
            assert ev("return stats()") == ['+7 cards', '4 new, 3 extra copies, 4 will not be added'], ev("return stats()")
            fits()
            shot('import-4-picked')
            ev("$('#impAdd').click(); $('#impAdd').click(); await until(() => $('#impUndo')); return true;")
            after = ['sv3pt5-1 reverse NM x1', 'sv3pt5-25 normal NM x3', 'sv3pt5-6 holo LP x1', 'sv3pt5-6 holo NM x1', 'svp-156 holo.cosmos NM x1', 'swsh12pt5gg-GG27 holo NM x1']
            assert ev("return cards()") == after, ev("return cards()")
            assert ev("return stats()[0]") == 'Added 7 cards'
            shot('import-5-done')
            # Orders on the way and wishes stay; the last purchase too; the new rows wait to be sent.
            assert ev(f"return {untouched} === start"), 'orders and wishes must not change'
            assert ev("return (await db('cards')).filter(c => c.uid === 'own' || c.card_id === 'svp-156').every(c => c.dirty === 1)")
            ev("$('#impClose').click(); return true;")
            assert ev("return $('#addedTile').innerText === session"), 'an import is not the last addition'
            ev("$('#addedTile').click(); await until(() => $('.added-summary')); return true;")
            assert 'Imported from files: 7' in ev("return $('#view').innerText")
            ev("location.hash = 'activity'; await until(() => $('.activity-entry')); return true;")
            assert 'Import from a file' in ev("return $('.activity-entry h3').innerText")

            # The same file again: nothing to add, no questions.
            ev(f"location.hash = 'home'; await open_(); await pick({collectr}); await until(() => $('#impLine')); return true;")
            assert ev("return [...stats(), $('#impAdd') === null]") == ['Everything is already in the collection', '6 will not be added', True], ev("return stats()")
            shot('import-6-repeat')

            # Undo from the import screen after a reload: only the added copies go.
            cdp.call('Network.emulateNetworkConditions', offline=False, latency=0, downloadThroughput=-1, uploadThroughput=-1)
            cdp.call('Page.reload')
            time.sleep(0.5)
            ev("await until(() => $('#homeSearch')); await open_(); await until(() => $('#impUndo')); return true;")
            ev("$('#impUndo').click(); await until(async () => (await cards()).length === 1); await until(() => !$('#dlg').open); return true;")
            assert ev("return cards()") == ['sv3pt5-25 normal NM x1'] and ev("return $('#addedTile').innerText.includes('+1 card')")
            assert ev("await open_(); return $('#impUndo') === null")

            # An unknown layout with HTML in it: the columns are chosen by hand, the text stays text.
            text = 'Bild;Ausgabe;Nr\n"<img src=x onerror=window.hacked=1>";151;25\nCharizard ex;151;6\n'
            ev(f"await pick({json.dumps(text)}); await until(() => $('#impMap')); $('#impMap button').click(); return true;")
            assert not ev("return $('#impNeed').hidden")
            fits()
            assert ev("return [$$('#impMap select').length, $('#impMap [name=number]').value]") == [5, '2'], 'few fields, the known column is filled in'
            shot('import-7-columns')
            ev("change($('#impMap [name=name]'), '0'); change($('#impMap [name=set]'), '1'); $('#impMap button').click(); await until(() => $('#impAdd')); return true;")
            assert ev("return [stats()[0], $('.import img') === null, window.hacked === undefined, $('#impOut b').innerText]") == \
                ['+1 card', True, True, '<img src=x onerror=window.hacked=1>'], ev("return stats()")
            # Every language fits a 320 px screen, on the total, the choice of a card and the columns.
            for lang in ('de', 'el', 'es', 'fr', 'it', 'pl', 'pt', 'ru') if theme == 'light' else ():
                ev(f"const {{ setMeta }} = await import('./core.js'); await setMeta('lang', '{lang}'); window.stale = true; return true;")
                cdp.call('Page.reload')
                time.sleep(0.3)
                ev(f"await until(() => !window.stale && $('#homeSearch')); await open_(); await pick({json.dumps((FIXTURES / 'collectr.csv').read_text())}); await until(() => $('#impAdd')); return true;")
                fits()
                shot(f'import-{lang}')
                ev("$('#impOut button').click(); return true;")
                fits()
                ev(f"$('#sBack').click(); $('#impClose').click(); await open_(); await pick({json.dumps(text)}); await until(() => $('#impMap')); return true;")
                fits()
            assert ev("return __errors") == [], ev("return __errors")
        finally:
            stop_chrome(proc)
            httpd.shutdown()


def main():
    head = f'const SETS = {json.dumps(SETS)}, CARDS = {json.dumps(CARDS)};\n'
    subprocess.run(['node', '--input-type=module'], input=head + UNIT, cwd=ROOT, text=True, check=True)
    shell = (ROOT / 'web/sw.js').read_text()
    assert "'import.js'" in shell and "'import-ui.js'" in shell, 'the import must be in the offline shell'
    for name in ('import.js', 'import-ui.js'):
        assert 'fetch(' not in (ROOT / 'web' / name).read_text(), 'the file must stay on the device'
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    shots = Path(sys.argv[sys.argv.index('--shots') + 1]) if '--shots' in sys.argv else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(2) as pool:
        for job in [pool.submit(browser, theme, shots) for theme in ('light', 'dark')]:
            job.result()
    print('PASS: Chrome — the total, picking a card, adding, a repeated file, undo, an unknown layout, bad files; light and dark, offline')


if __name__ == '__main__':
    main()
