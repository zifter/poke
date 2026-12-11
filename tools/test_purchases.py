"""Purchase evaluation checks. A pull.json argument adds a check of the real catalog."""
from pathlib import Path
import subprocess
import sys


root = Path(__file__).resolve().parents[1]
checks = r"""
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { S, setSets, setCatalog, parseLine, resolveItem } from './web/core.js';
import { boosterContents, evaluateBooster, evaluateLot, purchasePrice, compareBoosters } from './web/purchases.js';

const owned = new Map();
const prints = (rarity, numbers) => numbers.map((dex, i) => ({ id: rarity + i, rarity, dex }));
const pack = [
  ...prints('Common', ['25', '', '', '', '']),
  ...prints('Uncommon', ['', '', '', '']),
  ...prints('Rare', ['25,26']),
];
const set = { id: 'sv1', total: pack.length };
const result = evaluateBooster(set, pack, owned);
assert.deepEqual([...result.species], [25, 26]);
assert.deepEqual([...result.basicSpecies], [25]);
assert.ok(Math.abs(result.basicChance - 0.8) < 1e-12);
assert.equal(evaluateBooster(set, pack, new Map([[25, 1]])).basicChance, 0);
assert.equal(evaluateBooster(set, pack.slice(1), owned).basicChance, null);
assert.equal(evaluateBooster(set, [...pack, pack[0]], owned).basicChance, null);
assert.equal(evaluateBooster({ ...set, id: 'me55' }, pack, owned).basicChance, null);

// Per-pack averages (a compatible extension): without opts the old fields do not change.
assert.equal(result.expected.species, 4 * 1 / 5 + 3 * 0 / 4);
assert.equal(result.expected.setCards, 0, 'without owned, missing set cards are not counted');
const owned1 = new Map([['Common0', 1], ['Uncommon0', 2]]);
const priced = evaluateBooster(set, pack, owned, { owned: owned1, price: card => card.rarity === 'Common' ? 0.1 : card.rarity === 'Uncommon' ? 0.2 : 5 });
assert.ok(Math.abs(priced.expected.setCards - (4 * 4 / 5 + 3 * 3 / 4)) < 1e-12);
assert.ok(Math.abs(priced.expected.value - (4 * 0.1 + 3 * 0.2)) < 1e-12, 'value only over confirmed slots');
assert.equal(priced.basicChance, result.basicChance);
assert.equal(evaluateBooster(set, pack.slice(1), owned).expected, null, 'an incomplete catalog — no averages');
assert.equal(evaluateBooster({ ...set, id: 'me55' }, pack, owned).expected, null, 'no slot model — no averages');
const noPrice = evaluateBooster(set, pack, owned, { price: card => card.rarity === 'Common' ? 0 : 0.2 });
assert.ok(Math.abs(noPrice.expected.value - 0.6) < 1e-12, 'cards without a price count as zero');

// Comparison: the best has more new species per euro; without a price — by value per pack; without a model — no best.
const ev = (species, setCards, value = 1) => ({ expected: { species, setCards, value } });
let cmp = compareBoosters([
  { key: 'a', result: ev(0.8, 2), price: 4, qty: 2 },
  { key: 'b', result: ev(1.2, 3), price: 8, qty: 1 },
  { key: 'c', result: { expected: null }, price: 1, qty: 1 },
]);
assert.equal(cmp.basis, 'price'); assert.equal(cmp.best, 'a');
assert.deepEqual(cmp.rows.map(r => r.best), [true, false, false]);
assert.equal(cmp.rows[0].total, 8); assert.ok(Math.abs(cmp.rows[0].totalSpecies - 1.6) < 1e-12);
assert.ok(Math.abs(cmp.rows[0].perEuro.species - 0.2) < 1e-12); assert.equal(cmp.rows[2].perEuro, null);
cmp = compareBoosters([{ key: 'a', result: ev(0.5, 1), price: 5, qty: 1 }, { key: 'b', result: ev(0.5, 2), price: 5, qty: '3' }]);
assert.equal(cmp.best, 'b', 'with equal species per euro — more set cards'); assert.equal(cmp.rows[1].qty, 3);
cmp = compareBoosters([{ key: 'a', result: ev(0.5, 1), price: null, qty: 1 }, { key: 'b', result: ev(0.9, 0), price: null, qty: 0 }]);
assert.equal(cmp.basis, 'pack'); assert.equal(cmp.best, 'b'); assert.equal(cmp.rows[1].qty, 1);
cmp = compareBoosters([{ key: 'a', result: ev(0, 0), price: 3, qty: 1 }]);
assert.equal(cmp.best, null, 'no value — no best');
assert.equal(compareBoosters([{ key: 'a', result: null, price: 3 }]).basis, null);

const mew = { id: 'sv3pt5', total: 16 };
const ultra = prints('Ultra Rare', ['1', '2', '3', '4', ...Array(12).fill('')]);
const measured = evaluateBooster(mew, ultra, owned).measured;
assert.equal(measured[0].total, 16);
assert.equal(measured[0].wanted, 4);
assert.ok(Math.abs(measured[0].chance - 0.0644 * 4 / 16) < 1e-12);
assert.equal(evaluateBooster({ ...mew, total: 15 }, ultra.slice(1), owned).measured.length, 0);
assert.equal(evaluateBooster(mew, ultra, owned).expected, null, 'in 151 there is no slot model without common/uncommon');

setSets([
  ['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, ''],
  ['me5', 'Pitch Black', 'Mega Evolution', 'PBL', 84, 120, ''],
  ['me55', '30th Celebration', 'Mega Evolution', '30C', 128, 1, ''],
  ['me55c', 'Classic Collection', 'Mega Evolution', '30C', 30, 1, ''],
]);
setCatalog([
  { id: 'sv3pt5-25', set_id: 'sv3pt5', number: '25', dex: '25' },
  { id: 'me5-12', set_id: 'me5', number: '12', dex: '936' },
  { id: 'me55-12', set_id: 'me55', number: '12', dex: '6' },
  { id: 'me55c-12', set_id: 'me55c', number: '12', dex: '9' },
]);
const contents = boosterContents(S.setMap.get('me55'), S.setMap, S.catalog);
assert.equal(contents.set.total, 2);
assert.deepEqual(contents.cards.map(card => card.id), ['me55-12', 'me55c-12']);
const lines = ['MEW 025/165', 'MEW 025 x2', 'PBL 12', 'ZZZ 12', 'PBL 12/165', '30C 12'];
const items = lines.map(line => resolveItem(parseLine(line), { strictSet: true }));
const lot = evaluateLot(items, owned, purchasePrice('12,00'));
assert.deepEqual([...lot.species], [25, 936]);
assert.equal(lot.perSpecies, 6);
assert.deepEqual(lot.unresolved.map(item => item.line), lines.slice(3));
assert.equal(evaluateLot(items, new Map([[25, 1]]), 12).perSpecies, 12);
assert.equal(evaluateLot(items, new Map([[25, 1], [936, 1]]), 12).perSpecies, null);
assert.equal(evaluateLot(items, owned, 0).perSpecies, 0);
assert.equal(purchasePrice('-3'), null);
assert.equal(purchasePrice('1e2'), null);
assert.equal(purchasePrice(''), null);

if (process.argv[2]) {
  const pull = JSON.parse(readFileSync(process.argv[2]));
  setSets(pull.sets);
  setCatalog(pull.catalog.map(row => ({
    ...Object.fromEntries(pull.catalogCols.map((col, i) => [col, row[i]])), id: row[0],
  })));
  for (const id of ['sv1', 'sv2', 'sv3', 'sv3pt5', 'sv4', 'sv5', 'sv6', 'sv7', 'sv8', 'sv9', 'sv10',
                   'me1', 'me2', 'me3', 'me4', 'me5', 'me6']) {
    const { set, cards } = boosterContents(S.setMap.get(id), S.setMap, S.catalog);
    const { basicChance } = evaluateBooster(set, cards, owned);
    assert.ok(basicChance > 0 && basicChance <= 1, id);
  }
  const { set, cards } = boosterContents(S.setMap.get('sv3pt5'), S.setMap, S.catalog);
  assert.deepEqual(evaluateBooster(set, cards, owned).measured.map(row => row.total), [12, 16, 16, 7, 3]);
  const full = evaluateBooster(set, cards, owned, { owned: new Map(), price: card => Number(card.cm_trend) || 0 });
  // 7 common/uncommon slots + the measured rare categories of 151: with an empty collection almost every card is new.
  assert.ok(full.expected.measured && full.expected.species > 6 && full.expected.species < 7.4, String(full.expected.species));
  assert.ok(full.expected.value > 0);
}
console.log('PASS: booster odds, denominators, subsets, per-pack averages, booster comparison, strict lot parsing and the price per species');
"""
args = [str(Path(arg).resolve()) for arg in sys.argv[1:]]
subprocess.run(["node", "--input-type=module", "-", *args], cwd=root, input=checks, text=True, check=True)
