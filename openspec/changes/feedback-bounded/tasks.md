## 1. Код

- [x] 1.1 `worker/feedback.js`: `counters`, пересчёт старой базы, срок хранения текста, пределы новых ответов
- [x] 1.2 Админ-токен: длина секрета, `sameSecret`, лимит попыток
- [x] 1.3 `tools/test_feedback.py`: сводка = полный пересчёт, переход, срок, пределы

## 2. После мержа (владелец)

- [ ] 2.1 Если `ADMIN_TOKEN` короче 32 символов — `openssl rand -base64 32 | wrangler secret put ADMIN_TOKEN`
- [ ] 2.2 `make pwa`
