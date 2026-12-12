// Offline transfer by animated QR: a message (up to 65535 bytes) is cut into fragments and shown as a loop of QR frames.
// Frames 0..K-1 carry the fragments as they are; every later frame carries the XOR of a pseudo-random subset of them
// (a random linear fountain code over GF(2)). The receiver may miss any frames or start in the middle: any K independent
// frames rebuild the message (on average about K + 2 frames), checked by a CRC-32 of the whole message.
//
// A frame is text in the QR alphanumeric alphabet: the prefix "PC1:" and base45 (RFC 9285) of
//   magic 0x50 | version 1 | message id (4) | message length (2) | fragment count K (1) | fragment size (1) | seq (4) | crc32 (4)
//   | fragment bytes (the last fragment is zero padded).
// Alphanumeric text is ~33% denser than binary bytes in base64 and every scanner returns it unchanged.

export const FRAME_PREFIX = 'PC1:';
const MAGIC = 0x50, VERSION = 1, HEADER = 18;
export const DEFAULT_FRAGMENT = 180;
const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

export function base45Encode(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      const x = bytes[i] * 256 + bytes[i + 1];
      out += B45[x % 45] + B45[Math.floor(x / 45) % 45] + B45[Math.floor(x / 2025)];
    } else {
      out += B45[bytes[i] % 45] + B45[Math.floor(bytes[i] / 45)];
    }
  }
  return out;
}

