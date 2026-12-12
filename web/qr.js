// QR Code encoder (ISO/IEC 18004, model 2): byte and alphanumeric modes, versions 1-40, levels L/M/Q/H, automatic mask choice.
// Written for this project (AGPL-3.0 like the rest of the code); no network, no dependencies. The structure follows the public
// algorithm description (and the well-known layout of Project Nayuki's MIT-licensed generator), the code is our own.
// qrSvg() draws the share-link style: rounded modules, brand-red finder eyes and the app's ball mark on a white pad in the centre.

// Error correction codewords per block and the number of blocks, index = version (0 is unused).
const LEVELS = {
  L: { bits: 1,
    ecc: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    blocks: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25] },
  M: { bits: 0,
    ecc: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    blocks: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49] },
  Q: { bits: 3,
    ecc: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    blocks: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68] },
  H: { bits: 2,
    ecc: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    blocks: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81] },
};

// Modules available for data and error correction (everything except function patterns).
function rawModules(version) {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}
const dataCodewords = (version, level) => Math.floor(rawModules(version) / 8) - level.ecc[version] * level.blocks[version];

function alignmentPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const result = [6];
  for (let pos = version * 4 + 10; result.length < count; pos -= step) result.splice(1, 0, pos);
  return result;
}

// GF(2^8) with the polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D).
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}
function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 2);
  }
  return result;
}
function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
  }
  return result;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
  (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
];

function penalty(m) {
  const size = m.length;
  let score = 0, dark = 0;
  const line = get => {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && get(i) === get(i - 1)) { run++; continue; }
      if (run >= 5) score += run - 2;
      run = 1;
    }
    // A finder-like 1:1:3:1:1 pattern with four light modules on one side (outside the symbol counts as light).
    for (let i = -4; i < size; i++) {
      const at = k => (i + k >= 0 && i + k < size) ? get(i + k) : false;
      const core = at(4) && !at(5) && at(6) && at(7) && at(8) && !at(9) && at(10);
      if (core && ((!at(0) && !at(1) && !at(2) && !at(3)) || (!at(11) && !at(12) && !at(13) && !at(14)))) score += 40;
    }
  };
  for (let y = 0; y < size; y++) line(x => m[y][x]);
  for (let x = 0; x < size; x++) line(y => m[y][x]);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (m[y][x]) dark++;
      if (x + 1 < size && y + 1 < size && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3;
    }
  }
  const total = size * size;
  return score + (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
}

// The alphanumeric mode alphabet (also the base45 alphabet of the offline collection frames, web/qr-transfer.js).
export const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const isAlnum = text => text.length > 0 && [...text].every(c => ALNUM.includes(c));

/**
 * Encodes text into a QR matrix (alphanumeric mode when every character allows it, otherwise UTF-8 bytes): { version, size, level, modules } where modules[y][x] is true for dark.
 * The smallest version that fits is used; a text that does not fit into version 40 throws a RangeError.
 */
