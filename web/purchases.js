import { dexList } from './core.js';
import { t } from './i18n.js';

export const PACK_COMPOSITION_SOURCE = 'https://support.pokemon.com/hc/en-us/articles/360000981613-What-can-I-expect-in-a-Pok%C3%A9mon-Trading-Card-Game-booster-pack';
export const RATES_151_SOURCE = 'https://www.tcgplayer.com/content/article/Pok%C3%A9mon-TCG-Scarlet-Violet%E2%80%94151-Pull-Rates/b237df74-fbb0-40d0-9e13-d69ee6e804d9/';

const STANDARD_PACK_SETS = new Set([
  'sv1', 'sv2', 'sv3', 'sv3pt5', 'sv4', 'sv5', 'sv6', 'sv7', 'sv8', 'sv9', 'sv10',
  'me1', 'me2', 'me3', 'me4', 'me5', 'me6',
]);
const NON_BOOSTER_SETS = new Set(['sve', 'swsh12pt5gg', 'me55c', 'cel25c']);
const BOOSTER_SUBSETS = {
  me55: 'me55c', cel25: 'cel25c', swsh12pt5: 'swsh12pt5gg',
  swsh9: 'swsh9tg', swsh10: 'swsh10tg', swsh11: 'swsh11tg', swsh12: 'swsh12tg',
};
const BASIC_SLOTS = [['Common', 4], ['Uncommon', 3]];
const MEASURED_CATEGORIES = {
  sv3pt5: [
    ['Double Rare', 12, 0.1328],
    ['Ultra Rare', 16, 0.0644],
    ['Illustration Rare', 16, 0.085],
    ['Special Illustration Rare', 7, 0.0311],
    ['Hyper Rare', 3, 0.0194],
  ],
};

export function isBoosterCandidate(set) {
  return !NON_BOOSTER_SETS.has(set.id) && !/promo|trainer kit|galarian gallery|trainer gallery/i.test(set.name);
}

export function boosterContents(set, setMap, catalog) {
  const subsetId = BOOSTER_SUBSETS[set.id];
  const subset = subsetId ? setMap.get(subsetId) : null;
  const total = subsetId && !subset ? 0 : set.total + (subset?.total || 0);
  const cards = catalog.filter(card => card.set_id === set.id || card.set_id === subsetId);
  return { set: { ...set, total }, cards };
}

export function missingDex(card, dexQty) {
  return card ? dexList(card.dex).filter(id => id > 0 && !dexQty.get(id)) : [];
}

function missChance(total, wanted, draws) {
  if (total - wanted < draws) return 0;
  let chance = 1;
  for (let i = 0; i < draws; i++) chance *= (total - wanted - i) / (total - i);
  return chance;
}

/**
 * Evaluating a set's pack for the living dex. Optional opts (a compatible extension):
 *   owned — a Map card_id → qty (for the set's missing cards), price — card → price in euros.
 * expected — per-pack averages over confirmed slots (7 common/uncommon slots and measured categories),
 * only with a complete catalog and a known slot model; otherwise null.
 */
