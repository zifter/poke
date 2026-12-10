# Proposal

## Why

Бесплатный тариф Workers — 100 тыс. вызовов в сутки; после этого Worker отвечает ошибкой 1027 до конца суток UTC.
Сигнал к Workers Paid — больше 60 тыс. в сутки (PUBLIC_LAUNCH_PLAN.md, раздел 1.6). Сейчас об этом никто не узнаёт.
Нативные уведомления Cloudflare о расходе (Usage Based Billing) доступны только с тарифа Pro, бюджетные алерты —
только для оплачиваемого использования. Владелец одобрил алерт бесплатными средствами Cloudflare перед этапом 2.

## What Changes

- Уже существующий часовой Cron раз в сутки (06:17 UTC) запрашивает у GraphQL Analytics API сумму вызовов и ошибок
  Worker `pokedex` за прошедшие 24 ч (`workersInvocationsAdaptive`).
- Больше порога (60 000, переменная `USAGE_ALERT_REQUESTS`) → письмо через Cloudflare Email Routing (привязка
  `send_email`, бесплатно) на проверенный адрес владельца и строка `usage_alert` в Workers Logs.
- Секреты Worker: `CF_ACCOUNT_ID`, `CF_ANALYTICS_TOKEN` (Account Analytics: Read), `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`.
  Без них проверка выключена; адреса и ID в репозиторий не попадают.

## Capabilities

### Modified Capabilities

- `launch-observability` — алерты.

## Impact

`worker/usage-alert.js`, `worker/index.js` (Cron), `wrangler.jsonc` (`send_email`), `.dev.vars.example`, `AGENTS.md`,
тест `tools/test_usage_alert.py`. Бесплатно: один запрос GraphQL в сутки, письмо — только при превышении.
Новый cron не нужен. PWA, протокол и хранилище не меняются.

## Совместимость

До настройки секретов ничего не происходит. Перед деплоем с привязкой `send_email` на домене отправителя должен быть
включён Email Routing, а адрес получателя — подтверждён. Откат — удалить секреты.
