import { dexList } from './core.js';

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

function missingDex(card, dexQty) {
  return card ? dexList(card.dex).filter(id => id > 0 && !dexQty.get(id)) : [];
}

function missChance(total, wanted, draws) {
  if (total - wanted < draws) return 0;
  let chance = 1;
  for (let i = 0; i < draws; i++) chance *= (total - wanted - i) / (total - i);
  return chance;
}

export function evaluateBooster(set, cards, dexQty) {
  const species = new Set(), basicSpecies = new Set(), categories = new Map();
  for (const card of cards) {
    const rarity = card.rarity;
    const missing = missingDex(card, dexQty);
    const count = categories.get(rarity) || { total: 0, wanted: 0 };
    count.total++;
    if (missing.length) count.wanted++;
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
  return { species, basicSpecies, complete, basicChance, measured };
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
      unresolved.push({ line: item.line, reason: item.error || 'подходит несколько карт' });
      continue;
    }
    matched.push(item.card);
    for (const id of missingDex(item.card, dexQty)) species.add(id);
  }
  return { species, matched, unresolved, perSpecies: price !== null && species.size ? price / species.size : null };
}