export function evaluateBooster(set, cards, dexQty, opts = {}) {
  const species = new Set(), basicSpecies = new Set(), categories = new Map();
  const owned = opts.owned || null, priceOf = opts.price || null;
  for (const card of cards) {
    const rarity = card.rarity;
    const missing = missingDex(card, dexQty);
    const count = categories.get(rarity) || { total: 0, wanted: 0, absent: 0, value: 0, priced: 0 };
    count.total++;
    if (missing.length) count.wanted++;
    if (owned && !(owned.get(card.id) > 0)) count.absent++;
    const price = priceOf ? Number(priceOf(card)) || 0 : 0;
    if (price > 0) { count.value += price; count.priced++; }
    categories.set(rarity, count);
    for (const id of missing) {
      species.add(id);
      if (rarity === 'Common' || rarity === 'Uncommon') basicSpecies.add(id);
    }
  }
  const complete = set.total > 0 && cards.length === set.total && new Set(cards.map(card => card.id)).size === set.total &&
    cards.every(card => card.rarity && (card.supertype !== 'Pokémon' || dexList(card.dex).some(id => id > 0)));
  let basicChance = null;
  if (complete && STANDARD_PACK_SETS.has(set.id) &&
      BASIC_SLOTS.every(([rarity, draws]) => categories.get(rarity)?.total >= draws)) {
    let miss = 1;
    for (const [rarity, draws] of BASIC_SLOTS) {
      const { total, wanted } = categories.get(rarity);
      miss *= missChance(total, wanted, draws);
    }
    basicChance = 1 - miss;
  }
  const measured = [];
  if (complete) {
    for (const [rarity, expected, rate] of MEASURED_CATEGORIES[set.id] || []) {
      const count = categories.get(rarity);
      if (count?.total === expected && count.wanted) {
        measured.push({ rarity, ...count, chance: rate * count.wanted / count.total });
      }
    }
  }
  let expected = null;
  if (basicChance !== null) {
    // The expected number of cards of each category in a pack: common/uncommon slots and measured frequencies.
    const rated = (MEASURED_CATEGORIES[set.id] || []).filter(([rarity, total]) => categories.get(rarity)?.total === total);
    const slots = [...BASIC_SLOTS, ...rated.map(([rarity, , rate]) => [rarity, rate])];
    expected = { species: 0, setCards: 0, value: 0, priced: 0, cards: 0 };
    for (const [rarity, draws] of slots) {
      const count = categories.get(rarity);
      if (!count?.total) continue;
      expected.species += draws * count.wanted / count.total;
      expected.setCards += draws * count.absent / count.total;
      expected.value += draws * count.value / count.total;   // cards without a price count as zero
      expected.priced += count.priced; expected.cards += count.total;
    }
    expected.measured = rated.length > 0;
  }
  return { species, basicSpecies, complete, basicChance, measured, expected };
}

/**
 * Booster comparison. rows — [{ key, result (evaluateBooster with opts), price (€ per pack or null), qty }].
 * Value per euro is computed only for packs with a slot model and a price; the best has more new species
 * per euro, on a tie — more missing set cards per euro. Without prices — by value per pack.
 */
export function compareBoosters(rows) {
  const out = rows.map(row => {
    const qty = Math.max(1, Math.floor(Number(row.qty) || 1));
    const e = row.result?.expected || null, price = row.price ?? null;
    const perEuro = e && price > 0 ? { species: e.species / price, setCards: e.setCards / price, value: e.value / price } : null;
    return { ...row, qty, expected: e, total: price !== null ? price * qty : null,
      totalSpecies: e ? e.species * qty : null, totalSetCards: e ? e.setCards * qty : null, perEuro, best: false };
  });
  const byEuro = out.filter(row => row.perEuro);
  const basis = byEuro.length ? 'price' : out.some(row => row.expected) ? 'pack' : null;
  const pool = basis === 'price' ? byEuro : out.filter(row => row.expected);
  const metric = row => basis === 'price' ? [row.perEuro.species, row.perEuro.setCards] : [row.expected.species, row.expected.setCards];
  let best = null;
  for (const row of pool) {
    const [a, b] = metric(row);
    if (a <= 0 && b <= 0) continue;
    if (!best || a > metric(best)[0] + 1e-12 || (Math.abs(a - metric(best)[0]) <= 1e-12 && b > metric(best)[1])) best = row;
  }
  if (best) best.best = true;
  return { rows: out, basis, best: best?.key ?? null };
}

export function purchasePrice(value) {
  const text = String(value).trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return null;
  const price = Number(text);
  return Number.isFinite(price) ? price : null;
}

export function evaluateLot(items, dexQty, price) {
  const species = new Set(), unresolved = [], matched = [];
  for (const item of items) {
    if (!item.card || item.alts?.length) {
      unresolved.push({ line: item.line, reason: item.error || t('lot.ambiguous') });
      continue;
    }
    matched.push(item.card);
    for (const id of missingDex(item.card, dexQty)) species.add(id);
  }
  return { species, matched, unresolved, perSpecies: price !== null && species.size ? price / species.size : null };
}
