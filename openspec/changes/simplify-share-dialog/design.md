## Context

Account ownership is available locally even without connectivity. Use it to decide which actions to show before contacting a backend.

## Decisions

Each choice replaces the dialog body. Back returns to the chooser, while the picker and enlarged QR restore the previous task. Load the link list only when entering a link task. Creation uses the list for unique names and server capabilities. Cached links remain scoped to their owner.

The existing badge request still uses its ten-minute cache. Opening the inbox refreshes it and updates the Collection button after actions.

## Risks

Closing the chooser during the account lookup could replace another dialog. Check that the original panel still belongs to the open dialog before rendering. Older servers may omit expiry and reissue support, so those controls remain conditional.
