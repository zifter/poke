// Species value: what the cards of one species cost in general, from the catalog prices on the device. No requests,
// nothing stored. A pure module without the DOM and storage; tests in Node import it.
//
// The value is the median price of all cards of the species: half of its cards cost more, half cost less. One very
// expensive card does not make a species valuable, and a flood of cheap reprints or one broken price does not move it.
// The dearest card and the number of cards above a threshold are given next to it.

import { dexList } from './core.js';
import { snapshotTime, STALE_DAYS } from './price-basis.js';

const DAY_MS = 864e5;
/** Cardmarket's trend and 30-day average normally stay close; a wider gap means one of them is broken (a €0.02 trend). */
export const MAX_SPREAD = 4;
/** A price this much older than the newest one in the catalog is left out: the card dropped out of the price updates. */
export const OUTDATED_DAYS = 365;

const amount = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;

/** The median of a non-empty list. */
export function median(values) {
  const v = [...values].sort((a, b) => a - b), mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * A card's regular printing in euros, 0 without a price. The same order as the app's estimate (trend, 30-day average,
 * TCGplayer × rate), except when the trend and the average disagree more than MAX_SPREAD times: then the middle of the
 * trend, the average and a third opinion (TCGplayer, otherwise the lowest listing); without one — the lower of the two.
 */
export function steadyPrice(card, usdEur) {
  const trend = amount(card.cm_trend), avg = amount(card.cm_avg30), usd = amount(card.tcg_market) * usdEur;
  if (trend && avg && Math.max(trend, avg) > MAX_SPREAD * Math.min(trend, avg)) {
    const third = usd || amount(card.cm_low);
    return third ? median([trend, avg, third]) : Math.min(trend, avg);
  }
  return trend || avg || usd;
}

/** Most valuable first; equal medians — by the dearest card, then by number. */
const byValue = (a, b) => b.median - a.median || b.top.eur - a.top.eur || a.dex - b.dex;

/**
 * Map: species number → { dex, median, top: { card, eur }, over, priced, total, old, rank }. Amounts are in euros.
 * over — cards at or above the threshold; priced of total — cards that take part; old — how many of those prices are
 * older than STALE_DAYS; rank — the place by median, 1 is the most valuable. Species without a single price are left out.
 * A card of several species counts for each of them.
 */
export function speciesValues(catalog, { usdEur = 0.92, threshold = 10, now = Date.now() } = {}) {
  const rows = [];
  let newest = 0;
  for (const card of catalog) {
    const species = new Set(dexList(card.dex));
    if (!species.size) continue;
    const eur = steadyPrice(card, usdEur), at = eur ? snapshotTime(card) : 0;
    if (at > newest) newest = at;
    rows.push({ card, species, eur, at });
  }
  const groups = new Map();
  for (const { card, species, eur, at } of rows) {
    // The cutoff is relative to the newest price, so a device offline for a year keeps its values. An undated price stays.
    const usable = eur && !(at && newest - at > OUTDATED_DAYS * DAY_MS);
    for (const dex of species) {
      if (!groups.has(dex)) groups.set(dex, { dex, prices: [], top: null, over: 0, total: 0, old: 0 });
      const g = groups.get(dex);
      g.total++;
      if (!usable) continue;
      g.prices.push(eur);
      if (!g.top || eur > g.top.eur) g.top = { card, eur };
      if (eur >= threshold) g.over++;
      if (!at || now - at > STALE_DAYS * DAY_MS) g.old++;
    }
  }
  const list = [...groups.values()].filter(g => g.prices.length)
    .map(({ prices, ...g }) => ({ ...g, median: median(prices), priced: prices.length })).sort(byValue);
  return new Map(list.map((g, i) => [g.dex, { ...g, rank: i + 1 }]));
}

/** What the user's copies cost per species: species number → { eur, copies, unpriced }. price(row) — one copy in euros. */
export function ownedValues(cards, price) {
  const out = new Map();
  for (const row of cards) {
    const qty = amount(row.qty);
    if (!qty) continue;
    const eur = price(row);
    for (const dex of new Set(dexList(row.dex))) {
      const v = out.get(dex) || { eur: 0, copies: 0, unpriced: 0 };
      v.copies += qty;
      if (eur) v.eur += eur * qty; else v.unpriced += qty;
      out.set(dex, v);
    }
  }
  return out;
}

export const DEX_SORTS = ['number', 'high', 'low', 'top', 'mine'];

/** Dex entries [number, name, generation] in the chosen order; species without the value being sorted by go last, by number. */
export function sortSpecies(list, sort, values, mine = new Map()) {
  if (sort === 'number') return list;
  const key = sort === 'mine' ? d => mine.get(d[0])?.eur || 0 : sort === 'top' ? d => values.get(d[0])?.top.eur || 0
    : d => values.get(d[0])?.rank || 0;
  const direction = sort === 'high' ? 1 : -1;
  return [...list].sort((a, b) => {
    const x = key(a), y = key(b);
    return !x || !y ? !x - !y || a[0] - b[0] : direction * (x - y) || a[0] - b[0];
  });
}
