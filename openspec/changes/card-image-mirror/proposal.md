## Why

Card images come from third-party servers (images.pokemontcg.io, images.scrydex.com, assets.tcgdex.net).
Some are already gone (52 old cards answer 404), MEP promos have no images in TCGdex, and images.pokemontcg.io
sends CORS only for requests with an Origin, which is why the 3D binder did not draw cards. The owner wants guaranteed
availability and independence: our own copies of all images in our own bucket (owner's decision 2026-11-25).

## What Changes

- Cloudflare R2 bucket `pokedex-images` (free tier); the key is the source image URL without the scheme.
- The site Worker (`worker/index.js`) serves `/img/<host>/<path>` from the bucket; on a miss it downloads
  from an allowed source, filters out the scrydex card-back placeholder, stores and serves it.
- The service worker first takes the image from the mirror (same site origin — no CORS), then from the source.
- `make images` (`tools/mirror_images.py`) downloads and uploads what is missing; dead source images
  are replaced with the same card from scrydex under the original key.
- The backend fills in images for promos that have none in TCGdex (`fillPromoImages_`, scrydex by card_id).

## Non-goals

- Large images (hires) are not uploaded in advance: they get into the mirror on first view.
- Switching the catalog to mirror URLs.

## Compatibility

- The sheet, protocol and IndexedDB do not change: the catalog keeps the source URLs.
- The old PWA keeps taking images from the sources; the new one without the mirror (no network to the site, no key)
  also takes them from the source. Deploy: backend, then PWA (worker and static files with one `make pwa`).
