"""Price range by printing (web/price-range.js and the range helpers in app.js): "Listings from €X · Trend €Y" for the exact
variant, no fallback from reverse to the base price, two named numbers when low > trend, and collection totals by listings
low and by trend over the same copies with coverage. Only catalog fields already on the device; Node.js without dependencies.

  python3 tools/test_price_range.py
"""
from pathlib import Path
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]
app = (ROOT / 'web/app.js').read_text()
helpers = app[app.index('/** Range of one printing'):app.index('// ---------- Shared pieces ----------')]

TEST = r'''
import assert from 'node:assert/strict';
import { variantRange, rangeTotals } from './web/price-range.js';
import { finishLabel } from './web/finishes.js';
import { snapshotTime } from './web/price-basis.js';
import { t, setLang, fmtMoney, fmtDate, fmtSourceMoney, setDisplayCurrency } from './web/i18n.js';

// A sample of real catalog shapes (the research prototype set).
const sharpedo = { id: 'me2-61', name: 'Mega Sharpedo ex', cm_low: 0.05, cm_trend: 0.61, cm_avg30: 0.72, cm_rev_trend: '',
  tcg_market: 0.9, price_source: 'pokemontcg.io', prices_at: '2026/12/09 / 2026/12/10' };
const inverted = { cm_low: 3, cm_trend: 2.5, cm_avg30: 2.6 };
const reverseOnlyTrend = { cm_low: 0.1, cm_trend: 0.3, cm_rev_trend: 0.9 };
const noReverse = { cm_low: 0.1, cm_trend: 0.3, tcg_market: 0.4 };
const finishes = { cm_low: 0.2, cm_trend: 0.5, cm_rev_trend: 1,
  finishes: 'normal|reverse|reverse.pokeball:2.5:2.4:1.9:3|reverse.masterball:0:0:0:12|reverse.cosmos::::' };
const tcgOnly = { tcg_market: 10, tcg_rev_market: 20 };
const avgOnly = { cm_low: 0.4, cm_avg30: 0.9 };
const lowOnly = { cm_low: 0.4 };
const empty = {};
const R = 0.9;

let r = variantRange(sharpedo, 'holo', R);
assert.deepEqual([r.market, r.low, r.high, r.highKind, r.avg30, r.kind], ['cm', 0.05, 0.61, 'trend', 0.72, 'range']);
assert.equal(variantRange(sharpedo, 'normal', R).kind, 'range', 'normal and holo share the base printing fields');
assert.equal(variantRange(inverted, 'normal', R).kind, 'pair', 'low above trend: two named numbers, not a range');
// Reverse: only its own trend; the base low is never paired with it, the base trend never replaces it.
r = variantRange(reverseOnlyTrend, 'reverse', R);
assert.deepEqual([r.low, r.high, r.kind], [0, 0.9, 'single']);
assert.equal(variantRange(noReverse, 'reverse', R).kind, 'none', 'no reverse price: no fallback to the base trend or market');
r = variantRange(tcgOnly, 'reverse', R);
assert.deepEqual([r.market, r.high, r.usd, r.kind], ['tcg', 18, 20, 'single'], 'the reverse TCGplayer market is reverse-specific');
// Special finishes: their own low and trend; no price — none, never the regular version.
r = variantRange(finishes, 'reverse.pokeball', R);
assert.deepEqual([r.market, r.low, r.high, r.avg30, r.kind], ['cm', 1.9, 2.5, 2.4, 'range']);
r = variantRange(finishes, 'reverse.masterball', R);
assert.deepEqual([r.market, r.high, r.usd], ['tcg', 12 * R, 12]);
assert.equal(variantRange(finishes, 'reverse.cosmos', R).kind, 'none');
assert.equal(variantRange(finishes, 'reverse.unknown', R).kind, 'none');
r = variantRange(avgOnly, 'normal', R);
assert.deepEqual([r.low, r.high, r.highKind, r.kind], [0.4, 0.9, 'avg30', 'range']);
r = variantRange(lowOnly, 'normal', R);
assert.deepEqual([r.low, r.high, r.kind], [0.4, 0, 'single']);
assert.equal(variantRange(empty, 'normal', R).kind, 'none');
assert.equal(variantRange(undefined, 'normal', R).kind, 'none');

// Totals over the same copies; one-price copies never become a zero bound.
const tot = rangeTotals([
  { qty: 2, card: sharpedo, variant: 'holo' },          // both: 0.10 / 1.22
  { qty: 1, card: inverted, variant: 'normal' },        // both (inverted still counts): 3 / 2.5
  { qty: 3, card: reverseOnlyTrend, variant: 'reverse' }, // trend only: 2.7
  { qty: 1, card: lowOnly, variant: 'normal' },         // listings only
  { qty: 1, card: noReverse, variant: 'reverse' },      // no price
  { qty: 0, card: sharpedo, variant: 'normal' },        // not owned
  { qty: 1, card: undefined, variant: 'normal' },       // not in the catalog
], R);
assert.equal(tot.copies, 9);
assert.equal(tot.both, 3); assert.equal(tot.highOnly, 3); assert.equal(tot.lowOnly, 1); assert.equal(tot.none, 2);
assert.ok(Math.abs(tot.low - 3.1) < 1e-9, tot.low);
assert.ok(Math.abs(tot.high - 3.72) < 1e-9, tot.high);
assert.ok(Math.abs(tot.highOnlySum - 2.7) < 1e-9, tot.highOnlySum);

// The app helpers: English markup, display currency, hidden prices are handled by the callers.
setLang('en');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const S = { cards: [], byId: new Map() };
const make = new Function('variantRange', 'rangeTotals', 'USD_EUR', 'S', 't', 'esc', 'fmtMoney', 'fmtDate', 'fmtSourceMoney',
  'finishLabel', 'snapshotTime', HELPERS + '; return { rangeOf, rangeFull, rangeShort, rangePanelHtml, rangeTotalsHtml };');
const h = make(variantRange, rangeTotals, R, S, t, esc, fmtMoney, fmtDate, fmtSourceMoney, finishLabel, snapshotTime);
assert.equal(h.rangeFull(h.rangeOf(sharpedo, 'holo')), 'Listings from €0.05 · Trend €0.61');
assert.equal(h.rangeShort(h.rangeOf(sharpedo, 'holo')), '€0.05–€0.61');
assert.equal(h.rangeShort(h.rangeOf(sharpedo, '*')), '€0.05–€0.61', 'a master set "any" slot is the base printing');
assert.equal(h.rangeFull(h.rangeOf(inverted)), 'Listings from €3.00 · Trend €2.50');
assert.equal(h.rangeShort(h.rangeOf(inverted)), 'from €3.00 · trend €2.50', 'no "€3.00–€2.50" range');
assert.equal(h.rangeFull(h.rangeOf(reverseOnlyTrend, 'reverse')), 'Trend €0.90');
assert.equal(h.rangeShort(h.rangeOf(reverseOnlyTrend, 'reverse')), '€0.90');
assert.equal(h.rangeFull(h.rangeOf(tcgOnly)), 'TCGplayer market ≈ €9.00');
assert.equal(h.rangeShort(h.rangeOf(tcgOnly)), '≈ €9.00');
assert.equal(h.rangeFull(h.rangeOf(avgOnly)), 'Listings from €0.40 · 30-day average €0.90');
assert.equal(h.rangeShort(h.rangeOf(lowOnly)), 'from €0.40');
assert.equal(h.rangeFull(h.rangeOf(empty)), 'No price');
assert.equal(h.rangeShort(h.rangeOf(noReverse, 'reverse')), 'No price');

let html = h.rangePanelHtml(sharpedo, 'holo');
assert.match(html, /Cardmarket · Holo/);
assert.match(html, /Listings from €0\.05 · Trend €0\.61/);
assert.match(html, /30-day average €0\.72/);
assert.match(html, /Source: pokemontcg\.io · snapshot 10 Dec 2026/);
html = h.rangePanelHtml(inverted, 'normal');
assert.match(html, /cheapest listing is above the trend/);
html = h.rangePanelHtml(reverseOnlyTrend, 'reverse');
assert.match(html, /No listings minimum for this printing/);
assert.doesNotMatch(html, /€0\.10/, 'the base low is not shown for reverse');
html = h.rangePanelHtml(finishes, 'reverse.masterball');
assert.match(html, /TCGplayer · Reverse · Master Ball/);
assert.match(html, /Original value: (US)?\$12\.00/);

// Collection totals in the display currency (converted once from euros).
S.cards = [{ qty: 2, card_id: 'a', variant: 'holo' }, { qty: 3, card_id: 'b', variant: 'reverse' }, { qty: 1, card_id: 'c', variant: 'reverse' }];
S.byId = new Map([['a', sharpedo], ['b', reverseOnlyTrend], ['c', noReverse]]);
html = h.rangeTotalsHtml();
assert.match(html, /By lowest listings €0\.10 · By trend €1\.22/);
assert.match(html, /both prices for 2 of 6 copies; 3 trend only \(€2\.70\); 1 without a price/);
setDisplayCurrency('PLN', 4.25);
html = h.rangeTotalsHtml();
assert.match(html, /By lowest listings PLN\s0\.43 · By trend PLN\s5\.19/, html);
setDisplayCurrency('EUR');
S.cards = [{ qty: 1, card_id: 'c', variant: 'reverse' }];
assert.equal(h.rangeTotalsHtml(), '', 'nothing priced: no totals block');
S.cards = [{ qty: 4, card_id: 'b', variant: 'reverse' }];
html = h.rangeTotalsHtml();
assert.doesNotMatch(html, /By lowest listings/, 'no zero lower bound when no copy has both prices');
assert.match(html, /both prices for 0 of 4 copies; 4 trend only/);

// Every language has the strings (the range wording must not fall back to English keys).
for (const code of ['ru', 'de', 'fr', 'it', 'es', 'pl', 'el', 'pt']) {
  const { [`I18N_${code.toUpperCase()}`]: dict } = await import(`./web/i18n/${code}.js`);
  for (const key of ['range.listings', 'range.trend', 'range.totals', 'range.coverage']) assert.ok(dict[key], code + ' ' + key);
}
console.log('PASS: exact printing ranges (base, reverse without fallback, special finishes, TCGplayer), inverted pair, totals over the same copies, coverage, display currency');
'''


def main():
    subprocess.run(['node', '--input-type=module'], input=TEST.replace('HELPERS', json.dumps(helpers)), cwd=ROOT, text=True, check=True)
    assert "'price-range.js'" in (ROOT / 'web/sw.js').read_text(), 'price-range.js must be in the offline shell'
    home = app[app.index('function rHome('):app.index('function rHome(') + 3000]
    start = home.index('showPrices() ? `<details class="collection-count">')
    end = home.index("</details>` : ''", start)
    assert 'rangeTotalsHtml()' in home[start:end], 'collection totals belong inside the price disclosure'
    card = app[app.index('function cardDlg('):app.index('/** The "What the price is based on" block')]
    assert card.index('showPrices() ?') < card.index('id="priceRange"'), 'the card range panel is hidden with prices'
    tile = app[app.index('function tile('):app.index('function bindTiles(')]
    assert tile.count("!showPrices() ? '' : rangeShort(") == 2, 'tiles show the range only with prices'


if __name__ == '__main__':
    main()
