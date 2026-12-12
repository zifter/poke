"""Offline view-only collection sharing by animated QR (web/snapshot.js, web/qr-transfer.js, web/offline-share.js).

Node: the snapshot codec round trip (odd numbers, unknown variants, big quantities, a Unicode title, aggregation),
no personal fields, a newer format is refused; base45 against RFC 9285; the fountain frames rebuild the message from any
order and start with 40% of the frames lost; a corrupted frame is ignored; a 448-card collection fits a few small frames.
Python: every frame text decodes from its QR with tools/qr_decode.py and zxing-cpp (tools/.venv).
Chrome, end to end: the sender shows 448 cards as an animated QR; its frames, rendered, become a fake camera video
(MJPEG, with frames dropped); the receiver, offline, scans it through the camera screen — BarcodeDetector where Chrome
has one and jsQR — sees the read-only preview, saves it as a friend's collection, finds it again offline; no network request.
The same receiver from the Scan screen: the "Scan a QR" mode, and the card photo camera that notices a PC1: frame and
offers to switch to it; the saved collection then shows in that mode.
"""
import json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome

sys.path.insert(0, str(ROOT / 'tools'))
from qr_decode import decode_grid  # noqa: E402

VENV = ROOT / 'tools/.venv/bin/python'

NODE = r'''
import assert from 'node:assert/strict';
import { encodeSnapshot, decodeSnapshot, clipTitle, TITLE_BYTES } from './web/snapshot.js';
import { base45Encode, base45Decode, makeFrames, Assembler, parseFrame, crc32 } from './web/qr-transfer.js';
import { qrEncode } from './web/qr.js';

// base45: RFC 9285 test vectors.
const enc = s => base45Encode(new TextEncoder().encode(s));
assert.equal(enc('AB'), 'BB8');
assert.equal(enc('Hello!!'), '%69 VD92EX0');
assert.equal(enc('base-45'), 'UJCLQE7W581');
assert.equal(new TextDecoder().decode(base45Decode('QED8WEX0')), 'ietf!');
assert.throws(() => base45Decode('GGW'), /overflow/);
assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);

// The snapshot round trip.
const tricky = [
  { card_id: 'base1-58', variant: 'normal', qty: 1 }, { card_id: 'base1-58', variant: 'normal', qty: 2, note: 'x', price_eur: 9 },
  { card_id: 'base1-58', variant: 'reverse', qty: 1 }, { card_id: 'swsh12pt5gg-GG01', variant: 'holo', qty: 1 },
  { card_id: 'sv1-001', variant: 'normal', qty: 1 }, { card_id: 'sv1-1', variant: 'reverse.pokeball', qty: 30 },
  { card_id: 'svp-0', variant: 'holo.stamp-prerelease', qty: 8 }, { card_id: 'xy-p-XY01', variant: 'promo', qty: 7 },
  { card_id: 'noset', variant: 'normal', qty: 1 }, { card_id: 'sv2-5', variant: 'normal', qty: 0 },
];
const message = await encodeSnapshot({ title: '  Mia’s 🎴 trades  ', rows: tricky, day: 20434 });
const back = await decodeSnapshot(message);
assert.equal(back.title, 'Mia’s 🎴 trades');
assert.equal(back.day, 20434);
const key = r => `${r.card_id}|${r.variant}|${r.qty}`;
assert.deepEqual(back.rows.map(key).sort(), ['base1-58|normal|3', 'base1-58|reverse|1', 'swsh12pt5gg-GG01|holo|1', 'sv1-001|normal|1',
  'sv1-1|reverse.pokeball|30', 'svp-0|holo.stamp-prerelease|8', 'xy-p-XY01|promo|7', 'noset|normal|1'].sort());
assert.deepEqual(Object.keys(back.rows[0]).sort(), ['card_id', 'qty', 'variant'], 'only ids, variants and quantities');
assert.ok(!new TextDecoder().decode(message).includes('note'));
assert.equal(new TextEncoder().encode(clipTitle('é'.repeat(100))).length <= TITLE_BYTES, true);
const newer = Uint8Array.from(message); newer[0] = 2;
await assert.rejects(decodeSnapshot(newer), /newer/);
const empty = await decodeSnapshot(await encodeSnapshot({ rows: [] }));
assert.deepEqual(empty.rows, []);

// A real-size collection: 448 rows over 25 sets (catalog-like ids), most single copies.
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const sets = Array.from({ length: 25 }, (_, i) => ['sv', 'swsh', 'sm', 'xy', 'base'][i % 5] + (i + 1) + (i % 3 ? '' : 'pt5'));
const variants = ['normal', 'normal', 'normal', 'reverse', 'holo', 'reverse.pokeball', 'holo.stamp-prerelease'];
const rows = new Map();
while (rows.size < 448) {
  const set = sets[Math.floor(rnd() * sets.length)], number = rnd() < 0.05 ? 'TG' + String(Math.floor(rnd() * 30)).padStart(2, '0') : String(1 + Math.floor(rnd() * 230));
  const variant = variants[Math.floor(rnd() * variants.length)];
  rows.set(`${set}-${number}|${variant}`, { card_id: `${set}-${number}`, variant, qty: rnd() < 0.8 ? 1 : 2 + Math.floor(rnd() * 9) });
}
const big = await encodeSnapshot({ title: 'Binder', rows: [...rows.values()] });
assert.deepEqual((await decodeSnapshot(big)).rows.map(key).sort(), [...rows.values()].map(key).sort());
const frames = makeFrames(big, { id: 7 });
const version = qrEncode(frames.frame(0), 'L').version;
assert.ok(big.length < 1400 && frames.count <= 8 && version <= 10, `448 cards: ${big.length} B, ${frames.count} frames, v${version}`);

// Frame loss: random start, 40% of frames lost, any order — always the exact message.
let total = 0;
for (let trial = 0; trial < 200; trial++) {
  const f = makeFrames(big, { id: 1000 + trial });
  const assembler = new Assembler();
  let seq = Math.floor(rnd() * 40), got = 0, result;
  while (result?.state !== 'done') {
    const text = f.frame(seq++);
    if (rnd() < 0.4) continue;
    result = assembler.push(text);
    got++;
    assert.ok(got < f.count * 6, 'too many frames needed');
  }
  assert.deepEqual(result.message, big);
  total += got;
}
// Out of order and duplicated; a foreign or corrupted frame changes nothing; another message starts over.
const f = makeFrames(big, { id: 99 });
const shuffled = Array.from({ length: f.count * 3 }, (_, i) => f.frame(i)).sort(() => rnd() - 0.5);
const assembler = new Assembler();
assert.equal(assembler.push('https://poke.zifter.dev/shared#abc').state, 'ignored');
const corrupt = f.frame(0).slice(0, 30) + (f.frame(0)[30] === 'A' ? 'B' : 'A') + f.frame(0).slice(31);
assert.notEqual(assembler.push(corrupt).state, 'done');
let result;
for (const text of [...shuffled, ...shuffled]) { result = assembler.push(text); if (result.state === 'done') break; }
assert.equal(result.state, 'done');
assert.deepEqual(result.message, big);
const other = makeFrames(new Uint8Array([1, 0, 5]), { id: 5 });
assert.equal(assembler.push(other.frame(0)).state, 'done', 'a new message replaces the old one');
assert.throws(() => parseFrame('PC1:' + base45Encode(Uint8Array.from([0x50, 9, ...new Array(30).fill(0)]))), /newer/);
assert.throws(() => makeFrames(new Uint8Array(70000)), RangeError);
const texts = Array.from({ length: f.count + 2 }, (_, i) => f.frame(i));
console.log(JSON.stringify({ bytes: big.length, count: f.count, version, average: total / 200,
  frames: texts.map(text => ({ text, rows: qrEncode(text, 'L').modules.map(r => r.map(Number).join('')) })) }));
'''
out = json.loads(subprocess.run(['node', '--input-type=module'], input=NODE, cwd=ROOT, text=True, check=True, capture_output=True).stdout)
for frame in out['frames']:
    assert decode_grid(frame['rows'])[0] == frame['text'], 'qr_decode: frame text'
