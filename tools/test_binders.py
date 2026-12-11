"""Биндеры без Google и сети: раскладка карманов (web/binders.js), синхронизация листа Binders
и совместимость колонок Cards.binder_id/binder_slot со старой PWA (src/Code.js)."""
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
  .concat([{ id: 'x-1', set_id: 'x', number: '1', name: 'Pika', dex: '25' }, { id: 'x-152', set_id: 'x', number: '9', name: 'Chiko', dex: '152' }]));
const row = (uid, card_id, dex, extra = {}) => ({ uid, card_id, dex: String(dex), name: uid, qty: 1, variant: 'normal', condition: 'NM', in_binder: false, added_at: 1, ...extra });
setCards([row('pika', 'x-1', 25, { in_binder: true }), row('chiko', 'x-152', 152, { in_binder: true }),
  row('s2', 'sv1-2', 2, { binder_id: 'bset' }), row('s4', 'sv1-4', 4, { binder_id: 'bset' }),
  row('f1', 'sv1-1', 1, { binder_id: 'bfree', added_at: 5 }), row('f2', 'sv1-3', 3, { binder_id: 'bfree', binder_slot: 4, added_at: 9 }),
  row('gone', 'sv1-5', 5, { binder_id: 'bfree', qty: 0 })]);

// Ваши биндеры: два поколения, каждое с новой страницы.
const presets = dexPresets();
assert.deepEqual(presets.map(p => [p.dex_from, p.dex_to]).slice(0, 2), [[1, 251], [252, 386]]);
assert.ok(presets.slice(0, -1).every(p => p.gen_new_page && p.kind === 'dex'));
assert.equal(presets.at(-1).uid, WHITE_BINDER_UID);
assert.equal(presets.at(-1).kind, 'free');
setBinders(presets.slice(0, 2).map((p, i) => ({ ...p, uid: 'g' + i, deleted: false })).concat([
  { uid: 'bset', name: 'SVI', kind: 'set', set_id: 'sv1', pages: 1, deleted: false },
  { uid: 'bfree', name: 'Любимые', kind: 'free', pages: 1, deleted: false },
  { uid: 'old', name: 'Удалённый', kind: 'dex', dex_from: 1, dex_to: 1025, deleted: true }]));
const g12 = S.binders.find(b => b.uid === 'g0');
const slots = binderSlots(g12);
// Gen 1: 151 вид = 17 страниц (последняя до кармана 7), Gen 2 начинается с новой страницы.
assert.equal(slots.findIndex(s => s && s.dex === 152), 153);
assert.equal(slots[151], null); assert.equal(slots[152], null);
assert.equal(slots.length, 153 + 100);
assert.equal(slots[24].type, 'card'); assert.equal(slots[24].row.uid, 'pika');
assert.equal(slots[0].type, 'dex'); assert.equal(slots[0].name, 'P1');
const pages = binderPages(g12, slots);
assert.equal(pages.pages.length, 29); assert.equal(pages.filled, 2); assert.equal(pages.places, 251); assert.equal(pages.overflow, 0);
// Без флага — подряд.
assert.equal(binderSlots({ ...g12, gen_new_page: false }).findIndex(s => s && s.dex === 152), 151);
// Удалённый биндер не участвует, номер вида → свой биндер.
assert.equal(binderForDex(25).uid, 'g0'); assert.equal(binderForDex(300).uid, 'g1'); assert.equal(binderForDex(900), null);
// Место карты.
assert.deepEqual((({ page, pocket }) => ({ page, pocket }))(locate(S.cards.find(r => r.uid === 'pika'))), { page: 3, pocket: 7 });
assert.deepEqual((({ page, pocket }) => ({ page, pocket }))(locate(S.cards.find(r => r.uid === 'chiko'))), { page: 18, pocket: 1 });
assert.equal(locateLabel(locate(S.cards.find(r => r.uid === 'chiko'))), 'Gen 1–2, стр. 18, карман 1');
// Сет: место по номеру, недостающие — «нет».
const set = binderSlots(S.binders.find(b => b.uid === 'bset'));
assert.deepEqual(set.map(s => s.type), ['want', 'card', 'want', 'card', 'want']);
// Свободный: заданный карман 4 (с 0), остальные по порядку; qty = 0 не показывается.
const free = binderSlots(S.binders.find(b => b.uid === 'bfree'));
assert.equal(free[0].row.uid, 'f1'); assert.equal(free[4].row.uid, 'f2'); assert.equal(free.filter(Boolean).length, 2);
// Переполнение ёмкости.
assert.equal(binderPages(S.binders.find(b => b.uid === 'bset'), Array(12).fill({ type: 'dex' })).overflow, 3);
// Карта из биндера сета не стоит в биндере Покедекса, даже если in_binder.
setCards(S.cards.map(r => r.uid === 'pika' ? { ...r, binder_id: 'bfree' } : r));
assert.equal(binderSlots(g12)[24].type, 'dex');
// Журнал: смена биндера — изменение; прежние записи без binder_id не меняются.
assert.equal(collectionChanges([row('a', 'x-1', 25)], [row('a', 'x-1', 25, { binder_id: 'bset' })]).length, 1);
assert.deepEqual(collectionChanges([row('a', 'x-1', 25)], [row('a', 'x-1', 25)]), []);
assert.ok(!('binder_id' in collectionChanges([row('a', 'x-1', 25)], [row('a', 'x-1', 25, { qty: 2 })])[0].after));
// Новый биндер.
const b = binderRow({ name: 'Новый', kind: 'free' });
assert.ok(b.uid.startsWith('b-') && b.binder_id === b.uid && b.dirty === 1 && b.pages === 40);
assert.ok(binderRow({ name: 'x' }, b).updated_at > b.updated_at);

