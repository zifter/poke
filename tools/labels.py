"""The labeling studio from the Mac: recognition test photos and labels in the private poke-labels bucket (worker/labels.js).

  tools/labels.py push <folder> [--status prelabeled|reviewed] [--force]
      upload the folder's photos (JPEG/PNG; metadata, including the EXIF location, is stripped here and again on the server)
      with a preview for the queue; labels.json in the folder (the hand-label format { file: { sideways, note, pockets } } or
      tools/recog_bench binders.json { samples: [{ file, cards, empty }] }) is imported into photos whose label is still empty
      (--force — over any label; every save is a new version, nothing is lost). The folder itself is never changed.
  tools/labels.py pull [--all] [--out DIR]
      reviewed labels (--all — every label) and their photos into DIR (default ~/.cache/pokemon-collection/recog-bench/studio):
      photos/<id>.<ext>, labels/<id>.json and notes.json — the owner's hints (photo and pocket notes) of those labels.
      Then: tools/recog_bench.py --source studio (the notes show up in its report).
  tools/labels.py list
      the queue: status, issues and the number of frames per photo.

Access: POKE_LABELS_TOKEN (= the LABELS_TOKEN Worker secret) or the file ~/.config/poke/labels-token;
the site — POKE_LABELS_URL or --url (default https://poke.zifter.dev; local: http://localhost:8787 with make dev).
Photos and labels never go to git.
"""
from pathlib import Path
import argparse, io, json, os, sys, time, urllib.error, urllib.parse, urllib.request

CACHE = Path(os.environ.get('RECOG_BENCH_CACHE', Path.home() / '.cache/pokemon-collection/recog-bench'))
STUDIO = CACHE / 'studio'
KINDS = ('card', 'back', 'placeholder', 'empty', 'unreadable', 'partial')
FLAGS = ('glare', 'angle', 'sleeve', 'jp')
IMAGE_EXT = ('.jpg', '.jpeg', '.png')
UA = 'poke-labels-cli'


# ---------------- Metadata stripping (the same rules as stripMetadata in worker/labels.js) ----------------

def exif_orientation(seg):
    """The EXIF orientation (1..8) from an APP1 payload, 0 if none."""
    if not seg.startswith(b'Exif\0\0') or len(seg) < 14 or seg[6] not in (0x49, 0x4d):
        return 0
    order = 'little' if seg[6] == 0x49 else 'big'
    ifd = 6 + int.from_bytes(seg[10:14], order)
    if ifd + 2 > len(seg):
        return 0
    for k in range(int.from_bytes(seg[ifd:ifd + 2], order)):
        e = ifd + 2 + 12 * k
        if e + 12 > len(seg):
            return 0
        if int.from_bytes(seg[e:e + 2], order) == 0x0112:
            v = int.from_bytes(seg[e + 8:e + 10], order)
            return v if 1 <= v <= 8 else 0
    return 0


def orientation_segment(o):
    body = b'Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0' + bytes([o]) + b'\0\0\0\0\0\0'
    return b'\xff\xe1' + (len(body) + 2).to_bytes(2, 'big') + body


def strip_jpeg(b):
    """A JPEG without metadata: APP0, APP2 ICC_PROFILE and APP14 stay, the EXIF orientation is rewritten alone,
    other APPn and comments go, nothing after the first EOI. None — not a well-formed JPEG."""
    if len(b) < 4 or b[:2] != b'\xff\xd8':
        return None
    out, i = [b[:2]], 2
    while i < len(b):
        if b[i] != 0xff:
            return None
        while i + 1 < len(b) and b[i + 1] == 0xff:
            i += 1
        if i + 1 >= len(b):
            return None
        m = b[i + 1]
        if m == 0xd9:
            out.append(b[i:i + 2])
            return b''.join(out)
        if m == 0x01 or 0xd0 <= m <= 0xd7:
            out.append(b[i:i + 2])
            i += 2
            continue
        if i + 4 > len(b):
            return None
        end = i + 2 + int.from_bytes(b[i + 2:i + 4], 'big')
        if end > len(b) or end < i + 4:
            return None
        seg, payload = b[i:end], b[i + 4:end]
        if m == 0xe1:
            o = exif_orientation(payload)
            if o > 1:
                out.append(orientation_segment(o))
        elif m in (0xe0, 0xee) or (m == 0xe2 and payload.startswith(b'ICC_PROFILE\0')):
            out.append(seg)
        elif not (0xe0 <= m <= 0xef) and m != 0xfe:
            out.append(seg)
        i = end
        if m == 0xda:
            j = i
            while j + 1 < len(b) and not (b[j] == 0xff and b[j + 1] != 0 and not 0xd0 <= b[j + 1] <= 0xd7):
                j += 1
            if j + 1 >= len(b):
                return None
            out.append(b[i:j])
            i = j
    return None


