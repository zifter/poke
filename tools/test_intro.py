"""The first-launch intro (web/intro.js): when it plays, the flag, and the overlay in a phone-sized Chrome.

Node: introMode() — plays once (the flag is set before playing), never with a set flag, under a service worker (an earlier visit),
on a desktop or a wide screen, on a deep link (?drive=, ?moved= set the flag; a hash does not), with storage that throws;
?intro forces it; reduced motion gets 'reduced'.
Static: the script is the first thing in <body> of index.html (before the header: no flash of the app), it is in the SW shell,
the keyframes animate only transform and opacity, colors are theme tokens.
Chrome (phone emulation, touch): the overlay is in the DOM before the header is parsed, the app renders underneath, the overlay
is gone after ~1.6 s with the flag set and no layout shift; the second load does not play; a desktop window does not play;
a tap skips; reduced motion is a short fade without moving parts.
"""
import gzip, http.server, json, re, shutil, subprocess, tempfile, threading, time, urllib.request
from pathlib import Path

from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome

WEB = ROOT / 'web'
SRC = (WEB / 'intro.js').read_text()

# ---------- Node: introMode ----------
TEST = r'''
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const ctx = { URLSearchParams };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(process.argv[2], 'utf8'), ctx);
const { introMode, introPlan, KEY } = ctx.PokeIntro;
assert.equal(KEY, 'introSeen');

const store = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) };
};
const phone = { '(pointer: coarse)': true, '(max-width: 820px)': true };
const media = (over = {}) => q => !!({ ...phone, ...over })[q];
const env = (over = {}) => ({ storage: store(), matchMedia: media(), search: '', hash: '', controlled: false, ...over });

// The very first launch on a phone: plays, the flag is set before playing; the next launch does not play.
let e = env();
assert.equal(introMode(e), 'full');
assert.equal(e.storage.m.get(KEY), '1');
assert.equal(introMode(e), null);
// The landing page link (?lang=, ?install=) is still a first launch.
assert.equal(introMode(env({ search: '?lang=de&install=1' })), 'full');
// Reduced motion: a quick fade instead.
assert.equal(introMode(env({ matchMedia: media({ '(prefers-reduced-motion: reduce)': true }) })), 'reduced');

// Already seen.
assert.equal(introMode(env({ storage: store({ [KEY]: '1' }) })), null);
// A service worker controls the page: the app was opened on this device before (an existing user after an update) —
// remember without playing, so it never plays later either.
e = env({ controlled: true });
assert.equal(introMode(e), null);
assert.equal(e.storage.m.get(KEY), '1');
// Deep links of existing users: back from the Drive sign-in, moved from the old address.
for (const search of ['?drive=ready', '?drive=failed', '?moved=1', '?moved=drive']) {
  e = env({ search });
  assert.equal(introMode(e), null, search);
  assert.equal(e.storage.m.get(KEY), '1', search);
}
// A hash: not played, not remembered.
e = env({ hash: '#card' });
assert.equal(introMode(e), null);
assert.equal(e.storage.m.has(KEY), false);
assert.equal(introMode(env({ hash: '#' })), 'full');

// Not a phone: a desktop (fine pointer), a wide touch screen. Not remembered: a phone is another device anyway.
for (const over of [{ '(pointer: coarse)': false }, { '(max-width: 820px)': false }]) {
  e = env({ matchMedia: media(over) });
  assert.equal(introMode(e), null, JSON.stringify(over));
  assert.equal(e.storage.m.has(KEY), false);
}

// Storage that cannot remember: never play (it would replay on every launch).
const throwing = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
assert.equal(introMode(env({ storage: throwing })), null);
const readOnly = { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } };
assert.equal(introMode(env({ storage: readOnly })), null);
assert.equal(introMode(env({ storage: null })), null);
assert.equal(introMode(env({ storage: throwing, search: '?intro' })), null);

// ?intro forces it over the flag, the service worker and a desktop; reduced motion still wins.
assert.equal(introMode(env({ search: '?intro', storage: store({ [KEY]: '1' }), controlled: true,
  matchMedia: media({ '(pointer: coarse)': false }) })), 'full');
assert.equal(introMode(env({ search: '?intro=1', matchMedia: media({ '(prefers-reduced-motion: reduce)': true }) })), 'reduced');

// The renderer: WebGL on capable devices (4+ cores, 3+ GB or unknown memory, no data saver), CSS 3D otherwise; ?intro= overrides.
const plan = (search, cores = 8, memory, saveData = false) => introPlan({ search, cores, memory, saveData }).renderer;
assert.equal(plan(''), 'gl');
assert.equal(plan('', 8, 4), 'gl');
assert.equal(plan('', 2), 'css');
assert.equal(plan('', 8, 2), 'css');
assert.equal(plan('', 8, undefined, true), 'css');
assert.equal(introPlan({ search: '' }).renderer, 'css'); // unknown cores
assert.equal(plan('?intro=drop', 2), 'gl');
assert.equal(plan('?intro=gl', 2), 'gl');
assert.equal(plan('?intro=css'), 'css');
assert.equal(plan('?intro=nonsense'), 'gl');

// The WebGL timeline (intro-gl.js as a plain script defines PokeIntroGL): the ball settles with the button to the front,
// the button lights before the opening, the halves open, the burst, then the camera reaches the light.
const gctx = { Math, Float32Array };
vm.createContext(gctx);
vm.runInContext(fs.readFileSync(process.argv[3], 'utf8'), gctx);
const { scene, FADE_AT, END } = gctx.PokeIntroGL;
assert.ok(FADE_AT < END && END <= 2.5, 'about 2–2.5 s');
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} vs ${b}`);
{
  const v = 'drop', settled = scene(1.2), front = settled.R;
  near(settled.C[0], 0, 0.02, v + ' x'); near(settled.C[1], 0, 0.06, v + ' y');
  // The button (+z of the ball) faces the camera: the ball's z axis stays close to the world z axis.
  assert.ok(front[8] > 0.95, v + ' button to the front');
  assert.equal(scene(0.9).pulse, 0, v);
  assert.ok(scene(1.05).pulse > 0.3, v + ' pulse');
  assert.equal(scene(1.3).open, 0, v);
  assert.equal(scene(1.3).burst, 0, v);
  assert.ok(scene(1.6).open > 1, v + ' opens');
  assert.ok(scene(1.6).burst > 0.8, v + ' burst');
  assert.equal(scene(1.7).fly, 0, v);
  const end = scene(2.3);
  assert.equal(end.fly, 1, v);
  near(end.cam[2] - end.Lp[2], 0.35 * Math.cos(0.2), 0.01, v + ' camera at the light');
}
// The drop falls from above the screen, lands and bounces.
assert.ok(scene(0).C[1] > 5, 'starts above');
const ys = Array.from({ length: 95 }, (_, i) => scene(i / 100).C[1]);
assert.ok(ys.filter((y, i) => i && y < 0.01 && ys[i - 1] >= 0.01).length >= 2, 'bounces');
console.log('ok');
'''


