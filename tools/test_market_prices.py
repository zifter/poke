"""Market prices and the price history in Apps Script (src/Code.js) on stubs, without network or Google (Node).

Checks: TCGdex identity (set, name, number; the name alone in renumbered reprint sets) and product ids; retries, resuming, the daily limit; a refresh from the Cardmarket price
guide and the TCGplayer group files; a product shared by two cards is excluded; a set with unmatched cards waits; an empty or failed
export keeps old prices; the history point holds only values of this refresh; three months; a repeat of the same date; an unreadable
or unavailable file is never replaced by one point.
"""
import pathlib, subprocess

source = (pathlib.Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests = r'''
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
systemActivity_ = () => {};
console.warn = () => {};
const DAY = 864e5, P = {};
let now = Date.UTC(2026, 11, 27, 12);
Date.now = () => now;
global.PropertiesService = { getScriptProperties: () => ({ getProperty: k => P[k] ?? null, setProperty: (k, v) => { P[k] = String(v); } }) };
const signed = buf => Array.from(buf, b => b > 127 ? b - 256 : b);
global.Utilities = { sleep() {}, formatDate: d => d.toISOString().slice(0, 10), DigestAlgorithm: { SHA_256: 'sha256' },
  computeDigest: (alg, bytes) => signed(crypto.createHash(alg).update(Buffer.from(bytes.map(b => (b + 256) % 256))).digest()),
  newBlob: text => ({ getBytes: () => signed(Buffer.from(text, 'utf8')) }) };
class Sheet {
  constructor(rows) { this.rows = rows; }
  getLastRow() { return this.rows.length; }
  copyTo() { return { setName: n => { backups++; tabs[n] = this; } }; }
  setFrozenRows() {} getMaxColumns() { return 99; } getLastColumn() { return this.rows[0].length; }
  getRange(r, c, n = 1, w = 1) {
    const read = () => Array.from({ length: n }, (_, i) => Array.from({ length: w }, (_, j) => this.rows[r - 1 + i]?.[c - 1 + j] ?? ''));
    return { getValues: read, getDisplayValues: () => read().map(x => x.map(String)), setFontWeight() {},
      setValues: v => { v.forEach((x, i) => x.forEach((y, j) => { (this.rows[r - 1 + i] ||= [])[c - 1 + j] = y; })); return { setFontWeight() {} }; } };
  }
}
const tabs = {}; let backups = 0;
const book = { getSheetByName: n => tabs[n] || null, insertSheet: n => (tabs[n] = new Sheet([])) };
global.SpreadsheetApp = { getActive: () => book, openById: () => book, flush() {} };
const card = (id, set, setName, number, name, prices = []) => {
  const r = Array(COLS.Catalog.length).fill('');
  r[CAT.card_id] = id; r[CAT.set_id] = set; r[CAT.set_name] = setName; r[CAT.number] = number; r[CAT.name] = name;
  prices.forEach((v, i) => { r[PRICE_FROM + i] = v; });
  return r;
};
tabs.Catalog = new Sheet([COLS.Catalog, card('me4-12', 'me4', 'Chaos Rising', '12', 'Braixen', [9, 9, 9, 9, 9, 9, '2026/02/04 / 2026/10/15', 5, 'pokemontcg.io', 'x']),
  card('me4-103', 'me4', 'Chaos Rising', '103', 'Trust'), card('me4-140', 'me4', 'Chaos Rising', '140', 'Trust', [8, 8, 8, '', 8, '', '2026/02/04 / 2026/10/15', 5, 'pokemontcg.io', 'x']),
  card('base1-4', 'base1', 'Base', '4', 'Charizard'), card('odd-1', 'odd', 'Unknown Set', '1', 'Nobody', [3, 3, 3, '', '', '', '2026/02/04 / 2026/10/15', 5, 'pokemontcg.io', 'x'])]);
tabs.Sets = new Sheet([COLS.Sets, ['me4', 'Chaos Rising', '', '', 1, 1, '2026/05/22'], ['base1', 'Base', '', '', 1, 1, '1999/01/09'], ['odd', 'Unknown Set', '', '', 1, 1, '2000/01/01']]);
const row = id => tabs.Catalog.rows.find(r => r[0] === id);
const val = (id, k) => row(id)[CAT[k]];

// ---------- Identity of a TCGdex card (new promos take prices from it) ----------
const dex = (id, set, setName, n, name, cm, tcg, reverse) => ({ id, name, localId: n, set: { id: set, name: setName }, variants: { reverse },
  pricing: { cardmarket: { unit: 'EUR', idProduct: cm, trend: .03, avg30: .04, 'trend-holo': .1, updated: '2026-11-21' },
    tcgplayer: { unit: 'USD', normal: { productId: tcg, marketPrice: .18 }, 'reverse-holofoil': { productId: tcg, marketPrice: .23 }, updated: '2026-11-21' } } });
const braixen = dex('me04-012', 'me04', 'Chaos Rising', '012', 'Braixen', 100, 200, true);
assert.deepEqual(tcgdexPrice_(braixen, row('me4-12')).slice(0, 6), [.03, .04, '', .1, .18, .23]);
for (const wrong of [{ ...braixen, name: 'Delphox' }, { ...braixen, localId: '13' }, { ...braixen, set: { name: 'Other set' } }]) assert.equal(tcgdexPrice_(wrong, row('me4-12')), null);
assert.equal(tcgdexPrice_({ ...braixen, pricing: { cardmarket: { unit: 'USD', trend: 20 } } }, row('me4-12')), null);
assert.equal(tcgdexPrice_({ ...braixen, variants: { reverse: false } }, row('me4-12'))[3], '');

// ---------- Product ids ----------
assert.deepEqual(productIds_(braixen), [100, 200, 200, true]);
assert.deepEqual(productIds_({ pricing: { tcgplayer: { unit: 'USD', holofoil: { productId: 7 }, '1st-edition': { productId: 8 } } } }), ['', 7, '', false]);
assert.deepEqual(productIds_({}), ['', '', '', false]);
const remote = { me04: [braixen, dex('me04-103', 'me04', 'Chaos Rising', '103', 'Trust', 300, 301, false), dex('me04-140', 'me04', 'Chaos Rising', '140', 'Trust', 300, 302, false)],
  base1: [dex('base1-4', 'base1', 'Base Set', '4', 'Charizard', 400, 401, false)] };
let broken = new Set(['me04-140']), asked = [];
dexFetch_ = paths => paths.map(p => {
  if (p === '/sets') return [{ id: 'me04', name: 'Chaos Rising' }, { id: 'base1', name: 'Base Set' }];
  const id = p.split('/').pop();
  if (p.startsWith('/sets/')) return { cards: remote[id].map(({ id, localId, name }) => ({ id, localId, name })) };
  asked.push(id);
  return broken.has(id) ? null : Object.values(remote).flat().find(c => c.id === id);
});
assert.equal(hasPriceIds_(), false);
startJob_('priceIds'); stepPriceIds_(() => false);
assert.deepEqual(job_('priceIds').queue, ['me4'], 'a failed set stays in the queue');
assert.deepEqual([...priceIds_().keys()].sort(), ['base1-4', 'me4-103', 'me4-12', 'odd-1'], 'answers are saved; an unknown set is marked as checked');
assert.equal(P.LAST_priceIds, undefined);
asked = []; broken.clear(); stepPriceIds_(() => false);
assert.deepEqual(asked, ['me04-140'], 'only the missing card is asked again');
assert.deepEqual(job_('priceIds').queue, []); assert.ok(P.LAST_priceIds);
assert.equal(jobPending_('market'), true, 'new ids start a refresh');
asked = []; startJob_('priceIds'); stepPriceIds_(() => false); assert.deepEqual(asked, [], 'known ids are not requested');
now += 8 * DAY; startJob_('priceIds'); stepPriceIds_(() => false); assert.equal(asked.length, 0);
assert.equal(priceIds_().get('odd-1')[PRICE_ID.checked_at], now, 'cards without ids are checked weekly');
// A reprint set numbered differently by TCGdex: only a name found once on both sides is a match; other sets still need the number.
const plain = [tabs.Catalog.rows.slice(), tabs.PriceIds.rows.slice()], setsReply = dexFetch_;
dexFetch_ = paths => paths[0] === '/sets' ? [[{ id: 'cel25cc', name: 'Celebrations Classic Collection' }, { id: 'me04', name: 'Chaos Rising' }]] : setsReply(paths);
const reprint = (n, name, cm) => dex('cel25cc-' + n, 'cel25cc', 'Celebrations Classic Collection', n, name, cm, '', false);
remote.cel25cc = [reprint('CC001', 'Blastoise', 501), reprint('CC015', 'Umbreon ☆', 502), reprint('CC019', 'Twin', 503), reprint('CC020', 'Twin', 504), reprint('CC021', 'Solo', 505)];
remote.me04.push(dex('me04-150', 'me04', 'Chaos Rising', '150', 'Moved', 506, 507, false));
const classic = (n, name) => card('cel25c-' + n + '_A', 'cel25c', 'Celebrations: Classic Collection', n, name);
tabs.Catalog.rows.push(classic('2', 'Blastoise'), classic('17', 'Umbreon ★'), classic('99', 'Twin'), classic('100', 'Twin'), classic('30', 'Solo'), classic('31', 'Solo'), classic('106', 'Absent'),
  card('me4-151', 'me4', 'Chaos Rising', '151', 'Moved'));
startJob_('priceIds'); stepPriceIds_(() => false);
assert.deepEqual(['2', '17', '99', '100', '30', '31', '106'].map(n => priceIds_().get('cel25c-' + n + '_A')[PRICE_ID.cm_product]), [501, 502, '', '', '', '', '']);
assert.equal(hasProduct_(priceIds_().get('me4-151')), false, 'the same name with another number is not a match in an ordinary set');
[tabs.Catalog.rows, tabs.PriceIds.rows] = plain; dexFetch_ = setsReply; remote.me04.pop(); delete remote.cel25cc; asked = [];
// The daily limit: the queue waits for the next day.
tabs.PriceIds.rows = tabs.PriceIds.rows.filter(r => r[0] !== 'base1-4');
startJob_('priceIds'); P.JOB_priceIds = JSON.stringify({ queue: ['base1'], failed: {}, day: utcDate_(now), calls: PRICE_IDS_DAILY });
stepPriceIds_(() => false); assert.deepEqual(asked, []); assert.deepEqual(job_('priceIds').queue, ['base1']);
now += DAY; stepPriceIds_(() => false); assert.deepEqual(asked, ['base1-4']);
// A card that always fails does not hold its set forever: after five runs it is left without ids until the next pass.
tabs.PriceIds.rows = tabs.PriceIds.rows.filter(r => r[0] !== 'base1-4'); broken.add('base1-4'); startJob_('priceIds');
for (let i = 0; i < 5; i++) stepPriceIds_(() => false);
assert.deepEqual(job_('priceIds').queue, []); assert.equal(hasProduct_(priceIds_().get('base1-4')), false);
// A later empty answer does not erase known ids.
now += 200 * DAY; const real = remote.me04[0]; remote.me04[0] = { ...real, pricing: {} }; broken.clear(); startJob_('priceIds'); stepPriceIds_(() => false);
assert.deepEqual(priceIds_().get('me4-12').slice(1, 5), [100, 200, 200, true]); remote.me04[0] = real;
now = Date.UTC(2026, 11, 27, 12);

// ---------- A refresh from the exports ----------
let guideAge = 1, guideOk = true, groupsFail = new Set(), guide = [
  { idProduct: 100, trend: 1.234, avg30: 1.1, low: .5, 'trend-holo': 2 }, { idProduct: 300, trend: 50, avg30: 50, low: 50, 'trend-holo': 0 }, { idProduct: 400, trend: 325, avg30: 335, low: 60, 'trend-holo': 123 }];
const groups = { 1: [{ productId: 200, subTypeName: 'Normal', marketPrice: .5 }, { productId: 200, subTypeName: 'Reverse Holofoil', marketPrice: .7 }, { productId: 999, subTypeName: 'Normal', marketPrice: 1 }],
  2: [{ productId: 301, subTypeName: 'Holofoil', marketPrice: 3 }, { productId: 302, subTypeName: 'Holofoil', marketPrice: 30 }, { productId: 401, subTypeName: 'Holofoil', marketPrice: 1000 }] };
const reply = (code, body) => ({ getResponseCode: () => code, getContentText: () => typeof body === 'string' ? body : JSON.stringify(body) });
const store = new Map(), puts = []; let fileStatus = null, putStatus = 200;
const respond = q => {
  const url = typeof q === 'string' ? q : q.url;
  if (url === CM_PRICE_GUIDE) return guideOk ? reply(200, { createdAt: utcDate_(now - guideAge * DAY) + 'T02:42:21+0100', priceGuides: guide }) : reply(503, '');
  if (url === TCGCSV + '/groups') return reply(200, { results: [{ groupId: 1 }, { groupId: 2 }] });
  const group = /\/3\/(\d+)\/prices$/.exec(url);
  if (group) return groupsFail.has(group[1]) ? reply(500, '') : reply(200, { results: groups[group[1]] });
  const set = /^https:\/\/poke\.test\/api\/price-history\/(\w+)$/.exec(url)[1];
  assert.equal(q.headers.Authorization, 'Bearer secret');
  if (q.method === 'put') {
    const body = Buffer.from(q.payload.map(b => (b + 256) % 256));
    assert.equal(q.headers['X-Content-SHA256'], crypto.createHash('sha256').update(body).digest('hex'));
    if (putStatus === 200) { store.set(set, body.toString()); puts.push(set); }
    return reply(putStatus, '{}');
  }
  return fileStatus ? reply(fileStatus, '') : store.has(set) ? reply(200, store.get(set)) : reply(404, '');
};
global.UrlFetchApp = { fetch: respond, fetchAll: list => list.map(respond) };

startJob_('market'); guideOk = false; stepMarket_();
assert.equal(jobPending_('market'), true, 'a failed export is retried'); assert.equal(val('me4-12', 'cm_trend'), 9); assert.equal(P.LAST_market, undefined);
guideOk = true;
const saved = tabs.PriceIds.rows.slice(); tabs.PriceIds.rows = tabs.PriceIds.rows.filter(r => r[0] !== 'me4-103'); stepMarket_();
assert.equal(val('me4-12', 'cm_trend'), 9, 'a set with an unmatched card waits: a shared product could go unnoticed');
assert.equal(jobPending_('priceIds'), true, 'and its cards are matched without waiting a week');
tabs.PriceIds.rows = saved;
tabs.PriceIds.rows.find(r => r[0] === 'base1-4').splice(1, 3, 400, 401, '');
startJob_('market'); stepMarket_();
assert.deepEqual(row('me4-12').slice(PRICE_FROM, PRICE_FROM + 7), [1.23, 1.1, .5, 2, .5, .7, 'CM 2026-12-26 / TCG 2026-12-27']);
assert.equal(val('me4-12', 'price_source'), MARKET_SOURCE); assert.equal(val('me4-12', 'updated_at'), now); assert.equal(row('me4-12').length, COLS.Catalog.length);
assert.equal(val('base1-4', 'cm_trend'), 325); assert.equal(val('base1-4', 'cm_rev_trend'), '', 'holo fields are not a reverse price without a reverse printing');
assert.deepEqual([val('me4-140', 'cm_trend'), val('me4-140', 'tcg_market'), val('me4-140', 'prices_at')], ['', 30, 'CM: неоднозначный товар, исключён / TCG 2026-12-27'], 'one product for two cards');  // cyrillic-ok: catalog data marker
assert.equal(val('odd-1', 'cm_trend'), 3, 'a card without ids keeps its price'); assert.equal(val('odd-1', 'price_source'), 'pokemontcg.io');
assert.ok(P.LAST_market); assert.equal(job_('history').date, '2026-12-27');

// ---------- History ----------
stepHistory_(() => false);
assert.deepEqual(job_('history').queue, [], 'no Worker configured — nothing to send'); assert.equal(puts.length, 0);
Object.assign(P, { CATALOG_SPREADSHEET_ID: 'cat', CATALOG_PUSH_URL: 'https://poke.test', CATALOG_PUSH_TOKEN: 'secret' });
const refresh = () => { startJob_('market'); stepMarket_(); };
const file = set => JSON.parse(store.get(set));
refresh(); stepHistory_(() => false);
assert.deepEqual(puts.sort(), ['base1', 'me4'], 'a set without fresh prices gets no file');
assert.deepEqual(file('me4'), { set: 'me4', dates: ['2026-12-27'], cards: { 'me4-12': { c: [123], r: [200], t: [50], u: [70] }, 'me4-103': { t: [300] }, 'me4-140': { t: [3000] } } });
// Three days later: TCGplayer is partly down, one Cardmarket product is gone — old values stay in the catalog but not in the history.
now += 3 * DAY; groupsFail.add('1'); guide = guide.filter(p => p.idProduct !== 400); refresh(); stepHistory_(() => false);
assert.equal(val('me4-12', 'tcg_market'), .5); assert.equal(val('me4-12', 'prices_at'), 'CM 2026-12-29 / TCG 2026-12-27'); assert.equal(val('base1-4', 'cm_trend'), 325);
assert.deepEqual(file('me4').cards['me4-12'], { c: [123, 123], r: [200, 200], t: [50, 0], u: [70, 0] });
assert.deepEqual(file('base1').cards['base1-4'], { c: [32500, 0], t: [100000, 100000] });
// A repeat on the same date replaces the point.
groupsFail.clear(); refresh(); stepHistory_(() => false);
assert.deepEqual(file('me4').dates, ['2026-12-27', '2026-12-30']); assert.deepEqual(file('me4').cards['me4-12'].t, [50, 50]);
// An unavailable or unreadable file, or a refused write: the stored file is intact, the set is retried.
const before = store.get('me4'); now += 3 * DAY; refresh();
fileStatus = 500; stepHistory_(() => false); assert.deepEqual(job_('history').queue.sort(), ['base1', 'me4']); assert.equal(store.get('me4'), before);
fileStatus = null; store.set('me4', '{broken'); stepHistory_(() => false); assert.deepEqual(job_('history').queue, ['me4']);
store.set('me4', before); putStatus = 429; stepHistory_(() => false); assert.deepEqual(job_('history').queue, ['me4']);
putStatus = 200; stepHistory_(() => true); assert.deepEqual(job_('history').queue, ['me4'], 'no time left'); stepHistory_(() => false);
assert.deepEqual(file('me4').dates, ['2026-12-27', '2026-12-30', '2027-01-02']); assert.deepEqual(job_('history').queue, []);
// A price guide that stopped updating gives no Cardmarket point.
now += 3 * DAY; guideAge = 20; refresh(); stepHistory_(() => false); assert.equal(file('me4').cards['me4-12'].c.at(-1), 0); assert.equal(file('me4').cards['me4-12'].t.at(-1), 50);
// Three months: older points are dropped, together with cards that only had old prices.
const old = { set: 's', dates: ['2026-09-25', '2026-09-26', '2026-12-24'], cards: { a: { c: [1, 2, 3] }, gone: { c: [1, 0, 0] } } };
assert.deepEqual(mergeHistory_(old, 's', '2026-12-27', { a: { c: 4 }, b: { t: 5 } }),
  { set: 's', dates: ['2026-09-26', '2026-12-24', '2026-12-27'], cards: { a: { c: [2, 3, 4] }, b: { t: [0, 0, 5] } } });
// The size of the largest set with all points stays far below the Worker limit (2 MB).
let big = null;
for (let i = 0; i < 32; i++) big = mergeHistory_(big, 'big', utcDate_(now + i * 3 * DAY), Object.fromEntries(Array.from({ length: 320 }, (_, k) => ['big-' + k, { c: 123456, r: 123456, t: 123456, u: 123456 }])));
assert.equal(big.dates.length, 31); assert.ok(JSON.stringify(big).length < 500000, String(JSON.stringify(big).length));

assert.equal(backups, 1, 'the catalog is copied once, before the first refresh');

// ---------- pokemontcg.io only for cards without a product ----------
ensureSheet_('Prices'); let requested = [];
fetchAllJson_ = urls => { requested.push(...urls); return urls.map(() => ({ data: [{ id: 'odd-1', cardmarket: { prices: { trendPrice: 4 } } }, { id: 'me4-12', cardmarket: { prices: { trendPrice: 99 } } }], totalCount: 2 })); };
startJob_('prices'); stepPrices_(() => false);
assert.equal(requested.length, 1); assert.match(requested[0], /set\.id%3Aodd/); assert.equal(val('odd-1', 'cm_trend'), 4); assert.equal(val('me4-12', 'cm_trend'), 1.23);

// ---------- The old API actions only queue the work ----------
withJobLock_ = fn => fn(); status_ = () => 'jobs';
P.JOB_market = P.JOB_priceIds = JSON.stringify({ queue: [] });
startPriceJob_('market'); startPriceJob_('priceIds'); assert.ok(jobPending_('market') && jobPending_('priceIds'));
console.log('PASS: product ids (identity, retries, daily limit), refresh from the exports, shared product, waiting set, old prices kept; history — fresh values only, three months, same date, failures, size');
'''
subprocess.run(['node'], input=source + '\n' + tests, text=True, check=True)
