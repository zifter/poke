// Переезд с прежнего адреса cards.zifter.dev на poke.zifter.dev.
// Данные гостя (IndexedDB, localStorage) привязаны к адресу, поэтому слепой 301 оставил бы гостя без коллекции.
// Порядок: на прежнем адресе приложение смотрит, есть ли на устройстве данные. Нет — сразу уходит на новый адрес
// с тем же путём, параметрами и #. Есть — показывает плашку «Перенести»: данные передаются в скрытый iframe
// нового адреса (move/, тот же сайт zifter.dev — хранилище iframe то же, что у вкладки poke), он сливает их
// в свою базу и отвечает, какие строки у него есть. Только после подтверждения всех строк прежний адрес ставит
// отметку movedTo и уходит на новый; со следующего открытия — сразу. На прежнем адресе ничего не удаляется.
// Вход через Google: коллекция в Drive, переносятся только настройки; перед уходом все правки должны быть отправлены.

export const OLD_PREFIX = '//cards.';
export const NEW_PREFIX = '//poke.';
// Хранилища пользователя (каталог не переносится: новый адрес скачает его сам).
export const USER_STORES = { cards: 'uid', wishlist: 'uid', binders: 'uid', incoming: 'uid', activity: 'id' };
// Настройки пользователя в meta. Курсоры каталога и синхронизации не переносятся; сессия Google — тоже (cookie адреса).
export const USER_META = ['lang', 'sharedSettings', 'geminiKey', 'geminiModel', 'feedback', 'feedbackId', 'token', 'syncUrl'];
const DRIVE_META = ['token', 'syncUrl'];

export const isOldOrigin = origin => origin.includes(OLD_PREFIX);
export const newOrigin = origin => origin.replace(OLD_PREFIX, NEW_PREFIX);
export const oldOrigin = origin => origin.replace(NEW_PREFIX, OLD_PREFIX);
/** Тот же путь, параметры и # на новом адресе. */
export const movedUrl = loc => newOrigin(loc.origin) + loc.pathname + loc.search + loc.hash;

const keyOf = store => USER_STORES[store];

/** Что лежит на устройстве: строки пользователя, режим, неотправленные правки. idb — как в core.js. */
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

/** Что передаётся на новый адрес. С входом через Google — только настройки: коллекция придёт из Drive. */
export function payloadOf(state, storage = {}) {
  const drive = state.mode === 'drive';
  const stores = {};
  for (const store of Object.keys(USER_STORES)) stores[store] = drive ? [] : state.rows[store];
  const meta = USER_META.filter(key => state.meta.has(key) && !(drive && DRIVE_META.includes(key)))
    .map(key => ({ key, value: state.meta.get(key) }));
  return { v: 1, mode: state.mode, stores, meta, storage };
}

/** Строка нового адреса остаётся, если она новее; иначе пишется строка с прежнего адреса. */
export function keepNewer(existing, row) {
  if (!existing) return row;
  return Number(existing.updated_at || 0) > Number(row.updated_at || 0) ? existing : row;
}

/** Слить переданные данные в базу нового адреса. Возвращает, сколько переданных ключей теперь есть в базе. */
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
  // Настройки: новый адрес мог уже чем-то пользоваться — его значения не затираются.
  const meta = new Map((await idb.all('meta')).map(r => [r.key, r]));
  for (const { key, value } of payload.meta || []) {
    if (USER_META.includes(key) && !meta.has(key)) await idb.put('meta', { key, value });
  }
  if (storage) {
    for (const [key, value] of Object.entries(payload.storage || {})) {
      try { if (storage.getItem(key) == null) storage.setItem(key, value); } catch { /* приватное окно */ }
    }
  }
  return { have };
}

/** Все ли переданные строки подтверждены новым адресом. */
export function confirmed(payload, reply) {
  return Object.keys(USER_STORES).every(store => (reply?.have?.[store] ?? -1) === (payload.stores[store] || []).length);
}

// ---------- Браузер: прежний адрес ----------

/** База есть? Не создаём пустую базу ради проверки (если браузер умеет перечислять базы). */
export async function dbExists(name) {
  if (!indexedDB.databases) return true;
  try { return (await indexedDB.databases()).some(d => d.name === name); } catch { return true; }
}

function readStorage() {
  const out = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); out[k] = localStorage.getItem(k); } }
  catch { /* приватное окно */ }
  return out;
}

/** Передать данные в iframe нового адреса и дождаться подтверждения. */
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
 * Вызывается до открытия базы приложением. true — страница уходит на новый адрес, запускать приложение не надо.
 * Иначе возвращает состояние для плашки (или null на новом адресе).
 */
export async function checkMove(idb) {
  if (!isOldOrigin(location.origin)) return null;
  const go = () => { location.replace(movedUrl(location)); return true; };
  if (!await dbExists('pokedex')) return go();
  let state;
  try { state = await localState(idb); } catch { return null; } // база недоступна — остаёмся, ничего не теряем
  if (state.moved || !state.hasData) return go();
  return state;
}

/** Перенос по кнопке. sync — отправить правки (вход через Google). Возвращает адрес перехода. */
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
