// A compact, versioned snapshot of collection rows for the offline QR transfer (web/qr-transfer.js).
// Only card ids, variants and quantities, an optional title and the day it was made: no prices, notes, wishlist,
// purchase data, email or account ids.
//
// message = format (1) | compression (0 none, 1 deflate-raw) | body
// body    = day (varint, days since 1970-01-01) | title (string) | set count (varint) | sets
// set     = set id (string) | row count (varint) | rows, sorted by number
// row     = flags: variant index (bits 0-3, 15 = string follows) | qty - 1 (bits 4-6, 7 = varint follows) | bit 7 = text number
//           [variant string] [qty varint] number: varint delta from the previous numeric number of the set, or a string
// string  = varint byte length | UTF-8.  Ids are "<set id>-<number>", so a different catalog version on the receiver still matches.

export const SNAPSHOT_FORMAT = 1;
export const TITLE_BYTES = 60;
const VARIANTS = ['normal', 'holo', 'reverse', 'promo', 'reverse.pokeball', 'reverse.masterball', 'holo.cosmos', 'firstEdition'];
const NUMERIC = /^(0|[1-9]\d{0,8})$/;

class Writer {
  constructor() { this.bytes = []; }
  byte(v) { this.bytes.push(v & 0xff); }
  varint(v) {
    if (!Number.isSafeInteger(v) || v < 0) throw RangeError('varint');
    do { let b = v % 128; v = Math.floor(v / 128); if (v) b |= 0x80; this.bytes.push(b); } while (v);
  }
  string(s) { const b = new TextEncoder().encode(s); this.varint(b.length); this.bytes.push(...b); }
  done() { return Uint8Array.from(this.bytes); }
}
class Reader {
  constructor(bytes) { this.bytes = bytes; this.at = 0; }
  byte() { if (this.at >= this.bytes.length) throw Error('snapshot: truncated'); return this.bytes[this.at++]; }
  varint() {
    let v = 0, scale = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.byte();
      v += (b & 0x7f) * scale;
      if (!(b & 0x80)) return v;
      scale *= 128;
    }
    throw Error('snapshot: varint');
  }
  string() {
    const n = this.varint();
    if (this.at + n > this.bytes.length) throw Error('snapshot: truncated');
    const s = new TextDecoder('utf-8', { fatal: true }).decode(this.bytes.subarray(this.at, this.at + n));
    this.at += n;
    return s;
  }
}

/** The title cut to TITLE_BYTES of UTF-8 without breaking a character. */
export function clipTitle(title) {
  let out = '';
  for (const ch of String(title || '').trim()) {
    if (new TextEncoder().encode(out + ch).length > TITLE_BYTES) break;
    out += ch;
  }
  return out;
}

const split = id => {
  const at = id.lastIndexOf('-');
  return at > 0 ? [id.slice(0, at), id.slice(at + 1)] : ['', id];
};

async function transform(bytes, stream) {
  const piped = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

/** rows: [{ card_id, variant, qty }] (several rows of one card and variant add up). */
export async function encodeSnapshot({ title = '', rows, day = Math.floor(Date.now() / 864e5) }) {
  const totals = new Map();
  for (const row of rows) {
    const qty = Math.floor(Number(row.qty) || 0);
    if (!row.card_id || qty <= 0) continue;
    const key = row.card_id + '\n' + (row.variant || 'normal');
    totals.set(key, (totals.get(key) || 0) + qty);
  }
  const sets = new Map();
  for (const [key, qty] of totals) {
    const [id, variant] = key.split('\n');
    const [set, number] = split(id);
    if (!sets.has(set)) sets.set(set, []);
    sets.get(set).push({ number, variant, qty });
  }
  const w = new Writer();
  w.varint(day);
  w.string(clipTitle(title));
  w.varint(sets.size);
  for (const set of [...sets.keys()].sort()) {
    const list = sets.get(set).sort((a, b) => {
      const na = NUMERIC.test(a.number), nb = NUMERIC.test(b.number);
      if (na !== nb) return na ? -1 : 1;
      if (na && Number(a.number) !== Number(b.number)) return Number(a.number) - Number(b.number);
      return a.number < b.number ? -1 : a.number > b.number ? 1 : a.variant < b.variant ? -1 : a.variant > b.variant ? 1 : 0;
    });
    w.string(set);
    w.varint(list.length);
    let previous = 0;
    for (const row of list) {
      const variant = VARIANTS.indexOf(row.variant), numeric = NUMERIC.test(row.number);
      w.byte((variant < 0 ? 15 : variant) | Math.min(row.qty - 1, 7) << 4 | (numeric ? 0 : 0x80));
      if (variant < 0) w.string(row.variant);
      if (row.qty > 7) w.varint(row.qty);
      if (numeric) { w.varint(Number(row.number) - previous); previous = Number(row.number); }
      else w.string(row.number);
    }
  }
  const body = w.done();
  const compress = typeof CompressionStream === 'function';
  const packed = compress ? await transform(body, new CompressionStream('deflate-raw')) : body;
  const useful = compress && packed.length < body.length;
  const out = new Uint8Array(2 + (useful ? packed.length : body.length));
  out[0] = SNAPSHOT_FORMAT; out[1] = useful ? 1 : 0;
  out.set(useful ? packed : body, 2);
  return out;
}

/** → { title, day, rows: [{ card_id, variant, qty }] }; throws Error('newer') for a newer format. */
export async function decodeSnapshot(message) {
  if (message[0] !== SNAPSHOT_FORMAT) throw Error(message[0] > SNAPSHOT_FORMAT ? 'newer' : 'snapshot: format');
  let body = message.subarray(2);
  if (message[1] === 1) {
    if (typeof DecompressionStream !== 'function') throw Error('newer');
    body = await transform(body, new DecompressionStream('deflate-raw'));
  } else if (message[1] !== 0) throw Error('newer');
  const r = new Reader(body);
  const day = r.varint(), title = clipTitle(r.string());
  const rows = [];
  for (let s = r.varint(); s > 0; s--) {
    const set = r.string();
    let previous = 0;
    for (let n = r.varint(); n > 0; n--) {
      const flags = r.byte();
      const variant = (flags & 15) === 15 ? r.string() : VARIANTS[flags & 15];
      if (!variant) throw Error('snapshot: variant');
      const qty = (flags >> 4 & 7) === 7 ? r.varint() : (flags >> 4 & 7) + 1;
      let number;
      if (flags & 0x80) number = r.string();
      else { previous += r.varint(); number = String(previous); }
      rows.push({ card_id: set ? set + '-' + number : number, variant, qty });
    }
  }
  if (r.at !== body.length) throw Error('snapshot: trailing bytes');
  return { title, day, rows };
}
