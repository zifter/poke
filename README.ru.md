<div align="center">

<img src="brand/icon-256.png" width="96" height="96" alt="Иконка Poke Collection">

# Poke Collection

**Сканируйте, оценивайте и ведите коллекцию коллекционных карт прямо на телефоне, полностью офлайн.**

[![Открыть приложение](https://img.shields.io/badge/open%20the%20app-poke.zifter.dev-b3261e)](https://poke.zifter.dev)
[![CI](https://github.com/zifter/poke/actions/workflows/ci.yml/badge.svg)](https://github.com/zifter/poke/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

**[Открыть Poke Collection →](https://poke.zifter.dev)** · бесплатно, без регистрации и рекламы

[English](README.md) · **Русский**

</div>

## Зачем

Приложения для коллекционеров часто сканируют по одной карте, прячут базовые функции за подпиской и перестают
работать, когда на большом ивенте падает Wi-Fi. Poke Collection хранит на устройстве весь каталог английских карт
Pokémon TCG (около 21 000 карт с рыночными ценами). У прилавка без связи вы вводите `MEW 199` или фотографируете
страницу биндера и сразу видите цену и есть ли у вас эта карта.

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/media/scan-offline.webp" width="240" alt="Скан страницы биндера в авиарежиме: телефон нашёл девять карт, они добавлены с ценами"><br><sub><b>Скан страницы биндера офлайн</b></sub></td>
    <td align="center" width="33%"><img src="docs/media/binders.webp" width="240" alt="Биндеры Декса: 3D-биндер с картами в кармашках и пустыми кармашками для недостающих видов"><br><sub><b>Биндеры и прогресс Декса</b></sub></td>
    <td align="center" width="33%"><img src="docs/media/qr-share.webp" width="320" alt="Два телефона в авиарежиме: один показывает анимированный QR-код, другой получает всю коллекцию"><br><sub><b>Коллекция по QR, без сети</b></sub></td>
  </tr>
</table>

## Возможности

- **Работает офлайн.** Каталог, цены и ваша коллекция хранятся на устройстве. Поиск по коду сета и номеру
  (`PBL 12`, `SVP 001`), номеру вида или имени; добавление и удаление карт без сети.
- **Скан фото на телефоне.** Сфотографируйте одну карту или страницу биндера 3×3: телефон сам найдёт карты и сверит
  их с каталогом по картинке, без сервера. Можно добавить свой ключ Gemini API: при сети он работает параллельно,
  и его ответ объединяется с локальным.
- **Цены.** Cardmarket (EUR) и TCGplayer (USD), обновляются раз в несколько дней; график цены за три месяца — для каждой карты и для стоимости всей коллекции.
- **Биндеры.** Биндеры по Дексу, по сетам и свободные, с 3D-просмотром и перелистыванием страниц.
- **Декс.** Living dex на все 1025 видов с прогрессом по поколениям. У каждого вида есть ценность — медианная цена всех
  его карт; Декс можно упорядочить от самых ценных видов или от самых дешёвых.
- **Сеты и мастер-сеты.** Прогресс по каждому сету и все особые отделки (Poké Ball, Master Ball, стампы…) со своей ценой.
- **Недавно добавленные.** Сколько карт принесла последняя покупка: новые отдельно от повторов, и история прошлых пополнений.
- **Вишлист** с ценами.
- **С телефона на телефон.** Покажите всю коллекцию соседнему телефону анимированным QR-кодом: сеть не нужна
  ни одному из них. Получатель видит копию только для просмотра и может сохранить её как коллекцию друга.
  При сети можно поделиться и ссылкой только для просмотра.
- **Синхронизация с Google (по желанию).** Войдите через Google, чтобы хранить коллекцию в таблице в *вашем
  собственном* Google Drive и на нескольких устройствах. Офлайн-правки уходят, когда появляется сеть.
- **Без аккаунта.** Гостевой режим хранит всё в браузере; войти для синхронизации можно позже.
- **Устанавливается** на Android, iPhone и компьютер как веб-приложение, без магазина приложений.
- **Импорт из CSV**: Collectr, TCGplayer, TCG Collector, PriceCharting, Dragon Shield, Sorted, наш собственный экспорт или любой
  другой CSV: выбрали файл, увидели итог, нажали одну кнопку. Неясные строки пропускаются и не угадываются, повторный файл
  не удваивает коллекцию, импорт можно отменить. Файл остаётся на устройстве.
- **Экспорт в CSV** коллекции и вишлиста, файл собирается на устройстве.
- **9 языков интерфейса:** английский, немецкий, французский, итальянский, испанский, польский, греческий,
  бразильский португальский и русский. Карты остаются английскими.

## Начало работы

1. Откройте **<https://poke.zifter.dev>**. При первом запуске скачивается каталог (интернет нужен один раз).
2. Установите приложение:
   - **iPhone / iPad (Safari):** «Поделиться» → «На экран „Домой“».
   - **Android (Chrome):** ⋮ → «Установить приложение» или «Добавить на гл. экран».
   - **Компьютер (Chrome, Edge):** значок установки в адресной строке или просто во вкладке.
3. Добавляйте карты поиском или через **Скан**. Синхронизацию с Google Drive можно включить в настройках.

## Приватность и ваши данные

- **Коллекция остаётся вашей.** В гостевом режиме она хранится только в браузере. С синхронизацией через Google —
  в таблице в вашем Drive; приложение запрашивает только разрешение `drive.file` (файлы, которые оно создало).
- **Фото не сохраняются.** Снимки обрабатываются в памяти и сразу забываются. Фото покидает устройство, только если
  вы добавили свой ключ Gemini (уходит в Google для распознавания) или включили «Отправлять фото для улучшения
  распознавания» — по умолчанию **выключено**.
- **Лёгкая телеметрия без cookie:** анонимные коды ошибок и несколько продуктовых событий, без содержимого коллекции.
  Ничего не отправляется, если в браузере включены Global Privacy Control или Do Not Track.

Подробнее — в [политике конфиденциальности](https://poke.zifter.dev/privacy.html) (на английском).

---

## Для разработчиков

<details open>
<summary><b>Содержание</b></summary>

[Архитектура](#архитектура) · [Технологии](#технологии) · [Локальный запуск](#локальный-запуск) · [Тесты](#тесты) ·
[Распознавание фото](#распознавание-фото) · [Деплой](#деплой) · [Структура репозитория](#структура-репозитория)

</details>

### Архитектура

```
Phone (PWA, IndexedDB, service worker)
  ├── /api/catalog ─────────▶ Cloudflare Worker ──▶ catalog snapshot in R2 (built by Apps Script)
  ├── /api/price-history/<set> ▶ Cloudflare Worker ──▶ three months of prices per set in R2 (built by Apps Script)
  ├── /img/<host>/<path> ───▶ Cloudflare Worker ──▶ R2 image mirror (fills itself from card image hosts)
  ├── /api/drive/* ─────────▶ Cloudflare Worker ──▶ the user's own Google Sheet (OAuth, Durable Object per account)
  ├── photo ──▶ detect.js + phash.js + embed.js + numstrip.js on device, in a Web Worker (no network)
  └── photo ──▶ Gemini API with the user's key (optional, in parallel)

Apps Script (src/) — hourly trigger: catalog import (every 7 days), prices and price history (every 3 days), legacy token sync API
```

Требования и проектные решения — в [`openspec/`](openspec/) ([OpenSpec](https://github.com/Fission-AI/OpenSpec)).

### Технологии

- **PWA:** ES-модули без сборки, **без фреймворков и npm-зависимостей**; IndexedDB, service worker,
  строгий CSP (`web/_headers`). Вендорные библиотеки: [three.js](https://threejs.org) (3D-биндер),
  [jsQR](https://github.com/cozmo/jsQR) (QR там, где нет `BarcodeDetector`).
- **Бэкенд:** Cloudflare Worker с R2 и Durable Objects (`worker/`), Google Apps Script для каталога и цен (`src/`).
- **Инструменты и тесты:** Python (`tools/`), Node.js 24 и headless Chrome.

### Локальный запуск

Нужны Python 3.9+, Node.js 24 (только для тестов; используется `node:sqlite`), Google Chrome (браузерные тесты).

```sh
make pwa-serve            # static PWA on http://localhost:8765
```

Статический сервер раздаёт только `web/`; маршрутов Worker (`/api/catalog`, `/img/…`, `/api/drive/…`) нет,
поэтому гостевой каталог не загрузится. Полный стек с Worker:

```sh
cp .dev.vars.example .dev.vars   # fill in your own values; never commit .dev.vars
make dev                         # Worker + static assets on http://localhost:8787 (pinned Wrangler)
```

`wrangler.jsonc` указывает на R2-бакеты, Durable Object и Apps Script мейнтейнера. Для своей установки создайте
свои бакеты и поменяйте имена, `SYNC_URL` и маршрут.

### Тесты

```sh
make hooks                # once per clone: pre-commit git hooks (gitleaks, lint); required, see CONTRIBUTING.md
make test                 # every tools/test_*.py: Node.js unit tests and headless Chrome UI tests
make lint                 # every pre-commit check over the repository, as CI does
```

Если Chrome стоит не в стандартном месте macOS, задайте `CHROME=/path/to/chrome`. Тестам распознавания нужен
`python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt`; тесты, которым нужен локальный
кэш картинок, печатают `SKIP`. `tools/test_upgrade.py` проверяет обновление со всех прежних версий IndexedDB и требует
полной истории git. CI запускает тот же `make test` на каждый push и pull request, плюс job `pre-commit` с проверками хуков.

### Распознавание фото

Всё на устройстве, в Web Worker, фото только в памяти:

1. `detect.js` находит контуры карт (одна карта или страница биндера 3×3) детектором краёв, без библиотек.
2. `phash.js` сравнивает перцептивный хеш картинки с `web/phash.json`.
3. `embed.js` добавляет небольшой цветовой дескриптор (LDA-проекция, `web/embed.json`).
4. `numstrip.js` различает перепечатки с одинаковой картинкой по нижней полосе с номером (`web/strip.json`).

Индексы — числовые хеши и проекции, построенные по картинкам каталога; самих картинок в них нет.

```sh
make phash                # rebuild the indexes (image cache in ~/.cache/pokemon-collection)
make bench                # accuracy benchmark against the baseline (tools/recog_bench.py)
make browser-bench        # time per photo in headless Chrome (THROTTLE=1,4,6 for CPU throttling)
```

Ежедневный job [Index freshness](.github/workflows/index-freshness.yml) падает, если карты каталога с картинкой нет
в `web/phash.json`: пересоберите `make phash`, поднимите версию кэша в `web/sw.js` и задеплойте PWA.

### Деплой

Сначала бэкенд, потом PWA; каждый релиз поднимает версию кэша в `web/sw.js`. Обновления обязаны оставаться
обратно совместимыми с установленными приложениями и существующими данными
(см. [CONTRIBUTING.md](CONTRIBUTING.md#ground-rules)).

```sh
make push && make deploy  # Apps Script (clasp)
make pwa                  # Cloudflare Worker and web/ (wrangler)
```

Как поднять свою установку (R2-бакеты, секреты Worker, Apps Script) — в [AGENTS.md](AGENTS.md#deploy-for-your-own-installation);
откат и восстановление данных — в [docs/RUNBOOK.md](docs/RUNBOOK.md).

### Структура репозитория

| Путь | Что |
|---|---|
| `web/` | PWA. Вход: `index.html`, `app.js` (экраны), `core.js` (IndexedDB, поиск), `net.js` (синхронизация, Gemini), `sw.js`. |
| `worker/` | Cloudflare Worker: зеркало картинок, каталог, OAuth и синхронизация Google Drive, ссылки на коллекцию. |
| `src/` | Google Apps Script: задачи каталога и цен, прежний API синхронизации. Деплой через clasp. |
| `tools/` | Python: вспомогательные скрипты и тесты (`tools/test_*.py`), сборка индексов распознавания и бенчмарки. |
| `openspec/` | Требования и проектные решения. |
| `docs/` | Runbook и медиа для README (приложение их не раздаёт). |
| `brand/`, `cloudflare/` | Ассеты для соцсетей; настройки Cloudflare вне `wrangler.jsonc`. |

## Участие

Issues и pull requests приветствуются; крупные изменения лучше сначала обсудить в issue. Прочитайте
[CONTRIBUTING.md](CONTRIBUTING.md) (правила, обязательные git-хуки, тесты) и заметки о дизайне в [DESIGN.md](DESIGN.md).
Об уязвимостях сообщайте приватно, как описано в [SECURITY.md](SECURITY.md), а не в публичных issues.
Код, коммиты и документация для разработчиков — на английском.

## Лицензия

Исходный код распространяется по [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).
Если вы запускаете изменённую версию как сетевой сервис, вы обязаны предоставить её исходный код пользователям.

Лицензия покрывает только код проекта. Названия карт, картинки и товарные знаки принадлежат правообладателям
(см. ниже); сторонний код сохраняет свою лицензию (three.js — MIT, jsQR — Apache-2.0).

## Источники данных и благодарности

- Каталог: [PokemonTCG/pokemon-tcg-data](https://github.com/PokemonTCG/pokemon-tcg-data) и [TCGdex](https://tcgdex.dev) (промосеты, отделки; MIT).
- Цены: открытая выгрузка Cardmarket и цены TCGplayer с [tcgcsv.com](https://tcgcsv.com), карты сопоставляются через TCGdex; [pokemontcg.io](https://pokemontcg.io) — для немногих карт без сопоставления.
- Список видов: [PokeAPI](https://pokeapi.co) (BSD-3-Clause). Картинки бустеров для индекса паков: [tcgcsv.com](https://tcgcsv.com).
- Картинки карт загружаются из этих открытых баз для справки и зеркалируются для скорости; они не входят
  в репозиторий и его лицензию. У каждого источника свои условия.

## Дисклеймер

Poke Collection — неофициальный фанатский проект. Pokémon, названия и изображения карт © Nintendo, Creatures,
GAME FREAK и The Pokémon Company. Проект не связан с ними, не спонсируется и не одобрен ими.
