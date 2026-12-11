# pokemon-collection — контекст для агентов и контрибьюторов

`CLAUDE.md` импортирует этот файл (`@AGENTS.md`); правки — только здесь.
Что это и как устроено — [`README.md`](README.md) (EN) и [`README.ru.md`](README.ru.md). Требования и решения —
`openspec/` (`openspec/config.yaml`, изменения в `openspec/changes/`). Как вносить изменения — [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Требования к продукту (не обсуждаются)

- Английские карты. Гостевой режим с коллекцией на устройстве; вход через Google — коллекция в таблице в Drive пользователя.
- **Офлайн**: каталог с ценами и коллекция в IndexedDB; поиск «код сета + номер» → цена и «есть ли у меня» без сети.
  Синхронизация по кнопке и автоматически при появлении сети.
- **Фото — только в памяти**: не сохранять и не ставить в очередь. Распознавание на телефоне (`detect.js`, `phash.js`,
  `embed.js`, `numstrip.js`) работает без сети; Gemini — только при сети и ключе пользователя, параллельно, ответ
  объединяется с локальным. Исключение — добровольная отправка в закрытый обучающий набор после «Добавить».
- **Цены собираем сами** (pokemontcg.io, TCGdex: Cardmarket/TCGplayer) раз в 30 дней; история — наши снимки. Платные API не подключать.
- **Обратная совместимость обязательна**. Обновление не должно ломать установленное приложение, терять данные или
  требовать ручных действий:
  - IndexedDB: только добавление хранилищ/полей, переход с любой прошлой версии, неотправленные правки не теряются;
    заблокированное обновление ждёт, а не падает.
  - Протокол push/pull: новые поля необязательны, неизвестные игнорируются; dirty снимается только после подтверждения сервера.
  - Таблицы: колонки только дописываются в конец; листы и колонки не переименовывать, не удалять, не переставлять;
    миграции идемпотентны, перед перезаписью данных — резервная копия.
  - Деплой: сначала бэкенд, затем PWA; каждый релиз поднимает версию кэша в `web/sw.js`.
- Новые требования — в OpenSpec (`npx -y @fission-ai/openspec@2.1.1 …`): артефакты по-русски, ключевые слова формата
  (Requirement, Scenario, SHALL) по-английски; проверка `openspec validate <change> --strict`.

## Правила работы

- PWA без сборки: vanilla ES-модули, без фреймворков и npm-зависимостей. Вспомогательные скрипты и тесты — Python (`tools/`).
- Все строки интерфейса — в словари `web/i18n/<код>.js`: новый ключ — во все языки (`en` — источник, `ru` — свой текст,
  остальные — перевод с английского); `tools/test_i18n.py` сверяет ключи, подстановки и формы числа.
- CSP в `web/_headers`: без inline-скриптов; новый inline-обработчик — его хэш в `_headers`, новый внешний хост — туда же
  (`tools/test_headers.py` проверяет).
- Дизайн спокойный, светлая и тёмная темы (DESIGN.md), без неона и фиолетовых градиентов. Цвета — только токены
  `web/theme.css` (новый — в обе палитры; `tools/test_theme.py` проверяет).
- Секреты не коммитить: секреты Worker — `wrangler secret put` (локально `.dev.vars`, см. `.dev.vars.example`),
  токен синхронизации Apps Script — Script Properties, ключ Gemini — на устройстве пользователя.
- Коммиты на русском. Никогда не `git reset --hard`.
- **Git-хуки обязательны** для всех, включая воркеров-агентов: `make hooks` в каждой рабочей копии до первого коммита
  (pre-commit: gitleaks, запрещённые файлы, адрес коммита — только `…@users.noreply.github.com`, ruff, `node --check`,
  пробелы и переводы строк; конфиг — `.pre-commit-config.yaml`, исключения gitleaks — `.gitleaks.toml`).
  `--no-verify` не использовать: те же проверки гоняет обязательная job `pre-commit` в CI.

## Структура

| Путь | Что |
|---|---|
| `web/` | PWA: `index.html`, `app.js` (экраны), `core.js` (IndexedDB, поиск), `net.js` (синхронизация, Gemini), `sw.js`, распознавание фото, `i18n.js` |
| `worker/` | Cloudflare Worker: зеркало картинок `/img/` (R2), `/api/catalog`, Google Drive OAuth и синхронизация (Durable Object на аккаунт), общие ссылки и запросы на обмен |
| `src/` | Apps Script: каталог и цены (часовой триггер), прежний API синхронизации по токену |
| `tools/` | Python: тесты `test_*.py`, сборка индексов распознавания (`build_phash.py`, `train_embed.py`, `build_strip.py`), бенчмарк `recog_bench.py` |
| `cloudflare/` | настройки Cloudflare вне `wrangler.jsonc` (правило WAF; применяет `tools/cf_waf.py`) |
| `openspec/` | требования и дизайн по изменениям |

## Команды

| Команда | Что |
|---|---|
| `make hooks` (`make setup`) | поставить pre-commit и git-хуки — обязательно перед первым коммитом |
| `make lint` | все проверки pre-commit по репозиторию (как job `pre-commit` в CI) |
| `make pwa-serve` | статика PWA на <http://localhost:8765> (без маршрутов Worker) |
| `npx -y wrangler@4 dev` | Worker + статика локально (секреты — `.dev.vars`) |
| `make test` | все `tools/test_*.py`: Node.js 24, Google Chrome (`CHROME=…`), для распознавания — `tools/.venv` с Pillow и numpy |
| `make landing` | лендинги `web/<код>/`, `about.html`, `sitemap.xml` (`tools/build_landing.py`) и `og-<код>.jpg` из словарей — после правки `about.*` или списка языков; `tools/test_landing.py` проверяет, что собрано |
| `make phash` | индексы распознавания фото (кэш картинок в `~/.cache/pokemon-collection`) |
| `make bench` | бенчмарк распознавания фото |
| `make browser-bench` | время распознавания в headless Chrome (`THROTTLE=1,4,6` — замедление CPU) |
| `make push` / `make deploy` | залить Apps Script (clasp) / обновить веб-приложение Apps Script |
| `make pwa` | опубликовать Worker и `web/` (wrangler) |

## Тесты и CI

- `make test` перед каждым PR и релизом. CI (`.github/workflows/ci.yml`) гоняет его на Ubuntu на каждый push в main и PR;
  рядом job `pre-commit` — хуки по всем файлам, gitleaks по всей истории и адреса автора/коммиттера в коммитах PR.
- Изменения хранилища, протокола или листов проверяются переходом с предыдущей версии на старых данных:
  `python3 tools/test_upgrade.py` берёт из git последний коммит каждой прошлой версии IndexedDB (нужна полная история).

## Деплой (для своей установки)

1. Создать свои ресурсы и вписать их в `wrangler.jsonc`: бакеты R2 (картинки, обучающий набор, маршруты), домен, `SYNC_URL`.
2. Секреты Worker: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `DRIVE_ENCRYPTION_KEY`, `CATALOG_PUSH_TOKEN` (`wrangler secret put`);
   для алерта о вызовах Worker — `CF_ACCOUNT_ID`, `CF_ANALYTICS_TOKEN`, `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO` (Email Routing на домене).
3. Apps Script: `make login`, `make create SHEET=<id таблицы>`, `make push`, `make deploy`; адрес веб-приложения — в `web/sync-url.js`
   и `SYNC_URL`. Снимок каталога в R2 Apps Script отправляет сам: Script Properties `CATALOG_PUSH_URL` (адрес Worker)
   и `CATALOG_PUSH_TOKEN` (= секрет Worker); без них снимок забирает Cron Worker.
4. Сначала бэкенд, затем `make pwa`. Перед деплоем закоммитить и отправить изменения; деплоить из отправленного коммита.

## Грабли

- `clasp create-script --parentId` без `--type`; clasp затирает `src/appsscript.json` → `git checkout src/appsscript.json`.
- После добавления scopes в `appsscript.json` скрипт надо переавторизовать в UI таблицы.
- API pokemontcg.io часто отдаёт 500/502 — везде повторы.
- Картинки: scrydex — номер без ведущих нулей (`mep-79`), на несуществующий номер отдаёт рубашку (MD5 `f294d6fb…`).
- images.pokemontcg.io без Origin отвечает без CORS и без Vary: после обычного `<img>` HTTP-кэш ломает CORS-запрос
  той же картинки (3D-биндер, canvas). SW для CORS ходит с `cache: 'reload'`, binder3d повторяет с `?cors=1`.
- `<input capture>` на Android не даёт выбрать фото из галереи — поэтому свой экран камеры `web/camera.js`.
- Python и SSL на macOS: `SSL_CERT_FILE=/etc/ssl/cert.pem`.
- Gemini из браузера: CORS работает; при 400 со схемой ответа — повтор без схемы.
