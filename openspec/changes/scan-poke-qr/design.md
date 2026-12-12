## Context

Share and My links render the same URL as a thumbnail, full screen or PNG. Without internet emits PC1 frames.

## Goals / Non-Goals

Reuse the guest viewer and offline receiver. Link viewing does not create a saved snapshot.

## Decisions

Validate the two HTTPS hosts, shared path and guest fragment grammar before offering a local guest route. Require a tap and recheck connectivity. Keep explicit Pokémon lookups in lookup mode.

## Risks / Trade-offs

The link grammar must track the guest viewer. Cover current and legacy forms with camera tests.
