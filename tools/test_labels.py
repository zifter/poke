"""The labeling studio: worker/labels.js, tools/labels.py, the bench --source, web/studio.html. Synthetic images only.

Node (worker/labels.js): metadata stripping (GPS, XMP, comments, MPF side images go; the orientation stays) — byte for byte the
same as tools/labels.py; access (no bucket → 404, nobody → 401, a short or wrong token, a Google session of an account not in
LABELS_OWNERS — without a Durable Object call, a revoked session, a cross-site write → 403); upload and dedup, labels with
If-Match (428 without it, 409 on a stale one), validation, every save kept in history, the queue summary and issues.
Python: labels.json / binders.json import, push and pull against tools/serve_studio_test.py, the bench pocket classes.
Chrome (skipped without it): the studio uploads a photo, pre-labels it with the app's pipeline, a frame is drawn, classified,
flagged and saved by keyboard, reviewed; the label and its versions are on the server; the RU/EN switch.

  python3 tools/test_labels.py
"""
from pathlib import Path
import io, json, os, re, shutil, subprocess, sys, tempfile, time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, launch_chrome, stop_chrome  # noqa: E402

try:
    from PIL import Image, ImageDraw
except ImportError:
    venv = ROOT / 'tools/.venv/bin/python'
    if venv.exists() and Path(sys.executable) != venv:
        os.execv(str(venv), [str(venv), *sys.argv])
    raise SystemExit('Pillow is needed: python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt')

import labels  # noqa: E402
import recog_bench  # noqa: E402
import serve_studio_test  # noqa: E402

TMP = Path(tempfile.mkdtemp(prefix='labels-test-'))


# ---------------- Synthetic photos ----------------

def page(w=900, h=1200, seed=0):
    """A synthetic binder page: a dark sheet with 3×3 colored card-like rectangles."""
    im = Image.new('RGB', (w, h), (40, 42, 46))
    d = ImageDraw.Draw(im)
    for r in range(3):
        for c in range(3):
            x0, y0 = 40 + c * 280, 40 + r * 380
            d.rectangle([x0, y0, x0 + 250, y0 + 350], fill=((seed * 50 + r * 80) % 255, (c * 90) % 255, 160), outline=(230, 230, 230), width=6)
            d.rectangle([x0 + 20, y0 + 40, x0 + 230, y0 + 180], fill=((c * 70 + 30) % 255, 200, (r * 60) % 255))
    return im


def jpeg_with_metadata(im, orientation=6):
    """A JPEG with EXIF (GPS + orientation), XMP, a comment and bytes after EOI (like an MPF side image)."""
    exif = Image.Exif()
    exif[0x0112] = orientation
    exif[0x010f] = 'TestCam'
    gps = {1: 'N', 2: (55.0, 45.0, 21.0), 3: 'E', 4: (37.0, 37.0, 4.0)}
    exif[0x8825] = gps
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=85, exif=exif.tobytes(), comment=b'secret comment')
    data = buf.getvalue()
    xmp = b'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><exif:GPSLatitude>55,45.35N</exif:GPSLatitude></x:xmpmeta>'
    seg = b'\xff\xe1' + (len(xmp) + 2).to_bytes(2, 'big') + xmp
    return data[:2] + seg + data[2:] + b'\xff\xd8MPF-side-image-with-GPS\xff\xd9'


# ---------------- Node: worker/labels.js ----------------

