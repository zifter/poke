## Why

Card and booster photo recognition has only been checked on synthetic data from catalog images. To
improve the detector, the index and thresholds, we need real photos from the owner with correct answers. The owner
decided (2026-11-25) to send photos to their own bucket as a training set, relaxing the previous storage ban:
on the phone the photo is still neither stored nor queued.

## What Changes

- A private Cloudflare R2 bucket `pokedex-photos` (free tier), not publicly served.
- The site Worker accepts `POST /api/photo` (JPEG photo + JSON labels) only with a sync token:
  the token is checked with a `status` request to the backend, and the result is cached in the worker's memory.
- After "Add checked" on the review screen (and "Add" for a booster), the app, when online,
  sends the downscaled photo that was parsed and the labels: frames, final cards after edits,
  checked/unchecked, what the phone found and what Gemini found, the Gemini answer. Offline — nothing is sent.
- A "Send photos to improve recognition" setting (on by default, `meta.trainingUpload`).
- `tools/pull_photos.py` downloads the set from the bucket to work with it on a Mac.

## Non-goals

- Training models and retuning recognition — the next step, using the collected set.
- Sending abandoned shots ("Hide", "Cancel") and offline shots.

## Compatibility

- IndexedDB (version 4), the spreadsheet and the push/pull protocol do not change; the new setting is a meta key.
- The backend does not change: the worker uses the existing protected `status` request.
- An old PWA does not send photos. Deploy — PWA only (`make pwa`, worker and static files together).
