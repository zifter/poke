## 1. Токены

- [x] 1.1 `web/theme.css`: светлая и тёмная палитры; `index.html`, `gallery.css`, `promo.css`, `shared.html` — на токенах
- [x] 1.2 Лендинги, «Для правообладателей», `/about` из `tools/build_landing.py` подключают тему

## 2. Выбор темы

- [x] 2.1 `web/theme.js`; «Авто / Светлая / Тёмная» в настройках; общие настройки (`theme`)
- [x] 2.2 `<script data-theme-boot>` в `<head>`, хэш в CSP; `color-scheme`, две `meta theme-color`
- [x] 2.3 Строки во всех словарях; `theme.css`, `theme.js` в оболочке, версия кэша

## 3. Проверка

- [x] 3.1 `tools/test_theme.py`: палитры, страницы, `theme.js`, встроенный скрипт, первый кадр и переключатель в Chrome
- [x] 3.2 Контраст axe и Lighthouse в обеих темах; снимки экранов для владельца
