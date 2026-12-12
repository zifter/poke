"""The trade wishlist: Apps Script (Node, a fake spreadsheet) and the recipient's and owner's flow in Chrome."""
import shutil
import subprocess
import tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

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
sheets.CollectionShares = new Sheet([['id', 'name_json', 'selection_json_parts'], [SHARE, JSON.stringify('Trades'), ':' + JSON.stringify(['u1', 'u2', 'u4'])]]);
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: n => sheets[n] || null,
  insertSheet: n => (sheets[n] = new Sheet([])) }), flush: () => {} };
let docLocked = false;
global.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
  getDocumentLock: () => ({ tryLock: () => !docLocked, releaseLock: () => {} }) };
let uuid = 0;
const nodeCrypto = require('node:crypto');
const signed = buf => Array.from(buf, b => b > 127 ? b - 256 : b);
global.Utilities = { getUuid: () => 'trade-' + (++uuid), DigestAlgorithm: { SHA_256: 'sha256' },
  newBlob: text => ({ getBytes: () => signed(Buffer.from(text, 'utf8')) }),
  computeDigest: (alg, bytes) => signed(nodeCrypto.createHash(alg).update(Buffer.from(bytes.map(b => (b + 256) % 256))).digest()) };
const PROPS = { SYNC_TOKEN: 'owner-token', CATALOG_PUSH_TOKEN: 'worker-secret' };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => PROPS[k] ?? null }) };
global.ContentService = { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => JSON.parse(s) }) };
const raw = body => doPost({ postData: { contents: JSON.stringify(body) } });
// Reads and trades on an old link come only from the Worker, with the secret key.
const post = body => raw(['readShare', 'submitTrade'].includes(body.action) ? { key: 'worker-secret', ...body } : body);
assert.equal(raw({ action: 'readShare', id: SHARE }).error, 'forbidden', 'reading is closed without the Worker secret');
assert.equal(raw({ action: 'submitTrade', id: SHARE, trade: {} , key: 'wrong' }).error, 'forbidden');
assert.equal(doPost({ postData: { contents: 'null' } }).error, 'bad json', 'null is not an exception');
assert.equal(doPost({ postData: { contents: '[]' } }).error, 'bad json');
const item = { card_id: 'sv1-1', name: 'x', set_name: 'y', number: '1', variant: 'normal', qty: 3 };
const trade = { from_name: '  Ash ', contact: '+357 99', comment: '=IMPORTXML("http://x")', items: [item] };

assert.equal(post({ action: 'readShare', id: SHARE }).cards.length, 2, 'qty 0 hidden');
assert.equal(post({ action: 'submitTrade', id: 'nope', trade }).error, 'missing');
assert.equal(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, from_name: '' } }).error, 'bad-request');
assert.equal(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, items: [] } }).error, 'bad-request');
assert.equal(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, items: [{ ...item, qty: 4 }] } }).error, 'changed', 'two rows = 3 copies');
assert.equal(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, items: [{ ...item, card_id: 'sv1-2', variant: 'reverse', qty: 1 }] } }).error, 'changed', 'not in this link');
assert.equal(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, items: [{ ...item, card_id: 'sv1-3', variant: 'holo', qty: 1 }] } }).error, 'changed', 'qty 0 not offered');
assert.equal(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, items: [{ ...item, qty: 1.5 }] } }).error, 'bad-request');
const ok = post({ action: 'submitTrade', id: SHARE, trade });
assert.ok(ok.ok && ok.id);
const row = sheets.TradeRequests.rows[1];
assert.deepEqual(sheets.TradeRequests.rows[0], TRADE_COLS);
assert.equal(row[TRADE_COLS.indexOf('comment')], "'=IMPORTXML(\"http://x\")", 'formula escaped');
assert.equal(row[TRADE_COLS.indexOf('from_name')], 'Ash');
assert.deepEqual(sheets.TradeRequests.formats.at(-1), [2, '@']);

