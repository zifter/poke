## 1. Card backs shown as backs

- [x] 1.1 `matchDetections` returns backs with `kind: 'back'` and `NO_MATCH` in reading order (not over a card frame);
      a weakly matched final frame close to a back reference is a back too
- [x] 1.2 Review row "card back — flip the card over to scan it" (`localItem` kind, `match.photoBack` in every language),
      Gemini does not replace it, optional `back` in training labels
- [x] 1.3 Tests: `tools/test_binder_recog.py` (synthetic back pattern), `tools/test_detect.py` (row and merge)

## 2. Inserts and empty pockets

- [x] 2.1 `plainness`/`notACard` (`INSERT`) for weak matches; thresholds from the owner's set, the web set and synthetic pages
- [x] 2.2 Test with a drawn insert, a colored card pattern and a gray sleeve with a glare streak

## 3. Sideways shots

- [x] 3.1 `web/page-scan.js` `scanPage`: the upright pass, then the turned pass in both orientations when nothing matched well
- [x] 3.2 `web/recog.js`, `web/recog-worker.js`, `tools/recog_bench.py`, `tools/browser_bench.py` use it; SW `v113`
- [x] 3.3 Test: a sideways page of catalog cards (skipped without the image cache), `rotate90`, an upright page parsed once

## 4. Verification

- [x] 4.1 The owner's binder photos (local, never committed), the web binder set, the synthetic set; browser and JS fallback
- [x] 4.2 The rest of the owner's photos (57 in total)
- [ ] 4.3 Android
