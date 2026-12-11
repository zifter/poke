# Proposal

## Why

The owner's decision (PUBLIC_LAUNCH_PLAN.md, sections 7 and 7.5): the interface in EN, DE, FR, IT, ES, PL, EL, PT-BR, RU;
cards are English only for now. Right now both dictionaries are in one module `web/i18n.js`, the default language is Russian,
the switch is «Русский» / "English". Nine dictionaries in one module is about 1 MB on every start, and a newcomer from Germany
would see a Russian interface.

## What Changes

- One dictionary file per language: `web/i18n/<code>.js` (`export const I18N_<CODE>`). `ru` and `en` are imported statically
  (`en` is the fallback for missing keys, `ru` is the sync log language), the rest are loaded with `import()` on selection.
  A new language is a dictionary file and a line in `LANG_INFO` (`web/langs.js`, without dictionaries — for light pages): name, `Intl` locale, `reviewed`.
- The language of a new device comes from the browser language (`navigator.languages`, primary subtag), otherwise English.
  The detected language is saved in `meta.lang`. An installation that was already in use (has a catalog, a token or a Drive
  sign-in) and where no language was chosen stays Russian, as before.
- The switch in settings shows all languages; for a translation not reviewed by a native speaker there is a
  "beta translation" mark.
- `/about` and `/shared` choose the language the same way (`detectLang`).
- The service worker puts all dictionary files into the shell (offline), and the cache version is bumped.
- The second step of the same change is the DE, FR, IT, ES, PL, EL, PT-BR dictionaries (machine translation from English with a TCG glossary,
  `reviewed: false` until a native speaker reviews them).

## Non-goals

- Non-English cards, card and set names in other languages, prices by print language (owner's decision — not yet).
- Translating the privacy policy and terms of use (stage 2, item 4).
- The sync log and texts in the spreadsheet — still in Russian.

## Capabilities

### Modified Capabilities

- `ui-localization` — interface languages, detecting the language of a new device.

## Impact

`web/i18n.js`, `web/i18n/*.js`, `web/app.js`, `web/about.js`, `web/shared.js`, `web/sw.js`; tests `tools/test_i18n.py`
(all dictionaries, plural forms via `Intl.PluralRules`, language detection in Chrome), `tools/jsbundle.py`, tests that
concatenate `i18n.js` without imports; `launch_chrome` in tests sets the browser language to Russian by default.

## Compatibility

IndexedDB, the sync protocol and sheets do not change: the language is the existing `meta.lang` key. A saved choice
is not touched. Without a choice: a used installation stays Russian (as before the change), a new device gets the
browser language. Offline all dictionaries come from the service worker shell; if a dictionary did not load, the interface
is shown in English instead of breaking.
