## 1. Pipeline trace hooks

- [x] 1.1 `detect.js` `detectCards(img, { trace })`: working copy, edges, lines, ranked frames with fates, pocket texture
- [x] 1.2 `phash.js` `matchDetections(..., { trace })`, `artHashQuad(..., out)`; `page-scan.js` `scanPage(index, px, { trace })`, `turn` on sideways frames
- [x] 1.3 `web/recog-debug.js`: traceScan, debugFrames, explainFrame, decide, rectify

## 2. Studio

- [x] 2.1 Layers, fate chips, pass switch, clickable frames, the pocket explanation (`web/studio-debug.js`), EN and RU strings
- [x] 2.2 Turned view with auto-turn and a saved `rotate`; drawing and dragging in the turned view
- [x] 2.3 Large upright comparison, full-screen compare, on-demand matching
- [x] 2.4 Pocket notes, the `note` issue; `rotate` and note length in `worker/labels.js`

## 3. Tools

- [x] 3.1 `tools/labels.py pull` → `notes.json`; `tools/recog_bench.py` notes next to wrong answers and an owner-notes table
- [x] 3.2 `tools/test_recog_debug.py` (synthetic pages), `tools/test_labels.py` (Chrome: crop, note, turn, trace)
