"""Security headers (web/_headers), robots/sitemap, the error report and product events.

Node: /api/event (parsing, filtering, writing to Analytics Engine, the limit), /api/health.
Python: each inline handler in web/*.js has a hash in the CSP; robots and sitemap are in place.
Chrome: index, the /en/ landing page and shared under the _headers headers without CSP violations (including handlers), the report goes in one beacon.
"""
import base64, hashlib, http.server, pathlib, re, shutil, subprocess, tempfile, threading

from test_upgrade import CHROME, ROOT, BrowserHTTPServer, launch_chrome, stop_chrome

WEB = ROOT / 'web'

# ---------- _headers: rules and handler hashes ----------
def parse_headers(text):
    rules, current = [], None
    for line in text.splitlines():
        if not line.strip() or line.startswith('#'):
            continue
        if not line.startswith(' '):
            current = (line.strip(), [])
            rules.append(current)
        else:
            current[1].append(line.strip())
    return rules

rules = parse_headers((WEB / '_headers').read_text())
csp = next(h for h in rules[0][1] if h.startswith('Content-Security-Policy:'))
handlers = set()
for path in [*WEB.glob('*.js'), *WEB.glob('*.html'), *WEB.glob('*/*.html')]:
    handlers |= set(re.findall(r'\son[a-z]+="([^"]*)"', path.read_text()))
for handler in handlers:
    digest = base64.b64encode(hashlib.sha256(handler.encode()).digest()).decode()
    assert f"'sha256-{digest}'" in csp, f'no CSP hash for the handler {handler!r} — add it to web/_headers'
for host in ['images.pokemontcg.io', 'img.poke.zifter.dev', 'generativelanguage.googleapis.com', 'challenges.cloudflare.com']:
    assert host in csp, host
assert 'Disallow: /api/' in (WEB / 'robots.txt').read_text()
assert 'https://poke.zifter.dev/en/' in (WEB / 'sitemap.xml').read_text()
print(f'PASS: the CSP has hashes of all {len(handlers)} inline handlers and the needed hosts; robots.txt and sitemap.xml')

# ---------- Worker: /api/event and /api/health ----------
NODE = r"""
import assert from 'node:assert/strict';
const { default: worker, parseEvents } = await import(process.argv[2]);
const points = [];
let hits = 0;
const env = {
  EVENTS: { writeDataPoint: p => points.push(p) },
  EVENT_LIMIT: { limit: async () => ({ success: ++hits <= 3 }) },
  IMG: { head: async key => key === 'catalog/catalog.json' ? { customMetadata: { fetched_at: String(Date.now() - 2 * 36e5) } } : null },
};
const post = body => worker.fetch(new Request('https://poke.test/api/event', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), env);
const logs = []; console.log = line => logs.push(line);
let r = await post({ page: 'app', v: 'v77', lang: 'ru', events: [{ n: 'first_card', p: { cards: 1, bad: 'x' } }, { n: 'evil', p: {} }],
  errors: [{ m: 'TypeError', s: 'app.js', l: 12 }, { m: 'TypeError: secret@mail.test is undefined', s: 'https://x/app.js?t=1', l: 3 }] });
assert.equal(r.status, 204);
assert.equal(points.length, 3, 'unknown event dropped');
assert.deepEqual(points[0].indexes, ['first_card']); assert.deepEqual(points[0].doubles, [1, 1]);
assert.equal(points[1].blobs[5], 'TypeError');
assert.equal(points[2].blobs[5], 'other', 'free error text is not stored');
assert.equal(points[2].blobs[6], 'other');
assert.ok(!JSON.stringify(points).includes('secret'));
assert.ok(logs[0].includes('client_error'));
assert.equal((await post('not json')).status, 400);
assert.equal((await post({ errors: [{ m: 'x'.repeat(20000) }] })).status, 413);
assert.equal((await worker.fetch(new Request('https://poke.test/api/event'), env)).status, 405);
const before = points.length;
assert.equal((await post({ events: [{ n: 'install' }] })).status, 204);
assert.equal(points.length, before, 'over the per-IP limit: accepted silently, not written');
assert.equal(parseEvents('{"events":' + JSON.stringify(Array(50).fill({ n: 'install' })) + '}').events.length, 20);
let h = await worker.fetch(new Request('https://poke.test/api/health'), env);
assert.equal(h.status, 200); assert.equal((await h.json()).catalogAgeHours, 2);
env.IMG.head = async () => ({ customMetadata: { fetched_at: String(Date.now() - 30 * 36e5) } });
assert.equal((await worker.fetch(new Request('https://poke.test/api/health'), env)).status, 503, 'stale catalog snapshot');
env.IMG.head = async () => { throw Error('r2 down'); };
assert.equal((await worker.fetch(new Request('https://poke.test/api/health'), env)).status, 503);
console.log = console.info;
console.info('PASS: /api/event — an event allowlist, numbers only, errors to the log, a per-IP limit, size; /api/health — R2 and the snapshot age');
"""
with tempfile.TemporaryDirectory() as tmp:
    probe = pathlib.Path(tmp) / 'probe.mjs'
    probe.write_text(NODE)
    subprocess.run(['node', str(probe), str(ROOT / 'worker/index.js')], check=True)

