## Context

Measurements — `tools/browser_bench.py` on the synthetic `recog_bench` set (15 photos each: 3×3 binder pages, handheld,
clean), headless Chrome 158 on a Mac (M-series, 18 cores); "phone" is Pixel 7 emulation (screen, touch, UA) with CPU
throttling via CDP (×4 — a mid-range Android, ×6 — a budget one). This is a model, not a measurement on a phone. Medians per photo, ms.
`tools/browser_bench.py --compare origin/main` on the original code gives 245 ms per page on a desktop and ~1 s at ×4 —
the same numbers the owner saw.

## Where the time goes (before the changes, CDP profiler, ms per photo averaged over the set, desktop ×1)

| stage | ms | | stage | ms |
|---|---:|---|---|---:|
| dHash index search (21k × 256 bits) | 29 | | artwork window pHash | 12 |
| detector: quad search | 20 | | detector: edge refinement | 10 |
| detector: Sobel | 13 | | detector: photo downscale | 9 |
| descriptor search (21k × 64) | 8 | | JPEG decoding | 5 |
| number strip | 3 | | descriptor features | 2 |

Plus outside recognition: `shrink` of a 12 MP shot → 1600 px ~42 ms (×4: ~105 ms), the first index load 55 ms (×4: 221 ms).
All of recognition is one synchronous chunk on the main thread: the interface is frozen the whole time.

## Decisions

- **JS first, without changing the result.** The same floating-point operations in the same order: where a fast estimate
  (√ instead of `Math.hypot`) could differ from the old one in the last bit, the decision is taken with a margin, and near the boundary
  it is computed the old way. Check — bit-for-bit equality of all detector and matching outputs on the 1435 benchmark photos.
- **WASM SIMD only for index search.** The dHash distance is `i8x16.popcnt` over two v128: a full pass over the
  index takes 0.013 ms vs 0.6 ms in JS (×45). The descriptor — two cards at a time in `f64x2` lanes with the same summation order
  as in JS, so bit for bit. The 572 B module is built by a Python script from bytecode: no compilers, npm or binaries in git.
- **Web Worker — for responsiveness, not speed.** Parse time is the same (+~1 ms for transfer), but the main thread is free.
  Pixels stay in the worker until the Gemini frames are matched, then they are released; only frames, top and distances go out.
- **Not done:** WebGPU (~0.3 ms of work, startup costs more), WASM for the detector (branchy logic, small gain for
  a noticeable amount of code), a smaller detector WORK (changes the result).

## Results (p50 medians, ms; stall — the longest main-thread gap)

| profile | type | main | JS (no flag) | +simd | +simd,worker: stall |
|---|---|---:|---:|---:|---:|
| desktop ×1 | 3×3 page | 245 | 172 (−30%) | 146 (−40%) | 6 (was 246) |
| desktop ×1 | single card (handheld) | 62 | 42 (−32%) | 38 (−39%) | 6 |
| desktop ×4 | 3×3 page | 1027 | 705 (−31%) | 561 (−45%) | 5 |
| desktop ×4 | single card | 247 | 179 (−27%) | 154 (−38%) | 5 |
| phone ×4 | 3×3 page | 1068 | 756 (−29%) | 552 (−48%) | 5 |
| phone ×4 | single card | 261 | 181 (−30%) | 163 (−38%) | 5 |
| phone ×6 | 3×3 page | 1645 | 1127 (−31%) | 874 (−47%) | 5 |
| phone ×6 | single card | 379 | 256 (−32%) | 232 (−39%) | 5 |

CDP throttling does not apply to the worker, so worker times at ×4/×6 are not shown: they equal the "+simd" column.
Index loading: 55 → 10 ms (×4: 221 → 33 ms). Accuracy: `make bench` — all metrics equal pocket-v1.

## Risks / Trade-offs

- `'wasm-unsafe-eval'` in the CSP allows the page to compile WebAssembly; JS `eval` is still forbidden.
- The worker keeps the indexes in its own memory instead of the page's (not double: the page does not load them then); on fallback to the main
  thread the indexes are loaded there.
- On by default; `?recog=js` is a debug escape hatch to the old path.
