## Purpose

A person who saw someone else's collection or a link to the app can understand what it is, install the PWA and add their first card.

## ADDED Requirements

### Requirement: Public description and install
The `/about` page SHALL describe the features, price sources and data storage and SHALL give install instructions for iPhone, Android and desktop in Russian and English. The page SHALL NOT include a manifest.

#### Scenario: A phone in a browser
- **WHEN** a visitor opens `/about` on an iPhone or Android in Safari/Chrome
- **THEN** the main button leads into the app with `?install=1` and the page language, and the instructions for their OS are expanded

#### Scenario: An in-app browser
- **WHEN** the page is opened in the in-app browser of Telegram or Instagram
- **THEN** a request to open it in Safari/Chrome and a copy-link button are shown

### Requirement: Invitation on the collection page
The view page SHALL show one compact invitation above the cards with a link to `/about` and SHALL NOT include a manifest.

#### Scenario: The collection is open
- **WHEN** the selection has loaded
- **THEN** the invitation is one line and a regular button in a banner above the cards

#### Scenario: The link is disabled
- **WHEN** the selection is invalid
- **THEN** the page explains this, suggests asking for a new link and offers a highlighted button to start your own collection

### Requirement: First launch
An app with an empty collection SHALL show a welcome screen with search by code and photo; outside installed-app mode — an install button on `beforeinstallprompt` or an iPhone hint.

#### Scenario: Language from the link
- **WHEN** a new device without a chosen language opens the app with `?lang=en`
- **THEN** the interface is English, the language is saved, and the parameters are removed from the URL

#### Scenario: Language already chosen
- **WHEN** Russian is saved on the device and the URL contains `?lang=en`
- **THEN** the interface stays Russian
