// Importing a collection from a CSV file of another app or from our own export (OpenSpec csv-import).
// Pure logic without the DOM: decoding, CSV parsing, format detection, matching to the catalog, the plan and the undo.
// The file never leaves the device and its text is untrusted: it is only compared, cut to a length and shown escaped.
// A row is added only when the set, the number, the name and the finish agree with the catalog; anything else goes to
// the user with a reason. Column layouts and where they were confirmed: openspec/changes/csv-import/design.md.
import { S, foldName, nameScore, NAME_OK, numberInSet, newRow, dexList } from './core.js';
import { BASE_FINISHES, VARIANT_IDS, finishesOf, isFinishKey } from './finishes.js';

export const MAX_BYTES = 20 << 20, MAX_ROWS = 50000, MAX_QTY = 9999;
const TEXT_MAX = 500;

// ---------- File → table ----------

/** File bytes → text: UTF-8, UTF-16 by its BOM or zero bytes, otherwise Windows-1252 (an old Excel "CSV"). Throws 'zip' or 'binary'. */
export function decodeText(bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3) throw Error('zip');
  const as = (label, fatal = false) => new TextDecoder(label, { fatal }).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be');
  const head = bytes.subarray(0, 400);
  const zeros = parity => head.filter((byte, i) => i % 2 === parity && byte === 0).length;
  if (zeros(1) > head.length / 4) return as('utf-16le');
  if (zeros(0) > head.length / 4) return as('utf-16be');
  if (head.includes(0)) throw Error('binary');
  try { return as('utf-8', true); } catch { return as('windows-1252'); }
}

/** The delimiter that occurs most often outside quotes in the header line. */
function delimiterOf(text) {
  const counts = new Map([[',', 0], [';', 0], ['\t', 0], ['|', 0]]);
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

/** CSV text (RFC 4180, any of four delimiters, an optional Excel "sep=" line) → [{ line, cells }]; empty lines are dropped. */
export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  let at = 0, line = 1, delimiter = '';
  const sep = text.match(/^"?sep=(.)"?[ \t]*(?:\r\n|\n|\r)/i);
  if (sep) { delimiter = sep[1]; at = sep[0].length; line = 2; }
  delimiter ||= delimiterOf(text.slice(at));
  const rows = [];
  let cells = [], cell = '', quoted = false, start = line;
  const endRow = () => {
    cells.push(cell); cell = '';
    if (cells.some(value => value.trim())) rows.push({ line: start, cells });
    if (rows.length > MAX_ROWS + 1) throw Error('rows');
    cells = [];
  };
  for (; at < text.length; at++) {
    const ch = text[at];
    if (quoted) {
      if (ch === '"' && text[at + 1] === '"') { cell += '"'; at++; }
      else if (ch === '"') quoted = false;
      else { if (ch === '\n') line++; cell += ch; }
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (ch === delimiter) { cells.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[at + 1] === '\n') at++;
      endRow(); line++; start = line;
    } else cell += ch;
  }
  endRow();
  return rows;
}

// ---------- Formats ----------

/** Lowercase words without accents and punctuation: "HS—Triumphant" → "hs triumphant". */
const fold = value => foldName(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clip = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, TEXT_MAX);

// Fields a column can be mapped to by hand, in the order of the form, with the header words that suggest them.
export const FIELDS = {
  name: ['name', 'card name', 'product name', 'card', 'title'],
  set: ['set', 'set name', 'expansion', 'expansion name', 'edition', 'series'],
  code: ['set code', 'set id', 'code', 'expansion code'],
  number: ['number', 'card number', 'collector number', 'no', 'card no', 'num'],
  qty: ['quantity', 'qty', 'count', 'amount', 'copies', 'owned'],
  finish: ['variant', 'finish', 'printing', 'foil', 'variance', 'card variant', 'version'],
  condition: ['condition', 'card condition'],
  language: ['language', 'lang', 'card language'],
  grade: ['grade', 'grading'],
};

/*
 * need — headers that identify the format; map — field → header; read — whatever a plain mapping cannot express.
 * Layouts change over time (columns are added), so headers are found by name, never by position.
 */
