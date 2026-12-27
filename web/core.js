// Core: the local database (IndexedDB), the collection, offline search and card matching.
// Everything works offline; the network is needed only for sync and photo recognition (net.js).

import { t, fmtMoney } from './i18n.js';

const DB_NAME = 'pokedex';
const STORES = { catalog: 'id', cards: 'uid', meta: 'key', activity: 'id', wishlist: 'uid', binders: 'uid', incoming: 'uid' };

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((ok, fail) => {
      const req = indexedDB.open(DB_NAME, 5); // 3: wishlist, 4: binders, 5: incoming
      req.onupgradeneeded = () => {
        Object.entries(STORES).forEach(([name, keyPath]) => {
          if (!req.result.objectStoreNames.contains(name)) {
            req.result.createObjectStore(name, { keyPath });
          }
        });
      };
      req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); dbp = null; }; ok(req.result); };
      // An old copy of the app holds the database: don't give up, the upgrade continues as soon as it closes.
      req.onblocked = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event('db-blocked')); };
      req.onerror = () => { dbp = null; fail(req.error); };
    });
  }
  return dbp;
}

async function withTransaction(stores, mode, fn) {
  const d = await db();
  const transaction = d.transaction(stores, mode);
  const completed = new Promise((ok, fail) => {
    transaction.oncomplete = ok;
    transaction.onabort = () => fail(transaction.error || new Error('IndexedDB transaction aborted'));
  });
  const run = async () => {
    try { return await fn(transaction); }
    catch (error) {
      try { transaction.abort(); } catch { /* the transaction has already finished */ }
      throw error;
    }
  };
  const [result] = await Promise.all([run(), completed]);
  return result;
}
const tx = (store, mode, fn) => withTransaction(store, mode, t => fn(t.objectStore(store)));
const reqP = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

export const idb = {
  all: store => tx(store, 'readonly', s => reqP(s.getAll())),
  get: (store, key) => tx(store, 'readonly', s => reqP(s.get(key))),
  put: (store, value) => tx(store, 'readwrite', s => reqP(s.put(value))),
  putMany: (store, values) => tx(store, 'readwrite', s => { values.forEach(v => s.put(v)); }),
  updateMany: (store, selectRows) => tx(store, 'readwrite', async s => {
    const rows = selectRows(await reqP(s.getAll()));
    rows.forEach(row => s.put(row));
  }),
  del: (store, key) => tx(store, 'readwrite', s => reqP(s.delete(key))),
  clear: store => tx(store, 'readwrite', s => reqP(s.clear())),
};

export async function getMeta(key, dflt = null) {
  const r = await idb.get('meta', key);
  return r ? r.value : dflt;
}
export const setMeta = (key, value) => idb.put('meta', { key, value });

export const bindDriveProfile = account => tx('meta', 'readwrite', async store => {
  const saved = await reqP(store.get('driveProfile'));
  if (saved) return saved.value.account === account;
  await reqP(store.put({ key: 'driveProfile', value: { account, importing: true } }));
  return true;
});

export const completeDriveImport = (account, spreadsheetId) => tx('meta', 'readwrite', async store => {
  const saved = await reqP(store.get('driveProfile'));
  if (saved?.value.account !== account || (saved.value.spreadsheetId && saved.value.spreadsheetId !== spreadsheetId)) {
    throw Error('Google Drive profile changed');
  }
  const token = (await reqP(store.get('token')))?.value;
  if (token) {
    const url = (await reqP(store.get('syncUrl')))?.value;
    await reqP(store.put({ key: 'ownerApi', value: { token, url } }));
    await reqP(store.delete('token'));
  }
  await reqP(store.put({ key: 'driveProfile', value: { account, spreadsheetId, importing: false } }));
  await reqP(store.put({ key: 'driveLastSync', value: Date.now() }));
});

// A network response must not overwrite a settings save from another window or tab.
export const compareMeta = (key, expectedId, value) => tx('meta', 'readwrite', async store => {
  const current = await reqP(store.get(key));
  if (current?.value?.id !== expectedId) return false;
  await reqP(store.put({ key, value }));
  return true;
});


// ---------- In-memory state ----------

export const S = {
  catalog: [], byId: new Map(), sets: [], setMap: new Map(), dex: [],
  activity: [], deviceId: '',
  cards: [],                // collection rows, including qty=0
  owned: new Map(),         // card_id -> qty
  dexQty: new Map(),        // species number -> qty
  binderDex: new Map(),     // species number -> collection row
  binders: [],              // binders (the Binders sheet), including deleted
  packs: new Map(),         // set_id -> market pack prices (the Packs sheet): a reference for the shop price
  wishlist: [],             // wishlist rows, including deleted
  wished: new Map(),        // card_id -> active wishlist row
  incoming: [],             // "in transit" rows (the Incoming sheet), including deleted and received; the app receives them but does not create them
};

export async function loadAll() {
  const [catalog, cards, sets, dex] = await Promise.all([
    idb.all('catalog'), idb.all('cards'), getMeta('sets', []), getMeta('dex', []),
  ]);
  setCatalog(catalog);
  setSets(sets);
  S.dex = dex;
  setCards(cards);
  S.activity = await idb.all('activity');
  S.deviceId = await activityDevice();
  setWishlist(await idb.all('wishlist'));
  setPacks(await getMeta('packs', []));
  setBinders(await idb.all('binders'));
  setIncoming(await idb.all('incoming'));
}

export function setBinders(list) {
  S.binders = (list || []).slice().sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.name).localeCompare(String(b.name)));
}

export function setPacks(list) {
  S.packs = new Map((Array.isArray(list) ? list : []).filter(p => p && p.set_id).map(p => [String(p.set_id), p]));
}

export function setCatalog(list) {
  S.catalog = list;
  comingIndex = null;
  S.byId = new Map(list.map(c => [c.id, c]));
}

export function setSets(rows) {
  // [id, name, series, code, printed, total, release]
  S.sets = rows.map(r => ({ id: r[0], name: r[1], series: r[2], code: r[3], printed: Number(r[4]) || 0,
    total: Number(r[5]) || 0, release: r[6] }));
  S.setMap = new Map(S.sets.map(s => [s.id, s]));
}

export function setCards(list) {
  S.cards = list;
  S.owned = new Map(); S.dexQty = new Map(); S.binderDex = new Map();
  list.forEach(c => {
    if (!(c.qty > 0)) return;
    S.owned.set(c.card_id, (S.owned.get(c.card_id) || 0) + c.qty);
    dexList(c.dex).forEach(d => {
      S.dexQty.set(d, (S.dexQty.get(d) || 0) + c.qty);
      if (c.in_binder) S.binderDex.set(d, c);
    });
  });
}

