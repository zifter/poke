## Purpose

The recipient of a selection link can pick cards and send the owner a trade wishlist, and the owner sees such requests in the app.

## ADDED Requirements

### Requirement: Choosing cards on the view page
The view page SHALL let a visitor without sign-in turn on selection mode, mark cards by tapping and see the number selected.

#### Scenario: Selection and draft
- **WHEN** a visitor taps "Choose cards to trade" and marks two cards
- **THEN** the bottom of the page shows "2 cards selected" and a "Next" button
- **AND** when the same link is opened again in this browser, the selection is restored

#### Scenario: Reviewing the list
- **WHEN** the visitor taps "Next"
- **THEN** they see the selected cards, can remove any and choose a quantity for a card with several copies
- **AND** they enter a required name and an optional contact and comment

### Requirement: Sending to the owner
The service SHALL accept a trade wishlist without sign-in only for an active link and only for that link's cards in the available quantity, storing the server's snapshot of the cards at the owner's.

#### Scenario: Successful sending
- **WHEN** the visitor taps "Send to owner"
- **THEN** the request is saved at the owner's, the visitor sees a confirmation, and the draft is cleared

#### Scenario: The selection changed
- **WHEN** the request has a card that is not in the link, or more copies than available
- **THEN** the service rejects the request, and the visitor sees a request to refresh the page; the selection is kept

#### Scenario: A disabled link and the limit
- **WHEN** the link is disabled or 20 requests have already been sent through it within an hour
- **THEN** the service does not save the request and states the reason

#### Scenario: Text as a formula
- **WHEN** the name, contact or comment starts with `=`
- **THEN** the value is stored as text in the owner's spreadsheet and is not evaluated

### Requirement: The owner's incoming requests
The app SHALL show the owner trade requests in the "Share" dialog and the number of new ones on the "Share" button.

#### Scenario: Viewing a request
- **WHEN** an online owner opens "Share"
- **THEN** for each request they see the sender, contact, date, link name, comment, cards with variant and quantity, and an approximate value at their own prices

#### Scenario: Processing
- **WHEN** the owner marks a request "Done", moves it back to new, deletes it or copies the list
- **THEN** the status is saved on the server, the button badge is recounted, and the copied text contains the cards and the contact

#### Scenario: Old backend
- **WHEN** the new PWA is connected to a backend without request support
- **THEN** the requests section is hidden, and link management works as before
