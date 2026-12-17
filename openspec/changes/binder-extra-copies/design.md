# Design

## Where an extra copy is stored

A Pokédex binder places cards implicitly: a row with `in_binder = true` and no `binder_id` sits in the pocket of its
species, one row per species (choosing the pocket for another card clears `in_binder` on the previous one). That is a
hard constraint of the layout and of the `Dex.binder_card` column in the spreadsheet, so an extra copy cannot be a
second `in_binder` row.

Options considered:

1. A new column (e.g. `binder_extra`). Needs an appended column in Cards, the Worker and Apps Script schemas, and old
   app versions would drop or ignore it. Rejected: more moving parts for the same information.
2. **`binder_id` = the Pokédex binder's uid, `in_binder` false.** Pokédex binders never had rows with their uid in
   `binder_id`, so the value is unambiguous; the column already syncs everywhere as a string. Chosen.

Layout rules (`binderSlots`): such a row sits behind the pocket of its first species within the binder's range; when
that pocket is empty it fills the pocket itself (so nothing is hidden after the front card is removed or moved); a row
without a species in the range goes to the end of the binder, like other-set cards in a set binder. Rows are listed in
the order they were added. Each row appears exactly once: as a pocket's card or among its extras.

The white binder keeps "one pocket per theme" the same way without any new data: among its rows with the same theme
key, the first one (by fixed pocket, then by the time added) holds the pocket and the later ones sit behind it.

## The sheet

Every live binder is listed once. The Pokédex binder of the card's species with a taken pocket is listed twice: the
extra copy (non-destructive, first) and the pocket with "replaces <card>". Suggestions are unchanged: an extra copy is
never suggested, so the default never moves or stacks cards without a choice.

"All into <Pokédex binder>" puts each card into its free species pocket in that binder (the first card of a species
in the batch claims it) and the rest in as extra copies; "All into" any other binder works as before.

## Counts

`binderPages().filled` still counts pockets; `extras` counts rows behind pockets and the tile shows it. The pocket
badge (flat and 3D) shows all copies in the pocket: the front row's quantity plus the extras' quantities. Collection
totals, export and sharing work on rows and are unaffected: an extra copy is an ordinary row.
