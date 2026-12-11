# Proposal

## Why

Card images go through the Worker (`/img/…`): that is 70–90% of all Worker invocations. We are not enabling Workers Paid (owner's decision
2026-12-10), and the free tier gives 100k invocations per day per account — with ~1000 daily actives that is the limit.
Besides, `/img/` is an open proxy: another site can embed it as a free CDN.

## What Changes

- The public domain of the R2 bucket `pokedex-images` is `img.poke.zifter.dev` behind the Cloudflare cache. The service worker takes the image
  from there first (the request does not invoke the Worker), on 404 — through the Worker `/img/` (it pulls the image from the source into the bucket),
  then from the source. If the domain is unavailable, the SW goes straight to the Worker for 10 minutes.
- The Worker `/img/` rejects requests with a foreign site's `Referer` (403); requests without a Referer and from our own domains pass.
- `tools/r2-cors.json` — bucket CORS for our domains (the 3D binder and canvas read images with CORS).

## Capabilities

### Modified Capabilities

- `card-image-mirror` — serving the mirror from the R2 domain and protecting `/img/` from embedding.

## Impact

`web/sw.js` (v77), `worker/index.js`, `tools/r2-cors.json`; tests `tools/test_sw_images.py` (new), `tools/test_mirror.py`.
The owner (or an agent with permission): bucket domain, CORS, cache rule. Dependency: short-link routes must
move from the image bucket to the private bucket (`shared-link-hardening`) before the domain is opened.

## Compatibility

Old PWAs keep going to `/img/` (except with a foreign Referer, which our own pages never have). The catalog and protocol do not change.