assert.equal(post({ action: 'shares', op: 'trades', token: 'wrong' }).error, 'bad token');
let { trades } = post({ action: 'shares', op: 'trades', token: 'owner-token' });
assert.equal(trades.length, 1);
// The fake spreadsheet keeps the apostrophe as is — the server strips it on read.
assert.equal(trades[0].comment, '=IMPORTXML("http://x")');
assert.deepEqual(trades[0].items, [{ card_id: 'sv1-1', name: 'Sprigatito', set_name: 'Scarlet & Violet', number: '1', variant: 'normal',
  image: 'https://images.pokemontcg.io/sv1/1.png', qty: 3 }], 'server snapshot of the card');
assert.equal(trades[0].status, 'new');
assert.equal(trades[0].share_name, 'Trades');
post({ action: 'shares', op: 'tradeStatus', id: trades[0].id, status: 'done', token: 'owner-token' });
assert.equal(post({ action: 'shares', op: 'trades', token: 'owner-token' }).trades[0].status, 'done');
assert.equal(post({ action: 'shares', op: 'tradeStatus', id: trades[0].id, status: 'weird', token: 'owner-token' }).ok, false);
for (let i = 0; i < 19; i++) assert.ok(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, items: [{ ...item, qty: 1 }] } }).ok);
assert.equal(post({ action: 'submitTrade', id: SHARE, trade }).error, 'rate');
// At most 50 unprocessed per link, even when the hourly limit is not used up; processed ones do not count.
const tradeRows = sheets.TradeRequests.rows;
for (let i = 0; i < 31; i++) tradeRows.push(['old-' + i, SHARE, 'Trades', String(Date.now() - 7200e3), 'new', 'x', '', '', '[]', '']);
tradeRows.filter(r => r[1] === SHARE && r[3] > String(Date.now() - 3600e3)).slice(0, 2).forEach(r => { r[3] = String(Date.now() - 7200e3); });
assert.equal(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, items: [{ ...item, qty: 1 }] } }).error, 'rate', '50 pending per link');
tradeRows.find(r => r[0] === 'old-0')[4] = 'done';
assert.ok(post({ action: 'submitTrade', id: SHARE, trade: { ...trade, items: [{ ...item, qty: 1 }] } }).ok, 'done is not pending');
docLocked = true;
assert.equal(post({ action: 'submitTrade', id: SHARE, trade }).error, 'unavailable', 'busy lock');
docLocked = false;
tradeRows.splice(tradeRows.findIndex(r => r[0] === 'old-0'), 32);
post({ action: 'shares', op: 'tradeDelete', id: trades[0].id, token: 'owner-token' });
assert.equal(post({ action: 'shares', op: 'trades', token: 'owner-token' }).trades.length, 19);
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
console.log('PASS: Apps Script — anonymous sending, checking against the selection and quantity, escaping formulas, the inbox, status, deletion, the limit');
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
assert.equal(post({ action: 'submitTrade', id: week, trade }).error, 'missing');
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

