// Сеть: синхронизация с Google-таблицей и распознавание фото через Gemini.

import { S, idb, getMeta, setMeta, compareMeta, setCatalog, setSets, setCards } from './core.js';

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
  if (!token) throw new Error('нет токена синхронизации (Настройки)');
  // text/plain — «простой» запрос без preflight: Apps Script не отвечает на OPTIONS
  const resp = await fetch(url, {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...body, action, token }),
  });
  if (!resp.ok) throw new Error(`таблица ответила ${resp.status}`);
  const data = await resp.json();
  if (!data.ok) throw new Error(data.error || 'ошибка таблицы');
  return data;
}

let syncing = null;

/** push локальных правок → pull изменений таблицы. Безопасно вызывать сколько угодно раз. */
export function sync() {
  if (!syncing) syncing = doSync().finally(() => { syncing = null; });
  return syncing;
}

async function doSync() {
  if (!navigator.onLine) throw new Error('нет сети');
  const status = (msg) => window.dispatchEvent(new CustomEvent('sync-status', { detail: msg }));

  status('Синхронизирую настройки…');
  await shared.sync();

  const dirty = S.cards.filter(c => c.dirty);
  if (dirty.length) {
    status(`Отправляю ${dirty.length}…`);
    const rows = dirty.map(({ dirty: _d, ...r }) => r);
    await api('push', { rows });
    // чистим флаг, только если строку не поменяли, пока шёл запрос
    const fresh = (await idb.all('cards')).filter(c => dirty.some(d => d.uid === c.uid && d.updated_at === c.updated_at));
    await idb.putMany('cards', fresh.map(c => ({ ...c, dirty: 0 })));
  }

  const since = await getMeta('since', 0);
  const catalogSince = await getMeta('catalogSince', 0);
  status(catalogSince ? 'Получаю изменения…' : 'Загружаю базу карт (первый раз — около минуты)…');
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

  if (data.cards.length) {
    const local = new Map((await idb.all('cards')).map(c => [c.uid, c]));
    const apply = data.cards.filter(r => {
      const l = local.get(r.uid);
      return !l || !l.dirty || r.updated_at >= l.updated_at;
    }).map(r => ({ ...r, dirty: 0 }));
    await idb.putMany('cards', apply);
  }
  setCards(await idb.all('cards'));
  await setMeta('since', Math.max(0, data.serverTime - OVERLAP_MS));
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
- number: the collector number before the slash (e.g. "012", "TG05", "SV107");
- printed_total: the number after the slash, empty if none;
- name: the card name at the top;
- variant: "reverse" if the whole card except the artwork is foil (reverse holo), "holo" if only the artwork is foil, otherwise "normal";
- confidence: 0..1, how sure you are about set_code+number.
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

export async function recognize(blob) {
  const { geminiKey, model } = await settings();
  if (!geminiKey) throw new Error('нет ключа Gemini (Настройки)');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const parts = [{ text: PROMPT }, { inlineData: { mimeType: 'image/jpeg', data: await toBase64(blob) } }];
  const call = async withSchema => {
    const generationConfig = { responseMimeType: 'application/json', mediaResolution: 'MEDIA_RESOLUTION_HIGH' };
    if (withSchema) generationConfig.responseJsonSchema = SCHEMA;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
      body: JSON.stringify({ contents: [{ parts }], generationConfig }),
    });
    const data = await resp.json().catch(() => ({}));
    return { resp, data };
  };
  let { resp, data } = await call(true);
  if (resp.status === 400) ({ resp, data } = await call(false)); // если поле схемы не принято моделью
  if (!resp.ok) throw new Error((data.error && data.error.message) || `Gemini ${resp.status}`);
  const text = (((data.candidates || [])[0] || {}).content || {}).parts?.map(p => p.text || '').join('') || '';
  const parsed = JSON.parse(text.replace(/^```json|```$/g, '').trim());
  return Array.isArray(parsed) ? parsed : (parsed.cards || []);
}
