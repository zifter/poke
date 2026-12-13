## Context

Settings shares a modal with other screens. Immediate preferences coexist with a pair of draft text inputs.

## Goals / Non-Goals

Keep frequent settings visible on phones and preserve all current functions. No new routes or dependencies.

## Decisions

Use one dialog with hidden detail panels. This keeps the Gemini draft in memory during navigation. Restore focus to the originating row on return and rebuild translated content on language change. Keep account actions separate from sync diagnostics and group external information under About.

## Risks / Trade-offs

Extra taps replace long scrolling. Show current values on the index and reserve confirmation for actions affecting account or local data.
