# Proposal

## Why

Обзор безопасности 2026-12-11 (оба отчёта, medium): веб-приложение Apps Script отвечает анонимно, и тяжёлые вызовы
шли без секрета — `?catalog=1` (сборка всего каталога), `readShare` (чтение всего листа `Cards`) и `submitTrade` по
старым ссылкам мимо Worker, то есть без Turnstile и лимита по IP. `/api/photo` разбирал тело и спрашивал Apps Script
на каждый неизвестный токен. Строки старой синхронизации по токену писались в лист как есть: значение с `=` в начале
становилось формулой (Codex, medium).

## What Changes

- Секрет Worker ↔ Apps Script — прежний `CATALOG_PUSH_TOKEN` (Script Property = секрет Worker). Apps Script принимает
  `readShare`, `submitTrade` и новый `catalogSnapshot` только с ним (поле `key` в теле POST, сравнение по SHA-256).
  GET `?catalog=1`, `?priceRanks=1`, `?imageKeys=1` при заданном секрете отвечают отказом. Без секрета — как раньше.
- Worker забирает снимок POST `catalogSnapshot` с секретом; прежний Apps Script (до обновления) — запасной GET.
- Старые ссылки (`#s.<код>`, `#s/<развёртывание>/<id>`) читаются через Worker: `GET /api/shared/legacy/<id>` (лимит
  `SHARED_LIMIT`, кэш края 60 с), запрос на обмен — `POST /api/shared/legacy/<id>/trade` с Turnstile и `TRADE_LIMIT`.
  Ссылки продолжают открываться.
- `/api/photo`: токен — заголовком `Authorization: Bearer`; до разбора тела проверяются `Content-Length` (≤ 8,3 МБ),
  формат токена, лимит `PHOTO_LIMIT` (30 в минуту по IP), сам токен. Неверный токен помнится 10 минут; с секретом
  Worker `SYNC_TOKEN_SHA256` токен сверяется без Apps Script.
- `doPost` с телом `null` или массивом — короткий отказ, а не исключение.
- Старая синхронизация: строки в `Cards`, `Wishlist`, `Binders`, `Incoming` пишутся литералами (апостроф перед
  `= + - @`, как у запросов на обмен); числа, даты и флаги — как раньше.

## Non-goals

- Отключение старой синхронизации по токену и старых ссылок.
- Смена `SYNC_TOKEN`.

## Capabilities

### Modified Capabilities

- `trade-wishlist` — обмен по старым ссылкам через Worker.
- `photo-scan` — порядок проверок `/api/photo`.

## Impact

`src/Code.js`, `worker/index.js`, `web/shared.js`, `web/training.js`, `web/sw.js` (v100), `wrangler.jsonc`
(`PHOTO_LIMIT`), тесты.

## Совместимость

IndexedDB и протокол синхронизации не меняются. Листы: колонки те же; новые значения строк с `=…` хранятся как текст
(при чтении таблица отдаёт их без апострофа). PWA обновляется сама (оболочка — сначала сеть, SW v100). Порядок
деплоя: `make pwa` (Worker + PWA), затем `make push` + `make deploy` (Apps Script). Пока Apps Script не обновлён, Worker
читает старые ссылки и снимок прежним способом. Установленная PWA прежней версии до перезагрузки шлёт фото без
заголовка — получает 401 (отправка добровольная и без повторов).
