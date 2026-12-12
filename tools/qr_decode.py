"""A small independent QR decoder for tests: byte and alphanumeric modes, versions 1-40, all levels, Reed-Solomon error correction.

It reads a module grid (rows of 0/1) or samples one from a clean rendered image (a white quiet zone, axis-aligned, as
web/qr.js draws it) and returns the text. It does not share code with the encoder in web/qr.js, so a test that
encodes there and decodes here checks the encoder against the standard, not against itself.
"""

# Error correction codewords per block and the number of blocks, by level and version (ISO/IEC 18004 table 9).
ECC = {
    'L': [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    'M': [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    'Q': [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    'H': [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
}
BLOCKS = {
    'L': [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    'M': [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    'Q': [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    'H': [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
}
# Alignment pattern centres (table E.1).
ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58],
         [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86],
         [6, 34, 62, 90], [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106], [6, 32, 58, 84, 110],
         [6, 30, 58, 86, 114], [6, 34, 62, 90, 118], [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130],
         [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142], [6, 34, 62, 90, 118, 146],
         [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154], [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162],
         [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170]]
LEVEL_BITS = {1: 'L', 0: 'M', 3: 'Q', 2: 'H'}
ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
MASKS = [
    lambda r, c: (r + c) % 2 == 0, lambda r, c: r % 2 == 0, lambda r, c: c % 3 == 0, lambda r, c: (r + c) % 3 == 0,
    lambda r, c: (r // 2 + c // 3) % 2 == 0, lambda r, c: (r * c) % 2 + (r * c) % 3 == 0,
    lambda r, c: ((r * c) % 2 + (r * c) % 3) % 2 == 0, lambda r, c: ((r + c) % 2 + (r * c) % 3) % 2 == 0,
]

# GF(256) with 0x11D via log tables.
EXP, LOG = [0] * 512, [0] * 256
_x = 1
for _i in range(255):
    EXP[_i], LOG[_x] = _x, _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    EXP[_i] = EXP[_i - 255]


def mul(a, b):
    return 0 if a == 0 or b == 0 else EXP[LOG[a] + LOG[b]]


def div(a, b):
    return 0 if a == 0 else EXP[(LOG[a] - LOG[b]) % 255]


def poly_eval(poly, x):  # highest degree first
    y = 0
    for coef in poly:
        y = mul(y, x) ^ coef
    return y


def rs_correct(block, nsym):
    """Corrects a block (data + nsym check codewords) in place; raises ValueError when it cannot."""
    synd = [poly_eval(block, EXP[i]) for i in range(nsym)]
    if not any(synd):
        return block, 0
    # Berlekamp-Massey over highest-degree-first polynomials, then the locator lowest degree first.
    loc, old = [1], [1]
    for i in range(nsym):
        delta = synd[i]
        for j in range(1, len(loc)):
            delta ^= mul(loc[-(j + 1)], synd[i - j])
        old = old + [0]
        if delta:
            if len(old) > len(loc):
                new = [mul(c, delta) for c in old]
                old = [div(c, delta) for c in loc]
                loc = new
            scaled = [mul(c, delta) for c in old]
            width = max(len(loc), len(scaled))
            loc = [(loc[k - width + len(loc)] if k >= width - len(loc) else 0) ^ (scaled[k - width + len(scaled)] if k >= width - len(scaled) else 0)
                   for k in range(width)]
    while loc and loc[0] == 0:
        loc.pop(0)
    err = loc[::-1]
    count = len(err) - 1
    if count * 2 > nsym:
        raise ValueError('too many errors')
    n = len(block)
    positions = [p for p in range(n) if poly_eval(err[::-1], EXP[(255 - (n - 1 - p)) % 255]) == 0]
    if len(positions) != count:
        raise ValueError('could not locate errors')
    # Forney: the evaluator omega = S(x) * Lambda(x) mod x^nsym (lowest degree first).
    omega = [0] * nsym
    for i in range(nsym):
        for j in range(len(err)):
            if i + j < nsym:
                omega[i + j] ^= mul(synd[i], err[j])
    for p in positions:
        x = EXP[n - 1 - p]
        x_inv = div(1, x)
        num = 0
        for i, coef in enumerate(omega):
            num ^= mul(coef, EXP[(LOG[x_inv] * i) % 255] if x_inv else 0)
        den = 0
        for i in range(1, len(err), 2):  # the formal derivative keeps odd powers
            den ^= mul(err[i], EXP[(LOG[x_inv] * (i - 1)) % 255])
        block[p] ^= mul(x, div(num, den))
    if any(poly_eval(block, EXP[i]) for i in range(nsym)):
        raise ValueError('correction failed')
    return block, count


def format_words():
    words = {}
    for level_bits in range(4):
        for mask in range(8):
            data = level_bits << 3 | mask
            rem = data << 10
            for i in range(14, 9, -1):
                if rem >> i & 1:
                    rem ^= 0x537 << (i - 10)
            words[(data << 10 | rem) ^ 0x5412] = (LEVEL_BITS[level_bits], mask)
    return words


FORMATS = format_words()


def function_mask(version):
    size = version * 4 + 17
    fn = [[False] * size for _ in range(size)]

    def box(r0, c0, h, w):
        for r in range(max(0, r0), min(size, r0 + h)):
            for c in range(max(0, c0), min(size, c0 + w)):
                fn[r][c] = True

    box(0, 0, 9, 9); box(0, size - 8, 9, 8); box(size - 8, 0, 8, 9)  # finders, separators, format areas
    box(6, 0, 1, size); box(0, 6, size, 1)  # timing
    centres = ALIGN[version - 1]
    for r in centres:
        for c in centres:
            if (r, c) in ((6, 6), (6, centres[-1]), (centres[-1], 6)):
                continue
            box(r - 2, c - 2, 5, 5)
    if version >= 7:
        box(0, size - 11, 6, 3); box(size - 11, 0, 3, 6)
    return fn


def decode_grid(grid):
    """grid: list of rows (strings of '0'/'1' or lists of bools), dark = 1. Returns (text, corrected codewords)."""
    g = [[bool(int(v)) if isinstance(v, str) else bool(v) for v in row] for row in grid]
    size = len(g)
    version = (size - 17) // 4
    assert version * 4 + 17 == size and 1 <= version <= 40, f'bad size {size}'
    # Format info: the copy around the top-left finder, bit 14 first.
    coords = [(8, c) for c in (0, 1, 2, 3, 4, 5, 7, 8)] + [(r, 8) for r in (7, 5, 4, 3, 2, 1, 0)]
    word = 0
    for r, c in coords:
        word = word << 1 | g[r][c]
    second = 0
    for r, c in [(size - 1 - i, 8) for i in range(7)] + [(8, size - 8 + i) for i in range(8)]:
        second = second << 1 | g[r][c]
    level, mask = min(FORMATS.items(), key=lambda kv: min(bin(kv[0] ^ word).count('1'), bin(kv[0] ^ second).count('1')))[1]
    fn = function_mask(version)
    bits = []
    upward = True
    col = size - 1
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(size - 1, -1, -1) if upward else range(size)
        for r in rows:
            for c in (col, col - 1):
                if not fn[r][c]:
                    bits.append(g[r][c] ^ MASKS[mask](r, c))
        upward = not upward
        col -= 2
    total = len(bits) // 8
    codewords = [int(''.join('1' if b else '0' for b in bits[i * 8:i * 8 + 8]), 2) for i in range(total)]
    nblocks, nsym = BLOCKS[level][version - 1], ECC[level][version - 1]
    short = nblocks - total % nblocks
    short_data = total // nblocks - nsym
    lengths = [short_data + (1 if i >= short else 0) for i in range(nblocks)]
    blocks = [[] for _ in range(nblocks)]
    k = 0
    for i in range(max(lengths)):
        for b in range(nblocks):
            if i < lengths[b]:
                blocks[b].append(codewords[k]); k += 1
    for i in range(nsym):
        for b in range(nblocks):
            blocks[b].append(codewords[k]); k += 1
    data, fixed = [], 0
    for b in blocks:
        b, n = rs_correct(b, nsym)
        fixed += n
        data += b[:-nsym]
    bitstr = ''.join(f'{x:08b}' for x in data)
    mode = int(bitstr[:4], 2)
    if mode == 2:  # alphanumeric
        count_bits = 9 if version < 10 else 11 if version < 27 else 13
        length = int(bitstr[4:4 + count_bits], 2)
        pos, chars = 4 + count_bits, []
        while len(chars) < length:
            if length - len(chars) >= 2:
                value = int(bitstr[pos:pos + 11], 2); pos += 11
                chars += [ALNUM[value // 45], ALNUM[value % 45]]
            else:
                chars.append(ALNUM[int(bitstr[pos:pos + 6], 2)]); pos += 6
        return ''.join(chars), fixed
    assert mode == 4, f'expected byte or alphanumeric mode, got {mode}'
    count_bits = 8 if version < 10 else 16
    length = int(bitstr[4:4 + count_bits], 2)
    start = 4 + count_bits
    raw = bytes(int(bitstr[start + i * 8:start + i * 8 + 8], 2) for i in range(length))
    return raw.decode('utf-8'), fixed


def sample_image(pixels, width, height, threshold=128, quiet=4):
    """pixels: a function (x, y) -> luminance 0..255 of a square rendered code with a white quiet zone of `quiet` modules
    (rounded modules and a centre mark are fine). Returns the module grid sampled at module centres."""
    xs, ys = [], []
    for y in range(height):
        for x in range(width):
            if pixels(x, y) < threshold:
                xs.append(x); ys.append(y)
    left, right, top = min(xs), max(xs) + 1, min(ys)
    module = (width - (right - left)) / (2 * quiet)
    size = round((right - left) / module)
    return [[1 if pixels(int(left + (c + 0.5) * module), int(top + (r + 0.5) * module)) < threshold else 0 for c in range(size)]
            for r in range(size)]
