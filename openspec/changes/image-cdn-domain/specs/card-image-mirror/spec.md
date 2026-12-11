## ADDED Requirements

### Requirement: Images from the R2 domain

The service worker SHALL request a card image first from the public domain of the mirror bucket, then through the Worker `/img/`,
then from the source. A domain failure SHALL switch the SW to the Worker for 10 minutes. The Worker SHALL reject `/img/` requests
with a foreign site's Referer.

#### Scenario: The image is in the mirror

- **WHEN** the app shows a card whose image is not in the SW cache
- **THEN** the image comes from the R2 domain; the Worker is not invoked

#### Scenario: The image is not in the mirror

- **WHEN** the R2 domain answers 404
- **THEN** the SW requests it through the Worker `/img/`, and the Worker pulls it from the source and puts it into the bucket

#### Scenario: The domain is not connected yet

- **WHEN** a request to the image domain fails with a network error
- **THEN** the image comes through the Worker, and for the next 10 minutes the SW does not try the domain

#### Scenario: Embedding by another site

- **WHEN** another site's page embeds `/img/…`
- **THEN** the Worker answers 403
