## ADDED Requirements

### Requirement: Own mirror of card images

Card images SHALL be stored in the owner's bucket and served by the app site at `/img/<host>/<path>`, where `<host>/<path>` is the source image URL. The site SHALL serve only images from allowed sources and SHALL add the source image to the bucket on the first request if it is not there yet.

#### Scenario: The source no longer has the image

- **WHEN** the source answers 404 for an image that is in the bucket
- **THEN** the app shows the image from the bucket

#### Scenario: A new image is not in the bucket yet

- **WHEN** an image from an allowed source that is not in the bucket is requested
- **THEN** the site downloads it from the source, stores it in the bucket and serves it; a repeat request is served from the bucket

#### Scenario: Card back instead of the card

- **WHEN** the source returns the card-back placeholder instead of the card
- **THEN** the site answers 404 and stores nothing

### Requirement: The app takes images from the mirror

The app SHALL request an image from the mirror first and only on failure from the source; the catalog SHALL keep source URLs unchanged.

#### Scenario: 3D binder and CORS

- **WHEN** the 3D binder draws a card whose image was previously shown by a regular `<img>`
- **THEN** the image loads from the mirror (same site origin) and is drawn on the binder page

### Requirement: Images for promos without an image in TCGdex

The backend SHALL give promo cards with an empty image the scrydex image by card_id (number without leading zeros) and SHALL skip the card-back placeholder.

#### Scenario: Charmeleon MEP 079

- **WHEN** `mep-079` has an empty image
- **THEN** `https://images.scrydex.com/pokemon/mep-79/small` is written to the catalog, and the row goes to the phone on sync
