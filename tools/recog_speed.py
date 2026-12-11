"""Скорость локального распознавания фото в браузере по этапам: Chrome без экрана, разные профили устройства.

Тот же код, что в PWA (web/detect.js, phash.js, embed.js, numstrip.js), на фото бенчмарка распознавания
(~/.cache/pokemon-collection/recog-bench, см. tools/recog_bench.py): одиночные карты и страницы биндера 3×3.

  tools/.venv/bin/python tools/recog_speed.py                          — текущий web/ против main (до/после)
  ... --base <ref>          с чем сравнивать (коммит/ветка; по умолчанию main), --no-base — только текущий
  ... --profiles desktop,cpu4x,mobile   профили (см. PROFILES), --photos 6 --pages 4 — сколько фото, --reps 3
  ... --flags simd,worker   флаги ускорения нового кода (web/phash.js recogFlag), по одному варианту на набор
  ... --json out.json       сырые замеры

Этапы — по часам страницы (performance.now): камера (createImageBitmap 12-Мп JPEG → 1600 px → JPEG, как shrink
в web/net.js), decode (photoPixels: JPEG 1600 px → пиксели), pyramid (photoSource), detect (detectCards), match
(matchDetections: pHash, поиск по индексам, дескриптор, полоса номера), index (первая загрузка и разбор индексов),
stall — самый большой разрыв пульса главного потока (setInterval 4 мс) за разбор фото после shrink: сколько интерфейс
не отвечал.
Разбивка detect/match по функциям — отдельным прогоном с сэмплирующим профайлером (CDP Profiler), доли по стекам.
"""
from pathlib import Path
import argparse, glob, json, os, shutil, subprocess, sys, tempfile, time
from collections import Counter

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

BENCH = Path(os.environ.get('RECOG_BENCH_CACHE', Path.home() / '.cache/pokemon-collection/recog-bench'))

