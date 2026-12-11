## ADDED Requirements

### Requirement: Interface language

The app SHALL support Russian and English interface languages; Russian SHALL be the default
language. All interface strings, including screen reader labels, SHALL come
from the `web/i18n.js` dictionaries via `t(key, params)` with substitutions and plural forms. Catalog data
SHALL be shown untranslated. Money, numbers and dates SHALL be formatted for the selected language.

#### Scenario: First launch

- **WHEN** the app starts without a saved language choice (including offline)
- **THEN** the interface is shown in Russian, amounts as "12,50 €"

#### Scenario: English interface

- **WHEN** English is selected
- **THEN** the "Collection", "Scan", "Pokédex", "Sets", "Wishlist", "Log" tabs, the card dialog, "Basics", the binder, booster comparison and the log have no Russian text, except the «Русский» label in the switch and user data
- **AND** amounts are shown as "€12.50", numbers agree ("1 card", "3 cards")

#### Scenario: Number agreement in Russian

- **WHEN** the collection has 1, 3 or 5 cards
- **THEN** the summary shows «1 карта», «3 карты», «5 карт»

### Requirement: Language switch in settings

App settings, next to the sync URL and the Gemini key, SHALL have a switch
«Русский» / "English" in the style of the existing chips. The choice SHALL be saved in IndexedDB in the
`meta` store (key `lang`) without changing the database version and SHALL apply immediately: the interface is re-rendered
from in-memory data, without reloading the page, without a sync and without losing typed
but unsaved settings field values. Switching SHALL work offline too.

#### Scenario: Switching offline

- **WHEN** an offline user opens settings and selects English
- **THEN** settings, the header, navigation and the current tab are shown in English right away; data is not reloaded
- **AND** after an app restart the language stays English

#### Scenario: Switching online while working

- **WHEN** an online user changes the language while a sync is running or starts later
- **THEN** the sync continues as usual; its next statuses and toasts are shown in the selected language

#### Scenario: Upgrade from an old version

- **WHEN** the app is upgraded from a version without localization on old IndexedDB data
- **THEN** the database opens with the same version 4, the collection and unsent edits are kept, the interface is in Russian

### Requirement: The sheet and protocol do not depend on the language

Texts that go to the Google Sheet or into the sync protocol SHALL stay the same
regardless of the interface language. The sync error reason in a log event SHALL be written
in Russian, as before; when the log is shown in English, known reasons SHALL be translated.

#### Scenario: Sync error with the English interface

- **WHEN** a sync fails with the English interface (offline or server unavailable)
- **THEN** the same Russian reason text is written to the log event and the Activity sheet
- **AND** the in-app log shows it in English ("Sync could not be completed…" or "Offline…")