export function setWishlist(list) {
  S.wishlist = list;
  S.wished = new Map(list.filter(w => !w.deleted).map(w => [w.card_id, w]));
}

export function setIncoming(list) {
  S.incoming = list || [];
  comingIndex = null;
}

/** How many copies of the row are still in transit. */
export const inTransit = r => r && !r.deleted ? Math.max(0, (Number(r.qty) || 0) - (Number(r.received) || 0)) : 0;
export const copiesInTransit = rows => rows.reduce((n, r) => n + inTransit(r), 0);

// Open rows by card and by species; rebuilt on demand after the rows or the catalog change (a long list asks per card).
let comingIndex = null;
/** Open "in transit" rows for a card, older first: same — this very card, species — other cards of the same Pokémon. */
export function comingFor(card) {
  if (!comingIndex) {
    comingIndex = { cards: new Map(), dex: new Map() };
    const put = (map, key, row) => map.has(key) ? map.get(key).push(row) : map.set(key, [row]);
    S.incoming.filter(inTransit).sort((a, b) => (Number(a.added_at) || 0) - (Number(b.added_at) || 0)).forEach(r => {
      put(comingIndex.cards, r.card_id, r);
      new Set(dexList(S.byId.get(r.card_id)?.dex)).forEach(d => put(comingIndex.dex, d, r));
    });
  }
  const species = new Set(dexList(card.dex).flatMap(d => comingIndex.dex.get(d) || []));
  return { same: comingIndex.cards.get(card.id) || [], species: [...species].filter(r => r.card_id !== card.id) };
}

export const dexList = s => String(s || '').split(',').filter(Boolean).map(Number);

// The owner's existing white binder. The uid is kept when the name and color change.
export const WHITE_BINDER_UID = 'b-d1c03ce0';
export const whiteBinder = (binders = S.binders) => binders.find(b =>
  b.uid === WHITE_BINDER_UID && !b.deleted && b.kind === 'free');

const ENERGY_TYPES = {
  G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic',
  F: 'Fighting', D: 'Darkness', M: 'Metal', Y: 'Fairy',
};

export function basicEnergyName(name) {
  const title = name.replace(/^basic\s+/i, '').trim();
  const symbol = title.match(/^\{([GRWLPFDMY])\}\s+energy$/i)?.[1];
  const type = symbol ? ENERGY_TYPES[symbol.toUpperCase()] :
    Object.values(ENERGY_TYPES).find(value => title.toLowerCase() === (value + ' Energy').toLowerCase());
  return type ? type + ' Energy' : '';
}

export function whiteBinderKey(card) {
  if (!card || dexList(card.dex).length) return '';
  const type = foldName(card.supertype), kind = card.dex_kind;
  const name = String(card.name || '').trim();
  if (!name || type === 'pokemon') return '';
  if (type === 'energy' || kind === 'basicEnergy' || kind === 'specialEnergy') {
    const basic = kind === 'specialEnergy' ? '' : basicEnergyName(name);
    return (basic || kind === 'basicEnergy' ? 'basicEnergy:' : 'specialEnergy:') + foldName(basic || name);
  }
  if (type === 'trainer' || ['supporter', 'stadium', 'item', 'tool'].includes(kind)) {
    const character = kind === 'supporter' ? String(card.trainer_character || '').trim() : '';
    return 'trainer:' + foldName(character || name);
  }
  return '';
}

export function whiteBinderOccupant(card, rows = S.cards) {
  const key = whiteBinderKey(card);
  return key && rows.find(row => row.qty > 0 && row.binder_id === WHITE_BINDER_UID &&
    (row.card_id === card.id || whiteBinderKey(S.byId.get(row.card_id)) === key));
}

// ---------- Collection (local first, then sync) ----------

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'u' + Date.now() + Math.random().toString(16).slice(2));

export async function activityDevice() {
  return tx('meta', 'readwrite', async store => {
    const existing = await reqP(store.get('deviceId'));
    if (existing) return existing.value;
    const value = uuid(); await reqP(store.put({key:'deviceId',value})); return value;
  });
}
// binder_id/binder_slot — only when set: old log records and their comparison do not change.
const activityState = r => {
  if (!r) return null;
  const o = {qty:Number(r.qty)||0,variant:r.variant||'normal',condition:r.condition||'NM',in_binder:!!r.in_binder};
  if (r.binder_id) { o.binder_id = String(r.binder_id); if (r.binder_slot !== '' && r.binder_slot != null) o.binder_slot = Number(r.binder_slot); }
  return o;
};
export function collectionChanges(before, rows) {
  const old = new Map(before.map(r => [r.uid,r]));
  return rows.map(r => ({uid:r.uid,card_id:r.card_id,name:r.name,set_id:r.set_id,number:String(r.number),
    before:activityState(old.get(r.uid)),after:activityState(r)}))
    .filter(c => JSON.stringify(c.before)!==JSON.stringify(c.after));
}
export function activityEvents(category, action, details, deviceId, group = uuid()) {
  const changes = details.changes, chunks = changes ? Array.from({length:Math.ceil(changes.length/30)},(_,i)=>changes.slice(i*30,i*30+30)) : [null];
  return chunks.map((part,i)=>({id:group+'-'+i,group_id:group,occurred_at:Date.now(),received_at:0,device_id:deviceId,
    category,action,details:part?{...details,changes:part}:details,dirty:1}));
}
export async function recordActivity(category, action, details = {}) {
  const events = activityEvents(category,action,details,await activityDevice());
  await idb.putMany('activity',events);
  S.activity = await idb.all('activity');
  window.dispatchEvent(new Event('activity-changed'));
  return events;
}
export async function commitRowsActivity(rows, events) {
  const database = await db();
  await new Promise((resolve,reject)=>{
    const t=database.transaction(['cards','activity'],'readwrite');
    t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);
    try {
      rows.forEach(r=>t.objectStore('cards').put(r));
      events.forEach(e=>t.objectStore('activity').put(e));
    } catch(error) { t.abort(); reject(error); }
  });
}
async function saveRows(rows, action = 'edit') {
  const changes = collectionChanges(S.cards, rows);
  if (!changes.length) return;
  const now = Date.now();
  rows.forEach(r => { r.updated_at = Math.max(now, (r.updated_at || 0) + 1); r.dirty = 1; });
  const events = activityEvents(action==='binder'?'binder':'collection',action,{changes},await activityDevice());
  await commitRowsActivity(rows,events);
  const map = new Map(S.cards.map(c => [c.uid, c]));
  rows.forEach(r => map.set(r.uid, r));
  setCards([...map.values()]);
  S.activity = await idb.all('activity');
  window.dispatchEvent(new Event('collection-changed'));
  window.dispatchEvent(new Event('activity-changed'));
}

