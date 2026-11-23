// Ядро: локальная база (IndexedDB), коллекция, офлайн-поиск и сопоставление карт.
// Всё работает без сети; сеть нужна только синхронизации и распознаванию фото (net.js).

const DB_NAME = 'pokedex';
const STORES = { catalog: 'id', cards: 'uid', meta: 'key', activity: 'id', wishlist: 'uid' };

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((ok, fail) => {
      const req = indexedDB.open(DB_NAME, 3); // 3: хранилище wishlist
      req.onupgradeneeded = () => {
        Object.entries(STORES).forEach(([name, keyPath]) => {
          if (!req.result.objectStoreNames.contains(name)) {
            req.result.createObjectStore(name, { keyPath });
          }
        });
      };
      req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); dbp = null; }; ok(req.result); };
      req.onblocked = () => fail(new Error('Закрой другие вкладки трекера для обновления базы'));
      req.onerror = () => fail(req.error);
    });
  }
  return dbp;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => ok(result);
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error);
  });
}
const reqP = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

export const idb = {
  all: store => tx(store, 'readonly', s => reqP(s.getAll())),
  get: (store, key) => tx(store, 'readonly', s => reqP(s.get(key))),
  put: (store, value) => tx(store, 'readwrite', s => reqP(s.put(value))),
  putMany: (store, values) => tx(store, 'readwrite', s => { values.forEach(v => s.put(v)); }),
  del: (store, key) => tx(store, 'readwrite', s => reqP(s.delete(key))),
  clear: store => tx(store, 'readwrite', s => reqP(s.clear())),
};

export async function getMeta(key, dflt = null) {
  const r = await idb.get('meta', key);
  return r ? r.value : dflt;
}
export const setMeta = (key, value) => idb.put('meta', { key, value });

// Сетевой ответ не должен затирать сохранение настроек из другого окна или вкладки.
export const compareMeta = (key, expectedId, value) => tx('meta', 'readwrite', async store => {
  const current = await reqP(store.get(key));
  if (current?.value?.id !== expectedId) return false;
  await reqP(store.put({ key, value }));
  return true;
});


// ---------- Состояние в памяти ----------

export const S = {
  catalog: [], byId: new Map(), sets: [], setMap: new Map(), dex: [],
  activity: [], deviceId: '',
  cards: [],                // строки коллекции, включая qty=0
  owned: new Map(),         // card_id -> qty
  dexQty: new Map(),        // номер вида -> qty
  binderDex: new Map(),     // номер вида -> строка коллекции
  wishlist: [],             // строки вишлиста, включая deleted
  wished: new Map(),        // card_id -> активная строка вишлиста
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
}

export function setCatalog(list) {
  S.catalog = list;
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

export const dexList = s => String(s || '').split(',').filter(Boolean).map(Number);

// ---------- Коллекция (локально, потом sync) ----------

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'u' + Date.now() + Math.random().toString(16).slice(2));

export async function activityDevice() {
  return tx('meta', 'readwrite', async store => {
    const existing = await reqP(store.get('deviceId'));
    if (existing) return existing.value;
    const value = uuid(); await reqP(store.put({key:'deviceId',value})); return value;
  });
}
const activityState = r => r ? {qty:Number(r.qty)||0,variant:r.variant||'normal',condition:r.condition||'NM',in_binder:!!r.in_binder} : null;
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

function newRow(card, variant, condition, qty) {
  const set = S.setMap.get(card.set_id) || {};
  return {
    uid: uuid(), card_id: card.id, name: card.name, set_id: card.set_id,
    set_name: card.set_name || set.name || '', series: card.series || set.series || '',
    number: String(card.number), rarity: card.rarity || '', dex: String(card.dex || ''), qty,
    variant, condition, in_binder: false, price_eur: '', note: '', image: card.image || '',
    added_at: Date.now(),
  };
}

