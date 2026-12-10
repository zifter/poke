## Why

Перед открытием репозитория аудит (2026-12-10) нашёл места, которыми проще злоупотребить, когда код открыт.
Адреса и протокол и сейчас видны в JS сайта, поэтому их лучше закрыть до объявления. Владелец 2026-12-10 одобрил
исправления C1–C5. Заголовки безопасности (C5) уже сделаны в `launch-observability` (PR #15), здесь их нет. Тариф Cloudflare остаётся бесплатным. Кэш и лимиты чтения общих ссылок (C2), лимит по IP и
Turnstile для запросов на обмен в Worker делает отдельное изменение `shared-link-hardening` (PR #10), здесь их нет.

## What Changes

- **C1. Зеркало картинок** (`worker/index.js`). Догрузка у источника и запись в R2 — только для адресов вида каталога:
  `images.pokemontcg.io/<сет>/<номер>[_hires].png`, `images.scrydex.com/pokemon/<сет>-<номер>/<размер>`,
  `assets.tcgdex.net/en/…/(low|high|logo|symbol).<ext>`. Для `tcgplayer-cdn.tcgplayer.com` догрузки нет: отдаётся
  только то, что уже в бакете (35 энергий без номера, их заливает `make images`). Прочие адреса — 404 без запроса к
  источнику. Шаблоны проверены на всех 42 тыс. адресах картинок каталога, включая большие.
- **C3. Запросы на обмен** (`src/Code.js`, `worker/google-collection.js`). Лимиты считают только необработанные
  запросы (`new`): весь ящик — 1000, одна ссылка — не больше 50, плюс прежние 20 в час на ссылку. Обработанные и
  удалённые запросы ящик не забивают, одна ссылка не занимает весь ящик. В Apps Script запись идёт под документным
  замком (`LockService.getDocumentLock`, не ScriptLock фоновых задач), занятый замок — ошибка `unavailable`.
- **C4. Общие ссылки только на наш бэкенд** (`web/shared.js`). Ссылка `#s/<deployment>/<id>` с чужим Apps Script
  больше не запрашивает его и показывает «ссылка не найдена». Ссылки Drive и короткие ссылки не меняются.
- Service worker — кэш `v84`. IndexedDB, протокол push/pull и листы таблицы не меняются.

## Non-goals

- Кэш и лимиты `/shared`, Turnstile, перенос маршрутов коротких ссылок — `shared-link-hardening`.
- Домен картинок и проверка Referer у `/img/` — `image-cdn-domain`.
- Правила WAF и платные функции Cloudflare.

## Impact

- Код: `worker/index.js`, `worker/google-collection.js`, `src/Code.js`, `web/shared.js`, `web/sw.js`.
- Пользователи собственного Apps Script-бэкенда (настройка адреса API) больше не могут раздавать ссылки `#s/…` через
  `cards.zifter.dev` (решение владельца).
- Тесты: `tools/test_mirror.py`, `tools/test_trade_requests.py`, `tools/test_drive_oauth.py`.
- Деплой: бэкенд Apps Script (`make deploy`), затем Worker + PWA (`make pwa`).