export function newRow(card, variant, condition, qty) {
  const set = S.setMap.get(card.set_id) || {};
  return {
    uid: uuid(), card_id: card.id, name: card.name, set_id: card.set_id,
    set_name: card.set_name || set.name || '', series: card.series || set.series || '',
    number: String(card.number), rarity: card.rarity || '', dex: String(card.dex || ''), qty,
    variant, condition, in_binder: false, price_eur: '', note: '', image: card.image || '',
    added_at: Date.now(),
  };
}

/** A new local version of a row: a later timestamp and the unsent mark. */
const stamp = (row, now = Date.now()) => ({ ...row, updated_at: Math.max(now, (Number(row.updated_at) || 0) + 1), dirty: 1 });

/**
 * binder: true — into the binder (replacing in the Pokédex binder); 'auto' — only into a free slot.
 * "In transit" rows change only on request: receive: true closes rows of this card in any order, incomingUid — exactly
 * that row (and adds no more copies than it still has). Otherwise the card is a separate purchase and the rows stay open.
 */
export async function addCards(items) {
  const device = await activityDevice();
  const result = await withTransaction(['cards', 'activity', 'wishlist', 'incoming', 'binders'], 'readwrite', async t => {
    const [cards, orders, wishes, binders] = await Promise.all(['cards', 'incoming', 'wishlist', 'binders'].map(name =>
      reqP(t.objectStore(name).getAll())));
    const receipts = incomingReceipts(items.map(it => ({ card_id: it.card.id, variant: it.variant || 'normal', receive: it.receive,
      incomingUid: it.incomingUid, qty: Math.max(1, Number(it.qty) || 1) })), orders);
    const additions = items.map((item, i) => ({ ...item, qty: receipts.quantities[i] })).filter(it => it.qty > 0);
    const rows = addedRows(additions, cards, binders).map(r => stamp(r));
    const wishlist = wishesAfterAdding(wishes, additions);
    const events = activityEvents('collection', items.length > 1 ? 'batch' : 'add', {changes: collectionChanges(cards, rows)}, device);
    for (const [name, values] of [['cards', rows], ['incoming', receipts.rows], ['wishlist', wishlist], ['activity', events]]) {
      values.forEach(value => t.objectStore(name).put(value));
    }
    return { unwished: wishlist.filter(w => w.deleted).length, wishReduced: wishlist.filter(w => !w.deleted).length,
      received: receipts.count };
  });
  const [cards, incoming, wishlist, activity] = await Promise.all(
    ['cards', 'incoming', 'wishlist', 'activity'].map(store => idb.all(store)));
  setCards(cards); setIncoming(incoming); setWishlist(wishlist); S.activity = activity;
  window.dispatchEvent(new Event('collection-changed'));
  window.dispatchEvent(new Event('activity-changed'));
  return result;
}

/**
 * Changes collection rows in one transaction together with the log. build(cards, binders) gets the rows as they are in the
 * database right now and synchronously returns the changed ones, so another tab or a repeated tap cannot be overwritten.
 * Unlike addCards, "in transit" rows and wishes are never touched. Returns the number of changed rows.
 */
export async function changeCards(build, { action, group }) {
  const device = await activityDevice();
  const count = await withTransaction(['cards', 'activity', 'binders'], 'readwrite', async t => {
    const [cards, binders] = await Promise.all(['cards', 'binders'].map(name => reqP(t.objectStore(name).getAll())));
    const rows = build(cards, binders).map(r => stamp(r));
    const changes = collectionChanges(cards, rows);
    rows.forEach(row => t.objectStore('cards').put(row));
    activityEvents('collection', action, { changes }, device, group).forEach(e => t.objectStore('activity').put(e));
    return changes.length;
  });
  const [cards, activity] = await Promise.all(['cards', 'activity'].map(store => idb.all(store)));
  setCards(cards); S.activity = activity;
  window.dispatchEvent(new Event('collection-changed'));
  window.dispatchEvent(new Event('activity-changed'));
  return count;
}

/** Closes in-transit rows: the same variant first, then any; older orders first. count — copies received. */
function incomingReceipts(items, orders) {
  const touched = new Map(), quantities = [];
  let count = 0;
  for (const it of items) {
    let left = it.qty;
    const open = !it.receive && !it.incomingUid ? [] : orders.map(r => touched.get(r.uid) || r)
      .filter(r => r.card_id === it.card_id && inTransit(r) && (!it.incomingUid || it.incomingUid === r.uid))
      .sort((a, b) => (b.variant === it.variant) - (a.variant === it.variant) || (Number(a.added_at) || 0) - (Number(b.added_at) || 0));
    for (const r of open) {
      if (!left) break;
      const n = Math.min(left, inTransit(r));
      touched.set(r.uid, { ...r, received: (Number(r.received) || 0) + n });
      left -= n; count += n;
    }
    quantities.push(it.incomingUid ? it.qty - left : it.qty);
  }
  return { quantities, rows: [...touched.values()].map(r => stamp(r)), count };
}

function addedRows(items, cards, binders) {
  const touched = new Map(), current = new Map(cards.map(r => [r.uid, r]));
  const white = whiteBinder(binders);
  for (const it of items) {
    const variant = it.variant || 'normal', condition = it.condition || 'NM', qty = Math.max(1, Number(it.qty) || 1);
    let row = [...current.values()].find(r => r.card_id === it.card.id && r.variant === variant && r.condition === condition);
    if (row) { row = touched.get(row.uid) || { ...row }; row.qty = (row.qty > 0 ? row.qty : 0) + qty; }
    else row = newRow(it.card, variant, condition, qty);
    if (it.price !== undefined && it.price !== '') row.price_eur = Number(it.price);
    if (it.note) row.note = it.note;
    const dex = dexList(row.dex);
    const occupied = [...current.values()].filter(r => r.uid !== row.uid && r.qty > 0 && r.in_binder &&
      !r.binder_id && dexList(r.dex).some(d => dex.includes(d)));
    if (it.target !== undefined) {
      placeRow(row, it, { occupied, binders, current, touched });
      touched.set(row.uid, row);
      current.set(row.uid, row);
      continue;
    }
    const wantBinder = !row.binder_id && dex.length && (it.binder === true || (it.binder === 'auto' && !occupied.length));
    if (wantBinder) {
      for (const other of occupied) {
        const displaced = { ...other, in_binder: false };
        touched.set(other.uid, displaced);
        current.set(other.uid, displaced);
      }
      row.in_binder = true;
    } else if (white && !row.binder_id && (it.binder === true || it.binder === 'auto') &&
        whiteBinderKey(it.card) && !whiteBinderOccupant(it.card, [...current.values()])) {
      Object.assign(row, { in_binder: false, binder_id: white.uid, binder_slot: '' });
    }
    touched.set(row.uid, row);
    current.set(row.uid, row);
  }
  return [...touched.values()];
}