NODE = r'''
import assert from 'node:assert/strict';
import fs from 'node:fs';
const L = await import(process.argv[1]);
const { seal } = await import(process.argv[2]);
const [jpegFile, pyFile, pngFile] = process.argv.slice(3);

// Stripping: identical to tools/labels.py, no GPS, XMP, comment or side image; the orientation stays.
const raw = new Uint8Array(fs.readFileSync(jpegFile));
const out = L.stripMetadata(raw);
assert.equal(out.type, 'image/jpeg');
assert.deepEqual(Buffer.from(out.bytes), fs.readFileSync(pyFile), 'JS and Python strip differently');
const text = Buffer.from(out.bytes).toString('latin1');
for (const s of ['GPS', 'xmpmeta', 'secret comment', 'MPF-side', 'TestCam']) assert.ok(!text.includes(s), s);
assert.ok(Buffer.from(raw).toString('latin1').includes('secret comment'));
const app1 = text.indexOf('Exif\0\0');
assert.ok(app1 > 0 && L.exifOrientation(out.bytes.subarray(app1)) === 6, 'orientation kept');
assert.deepEqual(L.stripMetadata(out.bytes).bytes, out.bytes, 'stripping is idempotent');
const png = L.stripMetadata(new Uint8Array(fs.readFileSync(pngFile)));
assert.equal(png.type, 'image/png');
assert.ok(!Buffer.from(png.bytes).toString('latin1').includes('Location'));
assert.equal(L.stripMetadata(new TextEncoder().encode('GIF89a....')), null);
assert.equal(L.stripMetadata(raw.subarray(0, raw.length / 2 | 0)), null, 'a truncated JPEG is refused');

// A fake R2 bucket.
const store = new Map();
let n = 0;
const obj = (key, v, withBody) => ({ key, etag: v.etag, size: v.body.length, customMetadata: v.custom, httpMetadata: v.http,
  ...(withBody ? { body: new Blob([v.body]).stream(), json: async () => JSON.parse(new TextDecoder().decode(v.body)) } : {}) });
const LABELS = {
  head: async k => store.has(k) ? obj(k, store.get(k)) : null,
  get: async k => store.has(k) ? obj(k, store.get(k), true) : null,
  put: async (k, value, o = {}) => {
    if (o.onlyIf?.etagMatches && store.get(k)?.etag !== o.onlyIf.etagMatches) return null;
    const body = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
    const v = { body, etag: 'e' + (++n), custom: o.customMetadata || {}, http: o.httpMetadata || {} };
    store.set(k, v);
    return obj(k, v);
  },
  list: async ({ prefix }) => ({ objects: [...store.keys()].filter(k => k.startsWith(prefix)).sort().map(k => obj(k, store.get(k))), truncated: false }),
};
const TOKEN = 'labels-token-0123456789abcdef0123456789';
let doCalls = 0, live = true;
const env = { LABELS, LABELS_TOKEN: TOKEN, LABELS_OWNERS: '111, 222', DRIVE_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'),
  DRIVE_ACCOUNTS: { idFromName: n => n, get: sub => ({ fetch: async (url, opts) => {
    doCalls++;
    const data = JSON.parse(opts.body);
    assert.ok(url.endsWith('/session'));
    return Response.json(live ? { enabled: true, account: data.sub, email: 'owner@example.com' } : { enabled: true });
  } }) } };
const origin = 'https://poke.example';
const call = (path, { method = 'GET', body, headers = {}, e = env } = {}) => {
  const url = new URL(origin + '/api/labels/' + path);
  return L.labelsRoute(new Request(url, { method, body, headers }), e, url);
};
const auth = { authorization: 'Bearer ' + TOKEN };

// Access.
assert.equal((await call('me', { e: { ...env, LABELS: undefined }, headers: auth })).status, 404);
assert.equal((await call('me')).status, 401);
assert.equal((await call('list', { headers: { authorization: 'Bearer wrong' } })).status, 401);
assert.equal((await call('me', { headers: auth, e: { ...env, LABELS_TOKEN: 'short' } })).status, 401);
assert.equal((await call('me', { headers: { authorization: 'Bearer short' }, e: { ...env, LABELS_TOKEN: 'short' } })).status, 401);
assert.equal((await call('me', { headers: auth })).status, 200);
const cookie = async sub => `__Host-pokedex-drive=${await seal(env, '__Host-pokedex-drive', { sub, sessionId: 's1', expires: Date.now() / 1000 + 3600 })}`;
assert.equal((await call('me', { headers: { cookie: await cookie('333') } })).status, 401);
assert.equal(doCalls, 0, 'an account outside LABELS_OWNERS costs no Durable Object request');
const me = await (await call('me', { headers: { cookie: await cookie('222') } })).json();
assert.deepEqual([me.via, me.email, doCalls], ['google', 'owner@example.com', 1]);
assert.equal((await call('me', { headers: { cookie: await cookie('222') }, e: { ...env, LABELS_OWNERS: '' } })).status, 401);
// An email entry: the account email from the sign-in (verified by Google), case-insensitive; other accounts stay out.
const byEmail = { ...env, LABELS_OWNERS: 'Owner@Example.com' };
assert.equal((await call('me', { headers: { cookie: await cookie('333') }, e: byEmail })).status, 200);
assert.equal((await call('me', { headers: { cookie: await cookie('333') }, e: { ...env, LABELS_OWNERS: 'someone@example.com, 999' } })).status, 401);
assert.equal((await call('me', { headers: { cookie: await cookie('333') }, e: { ...env, LABELS_OWNERS: 'owner@example.com.evil' } })).status, 401);
live = false;
assert.equal((await call('me', { headers: { cookie: await cookie('333') }, e: byEmail })).status, 401, 'a signed-out session, email entry');
live = true;
doCalls = 0;
assert.equal((await call('me', { headers: { cookie: await cookie('333') }, e: { ...env, LABELS_OWNERS: '111' } })).status, 401);
assert.equal(doCalls, 0, 'ids only: no Durable Object request for another account');
live = false;
assert.equal((await call('me', { headers: { cookie: await cookie('222') } })).status, 401, 'a logged-out session');
live = true;
const expired = `__Host-pokedex-drive=${await seal(env, '__Host-pokedex-drive', { sub: '222', sessionId: 's1', expires: 5 })}`;
assert.equal((await call('me', { headers: { cookie: expired } })).status, 401);
assert.equal((await call('photo?name=x.jpg', { method: 'PUT', body: out.bytes, headers: { cookie: await cookie('222'), origin: 'https://evil.example' } })).status, 403);
assert.equal((await call('list', { method: 'POST', headers: auth })).status, 405);

// Upload: stripped on the server, the same bytes are the same photo.
let r = await call('photo?name=page%201.jpg', { method: 'PUT', body: raw, headers: auth });
const up = await r.json();
assert.equal(r.status, 200);
assert.match(up.id, /^[0-9a-f]{20}$/);
assert.ok(up.stripped > 0 && !up.existed);
assert.deepEqual(store.get('photos/' + up.id).body, out.bytes, 'the bucket holds the stripped photo');
r = await (await call('photo?name=again.jpg', { method: 'PUT', body: out.bytes, headers: { cookie: await cookie('111'), origin } })).json();
assert.deepEqual([r.id, r.existed], [up.id, true], 'a re-upload (already stripped) is the same photo');
assert.equal((await call('photo?name=x.gif', { method: 'PUT', body: new TextEncoder().encode('GIF89a'), headers: auth })).status, 415);
const photo = await call('photo/' + up.id, { headers: auth });
assert.equal(photo.headers.get('content-type'), 'image/jpeg');
assert.match(photo.headers.get('cache-control'), /^private/);
assert.deepEqual(new Uint8Array(await photo.arrayBuffer()), out.bytes);
assert.equal((await call('photo/' + 'ABC', { headers: auth })).status, 404);
assert.equal((await call('photo/' + 'f'.repeat(20), { headers: auth })).status, 404);
assert.equal((await call('thumb/' + up.id, { method: 'PUT', body: new TextEncoder().encode('nope'), headers: auth })).status, 415);
assert.equal((await call('thumb/' + up.id, { method: 'PUT', body: out.bytes, headers: auth })).status, 200);
assert.equal((await call('thumb/' + 'a'.repeat(20), { method: 'PUT', body: out.bytes, headers: auth })).status, 404);

// Labels: the first version exists after the upload; If-Match; validation; history keeps every save.
let g = await (await call('label/' + up.id, { headers: auth })).json();
assert.deepEqual([g.label.status, g.label.file, g.label.pockets, g.label.rev], ['new', 'page 1.jpg', [], 1]);
const json = (label, etag) => ({ method: 'PUT', body: JSON.stringify(label), headers: { ...auth, 'content-type': 'application/json', ...(etag ? { 'if-match': etag } : {}) } });
assert.equal((await call('label/' + up.id, json(g.label))).status, 428);
const draft = { ...g.label, status: 'prelabeled', extra_field: { kept: true }, pockets: [
  { kind: 'card', id: 'sv9-84', box: [100, 100, 400, 330], src: 'auto', glare: true, angle: 'yes', auto: { top: [['sv9-84', 41], ['bad id!', 3], ['me1-1', 70]], det: true, iou: 0.81234 } },
  { kind: 'placeholder', id: 'should-go', box: [100, 340, 400, 660], src: 'import' },
  { kind: 'card', box: [1200, 700, -5, 990] },
] };
assert.equal((await call('label/' + up.id, json(draft, g.etag))).status, 400, 'an inverted box is refused');
draft.pockets[2].box = [420, 680, 1200, 990];
r = await call('label/' + up.id, json(draft, g.etag));
let s = await r.json();
assert.equal(r.status, 200, JSON.stringify(s));
assert.equal(s.label.rev, 2);
assert.deepEqual(s.label.extra_field, { kept: true }, 'unknown fields are kept');
const [p0, p1, p2] = s.label.pockets;
assert.deepEqual([p0.glare, p0.angle, p0.auto.top, p0.auto.iou], [true, undefined, [['sv9-84', 41], ['me1-1', 70]], 0.812]);
assert.deepEqual([p1.id, p1.src, p2.box, p2.src, p2.id], [undefined, 'import', [420, 680, 1000, 990], 'human', undefined]);
assert.deepEqual(s.issues, ['glare', 'missed', 'noid', 'placeholder']);
assert.equal((await call('label/' + up.id, json(draft, g.etag))).status, 409, 'a stale etag');
const conflict = await (await call('label/' + up.id, json(draft, g.etag))).json();
assert.equal(conflict.label.rev, 2);
const reviewed = { ...s.label, status: 'reviewed', pockets: [{ ...s.label.pockets[0], id: 'me1-1' }, s.label.pockets[1]] };
s = await (await call('label/' + up.id, json(reviewed, s.etag))).json();
assert.deepEqual([s.label.rev, s.label.status, !!s.label.reviewed_at], [3, 'reviewed', true]);
assert.deepEqual(s.issues, ['glare', 'placeholder', 'wrong'], 'the phone answered sv9-84, the truth is me1-1');
assert.equal((await call('label/' + up.id, json({ ...reviewed, pockets: Array(81).fill(reviewed.pockets[1]) }, s.etag))).status, 400);
assert.equal((await call('label/' + up.id, json({ ...reviewed, id: 'b'.repeat(20) }, s.etag))).status, 400);

const hist = await (await call('history/' + up.id, { headers: auth })).json();
assert.deepEqual(hist.versions.map(v => Number(v.version.slice(0, 6))), [3, 2, 1], 'every save is a version');
const v2 = await (await call('history/' + up.id + '/' + hist.versions[1].version, { headers: auth })).json();
assert.equal(v2.label.status, 'prelabeled');
assert.equal((await call('history/' + up.id + '/../labels', { headers: auth })).status, 404);

const list = await (await call('list', { headers: auth })).json();
assert.deepEqual(list.items.map(i => [i.id, i.status, i.pockets, i.cards, i.rev, i.file, i.issues.join(',')]),
  [[up.id, 'reviewed', 2, 1, 3, 'page 1.jpg', 'glare,placeholder,wrong']]);
assert.equal((await call('nothing', { headers: auth })).status, 404);

// Issues from a label alone.
assert.deepEqual(L.issuesOf({ status: 'prelabeled', pockets: [] }), ['noframes']);
assert.deepEqual(L.issuesOf({ status: 'new', pockets: [] }), []);
assert.deepEqual(L.issuesOf({ status: 'prelabeled', pockets: [{ kind: 'card', id: 'a-1', auto: { top: [['a-1', 75]], det: true } }] }), ['unsure']);
assert.deepEqual(L.issuesOf({ status: 'reviewed', pockets: [{ kind: 'back', auto: { top: [['a-1', 30]], det: true } }] }), ['back', 'wrong']);
assert.deepEqual(L.issuesOf({ status: 'prelabeled', pockets: [{ kind: 'back', certain: false }, { kind: 'card', name: 'Pikachu', certain: true }] }),
  ['back', 'noid', 'uncertain']);
console.log('PASS: worker/labels.js — stripping (same as Python), access, upload, labels with If-Match, validation, history, queue, issues');
'''


