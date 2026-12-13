## 1. Interface

- [x] 1.1 Remove the card dialog button and block, the Wishlist tab and orders screen, tile badges and Pokédex marks.
- [x] 1.2 Stop counting in-transit rows in the wishlist, review, set and Pokédex filters and purchase evaluation.
- [x] 1.3 Offer the "In transit" CSV only while a row is still in transit.

## 2. Code and text

- [x] 2.1 Remove the client creation and receiving code; `addCards` leaves `incoming` untouched.
- [x] 2.2 Remove unused styles, tokens and dictionary keys in all languages; update the landing text, README and DESIGN.md.

## 3. Checks

- [x] 3.1 Browser test with legacy rows: nothing rendered, rows untouched, export offered.
- [x] 3.2 Sync test: legacy unsent rows still go out; the old-server and conflict cases still hold.
- [x] 3.3 Bump the service worker cache version.
