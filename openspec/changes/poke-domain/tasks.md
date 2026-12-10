## 1. Код

- [x] 1.1 Маршрут `poke.zifter.dev` в `wrangler.jsonc`, `GOOGLE_REDIRECT_URIS`
- [x] 1.2 `SITE_URL` для ссылок «Поделиться», превью и `canonical`; `og.jpg`
- [x] 1.3 Тесты: вход на третьем адресе, домен ссылки

## 2. Владелец и выкладка

- [ ] 2.1 Google Cloud Console → OAuth-клиент → Authorized redirect URIs: `https://poke.zifter.dev/api/drive/callback`;
      Authorized JavaScript origins: `https://poke.zifter.dev`; OAuth consent screen → Authorized domains: `zifter.dev` (уже есть, проверить)
- [ ] 2.2 Деплой (`make pwa`): Cloudflare создаёт DNS-запись и сертификат `poke.zifter.dev`
- [ ] 2.3 Проверка: `curl -sI https://poke.zifter.dev/` 200, вход через Google на обоих адресах, старая ссылка `/shared` открывается
- [ ] 2.4 Turnstile (если включён): добавить `poke.zifter.dev` в домены виджета
