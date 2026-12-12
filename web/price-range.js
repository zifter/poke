// Price range for one exact printing: "Listings from €X · Trend €Y" from catalog fields already on the device.
// No requests, no new data. Pairs are built only within one market and one printing:
// - base printing (normal / holo / promo): Cardmarket low and trend (30-day average when there is no trend);
// - reverse: the reverse trend only — the catalog has no reverse low, and the base low or trend is never borrowed;
// - a special finish (reverse.pokeball …): its own CM low and trend from the finishes column;
// - without Cardmarket: TCGplayer market (USD), one number.
// Amounts are in euros (TCGplayer converted at the snapshot rate); the display currency is applied by the caller.

import { finishesOf } from './finishes.js';

const num = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;

/**
 * { market: 'cm' | 'tcg' | '', low, high, highKind: 'trend' | 'avg30' | 'market' | '', avg30, usd, kind }
 * low / high — euros, 0 when missing; avg30 — the CM 30-day average of the same printing (shown apart, never a bound);
 * usd — the original TCGplayer value. kind: 'range' (low ≤ high),
 * 'pair' (low > high: two named numbers, not a range), 'single' (one value), 'none'.
 */
export function variantRange(card, variant = 'normal', usdEur = 0.92) {
  const none = { market: '', low: 0, high: 0, highKind: '', avg30: 0, usd: 0, kind: 'none' };
  if (!card) return none;
  let cm, tcgUsd;
  if (String(variant).includes('.')) {
    const p = finishesOf(card).find(f => f.key === variant)?.price;
    if (!p) return none;
    cm = { low: p.cm_low, trend: p.cm_trend, avg30: p.cm_avg30 };
    tcgUsd = p.tcg_market;
  } else if (variant === 'reverse') {
    cm = { low: 0, trend: num(card.cm_rev_trend), avg30: 0 };
    tcgUsd = num(card.tcg_rev_market);
  } else {
    cm = { low: num(card.cm_low), trend: num(card.cm_trend), avg30: num(card.cm_avg30) };
    tcgUsd = num(card.tcg_market);
  }
  const high = cm.trend || cm.avg30;
  if (high || cm.low) {
    const kind = cm.low && high ? (cm.low <= high ? 'range' : 'pair') : 'single';
    return { market: 'cm', low: cm.low, high, highKind: high ? (cm.trend ? 'trend' : 'avg30') : '', avg30: cm.avg30, usd: 0, kind };
  }
  if (tcgUsd) return { market: 'tcg', low: 0, high: tcgUsd * usdEur, highKind: 'market', avg30: 0, usd: tcgUsd, kind: 'single' };
  return none;
}

/**
 * Two sums over the same copies: by listings low and by trend, only for copies with both values of their printing.
 * Copies with one value never become a zero bound: their trend (or market) is summed apart, low-only copies are counted.
 * rows: [{ qty, card, variant }] → { low, high, both, highOnly, highOnlySum, lowOnly, none, copies }.
 */
export function rangeTotals(rows, usdEur = 0.92) {
  const out = { low: 0, high: 0, both: 0, highOnly: 0, highOnlySum: 0, lowOnly: 0, none: 0, copies: 0 };
  for (const { qty, card, variant } of rows) {
    const n = Number(qty) > 0 ? Number(qty) : 0;
    if (!n) continue;
    out.copies += n;
    const r = variantRange(card, variant, usdEur);
    if (r.low && r.high) { out.low += r.low * n; out.high += r.high * n; out.both += n; }
    else if (r.high) { out.highOnly += n; out.highOnlySum += r.high * n; }
    else if (r.low) out.lowOnly += n;
    else out.none += n;
  }
  return out;
}
