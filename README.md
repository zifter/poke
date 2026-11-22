# Pokémon collection

Личный трекер коллекции карт Pokémon TCG: офлайн-PWA на iPhone + Google-таблица как
единственный источник правды. Цели: living dex на 1025 видов (одна карта на вид в биндере),
прогресс по сетам (Pitch Black, Delta Reign, 151…), стоимость коллекции.

- Приложение: <https://pokedex.pokemon-collection.workers.dev>
- Требования и дизайн: `openspec/changes/offline-collection-pwa/` (OpenSpec)
- Контекст для агентов и текущее состояние: [`AGENTS.md`](AGENTS.md)

## Как устроено

```
iPhone (PWA, IndexedDB) ──push/pull по токену──▶ Apps Script (doPost) ──▶ Google-таблица
        │                                              ▲
        └── фото ──▶ Gemini API (только онлайн)        └── триггер раз в час: каталог (7 дн), цены (30 дн)
```

- **Офлайн**: весь каталог (~20 тыс. карт с ценами) и коллекция лежат в IndexedDB. Поиск
  по «КОД НОМЕР» (`PBL 12`), номеру вида или имени, добавление и «−1» работают без сети.
- **Синхронизация**: по кнопке ⟳, при старте, при появлении сети и через 4 с после правки.
  Last-write-wins по строке (`uid`, `updated_at`); удаление — строка с `qty = 0`.
- **Фото**: только при сети, сразу на проверку; очереди нет. Ключ Gemini хранится только на телефоне.
- **Каталог**: дамп [PokemonTCG/pokemon-tcg-data](https://github.com/PokemonTCG/pokemon-tcg-data),
  раз в 7 дней дописываются новые карты.
- **Цены**: свои, из API pokemontcg.io (Cardmarket и TCGplayer), раз в 30 дней; снимок
  в лист `Prices` — это и есть история цен.

## Таблица

| Лист | Что внутри |
|---|---|
| `Cards` | коллекция: строка на (карта, вариант, состояние): qty, биндер, цена, `uid`/`updated_at`/`synced_at` |
| `Catalog` | все английские карты + текущие цены (`cm_trend`, `cm_avg30`, `tcg_market`…, `prices_at`) |
| `Sets` | сеты (код, серия, размер, дата) и прогресс формулами |
| `Dex` | 1025 видов; формулы: сколько карт и какая в биндере |
| `Prices` | история: дата, карта, цены на момент снимка |

Меню **Pokédex**: настроить таблицу, показать токен синхронизации, импорт каталога / цен сейчас, статус задач.

## Команды

| | |
|---|---|
| `make push` / `make deploy` | залить Apps Script / обновить веб-API (ссылка постоянная, ID в `.deployment-id`) |
| `make pwa` | опубликовать `web/` на Cloudflare Workers (`wrangler.jsonc`) |
| `make pwa-serve` | PWA локально на <http://localhost:8765> |
| `make pwa-login`, `make login` | вход в wrangler / clasp (один раз) |
| `make dex`, `make icons` | перегенерировать список видов / иконки |

## Первая настройка телефона

1. В таблице: **Pokédex → Настроить таблицу** (разрешить доступ), затем **Показать токен синхронизации**.
2. Safari → приложение → «Поделиться» → «На экран Домой».
3. ⚙︎ → токен (адрес синхронизации уже подставлен), по желанию ключ Gemini с aistudio.google.com → ⟳.

## Структура

- `src/` — Apps Script: `Code.js` (листы, фоновые задачи, API), `DexData.js` (1025 видов), `appsscript.json`.
- `web/` — PWA без сборки: `app.js` (экраны), `core.js` (IndexedDB, поиск, коллекция), `net.js`
  (синхронизация, история цен, Gemini), `sw.js`, `manifest.webmanifest`, иконки.
- `tools/` — Python: `build_dex.py`, `deploy.py`, `make_icons.py`.