print(f"PASS: snapshot codec, base45 (RFC 9285), fountain frames — 448 cards = {out['bytes']} B in {out['count']} frames of QR v{out['version']}; "
      f"with 40% loss and a random start {out['average']:.1f} frames received on average; frames decode with tools/qr_decode.py", flush=True)

PIL_OK = VENV.exists() and subprocess.run([str(VENV), '-c', 'import PIL, zxingcpp'], capture_output=True).returncode == 0
if not PIL_OK and os.environ.get('CI'):
    raise AssertionError('tools/.venv needs Pillow and zxing-cpp (tools/requirements.txt)')
if PIL_OK:
    script = ('import base64, io, json, sys, zxingcpp\nfrom PIL import Image\nout = []\nfor rows in json.load(sys.stdin):\n'
              '    n = len(rows); img = Image.new("L", ((n + 8) * 4,) * 2, 255)\n'
              '    for y, r in enumerate(rows):\n        for x, c in enumerate(r):\n'
              '            if c == "1": img.paste(0, ((x + 4) * 4, (y + 4) * 4, (x + 5) * 4, (y + 5) * 4))\n'
              '    out.append([r.text for r in zxingcpp.read_barcodes(img)])\nprint(json.dumps(out))')
    decoded = json.loads(subprocess.run([str(VENV), '-c', script], input=json.dumps([f['rows'] for f in out['frames']]),
                                        capture_output=True, text=True, check=True).stdout)
    assert decoded == [[f['text']] for f in out['frames']], 'zxing: frame texts'
    print(f'PASS: zxing-cpp reads all {len(decoded)} frames unchanged', flush=True)