PNG_SIG = b'\x89PNG\r\n\x1a\n'
PNG_KEEP = {b'IHDR', b'PLTE', b'IDAT', b'IEND', b'tRNS', b'gAMA', b'cHRM', b'sRGB', b'iCCP', b'sBIT', b'pHYs'}


def strip_png(b):
    if not b.startswith(PNG_SIG):
        return None
    out, i = [b[:8]], 8
    while i + 12 <= len(b):
        n = int.from_bytes(b[i:i + 4], 'big')
        end = i + 12 + n
        if end > len(b):
            return None
        kind = b[i + 4:i + 8]
        if kind in PNG_KEEP:
            out.append(b[i:end])
        if kind == b'IEND':
            return b''.join(out)
        i = end
    return None


def strip_metadata(b):
    """(bytes, content type) without metadata, or None for anything but a JPEG or a PNG."""
    j = strip_jpeg(b)
    if j is not None:
        return j, 'image/jpeg'
    p = strip_png(b)
    return (p, 'image/png') if p is not None else None


# ---------------- Label import ----------------

def clean_box(box):
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        return None
    try:
        b = [max(0, min(1000, round(float(v)))) for v in box]
    except (TypeError, ValueError):
        return None
    return b if b[2] > b[0] and b[3] > b[1] else None


def pockets_from(entry):
    """One photo's entry of labels.json (pockets) or of binders.json (cards + empty) → studio pockets (src: import)."""
    out, skipped = [], 0
    raw = entry.get('pockets')
    if raw is None:
        raw = [{'kind': 'card', **c} for c in entry.get('cards', [])]
    for p in raw:
        kind, box = p.get('kind'), clean_box(p.get('box'))
        if kind not in KINDS or not box:
            skipped += 1
            continue
        q = {'kind': kind, 'box': box, 'src': 'import'}
        if kind == 'card' and p.get('id'):
            q['id'] = str(p['id'])
        q.update({f: True for f in FLAGS if p.get(f) is True})
        # Other simple fields of the hand labels stay as they are (certain: false — a guess to check in the studio,
        # name / match — what the card is when there is no catalog id yet).
        q.update({k: v for k, v in p.items() if k not in q and k not in FLAGS and k not in ('kind', 'box', 'id', 'src', 'auto')
                  and (isinstance(v, (bool, int, float)) or (isinstance(v, str) and len(v) <= 200))})
        out.append(q)
    return out, skipped


def read_labels(folder):
    """{file name: entry} from folder/labels.json in either format; {} without it."""
    f = Path(folder) / 'labels.json'
    if not f.exists():
        return {}
    data = json.loads(f.read_text())
    if isinstance(data, dict) and isinstance(data.get('samples'), list):
        return {s['file']: s for s in data['samples'] if s.get('file') and not s.get('check')}
    return {k: v for k, v in data.items() if isinstance(v, dict)} if isinstance(data, dict) else {}


def merge_import(label, entry, status):
    pockets, skipped = pockets_from(entry)
    out = {**label, 'pockets': pockets, 'status': status, 'source': 'labels.json',
           'sideways': entry.get('sideways') is True, 'note': str(entry.get('note') or label.get('note') or '')}
    return out, skipped


# ---------------- HTTP ----------------

