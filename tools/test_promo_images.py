"""Картинки промо без картинки в TCGdex (fillPromoImages_) без Google и сети.

Пустой image у промо → scrydex по card_id; рубашка (несуществующий номер) и ошибки пропускаются;
не промо и заполненные строки не трогаются; updated_at поднимается (pull отдаст строку);
раз в сутки; при нехватке времени доделывает следующим запуском.
"""
import pathlib, subprocess

source = (pathlib.Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests = r'''
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
let properties = {};
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => properties[k], setProperty: (k, v) => properties[k] = v, deleteProperty: k => delete properties[k] }) };
const W = COLS.Catalog.length;
const cat = (id, set, image = '') => { const r = Array(W).fill(''); r[CAT.card_id] = id; r[CAT.set_id] = set; r[CAT.image] = image; r[CAT.updated_at] = 1; return r; };
const rows = [COLS.Catalog.slice(), cat('mep-079', 'mep'), cat('mep-037', 'mep'), cat('mep-Museum', 'mep'), cat('base1-1', 'base1'),
  cat('svp-85', 'svp', 'https://x/svp-85.png'), cat('smp-SM125', 'smp'), cat('swshp-SWSH074', 'swshp')];
let writes = 0;
const sheet = { getLastRow: () => rows.length, getRange(r, c, n = 1, w = 1) { return {
  getValues: () => rows.slice(r - 1, r - 1 + n).map(x => x.slice(c - 1, c - 1 + w)),
  setValue: v => { writes++; rows[r - 1][c - 1] = v; } }; } };
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: n => n === 'Catalog' ? sheet : null }) };
global.Utilities = { DigestAlgorithm: { MD5: 'md5' },
  computeDigest: (a, bytes) => [...crypto.createHash('md5').update(Buffer.from(bytes)).digest()].map(b => b > 127 ? b - 256 : b) };
// «Рубашка» — байты [1, 2, 3]: ниже в исходнике CARD_BACK_MD5 заменён на их MD5.
const BACK = [1, 2, 3];
const backMd5 = crypto.createHash('md5').update(Buffer.from(BACK)).digest('hex');
let fetched = [], down = new Set(['swshp-SWSH074']);
global.UrlFetchApp = { fetchAll: reqs => reqs.map(q => {
  const id = decodeURIComponent(q.url.split('/pokemon/')[1].split('/')[0]); fetched.push(id);
  if (/-0\d/.test(id)) return { getResponseCode: () => 200, getContent: () => BACK };   // как scrydex на mep-079
  if (down.has(id)) return { getResponseCode: () => 503, getContent: () => [] };
  return { getResponseCode: () => 200, getContent: () => id === 'mep-Museum' ? BACK : [...Buffer.from(id)] };
}) };
const run = (deadline = () => false) => fillPromoImages_(deadline);
assert.equal(md5Hex_(BACK), backMd5, 'md5Hex_ = hex от подписанных байтов');
'''
# CARD_BACK_MD5 — const; для теста подменяем его значение в исходнике на MD5 байтов [1,2,3].
import hashlib
src = source.replace("const CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283';",
                     f"const CARD_BACK_MD5 = '{hashlib.md5(bytes([1, 2, 3])).hexdigest()}';")
assert src != source, 'CARD_BACK_MD5 не найден'
tests += r'''
const img = id => rows.find(r => r[CAT.card_id] === id)[CAT.image];
const upd = id => rows.find(r => r[CAT.card_id] === id)[CAT.updated_at];
// Нехватка времени: сразу дедлайн — ничего не пишет и не ставит отметку суток.
let r = run(() => true);
assert.equal(r.left, 5); assert.equal(writes, 0); assert.ok(!properties.PROMO_IMG_AT2);
r = run();
assert.deepEqual([r.filled, r.missing], [3, 2], JSON.stringify(r));
assert.equal(img('mep-079'), 'https://images.scrydex.com/pokemon/mep-79/small', 'номер без ведущих нулей');
assert.equal(img('mep-037'), 'https://images.scrydex.com/pokemon/mep-37/small');
assert.equal(img('smp-SM125'), 'https://images.scrydex.com/pokemon/smp-SM125/small');
assert.ok(upd('mep-079') > 1, 'updated_at поднят');
assert.equal(img('mep-Museum'), '', 'рубашка не подставляется'); assert.equal(upd('mep-Museum'), 1);
assert.equal(img('swshp-SWSH074'), '', 'ошибка сети — пусто, повтор позже');
assert.equal(img('base1-1'), '', 'не промо не трогаем'); assert.equal(img('svp-85'), 'https://x/svp-85.png');
assert.ok(!fetched.includes('base1-1') && !fetched.includes('svp-85'));
// В те же сутки — пропуск; ручной запуск сбрасывает отметку и дозаполняет поднявшийся источник.
fetched = []; assert.ok(run().skipped); assert.equal(fetched.length, 0);
down.clear(); withJobLock_ = f => f();
r = runPromoImagesNow();
assert.deepEqual([r.filled, r.missing], [1, 1]); assert.deepEqual(fetched.sort(), ['mep-Museum', 'swshp-SWSH074']);
console.log('PASS: картинки промо — scrydex для пустых, рубашка/ошибки пропускаются, updated_at, раз в сутки, дедлайн, ручной запуск');
'''
subprocess.run(['node'], input=src + '\n' + tests, text=True, check=True)
