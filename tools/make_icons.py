"""Draws the Pokédex mark on a red background; the whole mark is inside the maskable safe zone.

python3 -I tools/make_icons.py   # needs Pillow
"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / 'web'
RED, WHITE = '#b72428', '#ffffff'


def icon(size: int) -> Image.Image:
    s = size * 4
    img = Image.new('RGB', (s, s), RED)
    d = ImageDraw.Draw(img)
    # A radius of .32 is smaller than the guaranteed .40 safe-zone radius.
    box = (s * .18, s * .18, s * .82, s * .82)
    d.ellipse(box, outline=WHITE, width=round(s * .045))
    d.pieslice(box, 0, 180, fill=WHITE)
    d.rectangle((s * .17, s * .475, s * .83, s * .525), fill=RED)
    d.ellipse((s * .385, s * .385, s * .615, s * .615), fill=RED)
    d.ellipse((s * .435, s * .435, s * .565, s * .565), fill=WHITE)
    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    for size in (180, 192, 512):
        icon(size).save(OUT / f'icon-{size}.png', optimize=True)
    print('Updated the 180, 192, 512px icons; the maskable safe zone is kept.')


if __name__ == '__main__':
    main()
