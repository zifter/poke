"""Правило WAF Rate limiting (cloudflare/waf-rate-limit.json): ограничения бесплатного тарифа и какие пути оно считает.

Выражение разбирается маленьким вычислителем подмножества языка правил Cloudflare (in {…}, starts_with, eq, and, or, not),
который нужен только здесь. Проверяет: окно и блок 10 с, счёт по IP, порог 30–50 за 10 с (выше обычной работы одного
пользователя, ниже суточной квоты Worker за несколько часов); считаются все пути /api, которые запускают Worker,
кроме кэшируемых снимков каталога и рангов; /img/ не считается (пачки промахов, IMG_LIMIT в Worker); другие хосты зоны не затрагиваются; tools/cf_waf.py отвергает правило вне этих рамок.
"""
import json, pathlib, re

ROOT = pathlib.Path(__file__).resolve().parents[1]
RULE = json.loads((ROOT / 'cloudflare/waf-rate-limit.json').read_text())
TOKEN = re.compile(r'\s*(\(|\)|\{|\}|,|"[^"]*"|[A-Za-z_][A-Za-z0-9_.]*)')


def tokens(text):
    out, pos = [], 0
    while pos < len(text.rstrip()):
        m = TOKEN.match(text, pos)
        assert m, 'не разобрано: ' + text[pos:]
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
    assert i == len(toks), 'лишнее в выражении: ' + ' '.join(toks[i:])
    return result


def counted(host, path):
    return evaluate(RULE['expression'], {'http.host': host, 'http.request.uri.path': path})


rl = RULE['ratelimit']
# Бесплатный тариф: окно и блок только 10 с, счёт по IP (cf.colo.id Cloudflare добавляет сам).
assert rl['period'] == 10 and rl['mitigation_timeout'] == 10, rl
assert set(rl['characteristics']) == {'ip.src', 'cf.colo.id'}, rl
assert RULE['action'] == 'block' and RULE['enabled'] is True
# Считаемые запросы обычной работы одного пользователя за 10 с: первое открытие гостя — /api/drive/session и /api/config
# (+ промахи домена картинок /img/), синхронизация Drive — 1–3, сессия сканирования биндера — /img/ промахи и /api/photo,
# просмотр /shared — resolve + config. Это единицы, порог 50 — с большим запасом; при 50 за 10 с один IP выбирает
# суточные 100 тыс. вызовов не раньше чем за ~5,5 ч, а часовой алерт приходит раньше (было 200 — ~85 мин).
assert 30 <= rl['requests_per_period'] <= 50, rl['requests_per_period']
# *.workers.dev закрыт: правило зоны там не действует, поэтому ни конфиг, ни код, ни документация на него не ссылаются.
WRANGLER = (ROOT / 'wrangler.jsonc').read_text()
assert re.search(r'"workers_dev":\s*false', WRANGLER) and re.search(r'"preview_urls":\s*false', WRANGLER)
for path in [*ROOT.glob('worker/*.js'), *ROOT.glob('web/**/*.js'), *ROOT.glob('web/**/*.html'), ROOT / 'src/Code.js',
             ROOT / 'tools/r2-cors.json', ROOT / 'README.md', ROOT / 'README.ru.md', ROOT / 'SECURITY.md', ROOT / 'web/_headers']:
    assert 'pokemon-collection.workers.dev' not in path.read_text(), path
import sys
sys.path.insert(0, str(ROOT / 'tools'))
import cf_waf  # noqa: E402
assert cf_waf.problems(cf_waf.proposed()) == [], cf_waf.problems(cf_waf.proposed())
assert cf_waf.problems({**RULE, 'ratelimit': {**rl, 'requests_per_period': 200}}), 'cf_waf отвергает щедрый порог'
assert cf_waf.problems({**RULE, 'expression': RULE['expression'] + ' or http.host eq "pokedex.pokemon-collection.workers.dev"'})

for host in ('poke.zifter.dev', 'cards.zifter.dev'):
    for path in ('/api/drive/sync', '/api/drive/session', '/api/shared/resolve', '/api/shared/resolve/trade',
                 '/api/shared/' + 'a' * 64 + '/x', '/api/event', '/api/feedback', '/api/feedback/vote', '/api/photo',
                 '/api/catalog/extra', '/api/unknown', '/api/config', '/api/health', '/api/feedback/stats'):
        assert counted(host, path), (host, path)
    # /img/ — нет: промахи домена картинок идут пачками (логотипы сетов), их держит IMG_LIMIT в Worker.
    for path in ('/api/catalog', '/api/price-ranks', '/', '/app.js', '/shared', '/en/', '/img/images.pokemontcg.io/sv1/1.png'):
        assert not counted(host, path), (host, path)
for host in ('zifter.dev', 'img.poke.zifter.dev', 'other.zifter.dev'):
    assert not counted(host, '/api/drive/sync'), host
# Вычислитель сам по себе: приоритет and над or, not, скобки.
assert evaluate('(http.host eq "a" or http.host eq "b" and not http.host in {"b"})', {'http.host': 'a'})
assert not evaluate('(http.host eq "x" or http.host eq "b" and not http.host in {"b"})', {'http.host': 'b'})
print(f"PASS: правило WAF — Free (10 с, IP), порог {rl['requests_per_period']}, считаются /api (кроме снимков каталога), /img/ — нет, другие хосты — нет; cf_waf проверяет рамки")
