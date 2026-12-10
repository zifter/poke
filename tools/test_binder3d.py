"""Жесты 3D-биндера (web/binder3d.js) в headless Chrome с программным WebGL (SwiftShader).

Проверяет: касание кармана → onPick; перетаскивание меняет наклон (появляется ⟲), ⟲ возвращает вид;
колесо и щипок двумя пальцами приближают; быстрый взмах листает (#bvNext), а не крутит;
двойное касание по пустому месту — исходный вид; кадр меняется после поворота; нет ошибок JS.

  python3 tools/test_binder3d.py  — без Chrome тест пропускается.
"""
from pathlib import Path
import json, shutil, subprocess, sys, tempfile, time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server  # noqa: E402

PAGE = r'''<!doctype html><meta charset="utf-8">
<style>body{margin:0} #stage{position:relative;width:420px;height:600px}</style>
<dialog open><div id="stage"></div><button id="bvNext">next</button><button id="bvPrev">prev</button></dialog>
<script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
const errors = [];
addEventListener('error', e => errors.push('ERR ' + e.message));
addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
const wait = ms => new Promise(r => setTimeout(r, ms));
const out = {};
try {
  const { createBinderViewer } = await import('./binder3d.js');
  const stage = document.getElementById('stage');
  const slot = n => ({ type: 'dex', dex: n, name: 'Mon ' + n });
  const pages = [[...Array(9)].map((_, i) => slot(i + 1)), [...Array(9)].map((_, i) => slot(i + 10)), [...Array(9)].map((_, i) => slot(i + 19))];
  const picks = [];
  let nexts = 0; document.getElementById('bvNext').onclick = () => { nexts++; v.show(1); };
  const v = await createBinderViewer(stage, { binder: { color: '#2a6fb7' }, pages, onPick: s => picks.push(s.dex) });
  v.show(0);
  await wait(300);
  const cv = stage.querySelector('canvas'), reset = stage.querySelector('.binder-reset');
  const R = cv.getBoundingClientRect();
  const frame = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = document.createElement('canvas'); c.width = 60; c.height = 80; c.getContext('2d').drawImage(cv, 0, 0, 60, 80);
    ok(c.getContext('2d').getImageData(0, 0, 60, 80).data);
  })));
  let id = 1;
  const ev = (type, x, y, pid = 1, extra = {}) => cv.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: pid, isPrimary: pid === 1, button: 0, ...extra }));
  const tap = async (x, y) => { ev('pointerdown', x, y); ev('pointerup', x, y); await wait(20); };
  const drag = async (x, y, dx, dy, steps = 10, ms = 30) => {
    ev('pointerdown', x, y);
    for (let i = 1; i <= steps; i++) { ev('pointermove', x + dx * i / steps, y + dy * i / steps); await wait(ms); }
    ev('pointerup', x + dx, y + dy);
  };
  // Правая страница (разворот 0: слева изнанка обложки, справа стр. 1), центр — карман 5.
  await tap(R.left + R.width * 0.75, R.top + R.height * 0.5);
  out.pick = picks.slice();
  out.resetHidden0 = reset.hidden;
  const f0 = await frame();
  const v0 = v.view;
  await drag(R.left + 100, R.top + 300, 0, 80, 12, 40);   // медленно вниз → наклон
  { const w = v.view; out.oneFingerTilt = w.pitch !== v0.pitch && w.tx === v0.tx && w.tz === v0.tz && w.zoom === v0.zoom && w.yaw === 0; }
  out.resetAfterSideDrag = await (async () => { reset.click(); await drag(R.left + 100, R.top + 300, 120, 0, 12, 40); return reset.hidden; })();
  await drag(R.left + 100, R.top + 300, 0, 80, 12, 40);
  out.resetAfterDrag = !reset.hidden;
  out.nextsAfterDrag = nexts;
  const f1 = await frame();
  let diff = 0; for (let i = 0; i < f0.length; i += 4) diff += Math.abs(f0[i] - f1[i]) + Math.abs(f0[i + 1] - f1[i + 1]);
  out.frameChanged = diff > 5000;
  reset.click(); out.resetHiddenAfterClick = reset.hidden;
  cv.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true, cancelable: true, clientX: R.left + 200, clientY: R.top + 300 }));
  out.resetAfterWheel = !reset.hidden;
  reset.click();
  ev('pointerdown', R.left + 180, R.top + 250, 1); ev('pointerdown', R.left + 240, R.top + 250, 2);
  for (let i = 1; i <= 8; i++) { ev('pointermove', R.left + 180 + i * 10, R.top + 250 + i * 8, 1); ev('pointermove', R.left + 240 + i * 10, R.top + 250 + i * 8, 2); await wait(16); }
  ev('pointerup', R.left + 260, R.top + 314, 1); ev('pointerup', R.left + 320, R.top + 314, 2);
  { const w = v.view; out.twoFingerPan = w.tx !== v0.tx && w.tz !== v0.tz && w.pitch === v0.pitch && Math.abs(w.zoom - 1) < 0.01; }
  reset.click();
  // Щипок двумя пальцами.
  ev('pointerdown', R.left + 180, R.top + 300, 1); ev('pointerdown', R.left + 240, R.top + 300, 2);
  for (let i = 1; i <= 8; i++) { ev('pointermove', R.left + 180 - i * 10, R.top + 300, 1); ev('pointermove', R.left + 240 + i * 10, R.top + 300, 2); await wait(16); }
  ev('pointerup', R.left + 100, R.top + 300, 1); ev('pointerup', R.left + 320, R.top + 300, 2);
  out.resetAfterPinch = !reset.hidden; out.pinchZooms = v.view.zoom > 1.5;
  out.picksAfterPinch = picks.length;
  // Двойное касание по пустому месту (над биндером) — исходный вид.
  await tap(R.left + 210, R.top + 8); await tap(R.left + 210, R.top + 8);
  out.resetAfterDouble = reset.hidden;
  // Быстрый взмах влево — следующая страница, вид не меняется.
  await drag(R.left + 300, R.top + 300, -150, 5, 4, 15);
  out.nextsAfterFlick = nexts;
  out.resetAfterFlick = reset.hidden;
  await wait(700);
  v.dispose();
} catch (e) { out.fail = String(e.stack || e); }
out.errors = errors;
rep('RESULT ' + JSON.stringify(out));
</script>'''


