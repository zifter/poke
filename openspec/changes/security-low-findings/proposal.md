# Proposal

## Why

Low findings of the security review of 2026-12-11 (Fable and Codex): Worker responses had no security headers; a signed-in
account could store an unbounded amount in its DO; HSTS lacked `includeSubDomains`; a revoked link stayed visible from the
edge cache for up to a minute; errors reached analytics under a privacy signal and carried the message text; the
third-party analytics script ran with the app's privileges with no integrity check or path restriction; `.clasp.json`
with the IDs of the owner's Apps Script project and personal sheet was in the repository.

## What Changes

- Every response the Worker builds itself (API, `/img/`, legacy 301, 429): `nosniff`, HSTS `max-age=63072000; includeSubDomains`,
  CSP `default-src 'none'; frame-ancestors 'none'` and `X-Frame-Options: DENY` for the API, CSP `default-src 'none'; sandbox`
  for images, a default `Referrer-Policy`. Static assets keep `web/_headers`, where HSTS also gets `includeSubDomains` and
  2 years. The zone DNS was checked: every subdomain is a Worker or R2 on HTTPS, the only host under `poke` is `img.poke`
  (R2); HTTP -> HTTPS is already on in the zone.
- Per-account limits: at most 50 links and 5000 cards per link (`share-limit`, message in all 9 languages); handled trade
  requests are kept 90 days, at most 2000 rows (beyond that the oldest handled ones are dropped).
- Revoking a link: the DO writes `share-revoked/<account>/<id>` into the private bucket (and for every link on Drive
  disconnect); before serving from the edge cache the Worker checks the marker (direct link) or the route (short code)
  and evicts the entry.
- Telemetry: under GPC/DNT no error handlers are installed and nothing is sent, including the Web Analytics beacon;
  errors are sent as codes (type, file, line) without text and the server stores codes only. The Cloudflare Web Analytics
  beacon stays (the owner needs visitor counts). Cloudflare supports neither a version pin nor SRI for a manually
  embedded beacon, so the CSP allows exactly `https://static.cloudflareinsights.com/beacon.min.js` and the reporting
  endpoint `https://cloudflareinsights.com/cdn-cgi/rum` instead of the whole hosts.
- `.clasp.json` leaves git (`.gitignore`), `.clasp.json.example` is added; in an older checkout `make push` restores the
  file from history. The file stays in git history.
- `ADMIN_TOKEN` is handled in `feedback-bounded`.

## Non-goals

- Rewriting git history.
- Revoking old Apps Script links (their edge cache is 60 s; revocation happens in the sheet).
- Self-hosting the beacon (Cloudflare does not support it).

## Capabilities

### Modified Capabilities

- `collection-sharing`: headers, per-account limits, revocation.
- `launch-observability`: telemetry without error text, beacon only by exact path.

## Impact

`worker/index.js`, `worker/google-collection.js`, `web/telemetry.js`, `web/net.js`, `web/i18n/*.js`, `web/_headers`,
`web/sw.js`, `.gitignore`, `.clasp.json.example`, `Makefile`, `AGENTS.md`, `CONTRIBUTING.md`, tests.

## Compatibility

IndexedDB, the protocol and the sheets do not change. DO: no new tables; only handled trade requests older than 90 days
or beyond 2000 rows are removed. An account that already has more than 50 links keeps them; only a new one is refused.
Older PWAs send error text, which the server stores as `other`. The owner's checkout loses `.clasp.json` on update;
`make push` brings it back from history.
