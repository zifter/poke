# Proposal

## Why

Обзор безопасности 2026-12-11 (Codex, medium): обработчики Worker читали тело запроса целиком (`request.text()`,
`formData()`) и только потом сравнивали длину с пределом. Отклонённый запрос успевал занять память и CPU Worker.

## What Changes

- Общий помощник `readLimited(message, max)` в `worker/edge.js`: заявленная длина больше предела — сразу отказ;
  иначе поток считается по ходу чтения и отменяется, как только превысит предел. Ответ — 413 до разбора.
- Пределы: `/api/event` 16 КБ, `/api/feedback` 8 КБ, запрос на обмен (Drive, короткий код, старые ссылки) 64 КБ,
  `/api/drive/sync` и `/api/drive/shares` 2 МБ, `/api/photo` 8 МБ + 256 КБ + 64 КБ на multipart.
- Ответы источников тоже читаются с пределом: картинка для зеркала — 8 МБ, снимок каталога от Apps Script — 64 МБ.

## Non-goals

- Приём снимка каталога `PUT /api/catalog` не меняется: тело идёт потоком прямо в R2 с проверкой длины и SHA-256.
- Внутренние запросы Worker → Durable Object (их тела собирает сам Worker).

## Capabilities

### Modified Capabilities

- `collection-sharing` — предел тела запросов к Worker.

## Impact

`worker/edge.js`, `worker/index.js`, `worker/feedback.js`, `worker/google-auth.js`, `tools/test_body_limits.py`.

## Совместимость

IndexedDB, протокол и листы не меняются. Пределы прежние (раньше — в символах, теперь — в байтах UTF-8; обычные
тела в разы меньше). PWA не меняется.