/** items: [{ card, variant, condition, qty, binder? }]. binder: true — в биндер; 'auto' — если слот вида пуст. */
export async function addCards(items) {
  const touched = new Map();
  const binderNow = new Map(S.binderDex);
  for (const it of items) {
    const variant = it.variant || 'normal', condition = it.condition || 'NM', qty = Math.max(1, Number(it.qty) || 1);
    let row = [...touched.values(), ...S.cards].find(r => r.card_id === it.card.id && r.variant === variant && r.condition === condition);
    if (row) { row = touched.get(row.uid) || { ...row }; row.qty = (row.qty > 0 ? row.qty : 0) + qty; }
    else row = newRow(it.card, variant, condition, qty);
    if (it.price !== undefined && it.price !== '') row.price_eur = Number(it.price);
    if (it.note) row.note = it.note;
    const dex = dexList(row.dex);
    const wantBinder = it.binder === true || (it.binder === 'auto' && dex.length && dex.some(d => !binderNow.has(d)));
    if (wantBinder) {
      for (const other of [...touched.values(), ...S.cards]) {
        if (other.uid !== row.uid && other.in_binder && dexList(other.dex).some(d => dex.includes(d))) {
          touched.set(other.uid, { ...(touched.get(other.uid) || other), in_binder: false });
        }
      }
      row.in_binder = true;
      dex.forEach(d => binderNow.set(d, row));
    }
    touched.set(row.uid, row);
  }
  await saveRows([...touched.values()], items.length>1?'batch':'add');
  // Купленная карта больше не нужна в вишлисте: убираем её автоматически.
  return { unwished: await unwish(items.map(it => it.card.id)) };
}

// ---------- Вишлист (локально, потом sync) ----------

/** Строка на карту; uid по card_id, чтобы два устройства не создали дубли. */
export const wishUid = cardId => 'wish:' + cardId;

/** Новая версия строки вишлиста; null — менять нечего. */
export function wishRow(card, wanted, existing, now = Date.now()) {
  if (existing && !existing.deleted === wanted) return null;
  if (!existing && !wanted) return null;
  const set = S.setMap.get(card.set_id) || {};
  const base = existing || {
    uid: wishUid(card.id), card_id: card.id, name: card.name, set_id: card.set_id,
    set_name: card.set_name || set.name || '', number: String(card.number), rarity: card.rarity || '',
    priority: '', max_price: '', note: '', image: card.image || '', added_at: now,
  };
  return { ...base, ...(wanted && existing ? { added_at: now } : {}), deleted: !wanted,
    updated_at: Math.max(now, (Number(existing?.updated_at) || 0) + 1), dirty: 1 };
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

/** Last-write-wins для строк с сервера: локальная неотправленная правка новее — остаётся. */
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
  const changed = S.cards.filter(r => r.uid !== uid && r.in_binder && dexList(r.dex).some(d => dex.includes(d)))
    .map(r => ({ ...r, in_binder: false }));
  changed.push({ ...row, in_binder: true });
  await saveRows(changed, 'binder');
}

// ---------- Поиск по каталогу (офлайн) ----------

export const setLabel = c => {
  const s = S.setMap.get(c.set_id);
  return `${(s && s.code) || c.set_code || c.set_id} ${c.number}${s && s.printed && !/promo/i.test(s.name) ? '/' + s.printed : ''}`;
};

// Префикс на самой промокарте может отличаться от кода промосета в базе.
const PROMO_PREFIXES = { mep: 'MEP', svp: 'SVP', swshp: 'SWSH', smp: 'SM', xyp: 'XY',
  bwp: 'BW', hsp: 'HGSS', dpp: 'DP' };
