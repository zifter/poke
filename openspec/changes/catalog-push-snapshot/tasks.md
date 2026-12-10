## 1. Отправка снимка

- [x] 1.1 Worker: `PUT /api/catalog` и `/api/price-ranks` — токен, тип, длина, SHA-256, поток в R2; источник в `/api/health`
- [x] 1.2 Cron — только запасной путь (снимок старше 3 ч)
- [x] 1.3 Apps Script: `pushCatalog` (тот же JSON, что `doGet`), триггер ставится сам из `tick`
- [x] 1.4 Тесты: `tools/test_mirror.py`, `tools/test_catalog_push.py`

## 2. Выкладка (после мержа, по решению владельца)

- [ ] 2.1 `wrangler secret put CATALOG_PUSH_TOKEN`, `make pwa` (сначала Worker)
- [ ] 2.2 `make push`; Script Properties `CATALOG_PUSH_URL=https://poke.zifter.dev`, `CATALOG_PUSH_TOKEN`
- [ ] 2.3 Через час: `/api/health` → `catalogSource: "push"`; CPU Cron в аналитике Workers — ниже 1 мс
