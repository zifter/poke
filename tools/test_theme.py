"""The dark theme: the web/theme.css palettes, the inline theme script on all pages, choosing a theme and no flash.

Python: the dark palette is written the same for the system and the chosen theme, every token has a pair; each page
includes theme.css, color-scheme and theme-color for both themes and one and the same <script data-theme-boot>,
its hash is in the CSP in web/_headers; the styles have no hardcoded colors outside places dark in any theme (camera, viewer, binder pages).
Node: web/theme.js (choice → resulting theme, applying, meta theme-color) and the inline script itself on a fake document;
the theme survives the encryption of the shared settings.
Chrome: before the first render (the first script in <body>, before the modules) the background is already in the right theme — a dark/light system,
a "Dark"/"Light" choice over the system; the switch in settings changes the theme without a reload and remembers the choice.
"""
import base64, hashlib, http.server, json, re, shutil, subprocess, tempfile, threading, time
from pathlib import Path

from jsbundle import js
from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome

WEB = ROOT / 'web'

# ---------- theme.css ----------
css = (WEB / 'theme.css').read_text()


def tokens(block):
    return dict(re.findall(r'(--[a-z-]+):\s*([^;]+);', block))


light = tokens(re.search(r'^:root \{(.*?)\n\}', css, re.S | re.M).group(1))
system_dark = re.search(r':root:not\(\[data-theme=light\]\) \{(.*?)\n  \}', css, re.S).group(1)
chosen_dark = re.search(r':root\[data-theme=dark\] \{(.*?)\n\}', css, re.S).group(1)
assert tokens(system_dark) == tokens(chosen_dark), 'dark palette: the system and chosen theme blocks differ'
assert set(light) == set(tokens(chosen_dark)), f'tokens without a pair: {set(light) ^ set(tokens(chosen_dark))}'
assert 'color-scheme: dark' in system_dark and 'color-scheme: dark' in chosen_dark
print(f'PASS: theme.css — {len(light)} tokens in the light and dark palettes, the dark one written the same twice', flush=True)

# ---------- pages: theme.css, meta, the inline script and its hash in the CSP ----------
index = (WEB / 'index.html').read_text()
boot = re.search(r'<script data-theme-boot>(.*?)</script>', index).group(1)
digest = base64.b64encode(hashlib.sha256(boot.encode()).digest()).decode()
headers = (WEB / '_headers').read_text()
csps = [line for line in headers.splitlines() if line.strip().startswith('Content-Security-Policy:')]
assert csps and all(f"'sha256-{digest}'" in line for line in csps), 'the theme script hash is not in the CSP in web/_headers'
pages = [WEB / 'index.html', WEB / 'shared.html', WEB / 'about.html', WEB / 'studio.html', *WEB.glob('*/index.html'), *WEB.glob('*/rights/index.html')]
pages = [p for p in pages if p.parent.name != 'move']
for page in pages:
    html = page.read_text()
    name = page.relative_to(WEB)
    assert re.findall(r'<script data-theme-boot>(.*?)</script>', html) == [boot], f'{name}: no inline theme script or it differs'
    assert re.search(r'<link rel="stylesheet" href="(\./|\.\./|\.\./\.\./)?theme\.css">', html), f'{name}: no theme.css'
    assert '<meta name="color-scheme" content="light dark">' in html, name
    assert 'media="(prefers-color-scheme: light)"' in html and 'media="(prefers-color-scheme: dark)"' in html, f'{name}: theme-color for both themes'
    head = html.split('</head>')[0]
    assert head.index('data-theme-boot') < head.index('theme.css'), f'{name}: the theme script goes before the styles'
    assert '<script' not in html.split('<script data-theme-boot>')[0], f'{name}: the theme script goes first among scripts'
sw = (WEB / 'sw.js').read_text()
assert "'theme.css'" in sw and "'theme.js'" in sw, 'theme.css and theme.js must be in SHELL_FILES (offline)'

# Hardcoded colors only where things are dark in any theme: the camera, the full-screen viewer, binder pages and pockets.
FIXED = ('dialog.camera', '.camera', '.flat-page', '.pocket', '.binder-spine', 'dialog.viewer', '.viewer', '.tile-action[aria-pressed]::after')
COLOR = re.compile(r'#[0-9a-fA-F]{3,8}\b|rgba?\(|\bwhite\b(?!-)|\bblack\b')
styles = {'index.html <style>': index.split('<style>')[1].split('</style>')[0],
          'gallery.css': (WEB / 'gallery.css').read_text(), 'promo.css': (WEB / 'promo.css').read_text(),
          'studio.css': (WEB / 'studio.css').read_text(),
          'shared.html <style>': (WEB / 'shared.html').read_text().split('<style>')[1].split('</style>')[0]}
for name, text in styles.items():
    for rule in re.findall(r'([^{}]+)\{([^{}]*)\}', re.sub(r'/\*.*?\*/', '', text, flags=re.S)):
        selector, body = rule[0].strip(), rule[1]
        if COLOR.search(body) and not selector.lstrip('@media ').startswith(FIXED) and not any(s.strip().startswith(FIXED) for s in selector.split(',')):
            raise AssertionError(f'{name}: a color without a token in "{selector[:80]}" — add a token to web/theme.css')
