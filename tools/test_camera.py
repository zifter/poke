"""Свой экран камеры (web/camera.js) в headless Chrome с поддельной камерой.

Проверяет: видоискатель открывается сразу; «Снять» отдаёт кадр в тот же <input type="file"> (change с File),
закрывает экран и выключает камеру; «Галерея» закрывает камеру и открывает системный выбор (input.click);
✕ выключает камеру; нет доступа — сообщение, спуска нет, галерея работает; заблокированный input — экран
не открывается; ошибок JS нет.

  python3 tools/test_camera.py      — без Chrome тест пропускается (CHROME=/path/to/chrome).
"""
from pathlib import Path
import json, subprocess, sys, tempfile, time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server  # noqa: E402

PAGE = r'''<!doctype html><meta charset="utf-8"><body><input type="file" id="f" hidden><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
const errors = [];
addEventListener('error', e => errors.push('ERR ' + e.message));
addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason?.stack || e.reason)));
const $ = s => document.querySelector(s), sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(50); } throw Error('timeout: ' + fn); };
try {
  const { openCamera } = await import('./web/camera.js');
  const tracks = [], real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  let deny = false;
  navigator.mediaDevices.getUserMedia = async c => { if (deny) throw new DOMException('denied', 'NotAllowedError'); const s = await real(c); tracks.push(...s.getTracks()); return s; };
  const live = () => tracks.filter(t => t.readyState === 'live').length;
  const input = $('#f'), out = {};
  let clicks = 0, files = [];
  input.click = () => clicks++;
  input.onchange = () => files.push({ type: input.files[0].type, size: input.files[0].size, name: input.files[0].name });

  // 1. Снять
  openCamera(input);
  out.openAtOnce = !!$('dialog.camera[open] video');
  await until(() => !$('.camera-shoot').disabled);
  out.liveBefore = live();
  $('.camera-shoot').click();
  await until(() => files.length);
  out.shot = files[0]; out.closedAfterShot = !$('dialog.camera'); out.liveAfterShot = live();

  // 2. Галерея
  openCamera(() => input);
  await until(() => !$('.camera-shoot').disabled);
  $('.camera-gallery').click();
  out.gallery = { clicks, closed: !$('dialog.camera'), live: live() };

  // 3. ✕
  openCamera(input);
  await until(() => !$('.camera-shoot').disabled);
  $('.camera-close').click();
  out.closeBtn = { closed: !$('dialog.camera'), live: live() };

  // 4. Нет доступа
  deny = true; openCamera(input);
  await until(() => !$('.camera-msg').hidden);
  out.denied = { msg: $('.camera-msg').textContent, shootHidden: $('.camera-shoot').hidden };
  $('.camera-gallery').click();
  out.denied.clicks = clicks; out.denied.closed = !$('dialog.camera');

  // 5. Заблокированный input
  input.disabled = true; openCamera(input);
  out.disabledNoDialog = !$('dialog.camera');
  out.errors = errors;
  rep('RESULT ' + JSON.stringify(out));
} catch (e) { rep('RESULT ' + JSON.stringify({ fail: String(e.stack || e), errors })); }
</script>'''


def main():
    if not Path(CHROME).exists():
        print('SKIP: нет Chrome (переменная CHROME)')
        return
    with tempfile.TemporaryDirectory(prefix='pokedex-camera-') as tmp:
        tmp = Path(tmp)
        (tmp / 'web').symlink_to(ROOT / 'web')
        (tmp / 'cam.html').write_text(PAGE)
        srv = Server(tmp)
        proc = subprocess.Popen([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                 '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
                                 f'--user-data-dir={tmp / "profile"}', f'http://127.0.0.1:{srv.port}/cam.html'],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            end = time.time() + 40
            while time.time() < end and not srv.results:
                time.sleep(0.1)
        finally:
            proc.kill(); srv.httpd.shutdown()
    assert srv.results, 'нет ответа от страницы'
    r = json.loads(srv.results[0][len('RESULT '):])
    assert not r.get('fail') and not r.get('errors'), r
    assert r['openAtOnce'], 'видоискатель должен открываться сразу'
    assert r['liveBefore'] >= 1
    assert r['shot']['type'].startswith('image/') and r['shot']['size'] > 1000, r['shot']
    assert r['closedAfterShot'] and r['liveAfterShot'] == 0, r
    assert r['gallery'] == {'clicks': 1, 'closed': True, 'live': 0}, r['gallery']
    assert r['closeBtn'] == {'closed': True, 'live': 0}, r['closeBtn']
    assert 'галере' in r['denied']['msg'] and r['denied']['shootHidden'], r['denied']
    assert r['denied']['clicks'] == 2 and r['denied']['closed'], r['denied']
    assert r['disabledNoDialog']
    print(f'PASS: камера — видоискатель сразу, снимок в input ({r["shot"]["type"]}, {r["shot"]["size"]} Б), '
          'камера выключается, «Галерея» открывает выбор, ✕, нет доступа → сообщение и галерея, заблокированный input')


if __name__ == '__main__':
    main()