const normalizeSetCode = value => String(value).replace(/[АВЕКМНОРСТХУавекмнорстху]/g, c => ({А:'A',В:'B',Е:'E',К:'K',М:'M',Н:'H',О:'O',Р:'P',С:'C',Т:'T',Х:'X',У:'Y'})[c.toUpperCase()]);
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
function numberInSet(number, setId) {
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
  // Сначала длинный известный код: дефис в PR-SV не разделяет сет и номер.
  const tokens = [...new Set(S.sets.flatMap(s => [s.id, s.code]).concat(['PR-SV','PR-SW','PR-SM','PR-XY','PR-BLW','PR-HS','PR-DPP']).filter(Boolean))].sort((a,b) => b.length-a.length);
  for (const token of tokens) {
    if (line.slice(0, token.length).toLowerCase() !== token.toLowerCase()) continue;
    const rest = line.slice(token.length).match(/^[\s#-]+([a-z0-9]+)(?:\s*\/\s*(\w+))?(?:\s+(.*))?$/i);
    if (rest) return { set_code: token, number: rest[1], printed_total: rest[2] || '', rest: rest[3] || '' };
  }
  const first = line.match(/^([a-z]+\d+[a-z]?)(?:\s+(.*))?$/i);
  const compact = first && compactPromo(first[1]);
  if (compact) return { ...compact, printed_total: '', rest: first[2] || '' };
  const m = line.match(/^([a-z0-9.]+)[\s#-]+([a-z0-9]+)(?:\s*\/\s*(\w+))?\s*(.*)$/i);
  return m ? {set_code:m[1],number:m[2],printed_total:m[3]||'',rest:m[4]||''} : null;
}

/** «PBL 12», «MEW 025/165», «25» / «#25» — вид, иначе по имени. */
export function search(query, limit = 300) {
  const q = query.trim();
  if (!q) return [];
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
  const low = q.toLowerCase();
  return S.catalog.filter(c => c.name.toLowerCase().includes(low)).slice(0, limit);
}

export const setCards_ = setId => S.catalog.filter(c => c.set_id === setId)
  .sort((a, b) => (parseInt(a.number, 10) || 0) - (parseInt(b.number, 10) || 0) || a.number.localeCompare(b.number));

// ---------- Сопоставление пачки (список строк или результат фото) ----------

const VARIANTS = { rev: 'reverse', reverse: 'reverse', rh: 'reverse', holo: 'holo', promo: 'promo', stamp: 'promo' };

export function parseLine(line) {
  const m = splitCardCode(line.trim());
  if (!m) return { line, error: 'нужен формат «КОД НОМЕР»' };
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
 * Находит карту по { set_code?, number, printed_total?, name? }.
 * Код сета печатается только на картах с 2023 года; у старых — ищем по номеру,
 * размеру сета (012/084 → сеты на 84 карты) и имени.
 */
export function resolveItem(it) {
  if (it.error) return it;
  const num = normNum(it.number || '');
  if (!num) return { ...it, error: 'нет номера' };
  const nameLow = String(it.name || '').toLowerCase();
  const nameOk = c => !nameLow || c.name.toLowerCase().includes(nameLow) || nameLow.includes(c.name.toLowerCase());
  let pool = [];
  const compact = compactPromo(it.number || '');
  let ids = it.set_code ? setsByToken(it.set_code) : [];
  if (!ids.length && compact) ids = [compact.set_code];
  if (ids.length) pool = S.catalog.filter(c => ids.includes(c.set_id) && numberMatches(c, it.number));
  if (!pool.length) {
    const printed = Number(it.printed_total) || 0;
    pool = S.catalog.filter(c => normNum(c.number) === num && nameOk(c) &&
      (!printed || (S.setMap.get(c.set_id) || {}).printed === printed));
  }
  if (pool.length > 1 && nameLow) {
    const byName = pool.filter(nameOk);
    if (byName.length) pool = byName;
  }
  if (!pool.length) return { ...it, error: it.set_code && !ids.length ? `сет «${it.set_code}» не найден` : 'карта не найдена' };
  return { ...it, card: pool[0], alts: pool.slice(1, 12) };
}

// ---------- Утилиты ----------

export const money = (v, cur = '€') => (v === '' || v === null || v === undefined || Number(v) === 0) ? '' : `${Number(v).toFixed(2)} ${cur}`;
export const pad4 = n => String(n).padStart(4, '0');
export const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
