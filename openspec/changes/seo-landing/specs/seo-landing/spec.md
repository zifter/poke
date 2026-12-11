## ADDED Requirements

### Requirement: A landing page in each language

Each interface language SHALL have a static page `/<code>/` built from the dictionary: text in HTML,
`<html lang>`, own title and description, self canonical, `hreflang` to all languages, `x-default` → `/en/`,
Open Graph and Twitter with a per-language image without card art, `WebApplication` data
and a visible fan project disclaimer. It SHALL NOT include a manifest. It is static:
works offline from the browser cache and does not invoke the Worker.

#### Scenario: A search engine without JS

- **WHEN** a crawler loads `/de/` without running JS
- **THEN** it gets the title, description, features, install instructions and FAQ in German and links to all languages

#### Scenario: A link preview

- **WHEN** a `/fr/` link is pasted into a messenger
- **THEN** the preview shows the French title and the `og-fr.jpg` image

### Requirement: The old /about address

`/about` SHALL redirect to a language landing page: `?lang=`, otherwise the language chosen on a landing page, otherwise the browser language,
otherwise English; other parameters and the anchor SHALL be kept. The page SHALL be `noindex, follow` and without JS
SHALL show links to all landing pages.

#### Scenario: A link from the app

- **WHEN** a user with a Russian browser opens `/about?ref=tg-ru`
- **THEN** `/ru/?ref=tg-ru` opens, and the "Open Cards" button leads into the app with `lang=ru` and `ref=tg-ru`

### Requirement: Sitemap and robots

`sitemap.xml` SHALL list all landing pages with language alternates and the privacy policy and SHALL
be built by the same script as the landing pages. `robots.txt` SHALL point to the sitemap and not disallow landing pages.

#### Scenario: A new language

- **WHEN** a language with a dictionary is added to `web/langs.js` and `tools/build_landing.py` is run
- **THEN** its landing page appears, it is in the `hreflang` of all landing pages and in the sitemap, and `tools/test_landing.py` passes
