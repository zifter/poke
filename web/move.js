// Moving from the old address cards.zifter.dev to poke.zifter.dev.
// Guest data (IndexedDB, localStorage) is tied to the origin, so a blind 301 would leave a guest without their collection.
// Order: on the old address the app checks whether there is data on the device. No — it goes straight to the new address
// with the same path, parameters and #. Yes — it shows a "Move" banner: the data is passed to a hidden iframe
// of the new address (move/, the same site zifter.dev — the iframe's storage is the same as a poke tab's), which merges it
// into its database and answers which rows it has. Only after all rows are confirmed does the old address set
// the movedTo mark and go to the new one; from the next open — immediately. Nothing is deleted on the old address.
// Google sign-in: the collection is in Drive, only settings are moved; all edits must be sent before leaving.

export const OLD_PREFIX = '//cards.';
export const NEW_PREFIX = '//poke.';
// User stores (the catalog is not moved: the new address will download it itself).
export const USER_STORES = { cards: 'uid', wishlist: 'uid', binders: 'uid', incoming: 'uid', activity: 'id' };
// User settings in meta. Catalog and sync cursors are not moved; neither is the Google session (an address cookie).
export const USER_META = ['lang', 'sharedSettings', 'geminiKey', 'geminiModel', 'feedback', 'feedbackId', 'token', 'syncUrl'];
const DRIVE_META = ['token', 'syncUrl'];

export const isOldOrigin = origin => origin.includes(OLD_PREFIX);
export const newOrigin = origin => origin.replace(OLD_PREFIX, NEW_PREFIX);
export const oldOrigin = origin => origin.replace(NEW_PREFIX, OLD_PREFIX);
/** The same path, parameters and # on the new address. */
export const movedUrl = loc => newOrigin(loc.origin) + loc.pathname + loc.search + loc.hash;

const keyOf = store => USER_STORES[store];

/** What is on the device: user rows, the mode, unsent edits. idb — as in core.js. */
export async function localState(idb) {
  const rows = {};
  for (const store of Object.keys(USER_STORES)) rows[store] = await idb.all(store);
  const meta = new Map((await idb.all('meta')).map(r => [r.key, r.value]));
  const mode = meta.get('driveProfile') ? 'drive' : meta.get('token') ? 'legacy' : 'guest';
  const count = Object.values(rows).reduce((n, list) => n + list.length, 0);
  const owned = rows.cards.filter(r => Number(r.qty) > 0).reduce((n, r) => n + Number(r.qty), 0);
  const dirty = Object.values(rows).reduce((n, list) => n + list.filter(r => r.dirty).length, 0);
  return { rows, meta, mode, count, owned, dirty, moved: meta.get('movedTo') || null,
    hasData: count > 0 || mode !== 'guest' };
}

/** What is passed to the new address. With Google sign-in — only settings: the collection will come from Drive. */
export function payloadOf(state, storage = {}) {
  const drive = state.mode === 'drive';
  const stores = {};
  for (const store of Object.keys(USER_STORES)) stores[store] = drive ? [] : state.rows[store];
  const meta = USER_META.filter(key => state.meta.has(key) && !(drive && DRIVE_META.includes(key)))
    .map(key => ({ key, value: state.meta.get(key) }));
  return { v: 1, mode: state.mode, stores, meta, storage };
}

/** The new address's row stays if it is newer; otherwise the old address's row is written. */
export function keepNewer(existing, row) {
  if (!existing) return row;
  return Number(existing.updated_at || 0) > Number(row.updated_at || 0) ? existing : row;
}

/** Merge the passed data into the new address's database. Returns how many passed keys are now in the database. */
export async function applyPayload(idb, payload, storage = null) {
  if (!payload || payload.v !== 1) throw Error('bad payload');
  const have = {};
  for (const [store, key] of Object.entries(USER_STORES)) {
    const rows = (payload.stores?.[store] || []).filter(r => r && r[key] != null);
    if (rows.length) {
      await idb.updateMany(store, current => {
        const byKey = new Map(current.map(r => [r[key], r]));
        return rows.map(r => keepNewer(byKey.get(r[key]), r)).filter(r => r !== byKey.get(r[key]));
      });
    }
    const after = new Set((await idb.all(store)).map(r => r[key]));
    have[store] = rows.filter(r => after.has(r[key])).length;
  }
  // Settings: the new address may already be in use — its values are not overwritten.
  const meta = new Map((await idb.all('meta')).map(r => [r.key, r]));
  for (const { key, value } of payload.meta || []) {
    if (USER_META.includes(key) && !meta.has(key)) await idb.put('meta', { key, value });
  }
  if (storage) {
    for (const [key, value] of Object.entries(payload.storage || {})) {
      try { if (storage.getItem(key) == null) storage.setItem(key, value); } catch { /* private window */ }
    }
  }
  return { have };
}

/** Whether all passed rows are confirmed by the new address. */
export function confirmed(payload, reply) {
  return Object.keys(USER_STORES).every(store => (reply?.have?.[store] ?? -1) === (payload.stores[store] || []).length);
}

// ---------- Browser: the old address ----------

/** Does the database exist? We do not create an empty database just to check (if the browser can list databases). */
export async function dbExists(name) {
  if (!indexedDB.databases) return true;
  try { return (await indexedDB.databases()).some(d => d.name === name); } catch { return true; }
}

function readStorage() {
  const out = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); out[k] = localStorage.getItem(k); } }
  catch { /* private window */ }
  return out;
}

/** Pass the data to the new address's iframe and wait for confirmation. */
export function transfer(payload, { timeout = 30000 } = {}) {
  const target = newOrigin(location.origin);
  return new Promise((ok, fail) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = target + new URL('move/', location.href).pathname;
    const done = (fn, value) => { clearTimeout(timer); removeEventListener('message', onMessage); frame.remove(); fn(value); };
    const timer = setTimeout(() => done(fail, Error('timeout')), timeout);
    const onMessage = e => {
      if (e.origin !== target || e.source !== frame.contentWindow) return;
      if (e.data?.type === 'move-ready') frame.contentWindow.postMessage({ type: 'move-data', payload }, target);
      else if (e.data?.type === 'move-done') done(ok, e.data);
      else if (e.data?.type === 'move-failed') done(fail, Error(e.data.message || 'failed'));
    };
    addEventListener('message', onMessage);
    document.body.append(frame);
  });
}

/**
 * Called before the app opens the database. true — the page leaves for the new address, the app must not start.
 * Otherwise returns the state for the banner (or null on the new address).
 */
export async function checkMove(idb) {
  if (!isOldOrigin(location.origin)) return null;
  const go = () => { location.replace(movedUrl(location)); return true; };
  if (!await dbExists('pokedex')) return go();
  let state;
  try { state = await localState(idb); } catch { return null; } // the database is unavailable — stay, lose nothing
  if (state.moved || !state.hasData) return go();
  return state;
}

/** Moving by the button. sync — send edits (Google sign-in). Returns the address to go to. */
export async function moveNow(idb, { sync, setMeta }) {
  let state = await localState(idb);
  if (state.mode !== 'guest' && state.dirty) {
    await sync();
    state = await localState(idb);
    if (state.dirty) throw Error('dirty');
  }
  const payload = payloadOf(state, readStorage());
  const reply = await transfer(payload);
  if (!confirmed(payload, reply)) throw Error('not confirmed');
  await setMeta('movedTo', { origin: newOrigin(location.origin), at: Date.now(), mode: state.mode, rows: state.count });
  const url = new URL(movedUrl(location));
  url.searchParams.set('moved', state.mode === 'drive' ? 'drive' : String(state.owned));
  return url.href;
}
