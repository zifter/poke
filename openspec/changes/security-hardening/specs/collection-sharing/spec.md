## ADDED Requirements

### Requirement: An Apps Script shared link only to our own backend

The shared collection page SHALL request, for a link of the form `#s/<deployment>/<id>`, only the app backend
(`DEFAULT_SYNC_URL`). For another deployment the page SHALL NOT call it and SHALL show "link not found".

#### Scenario: A link to a foreign Apps Script

- **WHEN** `https://cards.zifter.dev/shared#s/<foreign deployment>/<id>` is opened
- **THEN** there is no request to `script.google.com`; "link not found" and the invitation are shown

#### Scenario: Existing links

- **WHEN** a short link `#s.<code>`, a Drive link `#d/…` or a short Drive link is opened
- **THEN** the collection is shown as before