def node_checks():
    with tempfile.TemporaryDirectory() as tmp:
        test = Path(tmp) / 'intro.test.cjs'
        test.write_text(TEST)
        out = subprocess.run(['node', str(test), str(WEB / 'intro.js'), str(WEB / 'intro-gl.js')], capture_output=True, text=True)
    assert out.returncode == 0 and out.stdout.strip() == 'ok', out.stdout + out.stderr
    print('PASS: introMode — once per device (flag before playing), not under a service worker, not on a desktop, '
          'not on deep links, never with storage that throws; ?intro forces; reduced motion', flush=True)


def static_checks():
    index = (WEB / 'index.html').read_text()
    body = index.split('<body>', 1)[1]
    assert body.lstrip().startswith('<script src="intro.js"></script>'), 'intro.js must be the first thing in <body>'
    assert '<script src="intro.js"></script>' not in (WEB / 'shared.html').read_text(), 'the view page has no intro'
    sw = (WEB / 'sw.js').read_text()
    assert "'intro.js'" in sw and "'intro-gl.js'" in sw, 'intro.js and intro-gl.js must be in SHELL_FILES (offline)'
    # Small: the 3D intro is a hand-written shader, not a library (the budget for the whole intro is far below 150 KB gzip).
    sizes = {name: len(gzip.compress((WEB / name).read_bytes())) for name in ('intro.js', 'intro-gl.js')}
    assert sizes['intro.js'] < 8000 and sizes['intro-gl.js'] < 12000, sizes
    # The CSS string of intro.js, joined back from its quoted lines.
    css = ''.join(re.findall(r"'([^']*)'", SRC.split('var CSS = [', 1)[1].split('].join', 1)[0]))
    # Composite-only motion: every keyframe declares only transform, opacity or a per-keyframe timing function.
    frames = []
    for m in re.finditer(r'@keyframes [\w-]+\{', css):
        depth, i = 1, m.end()
        while depth:
            depth += {'{': 1, '}': -1}.get(css[i], 0)
            i += 1
        frames.append(css[m.end():i - 1])
    assert len(frames) >= 15, frames
    for block in frames:
        for prop in re.findall(r'([a-z-]+):', re.sub(r'\([^)]*\)', '', block)):
            assert prop in ('transform', 'opacity', 'animation-timing-function'), f'non-composite keyframe property: {prop}'
    # No hardcoded colors: tokens only (theme.css has --intro-glow in both palettes, tools/test_theme.py checks the pairs).
    assert not re.search(r'#[0-9a-fA-F]{3,8}\b|rgba?\(|(?<!-)\bwhite\b(?!-)|(?<!-)\bblack\b', css), 'intro colors must be theme tokens'
    assert '--intro-glow' in (WEB / 'theme.css').read_text()
    print(f'PASS: intro.js is first in <body> of the app only, both files in the SW shell ({sizes} bytes gzip); '
          'keyframes are transform/opacity; colors are tokens', flush=True)


