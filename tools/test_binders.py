"""Binders without Google or network: pocket layout (web/binders.js), sync of the Binders sheet
and compatibility of the Cards.binder_id/binder_slot columns with the old PWA (src/Code.js)."""
from pathlib import Path
import json, re, subprocess

root = Path(__file__).resolve().parents[1]
strip = lambda s: re.sub(r'^import [^;]+;\n', '', s.replace('export ', ''), flags=re.M)
core = ''.join(strip((root / f).read_text()) for f in ('web/langs.js', 'web/i18n/ru.js', 'web/i18n/en.js', 'web/i18n.js', 'web/core.js'))
binders = strip((root / 'web/binders.js').read_text())
dex = [[n, f'P{n}', 1 if n <= 151 else 2 if n <= 251 else 3] for n in range(1, 387)]

layout = r'''
const assert = require('node:assert/strict');
globalThis.window = { dispatchEvent() {} };
S.dex = DEX;
setSets([['sv1', 'Scarlet & Violet', 'Scarlet & Violet', 'SVI', 5, 5, '2023/03/31']]);
setCatalog([1, 2, 3, 4, 5].map(n => ({ id: `sv1-${n}`, set_id: 'sv1', number: String(n), name: `Card ${n}`, dex: String(n), image: `img${n}` }))
  .concat([{ id: 'x-1', set_id: 'x', number: '1', name: 'Pika', dex: '25' }, { id: 'x-152', set_id: 'x', number: '9', name: 'Chiko', dex: '152' },
    { id: 'x-e', set_id: 'x', number: '', name: 'Fire Energy', supertype: 'Energy', dex_kind: 'basicEnergy' }]));
const row = (uid, card_id, dex, extra = {}) => ({ uid, card_id, dex: String(dex), name: uid, qty: 1, variant: 'normal', condition: 'NM', in_binder: false, added_at: 1, ...extra });
setCards([row('pika', 'x-1', 25, { in_binder: true }), row('chiko', 'x-152', 152, { in_binder: true }),
  row('s2', 'sv1-2', 2, { binder_id: 'bset' }), row('s4', 'sv1-4', 4, { binder_id: 'bset' }),
  row('f1', 'sv1-1', 1, { binder_id: 'bfree', added_at: 5 }), row('f2', 'sv1-3', 3, { binder_id: 'bfree', binder_slot: 4, added_at: 9 }),
  row('gone', 'sv1-5', 5, { binder_id: 'bfree', qty: 0 })]);

// Your binders: two generations, each starting a new page.
const presets = dexPresets();
assert.deepEqual(presets.map(p => [p.dex_from, p.dex_to]).slice(0, 2), [[1, 251], [252, 386]]);
assert.ok(presets.slice(0, -1).every(p => p.gen_new_page && p.kind === 'dex'));
assert.equal(presets.at(-1).uid, WHITE_BINDER_UID);
assert.equal(presets.at(-1).kind, 'free');
setBinders(presets.slice(0, 2).map((p, i) => ({ ...p, uid: 'g' + i, deleted: false })).concat([
  { uid: 'bset', name: 'SVI', kind: 'set', set_id: 'sv1', pages: 1, deleted: false },
  { uid: 'bfree', name: 'Favorites', kind: 'free', pages: 1, deleted: false },
  { uid: 'old', name: 'Deleted', kind: 'dex', dex_from: 1, dex_to: 1025, deleted: true }]));
const g12 = S.binders.find(b => b.uid === 'g0');
const slots = binderSlots(g12);
// Gen 1: 151 species = 17 pages (the last one up to pocket 7), Gen 2 starts on a new page.
assert.equal(slots.findIndex(s => s && s.dex === 152), 153);
assert.equal(slots[151], null); assert.equal(slots[152], null);
assert.equal(slots.length, 153 + 100);
assert.equal(slots[24].type, 'card'); assert.equal(slots[24].row.uid, 'pika');
assert.equal(slots[0].type, 'dex'); assert.equal(slots[0].name, 'P1');
const pages = binderPages(g12, slots);
assert.equal(pages.pages.length, 29); assert.equal(pages.filled, 2); assert.equal(pages.places, 251); assert.equal(pages.overflow, 0);
// Without the flag — consecutively.
assert.equal(binderSlots({ ...g12, gen_new_page: false }).findIndex(s => s && s.dex === 152), 151);
// A deleted binder does not take part; a species number → its own binder.
assert.equal(binderForDex(25).uid, 'g0'); assert.equal(binderForDex(300).uid, 'g1'); assert.equal(binderForDex(900), null);
// A card's slot.
assert.deepEqual((({ page, pocket }) => ({ page, pocket }))(locate(S.cards.find(r => r.uid === 'pika'))), { page: 3, pocket: 7 });
assert.deepEqual((({ page, pocket }) => ({ page, pocket }))(locate(S.cards.find(r => r.uid === 'chiko'))), { page: 18, pocket: 1 });
assert.equal(locateLabel(locate(S.cards.find(r => r.uid === 'chiko'))), 'Gen 1–2, стр. 18, карман 1');  // cyrillic-ok: Russian UI
// Set: slot by number, missing ones — "missing".
const set = binderSlots(S.binders.find(b => b.uid === 'bset'));
assert.deepEqual(set.map(s => s.type), ['want', 'card', 'want', 'card', 'want']);
// Free: the given pocket 4 (from 0), the rest in order; qty = 0 is not shown.
const free = binderSlots(S.binders.find(b => b.uid === 'bfree'));
assert.equal(free[0].row.uid, 'f1'); assert.equal(free[4].row.uid, 'f2'); assert.equal(free.filter(Boolean).length, 2);
// Capacity overflow.
assert.equal(binderPages(S.binders.find(b => b.uid === 'bset'), Array(12).fill({ type: 'dex' })).overflow, 3);
// A card from a set binder is not placed in the Pokédex binder, even if in_binder.
setCards(S.cards.map(r => r.uid === 'pika' ? { ...r, binder_id: 'bfree' } : r));
assert.equal(binderSlots(g12)[24].type, 'dex');
// Extra copies in a Pokédex binder (binder_id = the binder): behind the taken pocket, in an empty pocket of their
// species, at the end without a species in range; counted once in the pocket's copies, never lost or doubled.
const baseRows = S.cards.map(r => r.uid === 'pika' ? { ...r, binder_id: '' } : r);
setCards([...baseRows, row('pika2', 'x-1', 25, { binder_id: 'g0', qty: 2, added_at: 3 }), row('pika3', 'sv1-1', 25, { binder_id: 'g0', added_at: 2 }),
  row('bulba', 'sv1-1', 1, { binder_id: 'g0' }), row('energy', 'x-e', '', { binder_id: 'g0' }), row('far', 'x-152', 300, { binder_id: 'g0' }),
  row('gone2', 'x-1', 25, { binder_id: 'g0', qty: 0 })]);
const ex = binderSlots(g12);
assert.equal(ex[24].row.uid, 'pika'); assert.deepEqual(ex[24].extras.map(r => r.uid), ['pika3', 'pika2'], 'behind, in the order added');
assert.equal(slotQty(ex[24]), 4);
assert.equal(ex[0].type, 'card'); assert.equal(ex[0].row.uid, 'bulba'); assert.ok(!ex[0].extras, 'an extra copy fills an empty pocket');
assert.deepEqual(ex.slice(253).map(s => s.row.uid), ['energy', 'far'], 'no species in range: at the end');
const placedUids = ex.flatMap(s => s && s.type === 'card' ? [s.row.uid, ...(s.extras || []).map(r => r.uid)] : []);
assert.deepEqual(placedUids.slice().sort(), ['bulba', 'chiko', 'energy', 'far', 'pika', 'pika2', 'pika3'], 'every row once, qty 0 hidden');
const exPages = binderPages(g12, ex);
assert.equal(exPages.filled, 5); assert.equal(exPages.extras, 2); assert.equal(exPages.places, 253);
const pika3 = locate(S.cards.find(r => r.uid === 'pika3'));
assert.deepEqual([pika3.binder.uid, pika3.page, pika3.pocket, pika3.behind], ['g0', 3, 7, true]);
assert.equal(locateLabel(pika3), 'Gen 1–2, стр. 3, карман 7 · запасная копия');  // cyrillic-ok: Russian UI
assert.equal(locate(S.cards.find(r => r.uid === 'pika')).behind, false);
assert.deepEqual([...dexWithExtras()].sort((a, b) => a - b), [1, 25, 300], 'extra copies count as "in a binder" in the Pokédex list');
// The other binder of the range does not show them; the "replace" path ignores extra copies.
assert.ok(!binderSlots(S.binders.find(b => b.uid === 'g1')).some(s => s && s.type === 'card'));
setCards(baseRows);
// Log: a binder change is a change; old records without binder_id do not change.
assert.equal(collectionChanges([row('a', 'x-1', 25)], [row('a', 'x-1', 25, { binder_id: 'bset' })]).length, 1);
assert.deepEqual(collectionChanges([row('a', 'x-1', 25)], [row('a', 'x-1', 25)]), []);
assert.ok(!('binder_id' in collectionChanges([row('a', 'x-1', 25)], [row('a', 'x-1', 25, { qty: 2 })])[0].after));
// A new binder.
const b = binderRow({ name: 'New', kind: 'free' });
assert.ok(b.uid.startsWith('b-') && b.binder_id === b.uid && b.dirty === 1 && b.pages === 40);
assert.ok(binderRow({ name: 'x' }, b).updated_at > b.updated_at);

// Scanning and receiving several cards use one slot per theme even within one batch.
const themes = [
  { id: 'fire-1', name: 'Basic {R} Energy', supertype: 'Energy', dex_kind: 'basicEnergy' },
  { id: 'fire-2', name: 'Fire Energy', supertype: 'Energy' },
  { id: 'fire-3', name: 'Fire Energy', supertype: 'Energy', dex_kind: 'specialEnergy' },
  { id: 'boss-1', name: "Boss's Orders", dex_kind: 'supporter', trainer_character: 'Giovanni' },
  { id: 'boss-2', name: "Boss's Orders", dex_kind: 'supporter', trainer_character: 'Ghetsis' },
  { id: 'giovanni', name: 'Giovanni', dex_kind: 'supporter', trainer_character: 'Giovanni' },
  { id: 'stadium', name: 'Tower', dex_kind: 'stadium' },
  { id: 'tool', name: 'Choice Belt', dex_kind: 'tool' },
  { id: 'item', name: 'Potion', supertype: 'Trainer' },
  { id: 'sprigatito', name: 'Sprigatito', supertype: 'Pokémon', dex: '906' },
];
setCatalog(themes);
setBinders([presets.at(-1)]);
const additions = themes.map(card => ({ card, binder: 'auto' }));
const routed = addedRows(additions, [], S.binders);
assert.deepEqual(routed.filter(r => r.binder_id === WHITE_BINDER_UID).map(r => r.card_id),
  ['fire-1', 'fire-3', 'boss-1', 'boss-2', 'stadium', 'tool', 'item']);
assert.equal(routed.find(r => r.card_id === 'sprigatito').in_binder, true);
assert.ok(!addedRows([{ card: themes[0], binder: false }], [], S.binders)[0].binder_id);
assert.ok(!addedRows([{ card: themes[1], binder: true }], routed, S.binders)[0].binder_id);
// The white binder: a later card of a filled theme sits behind the first one (also with a fixed pocket).
setCards(routed.map(r => ({ ...r, qty: 1 })).concat([{ ...routed[0], uid: 'fire-again', card_id: 'fire-2', binder_id: WHITE_BINDER_UID, added_at: Date.now() + 9 }]));
const white = binderSlots(presets.at(-1));
const fire = white.find(s => s?.row.card_id === 'fire-1');
assert.deepEqual(fire.extras.map(r => r.uid), ['fire-again']);
assert.equal(white.filter(Boolean).length, 7); assert.equal(binderPages(presets.at(-1), white).extras, 1);
assert.equal(locate(S.cards.find(r => r.uid === 'fire-again')).behind, true);
setCards([]);
const alreadyPlaced = { ...routed[0], binder_id: 'another-binder' };
assert.equal(addedRows([{ card: themes[0], binder: true }], [alreadyPlaced], S.binders)[0].binder_id, 'another-binder');
console.log('PASS: Pokédex layout by generation, set, free, card slot, capacity, log');
'''
subprocess.run(['node'], input=core + '\n' + binders + '\nconst DEX=' + json.dumps(dex) + ';\n' + layout, text=True, check=True)

