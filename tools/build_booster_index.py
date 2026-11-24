"""Индекс бустеров для определения сета по фото пака (web/booster-index.json).

Источники (открытые, без ключа и подписки):
  - список сетов: PokemonTCG/pokemon-tcg-data sets/en.json (как web/set-art.js);
  - изображения бустер-паков и рыночная цена пака TCGplayer (USD): зеркало tcgcsv.com
    (продукт «<Сет> Booster Pack» в группе сета, картинка с tcgplayer-cdn);
  - рыночная цена пака Cardmarket (EUR, trend): открытые файлы downloads.s3.cardmarket.com
    (products_nonsingles_6.json + price_guide_6.json, продукт «<Сет> Booster»).
Картинки кэшируются в ~/.cache/pokemon-collection/boosters.

Признаки описаны в web/booster-scan.js и обязаны совпадать с ним (проверка: tools/test_booster_scan.py):
  col  — цветовой профиль пака: 15 корзин (12 оттенков, тёмный, серый, светлый);
  band — dHash нижней полосы пака, где напечатан логотип сета (128 бит);
  full — dHash всего пака (256 бит).
Сеты без картинки пака остаются в индексе с ценой (если есть) и выбираются вручную или через Gemini.

Запуск (нужен Pillow из tools/.venv):
  SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/build_booster_index.py
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
import base64, hashlib, io, json, re, sys, time, urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'web/booster-index.json'
CACHE = Path.home() / '.cache/pokemon-collection/boosters'
SETS_URL = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/sets/en.json'
TCGCSV = 'https://tcgcsv.com/tcgplayer/3'
CM_PRODUCTS = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json'
CM_PRICES = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json'

# ---- Как isBoosterCandidate в web/purchases.js; плюс наборы, которые не продаются бустерами ----
NON_BOOSTER = {'sve', 'swsh12pt5gg', 'me55c', 'cel25c', 'mee', 'svp', 'bp'}
NON_BOOSTER_RE = re.compile(r'promo|trainer kit|galarian gallery|trainer gallery|mcdonald|futsal|energies|'
                            r'kalos starter|shiny vault|radiant collection|classic collection|best of game|'
                            r'pop series|black star', re.I)
# Названия, которые в источниках записаны иначе (нормализованное имя каталога → имя источника).
ALIASES = {'base': 'base set', 'scarlet violet': 'scarlet violet base set', 'sword shield': 'sword shield base set',
           'sun moon': 'sm base set', 'xy': 'xy base set', '151': 'scarlet violet 151',
           'expedition base set': 'expedition', 'rumble': 'rumble'}


def keys(name):
    """Варианты имени сета для поиска в источниках: как есть, псевдоним, с «EX», без «HS»."""
    n = norm(name)
    return [k for k in (n, ALIASES.get(n), 'ex ' + n, re.sub(r'^hs ', '', n)) if k]

# ---- Параметры признаков (дублируются в web/booster-scan.js) ----
SCAN_SIDE = 400          # длинная сторона картинки перед расчётом
COL_SIZE = (16, 28)      # сетка цветового профиля
BAND = (0.62, 0.97)      # нижняя полоса пака с логотипом сета
BAND_GRID = (17, 8)      # 16 × 8 = 128 бит
FULL_GRID = (17, 16)     # 16 × 16 = 256 бит
LOGO_GRID = (24, 10)     # шаблон логотипа сета: яркость и покрытие по ячейкам


def get(url, tries=4, binary=False):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'pokemon-collection-boosters/1'})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
                return data if binary else json.loads(data)
        except Exception:  # noqa: BLE001 — источники иногда отвечают 5xx
            if i == tries - 1:
                raise
            time.sleep(1 + 2 * i)


def cached(url):
    path = CACHE / (hashlib.sha1(url.encode()).hexdigest() + '.img')
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(get(url, binary=True))
    return path


def pack_image(url):
    """Крупная картинка товара, если есть; у старых товаров бывает только 200w."""
    for size in ('_in_1000x1000', '_400w', '_200w'):
        try:
            return cached(url.replace('_200w', size))
        except Exception:  # noqa: BLE001
            continue
    raise FileNotFoundError(url)


def norm(name):
    s = name.lower().replace('pokémon', '').replace('pokemon', '').replace('&', ' ').replace(' and ', ' ')
    s = re.sub(r'^(?:[a-z]{2,4}\d*[a-z]?\d*|sm|xy)\s*[-:]\s*', '', s)   # «SV05: », «SM - », «XY - »
    s = re.sub(r'[^a-z0-9]+', ' ', s).strip()
    return s


def booster_sets():
    sets = get(SETS_URL)
    return [s for s in sets if s['id'] not in NON_BOOSTER and not NON_BOOSTER_RE.search(s['name'])]


# ---------- Признаки (чистый Python, тот же порядок операций, что в JS) ----------
# Картинка — словарь {w, h, r, g, b} со списками целых значений каналов, как в web/booster-scan.js
# (там суммы считаются через интегральные изображения — для целых пикселей результат тот же).

def rnd(v):
    return int(v + 0.5) if v >= 0 else -int(-v + 0.5)


def from_pil(img):
    img = img.convert('RGB')
    data = list(img.getdata())
    return {'w': img.width, 'h': img.height, 'r': [float(p[0]) for p in data],
            'g': [float(p[1]) for p in data], 'b': [float(p[2]) for p in data]}


def sub(img, x, y, cw, ch):
    rows = range(y, y + ch)
    return {'w': cw, 'h': ch, **{c: [v for yy in rows for v in img[c][yy * img['w'] + x: yy * img['w'] + x + cw]] for c in 'rgb'}}


def area(ch, w, h, gw, gh):
    """Среднее по целочисленным блокам: блок j по x — [floor(j*w/gw), floor((j+1)*w/gw)). Как area() в JS."""
    out = []
    for i in range(gh):
        y0 = i * h // gh
        y1 = max((i + 1) * h // gh, y0 + 1)
        for j in range(gw):
            x0 = j * w // gw
            x1 = max((j + 1) * w // gw, x0 + 1)
            s = 0.0
            for y in range(y0, y1):
                row = y * w
                for x in range(x0, x1):
                    s += ch[row + x]
            out.append(s / ((y1 - y0) * (x1 - x0)))
    return out


def gray_of(img):
    """Яркость без деления на 1000: целые суммы точны и в Python, и в JS."""
    return [299 * r + 587 * g + 114 * b for r, g, b in zip(img['r'], img['g'], img['b'])]


def dhash(gray, w, h, gw, gh):
    cells = area(gray, w, h, gw, gh)
    bits = bytearray((gw - 1) * gh // 8)
    k = 0
    for y in range(gh):
        for x in range(gw - 1):
            if cells[y * gw + x] > cells[y * gw + x + 1]:
                bits[k >> 3] |= 1 << (k & 7)
            k += 1
    return bytes(bits)


def hue_bin(r, g, b):
    mx, mn = max(r, g, b), min(r, g, b)
    v = mx / 255
    s = (mx - mn) / mx if mx else 0
    if v < 0.18:
        return 12
    if s < 0.2:
        return 14 if v > 0.75 else 13
    d = mx - mn
    if mx == r:
        hue = (g - b) / d
    elif mx == g:
        hue = (b - r) / d + 2
    else:
        hue = (r - g) / d + 4
    if hue < 0:
        hue += 6
    return min(11, int(hue * 2))


def colour(img):
    gw, gh = COL_SIZE
    r, g, b = (area(img[c], img['w'], img['h'], gw, gh) for c in 'rgb')
    hist = [0] * 15
    for i in range(gw * gh):
        hist[hue_bin(r[i], g[i], b[i])] += 1
    return bytes(min(255, rnd(255 * v / (gw * gh))) for v in hist)


def features(img):
    y0, y1 = rnd(img['h'] * BAND[0]), rnd(img['h'] * BAND[1])
    band = sub(img, 0, y0, img['w'], max(1, y1 - y0))
    return {'col': colour(img), 'band': dhash(gray_of(band), band['w'], band['h'], *BAND_GRID),
            'full': dhash(gray_of(img), img['w'], img['h'], *FULL_GRID)}


def trim_white(img):
    """Пак на белом фоне карточки товара → вырезка по пикселям, заметно отличным от белого."""
    from PIL import ImageChops, Image
    rgb = img.convert('RGB')
    diff = ImageChops.difference(rgb, Image.new('RGB', rgb.size, (255, 255, 255))).convert('L')
    bbox = diff.point(lambda v: 255 if v > 24 else 0).getbbox()
    return rgb.crop(bbox) if bbox else rgb


def logo_template(path):
    """Логотип с прозрачностью → (соотношение сторон, [R, G, B] ячеек 0..255, покрытие ячеек 0..255)."""
    from PIL import Image
    img = Image.open(path).convert('RGBA')
    bbox = img.getchannel('A').point(lambda a: 255 if a > 32 else 0).getbbox()
    img = img.crop(bbox) if bbox else img
    aspect = img.width / img.height
    k = min(1, 360 / img.width)
    if k < 1:
        img = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.BOX)
    w, h = img.size
    px = list(img.getdata())
    alpha = [p[3] / 255 for p in px]
    gw, gh = LOGO_GRID
    al = area(alpha, w, h, gw, gh)
    chans = []
    for c in range(3):   # цвет с учётом прозрачности: канал·альфа / альфа
        acc = area([p[c] * a for p, a in zip(px, alpha)], w, h, gw, gh)
        chans.append(bytes(min(255, rnd(v / a)) if a > 0.01 else 0 for v, a in zip(acc, al)))
    cov = bytes(min(255, rnd(a * 255)) for a in al)
    return round(aspect, 3), chans, cov


def pack_pixels(path):
    """Картинка товара → вырезка пака, уменьшенная до SCAN_SIDE по длинной стороне (как фото в браузере)."""
    from PIL import Image
    img = trim_white(Image.open(path))
    k = min(1, SCAN_SIDE / max(img.size))
    if k < 1:
        img = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.BOX)
    return img


# ---------- Источники ----------

def tcgplayer_packs(sets):
    groups = {norm(g['name']): g for g in get(f'{TCGCSV}/groups')['results']}
    found = {}

    def one(s):
        g = next((groups[k] for k in keys(s['name']) if k in groups), None)
        if not g:
            return s['id'], None
        products = get(f'{TCGCSV}/{g["groupId"]}/products')['results']
        prices = {p['productId']: p for p in get(f'{TCGCSV}/{g["groupId"]}/prices')['results']}
        packs = [p for p in products if re.search(r'\bbooster pack$', p['name'], re.I)
                 and not re.search(r'sleeved|code card|art bundle|blister', p['name'], re.I)]
        if not packs:
            packs = [p for p in products if re.search(r'\bbooster pack\b', p['name'], re.I)
                     and not re.search(r'code card|art bundle|case|blister', p['name'], re.I)]
        if not packs:
            return s['id'], {'group': g['groupId']}
        p = min(packs, key=lambda p: len(p['name']))
        price = prices.get(p['productId'], {}).get('marketPrice')
        return s['id'], {'group': g['groupId'], 'product': p['productId'], 'name': p['name'],
                         'image': p['imageUrl'], 'usd': price}

    with ThreadPoolExecutor(8) as ex:
        for sid, info in ex.map(one, sets):
            if info:
                found[sid] = info
    return found


def cardmarket_packs(sets):
    products = get(CM_PRODUCTS)['products']
    prices = {p['idProduct']: p for p in get(CM_PRICES)['priceGuides']}
    by_name = {}
    for p in products:
        if p['categoryName'] == 'Pokémon Booster':
            by_name.setdefault(norm(re.sub(r'\s+Booster$', '', p['name'])), p)
    out = {}
    for s in sets:
        p = next((by_name[k] for k in keys(s['name']) if k in by_name), None)
        if p and p['name'].endswith(' Booster'):
            trend = prices.get(p['idProduct'], {}).get('trend')
            out[s['id']] = {'product': p['idProduct'], 'name': p['name'], 'eur': trend}
    return out


def calibrate_logos(path, images):
    """Нормировка логотипов: оценки каждого шаблона на чужих паках (среднее и разброс).

    Простые логотипы похожи на что угодно; без нормировки они выигрывают на любом фото.
    Поиск выполняется тем же JS-кодом, что и в браузере (нужен Node.js).
    """
    import subprocess, tempfile
    from PIL import Image
    with tempfile.NamedTemporaryFile('wb', suffix='.bin', delete=False) as f:
        meta = []
        for sid, img in images:
            canvas = Image.new('RGB', (300, 400), (128, 128, 128))
            k = 360 / img.height
            img = img.resize((min(300, round(img.width * k)), 360), Image.BOX)
            canvas.paste(img, ((300 - img.width) // 2, 20))
            meta.append({'id': sid, 'off': f.tell()})
            f.write(canvas.tobytes())
    js = r'''
import { readFileSync } from 'node:fs';
import { parseBoosterIndex, logoScores } from './web/booster-scan.js';
const index = parseBoosterIndex(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const meta = JSON.parse(readFileSync(process.argv[4], 'utf8')), buf = readFileSync(process.argv[3]);
const scores = {};
for (const m of meta) {
  const n = 300 * 400, img = { w: 300, h: 400, r: new Float64Array(n), g: new Float64Array(n), b: new Float64Array(n) };
  for (let i = 0; i < n; i++) { img.r[i] = buf[m.off + 3 * i]; img.g[i] = buf[m.off + 3 * i + 1]; img.b[i] = buf[m.off + 3 * i + 2]; }
  for (const [id, sc] of logoScores(img, index.sets)) if (id !== m.id) (scores[id] ||= []).push(sc);
}
console.log(JSON.stringify(scores));
'''
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as m:
        json.dump(meta, m)
    out = subprocess.run(['node', '--input-type=module', '-', str(path), f.name, m.name], input=js, text=True,
                         capture_output=True, check=True, cwd=ROOT).stdout
    Path(f.name).unlink(); Path(m.name).unlink()
    stats = {}
    for sid, xs in json.loads(out).items():
        mean = sum(xs) / len(xs)
        sd = (sum((x - mean) ** 2 for x in xs) / len(xs)) ** 0.5
        stats[sid] = [round(mean, 3), round(max(sd, 0.05), 3)]
    return stats


def main():
    sets = booster_sets()
    tcg = tcgplayer_packs(sets)
    cm = cardmarket_packs(sets)
    b64 = lambda b: base64.b64encode(b).decode()
    rows, missing_pack = [], []

    pack_images = []

    def build(s):
        row = {'id': s['id']}
        t, c = tcg.get(s['id'], {}), cm.get(s['id'], {})
        if t.get('image'):
            try:
                img = pack_pixels(pack_image(t['image']))
                pack_images.append((s['id'], img))
                f = features(from_pil(img))
                row |= {'col': b64(f['col']), 'band': b64(f['band']), 'full': b64(f['full'])}
            except Exception as e:  # noqa: BLE001 — нет картинки у товара
                print('  пак без картинки', s['id'], e, file=sys.stderr)
        logo = s.get('images', {}).get('logo')
        if logo:
            try:
                aspect, chans, cov = logo_template(cached(logo))
                row |= {'la': aspect, 'lc': b64(b''.join(chans)), 'lm': b64(cov)}
            except Exception as e:  # noqa: BLE001
                print('  нет логотипа', s['id'], e, file=sys.stderr)
        if t.get('usd'):
            row['usd'] = round(t['usd'], 2)
        if c.get('eur'):
            row['eur'] = round(c['eur'], 2)
        if t.get('product'):
            row['tcg'] = t['product']
        if c.get('product'):
            row['cm'] = c['product']
        return row

    with ThreadPoolExecutor(8) as ex:
        rows = list(ex.map(build, sets))
    rows = [r for r in rows if len(r) > 1]
    missing_pack = [r['id'] for r in rows if 'col' not in r]
    assert sum('col' in r for r in rows) > 80, 'Слишком мало картинок паков; файл не изменён'
    def write():
        OUT.write_text(json.dumps({
            'v': 1, 'built': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
            'sources': {'sets': SETS_URL, 'packs': TCGCSV, 'cardmarket': CM_PRICES, 'logos': SETS_URL},
            'sets': rows,
        }, ensure_ascii=False, separators=(',', ':')) + '\n')

    write()
    stats = calibrate_logos(OUT, sorted(pack_images, key=lambda x: x[0]))
    for r in rows:
        if r['id'] in stats:
            r['lz'] = stats[r['id']]
    write()
    print(f'Сетов: {len(rows)}; с картинкой пака: {len(rows) - len(missing_pack)}; '
          f'только логотип: {len(missing_pack)}; цена CM: {sum("eur" in r for r in rows)}; '
          f'цена TCGplayer: {sum("usd" in r for r in rows)}; размер {OUT.stat().st_size // 1024} КБ')
    print('Без картинки пака:', ' '.join(missing_pack))
    no_cm = [r['id'] for r in rows if 'eur' not in r]
    print('Без цены Cardmarket:', ' '.join(no_cm))


if __name__ == '__main__':
    main()
