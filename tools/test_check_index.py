"""tools/check_index.py without network: cards with a working image missing from the index fail the check,
dead images (404, card back) and cards without an image are only noted, a saved catalog file is read like the live one."""
from pathlib import Path
import hashlib, json, subprocess, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_index as ci  # noqa: E402

catalog = [('a-1', 'https://img/a-1'), ('mep-116', 'https://img/mep-116'), ('mcd14-1', 'https://img/mcd14-1'),
           ('mep-999', 'https://img/mep-999'), ('mep-Museum', '')]
works = {'https://img/a-1', 'https://img/mep-116'}
missing, dead = ci.check(catalog, {'a-1'}, probe=lambda url: url in works)
assert missing == ['mep-116'], missing
assert dead == ['mcd14-1', 'mep-999'], dead
assert ci.check(catalog, {'a-1', 'mep-116'}, probe=lambda url: url in works)[0] == []

# image_ok: the scrydex card back and a 404 are dead images.
real = ci.fetch
try:
    pages = {'back': b'x', 'card': b'png', 'gone': None}
    ci.CARD_BACK_MD5 = hashlib.md5(b'x').hexdigest()
    ci.fetch = lambda url, tries=4: pages[url]
    assert ci.image_ok('card') and not ci.image_ok('back') and not ci.image_ok('gone')
finally:
    ci.fetch = real

# The CLI on a saved snapshot: exit 1 with the missing id, then 0 once the index has it (images: local files, no network).
with tempfile.TemporaryDirectory() as tmp:
    t = Path(tmp)
    (t / 'card.png').write_bytes(b'png')
    cols = ['card_id', 'name', 'image']
    snap = {'ok': True, 'catalogCols': cols, 'catalog': [['a-1', 'A', (t / 'card.png').as_uri()],
                                                         ['b-2', 'B', (t / 'card.png').as_uri()], ['c-3', 'C', '']]}
    (t / 'catalog.json').write_text(json.dumps(snap))
    (t / 'phash.json').write_text(json.dumps({'ids': ['a-1'], 'built': '2026-01-01'}))
    run = lambda: subprocess.run([sys.executable, str(Path(ci.__file__)), '--catalog', str(t / 'catalog.json'),
                                  '--index', str(t / 'phash.json')], capture_output=True, text=True)
    r = run()
    assert r.returncode == 1 and 'b-2' in r.stdout and 'make phash' in r.stdout, r.stdout + r.stderr
    (t / 'phash.json').write_text(json.dumps({'ids': ['a-1', 'b-2'], 'built': '2026-01-02'}))
    r = run()
    assert r.returncode == 0 and 'PASS' in r.stdout, r.stdout + r.stderr

print('PASS: index freshness check — a card with a working image missing from phash.json fails, dead images and empty ones are notes, a saved catalog works offline')
