"""The share link as a QR code: the encoder in web/qr.js and the QR view of the share dialog.

Node + Python: web/qr.js encodes texts of every version 1-40 at every level; tools/qr_decode.py (an independent decoder)
reads them back without corrections; zxing-cpp (tools/.venv) decodes the same symbols when it is installed.
Chrome: create a link, open its QR, check it is the full URL only (decoded from the rendered SVG in the light and dark
themes and from the "Save image" PNG by our decoder, zxing-cpp and the browser BarcodeDetector where Chrome has one), dark
modules on white in both themes, full screen, Back; an expired link has no QR; offline, Send a link and the last known
list open without network requests and the cached link still shows its QR; a revoked link leaves the cache and has no QR offline.
"""
import base64, json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

sys.path.insert(0, str(ROOT / 'tools'))
from qr_decode import BLOCKS, ECC, decode_grid, sample_image  # noqa: E402

VENV = ROOT / 'tools/.venv/bin/python'


def zxing(pngs):
    """Decodes PNG bytes with zxing-cpp from tools/.venv; None when it is not installed (required in CI)."""
    probe = VENV.exists() and subprocess.run([str(VENV), '-c', 'import zxingcpp, PIL'], capture_output=True).returncode == 0
    if not probe:
        if os.environ.get('CI'):
            raise AssertionError('zxing-cpp is missing from tools/.venv (tools/requirements.txt)')
        return None
    script = ('import base64, io, json, sys, zxingcpp\nfrom PIL import Image\n'
              'out = []\nfor b in json.load(sys.stdin):\n'
              '    r = zxingcpp.read_barcodes(Image.open(io.BytesIO(base64.b64decode(b))).convert("L"))\n'
              '    out.append([x.text for x in r if x.format == zxingcpp.BarcodeFormat.QRCode])\nprint(json.dumps(out))')
    done = subprocess.run([str(VENV), '-c', script], input=json.dumps([base64.b64encode(p).decode() for p in pngs]),
                          capture_output=True, text=True, check=True)
    return json.loads(done.stdout)


# ---------- the encoder against the independent decoder ----------
NODE = r'''
import { qrEncode, qrSvg, centerPad } from './web/qr.js';
const out = [];
const sample = 'https://poke.zifter.dev/shared#Ab9_-é/' ;
for (const level of ['L', 'M', 'Q', 'H']) {
  const seen = new Set();
  for (let len = 1; ; len += len < 60 ? 1 : 7) {
    const text = sample.repeat(200).slice(0, len);
    let q;
    try { q = qrEncode(text, level); } catch (error) { if (!(error instanceof RangeError)) throw error; break; }
    if (seen.has(q.version)) continue;
    seen.add(q.version);
    out.push({ level, text, version: q.version, rows: q.modules.map(row => row.map(dark => dark ? 1 : 0).join('')) });
  }
}
let tooLong = false;
try { qrEncode('x'.repeat(3000), 'L'); } catch (error) { tooLong = error instanceof RangeError; }
const svg = qrSvg('https://poke.zifter.dev/shared#' + 'Z'.repeat(22), { label: '<"Trades">' });
console.log(JSON.stringify({ out, tooLong, svg, pad: [21, 41, 57, 177].map(centerPad) }));
'''
result = json.loads(subprocess.run(['node', '--input-type=module'], input=NODE, cwd=ROOT, text=True, check=True,
                                   capture_output=True).stdout)
symbols = result['out']
for level in 'LMQH':
    assert sorted(s['version'] for s in symbols if s['level'] == level) == list(range(1, 41)), f'{level}: not every version'
for s in symbols:
    text, fixed = decode_grid(s['rows'])
    assert text == s['text'] and fixed == 0, (s['level'], s['version'])
assert result['tooLong'], 'a text over version 40 must throw a RangeError'
assert 'aria-label="&#60;&#34;Trades&#34;&#62;"' in result['svg'], 'the label is escaped'
for pad, size in zip(result['pad'], [21, 41, 57, 177]):
    assert pad['n'] % 2 == 1 and 0.2 <= pad['n'] / size <= 0.27 or pad['n'] == 5, (size, pad)
print(f'PASS: web/qr.js — {len(symbols)} symbols (versions 1-40, levels L/M/Q/H) decode back with tools/qr_decode.py', flush=True)

