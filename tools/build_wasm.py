"""WASM SIMD for local photo recognition: web/simd-wasm.js (the module as base64 in JS, no separate .wasm).

No compilers or npm: the module is built by this script from bytecode written below per function — the build
is reproducible (the same bytes; tools/test_simd.py checks that web/simd-wasm.js is built from the current version).

Two functions (both the same as the JS path in web/phash.js and web/embed.js, bit for bit; check — tools/test_simd.py):
  ham(q, nq, idx, n, out)          out[i] (u16) = min over the nq hashes q (32 bytes each) of popcount(q ^ idx[i]) — a 256-bit dHash;
  emb(q, nq, e, scale, n, k, row, out)
                                   out[i] (f32) = min over the nq vectors q (k × f64) of the sums (q[j] − e[i,j]·scale[j])²,
                                   e — int8 (n × k), scale — f32 (k); sums — f64 over j in order, the minimum — like a comparison
                                   with a Float32Array in JS (fround after every improvement). Cards in pairs in f64x2 lanes;
                                   n must be even (JS adds a zero card), row — a 16·k byte scratch.
Memory is imported from JS (e.m); its size is set by web/simd.js.

  python3 tools/build_wasm.py          — write web/simd-wasm.js
  python3 tools/build_wasm.py --check  — only compare (exit code 1 if the file is stale)
"""
from pathlib import Path
import base64, sys

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'web/simd-wasm.js'


def uleb(n):
    out = bytearray()
    while True:
        b = n & 0x7f
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def sleb(n):
    out = bytearray()
    while True:
        b = n & 0x7f
        n >>= 7
        if (n == 0 and not b & 0x40) or (n == -1 and b & 0x40):
            out.append(b)
            return bytes(out)
        out.append(b | 0x80)


def vec(items):
    items = list(items)
    return uleb(len(items)) + b''.join(items)


def section(sid, body):
    return bytes([sid]) + uleb(len(body)) + body


I32, F32, F64, V128 = 0x7f, 0x7d, 0x7c, 0x7b


class F:
    """A function body: local variables by name and instructions."""

    def __init__(self, params, locals_):
        self.names = {}
        for i, (name, _) in enumerate(params + locals_):
            self.names[name] = i
        self.params = [t for _, t in params]
        self.locals = [t for _, t in locals_]
        self.code = bytearray()

    def op(self, *bs):
        self.code += bytes(bs)
        return self

    def get(self, name): return self.op(0x20).raw(uleb(self.names[name]))
    def set(self, name): return self.op(0x21).raw(uleb(self.names[name]))
    def tee(self, name): return self.op(0x22).raw(uleb(self.names[name]))
    def i32(self, v): return self.op(0x41).raw(sleb(v))
    def raw(self, b):
        self.code += b
        return self

    def mem(self, opcode, align, offset=0): return self.op(opcode).raw(uleb(align) + uleb(offset))
    def simd(self, opcode): return self.op(0xfd).raw(uleb(opcode))
    def v128_load(self, offset=0): return self.simd(0x00).raw(uleb(4) + uleb(offset))
    def lane(self, opcode, lane): return self.simd(opcode).op(lane)

    def body(self):
        groups = []
        for t in self.locals:
            if groups and groups[-1][1] == t:
                groups[-1][0] += 1
            else:
                groups.append([1, t])
        loc = vec(uleb(c) + bytes([t]) for c, t in groups)
        b = loc + bytes(self.code) + b'\x0b'
        return uleb(len(b)) + b


# Instructions
BLOCK, LOOP, END, BR, BR_IF, SELECT = 0x02, 0x03, 0x0b, 0x0c, 0x0d, 0x1b
I32_ADD, I32_MUL, I32_SHL, I32_LT_U, I32_GE_U, F64_MUL = 0x6a, 0x6c, 0x74, 0x49, 0x4f, 0xa2
I32_LOAD8_S, I32_STORE16, F32_LOAD, F64_LOAD, F32_STORE = 0x2c, 0x3b, 0x2a, 0x2b, 0x38
V128_STORE = 0x0b
F64_CONVERT_I32_S, F64_PROMOTE_F32 = 0xb7, 0xbb
# SIMD (after 0xfd)
V128_XOR, V128_BITSELECT, I8X16_POPCNT, I8X16_ADD = 0x51, 0x52, 0x62, 0x6e
I16X8_EXTADD_U, I32X4_EXTADD_U, I32X4_EXTRACT = 0x7d, 0x7f, 0x1b
F64X2_SPLAT, F64X2_REPLACE = 0x14, 0x22
F64X2_ADD, F64X2_SUB, F64X2_MUL, F64X2_LT = 0xf0, 0xf1, 0xf2, 0x49
F32X4_DEMOTE, F64X2_PROMOTE, F32X4_EXTRACT = 0x5e, 0x5f, 0x1f


