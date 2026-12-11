## Why

The recipient of a link to someone else's collection sees the cards but does not know they can start their own for free, and does not understand how to install the PWA. There is no public description of the app and no install instructions. The owner wants an interested person to be able to start using it on their own.

## What Changes

- A public `/about` page: what Cards can do (a demo "MEW 199 → price, you have it"), installing on iPhone/Android/desktop, honest answers to questions, a trademark disclaimer, RU/EN.
- On the collection view page — a quiet invitation above the cards (a compact banner) with one button to `/about`; a disabled link gets separate text.
- In the app: a welcome screen for an empty collection (find by code, take a photo, install), the language from the `/about` link for a new device, an "About and install" link in settings.
- Link previews in messengers (`og.jpg`, `tools/make_og.py`).

## Capabilities

### New Capabilities

- `public-invite` — a public description, install and first launch for new users.

### Modified Capabilities

The view page from `collection-sharing` gets the invitation; the selection data and protocol do not change.

## Impact

PWA only: `web/about.html`, `about.js`, `promo.css`, `og.jpg`, `shared.html`/`shared.js`, `app.js`, `i18n.js`, `sw.js` (v69). The backend, Worker, IndexedDB (same version; the meta `lang` value already existed) and sheets do not change.
