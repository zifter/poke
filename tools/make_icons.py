"""Рисует знак Pokédex на красном фоне; весь знак внутри maskable safe zone.

python3 -I tools/make_icons.py   # нужен Pillow
"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / 'web'
RED, WHITE = '#b72428', '#ffffff'


def icon(size: int) -> Image.Image:
    s = size * 4
    img = Image.new('RGB', (s, s), RED)
    d = ImageDraw.Draw(img)
    # Радиус .32 меньше гарантированного safe-zone радиуса .40.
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
    print('Обновлены иконки 180, 192, 512px; maskable safe zone сохранена.')


if __name__ == '__main__':
    main()