export function base45Decode(text) {
  const out = [];
  const value = ch => {
    const k = B45.indexOf(ch);
    if (k < 0) throw Error('base45: bad character');
    return k;
  };
  for (let i = 0; i < text.length; i += 3) {
    const chunk = text.slice(i, i + 3);
    if (chunk.length === 3) {
      const x = value(chunk[0]) + value(chunk[1]) * 45 + value(chunk[2]) * 2025;
      if (x > 0xffff) throw Error('base45: overflow');
      out.push(x >> 8, x & 0xff);
    } else if (chunk.length === 2) {
      const x = value(chunk[0]) + value(chunk[1]) * 45;
      if (x > 0xff) throw Error('base45: overflow');
      out.push(x);
    } else throw Error('base45: bad length');
  }
  return Uint8Array.from(out);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// The subset of fragments a frame carries: frame seq < K is fragment seq; later frames — each fragment with probability 1/2.
export function frameMask(id, seq, count) {
  if (seq < count) return [seq];
  let state = (Math.imul(id ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(seq + 1, 0xc2b2ae35)) >>> 0 || 1;
  const next = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; return state >>>= 0; };
  for (let i = 0; i < 8; i++) next();
  for (;;) {
    const picked = [];
    for (let i = 0; i < count; i++) if (next() & 0x10000) picked.push(i);
    if (picked.length) return picked;
  }
}

const put32 = (buf, at, v) => { buf[at] = v >>> 24; buf[at + 1] = (v >>> 16) & 0xff; buf[at + 2] = (v >>> 8) & 0xff; buf[at + 3] = v & 0xff; };
const get32 = (buf, at) => ((buf[at] << 24) | (buf[at + 1] << 16) | (buf[at + 2] << 8) | buf[at + 3]) >>> 0;

/** Frames of one message: { id, count, frame(seq) → text }. seq grows without end; frames repeat no subset pattern. */
export function makeFrames(message, { fragment = DEFAULT_FRAGMENT, id = crypto.getRandomValues(new Uint32Array(1))[0] } = {}) {
  if (!message.length || message.length > 0xffff) throw RangeError('message size');
  if (fragment < 1 || fragment > 255) throw RangeError('fragment size');
  const count = Math.ceil(message.length / fragment);
  if (count > 255) throw RangeError('too many fragments');
  const crc = crc32(message);
  const parts = Array.from({ length: count }, (_, i) => {
    const part = new Uint8Array(fragment);
    part.set(message.subarray(i * fragment, (i + 1) * fragment));
    return part;
  });
  function frame(seq) {
    const out = new Uint8Array(HEADER + fragment);
    out[0] = MAGIC; out[1] = VERSION;
    put32(out, 2, id);
    out[6] = message.length >> 8; out[7] = message.length & 0xff;
    out[8] = count; out[9] = fragment;
    put32(out, 10, seq >>> 0);
    put32(out, 14, crc);
    for (const i of frameMask(id, seq, count)) for (let k = 0; k < fragment; k++) out[HEADER + k] ^= parts[i][k];
    return FRAME_PREFIX + base45Encode(out);
  }
  return { id, count, frame };
}

/** Parses a frame; null for anything that is not one of ours. Throws 'newer' for a frame of a newer format. */
export function parseFrame(text) {
  if (typeof text !== 'string' || !text.startsWith(FRAME_PREFIX)) return null;
  let bytes;
  try { bytes = base45Decode(text.slice(FRAME_PREFIX.length)); } catch { return null; }
  if (bytes.length < HEADER + 1 || bytes[0] !== MAGIC) return null;
  if (bytes[1] !== VERSION) throw Error('newer');
  const count = bytes[8], fragment = bytes[9], length = (bytes[6] << 8) | bytes[7];
  if (!count || !fragment || bytes.length !== HEADER + fragment || length > count * fragment || length <= (count - 1) * fragment) return null;
  return { id: get32(bytes, 2), length, count, fragment, seq: get32(bytes, 10), crc: get32(bytes, 14), data: bytes.subarray(HEADER) };
}

/**
 * Collects frames: push(text) → { state: 'ignored' | 'progress' | 'done', have, count, message? }.
 * A frame of another message starts over (the sender restarted); a CRC mismatch starts over too.
 */
export class Assembler {
  constructor() { this.reset(); }
  reset() { this.key = null; this.pivots = new Map(); this.count = 0; this.seen = new Set(); }
  push(text) {
    const frame = parseFrame(text);
    if (!frame) return { state: 'ignored', have: this.pivots.size, count: this.count };
    const key = `${frame.id}/${frame.length}/${frame.count}/${frame.fragment}/${frame.crc}`;
    if (key !== this.key) { this.reset(); this.key = key; this.count = frame.count; }
    if (!this.seen.has(frame.seq)) {
      this.seen.add(frame.seq);
      this.insert(frame);
    }
    if (this.pivots.size < frame.count) return { state: 'progress', have: this.pivots.size, count: frame.count };
    const message = new Uint8Array(frame.count * frame.fragment);
    for (const [bit, row] of this.pivots) message.set(row.data, bit * frame.fragment);
    const out = message.subarray(0, frame.length);
    if (crc32(out) !== frame.crc) { this.reset(); return { state: 'progress', have: 0, count: frame.count }; }
    return { state: 'done', have: frame.count, count: frame.count, message: out };
  }
  insert(frame) {
    let mask = 0n;
    for (const i of frameMask(frame.id, frame.seq, frame.count)) mask |= 1n << BigInt(i);
    const data = Uint8Array.from(frame.data);
    const xor = (row) => { mask ^= row.mask; for (let k = 0; k < data.length; k++) data[k] ^= row.data[k]; };
    // The pivot rows stay fully reduced: each pivot bit appears in its own row only.
    for (const [bit, row] of this.pivots) if (mask >> BigInt(bit) & 1n) xor(row);
    if (!mask) return;
    let bit = 0;
    while (!(mask >> BigInt(bit) & 1n)) bit++;
    const fresh = { mask, data };
    for (const row of this.pivots.values()) {
      if (row.mask >> BigInt(bit) & 1n) {
        row.mask ^= fresh.mask;
        for (let k = 0; k < row.data.length; k++) row.data[k] ^= fresh.data[k];
      }
    }
    this.pivots.set(bit, fresh);
  }
}
