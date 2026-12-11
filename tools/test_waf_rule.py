"""The WAF Rate limiting rule (cloudflare/waf-rate-limit.json): free tier limits and which paths it counts.

The expression is parsed by a small evaluator of a subset of the Cloudflare rules language (in {…}, starts_with, eq, and, or, not),
needed only here. Checks: a 10 s window and block, counting by IP, a threshold of 30–50 per 10 s (above one user's normal
use, below the daily Worker quota within a few hours); all /api paths that invoke the Worker are counted,
except the cacheable catalog and rank snapshots; /img/ is not counted (bursts of misses, IMG_LIMIT in the Worker); other zone hosts are not affected; tools/cf_waf.py rejects a rule outside these bounds.
"""
import json, pathlib, re

ROOT = pathlib.Path(__file__).resolve().parents[1]
RULE = json.loads((ROOT / 'cloudflare/waf-rate-limit.json').read_text())
TOKEN = re.compile(r'\s*(\(|\)|\{|\}|,|"[^"]*"|[A-Za-z_][A-Za-z0-9_.]*)')


def tokens(text):
    out, pos = [], 0
    while pos < len(text.rstrip()):
        m = TOKEN.match(text, pos)
        assert m, 'not parsed: ' + text[pos:]
        out.append(m.group(1)); pos = m.end()
    return out


def evaluate(expr, req):
    toks, i = tokens(expr), 0

    def peek():
        return toks[i] if i < len(toks) else None

    def take(expected=None):
        nonlocal i
        tok = toks[i]; i += 1
        assert expected is None or tok == expected, (expected, tok)
        return tok

    def value():
        tok = take()
        return tok[1:-1] if tok.startswith('"') else req[tok]

    def atom():
        if peek() == '(':
            take('('); v = disj(); take(')'); return v
        if peek() == 'not':
            take(); return not atom()
        if peek() == 'starts_with':
            take(); take('('); field = value(); take(','); prefix = value(); take(')')
            return field.startswith(prefix)
        field = value(); op = take()
        if op == 'eq':
            return field == value()
        assert op == 'in', op
        take('{'); items = []
        while peek() != '}':
            items.append(value())
        take('}')
        return field in items

    def conj():
        v = atom()
        while peek() == 'and':
            take(); v = atom() and v
        return v

    def disj():
        v = conj()
        while peek() == 'or':
            take(); v = conj() or v
        return v

    result = disj()
    assert i == len(toks), 'extra tokens in the expression: ' + ' '.join(toks[i:])
    return result


def counted(host, path):
    return evaluate(RULE['expression'], {'http.host': host, 'http.request.uri.path': path})


rl = RULE['ratelimit']
# Free tier: the window and block are only 10 s, counting by IP (Cloudflare adds cf.colo.id itself).
assert rl['period'] == 10 and rl['mitigation_timeout'] == 10, rl
assert set(rl['characteristics']) == {'ip.src', 'cf.colo.id'}, rl
assert RULE['action'] == 'block' and RULE['enabled'] is True
# Counted requests of one user's normal use per 10 s: a guest's first open — /api/drive/session and /api/config
# (+ image domain misses /img/), a Drive sync — 1–3, a binder scan session — /img/ misses and /api/photo,
# viewing /shared — resolve + config. That is single digits; a threshold of 50 has a big margin; at 50 per 10 s one IP uses up
# the daily 100k invocations no sooner than in ~5.5 h, and the hourly alert arrives earlier (it was 200 — ~85 min).
assert 30 <= rl['requests_per_period'] <= 50, rl['requests_per_period']
# *.workers.dev is closed: the zone rule does not apply there, so neither the config, nor the code, nor the docs refer to it.
WRANGLER = (ROOT / 'wrangler.jsonc').read_text()
assert re.search(r'"workers_dev":\s*false', WRANGLER) and re.search(r'"preview_urls":\s*false', WRANGLER)
for path in [*ROOT.glob('worker/*.js'), *ROOT.glob('web/**/*.js'), *ROOT.glob('web/**/*.html'), ROOT / 'src/Code.js',
             ROOT / 'tools/r2-cors.json', ROOT / 'README.md', ROOT / 'README.ru.md', ROOT / 'SECURITY.md', ROOT / 'web/_headers']:
    assert 'pokemon-collection.workers.dev' not in path.read_text(), path
import sys
sys.path.insert(0, str(ROOT / 'tools'))
import cf_waf  # noqa: E402
assert cf_waf.problems(cf_waf.proposed()) == [], cf_waf.problems(cf_waf.proposed())
assert cf_waf.problems({**RULE, 'ratelimit': {**rl, 'requests_per_period': 200}}), 'cf_waf rejects a generous threshold'
assert cf_waf.problems({**RULE, 'expression': RULE['expression'] + ' or http.host eq "pokedex.pokemon-collection.workers.dev"'})

for host in ('poke.zifter.dev', 'cards.zifter.dev'):
    for path in ('/api/drive/sync', '/api/drive/session', '/api/shared/resolve', '/api/shared/resolve/trade',
                 '/api/shared/' + 'a' * 64 + '/x', '/api/event', '/api/feedback', '/api/feedback/vote', '/api/photo',
                 '/api/catalog/extra', '/api/unknown', '/api/config', '/api/health', '/api/feedback/stats'):
        assert counted(host, path), (host, path)
    # /img/ — not: image domain misses come in bursts (set logos), IMG_LIMIT in the Worker holds them.
    for path in ('/api/catalog', '/api/price-ranks', '/', '/app.js', '/shared', '/en/', '/img/images.pokemontcg.io/sv1/1.png'):
        assert not counted(host, path), (host, path)
for host in ('zifter.dev', 'img.poke.zifter.dev', 'other.zifter.dev'):
    assert not counted(host, '/api/drive/sync'), host
# The evaluator itself: and binds tighter than or, not, parentheses.
assert evaluate('(http.host eq "a" or http.host eq "b" and not http.host in {"b"})', {'http.host': 'a'})
assert not evaluate('(http.host eq "x" or http.host eq "b" and not http.host in {"b"})', {'http.host': 'b'})
print(f"PASS: WAF rule — Free (10 s, IP), threshold {rl['requests_per_period']}, /api is counted (except the catalog snapshots), /img/ is not, other hosts are not; cf_waf checks the bounds")
