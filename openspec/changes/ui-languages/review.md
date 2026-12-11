# Проверка переводов носителями

Переводы DE, FR, IT, ES, PL, EL, PT-BR сделаны автоматически с английского (`web/i18n/en.js`) с глоссарием TCG,
в `web/langs.js` у них `reviewed: false` — настройки показывают пометку «перевод в бета-версии». После проверки
носителем — `reviewed: true` для языка.

## Что проверить в первую очередь (1–2 часа на язык)

1. **Лендинг и поиск** (видят до установки, влияют на SEO): все ключи `about.*`, особенно `about.title`,
   `about.desc` (поисковые слова: «Pokémon Karten Scanner», «scanner carte Pokémon», «skaner kart Pokémon» и т. п.),
   `about.h1`, `about.lead`, `about.ogSub`, `about.disclaimer` (юридически значимый текст), `promo.*`.
2. **Первый запуск**: `welcome.*`, `empty.*`, `nav.*` (длина на экране 320 px), `home.*`, `scan.*`, `lookup.*`.
3. **Окно карты**: `card.*`, `variant.*`, `v.*`, `wish.*`, `inc.*`.
4. **Распознавание по фото**: `photo.*`, `review.*`, `match.*`, `camera.*`.
5. **Поделиться и обмен**: `share.*`, `trade.*`, `trades.*` (видят чужие люди, а не только владелец коллекции).
6. **Настройки и Google Drive**: `settings.*`, `drive.*`, `sync.*`, `feedback.*`.

Остальное (`booster.*`, `binder.*`, `log.*`, `gemini.*`, справочник `guide.*` и `g.*`) — вторым проходом.

## Места, где перевод не уверен

- Официальные термины TCG в местной печати: Trainer / Item / Pokémon Tool / Stadium / Prize cards
  (DE: Trainer, Item, Pokémon-Ausrüstung, Stadion, Preiskarten; FR: Dresseur, Objet, Outil Pokémon, Stade,
  cartes Récompense; IT: Allenatore, Strumento, Oggetto Pokémon, Stadio, carte Premio; ES: Entrenador, Objeto,
  Herramienta Pokémon, Estadio, cartas de Premio; PT-BR: Treinador, Item, Ferramenta Pokémon, Estádio, cartas de Prêmio;
  PL: Trener, Przedmiot, Narzędzie Pokémon, Stadion, karty nagród; EL: Εκπαιδευτής, Αντικείμενο, Εργαλείο Pokémon,
  Στάδιο, κάρτες Βραβείου). Нет официальной польской и греческой печати — там термины подобраны по смыслу.
- «Binder»: DE и PL — «Binder» (так говорят коллекционеры), FR — classeur, IT — raccoglitore, ES — carpeta,
  PT-BR — fichário, EL — κλασέρ.
- «Booster»: IT — bustina, ES — sobre, остальные — booster.
- Названия сетов, серий и редкостей оставлены английскими (как в каталоге): Scarlet & Violet, Illustration Rare и т. д.
- Обращение: DE, PL, EL, IT, ES, PT-BR — на «ты» (как принято в приложениях для коллекционеров), FR — на «vous».
- Короткие подписи навигации на 320 px: ES «Expansiones» и DE «Wunschliste» вплотную к краю кнопки.

## Ключи функций, добавленных после переводов (2026-12-11)

Экспорт CSV, скрытие цен, основа цены, иллюстраторы, валюта показа, мастер-сет — тоже автоперевод, проверить вместе
с остальным: `export.*`, `settings.prices`, `settings.noPrices*`, `settings.currency*`, `price.*` (основа цены,
«мало данных», «устаревший снимок», `price.converted`), `dex.illustrators*`, `dex.searchIllustrator`, `dex.cardsShort`,
`card.illustrator`, `card.finishes`, `finish.*`, `set.master*`, `set.view*`, `common.copiedCount`, изменённый `lookup.hint`.
Сомнительно: «Master set» оставлен английским (так говорят коллекционеры); `finish.league` / `finish.jumbo` /
`finish.cosmos` — названия отделок, оставлены как в TCGdex; префикс поиска `artist:` не переводится (его понимает код).
