# Proposal

## Why

Stage 2 "Markets and languages" (PUBLIC_LAUNCH_PLAN.md, 3.2 and 7.5): free traffic from search. Right now `/about` is one page
whose text is drawn by JS from `?lang=`, without separate language URLs and without `hreflang`; `/` (the app itself, an SPA) has no
description; the sitemap lists `/`, `/about` and the policy; Open Graph is one English image.

## What Changes

- `tools/build_landing.py` builds static landing pages `web/<code>/index.html` for each language from `web/langs.js`
  from the `about.*` dictionary keys: text in HTML (a search engine sees it without JS), `<html lang>`, title, description,
  canonical, `hreflang` to all languages and `x-default` → `/en/`, Open Graph and Twitter (the language's image), JSON-LD
  `WebApplication`, links to all languages, the policy and the source code, the fan project disclaimer. The same script writes
  `web/about.html` and `web/sitemap.xml` (landing pages with alternates and the policy).
- `/about` stays for old links (the app, `/shared`, social networks): `noindex, follow`, a redirect to the landing page
  by `?lang=`, the choice on a landing page (`localStorage`) or the browser language; `?ref=` and the anchor are kept; without JS — a list of languages.
- `web/landing.js` — landing page behavior without texts: install instructions for your platform, "open in browser",
  an "Open" button with `?install=1&lang=…&ref=…`, remembering the language.
- Language choice is links (a dropdown in the header and a line in the footer), not JS buttons.
- `tools/make_og.py` draws `og-<code>.jpg` with the language's text (no card art); `og.jpg` is English, for `/shared`.
- `index.html`: title, description, canonical, Open Graph, `<noscript>` with a link to the landing page.
- `manifest.webmanifest`: description, lang, dir, categories (the name "Cards" does not change — the owner's naming decision is open).
- New keys `about.langNav`, `about.ogSub`, `about.source`; title and description with search keywords.

## Non-goals

- Set pages with prices (stage 5, owner's decision).
- Registration in Google Search Console and Bing Webmaster Tools — done by the owner (instructions in the PR report).
- A new name and logo; marketing.

## Capabilities

### New Capabilities

- `seo-landing` — per-language landing pages and search metadata.

## Impact

`tools/build_landing.py`, `tools/make_og.py`, `web/<code>/index.html`, `web/about.html`, `web/about.js`, `web/landing.js`,
`web/promo.css`, `web/sitemap.xml`, `web/og-*.jpg`, `web/index.html`, `web/manifest.webmanifest`, dictionaries; tests
`tools/test_landing.py` (new), `tools/test_promo.py`, `tools/test_headers.py`. Static files only, the Worker does not change,
free (Workers Static Assets: static requests do not count as Worker invocations).

## Compatibility

IndexedDB, the protocol and sheets do not change. The `/about` and `/about?lang=…` links keep working (redirect).
`manifest`: `name`, `short_name`, `start_url`, `scope` and icons are the same — the installed app does not change.
