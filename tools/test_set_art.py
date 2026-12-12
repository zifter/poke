"""tools/build_set_art.py offline: the source is pinned by revision and SHA-256, hand-added logos are kept."""
import hashlib, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import build_set_art as b  # noqa: E402

assert re.fullmatch(r'[0-9a-f]{40}', b.REVISION) and re.fullmatch(r'[0-9a-f]{64}', b.SOURCE_SHA256)
assert '/master/' not in b.source_url(b.REVISION) and b.REVISION in b.source_url(b.REVISION)
data = b'[{"id": "x"}]'
assert b.checked(data, hashlib.sha256(data).hexdigest()) == data
try:
    b.checked(data + b' ', hashlib.sha256(data).hexdigest())
    raise AssertionError('a changed source was accepted')
except SystemExit:
    pass
rows = [{'id': f's{i}', 'images': {'logo': f'https://images.pokemontcg.io/s{i}/logo.png'}} for i in range(101)]
art = b.artwork(rows, {'me3': 'https://images.scrydex.com/pokemon/me3-logo/logo', 's1': 'old'})
assert art['me3'].endswith('me3-logo/logo') and art['s1'].endswith('s1/logo.png') and len(art) == 102
prev = b.previous_art()
assert len(prev) > 100 and 'me3' in prev, 'the current web/set-art.js is readable'
print('PASS: build_set_art: source revision and SHA-256 pinned, a changed source is rejected, hand-added logos kept')