else:
    print('SKIP: no tools/.venv with Pillow and zxing-cpp')

if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)

# ---------- Chrome ----------
COMMON = r"""
const nativeFetch = window.fetch;
let calls = 0;
const urls = [];
const sets = Array.from({length: 25}, (_, i) => 'zt' + (i + 1));
const catalog = [];
for (const set of sets) for (let n = 1; n <= 40; n++) catalog.push([set + '-' + n, 'Card ' + set.toUpperCase() + ' ' + n, set, String(n), '', 100]);
window.fetch = async (url, opts) => {
  if (url === './api/catalog') return Response.json({ok:true, catalogCols:['card_id','name','set_id','number','dex','updated_at'],
    catalog: window.SENDER ? catalog : catalog.filter(row => row[2] !== 'zt25'), sets:[], dex:[], packs:[]});
  calls++;
  urls.push(String(url));
  if (String(url).startsWith('https://images.pokemontcg.io/')) return new Response('img');
  throw TypeError('network');
};
const $ = s => document.querySelector(s);
const post = body => nativeFetch('/result', {method:'POST', body});
async function until(test, what, tries = 400) {
  for (let i = 0; i < tries; i++) { if (test()) return; await new Promise(r => setTimeout(r, 50)); }
  throw Error('timeout: ' + (typeof what === 'function' ? what() : what));
}
"""