def ham():
    f = F([('q', I32), ('nq', I32), ('idx', I32), ('n', I32), ('out', I32)],
          [('end', I32), ('qp', I32), ('qend', I32), ('m', I32), ('d', I32), ('a', V128), ('b', V128), ('v', V128)])
    f.get('idx').get('n').i32(5).op(I32_SHL).op(I32_ADD).set('end')
    f.get('q').get('nq').i32(5).op(I32_SHL).op(I32_ADD).set('qend')
    f.op(BLOCK, 0x40).op(LOOP, 0x40)
    f.get('idx').get('end').op(I32_GE_U).op(BR_IF, 1)
    f.get('idx').v128_load(0).set('a')
    f.get('idx').v128_load(16).set('b')
    f.i32(256).set('m')
    f.get('q').set('qp')
    # loop over the query hashes
    f.op(BLOCK, 0x40).op(LOOP, 0x40)
    f.get('qp').get('qend').op(I32_GE_U).op(BR_IF, 1)
    f.get('qp').v128_load(0).get('a').simd(V128_XOR).simd(I8X16_POPCNT)
    f.get('qp').v128_load(16).get('b').simd(V128_XOR).simd(I8X16_POPCNT)
    f.simd(I8X16_ADD).simd(I16X8_EXTADD_U).simd(I32X4_EXTADD_U).set('v')
    f.get('v').lane(I32X4_EXTRACT, 0).get('v').lane(I32X4_EXTRACT, 1).op(I32_ADD)
    f.get('v').lane(I32X4_EXTRACT, 2).get('v').lane(I32X4_EXTRACT, 3).op(I32_ADD).op(I32_ADD).set('d')
    # m = d < m ? d : m
    f.get('d').get('m').get('d').get('m').op(I32_LT_U).op(SELECT).set('m')
    f.get('qp').i32(32).op(I32_ADD).set('qp')
    f.op(BR, 0).op(END).op(END)
    f.get('out').get('m').mem(I32_STORE16, 1)
    f.get('idx').i32(32).op(I32_ADD).set('idx')
    f.get('out').i32(2).op(I32_ADD).set('out')
    f.op(BR, 0).op(END).op(END)
    return f