zx_symbols = [s for s in symbols if s['version'] in (1, 2, 6, 7, 10, 14, 20, 27, 32, 40)]
script = ('import base64, io, json, sys\nfrom PIL import Image\nout = []\nfor rows in json.load(sys.stdin):\n'
          '    n = len(rows); img = Image.new("L", ((n + 8) * 3,) * 2, 255)\n'
          '    for y, r in enumerate(rows):\n        for x, c in enumerate(r):\n'
          '            if c == "1": img.paste(0, ((x + 4) * 3, (y + 4) * 3, (x + 5) * 3, (y + 5) * 3))\n'
          '    b = io.BytesIO(); img.save(b, "PNG"); out.append(base64.b64encode(b.getvalue()).decode())\nprint(json.dumps(out))')
if VENV.exists() and subprocess.run([str(VENV), '-c', 'import PIL'], capture_output=True).returncode == 0:
    rendered = subprocess.run([str(VENV), '-c', script], input=json.dumps([s['rows'] for s in zx_symbols]),
                              capture_output=True, text=True, check=True)
    decoded = zxing([base64.b64decode(b) for b in json.loads(rendered.stdout)])
    if decoded is not None:
        for s, texts in zip(zx_symbols, decoded):
            assert texts == [s['text']], (s['level'], s['version'], texts)
        print(f'PASS: zxing-cpp decodes {len(zx_symbols)} symbols of web/qr.js (versions 1-40)', flush=True)
    else:
        print('SKIP: zxing-cpp is not installed in tools/.venv')
else:
    print('SKIP: no tools/.venv with Pillow for the zxing check')

