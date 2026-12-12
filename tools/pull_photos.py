"""Download the photo training set from the private R2 bucket pokedex-photos to a Mac.

Photos and labels are sent by the app after "Add" (worker/index.js, POST /api/photo):
photos/<cards|booster>/<YYYY>/<MM>/<DD>/<id>.jpg + .json. The script downloads only new files into
~/.cache/pokemon-collection/photos/ (the same structure) and prints a summary. Access is the wrangler sign-in on this Mac
(the OAuth token from its config, refreshed via `wrangler whoami` before the run).

  tools/.venv/bin/python tools/pull_photos.py          — download what is new
  tools/.venv/bin/python tools/pull_photos.py --list   — only count
"""
import argparse, json, re, subprocess, sys, urllib.parse, urllib.request
from pathlib import Path

BUCKET = 'pokedex-photos'
OUT = Path.home() / '.cache/pokemon-collection/photos'
ROOT = Path(__file__).resolve().parents[1]
# The same exact version as WRANGLER_VERSION in the Makefile (tools/test_pins.py checks).
WRANGLER = 'wrangler@4.173.1'
CONFIG = Path.home() / 'Library/Preferences/.wrangler/config/default.toml'
API = 'https://api.cloudflare.com/client/v4'


def auth():
    who = subprocess.run(['npx', '-y', WRANGLER, 'whoami'], cwd=ROOT, capture_output=True, text=True).stdout
    account = re.search(r'\b([0-9a-f]{32})\b', who)
    token = re.search(r'^oauth_token\s*=\s*"([^"]+)"', CONFIG.read_text(), re.M)
    if not account or not token:
        sys.exit('no wrangler sign-in: npx wrangler login')
    return account.group(1), token.group(1)


def call(url, token):
    req = urllib.request.Request(url, headers={'Authorization': f'Bearer {token}'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def objects(account, token):
    cursor = ''
    while True:
        q = {'prefix': 'photos/', 'per_page': 1000, **({'cursor': cursor} if cursor else {})}
        data = json.loads(call(f'{API}/accounts/{account}/r2/buckets/{BUCKET}/objects?{urllib.parse.urlencode(q)}', token))
        yield from (o['key'] for o in data.get('result', []))
        cursor = (data.get('result_info') or {}).get('cursor')
        if not cursor or not (data.get('result_info') or {}).get('is_truncated'):
            return


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--list', action='store_true')
    a = ap.parse_args()
    account, token = auth()
    keys = sorted(objects(account, token))
    new = [k for k in keys if not (OUT / k).exists()]
    photos = [k for k in keys if k.endswith('.jpg')]
    kinds = {k: sum(1 for p in photos if p.startswith(f'photos/{k}/')) for k in ('cards', 'booster')}
    print(f'in the bucket: {len(photos)} photos (cards {kinds["cards"]}, boosters {kinds["booster"]}), new files: {len(new)}')
    if a.list:
        return
    for k in new:
        dest = OUT / k
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(call(f'{API}/accounts/{account}/r2/buckets/{BUCKET}/objects/{urllib.parse.quote(k)}', token))
    print(f'downloaded to {OUT}')


if __name__ == '__main__':
    main()
