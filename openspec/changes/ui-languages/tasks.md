## 1. Dictionaries per file

- [x] 1.1 `web/i18n/ru.js`, `web/i18n/en.js`; `LANG_INFO`, `loadLang`, `useLang`, `detectLang`, `langReviewed` in `web/i18n.js`
- [x] 1.2 App start, `/about`, `/shared`: language by choice, link, browser; old installations — Russian
- [x] 1.3 A "beta translation" mark in settings
- [x] 1.4 Service worker: dictionaries in the shell, cache version
- [x] 1.5 `tools/test_i18n.py`: all dictionaries, plural forms via `Intl`, files in the shell, language detection in Chrome

## 2. Translations

- [x] 2.1 DE, FR, IT, ES (second wave) and PL, EL, PT-BR (third wave) with a TCG glossary; landing pages and Open Graph images
- [x] 2.2 The list of strings for native speaker review — `review.md`
- [ ] 2.3 Native speaker review, then `reviewed: true` in `web/langs.js` (owner)

## 3. Verification

- [x] 3.1 `make test`, upgrade from old data (`tools/test_upgrade.py`)
- [ ] 3.2 Deploy: PWA only (`make pwa`), the backend does not change
