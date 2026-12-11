# Proposal

## Why

Этап 2 «Рынки и языки» (PUBLIC_LAUNCH_PLAN.md, 3.2 и 7.5): бесплатный трафик из поиска. Сейчас `/about` — одна страница,
текст которой рисует JS по `?lang=`, без отдельных адресов языков и без `hreflang`; у `/` (само приложение — SPA) нет
description; sitemap перечисляет `/`, `/about` и политику; Open Graph — одна английская картинка.

## What Changes

- `tools/build_landing.py` собирает статические лендинги `web/<код>/index.html` для каждого языка из `web/langs.js`
  по ключам `about.*` словаря: текст в HTML (поисковик видит его без JS), `<html lang>`, title, description,
  canonical, `hreflang` на все языки и `x-default` → `/en/`, Open Graph и Twitter (картинка языка), JSON-LD
  `WebApplication`, ссылки на все языки, политику и исходный код, дисклеймер фан-проекта. Тот же скрипт пишет
  `web/about.html` и `web/sitemap.xml` (лендинги с альтернативами и политика).
- `/about` остаётся для старых ссылок (приложение, `/shared`, соцсети): `noindex, follow`, перенаправление на лендинг
  по `?lang=`, выбору на лендинге (`localStorage`) или языку браузера; `?ref=` и якорь сохраняются; без JS — список языков.
- `web/landing.js` — поведение лендинга без текстов: инструкция установки для своей платформы, «открой в браузере»,
  кнопка «Открыть» с `?install=1&lang=…&ref=…`, запоминание языка.
- Выбор языка — ссылки (раскрывающийся список в шапке и строка в подвале), а не кнопки JS.
- `tools/make_og.py` рисует `og-<код>.jpg` с текстом языка (без арта карт); `og.jpg` — английская, для `/shared`.
- `index.html`: title, description, canonical, Open Graph, `<noscript>` со ссылкой на лендинг.
- `manifest.webmanifest`: description, lang, dir, categories (название «Cards» не меняется — решение владельца по имени открыто).
- Новые ключи `about.langNav`, `about.ogSub`, `about.source`; title и description с поисковыми словами.

## Non-goals

- Страницы сетов с ценами (этап 5, решение владельца).
- Регистрация в Google Search Console и Bing Webmaster Tools — делает владелец (инструкция в отчёте PR).
- Новое название и логотип; маркетинг.

## Capabilities

### New Capabilities

- `seo-landing` — лендинги по языкам и метаданные для поиска.

## Impact

`tools/build_landing.py`, `tools/make_og.py`, `web/<код>/index.html`, `web/about.html`, `web/about.js`, `web/landing.js`,
`web/promo.css`, `web/sitemap.xml`, `web/og-*.jpg`, `web/index.html`, `web/manifest.webmanifest`, словари; тесты
`tools/test_landing.py` (новый), `tools/test_promo.py`, `tools/test_headers.py`. Только статика, Worker не меняется,
бесплатно (Workers Static Assets: запросы к статике не считаются вызовами Worker).

## Совместимость

IndexedDB, протокол и листы не меняются. Ссылки `/about` и `/about?lang=…` продолжают работать (перенаправление).
`manifest`: `name`, `short_name`, `start_url`, `scope` и иконки прежние — установленное приложение не меняется.
