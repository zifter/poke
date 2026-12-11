## ADDED Requirements

### Requirement: Booster set detection from a photo

The booster comparison screen SHALL accept a pack photo and immediately show three to five set candidates found on the device using the local pack index, offline. The user SHALL always be able to pick the set manually from a list. The photo SHALL be processed only in memory for this operation: it is not saved, queued or retried in the background.

#### Scenario: Photo offline

- **WHEN** a user in a shop without network takes a photo of a Surging Sparks pack
- **THEN** the screen, with no network requests, shows up to five candidates with logos, preselects the best one and says that only local detection is working

### Requirement: Refining the set with Gemini

With network and a Gemini key, the app SHALL send the photo to Gemini in parallel with the local search and merge the answers: local candidates show immediately, the Gemini answer refines the order and adds missing options. Offline or without a key, only the local result SHALL remain, with an explanation.

#### Scenario: Photo with network and key

- **WHEN** the local index weakly suggests Stellar Crown and Gemini names Surging Sparks with confidence 0.9
- **THEN** Surging Sparks becomes the first candidate with a source mark, the local options stay in the list, and the user can pick any of them or another set manually

#### Scenario: Gemini unavailable

- **WHEN** the Gemini request failed with a quota or network error
- **THEN** the screen shows the error, says the photo was not saved and keeps the local candidates

### Requirement: Pack price

The pack price SHALL be an editable field in euros. If Gemini read the price of one pack from the price tag, the app SHALL fill it in only when the user has not entered a price; a price in another currency SHALL be shown as a hint without filling the field.

#### Scenario: Price from the price tag

- **WHEN** Gemini returned a price of 4.99 EUR and the price field is empty
- **THEN** the field is filled with 4.99, with a note that the price was read from the tag and can be corrected

### Requirement: Pack price only from the price tag or manual input

The pack price SHALL be the price asked in the shop: read from the price tag in the photo (Gemini when online) or entered manually. The app SHALL NOT fill the price field with the market price. Offline or without a price tag in the photo the app SHALL ask to enter the price manually.

#### Scenario: No price tag or no network

- **WHEN** the user adds a booster from a photo offline or Gemini found no price tag
- **THEN** the price field stays empty and the screen asks to enter the price from the tag manually

### Requirement: Adding a booster to compare

The "+ Add a booster to compare" button SHALL add a booster from a photo or manually: set, pack price and pack count. For each booster the screen SHALL show the existing `evaluateBooster` estimate and, with a full catalog and a known slot model, per-pack averages over confirmed slots: cards with a species new to the living dex, missing set cards and a lower bound of value. Calculations SHALL run offline on the local collection.

#### Scenario: Manual adding offline

- **WHEN** an offline user picks a set, enters a price of 4.99 and a count of 3
- **THEN** the booster appears in the list with an estimate based on the current collection, including unsent changes

### Requirement: Comparison table

The comparison table SHALL show per-pack averages and new species per €10. It SHALL mark the best option: more new species per euro, on a tie more missing set cards. Without prices, value per pack SHALL be compared. Sets without a slot model SHALL stay in the list without averages and without taking part in picking the best.

#### Scenario: Two boosters with prices

- **WHEN** pack A at €4 gives on average 0.8 cards with a new species and pack B at €8 gives 1.2
- **THEN** the table shows 2 and 1.5 new species per €10 and marks A as the best

#### Scenario: Set without a slot model

- **WHEN** a special release without a confirmed pack composition is added to the comparison
- **THEN** its card shows the number of new species in the set and the species list, and the table shows a dash instead of averages

### Requirement: Storing the comparison list

The list of boosters to compare SHALL be stored on the device in the meta key `boosterCompare` of the existing IndexedDB store and survive an app restart. The list SHALL stay local: it does not go to the sheet or the sync protocol. Corrupted or unknown records SHALL be discarded without an error.

#### Scenario: Upgrade from a past version

- **WHEN** an app of a past version with a synced collection and unsent rows is upgraded to the version with the new screen
- **THEN** the IndexedDB version does not change, the collection data and the dirty flag are kept, and the booster screen opens with an empty comparison list

#### Scenario: Restart

- **WHEN** the user added three boosters, closed the app and opened it again offline
- **THEN** all three boosters with prices and counts are there, and the estimates are recomputed from the current collection

### Requirement: Market pack price as a reference

Every 30 days the backend SHALL collect booster pack market prices (Cardmarket trend in EUR from open exports, TCGplayer market in USD via tcgcsv.com) into the `Packs` sheet and snapshot them to `Prices` as `card_id = pack:<set_id>`. An empty source response SHALL NOT erase the previous price; errors SHALL be retried next run. Pull SHALL return pack prices; the app SHALL keep them locally and show them next to the shop price with the deviation ("N% above market", "below", "at market").

#### Scenario: Reference offline

- **WHEN** an offline user enters a pack price of €6.50 and the last Cardmarket snapshot is €5.00
- **THEN** under the field the user sees "Market: Cardmarket €5.00, as of <date>. The shop is 30% above market"; the price field does not change

#### Scenario: Upgrade from an old version

- **WHEN** the new PWA syncs with an old backend without the `packs` field, or the old PWA receives a response with `packs`
- **THEN** the app works as before: the new one shows "No market pack price" until the backend is updated, the old one ignores the unknown field

### Requirement: Price for the whole package

With more than one booster, the screen SHALL offer "Price for: all N / 1 booster" (new records: all). With "all", the price of one booster (for market, odds and comparison) SHALL be the price divided by N. Gemini SHALL return the package size (bundle, ETB, box) and the whole package price; the size is filled in if the user did not change the count. Old records without the flag SHALL mean the price of one booster (owner's decision 2026-11-26).

#### Scenario: A bundle of 6 boosters

- **WHEN** the user enters a price of 49.99 and a count of 6, choosing "all 6"
- **THEN** the screen shows "≈ €8.33 per booster" and compares €8.33, not €49.99, with the market

#### Scenario: Old record

- **WHEN** the saved list has a record without the price flag (49.99, count 6)
- **THEN** it is treated as the price of one booster, the choice shows "1 booster", and switching to "all 6" recomputes the estimate

### Requirement: Fake warning

The screen SHALL compare the price of one booster with the market reference: 30% lower or more (`CHEAP_RATIO` = 0.7) — the warning "Noticeably below market — check the booster", 50% lower or more (`FAKE_RATIO` = 0.5) — "Suspiciously cheap — likely fake" with a hint on what to check. In the comparison table, "Price vs market" SHALL get a "check it" or "fake?" mark (owner's decision 2026-11-27).

#### Scenario: Price at half the market

- **WHEN** the market is €5 and the price per booster is €2
- **THEN** a likely-fake warning appears under the price, and the table shows "−60% · fake?"

#### Scenario: Price 30% below market

- **WHEN** the market is €5 and the price per booster is €3.50
- **THEN** under the price: "Noticeably below market — check the booster"; at €4 (−20%) there is no warning
