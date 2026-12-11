## 1. Guest mode

- [x] 1.1 Add catalog reading and caching on Cloudflare.
- [x] 1.2 Wire up guest loading, offline mode and the local-storage indicator.

## 2. Verification and release

- [x] 2.1 Check a new browser, offline, a refresh failure and the upgrade of an installed PWA with a token. Run `make test`.
- [x] 2.2 Publish the backend, then the Worker/PWA with a new cache version. Check loading without a token and compatibility of the working API.

Apps Script deploy @28, PWA v55. The Cloudflare route without a token returned 21,013 cards and 181 sets. A POST to the public route returned 405; the token for the personal pull is still checked. In the browser, the guest search `MEW 25` showed Pikachu with a price.