# "Where to put it?": the suggestion and the placement of the chosen target (web/binders.js planBinders, core.js placeRow).
sheet = r'''
const assert = require('node:assert/strict');
globalThis.window = { dispatchEvent() {} };
S.dex = DEX;
setSets([['sv1', 'Scarlet & Violet', 'Scarlet & Violet', 'SVI', 5, 5, '2023/03/31'], ['x', 'X', 'X', 'X', 9, 9, '2020/01/01']]);
const cards = [
  { id: 'sv1-1', set_id: 'sv1', number: '1', name: 'Bulba', dex: '1' }, { id: 'sv1-2', set_id: 'sv1', number: '2', name: 'Ivy', dex: '2' },
  { id: 'x-1', set_id: 'x', number: '1', name: 'Pika', dex: '25' }, { id: 'x-2', set_id: 'x', number: '2', name: 'Pika 2', dex: '25' },
  { id: 'x-3', set_id: 'x', number: '3', name: 'Char', dex: '4' }, { id: 'x-9', set_id: 'x', number: '9', name: 'Chiko', dex: '152' },
  { id: 'x-e', set_id: 'x', number: '', name: 'Fire Energy', supertype: 'Energy', dex_kind: 'basicEnergy' },
  { id: 'x-e2', set_id: 'x', number: '', name: 'Basic {R} Energy', supertype: 'Energy', dex_kind: 'basicEnergy' },
  { id: 'x-t', set_id: 'x', number: '7', name: 'Potion', supertype: 'Trainer' },
];
setCatalog(cards);
const by = id => cards.find(c => c.id === id);
const row = (uid, card_id, extra = {}) => ({ uid, card_id, dex: String(by(card_id).dex || ''), name: uid, qty: 1, variant: 'normal', condition: 'NM',
  in_binder: false, added_at: 1, ...extra });
const binders = [
  { uid: 'g12', name: 'Gen 1–2', kind: 'dex', dex_from: 1, dex_to: 151, deleted: false, sort: 1 },
  { uid: 'bset', name: 'SVI', kind: 'set', set_id: 'sv1', deleted: false, sort: 2 },
  { uid: 'bfree', name: 'Favorites', kind: 'free', deleted: false, sort: 3 },
  { uid: WHITE_BINDER_UID, name: 'White', kind: 'free', deleted: false, sort: 4 },
  { uid: 'gone', name: 'Deleted', kind: 'set', set_id: 'x', deleted: true, sort: 5 }];
setBinders(binders);
setCards([row('char', 'x-3', { in_binder: true }), row('ivy', 'sv1-2', { binder_id: 'bset' })]);

// One card: the set binder of its set first, then the Pokédex pocket, then every other binder (the white one too).
const extraOf = (card, target) => binderChoices(by(card)).find(c => c.target === target)?.extra;
assert.deepEqual(binderChoices(by('sv1-1')).map(c => c.target), ['bset', 'dex', 'bfree', WHITE_BINDER_UID]);
assert.equal(suggestTarget(by('sv1-1')), 'bset');
assert.deepEqual(binderChoices(by('x-1')).map(c => c.target), ['dex', 'bset', 'bfree', WHITE_BINDER_UID]);
assert.equal(suggestTarget(by('x-1')), 'dex');
assert.equal(extraOf('x-1', 'dex'), undefined, 'a free pocket is not an extra copy');
// A taken Pokédex pocket: the extra copy behind it first, then the pocket with what it replaces; neither is suggested.
const charChoices = binderChoices(by('x-3'));
assert.deepEqual(charChoices.slice(0, 2).map(c => [c.target, c.extra]), [['g12', 'behind'], ['dex', undefined]]);
assert.equal(charChoices[1].replaces, null, 'the same card in its own pocket replaces nothing');
assert.equal(suggestTarget(by('x-3')), '');
setCards([row('char', 'x-1', { in_binder: true, dex: '4' }), row('ivy', 'sv1-2', { binder_id: 'bset' })]);
assert.equal(binderChoices(by('x-3'))[1].replaces.uid, 'char');
// No Pokédex binder for the species, no set binder: "Without binder" is suggested, every binder is still listed;
// the Pokédex binder of another range takes the card at its end.
assert.equal(suggestTarget(by('x-9')), '');
assert.deepEqual(binderChoices(by('x-9')).map(c => c.target), ['g12', 'bset', 'bfree', WHITE_BINDER_UID]);
assert.equal(extraOf('x-9', 'g12'), 'end');
// Energy: the white binder entry while it is free; the Pokédex binder at its end.
assert.equal(suggestTarget(by('x-e')), WHITE_BINDER_UID);
assert.equal(extraOf('x-e', WHITE_BINDER_UID), undefined);
assert.equal(extraOf('x-e', 'g12'), 'end');
// A taken white-binder entry: still listed, as an extra copy behind the entry, not suggested.
setCards([row('fire', 'x-e', { binder_id: WHITE_BINDER_UID })]);
assert.equal(extraOf('x-e2', WHITE_BINDER_UID), 'behind');
assert.equal(suggestTarget(by('x-e2')), '');
assert.deepEqual(binderChoices(by('x-e2')).map(c => c.target), ['g12', 'bset', 'bfree', WHITE_BINDER_UID]);

setCards([row('char', 'x-3', { in_binder: true }), row('ivy', 'sv1-2', { binder_id: 'bset' })]);
// A batch: earlier cards claim the Pokédex pocket and the white-binder entry; a row already in a binder is kept.
const plan = planBinders([{ card: by('x-1') }, { card: by('x-2') }, { card: by('sv1-2') }, { card: by('x-e') }, { card: by('x-e2') },
  { card: by('sv1-2'), variant: 'holo' }]);
assert.deepEqual(plan.map(p => p.target), ['dex', '', 'keep', WHITE_BINDER_UID, '', 'bset']);
assert.equal(plan[2].keep.uid, 'bset');
assert.ok(needsBinderSheet(plan));
assert.ok(!needsBinderSheet([plan[2]]), 'every card already has its place: no sheet');
setBinders(binders.map(b => ({ ...b, deleted: true })));
assert.ok(!needsBinderSheet(plan), 'no binders: no sheet');
setBinders(binders);

// Placement of the chosen targets in one batch.
const current = S.cards;
const placed = addedRows([
  { card: by('sv1-1'), target: 'bset' }, { card: by('x-9'), target: '' }, { card: by('x-1'), target: 'dex' },
  { card: by('x-2'), target: 'dex' }, { card: by('x-e'), target: WHITE_BINDER_UID }, { card: by('x-e2'), target: WHITE_BINDER_UID },
  { card: by('x-t'), target: 'gone' }, { card: by('sv1-2'), target: 'keep' }, { card: by('x-3'), target: 'bfree' }], current, binders);
const get = id => placed.find(r => r.card_id === id);
assert.equal(get('sv1-1').binder_id, 'bset'); assert.equal(get('sv1-1').in_binder, false);
assert.ok(!get('x-9').binder_id && !get('x-9').in_binder);
assert.equal(get('x-1').in_binder, true, 'the char row holds species 4, the pocket of 25 is free');
assert.equal(get('x-2').in_binder, false, 'a pocket taken earlier in the batch is not replaced without replace');
assert.equal(get('x-e').binder_id, WHITE_BINDER_UID);
assert.equal(get('x-e2').binder_id, WHITE_BINDER_UID, 'a taken white-binder theme takes the card as an extra copy');
assert.ok(!get('x-t').binder_id, 'a deleted binder places nothing; the card is still added');
assert.equal(get('sv1-2').qty, 2); assert.equal(get('sv1-2').binder_id, 'bset');
assert.equal(get('x-3').binder_id, 'bfree');
// replace: true — the explicit choice of a taken pocket moves the other card out.
const swapped = addedRows([{ card: by('x-3'), variant: 'holo', target: 'dex', replace: true }], current, binders);
assert.equal(swapped.find(r => r.uid === 'char').in_binder, false);
assert.equal(swapped.find(r => r.card_id === 'x-3' && r.uid !== 'char').in_binder, true);
// A row moved from a set binder into the Pokédex binder leaves the set binder.
const moved = addedRows([{ card: by('sv1-2'), target: 'dex' }], current, binders)[0];
assert.equal(moved.binder_id, ''); assert.equal(moved.in_binder, true);
// An extra copy in a Pokédex binder: binder_id = the binder, in_binder false, the card in the pocket stays.
const extra = addedRows([{ card: by('x-3'), variant: 'holo', target: 'g12' }], current, binders);
assert.equal(extra.length, 1, 'nothing is displaced');
assert.deepEqual([extra[0].binder_id, extra[0].in_binder], ['g12', false]);
const energyIn = addedRows([{ card: by('x-e'), target: 'g12' }], current, binders)[0];
assert.deepEqual([energyIn.binder_id, energyIn.in_binder], ['g12', false]);
// "All into <binder>": a free pocket for the first card of a species, extra copies for the rest.
setCards([row('char', 'x-3', { in_binder: true })]);
const batch = planBinders([{ card: by('x-1') }, { card: by('x-2') }, { card: by('x-3'), variant: 'holo' }, { card: by('x-e') }, { card: by('x-9') }]);
assert.deepEqual(allInto(batch, 'g12'), ['dex', 'g12', 'g12', 'g12', 'g12']);
assert.deepEqual(allInto(batch, 'bfree'), ['bfree', 'bfree', 'bfree', 'bfree', 'bfree']);
assert.deepEqual(allInto(batch, ''), ['', '', '', '', '']);
console.log('PASS: binder sheet — every binder listed, suggestion order, taken pockets as extra copies, batch claims, kept rows, placement');
'''
subprocess.run(['node'], input=core + '\n' + binders + '\nconst DEX=' + json.dumps(dex) + ';\n' + sheet, text=True, check=True)

