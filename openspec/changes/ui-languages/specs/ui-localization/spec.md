## ADDED Requirements

### Requirement: Interface languages

The app SHALL support the interface languages EN, RU, DE, FR, IT, ES, PL, EL and PT-BR. Each language's dictionary SHALL
be in its own file `web/i18n/<code>.js` with the same keys, substitutions and plural forms (per the locale's `Intl.PluralRules`)
as English. A missing key SHALL be shown in English. Dictionaries SHALL be in the service worker
shell so that the chosen language works offline. Cards, card names and set names SHALL stay in English.

#### Scenario: Changing the language offline

- **WHEN** an offline user chooses Deutsch in settings
- **THEN** the interface is shown in German right away from the dictionary in the shell, and the choice is saved in `meta.lang`

#### Scenario: The dictionary did not load

- **WHEN** the dictionary file of the chosen language is unavailable
- **THEN** the app says the language did not load and stays on the current language

#### Scenario: An unreviewed translation

- **WHEN** a language whose translation a native speaker has not reviewed is chosen
- **THEN** under the language switch a "beta translation" mark is shown with a link to feedback

### Requirement: The language of a new device

Without a saved choice the app SHALL take the language from the link (`?lang=`), otherwise from the browser languages
(`navigator.languages`, by primary subtag), otherwise English, and SHALL save it in `meta.lang`.
An installation already used before this change (has a catalog, a sync token or a Drive sign-in)
SHALL stay Russian, as before. A saved choice SHALL NOT be changed by a link or by the browser language.

#### Scenario: A new device

- **WHEN** the app is opened for the first time in a browser with the language `de-AT` (online or offline)
- **THEN** the interface is in German, `meta.lang` = `de`

#### Scenario: An unsupported browser language

- **WHEN** the browser language is `ja-JP`
- **THEN** the interface is in English

#### Scenario: Upgrade from an old version

- **WHEN** the app is upgraded on old IndexedDB data (catalog loaded, no language chosen), with an English browser
- **THEN** the interface stays Russian, the collection and unsent edits are kept, and the database version does not change
