## 1. Код

- [x] 1.1 `worker/usage-alert.js`: GraphQL за 24 ч, порог, письмо в формате RFC 5322 без зависимостей
- [x] 1.2 Cron: проверка в 06:17 UTC, ошибки не роняют Cron
- [x] 1.3 `tools/test_usage_alert.py`

## 2. После мержа (владелец)

- [ ] 2.1 Email Routing на домене отправителя; подтвердить адрес получателя (Destination addresses)
- [ ] 2.2 API-токен Account Analytics: Read; `wrangler secret put` для `CF_ACCOUNT_ID`, `CF_ANALYTICS_TOKEN`, `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`
- [ ] 2.3 `make pwa`; проверить письмо, временно поставив `USAGE_ALERT_REQUESTS=1` (затем убрать)
