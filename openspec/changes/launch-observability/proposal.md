# Proposal

## Why

Перед публичным запуском (этап 1, п. 5 плана) у приложения нет заголовков безопасности, `robots.txt` и `sitemap.xml`,
отчётов об ошибках клиента, событий воронки и проверки доступности. Workers Paid не включаем (решение владельца
2026-12-10), поэтому телеметрия не должна заметно расходовать 100 тыс. вызовов Worker в сутки.

## What Changes

- `web/_headers`: CSP (свои модули, хэши встроенных обработчиков, хосты картинок, Gemini, Apps Script, Turnstile,
  Web Analytics), `nosniff`, `Referrer-Policy` (`no-referrer` у `/shared`), `Permissions-Policy`, HSTS, COOP.
- `robots.txt` (закрыты `/api/`, `/img/`, `/shared`) и `sitemap.xml` на `poke.zifter.dev`.
- `web/telemetry.js`: ошибки (`error`, `unhandledrejection`, до 5 разных) и события воронки (до 20, белый список,
  только числа) копятся в памяти и уходят одним `sendBeacon` при уходе со страницы. Адреса обрезаются до файла,
  почта вырезается. С `Do Not Track` / GPC события не собираются.
- Worker `POST /api/event` → Workers Analytics Engine (`EVENTS`), ошибки также в Workers Logs; лимит 10 в минуту на IP.
- Worker `GET /api/health` → 200/503 по доступности R2 и возрасту снимка каталога — для внешнего бесплатного монитора.
- Cloudflare Web Analytics подключается токеном `WEB_ANALYTICS_TOKEN` в `telemetry.js` (пусто — выключено).

## Capabilities

### New Capabilities

- `launch-observability` — заголовки безопасности, индексация, ошибки, события, доступность.

## Impact

`web/_headers`, `web/robots.txt`, `web/sitemap.xml`, `web/telemetry.js`, `web/app.js`, `web/shared.js`, `web/sharing.js`,
`web/trade.js`, `web/sw.js` (v77), `worker/index.js`, `wrangler.jsonc`. Тест `tools/test_headers.py`.

## Совместимость

IndexedDB, протокол и таблицы не меняются. Политику конфиденциальности дополнить (этап 2): обезличенные события и ошибки.