def node_checks():
    jpeg = jpeg_with_metadata(page())
    (TMP / 'raw.jpg').write_bytes(jpeg)
    py, kind = labels.strip_metadata(jpeg)
    assert kind == 'image/jpeg'
    (TMP / 'py.jpg').write_bytes(py)
    with Image.open(io.BytesIO(py)) as im:
        assert im.getexif().get(0x0112) == 6 and 0x8825 not in im.getexif() and 0x010f not in im.getexif()
        im.load()
    from PIL import PngImagePlugin
    info = PngImagePlugin.PngInfo()
    info.add_text('Location', '55.75N 37.61E')
    buf = io.BytesIO()
    page(120, 160).save(buf, 'PNG', pnginfo=info)
    (TMP / 'meta.png').write_bytes(buf.getvalue())
    assert labels.strip_metadata(buf.getvalue())[1] == 'image/png'
    assert b'Location' not in labels.strip_metadata(buf.getvalue())[0]
    subprocess.run(['node', '--input-type=module', '-e', NODE, (ROOT / 'worker/labels.js').as_uri(), (ROOT / 'worker/google-auth.js').as_uri(),
                    str(TMP / 'raw.jpg'), str(TMP / 'py.jpg'), str(TMP / 'meta.png')], cwd=ROOT, check=True, stdout=None, stderr=None)


