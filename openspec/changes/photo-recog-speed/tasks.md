## 1. Замер

- [x] 1.1 Разбивка по этапам в Chrome: desktop, CPU 4×, эмуляция телефона (`tools/browser_bench.py --stages`)

## 2. Код

- [x] 2.1 Оптимизации JS без изменения результата; сверка на всём бенчмарке бит в бит
- [x] 2.2 WASM SIMD для поиска по индексам за флагом `simd` (`tools/build_wasm.py`, `tools/test_simd.py`)
- [x] 2.3 Разбор в Web Worker за флагом `worker`; рамки Gemini через воркер
- [x] 2.4 CSP `'wasm-unsafe-eval'`, SW `v98`

## 3. Решение владельца

- [ ] 3.1 Проверить флаг на телефоне (Android Chrome, iOS Safari): `?recog=simd,worker`
- [ ] 3.2 Решить, включать ли флаги по умолчанию