export function qrEncode(text, levelName = 'M') {
  const level = LEVELS[levelName];
  if (!level) throw RangeError('unknown error correction level');
  text = String(text);
  const alnum = isAlnum(text);
  const bytes = alnum ? null : new TextEncoder().encode(text);
  const countBits = version => alnum ? (version < 10 ? 9 : version < 27 ? 11 : 13) : (version < 10 ? 8 : 16);
  const payloadBits = alnum ? Math.floor(text.length / 2) * 11 + (text.length % 2) * 6 : bytes.length * 8;
  let version = 1;
  for (; ; version++) {
    if (version > 40) throw RangeError('text too long for a QR code');
    if (4 + countBits(version) + payloadBits <= dataCodewords(version, level) * 8) break;
  }
  // Data bits: mode 0100 (byte), the length, the bytes, a terminator, padding to a byte and pad codewords.
  const bits = [];
  const push = (value, count) => { for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  if (alnum) {
    push(2, 4);
    push(text.length, countBits(version));
    for (let i = 0; i < text.length; i += 2) {
      const a = ALNUM.indexOf(text[i]);
      if (i + 1 < text.length) push(a * 45 + ALNUM.indexOf(text[i + 1]), 11);
      else push(a, 6);
    }
  } else {
    push(4, 4);
    push(bytes.length, countBits(version));
    bytes.forEach(byte => push(byte, 8));
  }
  const capacity = dataCodewords(version, level) * 8;
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - bits.length % 8) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((acc, bit) => acc << 1 | bit, 0));

  // Split into blocks, add Reed-Solomon codewords, interleave.
  const blockCount = level.blocks[version], eccLen = level.ecc[version];
  const raw = Math.floor(rawModules(version) / 8);
  const shortCount = blockCount - raw % blockCount, shortLen = Math.floor(raw / blockCount);
  const divisor = rsDivisor(eccLen);
  const blocks = [];
  for (let i = 0, k = 0; i < blockCount; i++) {
    const chunk = data.slice(k, k + shortLen - eccLen + (i < shortCount ? 0 : 1));
    k += chunk.length;
    const ecc = rsRemainder(chunk, divisor);
    if (i < shortCount) chunk.push(0);
    blocks.push(chunk.concat(ecc));
  }
  const codewords = [];
  for (let i = 0; i < blocks[0].length; i++) {
    blocks.forEach((block, j) => { if (i !== shortLen - eccLen || j >= shortCount) codewords.push(block[i]); });
  }

  // Function patterns.
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { modules[y][x] = dark; fixed[y][x] = true; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  const align = alignmentPositions(version), last = align.length - 1;
  align.forEach((ax, i) => align.forEach((ay, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const drawFormat = mask => {
    const value = level.bits << 3 | mask;
    let rem = value;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const word = (value << 10 | rem) ^ 0x5412;
    const bit = i => ((word >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const word = version << 12 | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((word >>> i) & 1) === 1, a = size - 11 + i % 3, b = Math.floor(i / 3);
      set(a, b, dark); set(b, a, dark);
    }
  }

  // Codewords in the two-column zigzag from the bottom right corner.
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (fixed[y][x] || index >= codewords.length * 8) continue;
        modules[y][x] = ((codewords[index >>> 3] >>> (7 - (index & 7))) & 1) === 1;
        index++;
      }
    }
  }

  const applyMask = mask => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) modules[y][x] = !modules[y][x];
  };
  let best = 0, bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask);
    drawFormat(mask);
    const score = penalty(modules);
    if (score < bestScore) { best = mask; bestScore = score; }
    applyMask(mask);
  }
  applyMask(best);
  drawFormat(best);
  return { version, size, level: levelName, mask: best, modules };
}

// The share QR: level H (30% recovery) leaves room for the centre mark.
export const SHARE_LEVEL = 'H';
export const QUIET = 4;
// The centre pad: an odd number of modules, about 22% of the symbol width, never smaller than 5 modules.
export function centerPad(size) {
  let n = Math.max(5, Math.round(size * 0.22));
  if (n % 2 === 0) n++;
  const start = (size - n) / 2;
  return { start, end: start + n, n };
}
const attr = value => String(value).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const inFinder = (x, y, size) => (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);

// The app's ball mark (the header brand mark, viewBox 0 0 32 32), placed into a square at (x, y) of side s.
function ballMark(x, y, s) {
  const k = s / 32, at = v => +(v * k).toFixed(3);
  return `<g transform="translate(${+x.toFixed(3)} ${+y.toFixed(3)})" class="qr-mark">
    <circle cx="${at(16)}" cy="${at(16)}" r="${at(13)}" fill="none" stroke-width="${at(2.5)}"/>
    <path d="M${at(3)} ${at(16)}a${at(13)} ${at(13)} 0 0 1 ${at(26)} 0" class="qr-mark-fill"/>
    <path d="M${at(3)} ${at(16)}h${at(26)}" fill="none" stroke-width="${at(2.5)}"/>
    <circle cx="${at(16)}" cy="${at(16)}" r="${at(4.5)}" class="qr-mark-hole" stroke-width="${at(2.5)}"/></g>`;
}

