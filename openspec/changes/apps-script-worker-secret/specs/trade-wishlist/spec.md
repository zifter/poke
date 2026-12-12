## ADDED Requirements

### Requirement: Old links go through the Worker

Reading and trade requests on an old link to the owner's sheet SHALL go through the Worker: reads with a per-IP limit and
the edge cache, trade requests with Turnstile and a per-IP limit. Apps Script SHALL accept `readShare` and `submitTrade`
only with the Worker secret when the secret is set. Offline, the link page shows "no network" as before.

#### Scenario: A recipient of an old link sends a request

- **WHEN** the recipient opens `#s.<code>` and sends a trade request
- **THEN** the request goes to the Worker with a Turnstile token, the Worker checks it and forwards it to Apps Script with the secret

#### Scenario: Direct call to Apps Script

- **WHEN** someone sends `readShare` straight to Apps Script without the secret
- **THEN** the answer is `forbidden` and the `Cards` sheet is not read

### Requirement: Catalog snapshots from Apps Script only with the secret

Apps Script SHALL serve the catalog, price-rank and image-index snapshots only to the Worker with the secret in the
request body; a GET without the secret SHALL be refused when the secret is set.

#### Scenario: Anonymous catalog GET

- **WHEN** `…/exec?catalog=1` is requested
- **THEN** the answer is `forbidden` and no sheet is read

### Requirement: Legacy sync strings never become formulas

String values of the collection, wishlist, binders and incoming cards SHALL be written to the sheet as literals.

#### Scenario: A note starting with "="

- **WHEN** the phone sends a card with the note `=IMPORTXML(…)`
- **THEN** the cell holds that text, not a formula