VIEWER = r"""
<script>
const nativeFetch = window.fetch;
const sent = [];
let failNext = 'rate', scriptCalls = 0;
window.fetch = async (url, opts = {}) => {
  if (String(url).startsWith('https://script.google.com/')) { scriptCalls++; throw Error('Apps Script called directly'); }
  const legacy = /\/api\/shared\/legacy\/([0-9a-f-]{36})(\/trade)?$/.exec(String(url));
  if (legacy) {
    scriptCalls++;
    const body = legacy[2] ? { action: 'submitTrade', id: legacy[1], trade: JSON.parse(opts.body) } : { action: 'readShare' };
    if (body.action === 'readShare') return Response.json({ ok: true, name: 'Обмен Саши', cards: [  // cyrillic-ok: Russian UI and test data
      { card_id: 'sv1-1', name: 'Sprigatito', set_name: 'Scarlet & Violet', number: '1', variant: 'normal', qty: 3, image: 'https://images.pokemontcg.io/sv1/1.png' },
      { card_id: 'sv1-2', name: 'Floragato', set_name: 'Scarlet & Violet', number: '2', variant: 'reverse', qty: 1 },
      { card_id: 'sv1-3', name: 'Meowscarada ex', set_name: 'Scarlet & Violet', number: '3', variant: 'holo', qty: 1 },
    ] });
    if (body.action === 'submitTrade') {
      if (opts.credentials !== 'omit' || body.token) throw Error('trade must be anonymous');
      if (failNext) { const error = failNext; failNext = null; return Response.json({ ok: false, error }, { status: 429 }); }
      sent.push(body);
      return Response.json({ ok: true, id: 'x' });
    }
  }
  return nativeFetch(url, opts);
};
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const until = async test => { for (let i = 0; i < 200; i++) { if (test()) return; await new Promise(r => setTimeout(r, 25)); } throw Error('timeout'); };
window.addEventListener('load', async () => {
  try {
    if (location.hash.startsWith('#s/')) {   // a foreign Apps Script: not requested, "link not found"
      await until(() => $('#promoTitle'));
      await new Promise(r => setTimeout(r, 200));
      if (scriptCalls || $('.trade-bar')) throw Error('foreign backend contacted');
      await nativeFetch('/result', { method: 'POST', body: 'RESULT OK' });
      return;
    }
    await until(() => $('.trade-bar button'));
    if (localStorage.getItem('trade:' + location.hash.slice(1))) throw Error('stale draft');
    if (document.documentElement.scrollWidth > innerWidth) throw Error('overflow');
    $('.trade-bar .primary').click();
    await until(() => $('.tile-action[aria-pressed]'));
    $$('.tile-action')[0].click(); $$('.tile-action')[2].click();
    if (!$('.trade-bar p').textContent.includes('2')) throw Error('counter');
    // The draft survives a reload of the recipient's page.
    const draft = JSON.parse(localStorage.getItem('trade:' + location.hash.slice(1)));
    if (Object.keys(draft.items).join() !== 'sv1-1|normal,sv1-3|holo') throw Error('draft ' + JSON.stringify(draft));
    $('.trade-bar .primary:not([disabled])').click();
    await until(() => $('dialog.trade-dialog[open]'));
    if ($$('.trade-items li').length !== 2) throw Error('review list');
    const qty = $('.trade-items select');
    qty.value = '2'; qty.dispatchEvent(new Event('change'));
    if (!$('.trade-total').textContent.includes('3')) throw Error('total');
    $('[name=from_name]').value = 'Миша'; $('[name=contact]').value = '@misha_tcg';  // cyrillic-ok: Russian UI and test data
    $('[name=comment]').value = 'Могу отдать Charmander 151';  // cyrillic-ok: Russian UI and test data
    $('dialog.trade-dialog form').requestSubmit();
    await until(() => $('.trade-status').textContent && !$('.trade-items select').closest('form').querySelector('[type=submit]').disabled && /час|hour/.test($('.trade-status').textContent));  // cyrillic-ok: Russian UI and test data
    $$('.trade-remove')[1].click();
    if ($$('.trade-items li').length !== 1) throw Error('remove');
    $('dialog.trade-dialog form').requestSubmit();
    await until(() => $('.trade-sent'));
    const body = sent[0];
    if (body.id !== '00000000-0000-0000-0000-000000000000') throw Error('share id');
    const t = body.trade;
    if (t.from_name !== 'Миша' || t.contact !== '@misha_tcg' || !t.comment.includes('Charmander')) throw Error('fields ' + JSON.stringify(t));  // cyrillic-ok: Russian UI and test data
    if (JSON.stringify(t.items) !== JSON.stringify([{ card_id: 'sv1-1', name: 'Sprigatito', set_name: 'Scarlet & Violet', number: '1', variant: 'normal', qty: 2 }]))
      throw Error('items ' + JSON.stringify(t.items));
    if (localStorage.getItem('trade:' + location.hash.slice(1))) throw Error('draft not cleared');
    if (!JSON.parse(localStorage.getItem('trade:me')).contact) throw Error('contact remembered');
    $('.trade-sent .btn').click();
    if ($('.tile-action[aria-pressed]') || !/Выбрать|Pick/.test($('.trade-bar').textContent)) throw Error('back to view mode');  // cyrillic-ok: Russian UI and test data
    await nativeFetch('/result', { method: 'POST', body: 'RESULT OK' });
  } catch (e) { await nativeFetch('/result', { method: 'POST', body: 'RESULT ' + e.stack }); }
});
</script>
"""

