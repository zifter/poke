import { generateWithFallback } from './gemini-retry.js';
import { t, tIn } from './i18n.js';
import { validHistory } from './price-history.js';
// Network: sync with the Google Sheet and photo recognition via Gemini.

import { S, idb, getMeta, setMeta, compareMeta, bindDriveProfile, completeDriveImport, setCatalog, setSets, setPacks, setBinders, setCards, setWishlist, setIncoming, mergeRemote, recordActivity, collectionChanges } from './core.js';

import { DEFAULT_SYNC_URL } from './sync-url.js';
export { DEFAULT_SYNC_URL };
import { sharedSettings, DEFAULT_MODEL } from './shared-settings.js';
export { DEFAULT_MODEL };
const shared = sharedSettings({ get: getMeta, set: setMeta, compare: compareMeta, api });
export const stageSharedSettings = value => shared.stage(value);
const OVERLAP_MS = 5 * 60 * 1000; // a margin for a race between reading the sheet and serverTime

export async function settings() {
  return {
    url: await getMeta('syncUrl', DEFAULT_SYNC_URL),
    token: await getMeta('token', ''),
    drive: await getMeta('driveProfile'),
    ...await shared.values(),
  };
}

async function api(action, body = {}, connection = null) {
  const { url: configuredUrl, token } = connection || await settings();
  const url = configuredUrl || DEFAULT_SYNC_URL;
  if (!token) throw new Error(t('net.noToken'));
  // text/plain — a "simple" request without a preflight: Apps Script does not answer OPTIONS
  const resp = await fetch(url, {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...body, action, token }),
  });
  if (!resp.ok) throw new Error(t('net.httpStatus', { status: resp.status }));
  const data = await resp.json();
  if (!data.ok) throw new Error(data.error || t('net.sheetError'));
  return data;
}

let syncing = null;

/** push local edits → pull spreadsheet changes. Safe to call any number of times. */
export async function sync(afterEdit = false, manual = false) {
  const drive = await getMeta('driveProfile');
  const mode = drive ? 'drive' : await getMeta('token', '') ? 'legacy' : 'guest';
  if (syncing && syncing.mode !== mode) {
    await syncing.promise.catch(() => {});
    return sync(afterEdit, manual);
  }
  if (afterEdit && syncing) {
    const retryPending = () => [S.cards, S.wishlist, S.binders, S.incoming].some(rows => rows.some(r => r.dirty)) ? sync() : null;
    return syncing.promise.then(retryPending, retryPending);
  }
  if (!syncing) {
    const request = drive ? syncDrive(drive, manual) : mode === 'legacy' ? doSync() : syncGuest(manual);
    syncing = { mode, promise: request.finally(() => { syncing = null; }) };
  }
  return syncing.promise;
}

const DRIVE_STORES = ['cards', 'wishlist', 'binders', 'incoming', 'activity'];
const DRIVE_ERRORS = {
  reconnect: 'drive.reconnect', 'wrong-account': 'drive.wrongAccount', 'sheet-access': 'drive.sheetAccess',
  'sheet-layout': 'drive.sheetLayout', 'sheet-ambiguous': 'drive.sheetAmbiguous', 'sheet-pending': 'drive.sheetPending',
  'bad-row': 'drive.badRow', 'too-large': 'drive.tooLarge', 'share-limit': 'drive.shareLimit',
};

