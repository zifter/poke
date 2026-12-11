# Proposal

## Why

Нагрузочная проверка (PUBLIC_LAUNCH_PLAN.md, раздел 1.6) показала: часовой Cron Worker, который забирает снимок
каталога у Apps Script, тратит 8,8–15,5 мс CPU при лимите бесплатного тарифа 10 мс. Worker собирает в памяти 6 МБ
ответа, потому что Apps Script отвечает без `Content-Length`, и потоковая запись в R2 невозможна. Запрос без gzip
не помог (#21, откат #25). CPU растёт вместе с каталогом. Владелец одобрил перед этапом 2: снимок отправляет
Apps Script, а не Cron Worker.

## What Changes

- Apps Script раз в час (триггер `pushCatalog`) собирает тот же JSON, что отдаёт `doGet?catalog=1` и `?priceRanks=1`,
  и отправляет его `PUT /api/catalog` и `PUT /api/price-ranks` с `Authorization: Bearer <CATALOG_PUSH_TOKEN>`,
  `Content-Length` и `X-Content-SHA256`.
- Worker проверяет токен (сравнение без утечки по времени), тип, длину (не меньше минимума, не больше 64 МБ) и формат хэша,
  и передаёт тело в R2 потоком с проверкой SHA-256 на стороне R2. Тело не собирается в памяти Worker и не разбирается.
- Cron остаётся запасным путём: забирает снимок сам, только если снимку больше 3 ч (Apps Script не настроен или не отправил).
- `/api/health` показывает источник снимка (`catalogSource`: `push` или `pull`).
- Настройка: секрет Worker `CATALOG_PUSH_TOKEN`; Script Properties `CATALOG_PUSH_URL` и `CATALOG_PUSH_TOKEN`.
  Триггер `pushCatalog` ставится сам из часового `tick`, когда настройки заданы.

## Capabilities

### Modified Capabilities

- `guest-catalog` — источник снимка публичного каталога.

## Impact

`worker/index.js`, `src/Code.js`, `wrangler.jsonc` (комментарий), `.dev.vars.example`, `AGENTS.md`;
тесты `tools/test_mirror.py`, `tools/test_catalog_push.py`. PWA, IndexedDB, протокол синхронизации и листы не меняются.
Бесплатный тариф: +48 вызовов Worker в сутки (два PUT в час), CPU на вызов — проверка заголовков и SHA-256 токена;
Cron в обычном режиме делает только два `head` в R2. Квота UrlFetchApp Apps Script — +48 в сутки из 20 000.

## Совместимость

Ответ `/api/catalog` и `/api/price-ranks` не меняется; установленные PWA ничего не замечают. Порядок: Worker с
секретом, затем Apps Script (`make push`) и Script Properties. Пока Apps Script не отправляет, Cron забирает снимок
как раньше. Откат: убрать `CATALOG_PUSH_TOKEN` из Script Properties (или прежний Worker — PUT вернёт 405,
а прежний Cron продолжит забирать сам).
