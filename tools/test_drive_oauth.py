"""Google OAuth and personal spreadsheet sync on fake APIs."""

import pathlib
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
TEST = r"""
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const { default: worker, DriveAccount } = await import(process.argv[2]);
const origin = 'https://pokedex.local';
const customOrigin = 'https://cards.example';
const objects = new Map(), files = new Map();
const scope = 'https://www.googleapis.com/auth/drive.file';
let cardsReads = 0, metaReads = 0, writes = 0, creates = 0, lostAnswer = false, tokenExchanges = 0;
const routes = new Map();
const env = {
  IMG: { put: (key,value) => routes.set(key,value), delete: async keys => [].concat(keys).forEach(key => routes.delete(key)), get: key =>
    routes.has(key) ? {json: () => JSON.parse(routes.get(key))} : null },
  GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret',
  GOOGLE_REDIRECT_URI: origin + '/api/drive/callback',
  GOOGLE_ADDITIONAL_REDIRECT_URI: customOrigin + '/api/drive/callback',
  GOOGLE_REDIRECT_URIS: 'https://poke.example/api/drive/callback  https://other.example/api/drive/callback',
  DRIVE_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'),
  DRIVE_ACCOUNTS: {
    idFromName: name => name,
    idFromString: id => String(Number(id)),
    get(id) {
      if (!objects.has(id)) {
        const values = new Map();
        const db = new DatabaseSync(':memory:');
        const storage = {
          sql: { exec(query, ...args) {
            const rows = db.prepare(query).all(...args);
            return { toArray: () => rows };
          } },
          get: key => values.get(key), put: (key, value) => values.set(key, value),
          delete: keys => [].concat(keys).forEach(key => values.delete(key)),
        };
        objects.set(id, { instance: new DriveAccount({ id: id.padStart(64, '0'), storage }, env), values });
      }
      return {fetch: (url, opts) => objects.get(id).instance.fetch(new Request(url, opts))};
    },
  },
};

const rowValues = entry => entry.values.map(cell => Object.values(cell.userEnteredValue || {})[0] ?? '');
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  const {headers, method, body} = options;
  if (url.pathname === '/revoke') return Response.json({});
  if (url.hostname === 'challenges.cloudflare.com') {
    assert.equal(body.get('secret'), 'turnstile-secret');
    return Response.json({success: body.get('response') === 'human'});
  }
  if (url.hostname === 'oauth2.googleapis.com') {
    assert.equal(body.get('client_secret'), 'test-secret');
    let subject;
    if (body.get('grant_type') === 'authorization_code') {
      tokenExchanges++;
      assert.match(body.get('code_verifier'), /^[A-Za-z0-9_-]{43}$/);
      subject = body.get('code');
    } else subject = body.get('refresh_token').split(':')[1];
    return Response.json({access_token: 'access:' + subject, refresh_token: 'refresh:' + subject,
      expires_in: 3600, scope: 'openid email ' + scope});
  }
  const subject = headers.authorization.split(':')[1];
  if (url.hostname === 'openidconnect.googleapis.com') {
    return Response.json({sub: subject, email: subject + '@test.invalid', email_verified: true});
  }
  if (url.hostname === 'www.googleapis.com') {
    if (method === 'GET') return Response.json({files: files.has(subject) ? [{id: 'file-' + subject}] : []});
    const metadata = JSON.parse(body);
    assert.equal(metadata.mimeType, 'application/vnd.google-apps.spreadsheet');
    assert.equal(metadata.appProperties.pokedex, 'pokedex-collection-v1');
    assert.equal(files.has(subject), false, 'duplicate Drive file');
    files.set(subject, new Map([[0, {title:'Sheet1', rows:[]}]]));
    creates++;
    return Response.json({id: 'file-' + subject});
  }
  assert.equal(url.hostname, 'sheets.googleapis.com');
  assert.ok(url.pathname.startsWith('/v4/spreadsheets/file-' + subject), 'used another account’s sheet');
  const sheets = files.get(subject);
  if (url.pathname.endsWith('/values/Cards')) cardsReads++;
  if (url.pathname.endsWith('/values/Cards')) return Response.json({
    values: [...sheets.values()].find(sheet => sheet.title === 'Cards').rows,
  });
  if (url.pathname.endsWith('/values:batchGet') && url.searchParams.getAll('ranges').some(name =>
    ![...sheets.values()].some(sheet => sheet.title === name.slice(1,-1)))) return new Response('{}', {status: 400});
  if (url.pathname.endsWith('/values:batchGet')) return Response.json({
    valueRanges: url.searchParams.getAll('ranges').map(name => ({
      values: [...sheets.values()].find(sheet => sheet.title === name.slice(1,-1)).rows,
    })),
  });
  if (method === 'GET') metaReads++;
  if (method === 'GET') return Response.json({sheets: [...sheets].map(([sheetId, sheet]) =>
    ({properties: {sheetId, title: sheet.title}}))});
  for (const request of JSON.parse(body).requests) {
    if (request.addSheet) {
      const {sheetId, title} = request.addSheet.properties;
      sheets.set(sheetId, {title, rows: []});
    } else if (request.updateSheetProperties) {
      const {sheetId, title} = request.updateSheetProperties.properties;
      sheets.get(sheetId).title = title;
    } else if (request.appendCells) {
      const {sheetId, rows} = request.appendCells;
      sheets.get(sheetId).rows.push(...rows.map(rowValues));
      writes += rows.length;
    } else {
      const {start, rows} = request.updateCells;
      rows.forEach((entry, i) => { sheets.get(start.sheetId).rows[start.rowIndex + i] = rowValues(entry); });
    }
  }
  if (lostAnswer && writes) { lostAnswer = false; throw Error('connection lost after write'); }
  return Response.json({});
};

const request = (route, {method = 'GET', cookie, account, file, body, site, host = origin, config = env} = {}) => {
  const headers = {};
  if (method === 'POST') headers.origin = site || host;
  if (account) headers['x-pokedex-account'] = account;
  if (file) headers['x-pokedex-file'] = file;
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return worker.fetch(new Request(host + '/api/drive/' + route, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), config);
};
const cookieFrom = (response, name) => response.headers.getSetCookie().find(v => v.startsWith(name + '='))?.split(';')[0];

async function login(account) {
  const start = await request('start', {method: 'POST'});
  const stateCookie = cookieFrom(start, '__Host-pokedex-flow');
  assert.ok(stateCookie);
  assert.match(start.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  const oauth = new URL((await start.json()).url);
  const state = oauth.searchParams.get('state');
  assert.equal(oauth.searchParams.get('access_type'), 'offline');
  assert.equal(oauth.searchParams.get('scope'), 'openid email ' + scope);
  const wrong = await request('callback?code=' + account + '&state=wrong', {cookie: stateCookie});
  assert.equal(wrong.headers.get('location'), '/?drive=failed');
  const finish = await request('callback?code=' + account + '&state=' + state, {cookie: stateCookie});
  assert.equal(finish.headers.get('location'), '/?drive=ready');
  assert.ok(!JSON.stringify(objects.get(account).values.get('profile')).includes('refresh:' + account), 'stored plaintext token');
  return cookieFrom(finish, '__Host-pokedex-drive');
}

assert.deepEqual(await (await request('session', {config: {}})).json(), {enabled: false});
assert.equal((await request('start', {method:'POST', site:'https://other.invalid'})).status, 403);
assert.equal((await request('sync', {method:'POST', account:'111', body:{}})).status, 401);
const owner = await login('111');
assert.equal(tokenExchanges, 1, 'accepted forged OAuth state');
const customStart = await request('start', {method:'POST', host:customOrigin});
const customCookie = cookieFrom(customStart, '__Host-pokedex-flow');
const customAuth = new URL((await customStart.json()).url);
assert.equal(customAuth.searchParams.get('redirect_uri'), env.GOOGLE_ADDITIONAL_REDIRECT_URI);
const customRoute = 'callback?code=111&state=' + customAuth.searchParams.get('state');
assert.equal((await request(customRoute, {cookie:customCookie})).headers.get('location'), '/?drive=failed');
assert.equal((await request(customRoute, {cookie:customCookie, host:customOrigin})).headers.get('location'), '/?drive=ready');
// The public launch address: sign-in with its own redirect URI and its own cookie; a session does not carry between addresses.
const pokeOrigin = 'https://poke.example';
const pokeStart = await request('start', {method:'POST', host:pokeOrigin});
const pokeAuth = new URL((await pokeStart.json()).url);
assert.equal(pokeAuth.searchParams.get('redirect_uri'), pokeOrigin + '/api/drive/callback');
const pokeRoute = 'callback?code=111&state=' + pokeAuth.searchParams.get('state');
const pokeFinish = await request(pokeRoute, {cookie:cookieFrom(pokeStart, '__Host-pokedex-flow'), host:pokeOrigin});
assert.equal(pokeFinish.headers.get('location'), '/?drive=ready');
assert.equal((await request(pokeRoute, {cookie:cookieFrom(pokeStart, '__Host-pokedex-flow'), host:customOrigin})).headers.get('location'), '/?drive=failed');
assert.equal((await request('session', {host:'https://unknown.example'})).status, 200);
assert.deepEqual(await (await request('session', {host:'https://unknown.example'})).json(), {enabled:false});
const other = await login('222');
assert.equal(creates, 0, 'file created before explicit consent to attach');
const card = {uid:'uid1', card_id:'test-1', number:'001', qty:2, note:'=should remain text', updated_at:1000};
const sync = (cookie, account, body, file) => request('sync', {method:'POST', cookie, account, body, file});
assert.equal((await sync(other,'111',{cards:[card]})).status, 409);
assert.equal(creates, 0);
lostAnswer = true;
assert.equal((await sync(owner,'111',{cards:[card]})).status, 502);
const result = await (await sync(owner,'111',{cards:[card]})).json();
assert.equal(writes, 1, 'retry appended a duplicate row');
assert.equal(result.rows.cards[0].number, '001');
assert.equal(result.rows.cards[0].note, '=should remain text');
assert.equal(result.rows.cards[0].qty, 2);
const stale = await (await sync(owner,'111',{cards:[{...card,qty:9,updated_at:999}]})).json();
assert.equal(stale.rows.cards[0].qty, 2, 'old edit won');
assert.equal((await sync(owner,'111',{},'wrong-file')).status, 409);
const secondDevice = await login('111');
assert.equal((await (await sync(secondDevice,'111',{})).json()).spreadsheetId, result.spreadsheetId);
// Sheets' sheetIds are remembered: a sync without edits is one Sheets read; a sheet deleted by hand is recreated.
{
  const before = metaReads;
  await sync(owner,'111',{}); await sync(owner,'111',{});
  assert.equal(metaReads, before, 'sheet metadata re-read on every sync');
  const ownerSheets = files.get('111');
  const [wishlistId] = [...ownerSheets].find(([, sheet]) => sheet.title === 'Wishlist');
  ownerSheets.delete(wishlistId);
  const healed = await sync(owner,'111',{});
  assert.equal(healed.status, 200);
  assert.equal(metaReads, before + 1, 'stale sheet ids refreshed once');
  assert.ok([...ownerSheets.values()].some(sheet => sheet.title === 'Wishlist'), 'deleted sheet recreated');
  // A partial log: only rows after activitySince and the confirmation of sent ones.
  const event = {id:'ev1', group_id:'g1', occurred_at:1, device_id:'dev', category:'sync', action:'complete', details:{}};
  const full = await (await sync(owner,'111',{activity:[event]})).json();
  assert.equal(full.activityPartial, undefined);
  const received = full.rows.activity.find(row => row.id === 'ev1').received_at;
  const tail = await (await sync(owner,'111',{activitySince: received + 3_600_000})).json();
  assert.equal(tail.activityPartial, true);
  assert.deepEqual(tail.rows.activity, []);
  const acked = await (await sync(owner,'111',{activitySince: received + 3_600_000, activity:[{...event, id:'ev2'}]})).json();
  assert.deepEqual(acked.rows.activity.map(row => row.id), ['ev2'], 'sent rows acknowledged, old rows omitted');
  const overlap = await (await sync(owner,'111',{activitySince: received + 1000})).json();
  assert.ok(overlap.rows.activity.some(row => row.id === 'ev1'), '10-minute overlap against clock drift');
}
const empty = await (await sync(other,'222',{})).json();
assert.deepEqual(empty.rows.cards, []);
assert.equal(creates, 2);
const manage = (body, cookie = owner) => request('shares', {method:'POST', cookie, account:'111', file:result.spreadsheetId, body});
assert.equal((await manage({op:'list'}, other)).status, 409);
const entire = await (await manage({op:'create', name:'All', ids:null})).json();
const subset = await (await manage({op:'create', name:'Trades', ids:[card.uid]})).json();
assert.equal((await (await manage({op:'list'})).json()).links.length, 2);
const shorten = async link => (await (await manage({op:'short',id:link.id})).json()).code;
const short = await shorten(subset);
assert.match(short, /^[A-Za-z0-9_-]{22}$/);
assert.equal(await shorten(subset), short);
assert.equal((await manage({op:'short',id:subset.id}, other)).status,409);
const resolve = code => worker.fetch(new Request(origin + '/api/shared/resolve', {
  method:'POST', headers:{'x-share-code':code},
}), env);
assert.equal((await resolve('Z'.repeat(22))).status,404);
const read = link => worker.fetch(new Request(origin + '/api/shared/' + link.accountId + '/' + link.id), env);
await sync(owner, '111', {cards:[{...card, uid:'second'}, {...card, qty:3, updated_at:1200}]});
assert.equal((await (await read(entire)).json()).cards.length, 2);
const viewed = await (await read(subset)).json();
assert.equal(viewed.cards.length, 1);
assert.deepEqual(await (await resolve(short)).json(), viewed);
assert.deepEqual(Object.keys(viewed.cards[0]).sort(), ['card_id','image','name','number','qty','set_name','variant']);
assert.equal(viewed.cards[0].qty, 3);
assert.equal(cardsReads, 2, 'short link and repeated views reuse the 5-minute snapshot instead of Sheets');
await read(subset);
assert.equal(cardsReads, 2);
// A trade wishlist: anonymous sending through a long and a short link, a composition check, the owner's inbox.
const sendTrade = (link, trade, code) => worker.fetch(new Request(origin + (code ? '/api/shared/resolve/trade' : '/api/shared/' + link.accountId + '/' + link.id + '/trade'), {
  method:'POST', headers: code ? {'x-share-code':code} : {}, body: JSON.stringify(trade),
}), env);
const wanted = {card_id:viewed.cards[0].card_id, name:'forged', set_name:'x', number:'1', variant:viewed.cards[0].variant, qty:2};
const goodTrade = {from_name:' Ash ', contact:'@ash_k', comment:'=HYPERLINK("x")', items:[wanted]};
assert.equal((await sendTrade(subset, {...goodTrade, from_name:' '})).status, 400);
assert.equal((await sendTrade(subset, {...goodTrade, items:[{...wanted, qty:4}]})).status, 409, 'more copies than shared');
assert.equal((await sendTrade(subset, {...goodTrade, items:[{...wanted, card_id:'not-shared'}]})).status, 409);
assert.equal((await worker.fetch(new Request(origin + '/api/shared/' + subset.accountId + '/' + subset.id + '/trade', {method:'POST', body:'['}), env)).status, 400);
const sentTrade = await (await sendTrade(subset, goodTrade)).json();
assert.ok(sentTrade.ok && sentTrade.id);
assert.ok((await (await sendTrade(subset, {...goodTrade, from_name:'Misty', items:[{...wanted, qty:1}]}, short)).json()).ok);
assert.equal((await manage({op:'trades'}, other)).status, 409, 'another account read trades');
let inbox = (await (await manage({op:'trades'})).json()).trades;
assert.equal(inbox.length, 2);
const ash = inbox.find(trade => trade.from_name === 'Ash');
assert.equal(ash.share_name, 'Trades');
assert.equal(ash.status, 'new');
assert.equal(ash.comment, '=HYPERLINK("x")');
assert.deepEqual(ash.items, [{card_id:viewed.cards[0].card_id, name:viewed.cards[0].name, set_name:viewed.cards[0].set_name,
  number:viewed.cards[0].number, variant:viewed.cards[0].variant, image:viewed.cards[0].image, qty:2}], 'stored server snapshot, not client fields');
await manage({op:'tradeStatus', id:ash.id, status:'done'});
await manage({op:'tradeDelete', id:inbox.find(trade => trade.from_name === 'Misty').id});
inbox = (await (await manage({op:'trades'})).json()).trades;
assert.deepEqual(inbox.map(trade => [trade.from_name, trade.status]), [['Ash','done']]);
for (let i = 0; i < 19; i++) await sendTrade(subset, {...goodTrade, items:[{...wanted, qty:1}]});
assert.equal((await sendTrade(subset, goodTrade)).status, 429, 'hourly limit per link');
assert.equal((await sendTrade(entire, {...goodTrade, items:[{...wanted, qty:1}]})).status, 200, 'limit is per link');
// The edge cache, per-IP rate limiting and Turnstile.
{
  const edge = new Map(), hits = {};
  globalThis.caches = {default: {match: async key => edge.get(key.url)?.clone(), put: async (key, response) => { edge.set(key.url, response); }}};
  const limiter = max => ({limit: async ({key}) => ({success: (hits[max + key] = (hits[max + key] || 0) + 1) <= max})});
  const guarded = {...env, SHARED_LIMIT: limiter(3), TRADE_LIMIT: limiter(2), TURNSTILE_SECRET: 'turnstile-secret', TURNSTILE_SITE_KEY: 'site-key'};
  const ip = address => ({'cf-connecting-ip': address});
  const view = address => worker.fetch(new Request(origin + '/api/shared/' + entire.accountId + '/' + entire.id, {headers: ip(address)}), guarded, {waitUntil(){}});
  const before = cardsReads;
  await sync(owner, '111', {cards:[{...card, qty:4, updated_at:1300}]});
  const first = await view('1.1.1.1');
  assert.equal(first.status, 200);
  assert.equal(cardsReads, before + 1, 'card edit dropped the snapshot');
  const second = await view('1.1.1.1');
  assert.equal(second.headers.get('x-shared-cache'), 'hit');
  assert.equal(second.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await second.json(), await first.json());
  assert.equal((await view('1.1.1.1')).status, 200);
  assert.equal((await view('1.1.1.1')).status, 429, 'per-IP view limit');
  assert.equal((await view('2.2.2.2')).status, 200, 'other IP not limited');
  const missing = await worker.fetch(new Request(origin + '/api/shared/resolve', {method:'POST', headers:{'x-share-code':'Q'.repeat(22), ...ip('3.3.3.3')}}), guarded, {waitUntil(){}});
  assert.equal(missing.status, 404);
  assert.ok(edge.has('https://shared.internal/' + 'Q'.repeat(22)), '404 cached against code guessing floods');
  const tradeAs = (address, token) => worker.fetch(new Request(origin + '/api/shared/' + entire.accountId + '/' + entire.id + '/trade', {
    method:'POST', headers: {...ip(address), ...(token ? {'x-turnstile': token} : {})}, body: JSON.stringify({...goodTrade, items:[{...wanted, qty:1}]})}), guarded, {waitUntil(){}});
  assert.equal((await tradeAs('4.4.4.4')).status, 403, 'Turnstile token required once configured');
  assert.equal((await (await tradeAs('5.5.5.5', 'robot')).json()).error, 'captcha');
  assert.equal((await tradeAs('5.5.5.5', 'human')).status, 200);
  assert.equal((await tradeAs('5.5.5.5', 'human')).status, 429, 'per-IP trade limit');
  assert.deepEqual(await (await worker.fetch(new Request(origin + '/api/config'), guarded)).json(), {turnstile: 'site-key'});
  assert.deepEqual(await (await worker.fetch(new Request(origin + '/api/config'), env)).json(), {turnstile: null});
  delete globalThis.caches;
}
assert.ok(routes.has('share-routes/' + short));
// At most 50 unprocessed per link, even over several hours; processed ones do not count.
const realNow = Date.now;
let shift = 0;
Date.now = () => realNow() + shift;
const one = {...goodTrade, items:[{...wanted, qty:1}]};
shift = 2 * 3600e3;
for (let i = 0; i < 20; i++) assert.equal((await sendTrade(subset, one)).status, 200);
shift = 4 * 3600e3;
for (let i = 0; i < 11; i++) assert.equal((await sendTrade(subset, one)).status, 200);
assert.equal((await sendTrade(subset, one)).status, 429, '50 pending per link');
const pendingTrade = (await (await manage({op:'trades'})).json()).trades.find(trade => trade.status === 'new');
await manage({op:'tradeStatus', id:pendingTrade.id, status:'done'});
assert.equal((await sendTrade(subset, one)).status, 200, 'done is not pending');
Date.now = realNow;
await manage({op:'revoke',id:subset.id});
assert.ok(!routes.has('share-routes/' + short), 'revoked short-code route removed from R2');
assert.equal((await read(subset)).status, 404);
assert.equal((await resolve(short)).status,404);
assert.equal((await sendTrade(subset, goodTrade)).status, 404, 'trade on revoked link');
assert.equal((await read(entire)).status, 200);
const entireShort = await shorten(entire);
assert.ok(routes.has('share-routes/' + entireShort));
const loggedOut = await request('logout', {method:'POST', cookie: owner});
assert.equal(loggedOut.status, 200);
assert.equal((await sync(owner,'111',{})).status, 401);
assert.equal((await sync(secondDevice,'111',{})).status, 200);
assert.equal((await request('disconnect', {method:'POST', cookie: secondDevice})).status, 200);
assert.deepEqual([...objects.get('111').values.keys()], []);
assert.ok(!routes.has('share-routes/' + entireShort), 'disconnect removed all short-code routes');
assert.equal((await sync(secondDevice,'111',{})).status, 401);
const reconnected = await login('111');
assert.equal((await (await sync(reconnected,'111',{},result.spreadsheetId)).json()).spreadsheetId, result.spreadsheetId);
assert.equal(creates, 2);
assert.equal((await read(entire)).status, 404);
// Short link routes are in the private ROUTES bucket; old ones from the image bucket are moved on read and by Cron.
{
  const L = 'share-routes/' + 'L'.repeat(22), M = 'share-routes/' + 'M'.repeat(22);
  const legacy = new Map([[L, JSON.stringify({account:'1', id:'x'})], [M, JSON.stringify({account:'1', id:'y'})], ['images.pokemontcg.io/a.png', 'img']]);
  const hidden = new Map();
  const bucket = map => ({
    get: async key => map.has(key) ? {text: async () => map.get(key), json: async () => JSON.parse(map.get(key))} : null,
    put: async (key, value) => { map.set(key, value); }, delete: async keys => [].concat(keys).forEach(key => map.delete(key)),
    list: async ({prefix, limit}) => ({objects: [...map.keys()].filter(key => key.startsWith(prefix)).slice(0, limit).map(key => ({key}))}),
  });
  let asked;
  const routed = {...env, IMG: bucket(legacy), ROUTES: bucket(hidden), DRIVE_ACCOUNTS: {idFromString: id => id,
    get: () => ({fetch: async (url, options) => { asked = JSON.parse(options.body); return Response.json({ok: true, name: 'n', cards: []}); }})}};
  const opened = await worker.fetch(new Request(origin + '/api/shared/resolve', {method:'POST', headers:{'x-share-code':'L'.repeat(22)}}), routed);
  assert.equal(opened.status, 200);
  assert.equal(asked.id, 'x');
  assert.ok(hidden.has(L) && !legacy.has(L), 'legacy route moved on read');
  const { migrateRoutes } = await import(process.argv[2]);
  assert.equal(await migrateRoutes(routed), 1);
  assert.ok(hidden.has(M) && ![...legacy.keys()].some(key => key.startsWith('share-routes/')), 'cron moved the rest');
  assert.ok(legacy.has('images.pokemontcg.io/a.png'), 'images untouched');
  console.log('PASS: short-code routes in the private bucket, legacy routes moved on read and by cron');
}
console.log('PASS: independent live read-only shares and revocation');
console.log('PASS: share snapshot (5 min, dropped on card edits), edge cache, per-IP limits, Turnstile, routes removed on revoke/disconnect');
console.log('PASS: trade wishlists: anonymous submit, validation against the share, owner inbox, status, delete, rate limit');
console.log('PASS: sheet ids remembered (one Sheets read per idle sync), deleted sheet healed, activity tail with acks');
console.log('PASS: several redirect URIs (poke.zifter.dev alongside cards.zifter.dev)');
console.log('PASS: OAuth state/PKCE, encrypted token, separate accounts, retry, same personal file, logout');
"""

with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / "probe.mjs"
    probe.write_text(TEST)
    subprocess.run(["node", str(probe), str(ROOT / "worker/index.js")], check=True)
