## ADDED Requirements

### Requirement: Share link QR code

The share dialog SHALL offer a QR code for every link that has not expired, both in the list of links and for a link
just created or reissued. The QR code SHALL encode exactly the full share URL, including its fragment, and nothing else.
It SHALL be generated on the device without any network request or third-party service.

#### Scenario: Showing a new link to a friend

- **WHEN** the owner creates a link and taps "QR code"
- **THEN** a large QR code of the link URL appears with the link title and the visibility note, and scanning it with
  another phone opens the shared collection

#### Scenario: An expired link

- **WHEN** a link in the owner's list has expired
- **THEN** its "QR code" button is disabled

### Requirement: Scannable QR code in both themes

The QR code SHALL be drawn with dark modules on a white background with a quiet zone of at least 4 modules in both the
light and the dark theme, with the link title and a note that anyone who scans it can see the shared cards. It SHALL use
error correction level H when a centre mark covers part of it.

#### Scenario: Dark theme

- **WHEN** the owner shows a link QR code with the dark theme on
- **THEN** the code is still dark on white and decodes to the link URL

### Requirement: Share link QR code offline

The device SHALL remember the URL of every link used on it (created, copied or shown as a QR code) for the signed-in
account. Without the network the share dialog SHALL list those links with their QR codes. A revoked link SHALL leave
this list as soon as the device learns about the revocation.

#### Scenario: At a meetup without signal

- **WHEN** the owner, offline, opens the share dialog after creating a link earlier on this device
- **THEN** the link is listed and its QR code opens without a network request

#### Scenario: A revoked link

- **WHEN** the owner revokes a link and later opens the share dialog offline
- **THEN** that link is not listed and has no QR code
