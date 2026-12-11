// Ускорение поиска по индексам распознавания фото на WASM SIMD (модуль — web/simd-wasm.js, собирает tools/build_wasm.py).
// Расстояния те же, что у JS-пути в phash.js (hashDistances) и embed.js (embedDistances), бит в бит: tools/test_simd.py.
// Без поддержки WASM SIMD (Safari < 16.4, старый Android WebView, запрет CSP) или при сбое WASM — тихо остаётся JS. Индекс копируется в память WASM
// один раз при загрузке (~1.3 МБ); фото туда не попадает — только хэши и векторы окна карты.

import { WASM } from './simd-wasm.js';
import { b64bytes } from './embed.js';

let mod = null;
const bytes = () => b64bytes(WASM);

/** Есть ли WASM SIMD (проверка самого модуля: popcnt, f64x2). */
export function simdSupported() {
  try { return typeof WebAssembly === 'object' && WebAssembly.validate(bytes()); } catch { return false; }
}

const align = v => (v + 15) & ~15;

/**
 * Подключить ускорение к индексу из phash.loadIndex: index.fast.scan и index.emb.fast.embed.
 * false — WASM недоступен, индекс остаётся на JS.
 */
export async function attachSimd(index) {
  if (!simdSupported()) return false;
  const n = index.ids.length, E = index.emb, k = E?.dim || 0, nE = n + (n & 1), QH = 0, MAXH = 64, MAXE = 16;
  const QE = align(QH + MAXH * 32), ROW = align(QE + MAXE * k * 8), IDX = align(ROW + 16 * k), HOUT = align(IDX + n * 32);
  const EI = align(HOUT + n * 2), SCALE = align(EI + nE * k), EOUT = align(SCALE + k * 4), total = EOUT + nE * 4;
  try {
    const memory = new WebAssembly.Memory({ initial: Math.ceil(total / 65536) });
    mod ||= await WebAssembly.compile(bytes());
    const { ham, emb } = (await WebAssembly.instantiate(mod, { e: { m: memory } })).exports;
    const buf = memory.buffer, u8 = new Uint8Array(buf);
    new Uint32Array(buf, IDX, n * 8).set(index.words);
    const hout = new Uint16Array(buf, HOUT, n);
    index.fast = {
      scan(_, hashes, out) {
        if (hashes.length > MAXH) return false;
        try {
          hashes.forEach((h, i) => u8.set(h, QH + i * 32));
          ham(QH, hashes.length, IDX, n, HOUT);
        } catch { delete index.fast; return false; }   // сбой WASM — дальше JS
        out.set(hout);
        return true;
      },
    };
    if (E && E.ids.length === n) {
      new Int8Array(buf, EI, n * k).set(E.e);
      new Float32Array(buf, SCALE, k).set(E.scale);
      const q = new Float64Array(buf, QE, MAXE * k), eout = new Float32Array(buf, EOUT, n);
      E.fast = {
        embed(_, qs, out) {
          if (qs.length > MAXE || qs.some(v => v.length !== k)) return false;
          try {
            qs.forEach((v, i) => q.set(v, i * k));
            emb(QE, qs.length, EI, SCALE, nE, k, ROW, EOUT);
          } catch { delete E.fast; return false; }
          out.set(eout);
          return true;
        },
      };
    }
    return true;
  } catch { return false; }
}
