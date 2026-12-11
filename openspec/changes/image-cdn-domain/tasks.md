## 1. Code

- [x] 1.1 SW: R2 domain → Worker `/img/` → source, a 10-minute pause on domain failure
- [x] 1.2 Worker: 403 on a foreign Referer
- [x] 1.3 `tools/r2-cors.json`, tests `test_sw_images.py`, `test_mirror.py`

## 2. Infrastructure (after releasing `shared-link-hardening` and moving the routes)

- [ ] 2.1 Check that `pokedex-images` has no `share-routes/` (Cron moved them)
- [ ] 2.2 `npx wrangler@4 r2 bucket domain add pokedex-images --domain img.poke.zifter.dev --zone-id <zifter.dev>`
- [ ] 2.3 `npx wrangler@4 r2 bucket cors set pokedex-images --file tools/r2-cors.json`
- [ ] 2.4 Cache Rule for `img.poke.zifter.dev`: Eligible for cache, Edge TTL from the origin header (objects are `immutable`)
- [ ] 2.5 PWA deploy (`make pwa`), check: the image comes from `img.poke.zifter.dev`, `cf-cache-status: HIT` from the second time
