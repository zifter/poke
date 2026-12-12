// Обучающий набор фото (решение владельца 2026-11-25, OpenSpec photo-training-set).
// После подтверждения результата фото, по которому шёл разбор, и разметка уходят в закрытый бакет
// через /api/photo. Один раз, при сети и включённой настройке; без повторов и без очереди —
// на телефоне фото не хранится. Неудача молча отбрасывается: на добавление карт не влияет.
import { getMeta } from './core.js';

export const TRAINING_KEY = 'trainingUpload';
const ENDPOINT = 'api/photo';
export const trainingOn = async () => (await getMeta(TRAINING_KEY, true)) !== false;

const box = b => Array.isArray(b) && b.length === 4 ? b.map(v => Math.round(Number(v))) : null;

/** Разметка страницы карт: итог после правок + что нашёл телефон и что Gemini. */
export function cardsLabels(scan) {
  return {
    kind: 'cards',
    items: (scan.items || []).map(it => ({
      card_id: it.card?.id || null,
      checked: !!it.checked,
      wrong: !!it.wrong,
      variant: it.variant || 'normal',
      qty: it.qty || 1,
      box: box(it.box),
      local: !!it.local,
      gemini: !!it.gemini,
      edited: it.edited || {},
      needs_check: !!it.needsCheck,
      low_conf: !!it.lowConf,
      match: it.match || '',
      line: it.line || '',
      error: it.error || '',
      alts: (it.alts || []).slice(0, 5).map(c => c.id),
      visual_top: (it.vis?.top || []).slice(0, 5).map(v => ({ id: v.id, d: v.d })),
    })),
    gemini_rows: scan.geminiRows || null,
    local_ms: scan.localMs ?? null,
  };
}

/** Разметка бустера: выбранный сет и цена против кандидатов телефона и Gemini. */
export function boosterLabels(draft) {
  return {
    kind: 'booster',
    set_id: draft.setId || null,
    price: draft.price || '',
    qty: draft.qty || 1,
    price_for: draft.priceFor || 'pack',
    touched_qty: !!draft.touchedQty,
    tag_packs: draft.tagPacks || null,
    touched_set: !!draft.touchedSet,
    touched_price: !!draft.touchedPrice,
    candidates: (draft.cands || []).map(c => ({ id: c.id, src: c.src || '' })),
    tag_price: draft.tagPrice || null,
  };
}

/**
 * Отправить фото и разметку. photo — Blob JPEG из памяти; labels — cardsLabels/boosterLabels.
 * Возвращает true/false; никогда не бросает. deps — для тестов (fetch, onLine, token, on, base).
 */
export async function sendTraining(photo, labels, deps = {}) {
  try {
    if (labels?.outcome !== 'added') return false;
    const online = deps.onLine ?? navigator.onLine;
    const on = deps.on ?? await trainingOn();
  const token = deps.token ?? (await getMeta('token', '') || (await getMeta('ownerApi'))?.token || '');
    if (!photo || !online || !on || !token) return false;
    const form = new FormData();
    form.append('photo', photo, 'photo.jpg');
    form.append('meta', JSON.stringify({ v: 1, at: Date.now(), app: deps.app || '', lang: deps.lang ?? (typeof document !== 'undefined' ? document.documentElement.lang : ''),
      ua: String(navigator.userAgent || '').slice(0, 200), ...labels }));
    const url = new URL(ENDPOINT, deps.base || document.baseURI);
    // The token goes in a header: the Worker checks it before parsing the body.
    const r = await (deps.fetch || fetch)(url, { method: 'POST', body: form, headers: { authorization: 'Bearer ' + token } });
    return r.ok;
  } catch {
    return false;
  }
}