/**
 * The binder chosen in the "Where to put it?" sheet (web/binders.js): target '' or 'keep' — the row stays where it is;
 * 'dex' — the Pokédex binder by species number (a pocket taken by another card is replaced only with replace: true);
 * otherwise the uid of any binder. A Pokédex binder uid (or the white binder with its theme entry taken) keeps the card
 * as an extra copy: binder_id is set and in_binder stays false, so the card in the pocket is never displaced and old
 * app versions still see the row in that binder. A deleted binder leaves the row where it is: the card is still added.
 */
function placeRow(row, it, { occupied, binders, current, touched }) {
  const target = it.target;
  if (!target || target === 'keep') return;
  if (target === 'dex') {
    if (!dexList(row.dex).length || (occupied.length && !it.replace)) return;
    for (const other of occupied) {
      const displaced = { ...other, in_binder: false };
      touched.set(other.uid, displaced);
      current.set(other.uid, displaced);
    }
    Object.assign(row, { in_binder: true, binder_id: '', binder_slot: '' });
    return;
  }
  const binder = binders.find(b => b.uid === target && !b.deleted);
  if (!binder) return;
  Object.assign(row, { in_binder: false, binder_id: target, binder_slot: row.binder_id === target ? row.binder_slot : '' });
}

// ---------- Wishlist (local first, then sync) ----------

/** A row per card; the uid is by card_id so that two devices do not create duplicates. */
export const wishUid = cardId => 'wish:' + cardId;

/** A new version of a wishlist row; null — nothing to change. */
export function wishRow(card, wanted, existing, now = Date.now()) {
  if (existing && !existing.deleted === wanted) return null;
  if (!existing && !wanted) return null;
  const set = S.setMap.get(card.set_id) || {};
  const base = existing || {
    uid: wishUid(card.id), card_id: card.id, name: card.name, set_id: card.set_id,
    set_name: card.set_name || set.name || '', number: String(card.number), rarity: card.rarity || '',
    priority: '', max_price: '', note: '', image: card.image || '', added_at: now, variant: '', qty: 1,
  };
  // Wishing a removed card again starts over: any variant, one copy.
  return { ...base, ...(wanted && existing ? { added_at: now, variant: '', qty: 1 } : {}), deleted: !wanted,
    updated_at: Math.max(now, (Number(existing?.updated_at) || 0) + 1), dirty: 1 };
}

/** Copies still wanted: the qty field, 1 for old rows without it. */
export const wishNeed = w => Math.max(1, Math.floor(Number(w?.qty) || 1));
/** Whether a copy of this variant counts for the wish: an empty variant is "any variant" (old rows). */
export const wishMatches = (w, variant) => !w?.variant || w.variant === (variant || 'normal');
/** A wish that asks for something specific: a variant or more than one copy. */
export const wishSpecific = w => !!w?.variant || wishNeed(w) > 1;

/**
 * Wishlist rows after adding copies: matching copies lower the remaining count; at zero the wish is removed.
 * Copies of another variant leave a variant wish untouched. An "any variant, 1" wish (old rows) is removed by any copy, as before.
 */
export function wishesAfterAdding(wishes, additions, now = Date.now()) {
  const out = [];
  for (const w of wishes) {
    if (w.deleted) continue;
    const got = additions.filter(it => it.card.id === w.card_id && wishMatches(w, it.variant))
      .reduce((sum, it) => sum + Math.max(1, Number(it.qty) || 1), 0);
    if (!got) continue;
    const left = wishNeed(w) - got;
    out.push(left > 0 ? { ...w, qty: left, updated_at: Math.max(now, (Number(w.updated_at) || 0) + 1), dirty: 1 }
      : wishRow({ id: w.card_id }, false, w, now));
  }
  return out;
}

/** Sets what an active wish asks for: variant ('' — any) and how many copies; creates the wish if needed. Offline. */
export function setWishSpec(card, { variant = '', qty = 1 } = {}, now = Date.now()) {
  const existing = S.wishlist.find(w => w.uid === wishUid(card.id));
  const base = existing && !existing.deleted ? existing : wishRow(card, true, existing, now);
  const next = { variant: String(variant || ''), qty: Math.min(99, Math.max(1, Math.floor(Number(qty) || 1))) };
  if (existing && !existing.deleted && (existing.variant || '') === next.variant && Number(existing.qty) === next.qty) return Promise.resolve(0);
  return saveWish([{ ...base, ...next, updated_at: Math.max(now, (Number(base.updated_at) || 0) + 1), dirty: 1 }]);
}

async function saveWish(rows) {
  rows = rows.filter(Boolean);
  if (!rows.length) return 0;
  await idb.putMany('wishlist', rows);
  const map = new Map(S.wishlist.map(w => [w.uid, w]));
  rows.forEach(r => map.set(r.uid, r));
  setWishlist([...map.values()]);
  window.dispatchEvent(new Event('collection-changed'));
  return rows.length;
}

export const setWish = (card, wanted) =>
  saveWish([wishRow(card, wanted, S.wishlist.find(w => w.uid === wishUid(card.id)))]);
export const toggleWish = card => setWish(card, !S.wished.has(card.id));

export function unwish(cardIds) {
  return saveWish([...new Set(cardIds)].map(id => S.wished.get(id)).filter(Boolean)
    .map(w => wishRow({ id: w.card_id }, false, w)));
}

/** Last-write-wins for rows from the server: a newer local unsent edit stays. */
export function mergeRemote(local, remote) {
  const byUid = new Map(local.map(r => [r.uid, r]));
  return remote.filter(r => {
    const l = byUid.get(r.uid);
    return !l || !l.dirty || Number(r.updated_at) >= Number(l.updated_at);
  }).map(r => ({ ...r, dirty: 0 }));
}

export async function removeOne(uid) {
  const row = S.cards.find(r => r.uid === uid);
  if (!row || !(row.qty > 0)) return;
  const next = { ...row, qty: row.qty - 1 };
  if (next.qty === 0) next.in_binder = false;
  await saveRows([next], 'remove');
}