export const FORMATS = [
  { id: 'poke', name: 'Poke', need: ['card_id', 'set_code', 'variant', 'quantity', 'in_binder'],
    map: { id: 'card_id', name: 'name', set: 'set_name', code: 'set_code', number: 'number', qty: 'quantity', finish: 'variant',
      condition: 'condition', cost: 'purchase_price_eur', note: 'note', date: 'added_at', binder: 'binder_id' },
    // The export puts an apostrophe before text a spreadsheet would run as a formula.
    read: row => { for (const key of ['name', 'note']) row[key] = row[key].replace(/^'(?=[=+\-@])/, ''); row.currency = 'EUR'; } },
  { id: 'collectr', name: 'Collectr', need: ['portfolio name', 'category', 'product name', 'card number', 'variance', 'quantity'],
    map: { name: 'product name', set: 'set', number: 'card number', qty: 'quantity', finish: 'variance', condition: 'card condition',
      grade: 'grade', cost: 'average cost paid', note: 'notes', date: 'date added', game: 'category', watch: 'watchlist' },
    read: row => {
      if (/^true$/i.test(row.watch)) row.skip = 'wanted';
      // The Japanese set has the name of the English "SV: 151".
      if (fold(row.set) === 'pokemon 151') row.language = 'Japanese';
    } },
  { id: 'tcgplayer', name: 'TCGplayer', need: ['quantity', 'simple name', 'set', 'card number', 'printing', 'product id'],
    // "Set Code" is TCGplayer's own and not unique (RR is two sets), so only the name is used.
    map: { name: 'name', set: 'set', number: 'card number', qty: 'quantity', finish: 'printing', condition: 'condition', language: 'language' } },
  { id: 'tcgcollector', name: 'TCG Collector', need: ['tcg region', 'expansion', 'card number', 'card name', 'card variant'],
    map: { name: 'card name', set: 'expansion', number: 'card number', qty: 'quantity', finish: 'card variant',
      condition: 'card condition', language: 'card language', note: 'note', region: 'tcg region' },
    read: row => { if (row.region && fold(row.region) !== 'international') row.language ||= row.region; } },
  { id: 'pricecharting', name: 'PriceCharting', need: ['product-name', 'console-name', 'include-string', 'quantity'],
    map: { name: 'product-name', set: 'console-name', qty: 'quantity', grade: 'include-string', cost: 'cost-basis-in-pennies',
      note: 'notes', date: 'date-purchased', entered: 'date-entered', grader: 'grading-company' },
    // "Rubber Gloves [Reverse Holo] #156" in "Pokemon Astral Radiance"; prices are in cents and the row's cost is for the whole row.
    read: row => {
      const game = row.set.match(/^pok[eé]mon\s+(.*)$/i);
      if (game) row.set = game[1]; else row.game = row.set || '—';
      const number = row.name.match(/#\s*([\w-]+)/);
      row.number = number ? number[1] : '';
      row.name = row.name.replace(/#\s*[\w-]+/, ' ');
      row.finish = 'regular';
      row.cost = Number(row.cost) > 0 && Number(row.qty) > 0 ? String(Number(row.cost) / 100 / Number(row.qty)) : '';
      row.date ||= row.entered;
      if (row.grader && !row.grade) row.grade = row.grader;
    } },
  { id: 'dragonshield', name: 'Dragon Shield', need: ['folder name', 'quantity', 'trade quantity', 'card name', 'set code', 'card number', 'printing'],
    map: { name: 'card name', set: 'set name', code: 'set code', number: 'card number', qty: 'quantity', finish: 'printing',
      condition: 'condition', language: 'language', cost: 'price bought', date: 'date bought' } },
  { id: 'sorted', name: 'Sorted', need: ['list type', 'list name', 'collection', 'quantity', 'card name', 'set code', 'card number', 'printing'],
    map: { name: 'card name', set: 'set name', code: 'set code', number: 'card number', qty: 'quantity', finish: 'printing',
      condition: 'condition', language: 'language', cost: 'price bought', date: 'date bought', game: 'collection', list: 'list type' },
    read: row => {
      if (row.game === 'pok') row.game = '';
      if (row.list && !/^(folder|binder)$/i.test(row.list)) row.reason = 'list';
    } },
];
/** Apps offered in the interface, without our own export. */
export const APP_NAMES = FORMATS.slice(1).map(format => format.name);

const headerKey = value => String(value).trim().toLowerCase().replace(/\s+/g, ' ');

/** { format, columns } by the header row; format is null for an unknown layout. Throws 'wishlist' / 'incoming' for our other exports. */
export function detectFormat(cells) {
  const columns = new Map();
  cells.forEach((cell, i) => { const key = headerKey(cell); if (key && !columns.has(key)) columns.set(key, i); });
  const has = (...keys) => keys.every(key => columns.has(key));
  if (has('card_id', 'max_price_eur', 'priority')) throw Error('wishlist');
  if (has('card_id', 'in_transit', 'order_id')) throw Error('incoming');
  return { columns, format: FORMATS.find(format => has(...format.need)) || null };
}

/** A first guess for mapping columns by hand: field → column index or -1. */
export function guessMapping(cells) {
  const keys = cells.map(fold), taken = new Set();
  return Object.fromEntries(Object.entries(FIELDS).map(([field, words]) => {
    const at = words.map(word => keys.findIndex((key, i) => key === word && !taken.has(i))).find(i => i >= 0) ?? -1;
    if (at >= 0) taken.add(at);
    return [field, at];
  }));
}

const number = value => {
  let text = String(value ?? '').replace(/[^\d.,-]/g, '');
  // The last separator is the decimal one: "1,055.48", "1.055,48", "12,5".
  const comma = text.lastIndexOf(','), dot = text.lastIndexOf('.');
  if (comma > dot && (dot >= 0 || !/^-?\d{1,3}(,\d{3})+$/.test(text))) text = text.replace(/\./g, '').replace(',', '.');
  else text = text.replace(/,/g, '');
  return text && Number.isFinite(Number(text)) ? Number(text) : NaN;
};

function dateOf(value) {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const time = m ? Date.UTC(m[1], m[2] - 1, m[3], 12) : NaN;
  return time > Date.UTC(1996, 0, 1) && time <= Date.now() + 864e5 ? Math.min(time, Date.now()) : 0;
}

/** Tables below are looked up by text from the file: "constructor" must not find a property of Object. */
const lookup = (table, key) => Object.hasOwn(table, key) ? table[key] : undefined;

const CONDITIONS = { mint: 'NM', 'near mint': 'NM', nearmint: 'NM', nm: 'NM', m: 'NM', excellent: 'LP', ex: 'LP', 'lightly played': 'LP',
  'light played': 'LP', lightplayed: 'LP', lp: 'LP', good: 'MP', gd: 'MP', 'moderately played': 'MP', played: 'MP', mp: 'MP', pl: 'MP',
  'heavily played': 'HP', hp: 'HP', damaged: 'DMG', poor: 'DMG', dmg: 'DMG', po: 'DMG' };

/** Table rows → card rows of one shape. columns: field → index for a hand-made mapping, or a detected format. */
export function readRows(table, { format, columns, mapping }) {
  const at = mapping || Object.fromEntries(Object.entries(format.map).map(([field, header]) => [field, columns.get(header) ?? -1]));
  return table.slice(1).map(({ line, cells }) => {
    const row = { line, name: '', set: '', code: '', number: '', finish: '', condition: '', grade: '', note: '', language: '', game: '', cost: '' };
    for (const [field, i] of Object.entries(at)) if (i >= 0) row[field] = clip(cells[i]);
    format?.read?.(row);
    const label = { name: row.name, set: row.set || row.code, number: row.number, finish: row.finish === 'regular' ? '' : row.finish, grade: row.grade };
    const qty = at.qty >= 0 ? number(row.qty) : 1;
    const cost = number(row.cost);
    return { ...row, label, qty, cost: cost > 0 ? cost : 0, addedAt: dateOf(row.date),
      condition: format?.id === 'poke' ? row.condition || 'NM' : lookup(CONDITIONS, fold(row.condition)) || 'NM' };
  });
}

// ---------- Matching ----------

const PROMOS = ['mep', 'svp', 'swshp', 'smp', 'xyp', 'bwp', 'hsp', 'dpp', 'np', 'basep'];
// Folded set names of other apps that differ from ours after the general rules in setIds().
const SET_ALIASES = {
  'base set': ['base1'], 'sm base set': ['sm1'], 'base set unlimited': ['base1'], 'base set shadowless': ['base1'], 'base set 1st edition shadowless': ['base1'],
  'black and white': ['bw1'], 'diamond and pearl': ['dp1'], 'heartgold soulsilver': ['hgss1'], expedition: ['ecard1'], rumble: ['ru1'],
  'ruby and sapphire': ['ex1'], 'mega evolution energies': ['mee'], 'detective pikachu': ['det1'], 'best of promos': ['bp'], 'shiny vault': ['sma', 'swsh45sv'],
  'generations radiant collection': ['g1'], 'legendary treasures radiant collection': ['bw11'], 'legendary treasures radiant collections': ['bw11'],
  'trainer kit 1 latias latios': ['tk1a', 'tk1b'], 'trainer kit 2 plusle minun': ['tk2a', 'tk2b'],
  promo: PROMOS, 'mega evolution promo': ['mep'], 'scarlet violet promo': ['svp'], 'sv promo': ['svp'], 'sword shield promo': ['swshp'],
  'sun moon promo': ['smp'], 'sm promo': ['smp'], 'xy promo': ['xyp'], 'black and white promo': ['bwp'], 'black white promo': ['bwp'],
  'hgss promo': ['hsp'], 'diamond and pearl promo': ['dpp'], 'nintendo promo': ['np'], 'wotc promo': ['basep'],
  'mcdonald s 25th anniversary promo': ['mcd21'],
};
const ERA = /^(?:sv|swsh|sm|xy|me|bw|hs|ex|sve|mee)\d*(?:\s*[:–—-]\s*|\s+(?=[A-Z]))/i;

/** Name keys of a set, the most exact first: as written, without the series prefix, promo wording, "Base Set". */
function setKeys(name) {
  const bare = String(name).replace(ERA, '');
  const keys = [];
  for (const text of [name, bare]) {
    const key = fold(text).replace(/^pokemon (?=\S)/, '');
    keys.push(key, key.replace(/ black star promos?$| promo cards$| promos$/, ' promo'), key.replace(/ base set$/, ''),
      key.replace(/^scarlet violet (?=\d)/, ''), key.replace(/^mcdonalds? (?:s )?(?:promos |collection )?(?=\d{4}$)/, 'mcdonald s collection '));
  }
  // "SM Base Set" without its series is another set, the 1999 one.
  return [...new Set(keys)].filter(key => key && (key !== 'base set' || fold(name) === 'base set'));
}

/** The catalog prepared for matching thousands of rows. */
export function catalogIndex(catalog = S.catalog, sets = S.sets) {
  const names = new Map(), codes = new Map(), cards = new Map(), byNumber = new Map(), byName = new Map();
  const push = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };
  for (const set of sets) {
    for (const key of new Set([fold(set.name), ...setKeys(set.name).slice(0, 2)])) push(names, key, set.id);
    for (const code of new Set([set.id, set.code].filter(Boolean).map(c => String(c).toLowerCase()))) push(codes, code, set.id);
    cards.set(set.id, new Map());
  }
  for (const card of catalog) {
    if (!cards.has(card.set_id)) cards.set(card.set_id, new Map());
    const n = numberInSet(card.number ?? '', card.set_id);
    push(cards.get(card.set_id), n, card);
    if (n) push(byNumber, n, card);
    push(byName, fold(card.name), card);
  }
  const ids = [...cards.keys()];
  // Subsets numbered on their own that other apps keep in the main set: swsh9 → swsh9tg, swsh45 → swsh45sv, cel25 → cel25c.
  const family = id => [id, ...(id === 'sm115' ? ['sma'] : ids.filter(x => x.startsWith(id) && /^[a-z]{1,2}$/.test(x.slice(id.length)) && /\d$/.test(id)))];
  return { names, codes, cards, byNumber, byName, family, byId: new Map(catalog.map(c => [c.id, c])), sets: new Map(sets.map(s => [s.id, s])) };
}

/** Catalog set ids for a row; [] — unknown. */
function setIds(row, index) {
  for (const key of setKeys(row.set)) {
    const found = lookup(SET_ALIASES, key)?.filter(id => index.cards.has(id)) || index.names.get(key);
    if (found?.length) return found;
  }
  return row.code ? index.codes.get(row.code.toLowerCase()) || [] : [];
}

const FOREIGN = /\b(?:japan(?:ese)?|chinese|korean|jp|jpn|cn|kr)\b/i;
const isForeign = row => (row.language && !/^(?:en|eng|english)$/i.test(row.language)) ||
  FOREIGN.test(row.set) || /\((?:JP|CN|KR|Japanese|Chinese|Korean)[^)]*\)/i.test(row.name);
const SEALED = /\b(?:booster|blister|elite trainer|etb|box|tin|bundle|display|case|deck|collection|pack|binder|portfolio|sleeves|playmat|coin)\b/i;
const UNGRADED = /^(?:|ungraded|raw|none|no|0|loose)$/i;
// Tags in brackets that say how the card looks or repeat its number, not that it is another print.
const PLAIN_TAG = /^(?:full art|secret(?: rare)?|alternate (?:full )?art|alternate art secret|ultra rare|hyper rare|illustration rare|special illustration rare|character (?:super )?rare|shiny|gold|rainbow rare|radiant collection|trainer gallery|unlimited|energy|team plasma|holo common|(?:\d{4} )?unnumbered|\d+|[a-z]{0,5}\d+[a-z]?)$/;
const TAG_FINISH = { 'poke ball pattern': 'reverse.pokeball', 'pokeball pattern': 'reverse.pokeball', 'master ball pattern': 'reverse.masterball',
  'cosmos holo': 'holo.cosmos', 'cracked ice holo': 'holo.cracked-ice', 'reverse holo': 'reverse', holo: 'holo', '1st edition': 'first',
  'love ball pattern': 'reverse.loveball', 'friend ball pattern': 'reverse.friendball', 'quick ball pattern': 'reverse.quickball',
  'dusk ball pattern': 'reverse.duskball', 'team rocket pattern': 'reverse.team-rocket', 'energy symbol pattern': 'reverse.energy' };
const FINISH_WORDS = { normal: 'normal', 'non holo': 'normal', nonholo: 'normal', nonfoil: 'normal', 'non foil': 'normal', regular: 'regular',
  unlimited: 'regular', holo: 'holo', holofoil: 'holo', 'normal holo': 'holo', 'unlimited holofoil': 'holo', 'unlimited holo': 'holo',
  reverse: 'reverse', 'reverse holo': 'reverse', 'reverse holofoil': 'reverse', reverseholo: 'reverse', reverseholofoil: 'reverse', '1st edition': 'first',
  '1st edition normal': 'normal.stamp-1st-edition', '1st edition holofoil': 'holo.stamp-1st-edition', '1st edition holo': 'holo.stamp-1st-edition',
  'poke ball reverse holo': 'reverse.pokeball', 'master ball reverse holo': 'reverse.masterball', 'cosmos holo': 'holo.cosmos', 'cracked ice holo': 'holo.cracked-ice', promo: '' };

/** "Alolan Exeggutor - 094 (Cosmos Holo)" → { name: 'Alolan Exeggutor', tags: ['cosmos holo'] }. */
function splitName(text) {
  const tags = [];
  const name = String(text).replace(/\(([^)]*)\)|\[([^\]]*)\]/g, (m, a, b) => { tags.push(fold(a ?? b)); return ' '; })
    .replace(/\s+-\s+[A-Z]{0,5}\d+[a-z]?(?:\/\S+)?\s*$/i, ' ').replace(/\s+/g, ' ').trim();
  return { name, tags: tags.filter(Boolean) };
}

/** A tag that is a part of the card's own name in the catalog: "(Professor Sada)", "(Delta Species)" for "Dratini δ". */
const inName = (tag, card) => ` ${fold(card.name)} `.includes(` ${tag.replace(/^delta species$/, 'delta')} `);

/** The finish of a matched card: { variant } or { ask: reason, prefer } when the file and the catalog do not agree on exactly one. */
function finishFor(row, card, tags) {
  const keys = finishesOf(card).map(f => f.key), has = key => !keys.length ? BASE_FINISHES.includes(key) : keys.includes(key);
  const own = row.finish.toLowerCase();
  let want = isFinishKey(own) ? own : lookup(FINISH_WORDS, fold(row.finish)) ?? (fold(row.finish) ? null : '');
  for (const tag of tags) {
    if (lookup(TAG_FINISH, tag)) want = TAG_FINISH[tag];
    else if (!PLAIN_TAG.test(tag) && !inName(tag, card)) return { ask: 'print' };
  }
  if (want === null) return { ask: 'finish' };
  const plain = ['normal', 'holo'].filter(has);
  if (want === 'first') want = ['normal', 'holo'].map(k => k + '.stamp-1st-edition').filter(has).length === 1
    ? ['normal', 'holo'].map(k => k + '.stamp-1st-edition').find(has) : 'first';
  // No finish in the file: certain only if the card exists in a single one.
  if (want === '') return keys.length === 1 ? { variant: keys[0] } : { ask: 'nofinish' };
  if (want === 'regular') {
    const only = plain.length ? plain : keys.filter(key => !key.endsWith('.jumbo'));
    return plain.length || only.length === 1 ? { variant: only[0] } : { ask: 'finish' };
  }
  if (has(want)) return { variant: want };
  // "Holofoil" of a card printed only as gold or cosmos holo: the catalog names the same finish more precisely.
  const precise = BASE_FINISHES.includes(want) ? keys.filter(key => key.startsWith(want + '.')) : [];
  return precise.length === 1 ? { variant: precise[0] } : { ask: 'finish', prefer: BASE_FINISHES.includes(want) ? want : '' };
}

const cardOptions = (cards, row, tags) => cards.slice(0, 12).map(card => ({ card, variant: suggested(finishFor(row, card, tags), card) }));
export const finishKeys = card => finishesOf(card).map(f => f.key).concat(finishesOf(card).length ? [] : BASE_FINISHES);
/** The regular version of a card, only as a suggestion to confirm. */
const defaultFinish = card => { const keys = finishKeys(card); return ['normal', 'holo'].find(k => keys.includes(k)) || keys[0]; };

const suggested = (finish, card) => finish.variant || finish.prefer || defaultFinish(card);

/**
 * One row against the catalog: { row, card, variant } — certain; { row, reason, options, suggest } — for the user to decide
 * (suggest: the first option is the only plausible card); { row, reason, final: true } — not a card for this collection.
 */
export function matchRow(row, index) {
  const final = reason => ({ row, reason, final: true });
  const ask = (reason, options = [], suggest = false) => ({ row, reason, options, suggest: suggest && options.length > 0 });
  if (row.skip) return final(row.skip);
  if (row.game && fold(row.game) !== 'pokemon') return final('game');
  if (row.qty === 0) return final('zero');
  if (!Number.isInteger(row.qty) || row.qty < 0 || row.qty > MAX_QTY) return final('qty');
  if (row.id) {
    const card = index.byId.get(row.id);
    const known = VARIANT_IDS.includes(row.finish) || isFinishKey(row.finish);
    if (card && known && nameScore(row.name || card.name, card.name) >= NAME_OK) return { row, card, variant: row.finish };
  }
  if (isForeign(row)) return ask('language');
  const { name, tags } = splitName(row.name);
  const [digits, total] = row.number.split('/').map(part => part.trim());
  const ids = setIds(row, index), graded = !UNGRADED.test(row.grade.trim());
  if (!digits && SEALED.test(row.name) && !/\benergy\b/i.test(row.name)) return final('sealed');
  const score = card => name ? nameScore(name, card.name.replace(/[★☆]/g, ' star ')) : 1;
  const best = cards => {
    const good = cards.map(card => [card, score(card)]).filter(x => x[1] >= NAME_OK).sort((a, b) => b[1] - a[1]);
    // "Promo" without saying which: only the exact name counts.
    return good.filter(x => x[1] === (ids.length > 2 ? 1 : good[0][1])).map(x => x[0]);
  };
  // "SWSH136": the prefix printed on a promo names its set, whatever box the app files it under.
  const promo = digits ? PROMOS.filter(id => /^[A-Z]{2,5}\d/i.test(digits) && /^\d/.test(numberInSet(digits, id)))
    .flatMap(id => index.cards.get(id)?.get(numberInSet(digits, id)) || []) : [];
  const inSets = list => digits ? list.flatMap(id => index.cards.get(id)?.get(numberInSet(digits, id)) || []) : [];
  if (!ids.length) {
    // Same number, set size and name elsewhere in the catalog is only a hint: the file may mean another print of the card.
    const near = digits ? best(index.byNumber.get(numberInSet(digits, '')) || [])
      : (index.byName.get(fold(name)) || []).filter(card => !String(card.number ?? '').trim());
    const list = Number(total) ? near.filter(card => index.sets.get(card.set_id)?.printed === Number(total)) : near;
    // A special print is not suggested as the ordinary card of another set.
    return ask('set', cardOptions(list, row, tags), Number(total) > 0 && list.length === 1 && finishFor(row, list[0], tags).ask !== 'print');
  }
  let pool = inSets(ids);
  let cards = best(pool);
  if (!cards.length) cards = best(promo);
  if (!cards.length) {
    const wider = inSets([...new Set(ids.flatMap(index.family))]);
    cards = best(wider);
    if (!pool.length) pool = wider;
  }
  if (!cards.length) {
    const same = name ? [...new Set(ids.flatMap(index.family))].flatMap(id => [...(index.cards.get(id)?.values() || [])].flat())
      .filter(card => fold(card.name) === fold(name)) : [];
    // A card without a number in the file (basic energies): the only one of that name in the set.
    if (!digits && same.length === 1) cards = same;
    else {
      // Basic energies are filed under every set by some apps, in the catalog they are a set of their own.
      const twin = same.length || !digits ? [] : (index.byName.get(fold(name)) || []).filter(card => numberInSet(card.number, card.set_id) === numberInSet(digits, card.set_id));
      const likely = [...same, ...twin];
      return ask(pool.length ? 'name' : digits ? 'number' : 'nonumber', cardOptions([...new Set([...likely, ...pool])], row, tags), likely.length === 1);
    }
  }
  if (cards.length > 1) return ask('several', cardOptions(cards, row, tags));
  const card = cards[0], finish = finishFor(row, card, tags);
  const options = () => {
    const first = suggested(finish, card);
    return [first, ...finishKeys(card).filter(key => key !== first)].map(variant => ({ card, variant }));
  };
  if (graded) return ask('graded', options(), true);
  // A finish named in the file that the catalog has no key for gets no suggestion.
  if (finish.ask) return ask(finish.ask, options(), finish.ask !== 'finish' || !!finish.prefer);
  if (row.reason) return ask(row.reason, options(), true);
  return { row, card, variant: finish.variant };
}

export const matchRows = (rows, index = catalogIndex()) => rows.map(row => matchRow(row, index));

// ---------- Plan: what the import changes ----------

/** Finishes that people record interchangeably: a card printed only as holo is often saved as "normal". */
function slotOf(card, variant) {
  if (!['normal', 'holo', 'promo'].includes(variant)) return variant;
  const plain = ['normal', 'holo'].filter(key => finishesOf(card).some(f => f.key === key));
  return plain.length === 1 ? plain[0] : variant;
}

/** Rows of the same card, finish and condition together: cost is the average per copy, the date is the earliest. */
export function groupPicks(picks) {
  const groups = new Map();
  for (const { row, card, variant } of picks) {
    const key = [card.id, variant, row.condition].join('|');
    const g = groups.get(key) || { card, variant, condition: row.condition, qty: 0, paid: 0, priced: 0, addedAt: 0, note: '', binder: '' };
    g.qty += row.qty;
    if (row.cost) { g.paid += row.cost * row.qty; g.priced += row.qty; }
    if (row.addedAt && (!g.addedAt || row.addedAt < g.addedAt)) g.addedAt = row.addedAt;
    g.note ||= row.note; g.binder ||= row.binder || '';
    groups.set(key, g);
  }
  return [...groups.values()];
}

/**
 * How many copies each group adds. mode 'missing' — the file is a full list: a card and finish are topped up to the quantity
 * in the file (conditions together), so importing the same or a newer file again never doubles the collection;
 * 'all' — the copies in the file are added to the owned ones. → [{ ...group, add }], add may be 0.
 */
export function planImport(groups, cards, mode = 'missing') {
  if (mode === 'all') return groups.map(g => ({ ...g, add: g.qty }));
  const owned = new Map(), left = new Map();
  const key = (card, id, variant) => id + '|' + slotOf(card, variant);
  const exact = (id, variant, condition) => [id, variant, condition].join('|');
  const byCard = new Map(groups.map(g => [g.card.id, g.card])), spare = new Map();
  for (const row of cards) {
    if (!(row.qty > 0) || !byCard.has(row.card_id)) continue;
    const k = key(byCard.get(row.card_id), row.card_id, row.variant || 'normal');
    owned.set(k, (owned.get(k) || 0) + row.qty);
    const e = exact(row.card_id, row.variant || 'normal', row.condition || 'NM');
    spare.set(e, (spare.get(e) || 0) + row.qty);
  }
  for (const g of groups) { const k = key(g.card, g.card.id, g.variant); left.set(k, (left.get(k) || 0) + g.qty); }
  for (const [k, n] of left) left.set(k, Math.max(0, n - (owned.get(k) || 0)));
  const out = groups.map(g => ({ ...g, add: 0 }));
  // First the copies whose exact finish and condition are short, then the rest of the shortage.
  for (const exactOnly of [true, false]) for (const g of out) {
    const k = key(g.card, g.card.id, g.variant);
    const short = exactOnly ? g.qty - (spare.get(exact(g.card.id, g.variant, g.condition)) || 0) : g.qty;
    const n = Math.max(0, Math.min(left.get(k), short - g.add));
    g.add += n; left.set(k, left.get(k) - n);
  }
  return out;
}

/** Numbers for the preview: copies to add, cards new to the collection, copies of owned cards, copies the user already has. */
export function planTotals(plan, cards) {
  const owned = new Set(cards.filter(r => r.qty > 0).map(r => r.card_id));
  const sum = list => list.reduce((n, g) => n + g.add, 0), added = plan.filter(g => g.add);
  const file = plan.reduce((n, g) => n + g.qty, 0), copies = sum(added);
  return { file, copies, fresh: new Set(added.filter(g => !owned.has(g.card.id)).map(g => g.card.id)).size,
    extra: sum(added.filter(g => owned.has(g.card.id))), have: file - copies, overlap: plan.some(g => owned.has(g.card.id)) };
}

/**
 * Changed collection rows for core.changeCards. rate: euros per unit of the file's currency, 0 — do not take prices.
 * A row that already has copies only grows: its price, note, date and binder are the user's.
 */
export function importedRows(groups, mode, cards, binders, rate = 0) {
  const existing = new Map();
  for (const row of cards) {
    const key = [row.card_id, row.variant || 'normal', row.condition || 'NM'].join('|');
    if (!existing.has(key) || (row.qty > 0 && !(existing.get(key).qty > 0))) existing.set(key, row);
  }
  const pockets = new Set(cards.filter(r => r.qty > 0 && r.in_binder && !r.binder_id).flatMap(r => dexList(r.dex)));
  const live = new Set(binders.filter(b => !b.deleted).map(b => b.uid));
  return planImport(groups, cards, mode).filter(g => g.add).map(g => {
    const old = existing.get([g.card.id, g.variant, g.condition].join('|'));
    if (old?.qty > 0) return { ...old, qty: old.qty + g.add };
    const row = { ...(old || newRow(g.card, g.variant, g.condition, 0)), qty: g.add };
    if (g.priced && rate) row.price_eur = Math.round(g.paid / g.priced * rate * 100) / 100;
    if (g.note) row.note = g.note;
    if (g.addedAt) row.added_at = g.addedAt;
    // Our own export remembers the binder; a pocket of the Dex binder that is taken stays with its card.
    const dex = dexList(row.dex);
    if (g.binder === 'dex' && dex.length && !dex.some(d => pockets.has(d))) {
      dex.forEach(d => pockets.add(d));
      Object.assign(row, { in_binder: true, binder_id: '', binder_slot: '' });
    } else if (live.has(g.binder)) Object.assign(row, { in_binder: false, binder_id: g.binder, binder_slot: '' });
    return row;
  });
}

// ---------- The log: history of imports, repeated files, undo ----------
// An import is an ordinary 'batch' entry and its undo an 'edit' entry of the activity log; only the group id tells them apart.
// The log's action list is fixed in older versions and in the Apps Script backend, a new action would block their sync.

/** Fingerprint of what the file contains: the same cards re-exported on another day give the same value. */
export function fingerprint(groups) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of groups.map(g => [g.card.id, g.variant, g.condition, g.qty].join('|')).sort().join('\n')) {
    const code = ch.charCodeAt(0);
    a = Math.imul(a ^ code, 2654435761); b = Math.imul(b ^ code, 1597334677);
  }
  return [a, b].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('');
}
export const importGroup = (format, hash, id) => ['import', format, hash, id].join('-');
export const undoGroup = group => 'undo-' + group;
export const isImportGroup = group => /^import-[a-z]+-[0-9a-f]{16}-/.test(group || '');
export const isUndoGroup = group => /^undo-import-/.test(group || '');

