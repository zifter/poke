"""Рисует иконки PWA (web/icon-180/192/512.png): карта с отметкой на светлом фоне.

    python3 -I tools/make_icons.py   # нужен Pillow
"""
import pathlib

from PIL import Image, ImageDraw

OUT = pathlib.Path(__file__).resolve().parent.parent / "web"
BG, CARD, EDGE, ACCENT, INK = "#f6f4ef", "#ffffff", "#d9d4c7", "#d2372c", "#1d1d1b"


def icon(size: int) -> Image.Image:
    s = size * 4  # рисуем крупно и уменьшаем — гладкие края
    img = Image.new("RGB", (s, s), BG)
    d = ImageDraw.Draw(img)
    cw, ch = s * 0.50, s * 0.70
    x0, y0 = (s - cw) / 2, (s - ch) / 2
    # задняя карта
    d.rounded_rectangle([x0 + s * 0.07, y0 - s * 0.04, x0 + cw + s * 0.07, y0 + ch - s * 0.04],
                        radius=s * 0.05, fill="#ece8de", outline=EDGE, width=int(s * 0.012))
    # передняя карта
    d.rounded_rectangle([x0 - s * 0.03, y0 + s * 0.02, x0 + cw - s * 0.03, y0 + ch + s * 0.02],
                        radius=s * 0.05, fill=CARD, outline=EDGE, width=int(s * 0.012))
    # окно арта
    ax0, ay0 = x0 + s * 0.02, y0 + s * 0.08
    d.rounded_rectangle([ax0, ay0, ax0 + cw - s * 0.10, ay0 + ch * 0.42], radius=s * 0.02, fill=ACCENT)
    # строки текста
    for i in range(2):
        yy = ay0 + ch * 0.52 + i * s * 0.06
        d.rounded_rectangle([ax0, yy, ax0 + (cw - s * 0.10) * (0.9 - i * 0.3), yy + s * 0.025],
                            radius=s * 0.012, fill="#d9d4c7")
    # отметка «есть»
    r = s * 0.13
    cx, cy = x0 + cw - s * 0.05, y0 + ch - s * 0.04
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill="#2f7d4f")
    w = int(s * 0.03)
    d.line([(cx - r * 0.45, cy), (cx - r * 0.1, cy + r * 0.38), (cx + r * 0.5, cy - r * 0.35)],
           fill="#ffffff", width=w, joint="curve")
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    for size in (180, 192, 512):
        icon(size).save(OUT / f"icon-{size}.png", optimize=True)
    print("icons:", ", ".join(f"icon-{s}.png" for s in (180, 192, 512)))


if __name__ == "__main__":
    main()
