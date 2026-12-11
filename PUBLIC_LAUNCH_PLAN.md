# Public launch of Cards: audit, architecture, plan

Date: 2026-12-10. Research only: code, deploy and spreadsheets were not changed.

**Owner's decisions (stage 0, 2026-12-10):**
- storage — "guest + your own Google Drive" (option A), option C later on triggers (section 2.4);
- the public launch domain is **`poke.zifter.dev`**; `cards.zifter.dev` keeps working (installed PWAs, `/shared` links, sign-in);
- **we are not enabling Workers Paid for now** — we stay on the Cloudflare free tier. So caching, rate limiting and saving requests are mandatory; the headroom within free tier limits is in section 1.5;
- markets — EN, DE, FR, IT, ES, PL, EL, PT-BR, RU, in waves from section 7.6;
- cards — **English only for now**. Instead of supporting non-English cards — feedback: the question "what language are your cards in?" and a count of answers (section 7.4); the support decision is based on that data;
- a separate project account (probably an address on `zifter.dev`) — we are not moving Apps Script and OAuth yet, we prepare step-by-step instructions (stage 1, item 6).
The basis is the code of the `zifter/gulper` branch (`d0be62b`), `AGENTS.md`, `BILLING.md`, OpenSpec and one `curl` request to `https://cards.zifter.dev/api/catalog`.
Prices and quotas of third-party services are given per known published plans. Verify them in the dashboards before deciding: they change.

---

## 0. In short

- **Multi-user mode already exists and works in production.** Guest mode (the collection in the browser, no sign-in) and Google sign-in with a personal spreadsheet in the user's Drive (`drive.file`, Worker + a Durable Object per account) work. OAuth is *In production*. `drive.file` does not require a security assessment, and there is no 100-user limit.
  The launch does not require rewriting storage. We need to harden the bottlenecks and remove the dependency of hot paths on the owner's personal Apps Script.
- **Recommendation:** launch on the current "guest + your own Google Drive" scheme (option A) after hardening, about 2–3 weeks of agent work.
  Design storage so that option C can be added later: SQLite in each user's Durable Object, email sign-in, the Google Sheet as an optional copy. Start the move only on measurable triggers (section 2.4).
- **Infrastructure costs:** 100 users — $0–1 per month, 1000 — about $5–7, 10,000 — about $10–30.
  Plus the domain. Server-side Gemini for everyone (optional) would add about $20–60 per month for 10,000 users.
- **Main launch risks:**
  1. Recognition is the main marketing feature. It has not been checked on Android or on real binder photos: of real single-card photos, 8 out of 10 are recognized correctly.
  2. The Google Sheets API quota: 300 reads per minute for the whole project. Views of public `/shared` links currently read the spreadsheet every time without a cache or rate limit, so anyone can exhaust the quota for everyone.
  3. The catalog for all users is served by the owner's Apps Script (8.4 s on a cache miss).
  4. Pokémon rights: card images, the Poké Ball icon.
  5. For the Russian-speaking audience: Cloudflare throttling in Russia and the Gemini API being unavailable from Russia (details in sections 1.4 and 3.2).

---

## 1. Readiness audit

### 1.1 How it works now

| Part | Where | Whose | For whom |
|---|---|---|---|
| PWA (static `web/`) | Cloudflare Workers Assets, `cards.zifter.dev` | the owner's Cloudflare account, **Workers Free plan** | everyone |
| Catalog, prices, price history, boosters | the "Pokémon TCG Catalog" Google Sheet + Apps Script (`src/Code.js`, hourly trigger) | the owner's Google account | everyone: via `GET /api/catalog` → Worker → Apps Script `doGet?catalog=1`, a `caches.default` cache for 1 h (each data center has its own cache) |
| Guest collection | browser IndexedDB | the user | guest |
| Drive sync | `POST /api/drive/sync` → DO `DriveAccount` (by Google `sub`) → Sheets API → the "Pokémon Collection" spreadsheet in the user's Drive | data — the user's; the OAuth client and secrets — the owner's (project `<GCP_PROJECT_ID>`, no billing attached) | signed-in users |
| Sessions and refresh tokens | DO SQLite, the token is encrypted with AES-GCM using the `DRIVE_ENCRYPTION_KEY` key (a Worker secret) | the owner's Cloudflare | signed-in users |
| Public links and trade requests | DO: `shares` and `trades` tables, short codes — `share-routes/<code>` in R2 `pokedex-images` | the owner's Cloudflare | everyone |
| Image mirror | R2 `pokedex-images` (~21k images, ~0.9 GB), served at `/img/...` **through the Worker** | the owner's Cloudflare | everyone |
| Recognition | on the phone: `detect.js`, `phash.js`, `embed.js`, `numstrip.js`; indexes ~2.8 MB | — | everyone |
| Gemini | the user's key in IndexedDB, requests straight from the browser | the user's key | those who have a key |
| Photo training set | `POST /api/photo` → R2 `pokedex-photos`; access by the owner's legacy sync token | the owner | **owner only** |
| Legacy sync | Apps Script `doPost` with `SYNC_TOKEN` → the owner's personal spreadsheet | the owner | owner only (task 2.4: turn off after clients migrate) |

### 1.2 What depends on a single owner

1. **Apps Script and the catalog spreadsheet in a personal Google account.** Price collection, importing sets and promos, boosters, serving the catalog to all users.
   If the account is blocked, Apps Script quotas run out (a regular account gets 90 min of triggers per day, UrlFetch — 20,000 calls per day) or the owner revokes permissions, the catalog disappears for new users. Already installed devices keep working on the IndexedDB copy.
2. **The Google OAuth client and the GCP project** with the owner's email on the consent screen. Google did not allow attaching billing to this project (`Cloud billing quota exceeded`, `BILLING.md`). So a request to raise Sheets API quotas may have to be filed from another project.
3. **The `DRIVE_ENCRYPTION_KEY` secret.** If it is lost, all users will have to reconnect (data in Drive stays). A backup in a password manager is needed.
4. **The Cloudflare account** (which also has someone else's bucket `<OTHER_BUCKET>`) and the `zifter.dev` domain. The public launch domain is `poke.zifter.dev` (owner's decision); `cards.zifter.dev` stays working.
5. **The owner's personal email** is the contact in `privacy.html`.
6. **The training set** checks the token through the owner's backend. It does not work for public users (which is good: there is no consent). The setting is on by default (`trainingOn` → `true`); for public users this must change before any access expansion.

### 1.3 Load at 100 / 1000 / 10,000 users

Assumptions: about 25% of registered users visit per day. A user signed in to Drive makes about 10 syncs per day.
Sync: on start, when the network appears and 4 s after an edit. Each sync is 2 reads and 1–2 Sheets API writes plus 1 DO request.
Images: a user opens about 50 images per day that miss the service worker cache (more in the first days).

