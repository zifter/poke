## 1. Код

- [x] 1.1 `_headers`, `robots.txt`, `sitemap.xml`
- [x] 1.2 `telemetry.js`, события воронки в приложении, `/shared`, «Поделиться», обмене
- [x] 1.3 `/api/event` → Analytics Engine и Workers Logs, `/api/health`
- [x] 1.4 `tools/test_headers.py`

## 2. Владелец (бесплатно)

- [ ] 2.1 Cloudflare → Web Analytics → добавить сайт `poke.zifter.dev` (и `cards.zifter.dev`), токен — в `WEB_ANALYTICS_TOKEN`
- [ ] 2.2 Монитор доступности (UptimeRobot или Better Stack, бесплатно): `https://poke.zifter.dev/api/health` и `/`, раз в 5 минут, письмо на почту проекта
- [ ] 2.3 Cloudflare → Notifications: бюджетные и Workers-уведомления, доступные на бесплатном тарифе
- [ ] 2.4 Google Search Console: подтвердить `poke.zifter.dev`, отправить `sitemap.xml`
- [ ] 2.5 Деплой после разрешения (`make pwa`), проверка заголовков `curl -sI https://poke.zifter.dev/`