DRIVE_VIEWER = r"""
<script>
const nativeFetch = window.fetch;
const sent = [];
let widget;
window.turnstile = { render: (el, opts) => { widget = opts; el.textContent = 'captcha'; return 'w1'; }, reset: () => {} };
window.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url === './api/config') return Response.json({ turnstile: 'site-key' });
  if (url === './api/shared/resolve') return Response.json({ ok: true, name: 'Drive', cards: [
    { card_id: 'sv1-1', name: 'Sprigatito', set_name: 'Scarlet & Violet', number: '1', variant: 'normal', qty: 1 }] });
  if (url === './api/shared/resolve/trade') { sent.push(opts.headers); return Response.json({ ok: true, id: 'x' }); }
  return nativeFetch(url, opts);
};
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const until = async test => { for (let i = 0; i < 200; i++) { if (test()) return; await new Promise(r => setTimeout(r, 25)); } throw Error('timeout'); };
window.addEventListener('load', async () => {
  try {
    await until(() => $('.trade-bar button'));
    $('.trade-bar .primary').click();
    await until(() => $('.tile-action[aria-pressed]'));
    $$('.tile-action')[0].click();
    $('.trade-bar .primary:not([disabled])').click();
    await until(() => widget && $('.trade-captcha').textContent === 'captcha');
    if (widget.sitekey !== 'site-key') throw Error('sitekey');
    $('[name=from_name]').value = 'Ash';
    $('dialog.trade-dialog form').requestSubmit();
    await until(() => /робот|human/.test($('.trade-status').textContent));  // cyrillic-ok: Russian UI and test data
    if (sent.length) throw Error('sent without Turnstile token');
    widget.callback('token-1');
    $('dialog.trade-dialog form').requestSubmit();
    await until(() => $('.trade-sent'));
    if (sent[0]['x-turnstile'] !== 'token-1' || sent[0]['x-share-code'] !== 'B'.repeat(22)) throw Error('headers ' + JSON.stringify(sent[0]));
    await nativeFetch('/result', { method: 'POST', body: 'RESULT OK' });
  } catch (e) { await nativeFetch('/result', { method: 'POST', body: 'RESULT ' + e.stack }); }
});
</script>
"""

