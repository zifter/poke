# Brand and social assets

Images for profiles outside the app (Reddit and other social networks). This folder is not part of the PWA:
it is outside `web/`, so it is not deployed, not served and not cached by the service worker.

| File | Size | Use |
|---|---|---|
| `icon-256.png` | 256×256, RGB PNG | Reddit avatar (and other social profiles that want a square 256×256 icon); the README header icon |
| `social-preview.jpg` | 1280×640, JPEG, ~80 KB | GitHub social preview: uploaded by hand in the repository Settings → General → Social preview (GitHub has no API for it) |

## How it is produced

The app icon has no vector source; the master is `web/icon-512.png` (the PWA icon).
`icon-256.png` is a straight downscale of it, regenerate it after the app icon changes:

```sh
# macOS
sips -z 256 256 web/icon-512.png --out brand/icon-256.png
# anywhere with Pillow (e.g. tools/.venv)
python3 -c "from PIL import Image; Image.open('web/icon-512.png').resize((256, 256), Image.LANCZOS).save('brand/icon-256.png', optimize=True)"
```

`social-preview.jpg` is composed in the layout of `web/og-en.jpg` (`tools/make_og.py`): the app icon, the name, the README
pitch and the address on the left, and on the right a phone with a frame of the app (the offline `MEW 199` search on the
guest test collection, from the v133 launch clips; the recorded status bar is cropped off). After changing it, upload it
again in the repository settings.

Add new social sizes here the same way and list them in the table above.
