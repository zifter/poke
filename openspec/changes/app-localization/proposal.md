## Why

The app interface was Russian only, and its strings lived right in the module markup:
one concept had several names ("pack" and "booster", two words for "rarity", "card" in two forms),
numbers did not agree ("1 cards", "2 species"), lists and variant pickers showed
raw `normal`/`reverse` values. The owner asked to verify the Russian terms Pokémon TCG collectors use
and to add an English interface so the app can be shown
or handed to an English-speaking user.

## What Changes

- Russian interface review: typos, grammar, number agreement, one concept — one word;
  established collector words (holo, reverse, promo, booster, binder, set, wishlist, NM) stay;
  catalog names of cards, Pokémon, sets and rarities are not translated. Fact check of
  the "Basics" section (prize cards ex/V/VMAX/VSTAR, rarity wording).
- Module `web/i18n.js` with no build and no dependencies: `ru` and `en` dictionaries, function `t(key, params)`
  with `{name}` substitutions and plural forms via `Intl.PluralRules` (ru: one/few/many/other, en: one/other),
  money, number, percent and date formatting per language via `Intl`.
- All interface strings come from the dictionary: tabs, dialogs, toasts, sync
  and recognition statuses, Gemini errors, "Basics", binders (including 3D page captions), boosters, lot, log,
  `aria-label`, `title`, `placeholder`, the caption of an unavailable image in the viewer.
- A language switch «Русский» / "English" (`.chip` chips) — the first group in settings, next
  to the sync URL and the Gemini key. Russian is the default. Changing the language instantly re-renders
  the interface from in-memory data, without reloading the page and without another sync; settings fields
  that were typed but not saved are not lost.
- The language choice is stored in IndexedDB, in the existing `meta` store, key `lang`.
- Log: the sync error reason is still written in Russian (it goes to the Activity sheet);
  when shown in English, known Russian texts are translated.
- `web/sw.js`: `i18n.js` in the shell, cache version `v36`.
- Tests: `tools/test_i18n.py` (dictionaries, keys, English interface in headless Chrome),
  `tools/jsbundle.py` — a shared helper for Node checks of modules that now import `i18n.js`.

## Non-goals

- Translating texts the backend (`src/Code.js`, Apps Script) writes to the sheet, the sheet menu and sheet/column names.
- Translating Gemini prompts (`web/net.js`, `web/booster-scan.js`) and internal debug messages
  ("no WebGL", "no booster index" — not shown to the user).
- Translating catalog data: names of cards, Pokémon, sets, series, `rarity` values, price dates from the sheet.
- Translating `manifest.webmanifest` (the app name "Pokédex" is the same in both languages).
- Automatic language choice from `navigator.language`; languages other than Russian and English.

## Compatibility

- **IndexedDB**: the database version and the set of stores do not change (still 4). Only
  the `meta.lang` record is added. The old PWA version does not read it and is not affected; without the record (first launch,
  upgrade from an old version, local data reset) the language is Russian and the interface looks as before.
  "Reset local data" does not delete the `lang` key.
- **push/pull protocol and log**: unchanged. The sync error reason in a log event
  is written with the same Russian text as before (`tIn('ru', …)`), so the Activity sheet and old
  clients see the same values; no new fields appear.
- **Sheet**: sheets, columns and backend texts do not change; no backend deploy needed.
- **Deploy**: PWA only; the service worker cache version is bumped to `v36`, `i18n.js` is added to the shell,
  so offline mode keeps working after the update.
- **Money and dates**: amounts are now formatted per language via `Intl` ("12,50 €" in Russian,
  "€12.50" in English) — only the display changes; stored data and calculations are the same.
