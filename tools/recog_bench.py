"""Бенчмарк локального распознавания карт по фото (web/detect.js + web/phash.js — то, что работает на телефоне).

Одна команда:
  tools/.venv/bin/python tools/recog_bench.py                 — собрать тестовый набор (если его нет) и прогнать
  tools/.venv/bin/python tools/recog_bench.py --save baseline — то же и записать сводку в tools/recog_bench/<имя>.json
  ... --compare baseline                                      — разница с сохранённой сводкой
  ... --only real|synthetic, --types glare,blur, --limit N    — часть набора

Набор (кэш ~/.cache/pokemon-collection/recog-bench, в git не кладётся):
  * real — фото владельца из обучающего набора R2 (tools/pull_photos.py) с разметкой после «Добавить»;
    подписи и рамки — tools/recog_bench/real.json. Только для проверки, в обучение не идут.
  * synthetic — фото, собранные из картинок каталога. Карты берутся только из тестового сплита
    (см. split_of): каталог разбит на группы одинаковых иллюстраций (перепечатки) и группы целиком
    уходят в train или test, поэтому обучение на train не видит иллюстраций тестовых карт.
    Типы искажений: clean, rotation, perspective, glare, blur, background, occlusion, sleeve, toploader,
    lowlight, jpeg, handheld (как реальные фото: рука, рукав, блик, иногда фольга), binder (страница 3×3),
    holo (реверс-холо или холо-иллюстрация — в каталоге обычная версия), reprint (карты, у которых есть перепечатка
    с той же иллюстрацией; фото из картинки высокого разрешения, а не из мелкой картинки индекса — номер читается честнее).

Метрики: найдено детектором, top-1/top-5 по id, «верная иллюстрация» (перепечатка с той же картинкой),
верный сет / номер у top-1, уверенные ответы и их точность, время на фото и на карту, разбивка по типам,
отдельно «потолок сверки» — хэш по точным углам (отделяет ошибки детектора от ошибок сверки), худшие ошибки.

Страницы (несколько карт на одном фото): синтетический binder и реальные фото биндеров владельца (binder-real,
разметка tools/recog_bench/binders.json, фото — в ~/.cache/pokemon-collection/recog-bench/binders/ или ключ R2).
Для них отдельная таблица: найдено детектором (recall), верно распознано среди всех карт на фото, ложные срабатывания
(рамка, которую телефон показал бы картой, но на этом месте карты нет, или вторая рамка на ту же карту) и время на страницу.
Как добавить свои снимки — tools/recog_bench/README.md; черновик разметки: --draft-binders.
"""
from pathlib import Path
import argparse, hashlib, io, json, math, os, random, subprocess, sys, tempfile, time

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
BENCH = ROOT / 'tools/recog_bench'
CACHE = Path(os.environ.get('RECOG_BENCH_CACHE', Path.home() / '.cache/pokemon-collection/recog-bench'))
PHOTOS = Path.home() / '.cache/pokemon-collection/photos'
sys.path.insert(0, str(ROOT / 'tools'))

VERSION = 4          # поднять при изменении генератора — набор пересоберётся
# Новые типы — только в конец списка: фото прежних типов при этом не меняются (карты выбираются по порядку).
TYPES = ['clean', 'rotation', 'perspective', 'glare', 'blur', 'background', 'occlusion', 'sleeve', 'toploader',
         'lowlight', 'jpeg', 'handheld', 'binder', 'holo', 'reprint']
PER_TYPE = 100       # одиночных фото на тип; binder — PER_TYPE // 4 страниц по 9 карт
TEST_SHARE = 0.2     # доля групп иллюстраций в тестовом сплите (h < 0.2)
VAL_SHARE = 0.1      # следующая доля — валидация для подбора весов (0.2 ≤ h < 0.3), остальное — train
GROUP_D = 12         # иллюстрации ближе этого (бит из 256) считаются одной группой (перепечатки)
PAGE_TYPES = ['binder', 'binder-real']   # фото с несколькими картами — отдельная таблица страниц
REAL_TYPES = ['real', 'binder-real']     # реальные фото владельца (не синтетика)
BINDER_DIR = CACHE / 'binders'           # сюда владелец кладёт свои фото страниц биндера (в git не попадают)


# ---------------- Сплит ----------------

def load_index(path=WEB / 'phash.json'):
    import base64
    import numpy as np
    j = json.loads(Path(path).read_text())
    return j['ids'], np.frombuffer(base64.b64decode(j['h']), dtype=np.uint64).reshape(-1, 4)


def art_groups(ids, words):
    """Union-find по близости хэшей иллюстраций: перепечатки одной картинки — одна группа."""
    import numpy as np
    n = len(ids)
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for i in range(n - 1):
        d = np.bitwise_count(words[i + 1:] ^ words[i]).sum(1)
        for j in np.nonzero(d <= GROUP_D)[0]:
            a, b = find(i), find(i + 1 + int(j))
            if a != b:
                parent[a] = b
    return [find(i) for i in range(n)]


def split_of(ids=None, words=None):
    """{card_id: 'train'|'val'|'test'}; кэшируется рядом с набором (зависит только от phash.json)."""
    f = CACHE / 'split.json'
    if ids is None:
        ids, words = load_index()
    key = hashlib.sha1(('\n'.join(ids)).encode()).hexdigest()
    if f.exists():
        j = json.loads(f.read_text())
        if j.get('key') == key and j.get('v') == 2:
            return j['split']
    groups = art_groups(ids, words)
    members = {}
    for cid, g in zip(ids, groups):
        members.setdefault(g, []).append(cid)
    split = {}
    for ms in members.values():
        name = min(ms)  # устойчиво к порядку индекса
        h = int(hashlib.sha1(name.encode()).hexdigest()[:8], 16) / 0xffffffff
        side = 'test' if h < TEST_SHARE else 'val' if h < TEST_SHARE + VAL_SHARE else 'train'
        for cid in ms:
            split[cid] = side
    CACHE.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps({'key': key, 'v': 2, 'split': split}))
    return split


def card_files():
    import build_phash as bp
    out = {}
    for cid, url in bp.card_list():
        p = bp.cache_path(url)
        if p.exists() and p.stat().st_size:
            out[cid] = p
    return out


# ---------------- Генератор ----------------

