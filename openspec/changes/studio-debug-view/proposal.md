## Why

The owner reviews recognition on real binder photos in the labeling studio, but when the phone is wrong nobody can see
why: which frames the detector found and dropped, which artwork window was hashed, how close the candidates were, and
which check (card back, printed insert, empty pocket, second pass) decided the pocket. Workers tuning recognition need
the owner's hints next to the bench numbers. On sideways shots the photo is hard to review, and the crop next to the
candidates is too small to compare a whole card.

## What Changes

- "How Poke saw it" in the studio (button or D): the same local parse traced on the device with the app's own pipeline
  (`web/page-scan.js`, `detect.js`, `phash.js`). An optional `trace` object those modules fill only when it is passed;
  the app never passes one, so the app's path does the same work as before.
- Photo-level layers over the photo, each toggleable: the downscaled working copy, Sobel edges (colored by direction),
  Hough lines, every ranked candidate quad colored by its fate (kept, block, half, inner border, wrong size, other
  polarity, lost to an overlap, second pass and weak second pass, grid-completed, empty pocket or insert), the
  sideways pass (its own layers mapped back to the photo) and the final frames including the ones matching dropped.
- Pocket level, on a click: the rectified card with the artwork window, the window actually hashed, the 256-bit hash as
  a grid, the window offsets tried with their distances, the top candidates with dHash, combined and final distances
  and the margin, the back distance, insert and empty-sleeve measures and pocket texture against the pipeline's
  thresholds, the energy re-rank and the number-strip tie-break, the detector frames and side adjustment, and the
  decision with a plain-language reason (English and Russian). `web/recog-debug.js` computes it with the pipeline's
  exported functions and constants; nothing is a second copy of a recognition step.
- A free-text note per pocket (the photo already had one), saved with the label and its versions; pocket notes up to
  1000 characters; a queue issue "has a note". `tools/labels.py pull` writes `notes.json`, `tools/recog_bench.py`
  shows the note next to each wrong answer and an owner-notes table.
- The view turns by 90° (buttons, T / Shift+T); by default it follows the sideways pass's turn (scanPage now marks
  sideways frames with `turn`), the owner's choice is saved per photo (`rotate`); boxes stay in the photo's own
  coordinates, drawing and dragging follow the turn.
- The selected pocket is shown large and upright (63:88, rectified by the detector's quad, else by the box turned with
  the view) next to a catalog candidate at the same size; tap to switch candidates; a full-screen comparison (C)
  stacks them on a portrait phone. A frame without guesses is matched on demand.