# ---------- Chrome: the QR view of the share dialog ----------
OWNER = r"""
<script type="module">
import { S, setMeta, getMeta } from './core.js';
const nativeFetch = window.fetch;
const links = [];
let calls = 0;
window.fetch = async (url, opts) => {
  if (url === './api/catalog') return Response.json({ok:true, catalogCols:['card_id','name','set_id','number','dex','updated_at'],
    catalog:[['demo-1','Pikachu','demo','1','25',100]], sets:[], dex:[[25,'Pikachu',1]], packs:[]});
  if (!String(url).startsWith('https://script.google.com/')) return nativeFetch(url, opts);
  calls++;
  if (!navigator.onLine) throw TypeError('offline');
  const data = JSON.parse(opts.body);
  if (data.op === 'create') links.push({id:crypto.randomUUID(), name:data.name, expires:null});
  if (data.op === 'revoke') links.splice(links.findIndex(row => row.id === data.id), 1);
  return Response.json({ok:true, expiry:true, reissue:true, links, trades:[], id: data.op === 'create' ? links.at(-1).id : undefined});
};
const $ = selector => document.querySelector(selector);
const post = body => nativeFetch('/result', {method:'POST', body});
async function until(test, what = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error('timeout: ' + what);
}
const toDataUrl = blob => new Promise(resolve => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
// The on-screen SVG with its computed colours inlined (the page CSS does not travel with a serialized SVG), rasterized.
async function rendered(svg, px = 8) {
  const clone = svg.cloneNode(true);
  const live = [svg, ...svg.querySelectorAll('*')], copies = [clone, ...clone.querySelectorAll('*')];
  live.forEach((node, i) => {
    const style = getComputedStyle(node);
    copies[i].setAttribute('fill', style.fill);
    copies[i].setAttribute('stroke', style.stroke);
  });
  return raster(new Blob([new XMLSerializer().serializeToString(clone)], {type:'image/svg+xml'}), Number(svg.viewBox.baseVal.width) * px);
}
async function raster(blob, side) {
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  await image.decode();
  side = side || image.naturalWidth;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, side, side);
  const rgba = ctx.getImageData(0, 0, side, side).data, gray = new Uint8Array(side * side);
  for (let i = 0; i < gray.length; i++) gray[i] = Math.round(rgba[i * 4] * .299 + rgba[i * 4 + 1] * .587 + rgba[i * 4 + 2] * .114);
  let detector = null;
  if ('BarcodeDetector' in window) {
    try {
      const formats = await BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) detector = (await new BarcodeDetector({formats:['qr_code']}).detect(canvas)).map(code => code.rawValue);
    } catch { detector = null; }
  }
  let binary = '';
  for (let i = 0; i < gray.length; i += 8192) binary += String.fromCharCode(...gray.subarray(i, i + 8192));
  return { side, gray: btoa(binary), png: canvas.toDataURL('image/png').split(',')[1], detector };
}
try {
  await until(() => $('#homeShare'), 'share button');
  await until(() => $('#homeSearch'), 'catalog');
  await setMeta('token', 'owner');
  S.cards = [{uid:'alpha',card_id:'demo-1',name:'Pikachu',qty:1,number:'1',set_name:'Test',variant:'normal'}];
  $('nav [data-tab=home]').click();
  $('#homeShare').click();
  await until(() => $('[data-share=links]'), 'chooser');
  $('[data-share=new]').click();
  await until(() => $('#sharePanel form'), 'share form');
  const form = $('#sharePanel form');
  form.elements.title.value = 'QR trades';
  form.requestSubmit();
  await until(() => $('.share-ready [data-qr-new]'), 'created link');
  const url = $('.share-ready a').href;
  $('.share-ready [data-qr-new]').click();
  await until(() => !$('.share-qr').hidden && $('.share-qr svg'), 'QR view');
  const box = $('.share-qr');
  if (!form.hidden || !$('.share-library').hidden || !$('.share-ready').hidden) throw Error('the QR replaces the panel');
  if ($('.qr-name').textContent !== 'QR trades' || !$('.qr-hint').textContent.trim()) throw Error('title and hint under the code');
  if (!box.querySelector('svg').getAttribute('aria-label').includes('QR trades')) throw Error('svg label');
  if (box.querySelector('svg').getBoundingClientRect().width < 280) throw Error('the code is too small to scan: ' + box.querySelector('svg').getBoundingClientRect().width);
  if (document.documentElement.scrollWidth > innerWidth) throw Error('QR view overflows');
  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme;
    const fill = sel => getComputedStyle(box.querySelector(sel)).fill;
    if (fill('.qr-light') !== 'rgb(255, 255, 255)' || fill('.qr-dark') !== 'rgb(17, 20, 24)') throw Error(theme + ': dark modules on white ' + fill('.qr-dark'));
    if (getComputedStyle($('.qr-frame')).backgroundColor !== 'rgb(255, 255, 255)') throw Error(theme + ': white frame');
    await post('QR ' + JSON.stringify({ name: 'screen-' + theme, url, ...await rendered(box.querySelector('svg')) }));
  }
  delete document.documentElement.dataset.theme;
  box.querySelector('[data-qr-full]').click();
  await until(() => box.classList.contains('qr-full'), 'full screen');
  const rect = box.getBoundingClientRect();
  if (rect.width < document.documentElement.clientWidth - 1 || rect.height < document.documentElement.clientHeight - 1 || !box.querySelector('.qr-bright').offsetHeight) throw Error('full screen overlay ' + JSON.stringify([rect.width, rect.height, innerWidth, innerHeight, box.querySelector('.qr-bright').offsetHeight, document.fullscreenElement?.className]));
  box.querySelector('[data-qr-full]').click();
  await until(() => !box.classList.contains('qr-full'), 'leave full screen');
  let saved;
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.download) saved = this; else click.call(this); };
  box.querySelector('[data-qr-save]').click();
  await until(() => saved, 'saved image');
  HTMLAnchorElement.prototype.click = click;
  if (!saved.download.endsWith('.png')) throw Error('png name');
  await post('QR ' + JSON.stringify({ name: 'saved', url, ...await raster(await (await nativeFetch(saved.href)).blob()) }));
  box.querySelector('[data-qr-back]').click();
  await until(() => box.hidden, 'Back');
  if (!box.hidden || !form.hidden || !$('.share-library').hidden || $('.share-ready').hidden) throw Error('Back restores the panel');
  // The library row has a QR button; an expired link has it disabled.
  await until(() => $('[data-links] [data-qr]'), 'library QR');
  links.push({id: crypto.randomUUID(), name: 'Old', expires: Date.now() - 1000});
  closeDlg();
  $('#homeShare').click();
  await until(() => $('[data-share=links]'), 'chooser');
  $('[data-share=links]').click();
  await until(() => document.querySelectorAll('[data-links] [data-qr]').length === 2, 'two links');
  const rows = [...document.querySelectorAll('[data-links] .share-link')];
  if (!rows[1].querySelector('[data-qr]').disabled || rows[0].querySelector('[data-qr]').disabled) throw Error('expired link QR');
  rows[0].querySelector('[data-qr]').click();
  await until(() => $('.share-ready [data-qr-new]'), 'library preview');
  $('[data-qr-new]').click();
  await until(() => !$('.share-qr').hidden, 'library QR view');
  const cache = await getMeta('shareLinkCache');
  if (cache.links.length !== 1 || cache.links[0].url !== url) throw Error('cache ' + JSON.stringify(cache));
  closeDlg();
  // Offline: the cached link and its QR, without a single network request.
  Object.defineProperty(navigator, 'onLine', {configurable: true, value: false});
  const before = calls;
  $('#homeShare').click();
  await until(() => $('[data-share=links]'), 'chooser');
  if ($('[data-share=new]').disabled || $('[data-share=near]').disabled) throw Error('offline choices');
  // Send a link opens offline from local state: the whole form, no request until Create link.
  $('[data-share=new]').click();
  await until(() => $('#sharePanel form') && !$('#sharePanel form').hidden, 'offline form');
  if ($('#sharePanel [data-expiry]').hidden || calls !== before) throw Error('offline form needs the network');
  $('[data-share-back]').click();
  await until(() => $('[data-share=links]'), 'chooser again');
  // My links: the last known list at once, with the "may be outdated" note and Retry.
  $('[data-share=links]').click();
  await until(() => $('#sharePanel [data-qr]') && !$('[data-outdated]').hidden, 'offline list');
  if (document.querySelectorAll('#sharePanel [data-qr]').length !== 2 || !$('[data-outdated] [data-retry]')) throw Error('offline list');
  $('#sharePanel [data-qr]').click();
  await until(() => $('.share-ready [data-qr-new]'), 'offline preview');
  $('.share-ready [data-qr-new]').click();
  await until(() => $('.share-qr svg'), 'offline QR');
  if (calls !== before) throw Error('network request offline');
  await post('QR ' + JSON.stringify({ name: 'offline', url, ...await rendered($('.share-qr svg')) }));
  closeDlg();
  // Revoked: gone from the cache, so offline there is no QR for it.
  delete navigator.onLine;
  $('#homeShare').click();
  await until(() => $('[data-share=links]'), 'chooser');
  $('[data-share=links]').click();
  await until(() => $('[data-stop]'), 'online list');
  window.confirm = () => true;
  $('[data-stop]').click();
  await until(() => document.querySelectorAll('[data-stop]').length === 1, 'revoked');
  if ((await getMeta('shareLinkCache')).links.length) throw Error('revoked link stays in the cache');
  closeDlg();
  Object.defineProperty(navigator, 'onLine', {configurable: true, value: false});
  $('#homeShare').click();
  await until(() => $('[data-share=links]'), 'chooser');
  $('[data-share=links]').click();
  await until(() => $('#sharePanel').textContent.trim() && !$('#sharePanel').textContent.includes('…'), 'offline message');
  if ($('#sharePanel [data-qr]:not([disabled])')) throw Error('a revoked link has a QR offline');
  await post('RESULT OK');
} catch (e) { await post('RESULT ' + e.stack); }
</script>
"""

