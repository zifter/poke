## 1. Mirror

- [x] 1.1 R2 bucket `pokedex-images`, `worker/index.js`, bindings in `wrangler.jsonc`; test `tools/test_mirror.py`
- [x] 1.2 `tools/mirror_images.py` (`make images`): catalog list, promos without images, replacing dead images from scrydex
- [x] 1.3 First upload of all images

## 2. App and backend

- [x] 2.1 Service worker: mirror first, then source; checked in Chrome via `wrangler dev`
- [x] 2.2 `fillPromoImages_` (number without leading zeros), test `tools/test_promo_images.py`
- [ ] 2.3 Deploy PWA v32 and check on Android: MEP 079, Blastoise PGO 17 in the 3D binder