SENDER = r"""
<script>window.SENDER = true;</script>
<script type="module">
import { S } from './core.js';
""" + COMMON + r"""
try {
  await until(() => $('#homeSearch'), 'catalog');
  const rows = [];
  let seed = 5;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const seen = new Set();
  while (rows.length < 448) {
    const id = sets[Math.floor(rnd() * 25)] + '-' + (1 + Math.floor(rnd() * 40));
    const variant = ['normal', 'normal', 'reverse', 'holo', 'reverse.pokeball'][Math.floor(rnd() * 5)];
    if (seen.has(id + variant)) continue;
    seen.add(id + variant);
    rows.push({uid: 'u' + rows.length, card_id: id, variant, qty: rnd() < .8 ? 1 : 3, name: '', number: '', set_name: '', note: 'secret', price_eur: '12'});
  }
  S.cards = rows;
  $('nav [data-tab=home]').click();
  Object.defineProperty(navigator, 'onLine', {configurable: true, value: false});
  $('#homeShare').click();
  await until(() => $('[data-offline-show]'), 'offline block');
  $('[data-offline-show]').click();
  await until(() => $('#offlinePanel .offline-form'), 'sender form');
  const form = $('#offlinePanel .offline-form');
  form.querySelector('[value=selected]').click();
  await until(() => $('[data-picker] article'), () => 'picker ' + JSON.stringify([$('[data-picker]')?.hidden, $('[data-picker]')?.innerHTML.slice(0, 200), form.querySelector('[name=scope]:checked').value]));
  form.querySelector('[value=all]').click();
  form.querySelector('[name=title]').value = 'Mia trades';
  form.querySelector('[data-make]').click();
  await until(() => $('.share-qr svg'), 'animated qr');
  const box = $('.qr-frame'), count = Number(box.dataset.frames);
  if (count < 2 || count > 8) throw Error('frame count ' + count);
  if (document.documentElement.scrollWidth > innerWidth) throw Error('overflow');
  const pngs = [];
  let last = -1;
  // Capture enough distinct fountain frames even when jsQR repeatedly misses the same patterns in a loop.
  while (pngs.length < count * 6) {
    await until(() => Number(box.dataset.seq) !== last, 'next frame', 100);
    last = Number(box.dataset.seq);
    const svg = box.querySelector('svg');
    const clone = svg.cloneNode(true);
    [clone, ...clone.querySelectorAll('*')].forEach((node, i) => {
      const live = [svg, ...svg.querySelectorAll('*')][i];
      node.setAttribute('fill', getComputedStyle(live).fill);
    });
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], {type: 'image/svg+xml'}));
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = svg.viewBox.baseVal.width * 7;
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    pngs.push(canvas.toDataURL('image/png').split(',')[1]);
  }
  if (calls) throw Error('network requests while sending: ' + calls);
  await post('FRAMES ' + JSON.stringify({ count, pngs }));
  await post('RESULT OK');
} catch (e) { await post('RESULT ' + e.stack); }
</script>
"""

LINK_CAMERA = r"""
<script type="module">
import { qrSvg } from './qr.js';
import { collectionRoute } from './camera.js';
import { t } from './i18n.js';
""" + COMMON + r"""
try {
  const code = 'A'.repeat(22), base = 'https://poke.zifter.dev/shared#';
  const direct = 'account/12345678-1234-1234-1234-123456789abc';
  for (const hash of [code, 's.' + code, 'd/' + direct, 's/' + direct]) {
    if (collectionRoute(base + hash) !== './shared.html#' + hash) throw Error('missing link ' + hash);
  }
  for (const bad of ['http://poke.zifter.dev/shared#', 'https://poke.zifter.dev.example/shared#',
      'https://poke.zifter.dev@other.example/shared#', 'https://poke.zifter.dev/other#', base + '!', base + code + '/']) {
    if (collectionRoute(bad + code)) throw Error('accepted ' + bad);
  }
  await until(() => $('#homeSearch'), 'catalog');
  const photo = location.hash === '#photo';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 600;
  async function display(text) {
    const image = new Image();
    const svg = qrSvg(text, {colors:{light:'white', dark:'black', eye:'black'}});
    image.src = URL.createObjectURL(new Blob([svg], {type:'image/svg+xml'}));
    await image.decode();
    canvas.getContext('2d').drawImage(image, 0, 0, 600, 600);
    URL.revokeObjectURL(image.src);
  }
  delete window.BarcodeDetector;
  let online = false;
  Object.defineProperty(navigator, 'onLine', {get: () => online});
  navigator.mediaDevices.getUserMedia = async () => {
    setInterval(() => canvas.getContext("2d").drawImage(canvas, 0, 0), 100);
    return canvas.captureStream(10);
  };
  await display('https://example.org/shared#' + code);
  $('nav [data-tab=scan]').click();
  await until(() => $('#camBtn'), 'photo first');
  if (photo) $('#camBtn').click();
  else {
    $('[data-mode=friend]').click();
    $('[data-offline-scan]').click();
  }
  await until(() => $('.camera video')?.readyState >= 2, 'video');
  await new Promise(r => setTimeout(r, 900));
  const offer = $('.camera-offer');
  if (!offer.hidden) throw Error('foreign QR offer');
  await display(photo ? base + code : 'https://cards.zifter.dev/shared#s.' + code);
  await until(() => !offer.hidden && offer.textContent === t('camera.linkOffline'), 'offline link');
  offer.click();
  if (!offer.isConnected) throw Error('opened offline');
  online = true;
  await until(() => offer.textContent === t('camera.openCollection'), 'online offer');
  offer.click();
} catch (e) { await post('RESULT ' + e.stack); }
</script>
"""

