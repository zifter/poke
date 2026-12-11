## 1. Russian interface

- [x] 1.1 Review user-facing strings in `web/*.js` and `web/index.html`: typos, grammar, number agreement, one concept — one word (booster, rarity, card), Russian variant names instead of `normal`/`reverse`
- [x] 1.2 Fact check of "Basics": holo, reverse, promo, rarities, prize cards ex/V/VMAX/VSTAR

## 2. Localization

- [x] 2.1 Module `web/i18n.js`: ru/en dictionaries, `t(key, params)` with substitutions and plural forms, `tIn`, `tFromRu`, money/number/percent/date formatting via `Intl`
- [x] 2.2 Translate all interface strings: tabs, dialogs, toasts, sync and recognition statuses, Gemini errors, "Basics", binders and 3D captions, boosters, lot, log, `aria-label`/`title`/`placeholder`
- [x] 2.3 «Русский» / "English" switch in settings; choice in `meta.lang`; instant re-render without reloading data, unsaved settings fields are kept
- [x] 2.4 Log: the sync error reason is written in Russian and shown in the selected language
- [x] 2.5 `web/sw.js`: `i18n.js` in `SHELL_FILES`, cache version `v36`

## 3. Verification

- [x] 3.1 `tools/test_i18n.py`: same keys and plural forms, no empty values, every `t('…')` exists, English interface in headless Chrome without Cyrillic, the choice survives a reload, switching back
- [x] 3.2 Node checks of modules via the shared helper `tools/jsbundle.py`; updated tests pass
- [x] 3.3 Upgrade from old IndexedDB versions (`tools/test_upgrade.py`) and the full `make test`
- [ ] 3.4 Visual check on Android: header, navigation and settings at 360px in both languages

## 4. Deploy

- [ ] 4.1 The backend does not change; release only the PWA (`make pwa`) after check 3.4
