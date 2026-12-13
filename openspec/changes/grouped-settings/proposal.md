## Why

The gear dialog buries frequent choices below account diagnostics and puts initial focus on sign-out. The global save button also obscures which preferences apply immediately.

## What Changes

Show a grouped index with current values, short detail screens, safe focus and explicit confirmations for account and local data actions.

## Capabilities

### New Capabilities

- `settings-navigation` covers the index and its detail screens.

### Modified Capabilities

- `photo-scan` requires explicit consent for training uploads, superseding the default in `photo-training-set`.

## Impact

PWA dialog, translations, shell version and browser checks.

## Non-goals

No changes to authentication, recognition, export formats or sync semantics.

## Compatibility

IndexedDB, protocol and sheets are unchanged. Existing preferences and pending edits use the same code paths. Missing training consent now means off. Stored booleans retain their meaning.
