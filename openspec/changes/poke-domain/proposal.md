# Proposal

## Why

Владелец выбрал адрес публичного запуска — `poke.zifter.dev` (2026-12-10). Прежний `cards.zifter.dev` должен работать
дальше: на нём установленные PWA, локальные коллекции гостей (IndexedDB привязана к адресу), выданные ссылки `/shared`
и сессии входа.

## What Changes

- Worker обслуживает оба адреса (`routes` с `custom_domain`); DNS и сертификат Cloudflare создаёт при деплое.
- Вход через Google работает на каждом адресе со своим адресом возврата: новый список `GOOGLE_REDIRECT_URIS`
  дополняет прежние `GOOGLE_REDIRECT_URI` и `GOOGLE_ADDITIONAL_REDIRECT_URI`. Сессии (`__Host-` cookie) у адресов свои.
- Новые ссылки «Поделиться», превью (`og:image`, `og:url`) и `canonical` страницы «О приложении» ведут на `poke.zifter.dev`.
  Старые ссылки на `cards.zifter.dev/shared` открываются как раньше.
- Принудительного редиректа нет: он отрезал бы гостей от их локальной коллекции.

## Capabilities

### Modified Capabilities

- `custom-domain` — второй адрес приложения и канонический адрес ссылок.

## Impact

`wrangler.jsonc`, `worker/google-auth.js`, `web/sync-url.js`, `web/sharing.js`, `web/about.html`, `web/shared.html`,
`web/og.jpg` (`tools/make_og.py`), SW v77, README. Тесты `tools/test_drive_oauth.py`, `tools/test_sharing_ui.py`.
Владелец добавляет адрес возврата в OAuth-клиент Google.

## Совместимость

IndexedDB, протокол и таблицы не меняются. На каждом адресе свои локальные данные; облачная коллекция определяется
аккаунтом Google и одинакова на обоих.
