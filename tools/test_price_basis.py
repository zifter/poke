"""The "What the price is based on" block (web/price-basis.js and priceBasisHtml in app.js): the snapshot date, the chosen value,
the "little data" and "old snapshot" marks, "check" links without requests to marketplaces."""
from pathlib import Path
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]
app = (ROOT / 'web/app.js').read_text()
html_fn = app[app.index('/** The "What the price is based on" block'):app.index('async function updateCardDlg(')]

TEST = r'''
import assert from 'node:assert/strict';
import { priceBasis, snapshotTime, searchQuery, verifyLinks, STALE_DAYS } from './web/price-basis.js';
import { t, setLang, fmtMoney, fmtDate, fmtSourceMoney, setDisplayCurrency } from './web/i18n.js';

const now = Date.UTC(2026, 11, 11);
const day = 864e5;
assert.equal(snapshotTime({ prices_at: '2026/12/09 / 2026/12/10' }), Date.UTC(2026, 11, 10));
assert.equal(snapshotTime({ prices_at: 'CM 2026-11-01T12:29:57.804Z / TCG 2026-11-03T00:00:00Z' }), Date.UTC(2026, 10, 3));
assert.equal(snapshotTime({ prices_at: '', updated_at: now - day, cm_trend: 1 }), now - day, 'fallback to row time when priced');
assert.equal(snapshotTime({ prices_at: '', updated_at: now }), 0, 'unpriced row time is not a price snapshot');

const fresh = { price_source: 'pokemontcg.io', prices_at: '2026/12/09 / 2026/12/10', cm_low: 0.8, cm_avg30: 1.4, cm_trend: 1.5, tcg_market: 2 };
let b = priceBasis(fresh, now);
assert.equal(b.used, 'cm_trend');
assert.equal(b.littleData, false);
assert.equal(b.stale, false);
assert.deepEqual(b.cm, { low: 0.8, avg30: 1.4, trend: 1.5, reverse: 0 });
assert.equal(b.tcg.market, 2);

b = priceBasis({ ...fresh, cm_trend: 4, cm_avg30: 1.5 }, now);
assert.equal(b.littleData, true, 'trend and avg30 differ more than twofold');
b = priceBasis({ tcg_market: 3, prices_at: '2026/12/10' }, now);
assert.equal(b.used, 'tcg_market');
assert.equal(b.littleData, true, 'single value');
b = priceBasis({ cm_avg30: 2, cm_trend: '', prices_at: '2026/12/10' }, now);
assert.equal(b.used, 'cm_avg30');
assert.equal(b.littleData, true);
b = priceBasis({ ...fresh, prices_at: '2026/10/01' }, now);
assert.equal(b.stale, true, 'older than ' + STALE_DAYS + ' days');
b = priceBasis({ ...fresh, prices_at: '2026/10/30' }, now);
assert.equal(b.stale, false, '42 days is still fresh');
b = priceBasis({ cm_trend: 1 }, now);
assert.equal(b.stale, true, 'unknown date is stale');
b = priceBasis({}, now);
assert.equal(b.used, '');
assert.equal(b.littleData, false);
assert.equal(b.stale, false, 'no labels for a card without prices');
assert.equal(priceBasis({ prices_at: 'CM: неоднозначный товар, исключён / TCG 2026-12-10', tcg_market: 1 }, now).excluded, true);  // cyrillic-ok: catalog data marker

const set = { name: '151', printed: 165 };
assert.equal(searchQuery({ name: 'Pikachu', number: '25' }, set), 'Pikachu 25/165 151');
assert.equal(searchQuery({ name: 'Pikachu', number: 'SVP 027', set_name: 'Scarlet & Violet Black Star Promos' }, { name: 'Scarlet & Violet Black Star Promos', printed: 200 }),
  'Pikachu SVP 027 Scarlet & Violet Black Star Promos');
const links = verifyLinks({ name: 'Charizard ex', number: '6' }, set);
assert.deepEqual(links.map(l => l[0]), ['Cardmarket', 'TCGplayer', 'eBay']);
assert.equal(links[0][1], 'https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=Charizard%20ex');
assert.equal(links[1][1], 'https://www.tcgplayer.com/search/pokemon/product?q=Charizard%20ex%206%2F165%20151');
assert.equal(links[2][1], 'https://www.ebay.com/sch/i.html?_nkw=Charizard%20ex%206%2F165%20151&LH_Sold=1&LH_Complete=1');
for (const [, url] of links) assert.ok(url.startsWith('https://www.'), url);

// The block markup in English: marks, values, links; no Cyrillic, even with the note about an excluded CM.
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const money = v => Number(v) ? fmtMoney(Number(v)) : '';
setLang('en');
let displayCode = 'EUR';
const priceOf = c => ({ eur: Number(c.cm_trend) || Number(c.tcg_market) * 0.92 || 0 });
const render = new Function('priceBasis', 'verifyLinks', 'STALE_DAYS', 't', 'esc', 'money', 'fmtMoney', 'fmtDate',
  'fmtSourceMoney', 'displayCurrencyCode', 'priceOf', HTML_FN + '; return priceBasisHtml;')(
  c => priceBasis(c, now), verifyLinks, STALE_DAYS, t, esc, money, fmtMoney, fmtDate, fmtSourceMoney, () => displayCode, priceOf);
let html = render(fresh, set);
assert.match(html, /What this price is based on/);
assert.match(html, /pokemontcg\.io · snapshot 10 Dec 2026/);
assert.match(html, /from €0\.80 · 30-day average €1\.40 · trend €1\.50/);
assert.match(html, /market US\$2\.00|market \$2\.00/);
assert.match(html, /Cardmarket trend/);
assert.doesNotMatch(html, /little data|stale snapshot/);
assert.doesNotMatch(html, /<details class="price-basis" open/);
assert.match(html, /id="hist"/);
assert.match(html, /eBay \(sold\)/);
assert.match(html, /rel="noopener noreferrer"/);
html = render({ tcg_market: 3, prices_at: 'CM: неоднозначный товар, исключён / TCG 2026-09-01' }, set);  // cyrillic-ok: catalog data marker
assert.match(html, /little data/);
assert.match(html, /stale snapshot/);
assert.match(html, /<details class="price-basis" open>/);
assert.match(html, /TCGplayer market, USD → EUR/);
assert.match(html, /Marketplace data as of: TCG 2026-09-01/);
assert.doesNotMatch(html, /[А-Яа-яЁё]/, 'no Russian catalog note in the English UI');  // cyrillic-ok: the Cyrillic range
// Display currency: marketplace values stay in euros and dollars, the estimate is converted.
setDisplayCurrency('GBP', 0.8); displayCode = 'GBP';
html = render(fresh, set);
assert.match(html, /trend €1\.50/, 'marketplace values stay in EUR');
assert.match(html, /Cardmarket trend · ≈ £1\.20 at the current rate/);
setDisplayCurrency('EUR'); displayCode = 'EUR';
console.log('PASS: snapshot date, used value, little data / stale labels, verify links (Cardmarket, TCGplayer, eBay sold), English markup');
'''


def main():
    code = TEST.replace('HTML_FN', json.dumps(html_fn))
    subprocess.run(['node', '--input-type=module'], input=code, cwd=ROOT, text=True, check=True)
    assert "'price-basis.js'" in (ROOT / 'web/sw.js').read_text(), 'price-basis.js must be in the offline shell'
    card = app[app.index('function cardDlg('):app.index('/** The "What the price is based on" block')]
    assert 'priceBasisHtml(c, set)' in card and card.index('showPrices() ?') < card.index('priceBasisHtml'), 'block is hidden with prices'


if __name__ == '__main__':
    main()