if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    (web / 'qr.html').write_text('<iframe width="390" height="844" src="index.html"></iframe>')
    path = web / 'index.html'
    path.write_text(path.read_text().replace('</body>', OWNER + '</body>'))
    server = Server(root)
    try:
        captures = {}
        for page in ['/web/index.html', '/web/qr.html']:
            result = server.run(page, root / ('profile' + page.replace('/', '_')), timeout=60)
            assert result == 'RESULT OK', f'{page}: {result}'
            for body in server.results:
                if body.startswith('QR '):
                    item = json.loads(body[3:])
                    captures[page + ' ' + item['name']] = item
    finally:
        server.httpd.shutdown()

assert len(captures) == 8, sorted(captures)
detector = 0
for name, item in captures.items():
    gray, side = base64.b64decode(item['gray']), item['side']
    text, fixed = decode_grid(sample_image(lambda x, y: gray[y * side + x], side, side))
    assert text == item['url'], f'{name}: our decoder read {text!r}'
    size = len(sample_image(lambda x, y: gray[y * side + x], side, side))
    version = (size - 17) // 4
    capacity = BLOCKS['H'][version - 1] * (ECC['H'][version - 1] // 2)
    assert fixed <= capacity * 0.5, f'{name}: the centre mark costs {fixed} of {capacity} correctable codewords'
    if item['detector'] is not None:
        assert item['detector'] == [item['url']], f'{name}: BarcodeDetector read {item["detector"]}'
        detector += 1
decoded = zxing([base64.b64decode(item['png']) for item in captures.values()])
if decoded is not None:
    for (name, item), texts in zip(captures.items(), decoded):
        assert texts == [item['url']], f'{name}: zxing read {texts}'
print(f'PASS: Chrome — the share QR (level H, centre mark) holds only the link URL: {len(captures)} renders (light, dark, saved PNG, offline) '
      f'decoded by tools/qr_decode.py{", zxing-cpp" if decoded is not None else ""}'
      f'{f" and BarcodeDetector ({detector})" if detector else ""}; full screen, Back, expired, offline cache and revoke')
