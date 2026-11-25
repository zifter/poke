## 1. Зеркало

- [x] 1.1 Бакет R2 `pokedex-images`, `worker/index.js`, привязки в `wrangler.jsonc`; тест `tools/test_mirror.py`
- [x] 1.2 `tools/mirror_images.py` (`make images`): список каталога, промо без картинки, подмена мёртвых картинок scrydex
- [x] 1.3 Первая заливка всех картинок

## 2. Приложение и бэкенд

- [x] 2.1 Service worker: сначала зеркало, затем источник; проверка в Chrome через `wrangler dev`
- [x] 2.2 `fillPromoImages_` (номер без ведущих нулей), тест `tools/test_promo_images.py`
- [ ] 2.3 Деплой PWA v32 и проверка на Android: MEP 079, Blastoise PGO 17 в 3D-биндере
