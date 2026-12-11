## ADDED Requirements

### Requirement: Photo training set

After the add is confirmed, the app SHALL send the photo that was parsed and the labels with the result
added to the owner's private bucket if the setting
"Send photos to improve recognition" is on (it is on by default), and there is network and a sync token.
This is the only exception to the requirement "A photo is processed immediately and only in memory".

#### Scenario: Confirmation while online

- **WHEN** the user checked cards and tapped "Add checked", the network is available, and the setting is on
- **THEN** the cards are added, and the photo and labels (frames, final cards after edits, check marks,
  source: phone or Gemini) are saved in the bucket

#### Scenario: The result is rejected

- **WHEN** the user tapped "Hide", cancelled a booster or replaced the shot
- **THEN** the app releases the shot without sending it to the bucket

#### Scenario: Wrong card

- **WHEN** the user tapped "Wrong card" in a review screen row
- **THEN** the row is unchecked and not added, and its labels have wrong = true;
  choosing another card from the list or checking it again clears the flag

#### Scenario: Offline

- **WHEN** there is no network or the setting is off
- **THEN** the photo is not sent and is discarded from memory

### Requirement: Sending without a queue

Sending a photo to the bucket SHALL happen once, without retries or a queue; a failure SHALL NOT
interfere with adding cards and SHALL NOT leave the photo on the phone.

#### Scenario: Network lost during sending

- **WHEN** sending the photo failed
- **THEN** the cards are already added, the photo is discarded, and there is no resend

### Requirement: Private photo intake

The site SHALL accept photos only with a valid sync token and SHALL NOT serve them publicly.

#### Scenario: A foreign request

- **WHEN** a request without a token or with a wrong token comes to `/api/photo`
- **THEN** the site answers 401 and stores nothing
