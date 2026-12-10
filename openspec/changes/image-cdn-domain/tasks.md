## 1. Код

- [x] 1.1 SW: домен R2 → Worker `/img/` → источник, пауза 10 минут при сбое домена
- [x] 1.2 Worker: 403 на чужой Referer
- [x] 1.3 `tools/r2-cors.json`, тесты `test_sw_images.py`, `test_mirror.py`

## 2. Инфраструктура (после выкладки `shared-link-hardening` и переноса маршрутов)

- [ ] 2.1 Проверить, что в `pokedex-images` нет `share-routes/` (Cron перенёс)
- [ ] 2.2 `npx wrangler@4 r2 bucket domain add pokedex-images --domain img.poke.zifter.dev --zone-id <zifter.dev>`
- [ ] 2.3 `npx wrangler@4 r2 bucket cors set pokedex-images --file tools/r2-cors.json`
- [ ] 2.4 Cache Rule для `img.poke.zifter.dev`: Eligible for cache, Edge TTL — по заголовку источника (у объектов `immutable`)
- [ ] 2.5 Деплой PWA (`make pwa`), проверка: картинка приходит с `img.poke.zifter.dev`, `cf-cache-status: HIT` со второго раза