class Api:
    def __init__(self, url, token):
        self.url, self.token = url.rstrip('/'), token

    def call(self, method, path, body=None, headers=None, raw=False):
        h = {'authorization': 'Bearer ' + self.token, 'user-agent': UA, **(headers or {})}
        if isinstance(body, (dict, list)):
            body, h['content-type'] = json.dumps(body).encode(), 'application/json'
        req = urllib.request.Request(self.url + '/api/labels/' + path, data=body, method=method, headers=h)
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    data = r.read()
                    return data if raw else json.loads(data)
            except urllib.error.HTTPError as e:
                # The site's per-IP limit (240 requests a minute): wait and repeat; a big push or pull can reach it.
                if e.code == 429 and attempt < 3:
                    wait = min(65, int(e.headers.get('retry-after') or 60))
                    print(f'  rate limit, waiting {wait} s', flush=True)
                    time.sleep(wait)
                    continue
                return self.failure(e)

    @staticmethod
    def failure(e):
        """An HTTP error → {error, status} (the server's JSON error code when there is one)."""
        text = e.read().decode(errors='replace')[:300]
        try:
            return {'error': json.loads(text).get('error', text), 'status': e.code}
        except (ValueError, AttributeError):
            return {'error': text, 'status': e.code}

    def items(self):
        out, cursor = [], None
        while True:
            r = self.call('GET', 'list' + ('?cursor=' + urllib.parse.quote(cursor) if cursor else ''))
            if r.get('error'):
                raise SystemExit(f"list: {r['error']} ({r.get('status')})")
            out += r['items']
            cursor = r.get('cursor')
            if not cursor:
                return out


def token_from_env():
    t = os.environ.get('POKE_LABELS_TOKEN', '').strip()
    f = Path.home() / '.config/poke/labels-token'
    if not t and f.exists():
        t = f.read_text().strip()
    if not t:
        raise SystemExit('No token: POKE_LABELS_TOKEN or ~/.config/poke/labels-token (the LABELS_TOKEN Worker secret)')
    return t


def image_info(data):
    """(oriented width, height, a JPEG preview) with Pillow; (None, None, None) without it."""
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return None, None, None
    with Image.open(io.BytesIO(data)) as im:
        im = ImageOps.exif_transpose(im)
        w, h = im.size
        im = im.convert('RGB')
        im.thumbnail((480, 480))
        buf = io.BytesIO()
        im.save(buf, 'JPEG', quality=78)
    return w, h, buf.getvalue()


# ---------------- Commands ----------------

def push(api, folder, status='prelabeled', force=False):
    folder = Path(folder).expanduser()
    files = sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXT)
    labels = read_labels(folder)
    if labels:
        print(f'labels.json: {len(labels)} photos')
    done = {'uploaded': 0, 'existed': 0, 'imported': 0, 'kept': 0}
    for p in files:
        clean = strip_metadata(p.read_bytes())
        if not clean:
            print(f'  {p.name}: not a JPEG or PNG, skipped')
            continue
        data, kind = clean
        r = api.call('PUT', 'photo?name=' + urllib.parse.quote(p.name), data, {'content-type': kind})
        if r.get('error'):
            raise SystemExit(f'{p.name}: {r["error"]} ({r.get("status")})')
        pid = r['id']
        done['existed' if r['existed'] else 'uploaded'] += 1
        w, h, thumb = image_info(data)
        if thumb and not r['existed']:
            api.call('PUT', f'thumb/{pid}', thumb, {'content-type': 'image/jpeg'})
        cur = api.call('GET', f'label/{pid}')
        label, etag = cur['label'], cur['etag']
        if w and not label.get('w'):
            label = {**label, 'w': w, 'h': h}
        entry = labels.get(p.name)
        line = f'  {p.name}: {pid}' + (' (already there)' if r['existed'] else '')
        if entry and (force or (label.get('status') == 'new' and not label.get('pockets'))):
            label, skipped = merge_import(label, entry, status)
            done['imported'] += 1
            line += f', labels imported: {len(label["pockets"])} frames' + (f' ({skipped} skipped)' if skipped else '')
        elif entry:
            done['kept'] += 1
            line += ', has labels in the studio — kept (--force to import over them)'
        if label is not cur['label']:
            s = api.call('PUT', f'label/{pid}', label, {'if-match': etag})
            if s.get('error'):
                raise SystemExit(f'{p.name}: saving the label — {s["error"]}')
        print(line)
    print(', '.join(f'{k} {v}' for k, v in done.items()))


