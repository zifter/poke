"""Link preview images (Open Graph, 1200×630): web/og-<code>.jpg for each language's landing page and web/og.jpg
(English, for shared.html — people with any language see the preview).

tools/.venv/bin/python tools/make_og.py   # needs Pillow and Node (the web/i18n/<code>.js dictionaries)
There is no card art in the preview (artwork rights): the card is drawn schematically.
The font is the system Arial (macOS): Latin, Cyrillic, Greek. Texts — about.h1, about.ogSub,
about.demoSource, about.demoOwned.
"""
import json
import os
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont  # noqa: I001

ROOT = Path(__file__).resolve().parent.parent
GROUND, INK, MUTED, RED, GREEN, GREEN_SOFT, LINE = '#f2f4f5', '#22272b', '#59636b', '#b72428', '#27643d', '#e3f1e8', '#dde2e5'
FONTS = Path('/System/Library/Fonts/Supplemental')
W, H = 1200, 630


def card(width: int) -> Image.Image:
    """A schematic 63:88 card without artwork: a frame, the art window, text lines."""
    h = round(width * 88 / 63)
    c = Image.new('RGBA', (width, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(c)
    d.rounded_rectangle((0, 0, width - 1, h - 1), 10, fill='#f4c542', outline='#d9a92a', width=2)
    d.rounded_rectangle((10, 10, width - 11, h - 11), 6, fill='#fbf3dc')
    d.rounded_rectangle((16, 34, width - 17, 34 + round((width - 32) * 0.72)), 4, fill='#e7d4b0')
    d.rounded_rectangle((16, 16, width // 2 + 10, 26), 3, fill='#c9b27f')
    for k, y in enumerate(range(48 + round((width - 32) * 0.72), h - 30, 14)):
        d.rounded_rectangle((16, y, width - 17 - (k % 2) * 30, y + 6), 3, fill='#e0cfa6')
    return c


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


def texts() -> dict:
    out = subprocess.run(['node', '--input-type=module'], cwd=ROOT, text=True, check=True, capture_output=True, input=r'''
import { LANGS } from './web/langs.js';
import { DICTS, loadLang } from './web/i18n.js';
for (const code of LANGS) await loadLang(code);
console.log(JSON.stringify(Object.fromEntries(LANGS.map(c => [c, Object.fromEntries(
  ['about.h1', 'about.ogSub', 'about.demoSource', 'about.demoOwned'].map(k => [k, DICTS[c][k]]))]))));
''').stdout
    return json.loads(out)


def wrap(d: ImageDraw.ImageDraw, text: str, width: int) -> tuple:
    """A title in 3 lines by width: the font shrinks until it fits."""
    for size in range(54, 30, -2):
        f = font('Arial Bold.ttf', size)
        lines, line = [], ''
        for word in text.split():
            test = f'{line} {word}'.strip()
            if d.textlength(test, font=f) <= width or not line:
                line = test
            else:
                lines.append(line)
                line = word
        lines.append(line)
        if len(lines) <= 3 and all(d.textlength(x, font=f) <= width for x in lines):
            return f, lines, size
    return f, lines, size


def fit(d: ImageDraw.ImageDraw, text: str, name: str, size: int, width: int) -> ImageFont.FreeTypeFont:
    while size > 12 and d.textlength(text, font=font(name, size)) > width:
        size -= 1
    return font(name, size)


def draw(t: dict) -> Image.Image:
    img = Image.new('RGB', (W, H), GROUND)
    d = ImageDraw.Draw(img)
    # Text on the left.
    d.rounded_rectangle((72, 84, 132, 144), 14, fill=RED)
    d.ellipse((84, 96, 120, 132), outline='white', width=4)
    d.pieslice((84, 96, 120, 132), 180, 360, fill='white')
    d.rectangle((83, 112, 121, 116), fill=RED)
    d.ellipse((96, 108, 108, 120), fill=RED)
    d.ellipse((99, 111, 105, 117), fill='white')
    d.text((148, 88), 'Poke Collection', font=font('Arial Bold.ttf', 46), fill=INK)
    big, lines, size = wrap(d, t['about.h1'], 570)
    for i, line in enumerate(lines):
        d.text((72, 205 + i * round(size * 1.22)), line, font=big, fill=INK)
    d.text((72, 430), t['about.ogSub'], font=fit(d, t['about.ogSub'], 'Arial.ttf', 28, 570), fill=MUTED)
    d.rounded_rectangle((72, 492, 392, 552), 12, fill=RED)
    d.text((232, 522), 'poke.zifter.dev', font=font('Arial Bold.ttf', 28), fill='white', anchor='mm')
    # On the right — the product itself: the search "MEW 199" → a card, a price, ownership (as on the "About" page).
    px, py, pw, ph = 690, 120, 440, 390
    shadow = Image.new('RGBA', (pw + 60, ph + 60), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((30, 36, pw + 30, ph + 36), 22, fill=(34, 39, 43, 60))
    img.paste((34, 39, 43), (px - 30, py - 30), shadow.filter(ImageFilter.GaussianBlur(16)).getchannel('A'))
    d.rounded_rectangle((px, py, px + pw, py + ph), 22, fill='white', outline=LINE, width=2)
    d.rounded_rectangle((px + 24, py + 24, px + pw - 24, py + 84), 12, outline=LINE, width=2)
    d.text((px + 44, py + 54), 'MEW 199', font=font('Arial Bold.ttf', 28), fill=INK, anchor='lm')
    cw = 150
    c = card(cw)
    img.paste(c, (px + 24, py + 108), c)
    tx = px + 24 + cw + 22
    d.text((tx, py + 120), 'Charizard ex', font=font('Arial Bold.ttf', 30), fill=INK)
    d.text((tx, py + 160), '151 · MEW 199', font=font('Arial.ttf', 22), fill=MUTED)
    d.text((tx, py + 214), '≈ €314', font=font('Arial Bold.ttf', 44), fill=INK)
    room = px + pw - 24 - tx
    d.text((tx, py + 266), t['about.demoSource'], font=fit(d, t['about.demoSource'], 'Arial.ttf', 20, room), fill=MUTED)
    owned = fit(d, t['about.demoOwned'], 'Arial Unicode.ttf', 19, room - 24)
    ow = d.textlength(t['about.demoOwned'], font=owned) + 24
    d.rounded_rectangle((tx, py + 306, tx + ow, py + 346), 20, fill=GREEN_SOFT)
    d.text((tx + ow / 2, py + 326), t['about.demoOwned'], font=owned, fill=GREEN, anchor='mm')
    return img


def main() -> None:
    all_texts = texts()
    for code, t in all_texts.items():
        names = [f'og-{code}.jpg'] + (['og.jpg'] if code == 'en' else [])
        img = draw(t)
        for name in names:
            out = ROOT / 'web' / name
            img.save(out, quality=86, optimize=True, progressive=True)
            print(f'{out.relative_to(ROOT)}: {os.path.getsize(out) // 1024} KB')


if __name__ == '__main__':
    main()