# Профили устройства: CPU-замедление CDP (Emulation.setCPUThrottlingRate) и мобильная эмуляция (экран, UA, касания).
PROFILES = {
    'desktop': {'cpu': 1},
    'cpu4x': {'cpu': 4},
    # Телефон среднего класса (как mobile в Lighthouse: Moto G Power, CPU 4×) — экран Pixel 7, касания, Android UA.
    'mobile': {'cpu': 4, 'mobile': {'width': 412, 'height': 915, 'deviceScaleFactor': 2.625, 'mobile': True},
               'ua': 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'},
    # Бюджетный Android (CPU 6×) — для оценки нижней границы.
    'low': {'cpu': 6, 'mobile': {'width': 360, 'height': 800, 'deviceScaleFactor': 2, 'mobile': True},
            'ua': 'Mozilla/5.0 (Linux; Android 12; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'},
}

# Функция → этап (по ближайшему к листу стека совпадению), как в разбивке профиля.
STAGE_OF = {
    'nearest': 'nn-hash', 'bestDistance': 'nn-hash', 'hashDistances': 'nn-hash', 'popcount': 'nn-hash', 'combinedBest': 'nn-hash',
    'topK': 'nn-hash', 'scan': 'nn-hash', 'ham': 'nn-hash',
    'embedDistances': 'nn-embed', 'embed': 'nn-embed', 'emb': 'nn-embed',
    'stripDistances': 'numstrip', 'stripHashes': 'numstrip', 'stripBits': 'numstrip', 'refineByNumber': 'numstrip',
    'embedQuad': 'embed-feat', 'cellFeatures': 'embed-feat', 'project': 'embed-feat',
    'artHashQuad': 'phash', 'dhashGray': 'phash', 'hashesForQuad': 'phash', 'photoSource': 'pyramid',
    'smallPlanes': 'det-downscale', 'edges': 'det-edges', 'blur': 'det-edges', 'houghLines': 'det-hough', 'support': 'det-hough',
    'candidates': 'det-quads', 'select': 'det-select', 'completeGrid': 'det-select', 'refineEdges': 'det-refine',
    'dropEmptyPockets': 'det-pockets', 'detectCards': 'det-other',
    'photoPixels': 'decode', 'grayOf': 'decode', 'shrink': 'camera',
    'matchDetections': 'match-other',
}

PAGE = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const P = new URLSearchParams(location.search), v = P.get('v'), flags = P.get('flags') || '';
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  localStorage.setItem('recog', flags);
  const D = await import(`./${v}/detect.js`), PH = await import(`./${v}/phash.js`);
  const R = flags.includes('worker') ? await import(`./${v}/recog.js`) : null;
  const photos = JSON.parse(P.get('photos')), reps = +P.get('reps'), now = () => performance.now();
  const out = { photos: [] };
  let t = now();
  const index = R ? null : await PH.loadIndex(`./${v}/phash.json`, `./${v}/embed.json`, `./${v}/strip.json`);
  out.index = now() - t;
  // shrink из web/net.js (тот же код; net.js тянет за собой половину приложения).
  async function shrink(file, maxSide = 1600) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return new Promise(ok => canvas.toBlob(ok, 'image/jpeg', 0.85));
  }
  for (const ph of photos) {
    const blob = await (await fetch(ph.url)).blob();
    // «Снимок камеры» 4032×3024 из фото бенчмарка — для замера shrink на настоящем размере.
    const bmp = await createImageBitmap(blob), c = document.createElement('canvas');
    [c.width, c.height] = bmp.width > bmp.height ? [4032, 3024] : [3024, 4032];
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const camera = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.92));
    const runs = [];
    for (let r = 0; r < reps + 1; r++) {
      const m = {};
      await new Promise(ok => setTimeout(ok, 30));
      t = now(); const small = await shrink(camera); m.camera = now() - t;
      // Пульс главного потока: самый большой разрыв между тиками — сколько интерфейс не отвечал.
      let last = now(), stall = 0;
      const beat = setInterval(() => { const x = now(); stall = Math.max(stall, x - last); last = x; }, 4);
      if (R) {
        t = now();
        const res = await R.localScan(small, { timings: true });
        m.total = now() - t; Object.assign(m, res.timings); m.cards = res.found.length;
        m.top = res.found.map(f => f.visual.top[0]?.id);
        res.release?.();
      } else {
        t = now(); const px = await D.photoPixels(small); m.decode = now() - t;
        const t0 = now();
        t = now(); const src = PH.photoSource(px.gray, px.w, px.h, px.img); m.pyramid = now() - t;
        t = now(); const det = D.detectCards(px.img); m.detect = now() - t;
        t = now(); const found = PH.matchDetections(index, src, det); m.match = now() - t;
        m.sync = now() - t0; m.total = m.decode + m.sync; m.cards = found.length;
        m.top = found.map(f => f.visual.top[0]?.id);
      }
      await new Promise(ok => setTimeout(ok, 20));
      clearInterval(beat); m.stall = Math.max(stall, now() - last);
      if (r) runs.push(m);   // первый прогон — прогрев JIT
    }
    out.photos.push({ kind: ph.kind, file: ph.file, runs });
  }
  await rep('RESULT ' + JSON.stringify(out));
} catch (e) { await rep('RESULT ' + JSON.stringify({ fail: String(e.stack || e) })); }
window.__done = true;
</script>'''

# CDP-драйвер (Node ≥ 22: глобальный WebSocket): профиль устройства, профайлер, ожидание результата страницы.
DRIVER = r'''
import fs from 'node:fs';
const [, , wsUrl, pageUrl, profJson, cpuprofOut] = process.argv;
const prof = JSON.parse(profJson);
const ws = new WebSocket(wsUrl);
await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; });
let id = 0; const wait = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
const send = (method, params = {}, sessionId) => new Promise((ok, err) => {
  const i = ++id; wait.set(i, m => m.error ? err(Error(method + ': ' + JSON.stringify(m.error))) : ok(m.result));
  ws.send(JSON.stringify({ id: i, method, params, sessionId }));
});
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, s);
await send('Emulation.setCPUThrottlingRate', { rate: prof.cpu || 1 }, s);
if (prof.mobile) {
  await send('Emulation.setDeviceMetricsOverride', prof.mobile, s);
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, s);
}
if (prof.ua) await send('Emulation.setUserAgentOverride', { userAgent: prof.ua }, s);
if (cpuprofOut) { await send('Profiler.enable', {}, s); await send('Profiler.setSamplingInterval', { interval: 200 }, s); await send('Profiler.start', {}, s); }
await send('Page.navigate', { url: pageUrl }, s);
// Конец — флаг window.__done: страница уже отправила результат раннеру.
for (let k = 0; k < 6000; k++) {
  const r = await send('Runtime.evaluate', { expression: 'window.__done === true', returnByValue: true }, s).catch(() => null);
  if (r?.result?.value) break;
  await new Promise(ok => setTimeout(ok, 200));
}
if (cpuprofOut) { const { profile } = await send('Profiler.stop', {}, s); fs.writeFileSync(cpuprofOut, JSON.stringify(profile)); }
await send('Target.closeTarget', { targetId });
ws.close();
'''


def photo_set(n_single, n_pages):
    """Одиночные фото разных типов и страницы биндера из синтетического набора бенчмарка (детерминированно)."""
    syn = BENCH / 'synthetic-v4'
    if not syn.exists():
        raise SystemExit(f'нет набора {syn}: сначала tools/recog_bench.py (соберёт его)')
    kinds = ['clean', 'handheld', 'glare', 'sleeve', 'perspective', 'reprint', 'toploader', 'lowlight']
    single = [syn / f'{kinds[i % len(kinds)]}-{i // len(kinds):03d}.jpg' for i in range(n_single)]
    pages = [syn / f'binder-{i:03d}.jpg' for i in range(n_pages)]
    return [('single', p) for p in single] + [('binder', p) for p in pages]


def stages_of(profile):
    """Сэмплы профиля → время по этапам (мс) по ближайшей к листу функции из STAGE_OF."""
    nodes = {n['id']: n for n in profile['nodes']}
    parent = {c: n['id'] for n in profile['nodes'] for c in n.get('children', [])}
    dt = Counter()
    for sid, d in zip(profile['samples'], profile['timeDeltas']):
        dt[sid] += d
    out = Counter()
    for nid, t in dt.items():
        k, cat = nid, None
        while k is not None:
            fn = nodes[k]['callFrame']['functionName']
            if fn in STAGE_OF:
                cat = STAGE_OF[fn]
                break
            k = parent.get(k)
        if cat is None:
            fn = nodes[nid]['callFrame']['functionName']
            cat = '(idle)' if fn in ('(idle)', '(program)') else 'gc' if fn == '(garbage collector)' else 'other'
        out[cat] += t / 1000
    return out


def run(variant_dir, name, flags, profile, photos, reps, tmp, with_profile=False):
    srv = Server(tmp)
    prof_file = tmp / f'prof-{name}.cpuprofile'
    url = (f'http://127.0.0.1:{srv.port}/bench.html?v={variant_dir}&flags={",".join(flags)}&reps={reps}&photos='
           + json.dumps([{'kind': k, 'file': p.name, 'url': f'photos/{p.name}'} for k, p in photos]).replace(' ', ''))
    user = tmp / f'profile-{name}'
    proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
                          '--enable-unsafe-swiftshader', f'--user-data-dir={user}', 'about:blank'])
    try:
        port_file = user / 'DevToolsActivePort'
        end = time.time() + 20
        while time.time() < end and not (port_file.exists() and len(port_file.read_text().split()) >= 2):
            time.sleep(0.1)
        port, path = port_file.read_text().split()[:2]
        drv = subprocess.Popen(['node', str(tmp / 'driver.mjs'), f'ws://127.0.0.1:{port}{path}', url, json.dumps(PROFILES[profile]),
                                str(prof_file) if with_profile else ''])
        end = time.time() + 1800
        while time.time() < end and not srv.results:
            time.sleep(0.2)
        try:
            drv.wait(60)   # драйвер видит window.__done, останавливает профайлер и закрывает вкладку
        except subprocess.TimeoutExpired:
            drv.kill()
    finally:
        stop_chrome(proc)
        srv.httpd.shutdown()
    assert srv.results, f'{name}: нет ответа от страницы'
    r = json.loads(srv.results[0][len('RESULT '):])
    if r.get('fail'):
        raise SystemExit(f'{name}: {r["fail"]}')
    if with_profile:
        r['stages'] = stages_of(json.loads(prof_file.read_text())) if prof_file.exists() else {}
    return r


def med(xs):
    xs = sorted(x for x in xs if x is not None)
    return xs[len(xs) // 2] if xs else None


def summarize(r):
    """Медианы этапов по типу фото (single / binder)."""
    out = {}
    for kind in ('single', 'binder'):
        runs = [m for p in r['photos'] if p['kind'] == kind for m in p['runs']]
        if not runs:
            continue
        keys = ['camera', 'decode', 'pyramid', 'detect', 'match', 'total', 'stall']
        out[kind] = {k: med([m.get(k) for m in runs]) for k in keys}
        out[kind]['n'] = len(runs)
    out['index'] = r.get('index')
    return out


def tops(r):
    return [m.get('top') for p in r['photos'] for m in p['runs'][:1]]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--base', default='main')
    ap.add_argument('--no-base', action='store_true')
    ap.add_argument('--profiles', default='desktop,cpu4x,mobile')
    ap.add_argument('--flags', default='', help='наборы флагов через «;», например «;simd;simd,worker» (пустой — без флагов)')
    ap.add_argument('--photos', type=int, default=6)
    ap.add_argument('--pages', type=int, default=4)
    ap.add_argument('--reps', type=int, default=3)
    ap.add_argument('--stages', action='store_true', help='ещё прогон с профайлером: разбивка по функциям')
    ap.add_argument('--json')
    a = ap.parse_args()
    if not Path(CHROME).exists():
        raise SystemExit('нет Chrome (переменная CHROME)')
    photos = photo_set(a.photos, a.pages)
    results = {}
    with tempfile.TemporaryDirectory(prefix='recog-speed-') as tmp:
        tmp = Path(tmp)
        (tmp / 'bench.html').write_text(PAGE)
        (tmp / 'driver.mjs').write_text(DRIVER)
        (tmp / 'photos').mkdir()
        for _, p in photos:
            shutil.copy(p, tmp / 'photos' / p.name)
        (tmp / 'new').symlink_to(ROOT / 'web')
        variants = [('new', fl) for fl in a.flags.split(';')]
        if not a.no_base:
            (tmp / 'base').mkdir()
            subprocess.run(f'git -C "{ROOT}" archive {a.base} web | tar -x -C "{tmp / "base"}"', shell=True, check=True)
            for f in glob.glob(str(ROOT / 'web/*.json')):   # индексы те же (могут быть не в git)
                shutil.copy(f, tmp / 'base/web/')
            shutil.move(str(tmp / 'base/web'), str(tmp / 'base-web'))
            variants.insert(0, ('base-web', ''))
        for profile in a.profiles.split(','):
            for vdir, fl in variants:
                name = f'{profile}:{"base" if vdir == "base-web" else "new"}{"+" + fl if fl else ""}'
                flags = [f for f in fl.split(',') if f]
                print(f'… {name}', file=sys.stderr, flush=True)
                r = run(vdir, name.replace(':', '-').replace('+', '_').replace(',', '_'), flags, profile, photos, a.reps, tmp)
                res = {'summary': summarize(r), 'tops': tops(r), 'raw': r}
                if a.stages:
                    rp = run(vdir, name.replace(':', '-').replace('+', '_').replace(',', '_') + '-prof', flags, profile, photos, 1, tmp,
                             with_profile=True)
                    n = {k: sum(1 for p in rp['photos'] if p['kind'] == k) for k in ('single', 'binder')}
                    res['stages'] = {k: round(v / max(1, n['single'] + n['binder']), 2) for k, v in rp['stages'].items()}
                results[name] = res
    base_tops = {k.split(':')[0]: v['tops'] for k, v in results.items() if ':base' in k}
    print(f'\nфото: {a.photos} одиночных, {a.pages} страниц биндера, {a.reps} прогона (медианы, мс); Chrome {chrome_version()}')
    cols = ['camera', 'decode', 'pyramid', 'detect', 'match', 'total', 'stall']
    print(f'{"профиль:вариант":34s} {"тип":7s} ' + ' '.join(f'{c:>8s}' for c in cols) + '    index  same-top1')
    for name, res in results.items():
        same = res['tops'] == base_tops.get(name.split(':')[0], res['tops'])
        for kind in ('single', 'binder'):
            s = res['summary'].get(kind)
            if s:
                print(f'{name:34s} {kind:7s} ' + ' '.join(f'{s[c]:8.1f}' if s[c] is not None else f'{"—":>8s}' for c in cols)
                      + f'  {res["summary"]["index"]:7.0f}  {"да" if same else "НЕТ"}')
        if res.get('stages'):
            st = sorted(res['stages'].items(), key=lambda x: -x[1])
            print(f'{"":34s} по функциям на фото: ' + ', '.join(f'{k} {v:.1f}' for k, v in st if k not in ('(idle)',) and v >= 0.5))
    if a.json:
        Path(a.json).write_text(json.dumps(results, ensure_ascii=False, indent=1))


def chrome_version():
    try:
        return subprocess.run([CHROME, '--version'], capture_output=True, text=True, timeout=20).stdout.strip()
    except Exception:
        return '?'


if __name__ == '__main__':
    main()