RECEIVER = r"""
<script type="module">
import { S, getMeta } from './core.js';
""" + COMMON + r"""
try {
  await until(() => $('#homeSearch'), 'catalog');
  if (location.hash === '#jsqr') delete window.BarcodeDetector;
  const native = typeof window.BarcodeDetector === 'function';
  Object.defineProperty(navigator, 'onLine', {configurable: true, value: false});
  const before = calls, fromScan = location.hash === '#scan-probe';
  if (fromScan) {
    // The Scan screen: a "Scan a QR" mode next to the card modes; the card camera notices the code and offers the receiver.
    $('nav [data-tab=scan]').click();
    await until(() => $('[data-mode=friend]'), 'friend mode chip');
    $('[data-mode=friend]').click();
    await until(() => $('#friendScan [data-offline-scan]'), 'friend scan entry');
    $('[data-mode=photo]').click();
    await until(() => $('#camBtn'), 'photo mode');
    $('#camBtn').click();
    await until(() => $('dialog.camera .camera-offer:not([hidden])'), 'friend QR offer in the card camera', 600);
    $('.camera-offer').click();
  } else {
    $('#homeShare').click();
    await until(() => $('[data-offline-scan]'), 'offline block');
    $('[data-offline-scan]').click();
  }
  await until(() => $('dialog.camera-scan video')?.readyState >= 2, 'camera');
  await until(() => $('#offlinePreview'), () => 'preview: ' + ($('.scan-status')?.textContent || 'no scanner'), 2400);
  if ($('dialog.camera-scan')) throw Error('scanner stays open');
  const preview = $('#offlinePreview');
  if ($('#dlgBody h2').textContent !== 'Mia trades') throw Error('title ' + $('#dlgBody h2').textContent);
  const tiles = preview.querySelectorAll('[data-gallery] article');
  const unknown = [...tiles].filter(tile => tile.querySelector('h2').textContent.includes('zt25-')).length;
  if (tiles.length !== 448 || !unknown) throw Error('tiles ' + tiles.length + ' unknown ' + unknown);
  if (!preview.textContent.includes('Card ZT1 ')) throw Error('names from the receiver catalog');
  preview.querySelector('.offline-save').elements.name.value = 'Mia';
  preview.querySelector('.offline-save').requestSubmit();
  await until(() => preview.querySelector('.offline-save [type=submit]').disabled, 'saved');
  const friends = await getMeta('friendCollections');
  if (friends.length !== 1 || friends[0].name !== 'Mia' || friends[0].rows.length !== 448) throw Error('saved ' + JSON.stringify(friends).slice(0, 200));
  if (JSON.stringify(friends).includes('secret') || friends[0].rows.some(row => Object.keys(row).sort().join() !== 'card_id,qty,variant')) throw Error('extra fields');
  if (S.cards.length) throw Error('a friend collection must not touch my collection');
  // The photo mode warms up the local recognition indexes (same-origin files); nothing may go to the internet.
  const external = urls.slice(before).filter(url => /^https?:/.test(url));
  if (fromScan ? external.length : calls !== before) throw Error('network requests while receiving: ' + (external.join() || calls - before));
  if (fromScan && (!$('[data-mode=friend]')?.classList.contains('on') || $('dialog.camera'))) throw Error('the scan screen did not switch to the friend mode');
  // Offline, later: the saved collection opens again.
  preview.querySelector('[data-back]').click();
  if (fromScan) {
    await until(() => !$('#dlg').open && $('#friendScan [data-friend-open]'), 'saved list in the Scan screen');
    if (!$('#friendScan').textContent.includes('Mia')) throw Error('saved name in the Scan screen');
  }
  await until(() => $('[data-friend-open]'), 'friends list');
  $('[data-friend-open]').click();
  await until(() => $('#offlinePreview [data-gallery] article'), 'saved preview');
  if (document.documentElement.scrollWidth > innerWidth) throw Error('overflow');
  // Image pre-cache asks for the missing images only when online.
  if ($('#offlinePreview details')) throw Error('unexpected disclosure');
  $('[data-precache]').click();
  await until(() => $('[data-image-status]').textContent, 'offline images message');
  await post('RESULT OK ' + (native ? 'BarcodeDetector' : 'jsQR') + (fromScan ? '+Scan' : ''));
} catch (e) { await post('RESULT ' + e.stack); }
</script>
"""


