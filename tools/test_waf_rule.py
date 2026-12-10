"""Правило WAF Rate limiting (cloudflare/waf-rate-limit.json): ограничения бесплатного тарифа и какие пути оно считает.

Выражение разбирается маленьким вычислителем подмножества языка правил Cloudflare (in {…}, starts_with, eq, and, or, not),
который нужен только здесь. Проверяет: окно и блок 10 с, счёт по IP, порог выше обычного запуска приложения целым классом
за одним адресом; считаются запись и дорогие пути (Drive, ссылки, обмены, события, обратная связь, фото), не считается
кэшируемое чтение (каталог, ранги, конфиг, health); другие хосты зоны не затрагиваются.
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
# Запуск приложения — до ~15 запросов /api за 10 с; класс из 30 человек за одним IP не должен упираться (было 100).
assert 30 * 6 <= rl['requests_per_period'] <= 300, rl['requests_per_period']

for host in ('poke.zifter.dev', 'cards.zifter.dev'):
    for path in ('/api/drive/sync', '/api/drive/session', '/api/shared/resolve', '/api/shared/resolve/trade',
                 '/api/shared/' + 'a' * 64 + '/x', '/api/event', '/api/feedback', '/api/feedback/vote', '/api/photo',
                 '/api/catalog/extra', '/api/unknown'):
        assert counted(host, path), (host, path)
    for path in ('/api/catalog', '/api/price-ranks', '/api/config', '/api/health', '/', '/app.js', '/img/images.pokemontcg.io/sv1/1.png', '/shared'):
        assert not counted(host, path), (host, path)
for host in ('zifter.dev', 'img.poke.zifter.dev', 'other.zifter.dev'):
    assert not counted(host, '/api/drive/sync'), host
# Вычислитель сам по себе: приоритет and над or, not, скобки.
assert evaluate('(http.host eq "a" or http.host eq "b" and not http.host in {"b"})', {'http.host': 'a'})
assert not evaluate('(http.host eq "x" or http.host eq "b" and not http.host in {"b"})', {'http.host': 'b'})
print(f"PASS: правило WAF — Free (10 с, IP), порог {rl['requests_per_period']}, считаются запись и дорогие пути /api, кэшируемое чтение и другие хосты — нет")