export async function setBinder(uid) {
  const row = S.cards.find(r => r.uid === uid);
  if (!row) return;
  const dex = dexList(row.dex);
  if (!dex.length) return;
  const changed = S.cards.filter(r => r.uid !== uid && r.in_binder && !r.binder_id && dexList(r.dex).some(d => dex.includes(d)))
    .map(r => ({ ...r, in_binder: false }));
  changed.push({ ...row, in_binder: true, binder_id: '', binder_slot: '' });
  await saveRows(changed, 'binder');
}

// ---------- Binders ----------
// The Pokédex binder shows cards "in binder" (in_binder) by species number; into a set or free binder
// a card is put explicitly: Cards.binder_id (+ binder_slot for a free one). A card is in one place: choosing
// a set/free binder clears in_binder, choosing the Pokédex clears binder_id.

export function binderRow(fields, existing, now = Date.now()) {
  const base = existing || { uid: 'b-' + uuid().slice(0, 8), name: '', color: '#b72428', kind: 'free', dex_from: 0, dex_to: 0,
    gen_new_page: false, set_id: '', pages: 40, sort: (S.binders.reduce((m, b) => Math.max(m, b.sort || 0), 0) + 1), deleted: false };
  const row = { ...base, ...fields };
  row.binder_id = row.uid;
  row.updated_at = Math.max(now, (Number(existing?.updated_at) || 0) + 1);
  row.dirty = 1;
  return row;
}

export async function saveBinders(rows) {
  rows = rows.filter(Boolean);
  if (!rows.length) return 0;
  await idb.putMany('binders', rows);
  const map = new Map(S.binders.map(b => [b.uid, b]));
  rows.forEach(r => map.set(r.uid, r));
  setBinders([...map.values()]);
  window.dispatchEvent(new Event('collection-changed'));
  return rows.length;
}

/** target: '' — not in a binder; 'dex' — the Pokédex binder by species number; otherwise the uid of a set/free binder. */
export async function setCardBinder(uid, target, slot = '') {
  const row = S.cards.find(r => r.uid === uid);
  if (!row) return;
  if (target === 'dex') return setBinder(uid);
  if (target === WHITE_BINDER_UID) {
    const card = S.byId.get(row.card_id);
    const occupied = whiteBinderOccupant(card);
    if (!whiteBinder() || !whiteBinderKey(card) || (occupied && occupied.uid !== uid)) return;
  }
  await saveRows([{ ...row, in_binder: false, binder_id: target || '', binder_slot: target ? slot : '' }], 'binder');
}

// ---------- Catalog search (offline) ----------

/** The set's release year: on unnumbered basic energies it is also printed in the © line. */
export const setYear = c => Number(String(S.setMap.get(c.set_id)?.release || '').slice(0, 4)) || 0;
/** An unnumbered basic energy (TCGplayer products, card_id <set>-energy-<type>). */
export const unnumbered = c => !String(c.number ?? '').trim();
export const setLabel = c => {
  const s = S.setMap.get(c.set_id);
  if (unnumbered(c)) return `${(s && s.code) || c.set_code || c.set_id} · ${t('card.unnumbered', { year: setYear(c) || '' })}`;
  return `${(s && s.code) || c.set_code || c.set_id} ${c.number}${s && s.printed && !/promo/i.test(s.name) ? '/' + s.printed : ''}`;
};

// The prefix on a promo card itself can differ from the promo set code in the database.
const PROMO_PREFIXES = { mep: 'MEP', svp: 'SVP', swshp: 'SWSH', smp: 'SM', xyp: 'XY',
  bwp: 'BW', hsp: 'HGSS', dpp: 'DP' };