backend = r'''
const assert = require('node:assert/strict');
let properties = { SYNC_TOKEN: 't' };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => properties[k], setProperty: (k, v) => properties[k] = v }) };
global.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
global.Utilities = { sleep() {}, getUuid: () => 'uuid-1234-5678', formatDate: () => '2026-11-24' };
const head = n => COLS[n].slice();
const oldCards = COLS.Cards.slice(0, COLS.Cards.indexOf('binder_id'));
const sheets = { Cards: [oldCards], Sets: [['set_id']], Catalog: [head('Catalog')], Wishlist: [head('Wishlist')] };
function sheet(name) {
  if (!sheets[name]) return null;
  const rows = sheets[name];
  return {
    getName: () => name, getLastRow: () => rows.length,
    getRange(r, c, n = 1, w = 1) {
      const range = {
        getValues: () => rows.slice(r - 1, r - 1 + n).map(x => { const o = (x || []).slice(c - 1, c - 1 + w); while (o.length < w) o.push(''); return o; }),
        getDisplayValues: () => range.getValues(),
        getValue: () => range.getValues()[0][0], setValue: v => range.setValues([[v]]),
        setValues: v => { v.forEach((row, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; row.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = x; }); }); return range; },
        setFontWeight: () => range, setNumberFormat: () => range,
      };
      return range;
    },
    setFrozenRows() {},
  };
}
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: sheet, insertSheet: n => { sheets[n] = []; return sheet(n); } }) };
packsSnapshot_ = () => [];
const card = (uid, upd, extra = {}) => ({ uid, card_id: 'sv1-1', name: 'A', set_id: 'sv1', number: '1', dex: '1', qty: 1, variant: 'normal', condition: 'NM', in_binder: false, updated_at: upd, ...extra });

// The new PWA puts a card into a binder: the Cards header is appended, values are kept.
let out = push_({ rows: [card('c1', 10, { binder_id: 'bset', binder_slot: 3 })], binders: [
  { uid: 'bset', name: 'SVI', color: '#2f6db5', kind: 'set', set_id: 'sv1', pages: 20, updated_at: 5 },
  { uid: 'bad uid!', name: 'x', updated_at: 1 }, { uid: 'g12', name: 'Gen 1–2', color: 'red', kind: 'dex', dex_from: 1, dex_to: 251, gen_new_page: true, updated_at: 5 }] });
assert.deepEqual(out.binders, { accepted: 2, conflicts: 0 });
assert.deepEqual(sheets.Cards[0], COLS.Cards);
assert.equal(sheets.Cards[1][CARD.binder_id], 'bset'); assert.equal(sheets.Cards[1][CARD.binder_slot], 3);
assert.equal(sheets.Binders[2][BIND.color], '#b72428', 'an invalid color is replaced');
// The old PWA (without binder columns) changes the quantity — binder_id in the sheet is not erased.
push_({ rows: [{ ...card('c1', 20, { qty: 2 }), binder_id: undefined, binder_slot: undefined }] });
delete sheets.Cards[1].x;
assert.equal(sheets.Cards[1][CARD.qty], 2); assert.equal(sheets.Cards[1][CARD.binder_id], 'bset');
// The new PWA removes a card from a binder explicitly with an empty string.
push_({ rows: [card('c1', 30, { binder_id: '', binder_slot: '' })] });
assert.equal(sheets.Cards[1][CARD.binder_id], '');
// Binder LWW and deletion.
out = push_({ rows: [], binders: [{ uid: 'bset', name: 'Old name', updated_at: 4 }] });
assert.deepEqual(out.binders, { accepted: 0, conflicts: 1 });
push_({ rows: [], binders: [{ uid: 'bset', name: 'SVI', color: '#2f6db5', kind: 'set', set_id: 'sv1', pages: 20, deleted: true, updated_at: 9 }] });
// Pull: binders with types, cards with binder_id.
const p = pull_({ since: 0 });
const bs = Object.fromEntries(p.binders.map(b => [b.uid, b]));
assert.equal(bs.bset.deleted, true); assert.equal(bs.g12.gen_new_page, true); assert.equal(bs.g12.dex_to, 251); assert.equal(typeof bs.g12.pages, 'number');
assert.equal(p.cards[0].binder_id, ''); assert.equal(p.cards[0].binder_slot, '');
// Without the Binders sheet pull returns an empty list; an old push without binders does not create the sheet.
delete sheets.Binders; assert.deepEqual(pull_({ since: 0 }).binders, []);
push_({ rows: [] }); assert.equal(sheets.Binders, undefined);
// The log accepts binder_id/binder_slot, but only safe values.
const st = cleanActivity_({ id: 'e1', group_id: 'g', occurred_at: 1, device_id: 'd', category: 'binder', action: 'binder',
  details: { changes: [{ uid: 'c1', card_id: 'sv1-1', name: 'A', set_id: 'sv1', number: '1', before: { qty: 1 }, after: { qty: 1, binder_id: 'bset', binder_slot: '2' } }] } });
assert.equal(st.details.changes[0].after.binder_id, 'bset'); assert.equal(st.details.changes[0].after.binder_slot, 2);
assert.ok(!('binder_id' in st.details.changes[0].before));
console.log('PASS: Binders sheet (LWW, deletion, field checks), Cards.binder_id kept with the old PWA, pull, log');
'''
subprocess.run(['node'], input=(root / 'src/DexData.js').read_text() + (root / 'src/Code.js').read_text() + '\n' + backend, text=True, check=True)
