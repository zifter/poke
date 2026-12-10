## 1. Снимок каталога

- [x] 1.1 `refreshCatalog` по Cron, проверка ответа без разбора JSON (CPU 10 мс)
- [x] 1.2 `serveCatalog`: Cache API → R2 → Apps Script, сохранение первого ответа, ETag и 304
- [x] 1.3 `tools/test_mirror.py`: R2 мимо Apps Script, плохой ответ не затирает, Cron, 304
- [ ] 1.4 Деплой (после разрешения владельца): `make pwa`, проверить `curl -I /api/catalog` → `x-catalog: r2` после первого запроса