/** Imports from the log, newest first: { group, format, hash, at, copies, undone }. */
export function importHistory(activity) {
  const list = new Map(), undone = new Set();
  for (const event of activity) {
    if (isUndoGroup(event.group_id)) undone.add(event.group_id.slice(5));
    if (!isImportGroup(event.group_id)) continue;
    const [, format, hash] = event.group_id.split('-');
    const item = list.get(event.group_id) || { group: event.group_id, format, hash, at: event.occurred_at, copies: 0 };
    for (const c of event.details?.changes || []) item.copies += Math.max(0, (c.after?.qty || 0) - (c.before?.qty || 0));
    list.set(event.group_id, item);
  }
  return [...list.values()].map(item => ({ ...item, undone: undone.has(item.group) })).sort((a, b) => b.at - a.at);
}

/** Rows without the copies an import added. Copies removed since are not taken twice, everything added later stays. */
export function undoneRows(group, activity, cards) {
  const added = new Map();
  for (const event of activity) {
    if (event.group_id !== group) continue;
    for (const c of event.details?.changes || []) added.set(c.uid, Math.max(0, (c.after?.qty || 0) - (c.before?.qty || 0)));
  }
  return cards.filter(row => added.get(row.uid) && row.qty > 0).map(row => {
    const qty = Math.max(0, row.qty - added.get(row.uid));
    return { ...row, qty, ...(qty ? {} : { in_binder: false }) };
  });
}
