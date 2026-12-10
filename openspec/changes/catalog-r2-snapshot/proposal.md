# Proposal

## Why

Публичный каталог (`/api/catalog`, `/api/price-ranks`) сейчас при каждом промахе кэша дата-центра вызывает Apps Script
владельца (8,4 с, квоты обычного аккаунта). При публичном запуске это сотни вызовов в час и риск тайм-аутов; если
Apps Script недоступен, новые пользователи остаются без каталога. Workers Paid не включаем (решение владельца
2026-12-10), поэтому каталог должен отдаваться дёшево: из R2 и Cache API.

## What Changes

- Часовой Cron Trigger Worker забирает каталог и ранги цен у Apps Script и сохраняет снимок в R2
  (`catalog/catalog.json`, `catalog/price-ranks.json`).
- Запрос посетителя: Cache API дата-центра → снимок R2 → Apps Script (только пока снимка нет; ответ сразу сохраняется в R2).
- Плохой ответ источника (ошибка, не JSON, обрезанный JSON, `ok:false`) не затирает прежний снимок.
- ETag снимка и ответ 304 на повторный запрос.

## Capabilities

### Modified Capabilities

- `guest-catalog` — источник публичного каталога.

## Impact

`worker/index.js`, `wrangler.jsonc` (`triggers.crons`), тест `tools/test_mirror.py`. Apps Script, протокол, IndexedDB и
PWA не меняются. Бесплатный тариф: 1 cron из 5, ~720 операций A R2 в месяц, операции B — только на промахе Cache API.

## Совместимость

Ответ тот же JSON, что у Apps Script; установленные PWA ничего не замечают. Откат — прежний Worker (снимок в R2 просто не читается).
