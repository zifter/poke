import { basicEnergyName, foldName } from './core.js';

const DEX_KINDS = {
  trainers: ['supporter'],
  stadiums: ['stadium'],
  items: ['item', 'tool'],
  energies: ['basicEnergy', 'specialEnergy'],
};

/** Illustrators: a group per name (ignoring case and diacritics); cards without an illustrator are left out. */
function illustratorDex(catalog) {
  const groups = new Map();
  for (const card of catalog) {
    const name = String(card.illustrator || '').trim();
    if (!name) continue;
    const key = 'illustrator:' + foldName(name);
    if (!groups.has(key)) groups.set(key, { key, name, kind: 'illustrator', uncatalogedCharacter: false, cards: [], team: [] });
    groups.get(key).cards.push(card);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

export const illustratorKey = name => 'illustrator:' + foldName(name);

export function thematicDex(catalog, section) {
  if (section === 'illustrators') return illustratorDex(catalog);
  const groups = new Map(), kinds = DEX_KINDS[section];
  for (const card of catalog) {
    if (!kinds.includes(card.dex_kind)) continue;
    const character = String(card.trainer_character || '').trim();
    const uncatalogedCharacter = section === 'trainers' && !character;
    const name = character && section === 'trainers' ? character :
      card.dex_kind === 'basicEnergy' ? basicEnergyName(card.name) || card.name : card.name;
    const prefix = uncatalogedCharacter ? 'unknown:' : section === 'energies' ? card.dex_kind + ':' : '';
    const key = prefix + foldName(name);
    if (!groups.has(key)) groups.set(key, { key, name, kind: card.dex_kind, uncatalogedCharacter, cards: [], team: [] });
    const group = groups.get(key);
    if (card.dex_kind === 'tool') group.kind = 'tool';
    group.cards.push(card);
  }
  if (section === 'trainers') {
    for (const card of catalog) {
      if (foldName(card.supertype) !== 'pokemon') continue;
      const owner = card.name.match(/^(.+?)[’']s\s/)?.[1];
      if (owner) groups.get(foldName(owner))?.team.push(card);
    }
  }
  return [...groups.values()].sort((a, b) =>
    Number(a.uncatalogedCharacter) - Number(b.uncatalogedCharacter) || a.name.localeCompare(b.name, 'en'));
}
