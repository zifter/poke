"""Legacy read-only links on a fake Apps Script spreadsheet."""
import subprocess
from test_upgrade import ROOT

BACKEND = r'''
const assert = require('node:assert/strict');
class Sheet {
  constructor(rows) { this.rows = rows; this.formats = []; }
  getLastRow() { return this.rows.length; }
  getMaxColumns() { return 26; }
  insertColumnsAfter() {}
  getDataRange() { return { getValues: () => this.rows.map(r => [...r]) }; }
  appendRow(row) { this.rows.push([...row]); }
  deleteRow(i) { this.rows.splice(i - 1, 1); }
  getRange(r, c, nr = 1, nc = 1) {
    const sheet = this;
    return {
      getValues: () => sheet.rows.slice(r - 1, r - 1 + nr).map(row => Array.from({ length: nc }, (_, j) => row[c - 1 + j] ?? '')),
      setValues(values) { values.forEach((row, i) => { sheet.rows[r - 1 + i] = sheet.rows[r - 1 + i] || []; row.forEach((v, j) => { sheet.rows[r - 1 + i][c - 1 + j] = v; }); }); },
      setValue(v) { this.setValues([[v]]); },
      setNumberFormat(f) { sheet.formats.push([r, f]); },
    };
  }
}
const card = o => COLS.Cards.map(c => o[c] ?? '');
const sheets = {
  Cards: new Sheet([COLS.Cards,
    card({ uid: 'u1', card_id: 'sv1-1', name: 'Sprigatito', set_name: 'Scarlet & Violet', number: '1', variant: 'normal', qty: 2, image: 'https://images.pokemontcg.io/sv1/1.png' }),
    card({ uid: 'u2', card_id: 'sv1-1', name: 'Sprigatito', set_name: 'Scarlet & Violet', number: '1', variant: 'normal', qty: 1, condition: 'LP' }),
    card({ uid: 'u3', card_id: 'sv1-2', name: 'Floragato', set_name: 'Scarlet & Violet', number: '2', variant: 'reverse', qty: 1 }),
    card({ uid: 'u4', card_id: 'sv1-3', name: 'Meowscarada', number: '3', variant: 'holo', qty: 0 })]),
};
const SHARE = '11111111-2222-3333-4444-555555555555';
sheets.CollectionShares = new Sheet([['id', 'name_json', 'selection_json_parts'], [SHARE, JSON.stringify('Summer'), ':' + JSON.stringify(['u1', 'u2', 'u4'])]]);
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: n => sheets[n] || null,
  insertSheet: n => (sheets[n] = new Sheet([])) }), flush: () => {} };
global.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
  getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} }) };
let uuid = 0;
const nodeCrypto = require('node:crypto');
const signed = buf => Array.from(buf, b => b > 127 ? b - 256 : b);
global.Utilities = { getUuid: () => 'link-' + (++uuid), DigestAlgorithm: { SHA_256: 'sha256' },
  newBlob: text => ({ getBytes: () => signed(Buffer.from(text, 'utf8')) }),
  computeDigest: (alg, bytes) => signed(nodeCrypto.createHash(alg).update(Buffer.from(bytes.map(b => (b + 256) % 256))).digest()) };
const PROPS = { SYNC_TOKEN: 'owner-token', CATALOG_PUSH_TOKEN: 'worker-secret' };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => PROPS[k] ?? null }) };
global.ContentService = { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => JSON.parse(s) }) };
const raw = body => doPost({ postData: { contents: JSON.stringify(body) } });
const post = body => raw(body.action === 'readShare' ? { key: 'worker-secret', ...body } : body);
assert.equal(raw({ action: 'readShare', id: SHARE }).error, 'forbidden', 'reading is closed without the Worker secret');
assert.equal(doPost({ postData: { contents: 'null' } }).error, 'bad json', 'null is not an exception');
assert.equal(doPost({ postData: { contents: '[]' } }).error, 'bad json');

assert.equal(post({ action: 'readShare', id: SHARE }).cards.length, 2, 'qty 0 hidden');
assert.equal(post({ action: 'shares', op: 'list', token: 'owner-token' }).links.length, 1, 'links unaffected');
// The Worker's list of link ids: only with the Worker secret, ids only.
assert.equal(raw({ action: 'shareIds' }).error, 'forbidden');
assert.deepEqual(raw({ action: 'shareIds', key: 'worker-secret' }), { ok: true, ids: [SHARE] });
// Only catalog images reach a recipient, whatever the owner typed into the sheet.
sheets.Cards.rows[3][COLS.Cards.indexOf('image')] = 'https://drive.google.com/uc?id=my-photo';
sheets.CollectionShares.rows[1][2] = ':null';
assert.deepEqual(post({ action: 'readShare', id: SHARE }).cards.map(c => c.image), ['https://images.pokemontcg.io/sv1/1.png', '', '']);
// Revoking reports to the Worker (CATALOG_PUSH_URL + the Bearer secret); the link leaves the id list.
const fetched = [];
global.UrlFetchApp = { fetch: (url, o) => { fetched.push({ url, ...o }); return { getResponseCode: () => 200 }; } };
PROPS.CATALOG_PUSH_URL = 'https://poke.zifter.dev/';
post({ action: 'shares', op: 'revoke', id: SHARE, token: 'owner-token' });
assert.equal(fetched.length, 1);
assert.equal(fetched[0].url, 'https://poke.zifter.dev/api/shared/legacy-revoked');
assert.equal(fetched[0].headers.Authorization, 'Bearer worker-secret');
assert.deepEqual(JSON.parse(fetched[0].payload), { id: SHARE });
assert.deepEqual(raw({ action: 'shareIds', key: 'worker-secret' }).ids, []);
assert.equal(post({ action: 'readShare', id: SHARE }).ok, false);
// Without the push settings, or when the Worker is down, revoking still works.
global.UrlFetchApp = { fetch: () => { throw Error('down'); } };
assert.equal(reportShareRevoked_(SHARE), false);
delete PROPS.CATALOG_PUSH_URL;
assert.equal(reportShareRevoked_(SHARE), false);
console.log('PASS: Apps Script — the link id list for the Worker, catalog-only images, a revocation reported to the Worker');
// Expiry (a separate CollectionShareExpiry sheet) and one-step reissue.
global.UrlFetchApp = { fetch: (url, o) => { fetched.push({ url, ...o }); return { getResponseCode: () => 200 }; } };
PROPS.CATALOG_PUSH_URL = 'https://poke.zifter.dev';
Utilities.getUuid = () => nodeCrypto.randomUUID();
const owner = body => post({ action: 'shares', token: 'owner-token', ...body });
assert.equal(owner({ op: 'create', name: 'Bad', ids: null, expiresDays: 5 }).ok, false, 'only 7/30/90');
const forever = owner({ op: 'create', name: 'Forever', ids: null }).id;
assert.equal(sheets.CollectionShareExpiry, undefined, 'no sheet until a link has an expiry');
const week = owner({ op: 'create', name: 'Week', ids: ['u1'], expiresDays: 7 }).id;
assert.deepEqual(sheets.CollectionShareExpiry.rows[0], ['id', 'expires_at', 'days']);
let listed = owner({ op: 'list' });
assert.equal(listed.expiry, true); assert.equal(listed.reissue, true);
const weekRow = listed.links.find(l => l.id === week);
assert.equal(weekRow.days, 7); assert.ok(Math.abs(weekRow.expires - (Date.now() + 7 * 864e5)) < 60e3);
assert.equal(listed.links.find(l => l.id === forever).expires, null);
assert.ok(post({ action: 'readShare', id: week }).ok);
sheets.CollectionShareExpiry.rows[1][1] = Date.now() - 1;
assert.equal(post({ action: 'readShare', id: week }).ok, false, 'an expired link is gone');
assert.deepEqual(raw({ action: 'shareIds', key: 'worker-secret' }).ids, [forever], 'not in the Worker list');
assert.ok(owner({ op: 'list' }).links.some(l => l.id === week), 'kept in the owner list');
fetched.length = 0;
const renewed = owner({ op: 'reissue', id: week }).id;
assert.ok(renewed && renewed !== week);
listed = owner({ op: 'list' }).links;
assert.ok(!listed.some(l => l.id === week), 'old link removed');
const renewedRow = listed.find(l => l.id === renewed);
assert.equal(renewedRow.name, 'Week'); assert.equal(renewedRow.days, 7); assert.ok(renewedRow.expires > Date.now() + 6.9 * 864e5);
assert.deepEqual(post({ action: 'readShare', id: renewed }).cards.map(c => c.card_id), ['sv1-1'], 'same cards');
assert.deepEqual(JSON.parse(fetched[0].payload), { id: week }, 'the old link reported revoked');
assert.equal(sheets.CollectionShareExpiry.rows.filter(r => r[0] === week).length, 0, 'its expiry row dropped');
const renewedForever = owner({ op: 'reissue', id: forever }).id;
assert.equal(owner({ op: 'list' }).links.find(l => l.id === renewedForever).expires, null);
assert.equal(owner({ op: 'reissue', id: 'nope' }).ok, false);
console.log('PASS: Apps Script — link expiry (7/30/90, old links never expire, gone for viewers and the Worker list) and one-step reissue');
'''

subprocess.run(['node'], input=(ROOT / 'src/Code.js').read_text() + '\n' + BACKEND, text=True, check=True)
