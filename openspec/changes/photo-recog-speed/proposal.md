## Why

On 2026-12-11 the owner asked to speed up local photo recognition: one photo on Android takes ~142 ms, a 3×3 binder
page 243 ms in Chrome on a desktop and ~1 s with 4× CPU throttling. The main thread is busy all that time:
the interface does not respond.

## What Changes

- **No flag, the result is bit-for-bit the same** (checked on all 1435 benchmark photos: frames, fallback frames, top-12,
  distances): faster photo downscaling for the detector, Sobel (no `Math.hypot`/`atan2` per pixel), quad
  search, edge refinement, artwork window sampling for pHash, picking the 12 nearest in O(n) instead of sorting
  21k distances, base64 index decoding.
- **On by default (owner's decision 2026-12-11, after checking the prototype behind a flag):**
  - WASM SIMD — dHash index search and descriptor distances (`web/simd.js`, the 572 B module is built by
    `tools/build_wasm.py` without compilers or npm). No WASM SIMD (old iOS Safari, Android WebView), the CSP forbids
    compilation, or WASM crashed — it silently stays on JS.
  - Photo parsing in a Web Worker (`web/recog-worker.js`, OffscreenCanvas): the interface does not freeze. No module worker
    or OffscreenCanvas, the worker did not load or crashed — parsing on the main thread as before, with no error for the user.
  - Debugging: `?recog=js` — neither, `?recog=simd` / `?recog=worker` — only one (remembered on the device),
    `?recog=default` — back to the default.
- CSP: `'wasm-unsafe-eval'` is added to `script-src` (WebAssembly compilation only, not JS `eval`).
- `tools/browser_bench.py`: phone emulation, flags, per-stage breakdown with the CDP profiler, main thread stall,
  comparison with a commit. `tools/test_simd.py`: WASM = JS bit for bit, worker = main thread.
- Service worker — cache `v100`, new files in the shell. IndexedDB, the sync protocol, sheets and the backend do not change.

## Non-goals

- WebGPU: the descriptor is a projection to 64 numbers and a search over 21k vectors (~1.3M multiplications), ~0.3 ms on WASM SIMD;
  launching a shader and reading the result back costs more than the work itself.
- Changing the algorithm or indexes (a smaller detector WORK, etc.) — accuracy must not change.

## Impact

`web/detect.js`, `web/phash.js`, `web/embed.js`, `web/numstrip.js`, `web/app.js`, new `web/recog.js`,
`web/recog-worker.js`, `web/simd.js`, `web/simd-wasm.js`; `web/_headers`, `web/sw.js`; `tools/build_wasm.py`,
`tools/browser_bench.py`, `tools/test_simd.py`, `tools/test_detect.py`, `tools/test_browser_bench.py`.
