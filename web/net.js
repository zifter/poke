import { generateWithFallback } from './gemini-retry.js';
import { t, tIn } from './i18n.js';
// Сеть: синхронизация с Google-таблицей и распознавание фото через Gemini.

import { S, idb, getMeta, setMeta, compareMeta, setCatalog, setSets, setPacks, setBinders, setCards, setWishlist, setIncoming, mergeRemote, recordActivity, collectionChanges } from './core.js';

export const DEFAULT_SYNC_URL =
  'https://script.google.com/macros/s/AKfycbw4XdPu0LvlBiD-tEXVC2pJe1hNFbJoHwaJDtycVpmO2fO35PmVq1R89PJZRzBhTmg/exec';
import { sharedSettings, DEFAULT_MODEL } from './shared-settings.js';
export { DEFAULT_MODEL };
const shared = sharedSettings({ get: getMeta, set: setMeta, compare: compareMeta, api });
export const stageSharedSettings = value => shared.stage(value);
const OVERLAP_MS = 5 * 60 * 1000; // запас на гонку между чтением листа и serverTime

export async function settings() {
  return {
    url: await getMeta('syncUrl', DEFAULT_SYNC_URL),
    token: await getMeta('token', ''),
    ...await shared.values(),
  };
}

async function api(action, body = {}, connection = null) {
  const { url: configuredUrl, token } = connection || await settings();
  const url = configuredUrl || DEFAULT_SYNC_URL;
  if (!token) throw new Error(t('net.noToken'));
  // text/plain — «простой» запрос без preflight: Apps Script не отвечает на OPTIONS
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

/** push локальных правок → pull изменений таблицы. Безопасно вызывать сколько угодно раз. */
export function sync() {
  if (!syncing) syncing = doSync().finally(() => { syncing = null; });
  return syncing;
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
    // Не сохраняем сырой ответ: он может содержать адрес запроса или секрет.
    // Причина уходит в лист Activity по-русски, как и раньше; журнал переводит её при показе (tFromRu).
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
  const dirty = S.cards.filter(c => c.dirty);
  const dirtyWish = S.wishlist.filter(w => w.dirty);
  const dirtyBinders = S.binders.filter(b => b.dirty);
  const dirtyIncoming = S.incoming.filter(r => r.dirty);
  if (dirty.length || dirtyWish.length || dirtyBinders.length || dirtyIncoming.length) {
    status(t('sync.stPush', { n: dirty.length + dirtyWish.length + dirtyBinders.length + dirtyIncoming.length }));
    const rows = dirty.map(({ dirty: _d, ...r }) => r);
    const wishlist = dirtyWish.map(({ dirty: _d, ...r }) => r);
    const req = { rows, wishlist };
    if (dirtyBinders.length) req.binders = dirtyBinders.map(({ dirty: _d, ...r }) => r);
    if (dirtyIncoming.length) req.incoming = dirtyIncoming.map(({ dirty: _d, ...r }) => r);
    const pushed = await api('push', req);
    conflicts = (pushed.conflicts || 0) + (pushed.wishlist?.conflicts || 0);
    // чистим флаг, только если строку не поменяли, пока шёл запрос
    const fresh = (await idb.all('cards')).filter(c => dirty.some(d => d.uid === c.uid && d.updated_at === c.updated_at));
    await idb.putMany('cards', fresh.map(c => ({ ...c, dirty: 0 })));
    // Старый бэкенд без вишлиста не ответит pushed.wishlist — тогда правки остаются неотправленными.
    if (pushed.wishlist) {
      const sent = (await idb.all('wishlist')).filter(w => dirtyWish.some(d => d.uid === w.uid && d.updated_at === w.updated_at));
      await idb.putMany('wishlist', sent.map(w => ({ ...w, dirty: 0 })));
    }
    // Старый бэкенд без биндеров не ответит pushed.binders — правки биндеров ждут обновления бэкенда.
    if (pushed.binders) {
      const sent = (await idb.all('binders')).filter(b => dirtyBinders.some(d => d.uid === b.uid && d.updated_at === b.updated_at));
      await idb.putMany('binders', sent.map(b => ({ ...b, dirty: 0 })));
    }
    // Старый бэкенд без листа Incoming не ответит pushed.incoming — строки «в пути» ждут обновления бэкенда.
    if (pushed.incoming) {
      const sent = (await idb.all('incoming')).filter(r => dirtyIncoming.some(d => d.uid === r.uid && d.updated_at === r.updated_at));
      await idb.putMany('incoming', sent.map(r => ({ ...r, dirty: 0 })));
    }
  }

  const since = await getMeta('since', 0);
  const catalogSince = await getMeta('catalogSince', 0);
  status(catalogSince ? t('sync.stPull') : t('sync.stFirst'));
  const data = await api('pull', { since, catalogSince });

  if (data.catalog.length) {
    const cols = data.catalogCols;
    const objs = data.catalog.map(r => {
      const o = {};
      cols.forEach((c, i) => { o[c] = r[i]; });
      o.id = o.card_id;
      return o;
    });
    await idb.putMany('catalog', objs);
    const map = new Map(S.catalog.map(c => [c.id, c]));
    objs.forEach(o => map.set(o.id, o));
    setCatalog([...map.values()]);
    const maxUpd = objs.reduce((m, o) => Math.max(m, Number(o.updated_at) || 0), catalogSince);
    await setMeta('catalogSince', maxUpd);
  }
  if (data.sets) { await setMeta('sets', data.sets); setSets(data.sets); }
  if (data.dex) { await setMeta('dex', data.dex); S.dex = data.dex; }
  // Старый бэкенд не присылает packs — тогда остаётся прежний снимок.
  if (Array.isArray(data.packs)) { await setMeta('packs', data.packs); setPacks(data.packs); }

  if (data.cards.length) {
    const local = new Map((await idb.all('cards')).map(c => [c.uid, c]));
    const apply = data.cards.filter(r => {
      const l = local.get(r.uid);
      return !l || !l.dirty || r.updated_at >= l.updated_at;
    }).map(r => ({ ...r, dirty: 0 }));
    receivedChanges = since ? collectionChanges([...local.values()],apply) : [];
    await idb.putMany('cards', apply);
  }
  setCards(await idb.all('cards'));
  if (data.wishlist?.length) await idb.putMany('wishlist', mergeRemote(await idb.all('wishlist'), data.wishlist));
  setWishlist(await idb.all('wishlist'));
  if (data.binders?.length) await idb.putMany('binders', mergeRemote(await idb.all('binders'), data.binders));
  setBinders(await idb.all('binders'));
  if (data.incoming?.length) await idb.putMany('incoming', mergeRemote(await idb.all('incoming'), data.incoming));
  setIncoming(await idb.all('incoming'));
  await setMeta('since', Math.max(0, data.serverTime - OVERLAP_MS));
  await recordActivity('sync','complete',{sent:dirty.length,received:receivedChanges.length,conflicts,initial:!since,
    ...(receivedChanges.length?{changes:receivedChanges}:{})});
  await flushActivity();
  await pullActivity();
  await setMeta('lastSync', Date.now());
  await setMeta('jobs', data.jobs || null);
  status('');
  window.dispatchEvent(new Event('collection-changed'));
  return data;
}

export async function priceHistory(cardId) {
  const cacheKey = 'hist:' + cardId;
  try {
    const data = await api('history', { card_id: cardId });
    await setMeta(cacheKey, data.history);
    return { history: data.history, cached: false };
  } catch (e) {
    return { history: await getMeta(cacheKey, null), cached: true, error: e.message };
  }
}

// ---------- Фото: Gemini, только онлайн, без сохранения ----------

/** Уменьшает фото до 1600px по длинной стороне — мелкий номер ещё читается, запрос лёгкий. */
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
          name: { type: 'string' }, variant: { type: 'string', enum: ['normal', 'reverse', 'holo'] },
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
