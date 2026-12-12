"""Sending the catalog snapshot from Apps Script to the Worker (src/Code.js → pushCatalog) on stubs, without network (Node).

Checks: no sending without settings; a PUT of both snapshots with the token, the body's SHA-256 and UTF-8 bytes; an error of one
snapshot does not stop the other; doGet returns the same JSON; the trigger is installed once and only when configured.
"""
import pathlib, subprocess

source = (pathlib.Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests = r'''
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const P = {};
global.PropertiesService = {getScriptProperties: () => ({getProperty: k => P[k] ?? null, setProperty: (k, v) => { P[k] = v; }})};
const signed = buf => Array.from(buf, b => b > 127 ? b - 256 : b);   // Apps Script Byte[] is signed
global.Utilities = {
  DigestAlgorithm: {SHA_256: 'sha256'},
  computeDigest: (alg, bytes) => signed(crypto.createHash(alg).update(Buffer.from(bytes.map(b => (b + 256) % 256))).digest()),
  newBlob: text => ({getBytes: () => signed(Buffer.from(text, 'utf8'))}),
};
global.console = {...console, warn: (...a) => warned.push(a.join(' '))};
let warned = [];
const sheet = name => ({name});
global.SpreadsheetApp = {openById: id => { assert.equal(id, 'cat-id'); return {getSheetByName: sheet}; }};
global.ContentService = {createTextOutput: t => ({text: t, setMimeType() { return this; }}), MimeType: {JSON: 'json'}};
// A catalog with non-ASCII characters: the byte length and the hash are computed over UTF-8.
readCatalog_ = () => ({catalog: [['sv1-1', 'Flabébé', 'x'.repeat(1200)]]});
readSets_ = () => [['sv1', 'Scarlet & Violet']];
packsSnapshot_ = () => [];
catalogRanks_ = () => [['sv1-1', 1, 2]];
const dexSheet = {getLastRow: () => 3, getRange: () => ({getValues: () => [[1, 'Bulbasaur', 1], [2, 'Ivysaur', 1]]})};
const IMAGES = ['https://images.pokemontcg.io/sv1/1.png', 'https://images.scrydex.com/pokemon/mep-79/small',
  'https://assets.tcgdex.net/en/sv/svp/166/low.webp', 'https://tcgplayer-cdn.tcgplayer.com/product/1_400w.jpg', '', 'javascript:x'];
const catalogSheet = {getLastRow: () => IMAGES.length + 1, getRange: (row, col, n, w) => {
  assert.deepEqual([row, col, n, w], [2, CAT.image + 1, IMAGES.length, 1]);
  return {getValues: () => IMAGES.map(u => [u])};
}};
global.SpreadsheetApp.openById = () => ({getSheetByName: n => n === 'Dex' ? dexSheet : n === 'Catalog' ? catalogSheet : sheet(n)});
assert.equal(imageStems_(IMAGES), ' images.pokemontcg.io/sv1/1 images.scrydex.com/pokemon/mep-79 assets.tcgdex.net/en/sv/svp/166 ',
  'the image index: stems without a size, without foreign hosts or empty ones');

const calls = [];
let status = {'/api/catalog': 200, '/api/price-ranks': 200, '/api/image-keys': 200};
global.UrlFetchApp = {fetch: (url, o) => {
  calls.push({url, o});
  const path = new URL(url).pathname;
  if (status[path] === 'throw') throw new Error('Address unavailable');
  return {getResponseCode: () => status[path]};
}};
const triggers = [];
global.ScriptApp = {
  getProjectTriggers: () => triggers.map(h => ({getHandlerFunction: () => h})),
  newTrigger: h => ({timeBased: () => ({everyHours: n => ({create: () => { assert.equal(n, 1); triggers.push(h); }})})}),
};

assert.deepEqual(pushCatalog(), {skipped: true}, 'no settings');
assert.equal(ensureCatalogPushTrigger_(), false); assert.equal(triggers.length, 0);
P.CATALOG_SPREADSHEET_ID = 'cat-id'; P.CATALOG_PUSH_TOKEN = 'secret'; P.CATALOG_PUSH_URL = 'http://insecure.test';
assert.deepEqual(pushCatalog(), {skipped: true}, 'https only');
P.CATALOG_PUSH_URL = 'https://pokedex.example.workers.dev';
assert.deepEqual(pushCatalog(), {skipped: true}, 'workers.dev is closed');
warned = [];
P.CATALOG_PUSH_URL = 'https://poke.test/';
assert.deepEqual(pushCatalog(), {'/api/catalog': 200, '/api/price-ranks': 200, '/api/image-keys': 200});
assert.deepEqual(calls.map(c => c.url), ['https://poke.test/api/catalog', 'https://poke.test/api/price-ranks', 'https://poke.test/api/image-keys']);
for (const {o} of calls) {
  assert.equal(o.method, 'put'); assert.equal(o.contentType, 'application/json'); assert.equal(o.muteHttpExceptions, true);
  assert.equal(o.headers.Authorization, 'Bearer secret');
  const body = Buffer.from(o.payload.map(b => (b + 256) % 256));
  assert.equal(o.headers['X-Content-SHA256'], crypto.createHash('sha256').update(body).digest('hex'));
}
const catalogBody = Buffer.from(calls[0].o.payload.map(b => (b + 256) % 256)).toString('utf8');
assert.ok(catalogBody.includes('Flabébé'));
// With the secret set, snapshots are served only via POST catalogSnapshot with that secret (the Worker); GET and a wrong key are refused.
const snap = (which, key = 'secret') => doPost({postData: {contents: JSON.stringify({action: 'catalogSnapshot', which, key})}}).text;
assert.equal(JSON.parse(doGet({parameter: {catalog: '1'}}).text).error, 'forbidden', 'GET without the secret is closed');
assert.equal(JSON.parse(snap('catalog', 'wrong')).error, 'forbidden');
assert.equal(JSON.parse(snap('nope')).error, 'catalog unavailable');
const viaGet = snap('catalog');
assert.equal(catalogBody, viaGet, 'the Worker snapshot and the push are the same JSON');
assert.equal(Buffer.from(calls[1].o.payload.map(b => (b + 256) % 256)).toString(), snap('priceRanks'));
assert.equal(Buffer.from(calls[2].o.payload.map(b => (b + 256) % 256)).toString(), snap('imageKeys'));
assert.ok(snap('imageKeys').startsWith('{"stems":" images.pokemontcg.io/sv1/1 '));
// Without the secret in Script Properties (self-hosted, no Worker) GET works as before.
delete P.CATALOG_PUSH_TOKEN;
assert.equal(doGet({parameter: {catalog: '1'}}).text, viaGet);
P.CATALOG_PUSH_TOKEN = 'secret';
assert.equal(warned.length, 0);

calls.length = 0; status = {'/api/catalog': 'throw', '/api/price-ranks': 403, '/api/image-keys': 200};
const failed = pushCatalog();
assert.equal(failed['/api/catalog'], 'Address unavailable'); assert.equal(failed['/api/price-ranks'], 403);
assert.equal(calls.length, 3, 'an error of the first snapshot did not stop the second'); assert.equal(warned.length, 1);

assert.equal(ensureCatalogPushTrigger_(), true); assert.equal(ensureCatalogPushTrigger_(), false);
assert.deepEqual(triggers, ['pushCatalog']);
console.log('PASS: catalog snapshot push — settings, PUT with the token and a UTF-8 SHA-256, the same JSON as doGet, errors one by one, the trigger once');
'''
subprocess.run(['node'], input=source + '\n' + tests, text=True, check=True)