# The fetch stub is a regular script: it runs while the page is parsed, before the deferred app.js module.
# In a module it would be set after app.js, and the app would manage to request the real ./api/catalog (404 → no home screen).
OWNER = r"""
<script>
const nativeFetch = window.fetch;
window.ownerProbe = { nativeFetch, tradeReads: 0 };
const trades = [
  { id: 't1', share_id: 's', share_name: 'Обмен', created_at: Date.now() - 3600e3, status: 'new', from_name: 'Миша', contact: '@misha_tcg',  // cyrillic-ok: Russian UI and test data
    comment: 'Могу отдать Charmander 151', items: [{ card_id: 'demo-1', name: 'Pikachu', set_name: 'Test', number: '15', variant: 'normal', qty: 2,  // cyrillic-ok: Russian UI and test data
    image: 'https://images.pokemontcg.io/base1/58.png' }, { card_id: 'demo-2', name: 'Raichu', set_name: 'Test', number: '16', variant: 'holo', qty: 1 }] },
  { id: 't2', share_id: 's', share_name: 'Вся коллекция', created_at: Date.now() - 86400e3, status: 'done', from_name: 'Оля', contact: '',  // cyrillic-ok: Russian UI and test data
    comment: '', items: [{ card_id: 'demo-1', name: 'Pikachu', set_name: 'Test', number: '15', variant: 'normal', qty: 1 }] },
];
window.fetch = async (url, opts) => {
  if (url === './api/catalog') return Response.json({ ok: true, catalogCols: ['card_id','name','set_id','number','dex','updated_at','cm_trend'],
    catalog: [['demo-1','Pikachu','demo','15','25',100,'2'], ['demo-2','Raichu','demo','16','26',100,'5']], sets: [], dex: [[25,'Pikachu',1]], packs: [] });
  if (!String(url).startsWith('https://script.google.com/')) return nativeFetch(url, opts);
  const data = JSON.parse(opts.body);
  if (data.token !== 'owner' || data.action !== 'shares') throw Error('unexpected request');
  if (data.op === 'trades') { window.ownerProbe.tradeReads++; return Response.json({ ok: true, trades }); }
  if (data.op === 'tradeStatus') trades.find(x => x.id === data.id).status = data.status;
  if (data.op === 'tradeDelete') trades.splice(trades.findIndex(x => x.id === data.id), 1);
  return Response.json({ ok: true, links: [{ id: 'a', name: 'Обмен' }] });  // cyrillic-ok: Russian UI and test data
};
</script>
<script type="module">
import { S, setMeta } from './core.js';
const { nativeFetch } = window.ownerProbe;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const until = async test => { for (let i = 0; i < 200; i++) { if (test()) return; await new Promise(r => setTimeout(r, 25)); } throw Error('timeout'); };
try {
  await until(() => $('#homeSearch'));
  await setMeta('token', 'owner');
  window.dispatchEvent(new Event('offline'));
  S.cards = [{ uid: 'alpha', card_id: 'demo-1', name: 'Pikachu', qty: 3, number: '15', set_name: 'Test', variant: 'normal' }];
  // The first render may have started the trade check before the token was written: it returns "no sync", and the badge
  // appears only on the next render. So "Collection" is tapped until the badge appears.
  let clicks = 0;
  await until(() => { if (!$('#homeTrades .trade-badge') && clicks++ % 4 === 0) $('nav [data-tab=home]').click(); return $('#homeTrades .trade-badge'); });
  if ($('#homeTrades .trade-badge').textContent !== '1') throw Error('badge');
  $('nav [data-tab=home]').click();
  await new Promise(r => setTimeout(r, 200));
  if (window.ownerProbe.tradeReads !== 1) throw Error('badge refetched: ' + window.ownerProbe.tradeReads);
  $('#homeTrades').click();
  await until(() => $('.trade-request'));
  if ($$('.trade-request').length !== 2 || !$('.trade-request.is-new')) throw Error('inbox');
  const first = $('.trade-request').textContent;
  for (const part of ['Миша', 'Charmander', 'Pikachu', 'Raichu', '×2', '3 карты', '9,00'])  // cyrillic-ok: Russian UI and test data
    if (!first.includes(part)) throw Error('missing ' + part + ' in ' + first);
  if ($('.trade-request a').href !== 'https://t.me/misha_tcg') throw Error('telegram link');
  let copied;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async v => { copied = v; } } });
  $('[data-trade-copy="0"]').click();
  await until(() => copied);
  if (!copied.includes('Pikachu · Test #15') || !copied.includes('@misha_tcg')) throw Error('copy text ' + copied);
  $('[data-trade-status="0"]').click();
  await until(() => !$('.trade-request.is-new'));
  if ($('#homeTrades .trade-badge')) throw Error('badge after handled');
  $('[data-trade-delete="1"]').click();
  await until(() => $$('.trade-request').length === 1);
  await nativeFetch('/result', { method: 'POST', body: 'RESULT OK' });
} catch (e) { await nativeFetch('/result', { method: 'POST', body: 'RESULT ' + e.stack }); }
</script>
"""

subprocess.run(['node'], input=(ROOT / 'src/Code.js').read_text() + '\n' + BACKEND, text=True, check=True)

if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    for name, probe in [('drive-shared.html', DRIVE_VIEWER), ('index.html', OWNER), ('shared.html', VIEWER)]:
        path = web / name
        source = web / ('shared.html' if name == 'drive-shared.html' else name)
        path.write_text(source.read_text().replace('</body>', probe + '</body>'))
    server = Server(root)
    try:
        for i, url in enumerate(['/web/shared.html#s.' + 'A' * 22, '/web/index.html', '/web/drive-shared.html#' + 'B' * 22,
                                 '/web/shared.html#s/AKfycbForeignScript/11111111-2222-3333-4444-555555555555']):
            result = server.run(url, root / f'profile{i}', timeout=40)
            assert result == 'RESULT OK', result
    finally:
        server.httpd.shutdown()
print('PASS: Chrome — a foreign Apps Script in a link is not requested; Turnstile before sending through a Drive link (no sending without a token, the token in a header); choosing cards, the draft, list review, quantity, removal, an error and a retry, sending; the owner\'s inbox, the badge, status, deletion')