# ---------------- Python: import, CLI against the local server, bench classes ----------------

def python_checks():
    hand = {'a.jpg': {'sideways': True, 'note': 'n', 'pockets': [
        {'kind': 'card', 'id': 'sv9-84', 'box': [0, 0, 300, 250], 'glare': True, 'jp': True},
        {'kind': 'placeholder', 'box': [0, 300, 300, 550]}, {'kind': 'weird', 'box': [0, 0, 10, 10]},
        {'kind': 'card', 'id': 'x', 'box': [5, 5, 5, 5]},
        {'kind': 'back', 'box': [400, 0, 700, 250], 'certain': False, 'match': 'energy', 'nested': {'no': 1}}]}}
    pockets, skipped = labels.pockets_from(hand['a.jpg'])
    assert skipped == 2 and pockets == [
        {'kind': 'card', 'box': [0, 0, 300, 250], 'src': 'import', 'id': 'sv9-84', 'glare': True, 'jp': True},
        {'kind': 'placeholder', 'box': [0, 300, 300, 550], 'src': 'import'},
        {'kind': 'back', 'box': [400, 0, 700, 250], 'src': 'import', 'certain': False, 'match': 'energy'}], pockets
    bench = {'samples': [{'file': 'b.jpg', 'cards': [{'id': 'me1-1', 'box': [1, 2, 3, 4]}], 'empty': 1},
                         {'file': 'c.jpg', 'cards': [], 'check': True}]}
    d = TMP / 'formats'
    d.mkdir()
    (d / 'labels.json').write_text(json.dumps(bench))
    assert list(labels.read_labels(d)) == ['b.jpg'], 'a draft (check: true) is not imported'
    assert labels.pockets_from(labels.read_labels(d)['b.jpg'])[0] == [{'kind': 'card', 'box': [1, 2, 3, 4], 'src': 'import', 'id': 'me1-1'}]

    # The CLI end to end: a folder with two photos and a hand labels.json → the server → pull.
    folder = TMP / 'owner'
    folder.mkdir()
    (folder / 'p1.jpg').write_bytes(jpeg_with_metadata(page(seed=1), orientation=1))
    page(seed=2).save(folder / 'p2.png')
    (folder / 'notes.txt').write_text('not a photo')
    (folder / 'labels.json').write_text(json.dumps({'p1.jpg': {'sideways': False, 'note': 'hand', 'pockets': [
        {'kind': 'card', 'id': 'tst-1', 'box': [33, 44, 325, 322]}, {'kind': 'back', 'box': [33, 355, 325, 633]},
        {'kind': 'empty', 'box': [350, 44, 642, 322], 'glare': True}]}}))
    before = {p.name: p.read_bytes() for p in folder.iterdir()}
    proc, port = serve_studio_test.start(TMP / 'r2-cli')
    try:
        api = labels.Api(f'http://127.0.0.1:{port}', serve_studio_test.TOKEN)
        labels.push(api, folder)
        labels.push(api, folder)   # again: nothing new, the imported labels are not overwritten
        items = {i['file']: i for i in api.items()}
        assert set(items) == {'p1.jpg', 'p2.png'}, items
        assert (items['p1.jpg']['status'], items['p1.jpg']['pockets'], items['p1.jpg']['rev']) == ('prelabeled', 3, 2), items['p1.jpg']
        assert (items['p2.png']['status'], items['p2.png']['pockets']) == ('new', 0)
        got = api.call('GET', 'label/' + items['p1.jpg']['id'])['label']
        assert (got['note'], got['source'], got['w'], got['h']) == ('hand', 'labels.json', 900, 1200), got
        stored = api.call('GET', 'photo/' + items['p1.jpg']['id'], raw=True)
        assert b'GPS' not in stored and b'secret comment' not in stored
        assert api.call('GET', 'thumb/' + items['p2.png']['id'], raw=True)[:2] == b'\xff\xd8', 'a preview for the queue'
        # Review one photo through the API (as the studio would), then pull: only reviewed labels and their photos.
        cur = api.call('GET', 'label/' + items['p1.jpg']['id'])
        cur['label']['pockets'][0]['auto'] = {'top': [['tst-2', 50], ['tst-1', 52]], 'det': True}
        cur['label']['pockets'][1]['note'] = '  the back has glare over the logo '
        r = api.call('PUT', 'label/' + items['p1.jpg']['id'], {**cur['label'], 'status': 'reviewed', 'rotate': 45}, {'if-match': cur['etag']})
        assert r.get('ok') and 'rotate' not in r['label'] and 'note' in r['issues'], r   # only quarter turns are kept
        r = api.call('PUT', 'label/' + items['p1.jpg']['id'], {**r['label'], 'rotate': 270, 'pockets': [
            {**q, 'note': 'x' * 1500} if k == 2 else q for k, q in enumerate(r['label']['pockets'])]}, {'if-match': r['etag']})
        assert r.get('ok') and r['label']['rotate'] == 270 and len(r['label']['pockets'][2]['note']) == 1000, r
        r = api.call('PUT', 'label/' + items['p1.jpg']['id'], {**r['label'], 'pockets': [
            {k: v for k, v in q.items() if k != 'note' or i != 2} for i, q in enumerate(r['label']['pockets'])]}, {'if-match': r['etag']})
        assert r.get('ok'), r
        out = TMP / 'pulled'
        labels.pull(api, out)
        assert [f.name for f in (out / 'labels').iterdir()] == [items['p1.jpg']['id'] + '.json']
        assert [f.name for f in (out / 'photos').iterdir()] == [items['p1.jpg']['id'] + '.jpg']
        notes = json.loads((out / 'notes.json').read_text())
        assert notes == {items['p1.jpg']['id']: {'file': 'p1.jpg', 'note': 'hand', 'pockets': [
            {'n': 2, 'kind': 'back', 'box': [33, 355, 325, 633], 'note': 'the back has glare over the logo'}]}}, notes
        labels.pull(api, out, everything=True)
        assert len(list((out / 'labels').iterdir())) == 2 and (out / 'photos' / (items['p2.png']['id'] + '.png')).exists()
        labels.pull(api, out)
        assert len(list((out / 'labels').iterdir())) == 1, 'labels no longer reviewed leave the local set'
    finally:
        proc.terminate()
    assert {p.name: p.read_bytes() for p in folder.iterdir()} == before, 'push never changes the folder'

    # The bench: pseudo cards of non-card pockets, the per-class table, false positives on placeholders.
    old = recog_bench.STUDIO_DIR
    recog_bench.STUDIO_DIR = out
    try:
        samples = recog_bench.studio_samples('studio')
    finally:
        recog_bench.STUDIO_DIR = old
    assert len(samples) == 1 and samples[0]['type'] == 'studio' and samples[0]['max_side'] == 1600
    assert [c['id'] for c in samples[0]['cards']] == ['tst-1', '~back', '~empty'], samples[0]['cards']
    assert [k['flags'] for k in samples[0]['kinds']] == [[], [], ['glare']]
    assert samples[0]['note'] == 'hand' and samples[0]['kinds'][1]['note'] == 'the back has glare over the logo', samples[0]
    hand_samples = recog_bench.studio_samples(str(folder))
    assert [s['file'] for s in hand_samples] == ['p1.jpg'] and len(hand_samples[0]['cards']) == 3
    show = recog_bench.show_limit()
    res = [{'file': 'x', 'tDetect': 1, 'tMatch': 1, 'dets': 3, 'shown': 3, 'fp': [], 'cards': [
        {'id': 'tst-1', 'iou': 0.9, 'd': 20, 'top': [['tst-1', 20], ['tst-2', 40]], 'better': 0, 'second': 40},
        {'id': '~back', 'iou': 0.8, 'top': [['tst-3', show - 1]], 'better': 0, 'second': 256},
        {'id': '~empty', 'iou': 0.1}]}]
    recog_bench.split_pockets(samples, res)
    assert [c['id'] for c in res[0]['cards']] == ['tst-1'] and len(res[0]['fp']) == 1 and res[0]['fp'][0]['kind'] == 'back'
    m = recog_bench.class_metrics(res)
    assert m['card'] == {'n': 1, 'framed': 1.0, 'shown': 1.0, 'right': 1.0, 'top5': 1.0}, m
    assert m['back']['shown'] == 1.0 and m['empty'] == {'n': 1, 'framed': 0.0, 'shown': 0.0} and 'card+glare' not in m
    s = recog_bench.summarize(samples, res)
    assert s['pages']['studio']['false_pos'] == 1 and s['pages']['studio']['cards'] == 1
    rep = recog_bench.report(s)
    assert 'pockets by class' in rep and 'owner notes (2):' in rep and 'the back has glare over the logo' in rep, rep
    assert res[0]['fp'][0]['note'] == 'the back has glare over the logo'
    assert s['notes'] == [{'file': 'p1.jpg', 'note': 'hand'}, {'file': 'p1.jpg', 'pocket': 2, 'kind': 'back', 'note': 'the back has glare over the logo'}], s['notes']
    print('PASS: tools/labels.py — import formats, push (strip, preview, import once), pull (reviewed only); bench classes and false positives')


