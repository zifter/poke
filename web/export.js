// Exporting the collection, wishlist and "in transit" cards to CSV. On the device only: works in guest mode and offline.
// web/import.js reads the collection file back (OpenSpec csv-import): the first line is headers, card_id is the exact catalog key,
// set_code + number is the fallback key for the "set code + number" search, columns are only appended at the end.

/** File columns. The order does not change; new columns go only at the end. */
export const CSV_COLUMNS = {
  collection: ['card_id', 'set_code', 'number', 'name', 'set_name', 'rarity', 'variant', 'condition', 'quantity',
    'in_binder', 'purchase_price_eur', 'note', 'added_at', 'market_price_eur', 'binder_id'],
  wishlist: ['card_id', 'set_code', 'number', 'name', 'set_name', 'rarity', 'priority', 'max_price_eur', 'note',
    'added_at', 'market_price_eur', 'variant', 'quantity'],
  incoming: ['card_id', 'set_code', 'number', 'name', 'set_name', 'rarity', 'variant', 'quantity', 'received',
    'in_transit', 'order_id', 'shop', 'price_eur', 'eta', 'note', 'added_at'],
};

/** One cell per RFC 4180. Text a spreadsheet would take for a formula starts with an apostrophe. */
export function csvCell(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]|^\s|\s$/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/** CSV text: BOM (Excel reads UTF-8), a header, rows separated by CRLF. */
export function toCsv(columns, rows) {
  return '﻿' + [columns, ...rows.map(row => columns.map(column => row[column]))]
    .map(cells => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const isoDate = value => {
  const time = Number(value);
  return time > 0 && Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : '';
};
const amount = value => value === '' || value === null || value === undefined || !Number.isFinite(Number(value))
  ? '' : Math.round(Number(value) * 100) / 100;
const positive = value => Number(value) > 0 ? amount(value) : '';

/**
 * CSV rows from the app data.
 * ctx: { sets: Map set_id → { code }, byId: Map card_id → catalog card, price(card, variant) → euros or 0 }.
 */
export function exportRows(kind, rows, ctx) {
  const card = row => ctx.byId.get(row.card_id) || {};
  const base = row => {
    const c = card(row);
    return {
      card_id: row.card_id, set_code: ctx.sets.get(row.set_id || c.set_id)?.code || c.set_code || row.set_id || c.set_id || '',
      number: String(row.number ?? c.number ?? ''), name: row.name || c.name || '', set_name: row.set_name || c.set_name || '',
      rarity: row.rarity || c.rarity || '', note: row.note || '', added_at: isoDate(row.added_at),
    };
  };
  const market = (row, variant) => ctx.price ? positive(ctx.price(ctx.byId.get(row.card_id), variant)) : '';
  let list;
  if (kind === 'collection') {
    list = rows.filter(r => Number(r.qty) > 0).map(r => ({ ...base(r), variant: r.variant || 'normal',
      condition: r.condition || 'NM', quantity: Number(r.qty), in_binder: !!(r.in_binder || r.binder_id),
      purchase_price_eur: amount(r.price_eur), market_price_eur: market(r, r.variant || 'normal'),
      binder_id: r.binder_id || (r.in_binder ? 'dex' : '') }));
  } else if (kind === 'wishlist') {
    list = rows.filter(r => !r.deleted).map(r => ({ ...base(r), priority: r.priority ?? '',
      max_price_eur: amount(r.max_price), market_price_eur: market(r, r.variant || 'normal'),
      variant: r.variant || 'any', quantity: Math.max(1, Math.floor(Number(r.qty) || 1)) }));
  } else if (kind === 'incoming') {
    list = rows.map(r => ({ r, left: r.deleted ? 0 : Math.max(0, (Number(r.qty) || 0) - (Number(r.received) || 0)) }))
      .filter(x => x.left > 0).map(({ r, left }) => ({ ...base(r), variant: r.variant || 'normal',
        quantity: Number(r.qty) || 0, received: Number(r.received) || 0, in_transit: left, order_id: r.order_id || '',
        shop: r.shop || '', price_eur: amount(r.price_eur), eta: r.eta || '' }));
  } else throw Error('Unknown export: ' + kind);
  const collator = new Intl.Collator('en', { numeric: true });
  return list.sort((a, b) => collator.compare(a.set_code, b.set_code) || collator.compare(a.number, b.number) ||
    collator.compare(a.variant || '', b.variant || ''));
}

/** File name: pokemon-collection-2026-12-11.csv, pokemon-wishlist-…, pokemon-incoming-…. */
export const csvFileName = (kind, now = Date.now()) => `pokemon-${kind}-${isoDate(now)}.csv`;

/** Download a file; offline and without a server: a Blob and a link with download. */
export function downloadCsv(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