def load_card(path, w, h):
    from PIL import Image
    with Image.open(path) as im:
        im.load()
        rgba = im.convert('RGBA')
    bg = Image.new('RGB', rgba.size, (255, 255, 255))
    bg.paste(rgba, mask=rgba.split()[3])
    return bg.resize((w, h), Image.LANCZOS)


def solve_h(fr, to):
    import numpy as np
    A, B = [], []
    for (x, y), (u, v) in zip(fr, to):
        A += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        B += [u, v]
    return list(np.linalg.solve(np.array(A, float), np.array(B, float)))


def apply_h(m, p):
    x, y = p
    z = m[6] * x + m[7] * y + 1
    return [(m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z]


def background(rng, W, H, kind, others):
    """Фон: однотонный с шумом, «дерево», ткань/ковёр, пёстрый (куски других карт — ложные края)."""
    import numpy as np
    from PIL import Image, ImageFilter
    nr = np.random.default_rng(rng.randint(0, 1 << 30))
    if kind == 'busy' and others:
        bg = Image.new('RGB', (W, H), tuple(rng.randint(30, 200) for _ in range(3)))
        for p in others:
            w = rng.randint(250, 520)
            c = load_card(p, w, round(w * 88 / 63)).rotate(rng.uniform(0, 360), expand=True, fillcolor=None)
            m = Image.new('L', c.size, 0)
            m.paste(255, (0, 0, c.width, c.height))
            bg.paste(c, (rng.randint(-200, W - 100), rng.randint(-200, H - 100)))
        return bg.filter(ImageFilter.GaussianBlur(rng.uniform(0, 2.5)))
    base = np.array([rng.randint(20, 230) for _ in range(3)], np.float32)
    if kind == 'wood':
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        a = rng.uniform(0, math.pi)
        t = xx * math.cos(a) + yy * math.sin(a)
        grain = np.sin(t * rng.uniform(0.02, 0.06) + 3 * np.sin(t * 0.004)) * 18 + nr.normal(0, 6, (H, W))
        base = np.array([rng.randint(90, 170), rng.randint(60, 110), rng.randint(30, 70)], np.float32)
        arr = base + grain[..., None]
    elif kind == 'cloth':
        n = nr.normal(0, 30, (H // 4, W // 4)).astype(np.float32)
        tex = np.asarray(Image.fromarray(n).resize((W, H), Image.BILINEAR))
        arr = base + tex[..., None] + nr.normal(0, 12, (H, W, 1))
    else:
        arr = base + nr.normal(0, rng.uniform(3, 12), (H, W, 1))
    return Image.fromarray(np.clip(arr, 0, 255).astype('uint8'))


def foil(card, rng, reverse=True, strength=None):
    """Фольга: reverse — реверс-холо (блестит вся карта, кроме окна иллюстрации), иначе холо-иллюстрация.
    Радужные полосы, искры и засветка поверх карты; в каталоге — обычная версия без фольги."""
    import numpy as np
    from PIL import Image
    w, h = card.size
    arr = np.asarray(card, dtype=np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    ang, f = rng.uniform(0, math.pi), rng.uniform(1.5, 6) / w
    ph = (xx * math.cos(ang) + yy * math.sin(ang)) * f * 2 * math.pi + rng.uniform(0, 6.3)
    rainbow = np.stack([np.sin(ph), np.sin(ph + 2.1), np.sin(ph + 4.2)], -1)
    nr = np.random.default_rng(rng.randint(0, 1 << 30))
    sparkle = (nr.random((h, w)) > 0.985).astype(np.float32)[..., None] * rng.uniform(80, 200)
    sheen = np.exp(-(((xx - rng.uniform(0, w)) / (w * rng.uniform(0.3, 0.8))) ** 2))[..., None]
    k = strength if strength is not None else rng.uniform(0.25, 0.6)
    layer = arr + k * (rainbow * 70 + sheen * 120) + sparkle
    ax0, ay0, ax1, ay1 = 0.08 * w, 0.11 * h, 0.92 * w, 0.52 * h   # окно иллюстрации, как ART в phash.js
    inside = ((xx >= ax0) & (xx < ax1) & (yy >= ay0) & (yy < ay1)).astype(np.float32)[..., None]
    m = (1 - inside) if reverse else inside
    return Image.fromarray(np.clip(arr * (1 - m) + layer * m, 0, 255).astype('uint8'))


def sleeve(card, rng, thick):
    """Рукав или топлоадер: прозрачная кайма вокруг карты и белёсая дымка поверх. thick — доля ширины."""
    from PIL import Image, ImageDraw
    w, h = card.size
    pad = max(2, round(w * thick))
    out = Image.new('RGBA', (w + 2 * pad, h + 2 * pad), (235, 238, 242, rng.randint(40, 110)))
    out.paste(card, (pad, pad))
    haze = Image.new('RGBA', out.size, (255, 255, 255, rng.randint(10, 45)))
    out = Image.alpha_composite(out, haze)
    d = ImageDraw.Draw(out)
    if thick > 0.05:  # топлоадер: светлые грани
        for k in range(3):
            d.rectangle([k, k, out.width - 1 - k, out.height - 1 - k], outline=(250, 250, 250, 160 - 40 * k))
    return out, pad


def render(rng, files, kind, others):
    """Одиночная карта на фото 1200×1600 с искажением kind. Возвращает (PIL RGB, truth)."""
    import numpy as np
    from PIL import Image, ImageDraw, ImageEnhance, ImageFilter
    W, H = 1200, 1600
    hard = lambda t: kind == t or (kind == 'handheld' and t in ('sleeve', 'occlusion', 'glare', 'background'))  # noqa: E731
    bgk = rng.choice(['busy', 'wood', 'cloth']) if hard('background') else rng.choice(['plain', 'plain', 'wood', 'cloth'])
    scene = background(rng, W, H, bgk, others if bgk == 'busy' else [])
    cid, path = files[0]
    k = rng.uniform(0.55, 0.85) if kind != 'jpeg' else rng.uniform(0.35, 0.55)
    ch = round(H * k * (0.85 if hard('perspective') else 1))
    cw = round(ch * 63 / 88)
    card = load_card(path, cw, ch)
    if kind == 'holo' or (kind == 'handheld' and rng.random() < 0.4):
        card = foil(card, rng, reverse=rng.random() < 0.7)
    pad = 0
    if hard('sleeve') or kind == 'toploader':
        layer, pad = sleeve(card, rng, rng.uniform(0.07, 0.11) if kind == 'toploader' else rng.uniform(0.012, 0.03))
    else:
        layer = card.convert('RGBA')
    # Геометрия: поворот, перспектива (смещения углов), положение.
    rot = rng.uniform(-25, 25) if hard('rotation') else rng.uniform(-12, 12) if kind == 'handheld' else rng.uniform(-4, 4)
    persp = rng.uniform(0.08, 0.16) if hard('perspective') else rng.uniform(0.0, 0.04)
    lw, lh = layer.size
    cx, cy = W / 2 + rng.uniform(-0.12, 0.12) * W, H / 2 + rng.uniform(-0.1, 0.1) * H
    a = math.radians(rot)
    src = [(0, 0), (lw, 0), (lw, lh), (0, lh)]
    tilt = rng.choice([(1, 0), (0, 1)])  # наклон «на себя» по одной оси, как у телефона над столом
    dst = []
    for i, (x, y) in enumerate(src):
        X, Y = x - lw / 2, y - lh / 2
        if persp:  # сужение одной стороны + шум углов
            sgn = -1 if (y == 0 if tilt[1] else x == 0) else 1
            if tilt[1]:
                X *= 1 - persp * (0.5 - 0.5 * sgn) * 1.2
            else:
                Y *= 1 - persp * (0.5 - 0.5 * sgn) * 1.2
            X += rng.uniform(-persp, persp) * lw * 0.3
            Y += rng.uniform(-persp, persp) * lh * 0.3
        X, Y = X * math.cos(a) - Y * math.sin(a), X * math.sin(a) + Y * math.cos(a)
        dst.append((cx + X, cy + Y))
    fwd, back = solve_h(src, dst), solve_h(dst, src)
    warped = layer.transform((W, H), Image.PERSPECTIVE, back, Image.BICUBIC)
    shadow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([tuple(p) for p in dst], fill=(0, 0, 0, 90))
    shadow = shadow.filter(ImageFilter.GaussianBlur(12))
    scene = scene.convert('RGBA')
    scene.alpha_composite(shadow, (8, 10))
    scene.alpha_composite(warped)
    quad = [apply_h(fwd, (pad + x, pad + y)) for x, y in [(0, 0), (cw, 0), (cw, ch), (0, ch)]]
    d = ImageDraw.Draw(scene)
    if hard('occlusion'):  # палец у края или угол другой карты
        if kind == 'handheld' or rng.random() < 0.6:
            e = rng.randrange(4)
            p, q = quad[e], quad[(e + 1) % 4]
            t = rng.uniform(0.2, 0.8)
            fx, fy = p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t
            r = cw * rng.uniform(0.09, 0.15) * (1.3 if kind == 'occlusion' else 1)
            skin = (rng.randint(170, 235), rng.randint(120, 175), rng.randint(95, 140), 255)
            # Подушечка пальца заходит на карту на 0.3–0.8 радиуса, остальное — снаружи.
            mx, my = sum(v[0] for v in quad) / 4, sum(v[1] for v in quad) / 4
            nx, ny = mx - fx, my - fy
            nl = math.hypot(nx, ny) or 1
            inset = r * rng.uniform(0.3, 0.8)
            ox, oy = -nx / nl * (r * 1.6 - inset), -ny / nl * (r * 1.6 - inset)
            finger = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            ImageDraw.Draw(finger).ellipse([fx - r * 1.6 + ox, fy - r * 1.6 + oy, fx + r * 1.6 + ox, fy + r * 1.6 + oy], fill=skin)
            scene.alpha_composite(finger.filter(ImageFilter.GaussianBlur(3)))
        else:
            o = load_card(others[0], round(cw * 0.9), round(ch * 0.9)) if others else Image.new('RGB', (cw, ch), (200, 60, 60))
            o = o.rotate(rng.uniform(-40, 40), expand=True).convert('RGBA')
            corner = quad[rng.randrange(4)]
            scene.alpha_composite(o, (int(corner[0] - o.width * rng.uniform(0.75, 0.9)) if corner[0] < W / 2 else int(corner[0] - o.width * rng.uniform(0.1, 0.25)),
                                      int(corner[1] - o.height * rng.uniform(0.75, 0.9)) if corner[1] < H / 2 else int(corner[1] - o.height * rng.uniform(0.1, 0.25))))
    del d
    arr = np.asarray(scene.convert('RGB'), dtype=np.float32)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    nr = np.random.default_rng(rng.randint(0, 1 << 30))
    if hard('glare') or kind == 'toploader':  # блик (эллипс) и радужные полосы холо
        for _ in range(rng.randint(1, 2)):
            gx, gy = rng.uniform(quad[0][0], quad[2][0]), rng.uniform(quad[0][1], quad[2][1])
            rx, ry = rng.uniform(60, 240), rng.uniform(40, 200)
            alpha = (np.exp(-(((xx - gx) / rx) ** 2 + ((yy - gy) / ry) ** 2)) * rng.uniform(0.5, 0.95))[..., None]
            arr = arr * (1 - alpha) + 255 * alpha
        if rng.random() < 0.6:
            ang, f = rng.uniform(0, math.pi), rng.uniform(0.004, 0.012)
            ph = (xx * math.cos(ang) + yy * math.sin(ang)) * f * 2 * math.pi
            rainbow = np.stack([np.sin(ph), np.sin(ph + 2.1), np.sin(ph + 4.2)], -1) * rng.uniform(12, 35)
            arr += rainbow
    elif rng.random() < 0.3:
        gx, gy, r = rng.uniform(0, W), rng.uniform(0, H), rng.uniform(40, 120)
        arr += (np.exp(-(((xx - gx) / r) ** 2 + ((yy - gy) / r) ** 2)) * rng.uniform(40, 90))[..., None]
    if kind == 'lowlight':
        arr = 255 * (arr / 255) ** rng.uniform(1.6, 2.4) * rng.uniform(0.45, 0.7)
        arr *= np.array([1.08, 0.98, 0.78], np.float32)  # тёплая лампа
        arr += nr.normal(0, rng.uniform(5, 10), arr.shape)
    else:
        arr *= np.array([rng.uniform(0.92, 1.08), rng.uniform(0.95, 1.05), rng.uniform(0.9, 1.08)], np.float32) * rng.uniform(0.85, 1.1)
        arr += nr.normal(0, rng.uniform(1, 4), arr.shape)
    photo = Image.fromarray(np.clip(arr, 0, 255).astype('uint8'))
    if kind == 'blur':
        if rng.random() < 0.5:
            photo = photo.filter(ImageFilter.GaussianBlur(rng.uniform(2.5, 4.5)))
        else:  # смаз от движения
            n, a = rng.randint(9, 17), rng.uniform(0, math.pi)
            acc = np.zeros_like(np.asarray(photo, np.float32))
            base = np.asarray(photo, np.float32)
            for i in range(n):
                s = i - n // 2
                acc += np.roll(np.roll(base, round(s * math.sin(a)), 0), round(s * math.cos(a)), 1)
            photo = Image.fromarray(np.clip(acc / n, 0, 255).astype('uint8'))
    else:
        photo = photo.filter(ImageFilter.GaussianBlur(rng.uniform(0, 1.0)))
    photo = ImageEnhance.Contrast(photo).enhance(rng.uniform(0.8, 1.1))
    q = rng.randint(80, 92)
    if kind == 'jpeg':
        s = rng.uniform(0.35, 0.5)
        photo = photo.resize((round(W * s), round(H * s)), Image.BILINEAR).resize((W, H), Image.BILINEAR)
        q = rng.randint(18, 35)
    buf = io.BytesIO()
    photo.save(buf, 'JPEG', quality=q)
    return buf.getvalue(), [{'id': cid, 'quad': quad}]


def hires_url(url):
    """Картинка высокого разрешения у источника: pokemontcg.io _hires, scrydex large, TCGdex high."""
    if 'images.pokemontcg.io' in url:
        return url.replace('.png', '_hires.png')
    if 'images.scrydex.com' in url:
        return url.replace('/small', '/large')
    if 'assets.tcgdex.net' in url:
        return url.replace('/low.webp', '/high.webp')
    return None


def hires_file(cid):
    """Скачать (один раз) картинку высокого разрешения в кэш набора; None — нет у источника."""
    import build_phash as bp
    url = hires_url(dict(bp.card_list()).get(cid, ''))
    if not url:
        return None
    p = CACHE / 'hires' / (cid + Path(url.split('?')[0]).suffix if Path(url.split('?')[0]).suffix else cid + '.png')
    if not p.exists():
        try:
            data = bp.get(url, tries=3, binary=True)
        except Exception:  # noqa: BLE001
            return None
        if hashlib.md5(data).hexdigest() == bp.CARD_BACK_MD5 or len(data) < 5000:
            return None
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    return p


def build_synthetic(split, files, seed=None, part='test'):
    """Синтетический набор: для каждого типа PER_TYPE фото из карт сплита part (детерминированно по seed).
    part='test' — бенчмарк; part='val' — валидация для подбора весов (карты, не попавшие ни в test, ни в обучение)."""
    import test_detect as td
    seed = seed or (7 if part == 'test' else 11)
    out_dir = CACHE / (f'synthetic-v{VERSION}' if part == 'test' else f'synthetic-v{VERSION}-{part}')
    man = out_dir / 'manifest.json'
    if man.exists():
        return json.loads(man.read_text())
    out_dir.mkdir(parents=True, exist_ok=True)
    test = sorted(c for c, s in split.items() if s == part and c in files)
    # Фон и перекрывающие карты — не из проверяемого сплита: его иллюстрации появляются только как цель.
    train = sorted(c for c, s in split.items() if (s != 'test' if part == 'test' else s == 'train') and c in files)
    print(f'сплит {part}: {len(test)} карт; фон из {len(train)} карт (группы иллюстраций целиком)', flush=True)
    rng = random.Random(seed)
    pool = test[:]
    rng.shuffle(pool)
    # Перепечатки: карты сплита, у которых в каталоге есть карта с той же иллюстрацией (своя очередь — прежние типы не меняются).
    ids, words = load_index()
    groups = art_groups(ids, words)
    size = {}
    for g in groups:
        size[g] = size.get(g, 0) + 1
    reprints = sorted(c for c, g in zip(ids, groups) if size[g] > 1 and c in set(test))
    random.Random(seed + 1).shuffle(reprints)
    samples = []
    for kind in TYPES:
        n = PER_TYPE // 4 if kind == 'binder' else PER_TYPE
        for i in range(n):
            srng = random.Random(f'{seed}:{kind}:{i}')
            take = 9 if kind == 'binder' else 1
            if kind == 'reprint':
                src = None
                while reprints and not src:
                    cid = reprints.pop()
                    src = hires_file(cid)
                if not src:
                    break
                others = [files[c] for c in srng.sample(train, 6)]
                data, truth = render(srng, [(cid, src)], kind, others)
                name = f'{kind}-{i:03d}.jpg'
                (out_dir / name).write_bytes(data)
                samples.append({'file': name, 'type': kind, 'cards': truth})
                continue
            if len(pool) < take:
                pool = test[:]
                rng.shuffle(pool)
            chosen = [pool.pop() for _ in range(take)]
            others = [files[c] for c in srng.sample(train, 6)]
            if kind == 'binder':
                photo, truth = td.make_page(srng, [(c, files[c]) for c in chosen], 'binder')
                buf = io.BytesIO()
                photo.save(buf, 'JPEG', quality=85)
                data = buf.getvalue()
            else:
                data, truth = render(srng, [(chosen[0], files[chosen[0]])], kind, others)
            name = f'{kind}-{i:03d}.jpg'
            (out_dir / name).write_bytes(data)
            samples.append({'file': name, 'type': kind, 'cards': truth})
        print(f'  {kind}: {n} фото', flush=True)
    man.write_text(json.dumps({'version': VERSION, 'seed': seed, 'samples': samples}))
    return json.loads(man.read_text())


BINDERS_ABOUT = ('Реальные фото страниц биндера владельца для замера страниц (несколько карт на фото). '
                 'file — имя фото в ~/.cache/pokemon-collection/recog-bench/binders/ (в git не кладётся) либо key — ключ R2 pokedex-photos; '
                 'cards — все карты на фото: id и box [ymin,xmin,ymax,xmax] 0..1000 от размеров фото; empty — пустых карманов; '
                 'check: true — разметка не проверена, страница пропускается. Инструкция — tools/recog_bench/README.md.')


def real_samples():
    """Реальные фото: подписи из tools/recog_bench/real.json, файлы — из кэша pull_photos.py."""
    lab = json.loads((BENCH / 'real.json').read_text())
    out = []
    for s in lab['samples']:
        p = next((q for q in (PHOTOS / s['key'], PHOTOS / 'photos' / s['key']) if q.exists()), None)
        if not p:
            continue
        out.append({'path': str(p), 'file': s['key'], 'type': 'real', 'cards': s['cards']})
    if len(out) < len(lab['samples']):
        print(f'реальных фото в кэше {len(out)} из {len(lab["samples"])}: tools/.venv/bin/python tools/pull_photos.py', file=sys.stderr)
    return out


def binder_path(s):
    """Файл фото страницы биндера: file — из BINDER_DIR, key — из кэша R2 (pull_photos.py)."""
    if s.get('file'):
        p = BINDER_DIR / s['file']
        return p if p.exists() else None
    return next((q for q in (PHOTOS / s['key'], PHOTOS / 'photos' / s['key']) if q.exists()), None)


def binder_samples():
    """Реальные страницы биндера: разметка tools/recog_bench/binders.json; черновики (check: true) пропускаются."""
    f = BENCH / 'binders.json'
    if not f.exists():
        return []
    lab = json.loads(f.read_text())
    out, draft, missing = [], 0, 0
    for s in lab.get('samples', []):
        if s.get('check'):
            draft += 1
            continue
        p = binder_path(s)
        if not p:
            missing += 1
            continue
        out.append({'path': str(p), 'file': s.get('file') or s['key'], 'type': 'binder-real', 'cards': s['cards']})
    if draft:
        print(f'страниц биндера с непроверенной разметкой (check: true) — {draft}, пропущены', file=sys.stderr)
    if missing:
        print(f'фото страниц биндера не найдено: {missing} (папка {BINDER_DIR} или pull_photos.py)', file=sys.stderr)
    return out


# ---------------- Прогон в Node (тот же код, что в PWA) ----------------

RUN_JS = r'''
import fs from 'node:fs';
const D = await import(process.argv[4]);
const P = await import(process.argv[5]);
const pages = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const idx = P.parseIndex(JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));
if (process.argv[6] && P.withEmbed) { P.withEmbed(idx, JSON.parse(fs.readFileSync(process.argv[6], 'utf8'))); if (!idx.emb) throw Error('embed.json не совпадает с phash.json'); }
if (process.argv[7] && idx.emb) idx.emb.weight = +process.argv[7];
if (process.argv[8] && P.withStrip) P.withStrip(idx, JSON.parse(fs.readFileSync(process.argv[8], 'utf8')));
if (process.argv[9] && idx.strip) idx.strip.margin = +process.argv[9];
const bbox = q => D.bbox(q);
const boxOf = (b, w, h) => [b[1] / 1000 * w, b[0] / 1000 * h, b[3] / 1000 * w, b[2] / 1000 * h];
const rank = (vis, id) => { const d = vis.dist(id); return { d, top: vis.top.slice(0, 5).map(t => [t.id, t.d]),
  better: vis.top.filter(t => t.d < d).length + (vis.top.length && d > vis.top[vis.top.length - 1].d ? 100 : 0) }; };
const out = [];
const SHOW = +process.argv[10] || 100;  // как localItem: рамка с лучшим расстоянием выше — «не распознано», картой не показывается
for (const p of pages) {
  const raw = fs.readFileSync(p.raw), img = { data: raw, width: p.w, height: p.h, channels: 3 };
  let t = performance.now();
  const gray = D.grayOf(raw, p.w, p.h, 3), src = P.photoSource(gray, p.w, p.h, img);
  const det = D.detectCards(img);
  const tDetect = performance.now() - t; t = performance.now();
  const found = P.matchDetections(idx, src, det);
  const tMatch = performance.now() - t;
  const claimed = new Set();
  const cards = p.cards.map(c => {
    const tb = c.quad ? bbox(c.quad) : boxOf(c.box, p.w, p.h);
    let k = -1, v = 0;
    found.forEach((f, i) => { const u = D.iou(bbox(f.quad), tb); if (u > v) { v = u; k = i; } });
    const res = { id: c.id, iou: +v.toFixed(3) };
    if (k >= 0 && v >= p.minIou) { claimed.add(k); Object.assign(res, rank(found[k].visual, c.id), { second: found[k].visual.top[1]?.d ?? 256 }); }
    // Ошибка рамки: самый дальний угол найденной рамки от точного, в долях ширины карты (только синтетика с точными углами).
    if (k >= 0 && v >= p.minIou && c.quad) {
      const q = found[k].quad, wid = Math.hypot(c.quad[1][0] - c.quad[0][0], c.quad[1][1] - c.quad[0][1]);
      res.corner = +(Math.max(...c.quad.map((t, i) => Math.hypot(q[i][0] - t[0], q[i][1] - t[1]))) / wid).toFixed(4);
    }
    if (c.quad) res.exact = rank(P.visualForQuad ? P.visualForQuad(idx, src, c.quad) : P.nearest(idx, P.hashesForQuad(src, c.quad)), c.id);
    return res;
  });
  // Ложные срабатывания: рамка, показанная бы картой, не совпала ни с одной картой разметки (или вторая на ту же карту).
  const shown = found.map(f => (f.visual.top[0]?.d ?? 999) <= SHOW);
  const fp = found.map((f, i) => shown[i] && !claimed.has(i) ? { inferred: !!f.inferred, id: f.visual.top[0]?.id, d: f.visual.top[0]?.d } : null).filter(Boolean);
  const o = { file: p.file, tDetect, tMatch, dets: found.length, shown: shown.filter(Boolean).length, fp, cards };
  if (p.draft) o.draft = found.filter((f, i) => shown[i]).map(f => ({ id: f.visual.top[0].id, box: f.box2d, d: f.visual.top[0].d }));
  out.push(o);
}
console.log(JSON.stringify(out));
'''


def show_limit():
    """Порог показа рамки картой — как localItem в web/core.js: VIS.maxBest + 10."""
    import re
    m = re.search(r'VIS = \{[^}]*maxBest: (\d+)', (WEB / 'core.js').read_text())
    return int(m.group(1)) + 10 if m else 100


def run_pages(samples, index_path, embed_path=None, weight=None, chunk=12, strip_path=None, margin=None):
    from PIL import Image
    res = []
    with tempfile.TemporaryDirectory() as tmp:
        js = Path(tmp) / 'run.mjs'
        js.write_text(RUN_JS)
        for s0 in range(0, len(samples), chunk):
            pages = []
            for k, s in enumerate(samples[s0:s0 + chunk]):
                with Image.open(s['path']) as im:
                    im = im.convert('RGB')
                    f = Path(tmp) / f'{k}.rgb'
                    f.write_bytes(im.tobytes())
                    pages.append({'raw': str(f), 'w': im.width, 'h': im.height, 'file': s['file'], 'cards': s['cards'],
                                  'minIou': 0.3 if s['type'] in REAL_TYPES else 0.5, 'draft': bool(s.get('draft'))})
            (Path(tmp) / 'pages.json').write_text(json.dumps(pages))
            r = subprocess.run(['node', str(js), str(Path(tmp) / 'pages.json'), str(index_path),
                                (WEB / 'detect.js').as_uri(), (WEB / 'phash.js').as_uri(), str(embed_path or ''), str(weight or ''),
                                str(strip_path or ''), '' if margin is None else str(margin), str(show_limit())],
                               capture_output=True, text=True)
            if r.returncode:
                sys.stderr.write(r.stderr)
                raise SystemExit('node завершился с ошибкой')
            res += json.loads(r.stdout)
            print(f'\r  прогнано {min(len(samples), s0 + chunk)}/{len(samples)}', end='', flush=True)
    print()
    for s, r in zip(samples, res):
        r['type'] = s['type']
    return res


# ---------------- Метрики ----------------

def setnum(cid):
    s, _, n = cid.rpartition('-')
    return s, n


def metrics(rows):
    """rows — [{type, file, card:{...}, t}] по картам."""
    n = len(rows)
    if not n:
        return {}
    found = [r for r in rows if 'd' in r['card']]
    # Строго: первая в списке — именно эта карта (при равных расстояниях порядок индекса не в нашу пользу).
    top1 = [r for r in found if r['card']['top'] and r['card']['top'][0][0] == r['card']['id']]
    top5 = [r for r in found if any(i == r['card']['id'] for i, _ in r['card']['top'][:5])]
    art = [r for r in found if r['card']['top'] and r['card']['d'] <= r['card']['top'][0][1] + 2]
    pred = [(r, r['card']['top'][0][0]) for r in found if r['card']['top']]
    set_ok = sum(1 for r, p in pred if setnum(p)[0] == setnum(r['card']['id'])[0])
    num_ok = sum(1 for r, p in pred if setnum(p)[1] == setnum(r['card']['id'])[1])
    conf = [r for r in found if r['card']['top'] and r['card']['top'][0][1] <= 90 and r['card']['second'] - r['card']['top'][0][1] >= 12]
    conf_ok = sum(1 for r in conf if r['card']['top'][0][0] == r['card']['id'])
    ex = [r for r in rows if 'exact' in r['card']]
    cor = sorted(r['card']['corner'] for r in found if 'corner' in r['card'])
    return {
        'cards': n, 'found': len(found) / n, 'top1': len(top1) / n, 'top5': len(top5) / n, 'art_top1': len(art) / n,
        'set_top1': set_ok / n, 'number_top1': num_ok / n,
        'confident': len(conf) / n, 'confident_precision': conf_ok / len(conf) if conf else None,
        'exact_top1': sum(1 for r in ex if r['card']['exact']['top'][0][0] == r['card']['id']) / len(ex) if ex else None,
        'corner': cor[len(cor) // 2] if cor else None,
        'exact_top5': sum(1 for r in ex if any(i == r['card']['id'] for i, _ in r['card']['exact']['top'][:5])) / len(ex) if ex else None,
    }


def page_metrics(pairs):
    """Страницы с несколькими картами: доля найденных и верно распознанных среди всех карт на фото, ложные, время."""
    cards = sum(len(r['cards']) for _, r in pairs)
    found = sum(1 for _, r in pairs for c in r['cards'] if 'd' in c)
    right = sum(1 for _, r in pairs for c in r['cards'] if 'd' in c and c['top'] and c['top'][0][0] == c['id'])
    fp = [f for _, r in pairs for f in r.get('fp', [])]
    shown = sum(r.get('shown', r['dets']) for _, r in pairs)
    ms = sorted(r['tDetect'] + r['tMatch'] for _, r in pairs)
    full = sum(1 for _, r in pairs if r['cards'] and all('d' in c and c['top'] and c['top'][0][0] == c['id'] for c in r['cards']) and not r.get('fp'))
    return {
        'pages': len(pairs), 'cards': cards, 'recall': found / cards if cards else None, 'correct': right / cards if cards else None,
        'false_pos': len(fp), 'fp_per_page': len(fp) / len(pairs) if pairs else None,
        'fp_inferred': sum(1 for f in fp if f.get('inferred')),
        'precision': right / shown if shown else None, 'perfect_pages': full / len(pairs) if pairs else None,
        'page_ms_median': ms[len(ms) // 2] if ms else None, 'page_ms_p90': ms[min(len(ms) - 1, int(0.9 * len(ms)))] if ms else None,
    }


def page_report(pages, base=None):
    """Таблица страниц; base — прошлая сводка (разница в процентных пунктах / штуках / мс)."""
    if not pages:
        return []
    cols = [('recall', 'найдено', '%'), ('correct', 'верно', '%'), ('precision', 'точн.показ.', '%'), ('perfect_pages', 'без ошибок', '%'),
            ('false_pos', 'ложных', 'n'), ('fp_inferred', 'пуст.карм.', 'n'), ('fp_per_page', 'ложн./стр.', 'f'), ('page_ms_median', 'мс медиана', 'ms'), ('page_ms_p90', 'мс 90%', 'ms')]
    lines = ['страницы (несколько карт на фото):', f"{'тип':<12}{'стр.':>5}{'карт':>6}" + ''.join(f'{h:>12}' for _, h, _ in cols)]
    for t, m in pages.items():
        b = (base or {}).get(t) or {}
        cell = []
        for k, _, kind in cols:
            v, bv = m.get(k), b.get(k)
            if v is None:
                txt = '—'
            elif kind == '%':
                txt = f'{v * 100:.1f}' + ('' if bv is None else '=' if abs(v - bv) < 0.0005 else f'{(v - bv) * 100:+.1f}')
            elif kind == 'n':
                txt = f'{v}' + ('' if bv is None else '=' if v == bv else f'{v - bv:+d}')
            elif kind == 'f':
                txt = f'{v:.2f}' + ('' if bv is None else '=' if abs(v - bv) < 0.005 else f'{v - bv:+.2f}')
            else:
                txt = f'{v:.0f}' + ('' if bv is None else f' ({bv:.0f})')
            cell.append(f'{txt:>12}')
        lines.append(f'{t:<12}{m["pages"]:>5}{m["cards"]:>6}' + ''.join(cell))
    lines.append('найдено — доля карт на фото, которые нашёл детектор; верно — доля всех карт на фото с верным top-1;')
    lines.append('точн.показ. — верных среди рамок, которые телефон показал бы картой; ложных — показанные рамки не на карте или повторные;')
    lines.append('пуст.карм. — из ложных: достроенные ячейки сетки (пустой карман), которым нашлась похожая карта;')
    lines.append('без ошибок — страницы, где все карты верны и нет ложных; время — детектор + сверка на страницу (Node)')
    return lines


def summarize(samples, results):
    rows, times = [], []
    for s, r in zip(samples, results):
        times.append({'type': s['type'], 'ms': r['tDetect'] + r['tMatch'], 'detect': r['tDetect'], 'match': r['tMatch'], 'cards': len(r['cards'])})
        for c in r['cards']:
            rows.append({'type': s['type'], 'file': s['file'], 'card': c, 'dets': r['dets']})
    by_type = {t: metrics([x for x in rows if x['type'] == t]) for t in ['real', *TYPES, 'binder-real'] if any(x['type'] == t for x in rows)}
    synth = [x for x in rows if x['type'] not in REAL_TYPES]
    ms = sorted(t['ms'] for t in times)
    per_card = sum(t['ms'] for t in times) / max(1, sum(t['cards'] for t in times))
    q = lambda p: ms[min(len(ms) - 1, int(p * len(ms)))] if ms else 0  # noqa: E731
    ok = lambda x: 'd' in x['card'] and x['card']['top'] and x['card']['top'][0][0] == x['card']['id']  # noqa: E731
    # Сначала ошибки сверки (карта найдена, ответ неверный) — по отрыву неверного ответа, затем пропуски детектора.
    wrong = sorted((x for x in rows if 'd' in x['card'] and not ok(x)), key=lambda x: x['card']['top'][0][1] - x['card']['d'])
    missed = [x for x in rows if 'd' not in x['card']]
    worst = wrong + missed
    return {
        'all_synthetic': metrics(synth), 'real': by_type.get('real', {}), 'by_type': by_type,
        'pages': {t: page_metrics([(s, r) for s, r in zip(samples, results) if s['type'] == t])
                  for t in PAGE_TYPES if any(s['type'] == t for s in samples)},
        'time_ms': {'photo_median': q(0.5), 'photo_p90': q(0.9), 'per_card_mean': per_card},
        'errors': {'wrong_match': len(wrong), 'missed_by_detector': len(missed)},
        'worst': [{'type': x['type'], 'file': x['file'], 'truth': x['card']['id'],
                   'why': 'не найдена детектором' if 'd' not in x['card'] else f"d={x['card']['d']}, " + (f"место {x['card']['better'] + 1}" if x['card']['better'] < 100 else 'вне top-12'),
                   'pred': x['card'].get('top', [])[:3], 'iou': x['card']['iou']} for x in wrong[:30] + missed[:10]],
    }


def pct(v):
    return '—' if v is None else f'{v * 100:5.1f}%'


def report(s, base=None):
    cols = [('found', 'найдено'), ('top1', 'top-1'), ('top5', 'top-5'), ('art_top1', 'иллюстр.'), ('set_top1', 'сет'),
            ('number_top1', 'номер'), ('confident', 'уверенно'), ('confident_precision', 'точн.увер.'), ('exact_top1', 'потолок'), ('corner', 'углы')]
    lines = [f"{'тип':<12}{'карт':>6}" + ''.join(f'{h:>11}' for _, h in cols)]

    def row(name, m, b):
        if not m:
            return
        cell = []
        for k, _ in cols:
            v = m.get(k)
            nd = 2 if k == 'corner' else 1  # ошибка углов — доли процента
            txt = '—' if v is None else f'{v * 100:5.{nd}f}%'
            if b and b.get(k) is not None and v is not None:
                dv = (v - b[k]) * 100
                txt = f'{v * 100:4.{nd}f}{dv:+.{nd}f}' if abs(dv) >= 0.5 * 10 ** -nd else f'{v * 100:5.{nd}f}='
            cell.append(f'{txt:>11}')
        lines.append(f'{name:<12}{m["cards"]:>6}' + ''.join(cell))
    bb = (base or {}).get('by_type', {})
    for t, m in s['by_type'].items():
        row(t, m, bb.get(t))
    row('синтетика', s['all_synthetic'], (base or {}).get('all_synthetic'))
    t = s['time_ms']
    lines.append(f"время (Node, M-серия): фото медиана {t['photo_median']:.0f} мс, 90% {t['photo_p90']:.0f} мс; на карту {t['per_card_mean']:.0f} мс"
                 + (f" (было {base['time_ms']['per_card_mean']:.0f})" if base else ''))
    lines.append('потолок — top-1 хэша по точным углам карты (без ошибок детектора); иллюстр. — верная картинка с учётом перепечаток')
    lines.append('углы — медиана ошибки рамки: самый дальний угол от точного, % ширины карты (меньше — лучше)')
    lines += page_report(s.get('pages'), (base or {}).get('pages'))
    e = s['errors']
    lines.append(f"ошибок: неверный ответ {e['wrong_match']}, не найдено детектором {e['missed_by_detector']}; худшие:")
    for w in s['worst'][:15]:
        lines.append(f"  [{w['type']}] {w['file']}: {w['truth']} — {w['why']}; ответ {', '.join(f'{i}({d})' for i, d in w['pred'])}")
    return '\n'.join(lines)


def draft_binders(a):
    """Черновик разметки: новые фото страниц биндера → рамки и top-1 локального распознавания с пометкой check: true.
    Владелец исправляет id (и рамки пропущенных карт), удаляет лишние строки и снимает check — после этого страница
    участвует в бенчмарке. Фото из R2 с разметкой «Добавить» (4+ карты) берутся из неё и уже проверены владельцем."""
    f = BENCH / 'binders.json'
    lab = json.loads(f.read_text()) if f.exists() else {'about': BINDERS_ABOUT, 'samples': []}
    have = {s.get('file') or s.get('key') for s in lab['samples']}
    BINDER_DIR.mkdir(parents=True, exist_ok=True)
    new = []
    for p in sorted(BINDER_DIR.iterdir()):
        if p.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp') and p.name not in have:
            new.append({'path': str(p), 'file': p.name, 'type': 'binder-real', 'cards': [], 'draft': True})
    added = 0
    for m in sorted(PHOTOS.glob('**/cards/**/*.json')):
        meta = json.loads(m.read_text())
        items = [x for x in meta.get('items', []) if x.get('card_id') and x.get('box') and not x.get('wrong')]
        key = str(m.relative_to(PHOTOS)).removeprefix('photos/')[:-len('.json')] + '.jpg'
        if len(items) >= 4 and key not in have and meta.get('outcome') == 'added':
            sure = all(x.get('checked') for x in items)
            lab['samples'].append({'key': key, 'cards': [{'id': x['card_id'], 'box': x['box']} for x in items],
                                   'empty': 0, 'check': not sure, 'note': 'из разметки «Добавить» в приложении'})
            added += 1
    if new:
        emb = WEB / 'embed.json' if (WEB / 'embed.json').exists() else None
        strip = WEB / 'strip.json' if (WEB / 'strip.json').exists() else None
        res = run_pages(new, WEB / 'phash.json', emb, None, strip_path=strip)
        for s, r in zip(new, res):
            # d — расстояние до top-1 (больше ~60 — скорее ошибка): подсказка, какие строки проверить первыми.
            cards = [{'id': d['id'], 'box': d['box'], 'd': d['d']} for d in r['draft']]
            lab['samples'].append({'file': s['file'], 'cards': cards, 'empty': 0, 'check': True,
                                   'note': 'черновик: проверь id каждой карты, удали лишние, добавь пропущенные, затем убери check'})
            added += 1
    f.write_text(json.dumps(lab, ensure_ascii=False, indent=1) + '\n')
    print(f'добавлено страниц в {f}: {added}' + ('' if added else f' (новых фото в {BINDER_DIR} нет)'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--index', default=str(WEB / 'phash.json'))
    ap.add_argument('--embed', default=str(WEB / 'embed.json'), help="цветовой дескриптор; 'none' — только dHash")
    ap.add_argument('--strip', default=str(WEB / 'strip.json'), help="полоса номера; 'none' — без неё")
    ap.add_argument('--margin', type=float, help='отрыв полосы (десятые доли расстояния) для смены лидера; по умолчанию из numstrip.js')
    ap.add_argument('--weight', type=float, help='доля дескриптора в расстоянии (по умолчанию из phash.js)')
    ap.add_argument('--only', choices=['real', 'synthetic'])
    ap.add_argument('--types')
    ap.add_argument('--limit', type=int)
    ap.add_argument('--save')
    ap.add_argument('--compare')
    ap.add_argument('--json', help='полный результат в файл')
    ap.add_argument('--rescore', help='пересчитать метрики из файла --json прошлого прогона, без прогона')
    ap.add_argument('--part', default='test', choices=['test', 'val'], help='val — валидационный набор для подбора весов')
    ap.add_argument('--draft-binders', action='store_true',
                    help=f'черновик разметки binders.json для новых фото из {BINDER_DIR} и фото R2 с 4+ картами')
    a = ap.parse_args()
    t0 = time.time()
    if a.draft_binders:
        return draft_binders(a)
    if a.rescore:
        j = json.loads(Path(a.rescore).read_text())
        res = j['results']
        samples = [{'file': r['file'], 'type': r.get('type') or ('real' if r['file'].startswith('cards/') else r['file'].rsplit('-', 1)[0])} for r in res]
        s = summarize(samples, res)
        s.update({k: j['summary'].get(k) for k in ('index', 'embed', 'dataset')})
        base = json.loads((BENCH / f'{a.compare}.json').read_text()) if a.compare else None
        print(report(s, base))
        if a.save:
            (BENCH / f'{a.save}.json').write_text(json.dumps(s, ensure_ascii=False, indent=1))
        return
    samples = []
    if a.only != 'synthetic' and a.part == 'test':
        samples += real_samples() + binder_samples()
    if a.only != 'real':
        files = card_files()
        split = split_of()
        man = build_synthetic(split, files, part=a.part)
        d = CACHE / (f'synthetic-v{VERSION}' if a.part == 'test' else f'synthetic-v{VERSION}-{a.part}')
        samples += [{**s, 'path': str(d / s['file'])} for s in man['samples']]
    if a.types:
        keep = set(a.types.split(','))
        samples = [s for s in samples if s['type'] in keep]
    if a.limit:
        per = {}
        samples = [s for s in samples if per.setdefault(s['type'], []).append(1) or len(per[s['type']]) <= a.limit]
    print(f'фото: {len(samples)}, карт: {sum(len(s["cards"]) for s in samples)}', flush=True)
    emb = None if a.embed == 'none' or not Path(a.embed).exists() else a.embed
    print('дескриптор:', Path(emb).name if emb else 'нет (только dHash)', flush=True)
    strip = None if a.strip == 'none' or not Path(a.strip).exists() else a.strip
    print('полоса номера:', Path(strip).name if strip else 'нет', flush=True)
    res = run_pages(samples, a.index, emb, a.weight, strip_path=strip, margin=a.margin)
    s = summarize(samples, res)
    s['index'] = Path(a.index).name
    s['embed'] = Path(emb).name if emb else None
    s['strip'] = Path(strip).name if strip else None
    s['dataset'] = {'version': VERSION, 'photos': len(samples)}
    base = json.loads((BENCH / f'{a.compare}.json').read_text()) if a.compare else None
    print(report(s, base))
    if a.json:
        Path(a.json).write_text(json.dumps({'summary': s, 'results': res}, ensure_ascii=False))
    if a.save:
        BENCH.mkdir(exist_ok=True)
        (BENCH / f'{a.save}.json').write_text(json.dumps(s, ensure_ascii=False, indent=1))
    print(f'всего {time.time() - t0:.0f} с')


if __name__ == '__main__':
    try:
        import PIL, numpy  # noqa: F401,E401
    except ImportError:
        venv = ROOT / 'tools/.venv/bin/python'
        if not venv.exists():
            raise SystemExit('нужны Pillow и numpy: python3 -m venv tools/.venv && tools/.venv/bin/pip install pillow numpy')
        os.execv(str(venv), [str(venv), *sys.argv])
    main()