# ---------- Chrome under the headers ----------
PROBE = r"""
const violations = [];
document.addEventListener('securitypolicyviolation', e => violations.push(e.violatedDirective + ' ' + e.blockedURI + ' ' + (e.sample || '')));
const beacons = [];
navigator.sendBeacon = (url, blob) => { beacons.push([url, blob]); return true; };
window.addEventListener('load', () => setTimeout(async () => {
  try {
    // Inline handlers the app inserts via innerHTML are allowed by hashes.
    window.closeDlg ||= () => {};
    const box = document.createElement('div');
    box.innerHTML = '<button onclick="closeDlg()">x</button><img onerror="this.remove()" src="data:,"><img onerror="this.style.visibility=\'hidden\'" src="data:,">'
      + '<span><img onload="this.parentElement.classList.add(\'loaded\')" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></span>';
    document.body.append(box);
    box.querySelector('button').click();
    await new Promise(r => setTimeout(r, 400));
    if (violations.length) throw Error('CSP: ' + violations.join(' | '));
    if (!box.querySelector('span').classList.contains('loaded')) throw Error('onload handler blocked');
    if (location.pathname.endsWith('index.html')) {
      const { reportError, track, flush } = await import('./telemetry.js');
      const { errorCode } = await import('./telemetry.js');
      if (errorCode(new TypeError('secret')) !== 'TypeError' || errorCode('x', 'unhandled:') !== 'unhandled:string') throw Error('errorCode');
      reportError('Boom at https://poke.zifter.dev/app.js?token=secret', 'https://poke.zifter.dev/app.js?x=1', 5);
      reportError(errorCode(new RangeError('token=secret')), 'https://poke.zifter.dev/app.js?x=1', 5);
      reportError(errorCode(new RangeError('token=secret')), 'https://poke.zifter.dev/app.js?x=1', 5);
      track('first_card', { cards: 1 }); track('nope');
      flush();
      const sent = beacons.find(b => b[0] === './api/event');
      if (!sent) throw Error('no beacon');
      const body = JSON.parse(await sent[1].text());
      if (body.errors.length !== 2 || JSON.stringify(body.errors).includes('secret') || body.errors[0].m !== 'Error' || body.errors[1].m !== 'RangeError' || body.errors[1].s !== 'app.js') throw Error('error report ' + JSON.stringify(body.errors));
      const beacon = document.querySelector('script[src*="cloudflareinsights"]');
      if (!beacon || beacon.src !== 'https://static.cloudflareinsights.com/beacon.min.js') throw Error('Web Analytics beacon missing or not the allowed path');
      if (body.events.map(e => e.n).join() !== 'app_open,first_card') throw Error('events ' + JSON.stringify(body.events));
      if (flush()) throw Error('second flush sent an empty batch');
    }
    if (violations.length) throw Error('CSP: ' + violations.join(' | '));
    await fetch('/result', { method: 'POST', body: 'RESULT OK' });
  } catch (e) { await fetch('/result', { method: 'POST', body: 'RESULT ' + e.stack }); }
}, 1500));
"""

def run_chrome():
    import time
    if not pathlib.Path(CHROME).exists():
        print('SKIP: no Chrome')
        return
    with tempfile.TemporaryDirectory() as tmp:
        root = pathlib.Path(tmp)
        web = root / 'web'
        shutil.copytree(WEB, web)
        (web / 'sw.js').write_text('')
        (web / 'csp-probe.js').write_text(PROBE)
        for name in ['index.html', 'en/index.html', 'shared.html']:
            page = web / name
            page.write_text(page.read_text().replace('<head>', '<head><script src="/csp-probe.js"></script>', 1))
        results = []

        class H(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *a, **k):
                super().__init__(*a, directory=str(web), **k)

            def end_headers(self):
                path = self.path.split('?')[0]
                for pattern, headers in rules:
                    regex = '^' + re.escape(pattern).replace(r'\*', '.*') + '$'
                    if re.match(regex, path):
                        for header in headers:
                            if not header.startswith('!'):
                                key, value = header.split(':', 1)
                                self.send_header(key, value.strip())
                super().end_headers()

            def do_POST(self):
                n = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(n).decode()
                if self.path == '/result':
                    results.append(body)
                self.send_response(404 if self.path != '/result' else 200); self.end_headers()

            def log_message(self, *a):
                pass

        httpd = BrowserHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            for i, page in enumerate(['/index.html', '/en/', '/shared.html#' + 'A' * 22]):
                results.clear()
                proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                         f'--user-data-dir={root}/profile{i}', f'http://127.0.0.1:{httpd.server_address[1]}{page}'])
                try:
                    end = time.time() + 30
                    while time.time() < end and not results:
                        time.sleep(0.3)
                finally:
                    stop_chrome(proc)
                assert results and results[0] == 'RESULT OK', (page, results)
        finally:
            httpd.shutdown()
    print('PASS: Chrome — index, the /en/ landing page and shared under the headers without CSP violations, handlers by hashes; one report beacon: error codes without text; Web Analytics beacon loads from its exact allowed path')

run_chrome()
