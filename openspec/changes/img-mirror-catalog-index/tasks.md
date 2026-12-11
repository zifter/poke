## 1. Код

- [x] 1.1 `src/Code.js`: `publicImageKeys_`, `?imageKeys=1`, третий снимок в `pushCatalog`
- [x] 1.2 `worker/index.js`: индекс, `inCatalog`, заглушки всех размеров, типы, отрицательный кэш, `IMG_LIMIT`, Cron-очистка
- [x] 1.3 `tools/test_mirror.py`, `tools/test_catalog_push.py`; проверка на настоящем каталоге — все картинки каталога, `_hires`/`large` и логотипы `set-art.js` проходят

## 2. После мержа (владелец)

- [ ] 2.1 `make pwa` (Worker), затем `make push` и `make deploy` (Apps Script); после ближайшего `pushCatalog` в R2 появляется `catalog/image-keys.json`
- [ ] 2.2 Проверить: `/img/images.scrydex.com/pokemon/zzzq-1/large` → 404 без `x-mirror: filled`