# ---------------- Chrome: the studio itself ----------------

PROBE = r'''<!doctype html><meta charset="utf-8"><body style="margin:0">
<iframe id="f" src="/studio.html" style="width:1300px;height:900px;border:0"></iframe>
<script type="module">
const rep = m => fetch('/__result', { method: 'POST', body: m });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 30000) => { const t0 = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t0 > ms) throw Error('timeout: ' + f); await sleep(100); } };
const errors = [];
try {
  const f = document.getElementById('f');
  await until(() => f.contentDocument?.getElementById('grid'));
  const w = f.contentWindow, d = f.contentDocument, $ = id => d.getElementById(id);
  w.addEventListener('error', e => errors.push('ERR ' + e.message));
  w.addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason?.stack || e.reason)));
  const out = {};
  await until(() => d.querySelectorAll('[data-open]').length === 1);
  out.lang = d.documentElement.lang;
  out.title = d.querySelector('h1').textContent;
  // Upload a synthetic page the way a drop or the file picker does.
  const c = d.createElement('canvas'); c.width = 900; c.height = 1200;
  const g = c.getContext('2d'); g.fillStyle = '#2a2c30'; g.fillRect(0, 0, 900, 1200);
  for (let i = 0; i < 9; i++) { g.fillStyle = `hsl(${i * 40},60%,55%)`; g.fillRect(40 + (i % 3) * 280, 40 + (i / 3 | 0) * 380, 250, 350); }
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.9));
  const dt = new w.DataTransfer(); dt.items.add(new w.File([blob], 'synthetic-page.jpg', { type: 'image/jpeg' }));
  $('files').files = dt.files; $('files').dispatchEvent(new w.Event('change'));
  await until(() => d.querySelectorAll('[data-open]').length === 2);
  await until(() => /Pre-labeled: /.test($('queueStatus').textContent), 60000);
  out.queue = [...d.querySelectorAll('.st-tile b')].map(b => b.textContent);
  out.statuses = [...d.querySelectorAll('.st-tile .st-pill')].map(b => b.className.split(' ')[1]);
  const tile = [...d.querySelectorAll('[data-open]')].find(b => b.textContent.includes('synthetic-page'));
  const id = tile.dataset.open;
  tile.click();
  await until(() => !$('photoView').hidden && $('photo').complete && $('photo').naturalWidth);
  await sleep(300);
  out.framesBefore = d.querySelectorAll('[data-box]').length;
  const key = (k, extra = {}) => w.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));
  // Draw a frame with the pointer (N, then drag over the photo).
  key('n');
  const r = $('view').getBoundingClientRect(), at = (fx, fy) => ({ clientX: r.left + r.width * fx, clientY: r.top + r.height * fy, pointerId: 1, bubbles: true, button: 0 });
  const target = $('canvas');
  target.dispatchEvent(new w.PointerEvent('pointerdown', at(0.05, 0.05)));
  target.dispatchEvent(new w.PointerEvent('pointermove', at(0.2, 0.25)));
  target.dispatchEvent(new w.PointerEvent('pointermove', at(0.3, 0.32)));
  target.dispatchEvent(new w.PointerEvent('pointerup', at(0.3, 0.32)));
  out.framesAfter = d.querySelectorAll('[data-box]').length;
  key('3'); key('g'); key('s');
  out.sel = d.querySelector('.st-box.sel span').textContent;
  out.kindOn = d.querySelector('#kinds .on').dataset.kind;
  out.flagsOn = [...d.querySelectorAll('#flags .on')].map(b => b.dataset.flag);
  // The big comparison: the drawn frame's crop is painted (not blank), a pocket note is kept.
  const crop = $('crop'), px = crop.getContext('2d').getImageData(0, 0, crop.width, crop.height).data;
  out.cropPainted = px.some((v, i) => i % 4 === 3 && v > 0);
  out.cropSize = [crop.width, crop.height];
  const note = $('pocketNote'); note.value = 'sleeve edge looks like the card edge'; note.dispatchEvent(new w.Event('input'));
  // Turn the view right: the stored box stays, the shown box turns (x of the view = 1 − y of the photo).
  const sel = () => d.querySelector('.st-box.sel'), left = () => parseFloat(sel().style.left), top = () => parseFloat(sel().style.top);
  const before = [left(), top()];
  key('t');
  out.turned = [left(), top()]; out.turnedFrom = before;
  out.viewSize = [$('view').width, $('view').height];
  // Drag the turned frame by its body: the stored box moves along the photo's own axes.
  const r2 = $('view').getBoundingClientRect(), b0 = sel().getBoundingClientRect();
  const pt = (x, y) => ({ clientX: x, clientY: y, pointerId: 1, bubbles: true, button: 0 });
  const cx = b0.left + b0.width / 2, cy = b0.top + b0.height / 2;
  sel().dispatchEvent(new w.PointerEvent('pointerdown', pt(cx, cy)));
  target.dispatchEvent(new w.PointerEvent('pointermove', pt(cx + r2.width * 0.05, cy)));
  target.dispatchEvent(new w.PointerEvent('pointerup', pt(cx + r2.width * 0.05, cy)));
  // How Poke saw it: the trace runs here, the pocket's explanation has a decision and painted canvases.
  key('d');
  await until(() => !$('explain').hidden && $('explain').querySelector('.st-ex-decision'), 60000);
  out.explain = $('explain').querySelector('.st-ex-decision').textContent;
  out.layers = [...d.querySelectorAll('#layerChips [data-layer]')].map(b => b.dataset.layer);
  out.dbgShown = !$('dbg').hidden && $('dbg').width === $('view').width;
  out.hashRows = $('explain').querySelectorAll('canvas').length;
  key('d');
  key('T');
  key('s', { ctrlKey: true });
  await until(() => /Saved/.test($('photoMsg').textContent));
  key('r');
  await until(() => /Saved/.test($('photoMsg').textContent) && w.location.hash !== '#/p/' + id || $('photoStatus').className.includes('reviewed'));
  await sleep(500);
  const label = await (await w.fetch('./api/labels/label/' + id)).json();
  const mine = label.label.pockets.find(p => p.src === 'human');
  out.saved = { status: label.label.status, kind: mine?.kind, glare: mine?.glare, sleeve: mine?.sleeve, box: mine?.box, rev: label.label.rev, auto: !!label.label.auto,
    note: mine?.note, rotate: label.label.rotate };
  out.history = (await (await w.fetch('./api/labels/history/' + id)).json()).versions.length;
  // Russian.
  w.location.hash = '#/';
  await until(() => !$('queueView').hidden);
  $('langBtn').click();
  out.ru = d.querySelector('h1').textContent;
  $('langBtn').click();
  out.errors = errors;
  rep('RESULT ' + JSON.stringify(out));
} catch (e) { rep('ERROR ' + (e.stack || e) + ' ' + JSON.stringify(errors)); }
</script>'''