def main():
    if not Path(CHROME).exists():
        print('SKIP: нет Chrome (переменная CHROME)')
        return
    with tempfile.TemporaryDirectory(prefix='pokedex-3d-') as tmp:
        tmp = Path(tmp)
        web = tmp / 'web'
        shutil.copytree(ROOT / 'web', web)
        (web / 'gest.html').write_text(PAGE)
        srv = Server(tmp)
        srv.results.clear()
        proc = subprocess.Popen([CHROME, '--headless=new', '--no-first-run', '--no-default-browser-check', f'--user-data-dir={tmp / "prof"}',
                                 '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=500,700',
                                 f'http://127.0.0.1:{srv.port}/web/gest.html'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        raw = None
        try:
            end = time.time() + 60
            while time.time() < end and not raw:
                raw = next((r for r in srv.results if r.startswith('RESULT ')), None)
                time.sleep(0.3)
        finally:
            # Дождаться выхода Chrome: иначе он ещё пишет в профиль, пока TemporaryDirectory его удаляет
            # (в CI: OSError «Directory not empty: …/prof/Default»).
            proc.terminate()
            try:
                proc.wait(10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(5)
            srv.httpd.shutdown()
    assert raw, 'нет ответа'
    r = json.loads(raw[len('RESULT '):])
    if 'нет WebGL' in str(r.get('fail')):
        print('SKIP: нет WebGL'); return
    assert not r.get('fail'), r['fail']
    assert not r['errors'], r['errors']
    expect = {'pick': [5], 'resetHidden0': True, 'resetAfterDrag': True, 'nextsAfterDrag': 0, 'frameChanged': True,
              'resetHiddenAfterClick': True, 'oneFingerTilt': True, 'twoFingerPan': True, 'pinchZooms': True, 'resetAfterSideDrag': True, 'resetAfterWheel': True, 'resetAfterPinch': True, 'picksAfterPinch': 1,
              'resetAfterDouble': True, 'nextsAfterFlick': 1, 'resetAfterFlick': True}
    bad = {k: (r.get(k), v) for k, v in expect.items() if r.get(k) != v}
    assert not bad, f'не совпало (получено, ожидалось): {bad}'
    print('PASS: 3D-биндер — касание кармана, один палец — наклон, два — сдвиг и щипок, ⟲, колесо, щипок, двойное касание, взмах листает')


if __name__ == '__main__':
    main()
