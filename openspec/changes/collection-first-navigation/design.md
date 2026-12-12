## Context

The overview, gallery and scan duplicate search, while six tabs crowd the phone.

## Decisions

Integrate catalog results and a sortable gallery on Home. Reuse catalog search for Scan. Route secondary screens through a disclosure and the storage control. Prioritize adding a selected variant in the dialog.

Reuse IndexedDB data and existing handlers. Keep the offline shell versioned and all languages aligned. Roll back by publishing the previous shell with a fresh cache version.

## Navigation and data

- Resolve existing screen names in the hash or tab parameter, including gallery, dex, sets and activity. Replace only the consumed parameter. Internal Back handling still closes dialogs and nested screens before returning to Collection.
- Keep the original local gallery available when the catalog is unavailable. On a populated home, reuse its set, variant and order controls. The default order is most recently added. The single catalog input uses the same lookup, paging and ownership filters as Scan.
- Show a connected account's sharing action in its summary. Guests can send and receive QR transfers from the collection toolbar, including without connectivity. An empty device also keeps the QR entry.
- Keep special finishes discoverable in the variant fieldset. Expand the selector for a preselected special finish. Both the compact price and the reference panel track that selection. Counts and transit/wish actions still use the existing collection records.
- Screenshots use the live English catalog with locally substituted geometric thumbnails in a clean Chrome profile. The settings screenshot shows the local server without Drive.