# ---------- Chrome: phone emulation ----------
# Recorded on every new document: whether the overlay was already in the DOM when the header arrived (no flash of the app).
WATCH = r'''
(() => {
  const mo = new MutationObserver(() => {
    const header = document.querySelector('body > header');
    if (header && window.__introAtHeader === undefined) {
      window.__introAtHeader = !!document.querySelector('.intro');
      mo.disconnect();
    }
  });
  mo.observe(document, { childList: true, subtree: true });
})();
'''
PHONE = {'width': 390, 'height': 844, 'deviceScaleFactor': 3, 'mobile': True}
UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'


def chrome_checks():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome')
        return
    from browser_bench import CDP
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        web = root / 'web'
        shutil.copytree(WEB, web)
        (web / 'sw.js').write_text('')

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(web), **k)

            def log_message(self, *a):
                pass

        httpd = BrowserHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        port = httpd.server_address[1]

        def browser(i, phone=True, reduced=False):
            prof = root / f'profile{i}'
            proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', '--no-default-browser-check',
                                  f'--user-data-dir={prof}', '--remote-debugging-port=0', 'about:blank'])
            active = prof / 'DevToolsActivePort'
            end = time.time() + 30
            while time.time() < end and not (active.exists() and active.read_text().count('\n') >= 1):
                time.sleep(0.1)
            dport = active.read_text().split('\n')[0].strip()
            pages = json.load(urllib.request.urlopen(f'http://127.0.0.1:{dport}/json', timeout=10))
            cdp = CDP(next(p for p in pages if p['type'] == 'page')['webSocketDebuggerUrl'])
            cdp.call('Page.enable')
            cdp.call('Page.addScriptToEvaluateOnNewDocument', source=WATCH)
            if phone:
                cdp.call('Emulation.setDeviceMetricsOverride', **PHONE)
                cdp.call('Emulation.setTouchEmulationEnabled', enabled=True, maxTouchPoints=5)
                cdp.call('Emulation.setUserAgentOverride', userAgent=UA)
            if reduced:
                cdp.call('Emulation.setEmulatedMedia', features=[{'name': 'prefers-reduced-motion', 'value': 'reduce'}])
            return proc, cdp

        def ev(cdp, expr):
            r = cdp.call('Runtime.evaluate', expression=expr, returnByValue=True, awaitPromise=True)
            assert 'exceptionDetails' not in r, r
            return r['result'].get('value')

        def load(cdp, path):
            cdp.call('Page.navigate', url=f'http://127.0.0.1:{port}{path}')
            end = time.time() + 10
            while time.time() < end and ev(cdp, 'window.__introAtHeader === undefined'):
                time.sleep(0.02)

        state = '''({ intro: !!document.querySelector('.intro'), style: [...document.querySelectorAll('style')].some(s => s.textContent.includes('i3-lid')),
          flag: localStorage.getItem('introSeen'), atHeader: window.__introAtHeader, view: (document.querySelector('#view')?.textContent || '').trim().length,
          header: JSON.stringify(document.querySelector('body > header').getBoundingClientRect()),
          anim: document.querySelector('.intro') ? getComputedStyle(document.querySelector('.intro')).animationName : '',
          parts: document.querySelector('.i3-top') ? getComputedStyle(document.querySelector('.i3-top')).animationName : '',
          renderer: document.querySelector('.intro')?.dataset.renderer || '', stats: PokeIntro.stats || null, fallback: PokeIntro.fallback || null })'''

        def until_gone(cdp, limit):
            start = time.time()
            while time.time() - start < limit and ev(cdp, "!!document.querySelector('.intro')"):
                time.sleep(0.03)
            return time.time() - start
        try:
            # The first launch on a phone: the overlay covers the app before its header is parsed, the app boots underneath.
            proc, cdp = browser(1)
            try:
                load(cdp, '/index.html')
                start = time.time()
                first = ev(cdp, state)
                assert first['intro'] and first['atHeader'] is True and first['flag'] == '1', first
                time.sleep(0.9)
                mid = ev(cdp, state)
                assert mid['intro'] and mid['view'] > 0, ('the app renders underneath the overlay', mid)
                took = 0.9 + until_gone(cdp, 5)
                after = ev(cdp, state)
                assert not after['intro'] and not after['style'], after
                assert 1.8 < took < 4.6, f'the intro took {took:.2f} s ({after})'
                assert after['header'] == mid['header'], ('no layout shift', mid['header'], after['header'])
                # The second launch: never again.
                load(cdp, '/index.html')
                again = ev(cdp, state)
                assert not again['intro'] and again['atHeader'] is False, again
            finally:
                cdp.close(); stop_chrome(proc)

            # A desktop window: no intro, no flag.
            proc, cdp = browser(2, phone=False)
            try:
                load(cdp, '/index.html')
                out = ev(cdp, state)
                assert not out['intro'] and out['flag'] is None, out
            finally:
                cdp.close(); stop_chrome(proc)

            # The CSS 3D version (no WebGL, a weak device): the layered ball, about 2.3 s.
            proc, cdp = browser(5)
            try:
                load(cdp, '/index.html?intro=css')
                start = time.time()
                out = ev(cdp, state)
                assert out['renderer'] == 'css' and out['anim'] == 'intro-out' and out['parts'] == 'i3-lid', out
                until_gone(cdp, 4)
                took = time.time() - start
                assert 2.0 < took < 3.3, f'the CSS intro took {took:.2f} s'
            finally:
                cdp.close(); stop_chrome(proc)

            # WebGL (forced): either it renders to the end in a worker (frame stats) or it falls back to CSS for a
            # known reason (no WebGL in this Chrome, too slow, a late first frame); the app is uncovered either way.
            gl_note = ''
            variant = 'drop'
            proc, cdp = browser(6)
            try:
                load(cdp, f'/index.html?intro={variant}')
                took = until_gone(cdp, 5)
                out = ev(cdp, state)
                assert not out['intro'] and took < 4.6, (variant, took, out)
                assert out['stats'] or out['fallback'] in ('nogl', 'slow', 'late'), out
                if out['stats']:
                    assert out['stats']['frames'] > 30, out
                gl_note += f" {variant}: {('median %.1f ms' % out['stats']['median']) if out['stats'] else 'fallback ' + out['fallback']}"
            finally:
                cdp.close(); stop_chrome(proc)

            # A tap anywhere skips: the overlay is gone well before the full run.
            proc, cdp = browser(3)
            try:
                load(cdp, '/index.html')
                time.sleep(0.3)
                start = time.time()
                cdp.call('Input.dispatchTouchEvent', type='touchStart', touchPoints=[{'x': 195, 'y': 600}])
                cdp.call('Input.dispatchTouchEvent', type='touchEnd', touchPoints=[])
                while time.time() - start < 2 and ev(cdp, "!!document.querySelector('.intro')"):
                    time.sleep(0.03)
                took = time.time() - start
                assert took < 0.7, f'the skip took {took:.2f} s'
            finally:
                cdp.close(); stop_chrome(proc)

            # Reduced motion: only the overlay fades, the ball does not move, it is short.
            proc, cdp = browser(4, reduced=True)
            try:
                load(cdp, '/index.html')
                start = time.time()
                out = ev(cdp, state)
                assert out['intro'] and out['anim'] == 'intro-fade' and out['parts'] == 'none' and out['renderer'] == 'css', out
                until_gone(cdp, 2)
                took = time.time() - start
                assert took < 1.0, f'the reduced intro took {took:.2f} s'
            finally:
                cdp.close(); stop_chrome(proc)
        finally:
            httpd.shutdown()
    print('PASS: Chrome at 390 px — the overlay is up before the header, the app renders underneath, gone in ~2.3 s '
          'with no layout shift, never again; no intro on a desktop; the CSS 3D version; WebGL (' + gl_note.strip() + '); '
          'a tap skips; reduced motion is a short fade', flush=True)


node_checks()
static_checks()
chrome_checks()
