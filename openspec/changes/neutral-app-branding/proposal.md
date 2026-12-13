## Why

The owner decided to remove explicit Pokémon branding from the app interface. The tab, binder kind and hints used the
brand dex name, and the guest promo line and the PWA manifest described the app as a Pokémon card tracker. Landing
pages and their SEO stay as they are.

## What Changes

- The "Pokédex" tab, its sections title, the binder kind, the "Pokédex binder" labels, the binder presets button and the
  empty binders text become "Dex" in all nine languages (ru: «Декс»).
- The lookup hint speaks about the species dex number instead of the brand dex number.
- The guest share promo line becomes neutral: "a free card collection tracker".
- The PWA manifest description becomes "Free trading card collection tracker: …".
- The Apps Script sheet menu is named "Poke"; the Settings token hint names it.
- A species link uses `#dex-N`; the old `#pokemon-N` keeps working.
- Unchanged: landing pages (`about.*`), the rights page, SEO/meta/og tags in `index.html` and `shared.html`, the legal
  disclaimer, card-game terms (Pokémon ex, Pokémon Tool, Poké Ball, the "Pokémon" card category), data source names
  and internal identifiers (the `dex` binder kind, IndexedDB names).

## Capabilities

- app-branding

## Impact

PWA dictionaries, `index.html`, `manifest.webmanifest`, `app.js` routes, `src/Code.js` menu, README/DESIGN and tests.
No storage, protocol or spreadsheet changes; the menu name is not referenced by code.
