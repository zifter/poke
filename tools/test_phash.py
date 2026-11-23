"""Распознавание фото: нечёткое имя, сверка по картинке, совпадение хэша Python/JS.

  python3 tools/test_phash.py              — логика (нужен Node.js)
  tools/.venv/bin/python tools/test_phash.py --robust [N]
      + устойчивость хэша на N искажённых картинках каталога (нужны Pillow, кэш и web/phash.json
        от tools/build_phash.py); печатает распределения расстояний для подбора порогов VIS.
"""
from pathlib import Path
import json, random, subprocess, sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'tools'))
core = (root / 'web/core.js').read_text().replace('export ', '')
phash = (root / 'web/phash.js').read_text().replace('export ', '')


def node(code):
    return subprocess.run(['node'], input=code, text=True, check=True, capture_output=True).stdout


# ---- 1. Сопоставление по имени и сверка с картинкой ----
fixture = {
    'sets': [['me5', 'Pitch Black', 'Mega Evolution', 'PBL', 84, 129, ''], ['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, ''],
             ['base1', 'Base', 'Base', '', 102, 102, ''], ['base2', 'Jungle', 'Base', '', 64, 64, ''], ['sv1', 'Scarlet & Violet', 'Scarlet & Violet', 'SVI', 198, 258, ''],
             ['sv10', 'Destined Rivals', 'Scarlet & Violet', 'DRI', 182, 244, '']],
    'cards': [{'id': i, 'set_id': s, 'number': n, 'name': nm, 'dex': d} for i, s, n, nm, d in [
        ('me5-12', 'me5', '12', 'Armarouge', '936'), ('me5-72', 'me5', '72', 'Charcadet', '935'), ('me5-13', 'me5', '13', 'Flabébé', '669'),
        ('sv3pt5-25', 'sv3pt5', '25', 'Pikachu', '25'), ('sv3pt5-151', 'sv3pt5', '151', 'Mew ex', '151'), ('sv3pt5-122', 'sv3pt5', '122', 'Mr. Mime', '122'),
        ('sv3pt5-29', 'sv3pt5', '29', 'Nidoran ♀', '29'), ('base1-58', 'base1', '58', 'Pikachu', '25'), ('base2-60', 'base2', '60', 'Pikachu', '25'),
        ('sv1-25', 'sv1', '25', 'Pikachu', '25'), ('sv10-10', 'sv10', '10', "Team Rocket's Mewtwo ex", '150'), ('base1-4', 'base1', '4', 'Charizard', '6')]]}
logic = r'''
const assert=require('node:assert/strict');
setSets(fixture.sets);setCatalog(fixture.cards);
const r=it=>resolveItem(it);
// Прежнее поведение: код + номер + имя.
assert.equal(r({set_code:'PBL',number:'012',name:'Armarouge'}).card.id,'me5-12');
assert.equal(r({set_code:'PBL',number:'012',name:'Armarouge'}).needsCheck,false);
// Номер прочитан неверно, имя верное → карта по имени в том же сете, с пометкой.
let x=r({set_code:'PBL',number:'72',name:'Armarouge'});assert.equal(x.card.id,'me5-12');assert.ok(x.warn);assert.equal(x.needsCheck,true);
assert.ok(x.alts.some(c=>c.id==='me5-72'));
// Номера нет в сете, имя есть.
x=r({set_code:'PBL',number:'99',name:'Armarouge'});assert.equal(x.card.id,'me5-12');assert.equal(x.match,'name-in-set');
// Опечатка в коде сета: PBI → PBL.
x=r({set_code:'PBI',number:'12',name:'Armarouge'});assert.equal(x.card.id,'me5-12');
// Опечатки и диакритика в имени.
assert.equal(r({set_code:'PBL',number:'13',name:'Flabebe'}).card.id,'me5-13');
assert.equal(r({set_code:'PBL',number:'13',name:'Flabebe'}).needsCheck,false);
assert.equal(r({set_code:'MEW',number:'122',name:'Mr Mime'}).card.id,'sv3pt5-122');
assert.equal(r({set_code:'MEW',number:'29',name:'Nidoran♀'}).card.id,'sv3pt5-29');
assert.equal(r({set_code:'MEW',number:'25',name:'Pikachv'}).card.id,'sv3pt5-25');
// Суффикс и владелец: «Mewtwo ex» ↔ «Team Rocket's Mewtwo ex».
assert.equal(r({set_code:'DRI',number:'10',name:'Mewtwo ex'}).card.id,'sv10-10');
assert.ok(nameScore('Mew','Mew ex')>=NAME_OK);assert.ok(nameScore('Mew','Mewtwo')<NAME_OK);
assert.ok(nameScore('Charizard','Charmander')<NAME_OK);
// Старая карта без кода: номер + размер сета.
assert.equal(r({number:'58',printed_total:'102',name:'Pikachu'}).card.id,'base1-58');
// Номер не прочитан, размер сета есть → по имени и размеру.
x=r({number:'?',printed_total:'64',name:'Pikachu'});assert.equal(x.card.id,'base2-60');assert.equal(x.needsCheck,true);
// Имя без номера и сета — список кандидатов, обязательно проверить.
x=r({number:'',name:'Pikachu'});assert.ok(x.card);assert.equal(x.needsCheck,true);assert.ok(x.alts.length>=2);
// Имя совсем не совпало с картой по коду и номеру — оставить, но проверить.
x=r({set_code:'PBL',number:'12',name:'Zzzzzz'});assert.equal(x.card.id,'me5-12');assert.equal(x.needsCheck,true);
assert.ok(r({set_code:'NOPE',number:'1',name:'Nothing'}).error);
// ---- combineVisual ----
const vis=(top,extra={})=>({top,dist:id=>(top.find(t=>t.id===id)||{d:extra[id]??128}).d});
// Картинка подтверждает текст и снимает предупреждение.
x=combineVisual(r({set_code:'PBL',number:'72',name:'Armarouge'}),vis([{id:'me5-12',d:20}]));
assert.equal(x.card.id,'me5-12');assert.equal(x.needsCheck,false);assert.equal(x.warn,'');
// Текст ошибся (номер принадлежит другой карте, имя не прочитано), картинка уверенно указывает другую.
x=combineVisual(r({set_code:'PBL',number:'72',name:''}),vis([{id:'me5-12',d:25},{id:'base1-4',d:110}]));
assert.equal(x.card.id,'me5-12');assert.ok(x.warn.includes('по картинке'));assert.equal(x.needsCheck,false);
// Текст не нашёл ничего — находит картинка.
x=combineVisual(r({set_code:'XXX',number:'',name:'Armarrge?!'}),vis([{id:'me5-12',d:30}]));
assert.equal(x.card.id,'me5-12');
// Перепечатки с одной иллюстрацией: выбор по номеру.
x=combineVisual(r({number:'60',name:'Pikachu'}),vis([{id:'base1-58',d:22},{id:'base2-60',d:24}]));
assert.equal(x.card.id,'base2-60');
// Слабое совпадение не перебивает текст; явно чужая картинка → проверить.
x=combineVisual(r({set_code:'PBL',number:'12',name:'Armarouge'}),vis([{id:'base1-4',d:70},{id:'sv3pt5-25',d:75}],{'me5-12':120}));
assert.equal(x.card.id,'me5-12');assert.equal(x.needsCheck,true);
x=combineVisual(r({set_code:'PBL',number:'12',name:'Armarouge'}),vis([{id:'base1-4',d:70},{id:'sv3pt5-25',d:75}],{'me5-12':80}));
assert.equal(x.card.id,'me5-12');assert.equal(x.needsCheck,false);
// Лучшая картинка без отрыва от другой карты не перебивает текст.
x=combineVisual(r({set_code:'PBL',number:'12',name:'Armarouge'}),vis([{id:'base1-4',d:40},{id:'sv3pt5-25',d:45}],{'me5-12':95}));
assert.equal(x.card.id,'me5-12');
// Отрыв есть — картинка исправляет.
x=combineVisual(r({set_code:'PBL',number:'12',name:'Armarouge'}),vis([{id:'base1-4',d:40},{id:'sv3pt5-25',d:70}],{'me5-12':95}));
assert.equal(x.card.id,'base1-4');assert.equal(x.needsCheck,true);
console.log('PASS: fuzzy name/set matching, combineVisual');
'''
print(node(core + '\nconst fixture=' + json.dumps(fixture) + ';\n' + logic).strip())

# ---- 2. Хэш Python == хэш JS на одинаковых пикселях ----
import build_phash as bp  # noqa: E402
rnd = random.Random(7)
grays = [[rnd.random() * 255 for _ in range(bp.MID[0] * bp.MID[1])] for _ in range(5)]
grays.append([float((x * 7 + y * 3) % 256) for y in range(bp.MID[1]) for x in range(bp.MID[0])])
js = node(phash + '\nconst g=' + json.dumps(grays) + ';console.log(JSON.stringify(g.map(a=>Array.from(dhashGray(a)))));'
          + 'const a=new Uint8Array(32),b=new Uint8Array(32);b[0]=7;b[31]=128;console.log(hamming(a,b));')
lines = js.strip().split('\n')
assert json.loads(lines[0]) == [list(bp.dhash_gray(g)) for g in grays], 'dhash JS и Python разошлись'
assert lines[1] == '4'
assert list(bp.ART) == [0.08, 0.11, 0.92, 0.52] and list(bp.MID) == [136, 128] and list(bp.GRID) == [17, 16]
print('PASS: dhash Python == JS, hamming')


# ---- 3. Устойчивость на искажённых картинках ----
def robust(n):
    import base64, math
    from PIL import Image, ImageEnhance, ImageFilter
    idx = json.loads((root / 'web/phash.json').read_text())
    ids, raw = idx['ids'], base64.b64decode(idx['h'])
    hashes = [int.from_bytes(raw[i * 32:i * 32 + 32], 'little') for i in range(len(ids))]
    cards = dict(bp.card_list())
    rng = random.Random(1)
    sample = rng.sample([i for i in ids if i in cards and bp.cache_path(cards[i]).exists()], n)
    true_d, top1, top5, same_art, impostor, gaps = [], 0, 0, 0, [], []
    for cid in sample:
        with Image.open(bp.cache_path(cards[cid])) as im:
            card = im.convert('RGB')
        # Страница биндера: карта ~1/3 ширины фото 1600px → около 480px, лёгкий поворот, блик, размытие, JPEG.
        w = rng.randint(380, 520); h = round(w * card.height / card.width)
        c = card.resize((w, h), Image.LANCZOS).rotate(rng.uniform(-3, 3), expand=True, fillcolor=(30, 30, 35))
        c = ImageEnhance.Brightness(c).enhance(rng.uniform(0.7, 1.25))
        c = ImageEnhance.Contrast(c).enhance(rng.uniform(0.75, 1.2))
        c = c.filter(ImageFilter.GaussianBlur(rng.uniform(0, 1.2)))
        glare = Image.new('RGB', c.size, (255, 255, 255)); m = Image.new('L', c.size, 0)
        gx, gy = rng.randint(0, c.width), rng.randint(0, c.height)
        m.paste(int(rng.uniform(0, 90)), (gx - 80, gy - 60, gx + 80, gy + 60)); m = m.filter(ImageFilter.GaussianBlur(40))
        c = Image.composite(glare, c, m)
        page = Image.new('RGB', (c.width + 80, c.height + 80), (40, 40, 45)); page.paste(c, (40, 40))
        import io
        buf = io.BytesIO(); page.save(buf, 'JPEG', quality=80); page = Image.open(io.BytesIO(buf.getvalue())).convert('RGB')
        # Рамка Gemini неточная: ±3% по краям.
        jit = lambda v, s: v + rng.uniform(-0.03, 0.03) * s  # noqa: E731
        bw, bh = c.width, c.height
        box = (jit(40, bw), jit(40, bh), jit(40 + bw, bw), jit(40 + bh, bh))
        qs = []
        for dx, dy, s in [(0, 0, 1), (-0.03, 0, 1), (0.03, 0, 1), (0, -0.03, 1), (0, 0.03, 1), (0, 0, 0.94), (0, 0, 1.06)]:
            cw, ch = box[2] - box[0], box[3] - box[1]
            ww, hh = cw * s, ch * s
            x0 = box[0] + (cw - ww) / 2 + dx * cw; y0 = box[1] + (ch - hh) / 2 + dy * ch
            qs.append(int.from_bytes(bp.hash_image(page, (round(x0), round(y0), round(x0 + ww), round(y0 + hh))), 'little'))
        dist = [min(bin(q ^ h).count('1') for q in qs) for h in hashes]
        me = dist[ids.index(cid)]
        order = sorted(range(len(ids)), key=dist.__getitem__)
        rank = sum(1 for d in dist if d < me)
        true_d.append(me); top1 += rank == 0; top5 += rank < 5
        others = [dist[i] for i in order[:15] if ids[i] != cid]
        gaps.append((rank == 0, (others[0] - me) if rank == 0 else (me - dist[order[0]]), me))
        # Ближайший чужой с другой иллюстрацией (перепечатки с той же картинкой — не ошибка).
        if others and others[0] <= me + 2:
            same_art += 1
        impostor.append(others[0] if others else 256)
    q = lambda xs, p: sorted(xs)[min(len(xs) - 1, int(p * len(xs)))]  # noqa: E731
    print(f'robust N={n}: top1={top1/n:.0%} top5={top5/n:.0%} (ничьи/перепечатки ≈{same_art})')
    print(f'  истинная карта: медиана {q(true_d,.5)}, 90% ≤ {q(true_d,.9)}, 97% ≤ {q(true_d,.97)}, max {max(true_d)}')
    print(f'  ближайшая чужая: 3% ≤ {q(impostor,.03)}, 10% ≤ {q(impostor,.1)}, медиана {q(impostor,.5)}')
    ok = sorted(g for r, g, _ in gaps if r); bad = sorted(g for r, g, _ in gaps if not r)
    print(f'  отрыв верной первой от второй: 10% ≤ {q(ok,.1)}, 25% ≤ {q(ok,.25)}, медиана {q(ok,.5)}')
    print(f'  когда первой чужая — отставание верной: {bad}')
    for th in (6, 8, 10, 12, 15):
        acc = [(r, me) for r, g, me in gaps if r and g >= th]
        wrong = sum(1 for g in bad if g >= th)  # чужая первой с отрывом ≥ th над верной
        print(f'  отрыв ≥{th}: верно и уверенно {len(acc)/n:.0%}, уверенно чужая ≤ {wrong}')


if '--robust' in sys.argv:
    robust(int(sys.argv[sys.argv.index('--robust') + 1]) if len(sys.argv) > sys.argv.index('--robust') + 1 else 200)