/**
 * The styled SVG of a share link: white background with a 4-module quiet zone, rounded dark modules, brand-red finder eyes,
 * the ball mark on a white pad in the centre. Colours come from the --qr-* tokens (class names); `inline` writes them as attributes
 * for a stand-alone image (PNG export), taking the values from `colors`.
 */
export function qrSvg(text, { colors = null, label = '' } = {}) {
  const { size, modules } = qrEncode(text, SHARE_LEVEL);
  const full = size + QUIET * 2, pad = centerPad(size);
  const inPad = (x, y) => x >= pad.start && x < pad.end && y >= pad.start && y < pad.end;
  let dots = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!modules[y][x] || inFinder(x, y, size) || inPad(x, y)) continue;
      dots += `M${x + QUIET + 0.06} ${y + QUIET + 0.36}v0.28a0.3 0.3 0 0 0 0.3 0.3h0.28a0.3 0.3 0 0 0 0.3 -0.3v-0.28a0.3 0.3 0 0 0 -0.3 -0.3h-0.28a0.3 0.3 0 0 0 -0.3 0.3z`;
    }
  }
  const eyes = [[0, 0], [size - 7, 0], [0, size - 7]].map(([ex, ey]) => {
    const x = ex + QUIET, y = ey + QUIET;
    return `<rect x="${x + 0.5}" y="${y + 0.5}" width="6" height="6" rx="1.6" fill="none" stroke-width="1" class="qr-eye-ring"/>
      <rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="0.8" class="qr-eye"/>`;
  }).join('');
  const padX = pad.start + QUIET, inset = 0.6;
  const fill = name => colors ? ` fill="${colors[name]}"` : '';
  const stroke = name => colors ? ` stroke="${colors[name]}"` : '';
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" class="qr-code" role="img"${label ? ` aria-label="${attr(label)}"` : ''} shape-rendering="geometricPrecision">
    <rect width="${full}" height="${full}" class="qr-light"${fill('light')}/>
    <path d="${dots}" class="qr-dark"${fill('dark')}/>${eyes}
    <rect x="${padX}" y="${padX}" width="${pad.n}" height="${pad.n}" rx="${pad.n * 0.22}" class="qr-light"${fill('light')}/>
    ${ballMark(padX + inset, padX + inset, pad.n - inset * 2)}</svg>`;
  if (colors) {
    svg = svg.replace(/class="qr-eye-ring"/g, `class="qr-eye-ring"${stroke('eye')}`).replace(/class="qr-eye"/g, `class="qr-eye"${fill('eye')}`)
      .replace('class="qr-mark"', `class="qr-mark"${stroke('eye')}`).replace('class="qr-mark-fill"', `class="qr-mark-fill"${fill('eye')}`)
      .replace('class="qr-mark-hole"', `class="qr-mark-hole"${fill('light')}${stroke('eye')}`);
  }
  return svg;
}

/** A plain code (square modules, dark on white, a 4-module quiet zone) for dense frames, such as the offline collection QR. */
export function qrPlainSvg(text, { level = 'L', label = '' } = {}) {
  const { size, modules } = qrEncode(text, level);
  const full = size + QUIET * 2;
  let path = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!modules[y][x]) continue;
      let run = 1;
      while (x + run < size && modules[y][x + run]) run++;
      path += `M${x + QUIET} ${y + QUIET}h${run}v1h-${run}z`;
      x += run - 1;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" class="qr-code" role="img"${label ? ` aria-label="${attr(label)}"` : ''} shape-rendering="crispEdges">
    <rect width="${full}" height="${full}" class="qr-light"/><path d="${path}" class="qr-dark"/></svg>`;
}
