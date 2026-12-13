# Brand and social assets

Images for profiles outside the app (Reddit and other social networks). This folder is not part of the PWA:
it is outside `web/`, so it is not deployed, not served and not cached by the service worker.

| File | Size | Use |
|---|---|---|
| `icon-256.png` | 256×256, RGB PNG | Reddit avatar (and other social profiles that want a square 256×256 icon) |

## How it is produced

The app icon has no vector source; the master is `web/icon-512.png` (the PWA icon).
`icon-256.png` is a straight downscale of it, regenerate it after the app icon changes:

```sh
# macOS
sips -z 256 256 web/icon-512.png --out brand/icon-256.png
# anywhere with Pillow (e.g. tools/.venv)
python3 -c "from PIL import Image; Image.open('web/icon-512.png').resize((256, 256), Image.LANCZOS).save('brand/icon-256.png', optimize=True)"
```

Add new social sizes here the same way and list them in the table above.