def emb():
    f = F([('q', I32), ('nq', I32), ('e', I32), ('scale', I32), ('n', I32), ('k', I32), ('row', I32), ('out', I32)],
          [('i', I32), ('j', I32), ('qp', I32), ('rp', I32), ('ep', I32),
           ('m', V128), ('d', V128), ('t', V128), ('s', F64)])
    f.i32(0).set('i')
    f.op(BLOCK, 0x40).op(LOOP, 0x40)
    f.get('i').get('n').op(I32_GE_U).op(BR_IF, 1)
    # row[j] = (e[i,j]·scale[j], e[i+1,j]·scale[j]) — like e[o + j] * scale[j] in JS (int8 and f32 → f64, one multiplication)
    f.get('e').get('i').get('k').op(I32_MUL).op(I32_ADD).set('ep')
    f.i32(0).set('j')
    f.get('row').set('rp')
    f.op(BLOCK, 0x40).op(LOOP, 0x40)
    f.get('j').get('k').op(I32_GE_U).op(BR_IF, 1)
    f.get('scale').get('j').i32(2).op(I32_SHL).op(I32_ADD).mem(F32_LOAD, 2).op(F64_PROMOTE_F32).set('s')
    f.get('rp')
    f.get('ep').get('j').op(I32_ADD).mem(I32_LOAD8_S, 0).op(F64_CONVERT_I32_S).get('s').op(F64_MUL)
    f.simd(F64X2_SPLAT)
    f.get('ep').get('j').op(I32_ADD).get('k').op(I32_ADD).mem(I32_LOAD8_S, 0).op(F64_CONVERT_I32_S).get('s').op(F64_MUL)
    f.lane(F64X2_REPLACE, 1)
    f.simd(V128_STORE).raw(uleb(4) + uleb(0))
    f.get('rp').i32(16).op(I32_ADD).set('rp')
    f.get('j').i32(1).op(I32_ADD).set('j')
    f.op(BR, 0).op(END).op(END)
    # m = +inf in both lanes
    f.op(0x44).raw(b'\x00\x00\x00\x00\x00\x00\xf0\x7f').simd(F64X2_SPLAT).set('m')
    f.get('q').set('qp')
    f.op(BLOCK, 0x40).op(LOOP, 0x40)
    f.get('qp').get('q').get('nq').get('k').op(I32_MUL).i32(3).op(I32_SHL).op(I32_ADD).op(I32_GE_U).op(BR_IF, 1)
    f.op(0x44).raw(b'\x00' * 8).simd(F64X2_SPLAT).set('d')
    f.get('row').set('rp')
    f.i32(0).set('j')
    f.op(BLOCK, 0x40).op(LOOP, 0x40)
    f.get('j').get('k').op(I32_GE_U).op(BR_IF, 1)
    # t = q[j] − row[j]; d += t·t (per lane — the same f64 operations as in JS)
    f.get('qp').get('j').i32(3).op(I32_SHL).op(I32_ADD).mem(F64_LOAD, 3).simd(F64X2_SPLAT)
    f.get('rp').v128_load(0).simd(F64X2_SUB).tee('t')
    f.get('t').simd(F64X2_MUL).get('d').simd(F64X2_ADD).set('d')
    f.get('rp').i32(16).op(I32_ADD).set('rp')
    f.get('j').i32(1).op(I32_ADD).set('j')
    f.op(BR, 0).op(END).op(END)
    # m = d < m ? f32(d) : m — like `if (d < out[i]) out[i] = d` with a Float32Array
    f.get('d').simd(F32X4_DEMOTE).simd(F64X2_PROMOTE).get('m').get('d').get('m').simd(F64X2_LT).simd(V128_BITSELECT).set('m')
    f.get('qp').get('k').i32(3).op(I32_SHL).op(I32_ADD).set('qp')
    f.op(BR, 0).op(END).op(END)
    f.get('m').simd(F32X4_DEMOTE).set('t')
    f.get('out').get('i').i32(2).op(I32_SHL).op(I32_ADD).get('t').lane(F32X4_EXTRACT, 0).mem(F32_STORE, 2)
    f.get('out').get('i').i32(2).op(I32_SHL).op(I32_ADD).get('t').lane(F32X4_EXTRACT, 1).mem(F32_STORE, 2, 4)
    f.get('i').i32(2).op(I32_ADD).set('i')
    f.op(BR, 0).op(END).op(END)
    return f


def module():
    funcs = [('ham', ham()), ('emb', emb())]
    types = vec(b'\x60' + vec(bytes([t]) for t in f.params) + vec([]) for _, f in funcs)
    imports = vec([uleb(1) + b'e' + uleb(1) + b'm' + b'\x02\x00' + uleb(1)])  # (import "e" "m" (memory 1))
    fsec = vec(uleb(i) for i in range(len(funcs)))
    exports = vec(uleb(len(name)) + name.encode() + b'\x00' + uleb(i) for i, (name, _) in enumerate(funcs))
    code = vec(f.body() for _, f in funcs)
    return (b'\x00asm\x01\x00\x00\x00' + section(1, types) + section(2, imports) + section(3, fsec)
            + section(7, exports) + section(10, code))


def render():
    b64 = base64.b64encode(module()).decode()
    lines = [b64[i:i + 100] for i in range(0, len(b64), 100)]
    return ('// Built by tools/build_wasm.py — do not edit by hand. WASM SIMD for web/simd.js (photo recognition index search).\n'
            'export const WASM = \'' + '\' +\n  \''.join(lines) + '\';\n')


if __name__ == '__main__':
    text = render()
    if '--check' in sys.argv:
        ok = OUT.exists() and OUT.read_text() == text
        print('web/simd-wasm.js ' + ('is up to date' if ok else 'is stale: python3 tools/build_wasm.py'))
        sys.exit(0 if ok else 1)
    OUT.write_text(text)
    print(f'web/simd-wasm.js: {len(module())} B module, {len(text)} B file')
