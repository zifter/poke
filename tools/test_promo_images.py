"""Images for promos without an image in TCGdex (fillPromoImages_) without Google or network.

An empty image of a promo → scrydex by card_id; a card back (a nonexistent number) and errors are skipped;
non-promos and filled rows are not touched; updated_at is bumped (pull will return the row);
once a day; when time runs out it finishes on the next run.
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
// The "card back" is the bytes [1, 2, 3]: below, CARD_BACK_MD5 in the source is replaced with their MD5.
const BACK = [1, 2, 3];
const backMd5 = crypto.createHash('md5').update(Buffer.from(BACK)).digest('hex');
let fetched = [], down = new Set(['swshp-SWSH074']);
global.UrlFetchApp = { fetchAll: reqs => reqs.map(q => {
  const id = decodeURIComponent(q.url.split('/pokemon/')[1].split('/')[0]); fetched.push(id);
  if (/-0\d/.test(id)) return { getResponseCode: () => 200, getContent: () => BACK };   // like scrydex on mep-079
  if (down.has(id)) return { getResponseCode: () => 503, getContent: () => [] };
  return { getResponseCode: () => 200, getContent: () => id === 'mep-Museum' ? BACK : [...Buffer.from(id)] };
}) };
const run = (deadline = () => false) => fillPromoImages_(deadline);
assert.equal(md5Hex_(BACK), backMd5, 'md5Hex_ = hex of the signed bytes');
'''
# CARD_BACK_MD5 is a const; for the test we replace its value in the source with the MD5 of the bytes [1,2,3].
import hashlib
src = source.replace("const CARD_BACK_MD5 = 'f294d6fb8b51e54d7fb2df30fd76d283';",
                     f"const CARD_BACK_MD5 = '{hashlib.md5(bytes([1, 2, 3])).hexdigest()}';")
assert src != source, 'CARD_BACK_MD5 not found'
tests += r'''
const img = id => rows.find(r => r[CAT.card_id] === id)[CAT.image];
const upd = id => rows.find(r => r[CAT.card_id] === id)[CAT.updated_at];
// Out of time: an immediate deadline — writes nothing and does not set the daily mark.
let r = run(() => true);
assert.equal(r.left, 5); assert.equal(writes, 0); assert.ok(!properties.PROMO_IMG_AT2);
r = run();
assert.deepEqual([r.filled, r.missing], [3, 2], JSON.stringify(r));
assert.equal(img('mep-079'), 'https://images.scrydex.com/pokemon/mep-79/small', 'the number without leading zeros');
assert.equal(img('mep-037'), 'https://images.scrydex.com/pokemon/mep-37/small');
assert.equal(img('smp-SM125'), 'https://images.scrydex.com/pokemon/smp-SM125/small');
assert.ok(upd('mep-079') > 1, 'updated_at is bumped');
assert.equal(img('mep-Museum'), '', 'the card back is not used'); assert.equal(upd('mep-Museum'), 1);
assert.equal(img('swshp-SWSH074'), '', 'a network error — empty, retry later');
assert.equal(img('base1-1'), '', 'non-promos are not touched'); assert.equal(img('svp-85'), 'https://x/svp-85.png');
assert.ok(!fetched.includes('base1-1') && !fetched.includes('svp-85'));
// The same day — skipped; a manual run resets the mark and backfills a source that came back.
fetched = []; assert.ok(run().skipped); assert.equal(fetched.length, 0);
down.clear(); withJobLock_ = f => f();
r = runPromoImagesNow();
assert.deepEqual([r.filled, r.missing], [1, 1]); assert.deepEqual(fetched.sort(), ['mep-Museum', 'swshp-SWSH074']);
console.log('PASS: promo images — scrydex for empty ones, card back/errors skipped, updated_at, once a day, deadline, manual run');
'''
subprocess.run(['node'], input=src + '\n' + tests, text=True, check=True)
