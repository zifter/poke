"""Refreshes set artwork links from the source catalogues (not collection data).
SSL_CERT_FILE=/etc/ssl/cert.pem python3 tools/build_set_art.py

The source is pinned: a PokemonTCG/pokemon-tcg-data revision (REVISION) and the SHA-256 of sets/en.json at it (SOURCE_SHA256).
The same project version always produces the same web/set-art.js. New sets in the source mean an explicit update:
  python3 tools/build_set_art.py --update   prints the current master REVISION and SHA-256 to paste here.
Logos missing from the source (added by hand, e.g. scrydex for the newest sets) are kept.
"""
import argparse, hashlib, json, re, sys
from pathlib import Path
from urllib.request import urlopen

REPO = 'PokemonTCG/pokemon-tcg-data'
REVISION = '90f27d0e14cefe48ccb2b8922a7a356b2fcf0072'   # master as of 2026-11-08
SOURCE_SHA256 = '2142042e7f7a497e7ac198694a1d552846e04643842c117fca8b427eb5aa2b23'
OUT = Path(__file__).resolve().parents[1] / 'web/set-art.js'


def source_url(revision):
    return f'https://raw.githubusercontent.com/{REPO}/{revision}/sets/en.json'


def checked(data, expected):
    digest = hashlib.sha256(data).hexdigest()
    if digest != expected:
        raise SystemExit(f'SHA-256 of sets/en.json {digest} differs from the pinned {expected}; file not changed')
    return data


def artwork(rows, previous):
    art = {s['id']: s['images']['logo'] for s in rows if s.get('images', {}).get('logo')}
    assert len(art) > 100, 'Incomplete source catalogue; file not changed'
    return {**art, **{k: v for k, v in previous.items() if k not in art}}


def previous_art():
    if not OUT.exists():
        return {}
    return dict(re.findall(r'^\s*"([^"]+)": "([^"]+)",?$', OUT.read_text(), re.M))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--update', action='store_true', help='print the revision and SHA-256 of the current master for an update')
    a = ap.parse_args()
    if a.update:
        head = json.load(urlopen(f'https://api.github.com/repos/{REPO}/commits/master', timeout=30))['sha']
        data = urlopen(source_url(head), timeout=30).read()
        print(f"REVISION = '{head}'\nSOURCE_SHA256 = '{hashlib.sha256(data).hexdigest()}'")
        return 0
    rows = json.loads(checked(urlopen(source_url(REVISION), timeout=30).read(), SOURCE_SHA256))
    art = artwork(rows, previous_art())
    OUT.write_text('// Set artwork; source: ' + source_url(REVISION) + '\n'
                   '// Images are cached by the service worker after the first view.\n'
                   'export const SET_ART = ' + json.dumps(art, ensure_ascii=False, indent=2) + ';\n')
    print(f'Logos: {len(art)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
