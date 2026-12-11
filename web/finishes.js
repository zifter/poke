// Card finishes and the master set. The finishes catalog column (Apps Script, TCGdex variants_detailed):
// "normal|reverse|reverse.pokeball:0.25:0.28:0.02:0.3". The finish key is the variant value of a collection row:
// normal / holo / reverse — the old variants; special ones — type, foil, print-* (subtype), stamp-* (stamps), size, joined by dots.
// Prices of special finishes separated by ":" — CM trend, CM 30-day average, CM low, TCGplayer market (USD).

import { t } from './i18n.js';

export const BASE_FINISHES = ['normal', 'holo', 'reverse'];
/** Old variant values: labels from the dictionary (variant.* capitalized, v.* lowercase). */
export const VARIANT_IDS = ['normal', 'holo', 'reverse', 'promo'];
const KNOWN_PARTS = ['pokeball', 'masterball', 'cosmos', 'gold', 'league', 'jumbo'];
const KEY = /^(normal|holo|reverse)(\.[a-z0-9-]+)+$/;

const cache = new Map();
const num = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;

/** Card finishes from the catalog: [{ key, tier, price: { cm_trend, cm_avg30, cm_low, tcg_market } | null }]; no data — []. */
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

/** base — normal/holo/reverse; master — a special finish (foil) of standard size without a stamp or subtype; grand — the rest. */
export function finishTier(key) {
  if (BASE_FINISHES.includes(key)) return 'base';
  const parts = String(key).split('.').slice(1);
  return parts.some(p => p.startsWith('stamp-') || p.startsWith('print-') || p === 'jumbo') ? 'grand' : 'master';
}

export const isFinishKey = value => KEY.test(String(value || ''));
const human = value => String(value).replace(/-/g, ' ');

/** A variant label: old ones from the dictionary, special ones — "Reverse · Poké Ball", "Holo · Stamp: set logo"; otherwise as is. */
export function finishLabel(value, lower = false) {
  if (VARIANT_IDS.includes(value)) return t((lower ? 'v.' : 'variant.') + value);
  if (!isFinishKey(value)) return value || '—';
  const [type, ...parts] = String(value).split('.');
  return [t((lower ? 'v.' : 'variant.') + type), ...parts.map(part =>
    KNOWN_PARTS.includes(part) ? t('finish.' + part)
      : part.startsWith('stamp-') ? t('finish.stamp', { name: human(part.slice(6)) })
        : part.startsWith('print-') ? human(part.slice(6)) : human(part))].join(' · ');
}

/** The price of a special finish in euros: CM trend, otherwise CM average, otherwise TCGplayer × rate; none — 0 (not the regular version's price). */
export function finishPrice(card, key, usdEur) {
  const finish = finishesOf(card).find(f => f.key === key);
  const p = finish?.price;
  if (!p) return { eur: 0, src: '' };
  if (p.cm_trend) return { eur: p.cm_trend, src: 'CM' };
  if (p.cm_avg30) return { eur: p.cm_avg30, src: 'CM avg30' };
  if (p.tcg_market) return { eur: p.tcg_market * usdEur, src: 'TCG≈' };
  return { eur: 0, src: '' };
}

/** A card's master set slots: finishes of the base and master tiers; without data — one "any variant" slot ('*'). */
export function masterSlots(card) {
  const list = finishesOf(card).filter(f => f.tier !== 'grand').map(f => f.key);
  return list.length ? list : ['*'];
}

/**
 * Which of the card's slots are filled by the variants of collection rows (qty > 0).
 * An exact match fills; the remaining normal / holo / promo fill an unfilled normal or holo
 * (a holo rarity is often recorded as "regular"); reverse — only reverse.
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

/** Master set progress: { have, total, known } — known: how many cards have finish data. */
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