async function driveRequest(action, options = {}, timeout = 90000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch('./api/drive/' + action, { ...options, signal: controller.signal, cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw Error(t(DRIVE_ERRORS[data.error] || 'drive.unavailable'));
    return data;
  } finally { clearTimeout(timer); }
}

export async function driveSession(timeout = 4000) {
  if (!navigator.onLine) return null;
  try { return await driveRequest('session', {}, timeout); }
  catch { return null; }
}

export async function startDrive() {
  const { url } = await driveRequest('start', { method: 'POST' }, 10000);
  if (new URL(url).origin !== 'https://accounts.google.com') throw Error(t('drive.unavailable'));
  location.assign(url);
}

export async function attachDrive(account) {
  const session = await driveSession();
  if (session?.account !== account) throw Error(t('drive.wrongAccount'));
  const current = await getMeta('driveProfile');
  if (current?.account && current.account !== account) throw Error(t('drive.wrongAccount'));
  if (!current && await getMeta('token', '')) {
    // Take everything from the old spreadsheet before switching, including the log and other devices' edits.
    if (syncing) await syncing.promise.catch(() => {});
    await setMeta('fullCollectionPull', true);
    await setMeta('activityCursor', 0);
    await sync();
  }
  if (!await bindDriveProfile(account)) throw Error(t('drive.wrongAccount'));
}

/** Right after the Google sign-in redirect: a device without its own collection (a new phone, or the move from
 *  cards.zifter.dev, which leaves the Drive binding behind) connects the signed-in account at once, so the user
 *  does not have to find "Connect collection" in Settings. A device with its own rows or another binding keeps that
 *  explicit choice. Returns true when the account was connected. */
export async function connectAfterSignIn() {
  if (await getMeta('driveProfile') || await getMeta('token', '')) return false;
  const rows = await Promise.all(['cards', 'wishlist', 'binders', 'incoming'].map(store => idb.all(store)));
  if (rows.some(list => list.length)) return false;
  const session = await driveSession(15000);
  if (!session?.account) return false;
  await attachDrive(session.account);
  return true;
}

export const signOutDrive = () => driveRequest('logout', { method: 'POST' }, 10000);
export const disconnectDrive = () => driveRequest('disconnect', { method: 'POST' }, 20000);

function driveBatches(rows) {
  const batches = [];
  const encoder = new TextEncoder();
  let batch = {}, count = 0, size = 0;
  for (const [i, store] of DRIVE_STORES.entries()) {
    for (const row of rows[i]) {
      const { dirty: _dirty, ...data } = row;
      const length = encoder.encode(JSON.stringify(data)).length + 1;
      if (count && (count >= 250 || size + length > 1_500_000)) {
        batches.push(batch);
        batch = {}; count = 0; size = 0;
      }
      (batch[store] ||= []).push(data);
      count++; size += length;
    }
  }
  if (count || !batches.length) batches.push(batch);
  return batches;
}

// The Sheets API quota is shared by all users: automatic sync without edits (start, "network is back")
// at most once per DRIVE_IDLE_MS. The button and edits — always.
export const DRIVE_IDLE_MS = 5 * 60 * 1000;

async function syncDrive(profile, manual) {
  if (!navigator.onLine) throw Error(t('net.offline'));
  const status = detail => window.dispatchEvent(new CustomEvent('sync-status', { detail }));
  const copies = await Promise.all(DRIVE_STORES.map(store => idb.all(store)));
  const sent = copies.map(rows => profile.importing ? rows : rows.filter(row => row.dirty));
  if (!manual && !profile.importing && !sent.some(rows => rows.length) &&
      Date.now() - await getMeta('driveSyncAt', 0) < DRIVE_IDLE_MS) {
    await syncGuest(false).catch(() => {});
    return;
  }
  status(t('sync.drive'));
  // The log — only new rows (a server without support returns everything, which is also correct).
  const activitySince = profile.importing ? 0 : await getMeta('driveActivitySince', 0);
  let result;
  for (const changes of driveBatches(sent)) {
    if (activitySince) changes.activitySince = activitySince;
    const headers = { 'content-type': 'application/json', 'x-pokedex-account': profile.account };
    const file = result?.spreadsheetId || profile.spreadsheetId;
    if (file) headers['x-pokedex-file'] = file;
    result = await driveRequest('sync', {
      method: 'POST', headers,
      body: JSON.stringify(changes),
    });
    if (!result.spreadsheetId || (file && result.spreadsheetId !== file) ||
        !DRIVE_STORES.every(store => Array.isArray(result.rows?.[store]))) throw Error(t('drive.unavailable'));
  }
  const setters = [setCards, setWishlist, setBinders, setIncoming];
  for (const [i, store] of DRIVE_STORES.entries()) {
    const byId = new Map(result.rows[store].map(row => [store === 'activity' ? row.id : row.uid, row]));
    if (sent[i].some(row => {
      const ack = byId.get(store === 'activity' ? row.id : row.uid);
      return !ack || (store !== 'activity' && Number(ack.updated_at) < row.updated_at);
    })) throw Error(t('drive.unavailable'));
  }
  for (const [i, store] of DRIVE_STORES.entries()) {
    const rows = result.rows[store];
    if (store === 'activity') {
      await idb.putMany(store, rows.map(row => ({ ...row, dirty: 0 })));
      S.activity = await idb.all(store);
      window.dispatchEvent(new Event('activity-changed'));
    } else {
      await idb.updateMany(store, local => mergeRemote(local, rows));
      setters[i](await idb.all(store));
    }
  }
  const newest = result.rows.activity.reduce((max, row) => Math.max(max, Number(row.received_at) || 0), activitySince);
  await setMeta('driveActivitySince', newest);
  await setMeta('driveSyncAt', Date.now());
  await completeDriveImport(profile.account, result.spreadsheetId);
  // The catalog loads independently of personal data.
  await syncGuest(manual).catch(() => {});
  status('');
}

async function flushActivity() {
  const pending = (await idb.all('activity')).filter(e=>e.dirty);
  for(let i=0;i<pending.length;i+=50) {
    const batch=pending.slice(i,i+50);
    const result=await api('activityPush',{events:batch});
    const ack=new Set(result.ids||[]);
    if(batch.some(e=>!ack.has(e.id)))throw Error(t('net.logNotAcked'));
    await idb.putMany('activity',batch.map(e=>({...e,dirty:0,received_at:result.serverTime})));
  }
  S.activity=await idb.all('activity');
}
async function pullActivity() {
  let cursor=await getMeta('activityCursor',0), more=true;
  while(more) {
    const result=await api('activityPull',{cursor});
    if(!Array.isArray(result.events)||!Number.isSafeInteger(result.cursor)||result.cursor<cursor)throw Error(t('net.logBadReply'));
    await idb.putMany('activity',result.events.map(e=>({...e,dirty:0})));
    if(result.more && result.cursor===cursor)throw Error(t('net.logCursor'));
    cursor=result.cursor;await setMeta('activityCursor',cursor);more=result.more;
  }
  S.activity=await idb.all('activity');
  window.dispatchEvent(new Event('activity-changed'));
}
async function doSync() {
  try { return await syncData(); }
  catch(error) {
    // We do not save the raw response: it may contain the request URL or a secret.
    // The reason goes to the Activity sheet in Russian, as before; the log translates it for display (tFromRu).
    await recordActivity('sync','error',{reason:tIn('ru',navigator.onLine?'sync.failKeep':'sync.offlineKeep')}).catch(()=>{});
    throw error;
  }
}
async function syncData() {
  if (!navigator.onLine) throw new Error(t('net.offline'));
  const status = (msg) => window.dispatchEvent(new CustomEvent('sync-status', { detail: msg }));

  status(t('sync.stSettings'));
  await shared.sync();

  let conflicts = 0, receivedChanges = [];
  const stores = ['cards', 'wishlist', 'binders', 'incoming'];
  const [dirty, dirtyWish, dirtyBinders, dirtyIncoming] = await Promise.all(stores.map(async store =>
    (await idb.all(store)).filter(row => row.dirty)));
  if (dirty.length || dirtyWish.length || dirtyBinders.length || dirtyIncoming.length) {
    status(t('sync.stPush', { n: dirty.length + dirtyWish.length + dirtyBinders.length + dirtyIncoming.length }));
    const rows = dirty.map(({ dirty: _d, ...r }) => r);
    const wishlist = dirtyWish.map(({ dirty: _d, ...r }) => r);
    const req = { rows, wishlist };
    if (dirtyBinders.length) req.binders = dirtyBinders.map(({ dirty: _d, ...r }) => r);
    if (dirtyIncoming.length) req.incoming = dirtyIncoming.map(({ dirty: _d, ...r }) => r);
    const pushed = await api('push', req);
    const batches = [dirty, dirtyWish, dirtyBinders, dirtyIncoming];
    const replies = [pushed, pushed.wishlist, pushed.binders, pushed.incoming];
    conflicts = replies.reduce((sum, reply) => sum + (reply?.conflicts || 0), 0);
    // The winning row may have been written before the current cursor. Remember a full pull even if the network drops.
    if (conflicts) await setMeta('fullCollectionPull', true);
    for (const [i, store] of stores.entries()) {
      if (!batches[i].length || !Number.isInteger(replies[i]?.accepted)) continue;
      const versions = new Map(batches[i].map(row => [row.uid, row.updated_at]));
      await idb.updateMany(store, local => local
        .filter(row => row.dirty && versions.has(row.uid) && versions.get(row.uid) === row.updated_at)
        .map(row => ({ ...row, dirty: 0 })));
    }
  }

  const since = await getMeta('since', 0);
  const catalogSince = await getMeta('catalogSince', 0);
  status(catalogSince ? t('sync.stPull') : t('sync.stFirst'));
  const fullPull = await getMeta('fullCollectionPull', false);
  const data = await api('pull', { since: fullPull ? 0 : since, catalogSince });

  await applyCatalog(data, catalogSince);

  const setters = [setCards, setWishlist, setBinders, setIncoming];
  for (const [i, store] of stores.entries()) {
    if (data[store]?.length) {
      await idb.updateMany(store, local => {
        const applied = mergeRemote(local, data[store]);
        if (store === 'cards' && since) receivedChanges = collectionChanges(local, applied);
        return applied;
      });
    }
    setters[i](await idb.all(store));
  }
  await setMeta('since', Math.max(0, data.serverTime - OVERLAP_MS));
  if (fullPull) await idb.del('meta', 'fullCollectionPull');
  await recordActivity('sync','complete',{sent:dirty.length,received:receivedChanges.length,conflicts,initial:!since,
    ...(receivedChanges.length?{changes:receivedChanges}:{})});
  await flushActivity();
  await pullActivity();
  await setMeta('lastSync', Date.now());
  await setMeta('jobs', data.jobs || null);
  status('');
  return data;
}

const GUEST_REFRESH_MS = 24 * 60 * 60 * 1000;

async function syncGuest(manual) {
  if (!navigator.onLine) throw Error(t('net.offline'));
  if (!manual && S.catalog.length && Date.now() - await getMeta('guestCatalogAt', 0) < GUEST_REFRESH_MS) return;
  window.dispatchEvent(new CustomEvent('sync-status', { detail: t('sync.stFirst') }));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  let data;
  try {
    const resp = await fetch('./api/catalog', { credentials: 'omit', signal: controller.signal });
    if (resp.ok) data = await resp.json();
  } catch {
    throw Error(t('net.catalogError'));
  } finally {
    clearTimeout(timer);
  }
  if (!data?.ok || !Array.isArray(data.catalog) || !data.catalog.length ||
      data.catalogCols?.[0] !== 'card_id' || !Array.isArray(data.sets) ||
      !Array.isArray(data.dex) || !Array.isArray(data.packs)) throw Error(t('net.catalogError'));
  await applyCatalog(data, null);
  await setMeta('guestCatalogAt', Date.now());
}

async function applyCatalog(data, catalogSince) {
  if (data.catalog.length) {
    const cols = data.catalogCols;
    const map = new Map(S.catalog.map(c => [c.id, c]));
    const objs = data.catalog.map(r => {
      const o = {};
      cols.forEach((c, i) => { o[c] = r[i]; });
      o.id = o.card_id;
      const previous = map.get(o.id);
      for (const key of ['dex_kind', 'trainer_character', 'illustrator', 'finishes']) {
        if (o[key] === undefined && previous?.[key] !== undefined) o[key] = previous[key];
      }
      return o;
    }).filter(o => catalogSince !== null || Number(o.updated_at) >= (Number(map.get(o.id)?.updated_at) || 0));
    await idb.putMany('catalog', objs);
    objs.forEach(o => map.set(o.id, o));
    setCatalog([...map.values()]);
    const maxUpd = objs.reduce((m, o) => Math.max(m, Number(o.updated_at) || 0), catalogSince);
    if (catalogSince !== null) await setMeta('catalogSince', maxUpd);
  }
  if (data.sets) { await setMeta('sets', data.sets); setSets(data.sets); }
  if (data.dex) { await setMeta('dex', data.dex); S.dex = data.dex; }
  // An old backend does not send packs — then the previous snapshot stays.
  if (Array.isArray(data.packs)) { await setMeta('packs', data.packs); setPacks(data.packs); }
  // Currency rates (ECB); an old backend does not send them — the previous snapshot stays.
  if (validFx(data.fx)) { await setMeta('fx', data.fx); window.dispatchEvent(new Event('fx-changed')); }
}

/** Rates from the catalog snapshot: { base: 'EUR', rates: { USD: 1.08, … }, dates, source }. */
export function validFx(fx) {
  return !!fx && typeof fx === 'object' && fx.base === 'EUR' && fx.rates && typeof fx.rates === 'object' &&
    Object.entries(fx.rates).every(([code, rate]) => /^[A-Z]{3}$/.test(code) && Number.isFinite(rate) && rate > 0);
}

const HISTORY_RETRY_MS = 24 * 60 * 60 * 1000, HISTORY_MISSING_MS = 6 * 60 * 60 * 1000, HISTORY_PAUSE_MS = 60 * 1000;
let historyFailedAt = 0; // an unavailable service is not asked again on every render

/**
 * The price history file of one set: from IndexedDB, refreshed from the Worker for everyone (no token). A new point appears every
 * three days, so a file whose last point is younger is not requested. Returns { data, offline }: data — null when there is none.
 */
export async function setHistory(setId, refresh = true) {
  const key = 'priceHistory:' + setId, now = Date.now();
  const saved = await getMeta(key, null);
  const data = saved?.data || null;
  const last = data ? Date.parse(data.dates[data.dates.length - 1]) : 0;
  const due = !saved || (data ? now - last > 3 * 864e5 && now - saved.at > HISTORY_RETRY_MS : now - saved.at > HISTORY_MISSING_MS);
  if (!refresh || !due) return { data, offline: false, due };
  if (!navigator.onLine || now - historyFailedAt < HISTORY_PAUSE_MS) return { data, offline: true, due };
  try {
    const resp = await fetch('./api/price-history/' + encodeURIComponent(setId), { credentials: 'omit', signal: AbortSignal.timeout(20000) });
    const next = resp.ok ? await resp.json() : null;
    if (resp.status !== 404 && !validHistory(next)) throw Error('history');
    await setMeta(key, { at: now, data: next });
    return { data: next, offline: false, due: false };
  } catch {
    if (navigator.onLine) historyFailedAt = now;
    return { data, offline: true, due };
  }
}

// ---------- Photo: Gemini, online only, without saving ----------

/** Downscales the photo to 1600px on the long side — the small number is still readable, the request is light. */
export async function shrink(file, maxSide = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise(ok => canvas.toBlob(ok, 'image/jpeg', 0.85));
}

const PROMPT = `You see a photo of one or more Pokémon TCG cards (English).
For EVERY card visible, read the bottom of the card:
- set_code: the 2-4 letter set abbreviation printed near the bottom-left (e.g. "PBL", "MEW", "SVI"); empty string if the card has only a set symbol;
- For Black Star Promos, preserve the entire promo identifier (SWSH015, SM01, XY01, SVP 001). PROMO is not a set code. If no slash is printed, printed_total must be empty.
- EN is a language marker, not part of the set code or number. For "MEP EN 115", return set_code "MEP" and number "115".
- number: the collector number before the slash (e.g. "012", "TG05", "SV107");
- printed_total: the number after the slash, empty if none;
- name: the card name at the top;
- copyright_year: the 4-digit year from the © line at the very bottom (e.g. "©2022 Pokémon / Nintendo…" → "2022"); empty if unreadable. Always read it for basic Energy cards that have no set code or number;
- variant: "reverse" if the whole card except the artwork is foil (reverse holo), "holo" if only the artwork is foil, otherwise "normal";
- confidence: 0..1, how sure you are about set_code+number;
- box_2d: bounding box of the WHOLE card as [ymin, xmin, ymax, xmax], integers normalized to 0-1000 of the image.
Do not guess numbers you cannot read — use low confidence instead.`;

const SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          set_code: { type: 'string' }, number: { type: 'string' }, printed_total: { type: 'string' },
          name: { type: 'string' }, copyright_year: { type: 'string' }, variant: { type: 'string', enum: ['normal', 'reverse', 'holo'] },
          confidence: { type: 'number' },
          box_2d: { type: 'array', items: { type: 'integer' } },
        },
        required: ['number', 'name', 'variant', 'confidence'],
      },
    },
  },
  required: ['cards'],
};