// Скан и получение нескольких карт используют одну позицию на тему даже внутри одного пакета.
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
const alreadyPlaced = { ...routed[0], binder_id: 'another-binder' };
assert.equal(addedRows([{ card: themes[0], binder: true }], [alreadyPlaced], S.binders)[0].binder_id, 'another-binder');
console.log('PASS: раскладка Покедекса по поколениям, сет, свободный, место карты, ёмкость, журнал');
'''
subprocess.run(['node'], input=core + '\n' + binders + '\nconst DEX=' + json.dumps(dex) + ';\n' + layout, text=True, check=True)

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

// Новая PWA кладёт карту в биндер: заголовок Cards дописан, значения сохранены.
let out = push_({ rows: [card('c1', 10, { binder_id: 'bset', binder_slot: 3 })], binders: [
  { uid: 'bset', name: 'SVI', color: '#2f6db5', kind: 'set', set_id: 'sv1', pages: 20, updated_at: 5 },
  { uid: 'bad uid!', name: 'x', updated_at: 1 }, { uid: 'g12', name: 'Gen 1–2', color: 'red', kind: 'dex', dex_from: 1, dex_to: 251, gen_new_page: true, updated_at: 5 }] });
assert.deepEqual(out.binders, { accepted: 2, conflicts: 0 });
assert.deepEqual(sheets.Cards[0], COLS.Cards);
assert.equal(sheets.Cards[1][CARD.binder_id], 'bset'); assert.equal(sheets.Cards[1][CARD.binder_slot], 3);
assert.equal(sheets.Binders[2][BIND.color], '#b72428', 'неверный цвет заменён');
// Старая PWA (без колонок биндера) меняет количество — binder_id в таблице не стирается.
push_({ rows: [{ ...card('c1', 20, { qty: 2 }), binder_id: undefined, binder_slot: undefined }] });
delete sheets.Cards[1].x;
assert.equal(sheets.Cards[1][CARD.qty], 2); assert.equal(sheets.Cards[1][CARD.binder_id], 'bset');
// Новая PWA убирает из биндера явно пустой строкой.
push_({ rows: [card('c1', 30, { binder_id: '', binder_slot: '' })] });
assert.equal(sheets.Cards[1][CARD.binder_id], '');
// LWW биндеров и удаление.
out = push_({ rows: [], binders: [{ uid: 'bset', name: 'Старое имя', updated_at: 4 }] });
assert.deepEqual(out.binders, { accepted: 0, conflicts: 1 });
push_({ rows: [], binders: [{ uid: 'bset', name: 'SVI', color: '#2f6db5', kind: 'set', set_id: 'sv1', pages: 20, deleted: true, updated_at: 9 }] });
// Pull: биндеры с типами, карточки с binder_id.
const p = pull_({ since: 0 });
const bs = Object.fromEntries(p.binders.map(b => [b.uid, b]));
assert.equal(bs.bset.deleted, true); assert.equal(bs.g12.gen_new_page, true); assert.equal(bs.g12.dex_to, 251); assert.equal(typeof bs.g12.pages, 'number');
assert.equal(p.cards[0].binder_id, ''); assert.equal(p.cards[0].binder_slot, '');
// Без листа Binders pull отдаёт пустой список; старый push без binders не создаёт лист.
delete sheets.Binders; assert.deepEqual(pull_({ since: 0 }).binders, []);
push_({ rows: [] }); assert.equal(sheets.Binders, undefined);
// Журнал принимает binder_id/binder_slot, но только безопасные значения.
const st = cleanActivity_({ id: 'e1', group_id: 'g', occurred_at: 1, device_id: 'd', category: 'binder', action: 'binder',
  details: { changes: [{ uid: 'c1', card_id: 'sv1-1', name: 'A', set_id: 'sv1', number: '1', before: { qty: 1 }, after: { qty: 1, binder_id: 'bset', binder_slot: '2' } }] } });
assert.equal(st.details.changes[0].after.binder_id, 'bset'); assert.equal(st.details.changes[0].after.binder_slot, 2);
assert.ok(!('binder_id' in st.details.changes[0].before));
console.log('PASS: лист Binders (LWW, удаление, проверка полей), Cards.binder_id сохраняется при старой PWA, pull, журнал');
'''
subprocess.run(['node'], input=(root / 'src/DexData.js').read_text() + (root / 'src/Code.js').read_text() + '\n' + backend, text=True, check=True)
