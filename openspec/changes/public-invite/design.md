## Context

Guest mode already allows using the app without signing in; Google Drive is optional. What was missing: an entry into the product from someone else's collection page and a clear PWA install.

## Decisions

- `/about` and `shared.html` have no `<link rel=manifest>`: otherwise Safari/Chrome would add this very page or someone else's collection to the Home Screen. On a phone, the main `/about` button leads into the app with `?install=1&lang=…`; there the install button (`beforeinstallprompt`) or an iPhone hint is in the welcome screen.
- In in-app browsers (Telegram, Instagram, etc., by User-Agent) — an "open in Safari/Chrome" banner and copying the link.
- The invitation on someone else's collection is quiet (it is the owner's showcase): one line and one button in a compact banner above the cards. Louder — only when the link is disabled and there is nothing to view.
- The language from `?lang=` is applied only if no language has been chosen on the device yet, and is saved in meta.
- The texts are honest: prices are a reference based on Cardmarket/TCGplayer data via pokemontcg.io and TCGdex, every ~30 days; photos give suggestions that the user checks; without signing in the collection lives in the browser.
- `/about` is not cached by the service worker (Cloudflare redirects `/about.html` to `/about`); `promo.css` is in the shell for `shared.html`.

## Risks / Trade-offs

iOS instructions depend on the OS version. Detecting in-app browsers by User-Agent is incomplete. An "I have it too" mechanic on someone else's collection is postponed: it needs protection for the collection of an owner who opened their own link.