print(f'PASS: {len(pages)} pages — theme.css, color-scheme, theme-color for both themes and one theme script (hash in the CSP); style colors are tokens', flush=True)

# ---------- Node: theme.js and the inline script ----------
NODE = r'''
import assert from 'node:assert/strict';
import { THEMES, THEME_COLORS, normalizeTheme, resolveTheme, readTheme, applyTheme } from './web/theme.js';
const boot = process.argv[1];
function fakeDoc() {
  const attrs = new Map();
  const metas = [{ a: { name: 'theme-color', content: '#ffffff', media: '(prefers-color-scheme: light)' } },
                 { a: { name: 'theme-color', content: '#1b1e21', media: '(prefers-color-scheme: dark)' } }]
    .map(m => ({ getAttribute: k => m.a[k] ?? null, setAttribute: (k, v) => { m.a[k] = String(v); },
      get content() { return m.a.content; }, set content(v) { m.a.content = v; } }));
  return { attrs, metas, documentElement: { setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) },
    querySelectorAll: sel => { assert.equal(sel, 'meta[name=theme-color]'); return metas; } };
}
const store = init => { const m = new Map(Object.entries(init)); return { m, getItem: k => m.has(k) ? m.get(k) : null,
  setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
const broken = { getItem() { throw Error('SecurityError'); }, setItem() { throw Error('SecurityError'); }, removeItem() { throw Error('x'); } };

assert.deepEqual(THEMES, ['auto', 'light', 'dark']);
for (const v of [undefined, null, '', 'Dark', 'purple', 1]) assert.equal(normalizeTheme(v), 'auto');
assert.equal(resolveTheme('auto', true), 'dark'); assert.equal(resolveTheme('auto', false), 'light');
assert.equal(resolveTheme('light', true), 'light'); assert.equal(resolveTheme('dark', false), 'dark');
assert.equal(resolveTheme('junk', true), 'dark');
assert.equal(readTheme(store({ theme: 'dark' })), 'dark'); assert.equal(readTheme(store({ theme: 'x' })), 'auto');
assert.equal(readTheme(broken), 'auto'); assert.equal(readTheme(null), 'auto');

let doc = fakeDoc(), s = store({});
assert.equal(applyTheme('dark', { doc, storage: s }), 'dark');
assert.equal(doc.attrs.get('data-theme'), 'dark'); assert.equal(s.m.get('theme'), 'dark');
assert.deepEqual(doc.metas.map(m => m.content), [THEME_COLORS.dark, THEME_COLORS.dark]);
applyTheme('light', { doc, storage: s });
assert.equal(doc.attrs.get('data-theme'), 'light'); assert.deepEqual(doc.metas.map(m => m.content), ['#ffffff', '#ffffff']);
applyTheme('auto', { doc, storage: s });
assert.ok(!doc.attrs.has('data-theme')); assert.ok(!s.m.has('theme'));
assert.deepEqual(doc.metas.map(m => m.content), [THEME_COLORS.light, THEME_COLORS.dark], '"Auto" restores the colors by media');
applyTheme('dark', { doc, storage: broken });   // private mode: the theme applies although it is not saved
assert.equal(doc.attrs.get('data-theme'), 'dark');

// The inline <head> script: the same result as applyTheme, and it breaks nothing without storage.
const runBoot = storage => { const d = fakeDoc(); new Function('localStorage', 'document', boot)(storage, d); return d; };
for (const [saved, want] of [['dark', 'dark'], ['light', 'light'], [null, undefined], ['auto', undefined], ['<x>', undefined]]) {
  const d = runBoot(store(saved === null ? {} : { theme: saved }));
  assert.equal(d.attrs.get('data-theme'), want, String(saved));
  if (want) assert.deepEqual(d.metas.map(m => m.content), [THEME_COLORS[want], THEME_COLORS[want]]);
  else assert.deepEqual(d.metas.map(m => m.content), ['#ffffff', '#1b1e21']);
}
assert.equal(runBoot(broken).attrs.size, 0);
console.log('PASS: theme.js — choice → theme, applying and meta theme-color, private mode; the inline script on all values');
'''
subprocess.run(['node', '--input-type=module', '-e', NODE, boot], cwd=ROOT, check=True)

SEAL = js('web/shared-settings.js') + r'''
(async () => {
  const value = { geminiKey: '', model: 'm', noPrices: false, currency: 'EUR', theme: 'dark' };
  const back = await unseal(await seal(value, 'token-A'), 'token-A');
  if (back.theme !== 'dark') throw Error('the theme was lost in the shared settings');
  const old = await unseal(await seal({ geminiKey: '', model: 'm' }, 'token-A'), 'token-A');
  if ('theme' in old) throw Error('an old record without a theme');
  console.log('PASS: shared settings — the theme is encrypted with them; old records without a theme are read');
})().catch(e => { console.error(e); process.exit(1); });
'''
subprocess.run(['node'], input=SEAL, text=True, check=True)