def run(server, path, profile, extra=(), timeout=120):
    import time
    server.results.clear()
    proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                          '--accept-lang=en-US,en', f'--user-data-dir={profile}', *extra, f'http://127.0.0.1:{server.port}{path}'])
    try:
        end = time.time() + timeout
        while time.time() < end:
            done = [r for r in server.results if r.startswith('RESULT ')]
            if done:
                return done[0], list(server.results)
            time.sleep(0.3)
        return None, list(server.results)
    finally:
        stop_chrome(proc)


if not PIL_OK:
    print('SKIP: the camera video needs Pillow in tools/.venv')
    raise SystemExit(0)

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    index = (web / 'index.html').read_text()
    (web / 'send.html').write_text(index.replace('</body>', SENDER + '</body>'))
    (web / 'receive.html').write_text(index.replace('</body>', RECEIVER + '</body>'))
    (web / 'send-mobile.html').write_text('<iframe width="390" height="844" src="send.html"></iframe>')
    (web / 'link-camera.html').write_text(index.replace('</body>', LINK_CAMERA + '</body>'))
    (web / 'shared.html').write_text("""<script>fetch('/result', {method:'POST', body:'RESULT ' + location.hash})</script>""")
    server = Server(root)
    try:
        for mode, prefix in [('photo', '#'), ('qr', '#s.')]:
            result, _ = run(server, '/web/link-camera.html#' + mode, root / mode, timeout=50)
            assert result == 'RESULT ' + prefix + 'A' * 22, (mode, result)
        print('PASS: photo and QR cameras ignore foreign codes, explain offline links and open confirmed Poke links', flush=True)
        result, posts = run(server, '/web/send-mobile.html', root / 'sender')
        assert result == 'RESULT OK', result
        frames = json.loads(next(p for p in posts if p.startswith('FRAMES '))[7:])
        # The fake camera: each frame on a grey 1280x720 picture for 6 video frames (200 ms); every fifth code is dropped.
        make = ('import base64, io, json, sys\nfrom PIL import Image\nd = json.load(sys.stdin)\nout = open(sys.argv[1], "wb")\n'
                'for i, b in enumerate(d["pngs"] * 2):\n    if i % 5 == 4: continue\n'
                '    code = Image.open(io.BytesIO(base64.b64decode(b))).convert("RGB")\n'
                '    side = 560; code = code.resize((side, side))\n'
                '    pic = Image.new("RGB", (1280, 720), (90, 96, 100)); pic.paste(code, ((1280 - side) // 2, (720 - side) // 2))\n'
                '    buf = io.BytesIO(); pic.save(buf, "JPEG", quality=85)\n'
                '    for _ in range(6): out.write(buf.getvalue())\n')
        video = root / 'frames.mjpeg'
        subprocess.run([str(VENV), '-c', make, str(video)], input=json.dumps(frames), text=True, check=True)
        camera = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', f'--use-file-for-fake-video-capture={video}']
        paths, scan_entry = [], False
        for mode in ['', '#jsqr', '#scan-probe']:
            result, _ = run(server, '/web/receive.html' + mode, root / ('receiver' + mode[1:]), camera, timeout=200)
            assert result and result.startswith('RESULT OK'), f'receiver {mode or "default"}: {result}'
            paths.append(result.split()[-1].replace('+Scan', ''))
            scan_entry = scan_entry or result.endswith('+Scan')
    finally:
        server.httpd.shutdown()
print(f"PASS: Chrome — 448 cards shown offline as {frames['count']} animated frames, scanned from a fake camera with frames dropped "
      f"({', '.join(sorted(set(paths)))}), read-only preview from the receiver catalog (unknown cards kept), saved apart from "
      f"my collection with only ids, variants and quantities, reopened offline; no network requests"
      + ("; also from the Scan screen via the card camera's friend-QR offer" if scan_entry else ''))
