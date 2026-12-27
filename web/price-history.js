// Price history: the last three months of one card and of the whole collection, from the per-set files /api/price-history/<set_id>
// (built by Apps Script, see stepHistory_ in src/Code.js). Pure calculations plus one line chart; net.js loads and caches the files.
// File: { set, dates, cards: { id: { c, r, t, u } } } — Cardmarket and its reverse in euro cents, TCGplayer and its reverse in
// dollar cents, one value per date, 0 — no price.

import { t, fmtMoney, fmtDate, fmtNum } from './i18n.js';

export const HISTORY_DAYS = 92;
const DAY = 864e5;

export const validHistory = data => !!data && Array.isArray(data.dates) && data.dates.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) &&
  !!data.cards && typeof data.cards === 'object';

/**
 * Prices of one printing by date: [{ date, eur }], oldest first, not older than three months.
 * One series for the whole line, in the order the app prices a card (priceOf): mixing marketplaces would draw false jumps.
 * A series that still has a price on the last date wins over one that stopped. Special finishes have no history: [].
 */
export function cardSeries(data, cardId, variant = 'normal', usdEur = 0.92, now = Date.now()) {
  const card = validHistory(data) && Object.hasOwn(data.cards, cardId) ? data.cards[cardId] : null;
  if (!card || String(variant).includes('.')) return [];
  const cutoff = new Date(now - HISTORY_DAYS * DAY).toISOString().slice(0, 10);
  const lines = (variant === 'reverse' ? ['r', 'c', 'u', 't'] : ['c', 't']).filter(k => Array.isArray(card[k])).map(k => {
    const rate = k === 't' || k === 'u' ? usdEur : 1;
    return data.dates.map((date, i) => ({ date, eur: (Number(card[k][i]) || 0) / 100 * rate })).filter(p => p.eur > 0 && p.date >= cutoff);
  }).filter(line => line.length);
  const last = data.dates[data.dates.length - 1];
  return lines.find(line => line[line.length - 1].date === last) || lines[0] || [];
}

/**
 * The value of today's cards at past prices: { points: [{ date, eur }], missing }.
 * rows: [{ set_id, card_id, variant, qty }], histories: Map set_id → file. A gap keeps the previous price of the card and the
 * days before its first point take that first price, so the line moves only when prices do. missing — copies without any history.
 */
export function collectionSeries(rows, histories, usdEur = 0.92, now = Date.now()) {
  const lines = [], dates = new Set();
  let missing = 0;
  for (const { set_id, card_id, variant, qty } of rows) {
    if (!(qty > 0)) continue;
    const line = cardSeries(histories.get(set_id), card_id, variant, usdEur, now);
    if (!line.length) { missing += qty; continue; }
    line.forEach(p => dates.add(p.date));
    lines.push({ line, qty });
  }
  const points = [...dates].sort().map(date => ({ date, eur: 0 }));
  for (const { line, qty } of lines) {
    let k = 0;
    for (const p of points) {
      while (k + 1 < line.length && line[k + 1].date <= p.date) k++;
      p.eur += line[k].eur * qty;
    }
  }
  return { points, missing };
}

const W = 320, H = 88, PAD = 6;

/** Point coordinates: dates are spaced by time; the vertical scale is the range of the line itself, a flat line is in the middle. */
export function chartPoints(points) {
  const x = points.map(p => Date.parse(p.date)), y = points.map(p => p.eur);
  const x0 = x[0], dx = x[x.length - 1] - x0 || 1, low = Math.min(...y), dy = Math.max(...y) - low;
  return points.map((p, i) => ({ ...p, x: PAD + (x[i] - x0) / dx * (W - 2 * PAD),
    y: dy ? H - PAD - (y[i] - low) / dy * (H - 2 * PAD) : H / 2 }));
}

/** Draw the line into box: the last price and the change, the chart, its lowest and highest price; a touch or arrows read any point. */
export function drawHistory(box, points, note = '') {
  const day = date => fmtDate(Date.parse(date), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const text = (tag, className, value) => { const el = document.createElement(tag); el.className = className; el.textContent = value; return el; };
  const notes = note ? [text('div', 'muted small', note)] : [];
  if (points.length < 2) {
    box.replaceChildren(text('div', 'muted small', points.length
      ? t('history.one', { price: fmtMoney(points[0].eur), date: day(points[0].date) }) : t('history.empty')), ...notes);
    return;
  }
  const at = chartPoints(points), first = points[0], end = points.length - 1;
  const low = Math.min(...points.map(p => p.eur)), high = Math.max(...points.map(p => p.eur));
  const head = document.createElement('div'), price = text('b', '', ''), when = text('span', 'muted small', '');
  head.className = 'history-head'; head.setAttribute('aria-live', 'polite'); head.append(price, ' ', when);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const shape = (name, attrs) => { const el = document.createElementNS(svg.namespaceURI, name); for (const k in attrs) el.setAttribute(k, attrs[k]); svg.append(el); return el; };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'history-chart'); svg.setAttribute('role', 'img'); svg.setAttribute('tabindex', '0');
  svg.setAttribute('aria-label', t('history.aria', { from: day(first.date), to: day(points[end].date), low: fmtMoney(low), high: fmtMoney(high) }));
  shape('line', { x1: 0, x2: W, y1: H - 1, y2: H - 1, class: 'history-axis' });
  const cursor = shape('line', { y1: 0, y2: H, class: 'history-cursor' });
  shape('polyline', { points: at.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '), class: 'history-line' });
  const dot = shape('circle', { r: 4, class: 'history-dot' });
  let current = end;
  const select = (i, reading = true) => {
    current = Math.max(0, Math.min(end, i));
    const p = at[current];
    dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y); cursor.setAttribute('x1', p.x); cursor.setAttribute('x2', p.x);
    cursor.toggleAttribute('hidden', !reading);
    price.textContent = fmtMoney(p.eur);
    when.textContent = reading ? day(p.date) : t('history.change', { date: day(first.date),
      change: fmtNum(p.eur / first.eur - 1, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }) });
  };
  const nearest = e => {
    const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * W;
    select(at.reduce((best, p, i) => Math.abs(p.x - x) < Math.abs(at[best].x - x) ? i : best, 0));
  };
  svg.onpointerdown = nearest; svg.onpointermove = nearest;
  svg.onpointerleave = svg.onblur = () => select(end, false);
  svg.onkeydown = e => {
    const to = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: end }[e.key];
    if (to !== undefined) { e.preventDefault(); select(to); }
  };
  const scale = document.createElement('div');
  scale.className = 'history-scale muted small';
  scale.append(text('span', '', day(first.date)), text('span', '', `${fmtMoney(low)} – ${fmtMoney(high)}`), text('span', '', day(points[end].date)));
  box.replaceChildren(head, svg, scale, ...notes);
  select(end, false);
}