# ---------- Chrome: the theme before the first render and the switch in settings ----------
PROBE = r"""<script>
// The first script in <body>: the modules have not run yet — this is what the user sees in the first frame.
window.__first = { theme: document.documentElement.dataset.theme || '', bg: getComputedStyle(document.body).backgroundColor,
  scheme: getComputedStyle(document.documentElement).colorScheme };
</script>"""

SWITCH = r"""
window.addEventListener('load', () => setTimeout(async () => {
  const send = body => fetch('/result', { method: 'POST', body: JSON.stringify(body) });
  try {
    const first = window.__first;
    if (!new URLSearchParams(location.search).has('switch')) return send({ first });
    const wait = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } throw Error('timeout'); };
    (await wait(() => document.querySelector('#gear'))).click();
    (await wait(() => document.querySelector('[data-setting=theme]'))).click();
    document.querySelector('[data-theme-pick=dark]').click();
    await new Promise(r => setTimeout(r, 300));
    const dark = { theme: document.documentElement.dataset.theme, stored: localStorage.getItem('theme'),
      bg: getComputedStyle(document.body).backgroundColor, pressed: document.querySelector('[data-theme-pick=dark]').getAttribute('aria-pressed'),
      metas: [...document.querySelectorAll('meta[name=theme-color]')].map(m => m.content) };
    const { getMeta } = await import('./core.js');
    const shared = (await getMeta('sharedSettings', null))?.value?.theme;
    document.querySelector('[data-theme-pick=auto]').click();
    await new Promise(r => setTimeout(r, 300));
    const auto = { theme: document.documentElement.dataset.theme || '', stored: localStorage.getItem('theme'), bg: getComputedStyle(document.body).backgroundColor };
    send({ first, dark, shared, auto });
  } catch (e) { send({ error: String(e.stack || e) }); }
}, 1500));
"""

LIGHT_BG, DARK_BG = 'rgb(242, 244, 245)', 'rgb(17, 19, 21)'


def run_chrome():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome')
        return
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        web = root / 'web'
        shutil.copytree(WEB, web)
        (web / 'sw.js').write_text('')
        (web / 'theme-probe.js').write_text(SWITCH)
        for name in ['index.html', 'en/index.html', 'shared.html']:
            page = web / name
            page.write_text(page.read_text().replace('<body>', '<body>' + PROBE + '<script src="/theme-probe.js"></script>', 1)
                            .replace('<body class="about">', '<body class="about">' + PROBE + '<script src="/theme-probe.js"></script>', 1))
        # Save the theme choice on this address and go to the page: like a user who chose a theme earlier.
        (web / 'set-theme.html').write_text("<script>const q = new URLSearchParams(location.search);"
                                            "q.get('theme') ? localStorage.setItem('theme', q.get('theme')) : localStorage.removeItem('theme');"
                                            "location.replace(q.get('to'));</script>")
        results = []

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(web), **k)

            def do_POST(self):
                n = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(n).decode()
                if self.path == '/result':
                    results.append(body)
                self.send_response(200 if self.path == '/result' else 404); self.end_headers()

            def log_message(self, *a):
                pass

        httpd = BrowserHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        port = httpd.server_address[1]

        def visit(i, system, theme, to):
            results.clear()
            scheme = {'dark': 0, 'light': 1}[system]
            proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                  f'--blink-settings=preferredColorScheme={scheme}', f'--user-data-dir={root}/profile{i}',
                                  f'http://127.0.0.1:{port}/set-theme.html?theme={theme}&to={to}'])
            try:
                end = time.time() + 40
                while time.time() < end and not results:
                    time.sleep(0.2)
            finally:
                stop_chrome(proc)
            assert results, (system, theme, to, 'the page did not answer')
            out = json.loads(results[0])
            assert 'error' not in out, out
            return out

        try:
            cases = [('light', '', LIGHT_BG), ('dark', '', DARK_BG), ('light', 'dark', DARK_BG), ('dark', 'light', LIGHT_BG)]
            i = 0
            for to in ['/index.html', '/en/', '/shared.html%23' + 'A' * 22]:
                for system, theme, bg in cases:
                    i += 1
                    first = visit(i, system, theme, to)['first']
                    want = 'dark' if bg == DARK_BG else 'light'
                    assert first['scheme'] == want and first['bg'] == bg, (to, system, theme, first)
            out = visit(i + 1, 'light', '', '/index.html%3Fswitch=1')
            assert out['dark']['theme'] == 'dark' and out['dark']['stored'] == 'dark' and out['dark']['bg'] == DARK_BG, out
            assert out['dark']['pressed'] == 'true' and out['dark']['metas'] == ['#1b1e21', '#1b1e21'], out
            assert out['shared'] == 'dark', 'the theme choice is in the shared settings'
            assert out['auto'] == {'theme': '', 'stored': None, 'bg': LIGHT_BG}, out
        finally:
            httpd.shutdown()
    print('PASS: Chrome — the first frame is right away in the right theme (light/dark system, a choice over the system) in the app, '
          'on a landing page and the view page; the switch in settings without a reload, the choice in localStorage and the shared settings')


run_chrome()
