## ADDED Requirements

### Requirement: Binders with layout rules

The app SHALL let users create binders with a name, a color, a number of 9-pocket pages and a layout rule: "Pokédex #A–#B", "Set" or "Free". Binders SHALL be stored in the `Binders` sheet and synced with the phone; creating and editing SHALL work offline.

#### Scenario: Your Pokédex binders

- **WHEN** there are no binders and the user taps "Create Pokédex binders"
- **THEN** four Pokédex binders appear — Gen 1–2, Gen 3–4, Gen 5–6, Gen 7–9, with a new page per generation — plus the white "Energies and Trainers" binder

#### Scenario: Editing offline

- **WHEN** an offline user changes a binder's name or color
- **THEN** the edit shows immediately, is marked unsent and goes to the sheet on sync

### Requirement: Card slot in a binder

The pocket SHALL be determined by the binder rule: in a Pokédex binder — by species number (a generation starts a new page when the flag is set) for cards marked "in binder"; in a set binder — by card number; in a free binder — by the given pocket or order of addition. An empty pocket of a Pokédex binder SHALL show the species number and name.

#### Scenario: Chikorita starts a new page

- **WHEN** Gen 1 takes 151 pockets (the last on page 17, pocket 7)
- **THEN** #152 is on page 18, pocket 1

### Requirement: Choosing a binder for a card

A card SHALL be in at most one binder. The card dialog SHALL show "binder, page, pocket" and let the user pick a binder or remove the card from the binder.

#### Scenario: Pikachu in the Gen 1–2 binder

- **WHEN** Pikachu #25 is marked "in binder" and the Gen 1–2 binder starts at #1
- **THEN** the card dialog shows "Gen 1–2, p. 3, pocket 7"

#### Scenario: Upgrade from an old version

- **WHEN** the old PWA changes the quantity of a card that sits in a set binder
- **THEN** `binder_id` and `binder_slot` in the sheet are not erased

### Requirement: Automatic placement in physical binders

On adding a card, scanning and receiving an order, the app SHALL suggest a Pokédex binder by species number and the white binder for Energy and Trainer. Automatic placement SHALL take only a free slot and work offline. A previously chosen binder SHALL be kept when the quantity grows.

#### Scenario: Generation 9 and two prints of an energy

- **WHEN** a new Pokémon #906 and two prints of the same basic Fire Energy are added offline
- **THEN** the species goes into the black Gen 7–9 binder, the first energy into the white binder, and the second stays in the collection outside binders

#### Scenario: Reprints of themed cards

- **WHEN** a themed card of another print or with another foil is added
- **THEN** basic energies take one slot per type, special energies one per name, Supporter one per known character or name, Stadium, Item and Pokémon Tool one per name

#### Scenario: Moving to the new physical layout

- **WHEN** the sheet defines the black binder as Gen 7–8 and the white one as Gen 9
- **THEN** sheet backups are made before the edits, the black binder is extended to #1025 and shows Gen 9 Pokémon, the white one gets one copy of each themed slot, and card uids, quantities and variants are kept

### Requirement: Binder viewer

The viewer SHALL show an open binder in 3D (three.js shipped with the app, offline) with 3×3 pages, flipping with buttons, swipe and arrow keys, and jumping to a species number for a Pokédex binder; tapping a pocket SHALL open the card. Without WebGL a flat spread with the same behavior SHALL be shown. With reduced motion, flipping SHALL be without animation.

#### Scenario: Without WebGL

- **WHEN** the browser does not support WebGL
- **THEN** the binder is shown as a flat spread of two 3×3 pages; flipping and jumping to a number work
