## ADDED Requirements

### Requirement: Trade request limits by unprocessed requests

The server SHALL reject a new trade request if there are 1000 or more unprocessed (`new`) requests in the inbox, if
this link has 50 or more unprocessed ones, or if this link had 20 requests in the last hour. Processed and
deleted requests SHALL NOT count toward the first two limits. The limit check and the write SHALL be atomic:
parallel requests SHALL NOT exceed the limit.

#### Scenario: A link is filled slowly

- **WHEN** 50 requests were sent over several hours through one link and the owner did not process them
- **THEN** the next request through this link is rejected; requests through other links are accepted

#### Scenario: The owner processed a request

- **WHEN** a link has 50 unprocessed requests and the owner marked one as processed
- **THEN** the next request through this link is accepted

#### Scenario: The lock is busy

- **WHEN** Apps Script did not get the write lock within 10 seconds
- **THEN** the request is rejected with an `unavailable` error, and the row is not written