def chrome_checks():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome — the studio UI check')
        return
    extra = TMP / 'extra'
    extra.mkdir()
    (extra / 'probe.html').write_text(PROBE)
    proc, port = serve_studio_test.start(TMP / 'r2-ui', extra=extra)
    chrome = None
    try:
        api = labels.Api(f'http://127.0.0.1:{port}', serve_studio_test.TOKEN)
        seed = TMP / 'seed'
        seed.mkdir()
        page(seed=3).save(seed / 'seeded.jpg', quality=90)
        labels.push(api, seed)
        chrome = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--accept-lang=en-US',
                                f'--user-data-dir={TMP / "profile"}', '--window-size=1320,920', f'http://127.0.0.1:{port}/__test/probe.html'])
        end = time.time() + 120
        result = extra / 'result.txt'
        while time.time() < end and not result.exists():
            time.sleep(0.3)
        assert result.exists(), 'the studio did not answer in time'
        raw = result.read_text()
        assert raw.startswith('RESULT '), raw
        out = json.loads(raw[7:])
    finally:
        if chrome:
            stop_chrome(chrome)
        proc.terminate()
    assert out['lang'] == 'en' and out['title'] == 'Labeling studio', out
    assert sorted(out['queue']) == ['seeded.jpg', 'synthetic-page.jpg'] and set(out['statuses']) == {'prelabeled'}, out
    assert out['framesAfter'] == out['framesBefore'] + 1, out
    assert out['kindOn'] == 'placeholder' and out['sel'].endswith('Placeholder') and out['flagsOn'] == ['glare', 'sleeve'], out
    s = out['saved']
    assert (s['status'], s['kind'], s['glare'], s['sleeve'], s['auto']) == ('reviewed', 'placeholder', True, True, True), s
    # Drawn at x 50..300, y 50..320 of the photo; then dragged right in the view turned 90° clockwise — the view's x is the
    # photo's −y, so the stored box moved up by ~5% of the photo height.
    y0, x0, y1, x1 = s['box']
    assert 40 <= x0 <= 60 and 280 <= x1 <= 320 and y0 <= 15 and 250 <= y1 <= 290 and 260 <= y1 - y0 <= 280, s['box']
    assert s['note'] == 'sleeve edge looks like the card edge' and s['rotate'] == 0, s
    assert out['cropPainted'] and out['cropSize'] == [315, 440], out
    (l0, t0), (l1, t1) = out['turnedFrom'], out['turned']
    assert abs(t1 - l0) < 1.5 and abs(l1 - (100 - (t0 + 27))) < 2, out   # the view's left = 100 − the photo's bottom
    assert out['viewSize'] == [1200, 900], out   # the 900×1200 page turned
    assert out['explain'] and out['layers'] == ['work', 'edges', 'lines', 'cands', 'final'] and out['dbgShown'] and out['hashRows'] == 3, out
    assert out['history'] >= 3, out   # upload, pre-label, the edit, reviewed
    assert out['ru'] == 'Студия разметки', out  # cyrillic-ok: the Russian title
    assert not out['errors'], out['errors']
    print('PASS: studio in Chrome — upload, pre-labeling with the app pipeline, drawing a frame, class and flags by keyboard, the big crop, a pocket note, turning the view (boxes stay in photo coordinates), How Poke saw it, save, reviewed, versions, RU/EN')