def pull(api, out=STUDIO, everything=False):
    out = Path(out).expanduser()
    (out / 'photos').mkdir(parents=True, exist_ok=True)
    (out / 'labels').mkdir(parents=True, exist_ok=True)
    items = api.items()
    take = [i for i in items if everything or i['status'] == 'reviewed']
    keep, notes = set(), {}
    for i in take:
        r = api.call('GET', f'label/{i["id"]}')
        if r.get('error'):
            raise SystemExit(f'{i["id"]}: {r["error"]}')
        label = r['label']
        photo = next((q for q in (out / 'photos').glob(i['id'] + '.*')), None)
        if not photo:
            data = api.call('GET', f'photo/{i["id"]}', raw=True)
            if isinstance(data, dict):
                raise SystemExit(f'{i["id"]}: photo — {data["error"]}')
            photo = out / 'photos' / (i['id'] + ('.png' if data.startswith(PNG_SIG) else '.jpg'))
            photo.write_bytes(data)
        (out / 'labels' / f'{i["id"]}.json').write_text(json.dumps(label, ensure_ascii=False, indent=1) + '\n')
        keep.add(i['id'])
        hint = notes_of(label)
        if hint:
            notes[i['id']] = hint
    # A label that is no longer reviewed (reopened in the studio) leaves the local set too.
    for f in (out / 'labels').glob('*.json'):
        if f.stem not in keep:
            f.unlink()
    (out / 'notes.json').write_text(json.dumps(notes, ensure_ascii=False, indent=1) + '\n')
    print(f'{out}: {len(keep)} labels ({"all" if everything else "reviewed"}), {len(items)} photos in the studio, '
          f'notes on {len(notes)} photos (notes.json)')


def notes_of(label):
    """The owner's hints of one label: { file, note, pockets: [{ n (1-based), kind, id, box, note }] }, or None without any."""
    pockets = [{'n': k + 1, 'kind': p.get('kind'), **({'id': p['id']} if p.get('id') else {}), 'box': p.get('box'), 'note': p['note'].strip()}
               for k, p in enumerate(label.get('pockets', [])) if str(p.get('note') or '').strip()]
    note = str(label.get('note') or '').strip()
    return {'file': label.get('file', ''), 'note': note, 'pockets': pockets} if note or pockets else None


def show(api):
    items = api.items()
    by = {}
    for i in items:
        by[i['status']] = by.get(i['status'], 0) + 1
        print(f"{i['id']}  {i['status']:<10} {i['pockets']:>3} frames  {i['file'][:40]:<40} {','.join(i['issues'])}")
    print(', '.join(f'{k} {v}' for k, v in sorted(by.items())) or 'empty')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--url', default=os.environ.get('POKE_LABELS_URL', 'https://poke.zifter.dev'))
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('push')
    p.add_argument('folder')
    p.add_argument('--status', default='prelabeled', choices=['new', 'prelabeled', 'reviewed'],
                   help='the status of imported labels (prelabeled — the owner still reviews them in the studio)')
    p.add_argument('--force', action='store_true', help='import labels.json over labels already in the studio')
    p = sub.add_parser('pull')
    p.add_argument('--all', action='store_true', help='every label, not only reviewed ones')
    p.add_argument('--out', default=str(STUDIO))
    sub.add_parser('list')
    a = ap.parse_args(argv)
    api = Api(a.url, token_from_env())
    if a.cmd == 'push':
        push(api, a.folder, a.status, a.force)
    elif a.cmd == 'pull':
        pull(api, a.out, a.all)
    else:
        show(api)


if __name__ == '__main__':
    sys.exit(main())
