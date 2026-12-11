# Proposal

## Why

Перед первыми маркетинговыми постами владелец одобрил страницу «Для правообладателей» (2026-12-11): правообладателю
нужно сразу видеть, что это неофициальный фан-проект, откуда картинки карт и куда писать с просьбой убрать материал.

## What Changes

- Статическая страница `/<код>/rights/` на 9 языках (`tools/build_landing.py`, ключи `rights.*` в словарях):
  неофициальный фан-проект, нет связи с Nintendo / The Pokémon Company / Creatures / GAME FREAK, источники картинок
  и данных из кода (pokemontcg.io, TCGdex, Scrydex, CDN TCGplayer; цены Cardmarket и TCGplayer), как попросить убрать
  материал и обещание быстро ответить. Адрес — `rights@zifter.dev`.
- Ссылки: подвал лендингов (они же страницы «О приложении»), настройки приложения рядом с политикой; страницы — в
  `sitemap.xml` с `hreflang`.
- `rights@zifter.dev` — правило Cloudflare Email Routing с пересылкой на уже подтверждённый адрес владельца (тот же,
  что у `ALERT_EMAIL_TO`; в репозиторий адрес не пишется).

## Capabilities

### New Capabilities

- `rights-page` — страница для правообладателей и адрес для запросов.

## Impact

`tools/build_landing.py`, `web/<код>/rights/index.html`, словари, `web/app.js`, `web/promo.css`, `web/sitemap.xml`,
SW v96, `tools/test_landing.py`. Настройка Email Routing зоны `zifter.dev` (вне репозитория).