def dict_checks():
    out = subprocess.run(['node', '--input-type=module', '-e',
                          "import { STUDIO_EN, STUDIO_RU } from './web/studio-i18n.js'; console.log(JSON.stringify({ en: STUDIO_EN, ru: STUDIO_RU }))"],
                         cwd=ROOT, capture_output=True, text=True, check=True).stdout
    d = json.loads(out)
    en, ru = d['en'], d['ru']
    assert set(en) == set(ru), f'studio keys differ: {sorted(set(en) ^ set(ru))}'
    cyr = re.compile('[А-Яа-яЁё]')  # cyrillic-ok: the Cyrillic range
    for k, v in en.items():
        assert v.strip() and ru[k].strip(), k
        assert set(re.findall(r'\{(\w+)\}', v)) == set(re.findall(r'\{(\w+)\}', ru[k])), f'{k}: substitutions differ'
        assert k == 'lang' or not cyr.search(v), f'en {k}: Cyrillic'  # lang — the switch label, the other language's name
    js = (ROOT / 'web/studio.js').read_text()
    used = set(re.findall(r"""\btr\(\s*'(\w+)'""", js)) | set(re.findall(r'data-s="(\w+)"', (ROOT / 'web/studio.html').read_text()))
    used |= {'st_' + s for s in ('new', 'prelabeled', 'reviewed')} | {'k_' + k for k in labels.KINDS} | {'f_' + f for f in labels.FLAGS}
    used |= {'is_' + k for k in re.findall(r"'(\w+)'", re.search(r'const ISSUES = \[([^\]]+)\]', js).group(1))}
    missing = sorted(k for k in used if k not in en and not k.endswith('_'))   # 'st_' + status — prefixes, expanded above
    assert not missing, f'studio strings missing from web/studio-i18n.js: {missing}'
    html = (ROOT / 'web/studio.html').read_text()
    assert '<meta name="robots" content="noindex,nofollow">' in html
    headers = (ROOT / 'web/_headers').read_text()
    assert re.search(r'^/studio\*\n(?:  .*\n)*  X-Robots-Tag: noindex, nofollow', headers, re.M), 'web/_headers: /studio* must be noindex'
    for f in ('index.html', 'app.js', 'about.html', 'sitemap.xml'):
        assert 'studio.html' not in (ROOT / 'web' / f).read_text() and '/studio"' not in (ROOT / 'web' / f).read_text(), f'web/{f} must not link the studio'
    assert 'studio' not in (ROOT / 'web/sw.js').read_text().split('SHELL_FILES')[1].split(';')[0], 'the studio is not in the offline shell'
    print('PASS: studio strings (en = ru keys and substitutions), noindex, not linked from the app or the shell')


if __name__ == '__main__':
    try:
        dict_checks()
        node_checks()
        python_checks()
        chrome_checks()
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
