// Отделки карт и мастер-сет. Колонка каталога finishes (Apps Script, TCGdex variants_detailed):
// «normal|reverse|reverse.pokeball:0.25:0.28:0.02:0.3». Ключ отделки — значение variant строки коллекции:
// normal / holo / reverse — прежние варианты; особые — тип, foil, print-* (подтип), stamp-* (стампы), размер через точку.
// Цены особых отделок через «:» — тренд CM, средняя CM за 30 дней, минимум CM, TCGplayer market (USD).

import { t } from './i18n.js';

export const BASE_FINISHES = ['normal', 'holo', 'reverse'];
/** Прежние значения variant: подписи из словаря (variant.* с заглавной, v.* строчные). */
export const VARIANT_IDS = ['normal', 'holo', 'reverse', 'promo'];
const KNOWN_PARTS = ['pokeball', 'masterball', 'cosmos', 'gold', 'league', 'jumbo'];
const KEY = /^(normal|holo|reverse)(\.[a-z0-9-]+)+$/;

const cache = new Map();
const num = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;

/** Отделки карты из каталога: [{ key, tier, price: { cm_trend, cm_avg30, cm_low, tcg_market } | null }]; нет данных — []. */
export function finishesOf(card) {
  const raw = String(card?.finishes || '');
  if (!raw) return [];
  if (!cache.has(raw)) {
    if (cache.size > 5000) cache.clear();
    const list = [];
    for (const item of raw.split('|')) {
      const [key, trend, avg30, low, market] = item.split(':');
      if (!(BASE_FINISHES.includes(key) || KEY.test(key)) || list.some(f => f.key === key)) continue;
      const price = BASE_FINISHES.includes(key) ? null
        : { cm_trend: num(trend), cm_avg30: num(avg30), cm_low: num(low), tcg_market: num(market) };
      list.push({ key, tier: finishTier(key), price });
    }
    cache.set(raw, list);
  }
  return cache.get(raw);
}

/** base — normal/holo/reverse; master — особая отделка (foil) обычного размера без стампа и подтипа; grand — прочее. */
export function finishTier(key) {
  if (BASE_FINISHES.includes(key)) return 'base';
  const parts = String(key).split('.').slice(1);
  return parts.some(p => p.startsWith('stamp-') || p.startsWith('print-') || p === 'jumbo') ? 'grand' : 'master';
}

export const isFinishKey = value => KEY.test(String(value || ''));
const human = value => String(value).replace(/-/g, ' ');

/** Подпись варианта: прежние — из словаря, особые — «Reverse · Poké Ball», «Holo · Stamp: set logo»; иначе как есть. */
export function finishLabel(value, lower = false) {
  if (VARIANT_IDS.includes(value)) return t((lower ? 'v.' : 'variant.') + value);
  if (!isFinishKey(value)) return value || '—';
  const [type, ...parts] = String(value).split('.');
  return [t((lower ? 'v.' : 'variant.') + type), ...parts.map(part =>
    KNOWN_PARTS.includes(part) ? t('finish.' + part)
      : part.startsWith('stamp-') ? t('finish.stamp', { name: human(part.slice(6)) })
        : part.startsWith('print-') ? human(part.slice(6)) : human(part))].join(' · ');
}

/** Цена особой отделки в евро: тренд CM, иначе средняя CM, иначе TCGplayer × курс; нет — 0 (не цена обычной версии). */
export function finishPrice(card, key, usdEur) {
  const finish = finishesOf(card).find(f => f.key === key);
  const p = finish?.price;
  if (!p) return { eur: 0, src: '' };
  if (p.cm_trend) return { eur: p.cm_trend, src: 'CM' };
  if (p.cm_avg30) return { eur: p.cm_avg30, src: 'CM avg30' };
  if (p.tcg_market) return { eur: p.tcg_market * usdEur, src: 'TCG≈' };
  return { eur: 0, src: '' };
}

/** Слоты мастер-сета карты: отделки ярусов base и master; без данных — один слот «любой вариант» ('*'). */
export function masterSlots(card) {
  const list = finishesOf(card).filter(f => f.tier !== 'grand').map(f => f.key);
  return list.length ? list : ['*'];
}

/**
 * Какие слоты карты закрыты вариантами строк коллекции (qty > 0).
 * Точное совпадение — закрыт; оставшиеся normal / holo / promo закрывают незакрытый normal или holo
 * (holo-редкость часто записана как «обычная»); reverse — только reverse.
 */
export function ownedSlots(card, variants) {
  const slots = masterSlots(card), have = new Set(variants);
  if (slots[0] === '*') return new Map([['*', have.size > 0]]);
  const owned = new Map(slots.map(key => [key, have.has(key)]));
  const spare = [...have].filter(v => ['normal', 'holo', 'promo'].includes(v) && !owned.get(v));
  for (const key of ['normal', 'holo']) {
    if (owned.get(key) === false && spare.length) { owned.set(key, true); spare.shift(); }
  }
  return owned;
}

/** Прогресс мастер-сета: { have, total, known } — known: у скольких карт есть данные об отделках. */
export function masterProgress(cards, variantsByCard) {
  let have = 0, total = 0, known = 0;
  for (const card of cards) {
    const owned = ownedSlots(card, variantsByCard.get(card.id) || []);
    if (!owned.has('*')) known++;
    total += owned.size;
    for (const v of owned.values()) if (v) have++;
  }
  return { have, total, known };
}