const toBase64 = blob => new Promise(ok => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1]);
  r.readAsDataURL(blob);
});

export async function recognize(blob, onStatus) {
  const { geminiKey, model } = await settings();
  if (!geminiKey) throw new Error(t('net.noKey'));
  const parts = [{ text: PROMPT }, { inlineData: { mimeType: 'image/jpeg', data: await toBase64(blob) } }];
  return generateWithFallback({ key: geminiKey, model, parts, schema: SCHEMA, onStatus });
}

/** Whose links the share dialog shows: the Drive account or the legacy sync URL (the offline link cache belongs to it). */
export async function shareOwner() {
  const { drive, url, token } = await settings();
  if (drive) return 'd:' + drive.account;
  return token ? 's:' + (url || DEFAULT_SYNC_URL) : null;
}

export async function shareConnection() {
  const { drive, url, token } = await settings();
  if (drive) {
    return async data => {
      const result = await driveRequest('shares', { method: 'POST', headers: {
        'content-type': 'application/json', 'x-pokedex-account': drive.account,
        'x-pokedex-file': drive.spreadsheetId || '',
      }, body: JSON.stringify(data) });
      return { ...result, source: 'd/' };   // links are short codes; the account id is not put into them
    };
  }
  if (!token) return null;
  const match = /^https:\/\/script\.google\.com\/macros\/s\/([\w-]+)\/exec$/.exec(url || DEFAULT_SYNC_URL);
  if (!match) throw Error(t('share.unavailable'));
  return async data => ({ ...await api('shares', data, { url, token }), source: 's/' + match[1] });
}