const normalizeSetCode = value => String(value).replace(/[АВЕКМНОРСТХУавекмнорстху]/g, c => ({А:'A',В:'B',Е:'E',К:'K',М:'M',Н:'H',О:'O',Р:'P',С:'C',Т:'T',Х:'X',У:'Y'})[c.toUpperCase()]); // cyrillic-ok: look-alike letters
function setsByToken(token) {
  const t = normalizeSetCode(token).trim().replace(/\s+EN$/i, '').toLowerCase();
  const exact = S.sets.filter(s => s.id.toLowerCase() === t || String(s.code).toLowerCase() === t).map(s => s.id);
  if (exact.length) return exact;
  const legacy = { 'pr-sv':'svp', 'pr-sw':'swshp', 'pr-sm':'smp', 'pr-xy':'xyp', 'pr-blw':'bwp', 'pr-hs':'hsp', 'pr-dpp':'dpp' }[t];
  if (legacy && S.setMap.has(legacy)) return [legacy];
  return Object.entries(PROMO_PREFIXES).filter(([, prefix]) => prefix.toLowerCase() === t)
    .map(([id]) => id).filter(id => S.setMap.has(id));
}
const normNum = n => String(n).trim().toLowerCase().replace(/^(\D*)0+(?=\d)/, '$1');
/** The number inside its set, comparable: without leading zeros and the promo prefix (SWSH087 → 87). */
export function numberInSet(number, setId) {
  let n = String(number).trim().toUpperCase();
  const prefix = PROMO_PREFIXES[setId];
  if (prefix && n.startsWith(prefix)) n = n.slice(prefix.length);
  return normNum(n);
}
function numberMatches(card, number) {
  return numberInSet(card.number, card.set_id) === numberInSet(number, card.set_id);
}
function compactPromo(number) {
  const value = String(number).trim();
  for (const [id, prefix] of Object.entries(PROMO_PREFIXES)) {
    const m = value.match(new RegExp('^' + prefix + '(\\d+[a-z]?)$', 'i'));
    if (m && S.setMap.has(id)) return { set_code: id, number: value };
  }
  return null;
}
function splitCardCode(line) {
  line = normalizeSetCode(line);
  // The longest known code first: the hyphen in PR-SV does not separate the set and the number.
  const tokens = [...new Set(S.sets.flatMap(s => [s.id, s.code]).concat(['PR-SV','PR-SW','PR-SM','PR-XY','PR-BLW','PR-HS','PR-DPP']).filter(Boolean))].sort((a,b) => b.length-a.length);
  for (const token of tokens) {
    if (line.slice(0, token.length).toLowerCase() !== token.toLowerCase()) continue;
    const rest = line.slice(token.length).match(/^[\s#-]+(?:EN\s+(?=[a-z]*\d))?([a-z0-9]+)(?:\s*\/\s*(\w+))?(?:\s+(.*))?$/i);
    if (rest) return { set_code: token, number: rest[1], printed_total: rest[2] || '', rest: rest[3] || '' };
  }
  const first = line.match(/^([a-z]+\d+[a-z]?)(?:\s+(.*))?$/i);
  const compact = first && compactPromo(first[1]);
  if (compact) return { ...compact, printed_total: '', rest: first[2] || '' };
  const m = line.match(/^([a-z0-9.]+)[\s#-]+([a-z0-9]+)(?:\s*\/\s*(\w+))?\s*(.*)$/i);
  return m ? {set_code:m[1],number:m[2],printed_total:m[3]||'',rest:m[4]||''} : null;
}

/** "PBL 12", "MEW 025/165", "25" / "#25" — a species, otherwise by name. */
export function search(query, limit = 300) {
  const q = query.trim();
  if (!q) return [];
  // "artist: Mitsuhiro Arita", "illus: arita", Russian prefixes too — cards of an illustrator, newest sets first.
  const artistM = q.match(/^(?:artist|illus(?:trator)?|иллюстратор|художник)\s*:\s*(.+)$/i); // cyrillic-ok: Russian search prefixes
  if (artistM) {
    const want = foldName(artistM[1]);
    return S.catalog.filter(c => c.illustrator && foldName(c.illustrator).includes(want))
      .sort((a, b) => String(S.setMap.get(b.set_id)?.release || '').localeCompare(String(S.setMap.get(a.set_id)?.release || '')) ||
        String(a.number).localeCompare(String(b.number), 'en', { numeric: true })).slice(0, limit);
  }
  const dexM = q.match(/^#?(\d{1,4})$/);
  if (dexM) {
    const n = Number(dexM[1]);
    return S.catalog.filter(c => dexList(c.dex).includes(n)).slice(0, limit);
  }
  const wholeSets = setsByToken(q);
  if (wholeSets.length) return S.catalog.filter(c => wholeSets.includes(c.set_id)).slice(0, limit);
  const parsed = splitCardCode(q);
  if (parsed && !parsed.rest) {
    const ids = setsByToken(parsed.set_code);
    if (ids.length) return S.catalog.filter(c => ids.includes(c.set_id) && numberMatches(c, parsed.number));
  }
  // "lightning 2022", "energy 2022", "2022 energy" — unnumbered energies by the © year on the card.
  const yearM = q.match(/^(?:(.*?)\s+)?((?:19|20)\d\d)(?:\s+(.*))?$/);
  if (yearM && (yearM[1] || yearM[3])) {
    const year = Number(yearM[2]), words = ((yearM[1] || '') + ' ' + (yearM[3] || '')).toLowerCase().split(/\s+/).filter(Boolean);
    const hit = S.catalog.filter(c => unnumbered(c) && setYear(c) === year && words.every(w => c.name.toLowerCase().includes(w)));
    if (hit.length) return hit.slice(0, limit);
  }
  const low = q.toLowerCase();
  return S.catalog.filter(c => c.name.toLowerCase().includes(low)).slice(0, limit);
}

export const setCards_ = setId => S.catalog.filter(c => c.set_id === setId)
  .sort((a, b) => (parseInt(a.number, 10) || 0) - (parseInt(b.number, 10) || 0) || a.number.localeCompare(b.number));

// ---------- Batch matching (a list of lines or a photo result) ----------

const VARIANTS = { rev: 'reverse', reverse: 'reverse', rh: 'reverse', holo: 'holo', promo: 'promo', stamp: 'promo' };

export function parseLine(line) {
  const m = splitCardCode(line.trim());
  if (!m) return { line, error: t('match.format') };
  let variant = 'normal', qty = 1;
  const rest = [];
  m.rest.split(/\s+/).filter(Boolean).forEach(w => {
    const lw = w.toLowerCase(), qm = lw.match(/^x(\d+)$|^(\d+)x$/);
    if (VARIANTS[lw]) variant = VARIANTS[lw];
    else if (qm) qty = Number(qm[1] || qm[2]);
    else rest.push(w);
  });
  return { line, set_code: m.set_code, number: m.number, printed_total: m.printed_total, variant, qty, name: rest.join(' ') };
}

/**
 * Finds a card by { set_code?, number, printed_total?, name? }.
 * The set code is printed only on cards since 2023; for older ones we search by number,
 * set size (012/084 → 84-card sets) and name.
 */
export function resolveItem(it, { strictSet = false } = {}) {
  if (it.error) return it;
  const num = normNum(it.number || '');
  const name = String(it.name || '').trim();
  if (!num && !name) return { ...it, error: t('match.noNumber') };
  const score = c => name ? nameScore(name, c.name) : 0.5;
  const nameOk = c => !name || score(c) >= NAME_OK;
  const rank = pool => pool.map((c, i) => [c, score(c), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(x => x[0]);
  const found = (list, match, warn = '', needsCheck = !!warn) => {
    const uniq = [...new Map(list.map(c => [c.id, c])).values()];
    return { ...it, card: uniq[0], alts: uniq.slice(1, 12), match, warn, needsCheck };
  };
  const compact = compactPromo(it.number || '');
  let ids = it.set_code ? setsByToken(it.set_code) : [];
  if (!ids.length && compact && (!strictSet || !it.set_code)) ids = [compact.set_code];
  const printed = Number(it.printed_total) || 0;
  const sizeOk = c => !printed || (S.setMap.get(c.set_id) || {}).printed === printed;

  if (strictSet) {
    const pool = num ? S.catalog.filter(c => ids.includes(c.set_id) && numberMatches(c, it.number) && sizeOk(c)) : [];
    const matches = pool.filter(nameOk);
    if (matches.length) return found(rank(matches), 'code');
    return { ...it, error: pool.length ? t('match.nameMismatch') : ids.length ? t('match.notFound') : t('match.setNotFound', { set: it.set_code }) };
  }

  // 1. Set code and number. The name is always checked: the model confuses the small number more often than the name.
  if (ids.length && num) {
    const pool = rank(S.catalog.filter(c => ids.includes(c.set_id) && numberMatches(c, it.number)));
    if (pool.length && nameOk(pool[0])) return found(pool, 'code');
    if (pool.length || name) {
      const bySet = rank(S.catalog.filter(c => ids.includes(c.set_id) && nameOk(c)));
      if (name && bySet.length) return found(bySet.concat(pool), 'name-in-set',
        pool.length ? t('match.numberOther', { number: it.number, name: pool[0].name }) : t('match.numberMissing', { number: it.number }));
      if (pool.length) return found(pool, 'code', t('match.nameCheck', { name }));
    }
  }
  // 2. Number (and set size) across all sets, name — fuzzy.
  if (num) {
    const near = ids.length ? ids : it.set_code ? setsNear(it.set_code) : [];
    const pool = S.catalog.filter(c => normNum(c.number) === num && sizeOk(c) && nameOk(c));
    if (pool.length) {
      const inNear = pool.filter(c => near.includes(c.set_id));
      const list = rank(inNear.length ? inNear : pool);
      const warn = it.set_code && !ids.length && !inNear.length ? t('match.setByNumber', { set: it.set_code }) : '';
      return found(inNear.length ? list.concat(rank(pool)) : list, 'number', warn, !!warn || (!name && list.length > 1));
    }
  }
  // 3a. An unnumbered basic energy: the set is determined by the year in the © line (it matches the set's release year).
  if (name && !num) {
    const plain = rank(S.catalog.filter(c => unnumbered(c) && nameOk(c)));
    const year = Number(it.copyright_year) || 0;
    const byYear = year ? plain.filter(c => setYear(c) === year) : [];
    if (byYear.length) return found(byYear.concat(plain), 'year', '', byYear.length > 1);
    if (plain.length && !it.set_code) {
      const others = rank(S.catalog.filter(c => !unnumbered(c) && nameOk(c)));
      return found(plain.concat(others), 'name', year ? t('match.energyYear', { year }) : t('match.energyNoYear'));
    }
  }
  // 3. Name only: the number was not read or was misread.
  if (name) {
    const near = ids.length ? ids : it.set_code ? setsNear(it.set_code) : [];
    const pool = S.catalog.filter(nameOk);
    const narrowed = near.length ? pool.filter(c => near.includes(c.set_id)) : printed ? pool.filter(sizeOk) : [];
    if (narrowed.length) return found(rank(narrowed), 'name', t('match.byNameInSet'));
    if (pool.length) return found(rank(pool), 'name', t('match.byNameOnly'));
  }
  return { ...it, error: it.set_code && !ids.length ? t('match.setNotFound', { set: it.set_code }) : t('match.notFound') };
}

// ---------- Image check (perceptual hash, web/phash.js) ----------

// Thresholds in bits out of 256 were tuned by tools/test_phash.py --robust on distorted catalog images:
// the right card is first in 95%, in the top five in 99%; median distance 55, 97% ≤ 84; a random other card is about 85–128.
// So relative thresholds decide: text is confirmed if its card is among the best;
// the image chooses on its own only if it is clearly ahead of the closest card with a different name.
export const VIS = { confirm: 90, near: 8, maxBest: 90, margin: 12, alien: 105, alienGap: 20 };

export function combineVisual(it, visual) {
  if (!visual || !visual.top || !visual.top.length) return it;
  const cands = visual.top.map(v => ({ card: S.byId.get(v.id), d: v.d })).filter(v => v.card);
  const best = cands[0], textD = it.card ? visual.dist(it.card.id) : 256;
  // The set of an unnumbered energy was chosen by the © year: images of different years are almost identical, a photo will not tell the year.
  if (it.match === 'year') return textD <= VIS.confirm ? { ...it, visual: textD, match: 'year+photo' } : it;
  // The card image is not in the index (a new set before make phash): it does not override an exact code and number match from the photo.
  const indexed = !visual.has || !it.card || visual.has(it.card.id);
  if (!indexed && it.match === 'code' && !it.needsCheck) return it;
  if (it.card && textD <= VIS.confirm && (!best || textD <= best.d + VIS.near)) {
    return { ...it, visual: textD, match: it.match + '+photo', warn: '', needsCheck: false };
  }
  const rival = best && cands.find(v => nameScore(v.card.name, best.card.name) < NAME_OK);
  if (best && best.d <= VIS.maxBest && (!rival || rival.d - best.d >= VIS.margin)) {
    const group = cands.filter(v => v.d <= best.d + VIS.near).map(v => v.card);
    const num = normNum(it.number || ''), name = String(it.name || '');
    const pick = group.map((c, i) => [c, (name ? nameScore(name, c.name) : 0) + (num && normNum(c.number) === num ? 0.5 : 0), i])
      .sort((a, b) => b[1] - a[1] || a[2] - b[2]);
    const card = pick[0][0], nameAgrees = !name || nameScore(name, card.name) >= NAME_OK;
    const ambiguous = new Set(group.map(c => c.name)).size > 1;
    const alts = [...new Map(group.concat(it.card ? [it.card] : [], it.alts || []).filter(c => c.id !== card.id).map(c => [c.id, c])).values()].slice(0, 11);
    const why = it.card ? t('match.photoVsText', { name: card.name, number: card.number, textName: it.card.name, textNumber: it.card.number }) : t('match.byPhoto');
    return { ...it, error: undefined, card, alts, visual: best.d, match: 'photo', warn: why + (nameAgrees ? '' : t('match.nameDiffers')),
      needsCheck: !nameAgrees || ambiguous };
  }
  // Not in the index — nothing to compare with; that is no reason for "does not look alike".
  if (it.card && indexed && textD >= VIS.alien && (!best || textD >= best.d + VIS.alienGap)) {
    return { ...it, visual: textD, warn: [it.warn, t('match.photoUnlike')].filter(Boolean).join('; '), needsCheck: true };
  }
  return it;
}

// ---------- Photo: local parsing and the Gemini answer (web/detect.js, web/phash.js) ----------

/** IoU of frames in the Gemini format [ymin, xmin, ymax, xmax] (0..1000). */
export function boxIou(a, b) {
  const ix = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])), iy = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const i = ix * iy, u = (a[3] - a[1]) * (a[2] - a[0]) + (b[3] - b[1]) * (b[2] - b[0]) - i;
  return u > 0 ? i / u : 0;
}
export const validBox = b => Array.isArray(b) && b.length === 4 && b.every(v => Number.isFinite(Number(v))) && Number(b[2]) > Number(b[0]) && Number(b[3]) > Number(b[1]);

/** Greedy matching of two frame lists by IoU ≥ thr; null — no frame. Returns pairs [i, j]. */
export function matchBoxes(as, bs, thr = 0.3) {
  const all = [];
  as.forEach((a, i) => bs.forEach((b, j) => { if (a && b) { const v = boxIou(a, b); if (v >= thr) all.push([v, i, j]); } }));
  all.sort((x, y) => y[0] - x[0]);
  const ua = new Set(), ub = new Set(), pairs = [];
  for (const [, i, j] of all) if (!ua.has(i) && !ub.has(j)) { ua.add(i); ub.add(j); pairs.push([i, j]); }
  return pairs;
}

/** Two nearest results (the local frame and the Gemini frame) → one: the distance to a card is the minimum. */
export function joinVisual(a, b) {
  if (!a || !b) return a || b || null;
  const top = new Map();
  for (const v of a.top.concat(b.top)) if (!top.has(v.id) || top.get(v.id) > v.d) top.set(v.id, v.d);
  return { top: [...top].map(([id, d]) => ({ id, d })).sort((x, y) => x.d - y.d).slice(0, 12), dist: id => Math.min(a.dist(id), b.dist(id)) };
}

/**
 * A review row from local parsing (no text): a card by image. A confident one is checked;
 * without a margin over another card, or with a similar image in other sets — a choice of candidates, unchecked.
 * kind 'back' — the pocket holds a card placed face down (phash.js matchDetections): a row that asks to flip it, never a card.
 */
export function localItem(visual, box, n = 0, kind = '') {
  const base = { line: t('match.photoCard', { n: n + 1 }), variant: 'normal', qty: 1, box, local: true, vis: visual };
  if (kind === 'back') return { ...base, back: true, error: t('match.photoBack') };
  const top = (visual?.top || []).map(v => ({ card: S.byId.get(v.id), d: v.d })).filter(v => v.card);
  if (!top.length || top[0].d > VIS.maxBest + 10) return { ...base, error: t('match.photoUnknown') };
  let it = combineVisual(base, visual);
  if (!it.card) {
    it = { ...base, card: top[0].card, alts: top.slice(1, 12).map(v => v.card), visual: top[0].d, match: 'photo',
      warn: t('match.photoUnsure'), needsCheck: true };
  } else {
    it.warn = t('match.byPhoto');
    const same = top.filter(v => v.d <= top[0].d + VIS.near && v.card.id !== it.card.id);
    if (same.length && !it.needsCheck) { it.needsCheck = true; it.warn = t('match.photoSimilar'); }
  }
  it.checked = !it.needsCheck;
  return it;
}

/** A review row from the Gemini answer (text) with an image check — as before. */
export function geminiItem(r, visual) {
  let it = resolveItem({ line: `${r.set_code || '?'} ${r.number}${r.printed_total ? '/' + r.printed_total : ''} ${r.name}`,
    set_code: r.set_code, number: r.number, printed_total: r.printed_total, name: r.name, copyright_year: r.copyright_year, variant: r.variant || 'normal', qty: 1 });
  if (visual) it = combineVisual(it, visual);
  it.lowConf = r.confidence !== undefined && r.confidence < 0.6 && !it.match?.includes('photo');
  it.checked = !!it.card && !it.lowConf && !it.needsCheck;
  if (validBox(r.box_2d)) it.box = r.box_2d.map(Number);
  it.gemini = true;
  return it;
}

/** Manual edits of a row (check mark, chosen card, variant, quantity) survive a row update. */
export function keepEdits(old, fresh) {
  const e = old.edited;
  if (!e) return fresh;
  const out = { ...fresh, edited: e };
  if (e.card && old.card) {
    out.card = old.card; out.error = undefined;
    out.alts = [...new Map([fresh.card, ...(fresh.alts || []), ...(old.alts || [])].filter(c => c && c.id !== old.card.id).map(c => [c.id, c])).values()].slice(0, 11);
    out.checked = old.checked;
  }
  if (e.variant) out.variant = old.variant;
  if (e.qty) out.qty = old.qty;
  if (e.checked) out.checked = old.checked;
  if (e.wrong) out.wrong = old.wrong;
  return out;
}

/**
 * Merging the Gemini answer with local parsing rows. items — the rows on screen (with edits),
 * hidden — local frames without a match (not shown), rows — Gemini cards. Pairs are by frame IoU;
 * a row found by both is updated in place (text + both images), new Gemini cards are appended,
 * local rows missing from Gemini stay as they are. visualOf(row, local) → visual | null.
 */
export function mergeReview(items, hidden, rows, visualOf) {
  const pool = items.concat(hidden);
  const pairs = matchBoxes(pool.map(it => (it.local && validBox(it.box) ? it.box : null)), rows.map(r => (validBox(r.box_2d) ? r.box_2d.map(Number) : null)));
  const byLocal = new Map(pairs), used = new Set(pairs.map(p => p[1]));
  const out = [];
  pool.forEach((it, i) => {
    // A card back stays a back: Gemini cannot see the card's face either, its row for the same pocket is dropped.
    if (!byLocal.has(i) || it.back) { if (i < items.length) out.push(it); return; }
    const r = rows[byLocal.get(i)];
    out.push(keepEdits(it, { ...geminiItem(r, joinVisual(it.vis, visualOf(r))), vis: it.vis, local: true, box: it.box }));
  });
  rows.forEach((r, j) => { if (!used.has(j)) out.push(geminiItem(r, visualOf(r))); });
  return out;
}

// ---------- Fuzzy comparison of names and codes ----------

export const NAME_OK = 0.8;
const NAME_SUFFIX = /\b(ex|gx|v|vmax|vstar|v union|break|prime|lv x|legend|tag team|radiant|star|delta species)\b/g;
export const foldName = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/♀/g, ' f').replace(/♂/g, ' m').replace(/[δ]/g, ' delta ').replace(/[’'`´.:,!?()\-_/]/g, ' ').replace(/\s+/g, ' ').trim();
export function lev(a, b) {
  if (a === b) return 0;
  if (!a.length || !b.length) return a.length || b.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const ratio = (a, b) => a && b ? 1 - lev(a, b) / Math.max(a.length, b.length) : 0;
const foldCache = new Map();
const folded = s => { let v = foldCache.get(s); if (v === undefined) { v = foldName(s); if (foldCache.size > 50000) foldCache.clear(); foldCache.set(s, v); } return v; };
/** 0..1: 1 — the same name; ≥0.8 — the same card with a typo, without an ex/V suffix or with an owner ("Team Rocket's"). */
export function nameScore(read, actual) {
  const x = folded(read), y = folded(actual);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bx = x.replace(NAME_SUFFIX, '').replace(/\s+/g, ' ').trim(), by = y.replace(NAME_SUFFIX, '').replace(/\s+/g, ' ').trim();
  const contain = Math.min(x.length, y.length) >= 4 && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)) ? 0.85 : 0;
  return Math.max(ratio(x, y), bx && by ? ratio(bx, by) * 0.92 : 0, contain);
}
/** Sets whose code differs from the read one by one letter (PBI → PBL, SV1 → SVI). */
function setsNear(token) {
  const t = normalizeSetCode(token).trim().toLowerCase();
  if (t.length < 3) return [];
  return S.sets.filter(s => [s.id, s.code].some(v => v && String(v).length >= 3 && lev(String(v).toLowerCase(), t) <= 1)).map(s => s.id);
}

// ---------- Utilities ----------

/** An amount in euros per the interface language (Intl); empty for zero and a missing price. */
export const money = (v, currency = 'EUR') => (v === '' || v === null || v === undefined || !Number(v)) ? '' : fmtMoney(Number(v), currency);
export const pad4 = n => String(n).padStart(4, '0');
export const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
