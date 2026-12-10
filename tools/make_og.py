"""Картинка превью ссылок (Open Graph, 1200×630) для about.html и shared.html → web/og.jpg.

tools/.venv/bin/python tools/make_og.py   # нужен Pillow
Арта карт в превью нет (права на иллюстрации): карта нарисована схематично.
Шрифт — системный Arial (macOS). Текст по-английски: превью видят люди с любым языком.
"""
import os
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont  # noqa: I001

ROOT = Path(__file__).resolve().parent.parent
GROUND, INK, MUTED, RED, GREEN, GREEN_SOFT, LINE = '#f2f4f5', '#22272b', '#59636b', '#b72428', '#27643d', '#e3f1e8', '#dde2e5'
FONTS = Path('/System/Library/Fonts/Supplemental')
W, H = 1200, 630


def card(width: int) -> Image.Image:
    """Схематичная карта 63:88 без иллюстрации: рамка, окно арта, строки текста."""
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


def main() -> None:
    img = Image.new('RGB', (W, H), GROUND)
    d = ImageDraw.Draw(img)
    # Текст слева.
    d.rounded_rectangle((72, 84, 132, 144), 14, fill=RED)
    d.ellipse((84, 96, 120, 132), outline='white', width=4)
    d.pieslice((84, 96, 120, 132), 180, 360, fill='white')
    d.rectangle((83, 112, 121, 116), fill=RED)
    d.ellipse((96, 108, 108, 120), fill=RED)
    d.ellipse((99, 111, 105, 117), fill='white')
    d.text((148, 88), 'Cards', font=font('Arial Bold.ttf', 46), fill=INK)
    big = font('Arial Bold.ttf', 54)
    for i, line in enumerate(['Your Pokémon cards', 'and prices, always', 'with you — offline']):
        d.text((72, 205 + i * 66), line, font=big, fill=INK)
    d.text((72, 430), 'Free · No sign-up · Sets and living dex', font=font('Arial.ttf', 28), fill=MUTED)
    d.rounded_rectangle((72, 492, 392, 552), 12, fill=RED)
    d.text((232, 522), 'poke.zifter.dev', font=font('Arial Bold.ttf', 28), fill='white', anchor='mm')
    # Справа — сам продукт: поиск «MEW 199» → карта, цена, наличие (как на странице «О приложении»).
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
    d.text((tx, py + 266), 'Cardmarket trend', font=font('Arial.ttf', 20), fill=MUTED)
    d.rounded_rectangle((tx, py + 306, tx + 150, py + 346), 20, fill=GREEN_SOFT)
    d.text((tx + 75, py + 326), '✓ you have it', font=font('Arial Unicode.ttf', 19), fill=GREEN, anchor='mm')
    out = ROOT / 'web/og.jpg'
    img.save(out, quality=86, optimize=True, progressive=True)
    print(f'{out.relative_to(ROOT)}: {os.path.getsize(out) // 1024} КБ')


if __name__ == '__main__':
    main()
