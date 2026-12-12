## Access

Two ways in, both owner only:

- **Browser** — the existing Google sign-in of the app (the `__Host-pokedex-drive` HttpOnly session cookie, sealed with
  `DRIVE_ENCRYPTION_KEY`). The Worker unseals it, checks the account id against `LABELS_OWNERS` *before* any Durable Object
  call (other accounts cost nothing), then asks the account's DO whether the session is still live (sign-out revokes it).
  `LABELS_OWNERS` may also list emails: they match the account email stored at sign-in, which the OAuth callback accepts
  only with `email_verified: true` (case-insensitive); with an email entry every signed-in caller costs one DO request.
  Writes additionally require `Origin` = the site.
- **CLI** — `Authorization: Bearer <LABELS_TOKEN>`, at least 32 characters, compared in constant time; the global
  per-IP API limit applies.

Cloudflare Access was considered: it would protect `/studio` and `/api/labels/*` without code, but it is a separate
Zero Trust setup (team domain, policy, service tokens for the CLI) on the account, and the sign-in already exists. The
allowlist secret keeps everything in the repository and in the free tier.

## Storage (bucket `poke-labels`)

| key | what |
|---|---|
| `photos/<id>` | the photo, metadata stripped; `<id>` = first 20 hex of SHA-256 of the stripped bytes |
| `thumbs/<id>` | a ≤ 480 px JPEG preview made by the client |
| `labels/<id>.json` | the current label; `customMetadata` = queue summary (status, issues, counts, rev) so the queue is one `list` |
| `history/<id>/<rev>-<ms>.json` | every saved version, never overwritten |

Writes of the current label use `onlyIf: { etagMatches }`; the history copy is written after the current one succeeds.

## Label schema (v1)

```json
{ "v": 1, "id": "…", "file": "binder-42217.jpg", "w": 1600, "h": 1200,
  "status": "new | prelabeled | reviewed", "sideways": false, "note": "",
  "pockets": [{ "kind": "card | back | placeholder | empty | unreadable | partial", "id": "sv9-84",
                "box": [ymin, xmin, ymax, xmax], "glare": true, "angle": true, "sleeve": true, "jp": true,
                "src": "auto | human | import",
                "auto": { "top": [["sv9-84", 41], …], "det": true, "iou": 0.81 } }],
  "auto": { "at": "…", "app": "v111", "ms": 1400, "frames": 9, "extra": 0 },
  "source": "labels.json", "rev": 3, "saved_at": "…", "reviewed_at": "…" }
```

Boxes are 0..1000 of the oriented photo, like `binders.json` and the hand `labels.json`, so `cards` for the bench are the
`card` pockets. Unknown fields are kept (forward compatible). `auto` is what the phone answered for that pocket:
the overlapping detector frame (`det: true`) or, if the detector missed it, the guesses for the labeled box (`det: false`).

Issues (computed on the server for the queue filter): `uncertain` (an imported `certain: false` guess, cleared by any edit in the studio), `noid` (a card with only a name or match), `unsure` (top-1 d > 60), `missed`, `wrong` (reviewed truth ≠ the
phone's top-1), `noframes`, every non-card class present, every flag.

## Pre-labeling

The studio runs `recog.js localScan` — the app's own path (worker + WASM SIMD when available) — on the photo downscaled to
1600 px like `net.js shrink`. A draft (only automatic pockets) is replaced by the fresh frames; a label with human or
imported pockets keeps them and only gets guesses attached. Re-running on a reviewed photo refreshes `auto`, so the
`wrong` issue always reflects the current pipeline.

## Benchmark

`recog_bench.py --source studio` reads `tools/labels.py pull` output (reviewed only), applies the EXIF orientation and the
1600 px downscale (as the app), and passes non-card pockets to the Node run as pseudo cards so frames on them are matched;
they are then split out: card metrics stay as before, a back/placeholder/empty pocket shown as a card counts as a false
positive, and a per-class table is printed. `--source <folder>` does the same for a hand `labels.json`.
