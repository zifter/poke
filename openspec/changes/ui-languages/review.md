# Native speaker review of translations

The DE, FR, IT, ES, PL, EL, PT-BR translations were made automatically from English (`web/i18n/en.js`) with a TCG glossary;
in `web/langs.js` they have `reviewed: false`, so settings show a "beta translation" mark. After review by
a native speaker — `reviewed: true` for the language.

## What to check first (1–2 hours per language)

1. **Landing page and search** (seen before install, affect SEO): all `about.*` keys, especially `about.title`,
   `about.desc` (search keywords: "Pokémon Karten Scanner", "scanner carte Pokémon", "skaner kart Pokémon", etc.),
   `about.h1`, `about.lead`, `about.ogSub`, `about.disclaimer` (legally significant text), `promo.*`.
2. **First launch**: `welcome.*`, `empty.*`, `nav.*` (length on a 320 px screen), `home.*`, `scan.*`, `lookup.*`.
3. **Card dialog**: `card.*`, `variant.*`, `v.*`, `wish.*`, `inc.*`.
4. **Photo recognition**: `photo.*`, `review.*`, `match.*`, `camera.*`.
5. **Sharing and trades**: `share.*`, `trade.*`, `trades.*` (seen by other people, not only the collection owner).
6. **Settings and Google Drive**: `settings.*`, `drive.*`, `sync.*`, `feedback.*`.

The rest (`booster.*`, `binder.*`, `log.*`, `gemini.*`, the `guide.*` and `g.*` reference) — in a second pass.

## Where the translation is uncertain

- Official TCG terms in local prints: Trainer / Item / Pokémon Tool / Stadium / Prize cards
  (DE: Trainer, Item, Pokémon-Ausrüstung, Stadion, Preiskarten; FR: Dresseur, Objet, Outil Pokémon, Stade,
  cartes Récompense; IT: Allenatore, Strumento, Oggetto Pokémon, Stadio, carte Premio; ES: Entrenador, Objeto,
  Herramienta Pokémon, Estadio, cartas de Premio; PT-BR: Treinador, Item, Ferramenta Pokémon, Estádio, cartas de Prêmio;
  PL: Trener, Przedmiot, Narzędzie Pokémon, Stadion, karty nagród; EL: Εκπαιδευτής, Αντικείμενο, Εργαλείο Pokémon,
  Στάδιο, κάρτες Βραβείου). There are no official Polish and Greek prints — the terms there were chosen by meaning.
- "Binder": DE and PL — "Binder" (that is what collectors say), FR — classeur, IT — raccoglitore, ES — carpeta,
  PT-BR — fichário, EL — κλασέρ.
- "Booster": IT — bustina, ES — sobre, the rest — booster.
- Set, series and rarity names are left in English (as in the catalog): Scarlet & Violet, Illustration Rare, etc.
- Form of address: DE, PL, EL, IT, ES, PT-BR — informal (as is common in collector apps), FR — "vous".
- Short navigation labels at 320 px: ES "Expansiones" and DE "Wunschliste" touch the edge of the button.

## Keys of features added after the translations (2026-12-11)

CSV export, hiding prices, price basis, illustrators, display currency, master set — also machine-translated; check together
with the rest: `export.*`, `settings.prices`, `settings.noPrices*`, `settings.currency*`, `price.*` (price basis,
"little data", "stale snapshot", `price.converted`), `dex.illustrators*`, `dex.searchIllustrator`, `dex.cardsShort`,
`card.illustrator`, `card.finishes`, `finish.*`, `set.master*`, `set.view*`, `common.copiedCount`, the changed `lookup.hint`.
Doubtful: "Master set" is left in English (that is what collectors say); `finish.league` / `finish.jumbo` /
`finish.cosmos` are finish names, left as in TCGdex; the `artist:` search prefix is not translated (the code understands it).