| Resource and limit | 100 | 1,000 | 10,000 | What to do |
|---|---|---|---|---|
| **Sheets API**: 300 reads and 300 writes per minute per project, 60 per minute per user | ~0.5 reads per minute on average | ~5 per minute, evening peak ~20 | ~70 per minute on average, peak 200–400 — **we will hit it** | Cache the sheets' `sheetId` in the DO (−1 read per sync). Do not sync without edits more often than once every N minutes. Cache `/shared` views. Request a quota increase in advance (free). |
| **`/shared` views**: each view is a Sheets read, with no cache or rate limit; all account requests are queued in one DO | — | one Reddit link with 1000 views per hour is already noticeable | **any script will exhaust the 300 per minute quota for everyone** | A selection snapshot in the DO for 1–5 min, an edge cache (`Cache-Control: s-maxage=60`), a Cloudflare per-IP rate limiting rule. |
| **Workers Free**: 100k requests per day, 10 ms CPU | ~2k per day | ~60k per day — at the edge | ~600k per day | **We are not enabling Paid (owner's decision).** Images from the R2 domain with the Cloudflare cache, not through the Worker: −80–90% of requests. The catalog from R2 with an edge cache. The headroom calculation is in section 1.5. |
| **DO (Free)**: 100k requests and 13,000 GB·s per day. Duration is wall-clock while the DO waits for Google (1–3 s per sync) | little | ~2.5k requests, ~1,000 GB·s | ~25k requests, ~10,000 GB·s — at the edge of Free | A `/shared` snapshot in the DO and an edge cache; sync without edits at most once every 5 min. At 10,000 — decide on Paid (section 1.5). |
| **Catalog** `/api/catalog`: 818 KB of compressed JSON, 8.4 s on a miss, Apps Script in each of ~300 data centers once an hour | tolerable | tolerable | thousands of Apps Script runs per day, risk of timeouts and quotas | A catalog snapshot in R2 (`catalog-<version>.json.gz`): after an update Apps Script sends it to the Worker under a secret. The client gets it from the CDN. 1–2 days of work. |
| **R2**: 10 GB, 1M class A and 10M class B operations per month free; egress is free | $0 | $0 | ~$0–2 | Now ~0.9 GB. |
| **Spreadsheet size** | — | — | — | Each sync reads **all** rows of all sheets (Cards, Wishlist, Binders, Incoming, Activity) and returns them to the client. The log grows forever. For a large collection (5k cards, 20k log entries) that is megabytes per edit and seconds of delay. Activity should be returned in parts or not on every sync; better, move to changes with `since` (which is a step toward option C). |
| **Recognition** | on the phone — $0 for the service | $0 | $0 | The risk is elsewhere: speed and memory on weak Androids are not measured. |
| **Gemini** | own key | own key | own key | A regular user will not get a key, and the Gemini API is unavailable from Russia. Local recognition is the main path; Gemini is "for advanced users". |
| **Price collection** (pokemontcg.io, TCGdex) | does not depend on the number of users | — | — | Check the API terms: publicly serving TCGplayer and Cardmarket prices to third parties. |

### 1.4 Security and privacy

**Data isolation is good overall:**
- A separate DO per Google account (`idFromName(sub)`). The session cookie is `__Host-`, `HttpOnly`, encrypted, with `sub`.
- The `x-pokedex-account` header is checked against the session before data access. For POST, `Origin` is checked.
- `drive.file` permissions: the Worker sees only the file it created. The expected file is checked (`x-pokedex-file`).
- OAuth with PKCE and `state`. The refresh token is stored encrypted and bound to the DO (`additionalData`).
- On disconnect, the profile, links and trade requests are deleted and the token is revoked. This is a ready GDPR data deletion path.

**What to fix before the public launch:**
1. **`/shared` views** — an attack on the quota (section 1.3). Besides, the DO handles an account's requests one at a time: a stream of views of someone's link slows down its owner's sync.
2. **Trade requests:** limits of 20 per hour per link and 1000 in total, no captcha. Cloudflare Turnstile (free) and a per-IP limit are needed.
   The sender's contact is a third party's personal data stored by us in the DO: mention this in the policy and set a retention period. The Pokémon audience includes children, so a warning next to the contact field and a minimum age for the trading feature are needed.
3. **Link privacy.** A long link contains the account's DO identifier — permanent and the same in all of the user's links. A link cannot be guessed from it (a UUID is needed), but different selections of one person are easy to link together. A short code (`/s/<22 characters>`, 128 bits) does not have this weakness. Give only short ones by default.
   After revoking, the `share-routes/` record stays in R2; it cannot be used to read (the DO returns 404), but it should be deleted. `noindex` and `no-referrer` on `shared.html` are already set.
4. **An open image proxy** `/img/` (three allowed hosts): anyone can use it as a free CDN at the cost of Worker requests. A `Referer` check or a separate R2 domain with a cache will help.
5. **No security headers** (CSP, `X-Content-Type-Options`, `Permissions-Policy`). No `robots.txt` and `sitemap.xml`.
6. **A user can break their spreadsheet by hand** (reorder columns) → a `sheet-layout` error. Clear text and a "repair or recreate the spreadsheet" button are needed.
7. **The Gemini key** is stored in plain text in IndexedDB. For the user's own key this is acceptable, but settings should say so.
8. **The training set:** before any opening to others — only explicit consent (off by default) and a separate item in the policy.
9. **There is no monitoring at all:** no client errors, no alerts on Worker 5xx, no alert on Apps Script failures.

### 1.5 The Cloudflare free tier: where we are close to the limits

Owner's decision: we are not enabling Workers Paid for now. Free limits (verify in the dashboard):

| Free limit | What uses it here | Now | After stage 1 | Where it is close |
|---|---|---|---|---|
| **Workers: 100k requests per day** per account (reset at 00:00 UTC; beyond — error 1027 for everyone) | everything that is not a static file: `/img/…`, `/api/*` | images through the Worker — ~70–90% of requests | images from the R2 domain (`img.poke.zifter.dev`) bypassing the Worker; the Worker — only mirror misses, the API and the redirect from the old domain | ~1000 daily actives ≈ 25–35k — 3× headroom. The bottleneck is a `/shared` link in a viral post: 10k views = 10k requests. So `/api/shared/` has an edge cache (`s-maxage`, Cache API) — repeat views do not reach the DO. The Worker invocation itself still counts |
| **Static files** (`web/`) | the PWA shell, recognition indexes | not counted (Assets without running the Worker) | the same | no |
| **10 ms CPU** per request | session encryption, parsing sync JSON, merging sheets | a sync of 5k cards — about 10 ms, at the edge | cheaper sheet merging (Activity in parts); the catalog is streamed from R2 without parsing | syncing large collections. We keep a benchmark in `tools/test_drive_sync.py`. Free gives short-term headroom, but systematic overruns cause error 1102 |
| **Durable Objects: 100k requests and 13,000 GB·s per day** | sync, session, views and trade requests | every `/shared` view is a DO request and a Sheets read | a selection snapshot in the DO SQLite for 5 min + an edge cache; sync without edits at most once every 5 min | GB·s is the main risk: the DO waits for Google for 1–3 s (128 MB × 2 s = 0.25 GB·s per sync) → ~50k syncs per day, which is ~5k active Drive users |
| **R2: 10M class B and 1M class A operations per month, 10 GB** | reading images, the catalog, short link routes; writing mirror misses and snapshots | ~0.9 GB | the R2 domain is behind the Cloudflare cache: a class B operation only on an edge miss | no |
| **Workers Rate Limiting** | per-IP rate limiting on `/api/shared/` and trades | — | free; the counter is on a separate data center machine (checked in 1.6) | the limit does not protect from a script that opens new connections. Reliable protection is the zone WAF rule (100 `/api/*` requests per 10 s per IP), Turnstile and the trade request limit in the DO |
| **Turnstile** | trade requests | — | free, unlimited | no |
| **Workers Analytics Engine** | product events and client errors | — | ~100k records per day free (verify); we write sampled | at 10,000 actives — 10% sampling |
| **Cloudflare Web Analytics** | traffic | — | free, no cookies | no |

**The signal for Workers Paid ($5 per month):** more than 60k Worker requests per day for a week in a row, or DO GB·s above 8,000 per day, or errors 1027/1102 in the logs. Monitoring these numbers is stage 1, item 5.


### 1.6 Production load check (2026-12-10)

`make load SHARE=<code>` (`tools/load_check.py`). The run went from one IP against poke.zifter.dev after the stage 1 release and took ~1000 Worker invocations. The script only read; trade requests went without Turnstile and with an empty list, nothing was written to the collection or Sheets. Latencies are to the last byte. The base RTT from the test machine to the edge is ~250–300 ms: static files that do not run the Worker take the same.

| Scenario | Requests | p50 | p95 | Errors | Note |
|---|---|---|---|---|---|
| static `/`, `app.js` (no Worker) | 100 | 306 ms | 358 ms | 0 | RTT baseline |
| `/api/health` (R2 head) | 80 | 296 ms | 376 ms | 0 | |
| `/api/catalog` 304 by ETag | 300 | 261 ms | 321 ms | 0 | repeat visit |
| `/api/catalog` full | 12 | 0.9 s (br, 0.8 MB) | — | 0 | the edge compresses 6.2 MB of JSON; Worker CPU is not spent on compression |
| `/api/price-ranks` | 100 | 440 ms | 480 ms | 0 | 0.4 MB uncompressed in the test |
| `/shared` with a real link | 50 | 311 ms | 644 ms | 0 | 47 of 50 — edge cache (60 s), 3 misses — different machines |
| images `img.poke.zifter.dev`, 300 different | 300 | 587 ms | 792 ms | 0 | MISS → R2; ~160 KB each, 20 in parallel |
| the same again | 300 | 524 ms | 632 ms | 0 | HIT; the Worker is not invoked |

**Worker CPU** over the run window (999 invocations, Workers analytics): p50 0.93 ms, p90 1.45 ms, p99 2.6 ms, p99.9 4.7 ms, 0 errors. Regular requests are far from 10 ms. The closest to the limit is the Cron at :17, refreshing the catalog snapshot: 8.8–15.5 ms per run. The Worker buffers 6 MB of the Apps Script response in memory and copies it to R2. A request without gzip did not help (#21, reverted in #25). Streaming to R2 is impossible: Apps Script answers without `Content-Length`. Free tolerates this for now: no 1102 errors, overruns only in single runs once an hour. What will help: after an update Apps Script itself sends the snapshot to the Worker with a POST of known length, and the Worker streams the body into R2 (item 1 of stage 1 in its original wording; changes Apps Script — at the owner's call).

**Protection:**
- **WAF:** of 160 requests within 1.5 s, 102–109 passed and the rest got 429. A 10 s block; it does not reach the Worker.
- **Turnstile:** without a token a trade request gets 403.
- **Rate Limiting binding** (60 per minute for views, 5 per minute for trades) fires only within one keep-alive connection: from the 5th trade request — 429. If a script opens new connections, requests land on different machines and the limit does not fire: 90 views and 38 trades within a minute passed without 429. For a browser holding one HTTP/2 connection the limit works; WAF and Turnstile protect from a targeted script.

**Extrapolation.** Worker invocations per active user per day:
- guest — 3–4: the catalog once a day, ranks, an events report; images bypass the Worker;
- signed in to Drive — 15–25: sync without edits at most once every 5 min, plus edits;
- viewing someone's link — 2–3.

With a mix of 70% guests, 20% Drive and 10% views, that is ~7 invocations per active user per day.

| Daily actives | Worker invocations per day | Share of 100k | DO requests per day | What hits a limit |
|---|---|---|---|---|
| 100 | ~0.7k | <1% | ~0.5k | nothing |
| 1,000 | ~7k | ~7% | ~5k | nothing; Sheets — sync peaks up to ~10 per minute against a quota of 300 |
| 10,000 | ~70k | ~70% | ~45k (of 100k) | **the signal for Workers Paid** (>60k); DO GB·s while waiting for Google (~2k Drive users × 20 syncs × 0.25 GB·s ≈ 10k GB·s of 13k); the WAF rule for users behind a shared IP (mobile carrier CGNAT) |

A viral link: every view is 2–3 Worker invocations (the edge cache saves the DO and Sheets, but not Worker invocations). 10k views per day ≈ 25k invocations — that is one such post, and with 1000 actives we still fit.

**What I propose before stage 2** (none of it is paid):
1. An alert at 60k Worker invocations per day and on DO GB·s (Cloudflare Notifications or a daily `/api/health` + GraphQL check).
2. The WAF rule: raise the threshold to 200–300 requests per 10 s or limit it to heavy paths (`/api/shared/`, `/api/drive/`, `/api/feedback`). Right now 100 per 10 s per IP can hit a school or an office behind one address.
3. Move rate limiting of trades and feedback into the DO (an exact counter by IP hash) if the Rate Limiting binding turns out weak in practice; for now this layer is backed by Turnstile and the limit of 20 requests per hour per link.
4. The catalog snapshot — pushed from Apps Script (see CPU above): Cron CPU grows with the catalog and is already above 10 ms.

---

## 2. Architecture for many users

### 2.1 Option A — your own Google Drive (current, hardened)

A guest without sign-in, optional Google sign-in, a spreadsheet in the user's Drive. The Worker and DO are only intermediaries and storage for sessions and links.

- **Pros:** already works in production. The data is the user's, we store almost nothing — a simple privacy policy and an honest marketing claim ("your collection in your Google Drive"). Minimal costs. Matches the owner's requirement "Google Sheets are the source of truth".
- **Cons:**
  - A Google account is required: part of the audience will not want to give Drive access.
  - The project-wide Sheets API quota ceiling. A sync delay of 1–3 s.
  - Reading the whole spreadsheet on every sync. Fragility when the spreadsheet is edited by hand.
  - Viewing a link depends on Google availability and the quota.
- **Work:** about 8–12 agent days (section 6, stage 1).
- **Costs per month:** 100 — $0; 1000 — $0 on the free tier after saving requests (section 1.5); 10,000 — $5–15 (Workers Paid will probably be needed here); a Google quota increase is free.

### 2.2 Option B — a shared D1 database + Google or email sign-in

One D1 database with `user_id` in every row, sign-in with Google OpenID (without Drive) or an email link.

- **Pros:** fast selective queries, shared analytics, sign-in without Google.
- **Cons:**
  - Isolation relies on `WHERE user_id = ?` in every query: one mistake, and one user's data is visible to another.
  - D1 is one database with a single write point and a 10 GB limit.
  - We become the custodian of all users' personal data: backups, GDPR, and for Russia — Federal Law 152-FZ.
  - Breaks the "the spreadsheet is the source of truth" requirement.
- **Work:** about 20–30 days (schema, migration from Drive, email sign-in with mail, backups, export, rewriting sync).
- **Costs:** D1 is included in Workers Paid (25B row reads and 50M writes per month); sign-in emails — Resend and similar, free up to ~3k per month, then ~$20. Total $5–30.

### 2.3 Option C — SQLite in each user's DO + Google as a copy

An evolution of the current `DriveAccount`: the collection is stored in this DO's SQLite (one user — one isolated database). Sign-in with Google OpenID or email. The spreadsheet in Drive is an optional copy, updated in the background.

- **Pros:**
  - Physical isolation, as now. Syncing changes with `since` in tens of ms.
  - The Google quota is no longer in the user's path: only the background copy calls Sheets, and it can be spread out.
  - `/shared` views read SQLite, not Google. Sign-in without Google is possible.
  - DOs have point-in-time recovery for 30 days.
- **Cons:** we store data (policy, deletion, export). Two-way editing of the spreadsheet needs thought (or the spreadsheet becomes read-only). This changes an owner requirement.
- **Work:** about 12–18 days on top of A: a schema and a protocol with `since`, a background copy to Drive, email sign-in, migrating existing users without losses (the backward compatibility rule from `AGENTS.md`).
- **Costs:** $5–20 per month for 10,000 users (DO on Paid, 5 GB of SQLite storage included).

### 2.4 Recommendation

1. **Now: option A + guest** with the hardening from section 6. Guest is the main newcomer path: no Google quotas, no registration. Google sign-in is "save to the cloud and to other devices".
2. **Put storage behind a common interface in the DO right away**, and keep the `/shared` snapshot in the DO SQLite. These are the first steps toward C, useful in A too.
3. **Move to C** if any trigger fires:
   - Sheets API peaks above 60% of the quota after it is raised.
   - Sync (p95) longer than 3 s.
   - More than 10% of support requests are "I don't want to give Google access" or "I don't have Google".
   - More than ~2k users visiting every week.
4. **I do not recommend option B:** C gives the same without a shared table with a risk of leaks between users, and is closer to the current code.

---

## 3. What else the launch needs

### 3.1 Product and onboarding
- **First launch:** choose a language → "find a card by code" (demo `MEW 199`) → "take a photo of a card or a binder page" → the first card in the collection in under a minute. Show the "save to Google Drive" offer after the 10th card, not at the entrance. The basis already exists: `welcomeHtml`, `/about`, `?install=1`.
- **CSV import and export** (Collectr, Dex, TCGplayer, Pokellector formats, plain CSV). For those leaving another app this is decisive. Export is also the answer to "what if you shut down".
- **Gemini:** hide it under "Advanced recognition" with honest text (a free key, photos go to Google, unavailable from Russia).
- **A "Report a problem" button** (with the version and, with consent, recent errors) and a support channel (a Telegram chat and email).
- **Checks on real devices:** Android (cheap and mid-range), iPhone (task 4.2 is open); recognition on 30–50 real binder photos from beta testers. **No video marketing before that.**

### 3.2 Landing page, domain, brand
- The `/about` landing page already exists (RU and EN, a demo, install, FAQ, a disclaimer). Add: a 20–30 second recognition video, 3–4 screenshots, beta reviews, links to the policy and terms, Open Graph per language.
- **The name.** "Cards" cannot be found in search. We need our own name **without** "Poké", "Pokédex", "Pokémon" and a Poké Ball in the logo (owner's decision). The domain is `poke.zifter.dev` (owner's decision); `cards.zifter.dev` keeps working.
- **SEO:** `robots.txt`, `sitemap.xml`, separate `/ru/` and `/en/` with `hreflang`. Later — static set pages ("Mega Evolution card list with prices") from the catalog. This is the main source of free traffic, but also a higher risk around images and prices (owner's decision).
- **Russia:** since 2025 Russian providers have throttled sites behind Cloudflare. Before betting on Telegram and VK, check loading the app from Russian providers (mobile and home internet). If it does not load, that is a separate decision: a mirror on hosting in Russia, money and 152-FZ.

### 3.3 Legal and documents
- **Privacy policy:** exists only in English (`web/privacy.html`). Needed:
  - a Russian version;
  - who the operator is, a contact on a separate domain mailbox (Cloudflare Email Routing, free) instead of a personal Gmail;
  - what we store: email, `sub`, the token, links, trade requests with third parties' contacts — and retention periods;
  - processors: Cloudflare, Google;
  - age and children;
  - analytics (if cookie-free — say so);
  - Gemini, including that on the free tier Google may use the data to improve its services;
  - the training set (if we open it).
- **Terms of use (missing):**
  - prices are for reference, without guarantees;
  - the service is provided as is and free of charge;
  - a ban on abuse and spam in trade requests;
  - the user is responsible for the content of trade requests;
  - the right to block a link;
  - the procedure for rights infringement complaints (DMCA or similar) and a contact for them.
- **Age:** at least 13 (under GDPR some countries require 16 without parental consent); trading with contacts — only for adults or with a warning.
- **152-FZ:** if we target Russia and store Russian users' emails outside Russia, there is a localization requirement. Option A softens this (data in the user's Drive), but email and `sub` in the DO stay with us. The owner's decision; if in doubt — consult a lawyer.
- **Google OAuth:** changing the name or logo on the consent screen triggers a brand verification (domain, policy, home page on a verified domain). A security assessment is not needed for `drive.file`.

### 3.4 The Pokémon trademark and card images
- **Where images come from:** `images.pokemontcg.io` (the unofficial pokemontcg.io project), `images.scrydex.com`, `assets.tcgdex.net`, `tcgplayer-cdn.tcgplayer.com`. We **copy them into our own R2** (`pokedex-images`, ~21k files) and serve them. This is already distribution of copyrighted images of The Pokémon Company and the artists, not just a link.
- **How the rights holder behaves:** it actively shuts down fan games and merchandise, while card databases and trackers (TCGplayer, PriceCharting, Collectr, Pokellector, Limitless, pkmncards) have worked with card scans for years. The risk is real but normal for the niche. The key is not to look official and not to sell images.
- **What to do:**
  1. The disclaimer is on `/about` (`about.disclaimer`): move it to the app footer, `/shared`, the terms of use and social media descriptions.
  2. A name and icon without "Poké" and a Poké Ball. The owner decided to keep the Poké Ball (2026-12-07), the risk was explained; revisit at the public launch, especially on Product Hunt.
  3. The word "Pokémon" in text — only descriptively: "a Pokémon TCG card tracker".
  4. Do not use official logos and art in ads. In videos — our own photos of our own cards.
  5. A "For rights holders" page with an email and a promise to remove material quickly on a complaint.
  6. Do not monetize the images. If money ever appears (donations, a subscription), that raises the risk — the owner's decision.
  7. Set logos (`set-art.js`) are also third-party marks: show them as reference, not in marketing.
  8. Check the pokemontcg.io and TCGdex terms on mirroring images and publicly serving prices.

### 3.5 Analytics and monitoring
- **Traffic:** Cloudflare Web Analytics — free, without cookies or a consent banner.
- **Product events:** a small `POST /api/event` → Workers Analytics Engine (or counters in D1) without personal data: `install`, `first_card`, `scan_done` (found, accepted, corrected), `drive_connected`, `share_created`, `share_view`, `trade_sent`, `invite_click` (`?ref=share`).
- **Errors:** `window.onerror` and `unhandledrejection` → `POST /api/log` (sampled, without collection contents) → Worker logs. Sentry is not needed: our own 30-line reporter without dependencies, per the project rules.
- **Alerts:**
  - Cloudflare and Google budgets already exist (`BILLING.md`);
  - add an availability check of `/api/catalog` and `/` (a free external monitor or a Worker Cron Trigger with an email);
  - an alert on growing 5xx and `google-unavailable` and `quota` errors;
  - the status of Apps Script background jobs.

### 3.6 i18n
The interface is already in RU and EN (`web/i18n.js`, `about`). What remains:
- the policy and terms in two languages;
- the `/shared` language by the recipient's language;
- sign-in emails (in option C) in two languages;
- store and social media texts;
- a native speaker review of the English strings: a beta tester from Reddit could help.

---

## 4. Marketing on a small budget

### 4.1 Positioning
- **RU:** «Сфоткай страницу биндера — и сразу видно, что у тебя есть и сколько это стоит. Работает без интернета, бесплатно и без регистрации. Коллекция хранится в твоём Google Drive».
- **EN:** "Snap a binder page. See what you own and what it's worth — offline, free, no sign-up. Your collection lives in your own Google Drive".
- **How we differ from Collectr, Dex and TCGplayer:**
  - recognizes a whole binder page on the phone offline;
  - works offline in a shop (set code and number → price and "do I have it");
  - the data belongs to the user, no subscription;
  - a trade wishlist via a link;
  - a full Russian interface and Cardmarket prices in EUR — rare in the niche.

### 4.2 Two or three key features to show
1. **Binder page recognition** — 9 cards in a couple of seconds, in airplane mode. The main video.
2. **Trade wishlist:** you send a link → a friend marks cards → you get a request. A built-in viral mechanism: every link advertises the app (the invitation banner already exists).
3. **Offline in a shop:** enter `PBL 12` → price and "you have it". Plus checking a booster for a fake by price.

### 4.3 Channels
| Channel | How | Cost |
|---|---|---|
| Reddit: r/PokemonTCG, r/pokemoncardcollectors, r/PokemonTCGCollecting and similar | Read each subreddit's self-promotion rules. A first-person post: "I made a free offline binder scanner" + a GIF. Answer every comment, a beta link. Do not spam: 1 post per subreddit. | $0; optionally a Reddit Ads test of $50–100 |
| Telegram and VK: collector and card trading chats and groups | Agree with the admins, offer a contest (a booster or a binder for the winner). Our own channel with updates and a support chat. | $0–100 for prizes |
| TikTok, YouTube Shorts, Reels | 3–5 clips of 15–30 s: "9 cards in 2 seconds", "in a shop without internet", "booster check", "what my binder is worth". Our own hand, our own cards, no official art on the cover. | $0 (time) |
| Product Hunt | Launch after the beta, once there is a video, reviews and an EN landing page; Tuesday–Thursday. The trademark risk is higher here — by then our own name is desirable. | $0 |
| Discord: TCG and collector servers | The same post in self-promotion channels. | $0 |
| SEO | The technical minimum right away; set pages — stage 5. | $0 |
| Micro-bloggers (1–20k followers) | 2–3 reviews for a booster box or $50–150. | $100–300 |

**Budget:** a minimum of $0 (time only); I recommend $200–400 for prizes and 2–3 bloggers. Paid ads only after the funnel confirms retention.

### 4.4 What to prepare
- Demo video: 30 s — the main one, 15 s — vertical. Steady light, a real binder, airplane mode visibly on.
- 4–6 RU and EN screenshots: recognition, collection, set, trade wishlist, offline search.
- Posts for each channel (RU and EN), answers to common objections: "what about privacy?", "where do the prices come from?", "what if you shut down?" — export.
- A landing page with the video and `?ref=` tags per channel. A test collection for the demo link.
- A press kit: a 1-paragraph description, a logo, the disclaimer.

### 4.5 Metrics
- **Funnel:** visitor → opened the app → **activation** (first card added; target 40% of those who opened) → 10+ cards → returned on day 7 (target 20%) → Drive sign-in → created a link → received a trade request.
- **Virality:** `/shared` views → invitation clicks → activations (invitation coefficient).
- **Recognition quality for real users:** share accepted without edits, share corrected, time.
- **Channels:** activations and retention by `?ref=`.
- **Health:** errors per 1000 sessions, sync p95, Sheets API peak as % of the quota, costs.

---

## 5. Owner's decisions

1. ✅ **Storage** — option A, C on triggers. Do we keep "the Google Sheet is the source of truth" for public users (option A now) and agree to move to C on triggers? Moving to C changes a requirement from `AGENTS.md`.
2. **Name, domain, icon.** ✅ The domain is `poke.zifter.dev`. Open: a new name without "Poké" and the Poké Ball in the icon at the public launch.
3. ✅ **Markets:** EN, DE, FR, IT, ES, PL, EL, PT-BR, RU, in waves (section 7.6). Previously: RU, EN or both. This determines the Cloudflare availability check from Russia, 152-FZ and the channels.
4. **Email sign-in** — needed for the launch or later (it requires C or B)?
5. **Gemini:** only the user's key, or a server-side Gemini with a per-user limit paid by the owner ($20–60 per month for 10,000 users; first solve the project billing problem)?
6. **The photo training set** for public users: do not collect, or with explicit consent (off by default)?
7. ✅ **Workers Paid** — not for now, we stay on Free (section 1.5).
8. **The age limit** (13+ or 16+) and trading restrictions for minors.
9. **Monetization someday:** donations or a subscription (affects the trademark risk and the terms of use).
10. ◐ **A separate Google account or project Workspace** — the owner will probably create an address on `zifter.dev`; for now we only prepare migration instructions for Apps Script, the catalog and OAuth; a separate support mailbox.
11. **SEO set pages** with prices and images — do or not.
12. **Marketing budget** ($0 or $200–400) and who shoots the video (by the owner — they have the cards and the binder).

---

## 6. Stages

Estimates are agent work days. Every release follows the backward compatibility rules (`make test`, `test_upgrade.py`, backend first, then the PWA, a new SW cache version).

### Stage 0. Decisions — 1–2 days (owner)
Answers to questions 1–4, 7 and 10 from section 5. The other questions can be decided in parallel.

### Stage 1. Foundation and security — 8–12 days
1. ✅ The catalog from an R2 snapshot instead of direct Apps Script; Apps Script sends the snapshot after an update — 1–2 days.
2. ✅ A `/shared` snapshot in the DO SQLite (TTL 1–5 min), an edge cache, per-IP rate limiting, Turnstile on trade requests, short links only by default, deleting `share-routes` on revoke — 2–3 days.
3. ✅ Fewer Sheets calls: a `sheetId` cache, Activity in parts, no extra syncs; a quota increase request — 2 days.
4. ✅ Images from the R2 domain with the Cloudflare cache (`img.poke.zifter.dev`) and a `Referer` check on `/img/`; without Workers Paid — 1 day.
5. ✅ CSP and security headers, `robots.txt`, `sitemap`, client error reports, product events, Web Analytics, availability monitoring and alerts — 2–3 days.
6. ✅ A backup of secrets; **instructions** for moving Apps Script and OAuth to a project account on `zifter.dev` (the move itself — later, at the owner's call) — 0.5 day.
8. ✅ **The `poke.zifter.dev` domain**: the Worker and PWA route, the Google OAuth redirect URI, the canonical address of `/shared` links and invitations; `cards.zifter.dev` keeps working (both domains are served, each has its own sign-in) — 1 day + DNS and the OAuth Console by the owner.
9. ✅ **A feedback button** with the question "what language are your cards in?" and an answer count (moved from stage 2) — 1 day.
7. ✅ A load check — in production within Free, without writes (section 1.6, `make load`). Drive syncs were not run under load: they write to the user's spreadsheet — 1 day.

### Stage 2. A product for newcomers and documents — 8–10 days (partly in parallel with stage 1)
1. First-launch onboarding, a deferred Drive offer, "Advanced recognition" for Gemini — 2–3 days.
2. CSV import and export — 2–3 days.
3. A clear `sheet-layout` error with a spreadsheet repair — 0.5 day (the feedback button moved to stage 1).
4. The policy (RU and EN), terms of use, "For rights holders", the disclaimer in the footer and on `/shared`, age — 1–2 days; optionally have a lawyer check the text.
5. Name, logo, a landing page with a video, Open Graph, `/ru` and `/en` — 2 days + shooting by the owner.
6. Checks on real devices: Android (weak and mid-range), iPhone, availability from Russia — 1–2 days + the owner's devices.

### Stage 3. Closed beta — 2–3 calendar weeks
20–50 people from Telegram and Reddit. Goals:
- 30–50 real binder photos for the benchmark (`binders.json`) with consent;
- fix the top errors and improve recognition;
- collect reviews for the landing page;
- check the funnel and retention.

### Stage 4. Public launch — 2–4 calendar weeks
Week 1: Reddit and Telegram/VK + 2–3 clips. Weeks 2–3: Product Hunt, bloggers, a contest. Weekly — metrics (section 4.5) and fixes.

### Stage 5. Scale — on triggers
1. Option C (SQLite in the DO, email sign-in, Drive as a copy) — 12–18 days, when a trigger from section 2.4 fires.
2. Moving the catalog and price background jobs from Apps Script to Worker Cron Triggers — 7–10 days; removes the main dependency on the owner's account.
3. SEO set pages — 3–5 days, if the owner decides.
4. Server-side Gemini with limits — 2–3 days, if the owner decides.

**Total before the public launch:** about 16–22 agent work days (stages 1 and 2 partly in parallel) + 2–3 weeks of beta. Realistically — 5–7 calendar weeks.

---

## 7. Markets and languages

Added 2026-12-10 after the stage 0 decisions: storage — "guest + your own Google Drive", option C later on triggers. Languages named by the owner: EN, FR, IT, ES, GR, PL, RU. **Result (owner's decision 2026-12-10):** EN, DE, FR, IT, ES, PL, EL, PT-BR, RU; cards are English only for now.

**Limits of the research.** Google Trends does not return data without a browser, so there are no direct "interest by country" numbers here. Conclusions are drawn from open indirect data: which languages cards are printed in, the Cardmarket audience, community sizes, competitors.
Before launching each wave, a Trends measurement is needed, 15 minutes of work in a browser:
- the queries `pokemon card scanner`, `pokemon card value`, `pokemon karten scanner`, `scanner carte pokemon`, `scanner carte pokémon valore`, `escáner cartas pokemon`, `skaner kart pokemon`, «сканер карт покемон»;
- the "12 months" period;
- the "Interest by region" block.

The community numbers below are approximate.

### 7.1 Which languages cards are printed in and where they are sold

| Print language | Now | Where it is sold | Our catalog |
|---|---|---|---|
| English | printed | US, UK, Canada, Australia, India, Scandinavia, the Netherlands, Poland*, Greece, Eastern Europe, Southeast Asia | ✅ complete (pokemon-tcg-data + TCGdex en) |
| German | printed | Germany, Austria, Switzerland | ❌ |
| French | printed | France, Belgium, Switzerland, Quebec | ❌ |
| Italian | printed | Italy | ❌ |
| Spanish (Spain) | printed | Spain | ❌ |
| Spanish (Latin America) | since March 2025 (Journey Together) | Mexico, Chile, Peru, Argentina, etc. | ❌ |
| Portuguese (Brazil) | printed | Brazil, Portugal | ❌ |
| Polish | only the DP era (2010), no longer printed | — | ❌, and not needed: Poland uses English cards now |
| Russian | existed; official sales in Russia stopped | Russia (gray imports), CIS | ❌; mostly English and old Russian cards in circulation |
| Greek | never printed | Greece sells English cards | not needed |
| Japanese, Korean, Chinese | printed, **different sets and numbering** | Asia; Japanese cards are popular with collectors in Europe and the US | ❌, a separate catalog |

\* Polish distributors sold English cards for about ten years; a Polish print was tried in 2010.

Sources: [Bulbapedia — sets in other languages](https://bulbapedia.bulbagarden.net/wiki/List_of_Pok%C3%A9mon_Trading_Card_Game_expansions_in_other_languages), [TPCi press release on Latin American Spanish](https://press.pokemon.com/en/Globally-Popular-Pokemon-Trading-Card-Game-Available-Soon-in-Latin-Ame), [the 30th Celebration release calendar by language](https://rarecandy.com/blog/pokemon-tcg-30th-celebration-release-calendar), [Pokémon in Russia (Bulbapedia)](https://bulbapedia.bulbagarden.net/wiki/Pokemon_in_Russia), [TCG discontinued in Russia (Nintendo Soup)](https://nintendosoup.com/pokemon-tcg-discontinued-in-russia-prices-set-to-increase-in-europe/amp/), [Elite Fourum on Polish cards](https://www.elitefourum.com/t/polish-pokemon-cards-o-o/12374).

**Main conclusion: the interface language and the card language are different things.**
- Greece and Poland need an interface in their own language, while the catalog is English — **it already exists**.
- France, Italy, Spain, Germany and Brazil need both the interface and **recognition of cards in their own language**: a large share of local collectors collect the local print.

### 7.2 Demand by country (indirect data)

- **US** — the largest TCG market by search queries. Communities: r/PokemonTCG ~1.2–1.4M members, its Discord ~42k ([Hive Index](https://thehiveindex.com/communities/r-pokemontcg/), [Discord](https://discord.com/servers/r-pokemontcg-613439869607477269)). Strong competition: Collectr, Dex, TCGplayer, dozens of scanners in the App Store.
- **Germany** — the main Cardmarket market (~24% of revenue per an ECDB estimate); StockX calls it the second Pokémon resale market ([ECDB](https://ecdb.com/resources/sample-data/retailer/cardmarket), [OMR](https://omr.com/en/daily/cardmarket-trading-card-platform)).
- **France and Spain** — next by Cardmarket traffic after Germany ([Semrush](https://www.semrush.com/website/cardmarket.com/overview/)).
- **Italy** — per a TPCi report, Pokémon became number one in the toy market for the first time, with 30% growth ([Spielwarenmesse](https://www.spielwarenmesse.de/en/mag/toy-market-news/europe-exceptional-year-for-the-pokemon-company-international)).
- **Latin America** (Peru, Chile, Mexico) — leaders in overall interest in Pokémon in Google's 25th anniversary report ([ComicBook](https://comicbook.com/anime/news/pokemon-anniversary-google-trends-history-data)). Since 2025 it has its own Spanish print. **Brazil** is one of the largest markets with a Portuguese print.
- **Japan** — first by Pokémon search volume, but a closed market: the Japanese language, its own sets and its own apps. For us that is a year of work, not a wave.
- **Poland** — an active community and tournaments; cards are English, and there are almost no competitors in Polish.
- **Greece** — a small market (~10M people); cards are English, no competitors in Greek.
- **Russia** — no official sales, few apps in Russian. Risks from section 3.2: Cloudflare throttling, Gemini unavailability, 152-FZ.

**Competitors in Europe** confirm the demand for "European prices and languages" ([AlternativeTo — Cardbroker](https://alternativeto.net/software/cardbroker/about/), [Dex](https://apps.apple.com/DE/app/id1555489854), [Sfera](https://apps.apple.com/us/app/id6747587211), [PokéItem](https://apps.apple.com/app/id6764374425), [Bulpex](https://play.google.com/store/apps/details?id=com.bulpex.app)). Descriptions are taken from store pages and not verified.
- **Cardbroker:** a scanner with Cardmarket prices in EUR, EN, DE and Japanese cards, 10 free scans per month.
- **Dex:** EN and DE, search by German names.
- **Sfera:** cards in IT, ES, FR, DE, PT.
- **PokéItem:** FR, EN, IT, "100% Cardmarket".
- **Bulpex:** claims 13 languages.

Almost all are native apps with a subscription or a scan limit. **Our difference:** free, offline, a whole binder page, data in your own Drive.

### 7.3 Top countries compared with the owner's list

| Priority | Country / language | Why | In the owner's list |
|---|---|---|---|
| 1 | English-speaking countries (US, UK, CA, AU) + all "English" Europe | maximum demand, the catalog is ready, the interface is ready | EN ✅ |
| 2 | **Germany, Austria, Switzerland (DE)** | the largest Cardmarket market in Europe; EUR prices are our strong side | ✅ added |
| 3 | France, Belgium, Switzerland (FR) | the second Cardmarket market | FR ✅ |
| 4 | Italy (IT) | fast Pokémon growth | IT ✅ |
| 5 | Spain (ES) and Latin America (ES-LatAm) | one interface language for two regions; high interest in LatAm, but Cardmarket prices are not local there | ES ✅ |
| 6 | Poland (PL) | English cards, only an interface translation is needed — cheap | PL ✅ |
| 7 | Brazil, Portugal (PT-BR) | a big market with its own print; TCGplayer and Cardmarket prices are not local there (Brazil uses LigaPokemon) | ✅ added, third wave |
| 8 | Russia, CIS (RU) | the interface is ready, few competitors, but availability and legal risks | RU ✅ (already there) |
| 9 | Greece (EL) | English cards, a small market, but the translation is cheap | GR ✅ |
| — | Japan (JA) | a different catalog; not this year | ❌ — do not add |
**Conclusion on additions:**
- **DE must be added**, before IT and ES.
- **PT-BR** — in the third wave, after checking demand in Trends.
- **JA** — do not add: a separate catalog, its own sets and numbering, strong local competitors.

### 7.4 Does the catalog recognize non-English cards

**Now — partly and unpredictably; not officially supported.** What the code does:
- **The catalog** is English only: pokemon-tcg-data + TCGdex `en`. Names, sets and prices of English cards.
- **Local recognition** (`web/phash.js`): the dHash-256 is taken over the **artwork window** `ART = [0.08, 0.11, 0.92, 0.52]`, and the artwork of FR/DE/IT/ES/PT prints is the same as the English one. The number, set code and symbol in Western languages usually match the English ones.
  So a French card will most likely be found as **the English card with the same `card_id`**, which is exactly the right result for the collection.
  Weak spots:
  - the color descriptor (`web/embed.js`) takes the top 60% of the card including the name — different text shifts the distance a little;
  - the number strip (`web/numstrip.js`) compares the whole bottom strip, which has text in the print language ("Faiblesse", "Illus."), so telling reprints apart can fail;
  - on full-format cards (full art, illustration rare) the text lies over the artwork.
  This was **not measured** on non-English cards: the `tools/recog_bench.py` benchmark has only English images.
- **Gemini** (`web/net.js`, `PROMPT`) is told explicitly "Pokémon TCG cards (English)". It will read the card name in the print language ("Dracaufeu"), while `resolveItem` / `nameScore` in `web/core.js` checks the name only against English. Result: a "name does not match" error and `needsCheck`, although the set code and number are correct.
- **Name search** in the app — English names only: "Glurak" and "Dracaufeu" will not be found.
- **Prices:** Cardmarket sells different print languages at different prices (English is usually more expensive). We currently have one price per `card_id` — regardless of language; this is an acceptable approximation, but the card dialog should honestly say "English print price".

**What is needed for recognition to work for FR/DE/IT/ES/PT:**
1. **Print language in the collection.** A new optional `language` field in the Cards row. The column is appended to the end of the sheet; the old PWA does not send it — the backend keeps the value, like CARD_LATE. The `uid` includes the language so that English and French copies are different rows. Default `en`. Compatible per the backward compatibility rules: IndexedDB only adds a field, the protocol — an optional field. 2–3 days.
2. **Multilingual names.** From TCGdex (`/v2/{fr,de,it,es,pt}/cards/<id>`), add `names: {fr, de, it, es, pt}` to each card where available when building the catalog; for species — names from PokéAPI or TCGdex. Search and `nameScore` check against all names. The catalog will grow by about 1–2 MB compressed; serve names as a separate file for the chosen languages. 3–4 days (Apps Script + client + tests).
3. **The Gemini prompt:** remove "(English)", add a `language` field to the response schema, "name — as printed"; plus language markers near the number (`FR`, `DE`, etc. next to the set code, like `EN` now). 0.5 day.
4. **A benchmark on non-English images.** TCGdex has localized images: `assets.tcgdex.net/<lang>/...`. Add a `lang` type to `tools/recog_bench.py` (synthetic data from FR/DE/IT/ES/PT images of the same cards) and measure top-1 now. If the number strip or the descriptor drops, weight them less when the print language is not English, or build the strip index per language. 2–3 days + decisions based on the results.
5. **Price by language** (optional, later). Cardmarket exports give a price per product without a language breakdown; language prices exist only on the product page. First — a note "English print price"; language coefficients are a separate task once there is demand.
6. **Japanese** — out of plan: different sets and numbers; it needs a separate catalog (TCGdex `ja`) and its own index.

In total, basic support for European cards is about 8–12 agent days.

**Owner's decision (2026-12-10): not for now.** Cards stay English. Instead, the app gets a feedback button with the question "What language are your cards in?" (English, German, French, Italian, Spanish, Portuguese, Japanese, other; several allowed) and free text. Answers are counted on the server without personal data (a counter by interface language and card language).
The threshold for returning to items 1–5: a share of "not only English" answers above 25% among users of one interface language with ≥ 100 answers. Then — support for that print in the second wave.

### 7.5 i18n plan

**How it is now:**
- `web/i18n.js` — 1630 lines, two dictionaries `I18N_RU` and `I18N_EN`, **~745 keys per language, ~5,700 English words**. There is `t(key, params)` with `{name}`, plural forms via `Intl.PluralRules`, `fmtMoney` / `fmtNum` / `fmtDate` by `I18N_LOCALES`.
- The language is stored in `meta.lang`, Russian by default; a «Русский» / "English" switch in settings. `LANGS` and `LANG_NAMES` are the lists for the choice.
- `/about` (`about.html` + `about.js`) — RU and EN via `?lang=` in one HTML, without separate URLs.
- `privacy.html` — English only. The `tools/test_i18n.py` check: keys match across dictionaries.
- The sync log is written in Russian (`tIn('ru', …)`, `tFromRu`).
- The default language should be detected from `navigator.language` if the user has not chosen one (now — Russian).

**How to add languages:**
1. **Split the dictionaries into files**: `web/i18n/en.js`, `ru.js`, `de.js`, etc. A dynamic `import()` of the chosen language + English as the fallback for missing keys. Now all dictionaries are in one module; with 8 languages that is ~1 MB while only one is used. The service worker puts all files into the shell for offline (they are small) or only the chosen language. 1 day.
2. **Machine translation from English** (not from Russian — English is closer to European languages and easier for native review) via an LLM with a glossary. A glossary of TCG terms in each language's official translation: booster / Booster / booster / sobre; holo, reverse, rare; Energy / Énergie / Energia; Trainer / Dresseur / Allenatore / Entrenador; binder / classeur / raccoglitore / carpeta; wishlist. A `tools/translate_i18n.py` script translates only new and changed keys, keeps `{param}`, checks plural forms (PL — 3–4 forms, RU — 3). About 0.5 day per language with review.
3. **Native speaker review:** 1–2 hours per language on key screens (first launch, search, the card dialog, recognition, "Share", settings). Where to find reviewers: beta testers from the local community for a mention or a booster, or freelancers at ~$30–60 per language. A `review` key in the language file; until reviewed, the interface shows "beta translation".
4. **Test** `tools/test_i18n.py`: matching keys and parameters across all languages, no Russian text in non-Russian dictionaries, string length (German is 30% longer: 320 px screenshots in headless Chrome for DE and PL).
5. **Formats:** `I18N_LOCALES` = de-DE, fr-FR, it-IT, es-ES, pl-PL, el-GR, pt-BR — money, dates and separators come from `Intl` automatically.

**Landing pages and SEO per language:**
- Separate URLs instead of `?lang=`: `/en/`, `/de/`, `/fr/`, `/it/`, `/es/`, `/pl/`, `/el/`, `/ru/`. Each is static HTML built by the `tools/build_landing.py` script from one template and the `about.*` dictionary: no runtime bundler, the PWA rules are kept. `/about` redirects by `Accept-Language`.
- On each page:
  - `<html lang>`;
  - `<link rel="alternate" hreflang="…">` to all languages + `x-default` → `/en/`;
  - its own `<title>` and `description` with local queries ("Pokémon Karten Scanner kostenlos", "scanner carte Pokémon gratuit", "skaner kart Pokémon");
  - an Open Graph image with text in the language.
- `sitemap.xml` with all languages, `robots.txt`. In Search Console — verify the domain and submit the sitemap.
- The policy and terms of use in each language (machine translation + a note "the legally binding version is English").
- Later (stage 5) — set pages in each language ("Liste des cartes Flammes Fantasmagoriques avec prix"). This is the main SEO source, but it needs local set names from TCGdex, and the image and price risks from section 3.4.
- Estimate: splitting dictionaries 1 day + translating 6 languages ~3 days + landing pages and SEO 2–3 days = **~6–7 agent days** + native speaker review.

### 7.6 Launch waves

| Wave | Interface languages | Cards | Channels | When |
|---|---|---|---|---|
| **1** | EN (+ RU already there) | English | Reddit r/PokemonTCG and r/pokemoncardcollectors, TCG Discord servers, Product Hunt, TikTok and Shorts in English; RU — collector Telegram chats, only after checking availability from Russia | stages 3–4 of the main plan |
| **2** | **DE, FR, IT, ES** | English; recognition of the local print only if confirmed by feedback answers (section 7.4) | DE: r/pokemontcgDE, Pokémon Deutschland Discord servers, "Pokémon Karten Sammler" Facebook groups, Instagram and TikTok #pokemonkarten, PR through bloggers focusing on "Cardmarket-Preise in Euro". FR: r/pokemonfr, FR TCG Discord servers, "Collectionneurs cartes Pokémon" Facebook groups, the Pokébip forum. IT: r/PokemonTCGItalia, "Carte Pokémon Italia" Telegram and Facebook groups, Instagram. ES: r/PokemonTCGEspana, Discord and Telegram groups, TikTok in Spanish (also covers LatAm) | +4–6 weeks after wave 1 |
| **3** | **PL, EL, PT-BR** | English (ready); PT — by feedback answers | PL: r/Polska_wpz, "Pokemon TCG Polska" Facebook groups, Pokémon Polska Discord, local shops on TikTok. EL: Greek collector Facebook groups, Discord. PT-BR: r/pokemonbrasil, Facebook and WhatsApp groups, TikTok | +4 weeks |

Specific subreddits and groups must be checked on the spot: self-promotion rules, activity, member count. The names above are search starting points; their existence and size were not verified in this research.

For each country: 1 first-person post in the local language + 1 short clip with local cards. Agree with the moderators before posting. A `?ref=<channel>-<country>` tag.

### 7.7 Questions to the owner on markets and languages — answers 2026-12-10

1. ✅ DE — in the second wave, PT-BR — in the third.
2. ✅ Non-English cards — not for now; we collect answers to "what language are your cards in?" (section 7.4).
3. The price for a non-English card — not relevant while cards are English.
4. The budget for translation review — open.
5. The default language from the browser language — per the i18n plan (section 7.5); until decided — no change.
6. RU — the interface already exists; RU marketing — after checking Cloudflare availability from Russia.

---

## 8. Moving to a project account (instructions, not done)

Owner's decision 2026-12-10: the project address will probably be on `zifter.dev` (for example, `cards@zifter.dev` via Google Workspace or a regular Google account with that email). We are not moving yet. Below is the order for when the owner decides. The agent does everything except Google's sign-in and consent windows.

### 8.1 Backup of secrets — do it now
Worker secrets cannot be read back from Cloudflare, so the owner needs a copy in a password manager:
- `DRIVE_ENCRYPTION_KEY` — without it all signed-in users have to reconnect (data in Drive stays);
- `GOOGLE_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`;
- after the new PRs are released — `TURNSTILE_SECRET`, `ADMIN_TOKEN`;
- the Apps Script `SYNC_TOKEN` (Script Properties) — the owner's personal sync.
If there is no copy of `DRIVE_ENCRYPTION_KEY`, it cannot be recovered: on the next key change users will reconnect. Then it is better to generate and save a new key in advance, but change it only together with an announcement.

### 8.2 Email and account
1. Owner: create an email on `zifter.dev` (Cloudflare Email Routing forwards to the personal mailbox for free; for a Google account on this email, "Create account → use my current email address" works).
2. Turn on 2-step verification, add the owner's backup email and phone.

### 8.3 Catalog and Apps Script (the "Pokémon TCG Catalog" spreadsheet, background jobs)
1. Owner (personal account): Drive → the catalog spreadsheet → "Share" → add the project account as an editor → "Transfer ownership". For a Workspace account in another domain a transfer is impossible — then the agent makes a copy: `File → Make a copy` from the project account.
2. Agent: `npx @google/clasp@3.4.1 login` as the project account (the sign-in window is the owner's), a new script project bound to the catalog spreadsheet (`make create SHEET=<id>`), `make push`, `make deploy`.
3. Owner: in the script editor run any function to grant permissions (the OAuth window), enable the hourly trigger.
4. Agent: Script Properties (`CATALOG_SPREADSHEET_ID` and others) — copied from the old project; check `?catalog=1` at the new URL.
5. Agent: `SYNC_URL` in `wrangler.jsonc` → the new URL; deploy the Worker. The R2 catalog snapshot (PR #9) makes the switch invisible: if the new URL temporarily returns an error, users get the previous snapshot.
6. The owner's personal spreadsheet "My Pokemon List" and the legacy sync stay in the personal account (it is the owner's collection, not the project's).

### 8.4 The Google OAuth client (Drive sign-in)
Moving the client is the most sensitive step: users' refresh tokens are bound to the OAuth client, and a new client would require everyone to sign in again.
- **Recommendation:** do not create a new client; instead add the project account as an owner of the GCP project (`IAM → Grant access → Owner`) and change the consent screen contact to the project email. Users notice nothing.
- If a new project is needed (for example, because of billing, `BILLING.md`): the owner creates a project under the project account, enables the Drive API and Sheets API, the consent screen (External, In production, scope `drive.file` + `openid email`), a Web OAuth client with redirect URIs for `poke.zifter.dev` and `cards.zifter.dev` (the `*.workers.dev` address is closed). Agent: `wrangler secret put GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET`, deploy, an in-app announcement "reconnect Google Drive" — users' data in Drive is not lost (the file is found by `appProperties`, not by the client — to verify: with `drive.file` a new client does not see the old client's files; then an import by file link via the Picker is needed — a separate task of ~1 day).
- File the Sheets API quota increase request in the project where the client stays.

### 8.5 Cloudflare
The Cloudflare account and the `zifter.dev` domain stay with the owner. Add the project email as an account member (`Manage Account → Members`, Administrator role) — for agent access and notifications; do not touch someone else's bucket `<OTHER_BUCKET>`.

### 8.6 Checks after the move
`curl /api/catalog` and `/api/health` → 200, Google sign-in on both addresses, sync, viewing a `/shared` link, `make test`.
