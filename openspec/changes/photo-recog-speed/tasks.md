## 1. Measurement

- [x] 1.1 Per-stage breakdown in Chrome: desktop, 4× CPU, phone emulation (`tools/browser_bench.py --stages`)

## 2. Code

- [x] 2.1 JS optimizations without changing the result; bit-for-bit check on the whole benchmark
- [x] 2.2 WASM SIMD for index search behind the `simd` flag (`tools/build_wasm.py`, `tools/test_simd.py`)
- [x] 2.3 Parsing in a Web Worker behind the `worker` flag; Gemini frames through the worker
- [x] 2.4 CSP `'wasm-unsafe-eval'`, SW `v100`
- [x] 2.5 SIMD and the worker by default, fallback without WASM / without a worker, `?recog=js` (`tools/test_simd.py`)

## 3. Release

- [x] 3.1 Owner's decision: enable by default (2026-12-11)
- [ ] 3.2 `make pwa`; in production: a single card and a 3×3 page — the same answers, CSP, fallback without WASM, no console errors
