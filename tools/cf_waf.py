"""Правило WAF Rate limiting зоны из cloudflare/waf-rate-limit.json: показать текущее и предлагаемое, применить по --apply.

Нужны переменные окружения (в репозиторий не попадают): CLOUDFLARE_API_TOKEN — токен с правом Zone → Zone WAF → Edit
для зоны сайта, CF_ZONE_ID — ID зоны (панель Cloudflare → домен → Overview). Без --apply ничего не меняет.
Бесплатный тариф допускает одно правило; если в фазе уже есть ровно одно, оно заменяется на месте (тот же id).
"""
import argparse, json, os, pathlib, sys, urllib.error, urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
API = 'https://api.cloudflare.com/client/v4'


def call(method, path, token, body=None):
    req = urllib.request.Request(API + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        return json.loads(e.read() or b'{}') | {'status': e.code}


def proposed():
    rule = json.loads((ROOT / 'cloudflare/waf-rate-limit.json').read_text())
    rule.pop('_comment', None)
    return rule


# Рамки правила (tools/test_waf_rule.py): Free — окно и блок 10 с, счёт по IP; порог не щедрее 50 за 10 с;
# только хосты сервиса. Адрес *.workers.dev закрыт в wrangler.jsonc — правило зоны на него не действует.
MAX_PER_10S = 50


def problems(rule):
    out = []
    rl = rule.get('ratelimit') or {}
    if rl.get('period') != 10 or rl.get('mitigation_timeout') != 10:
        out.append('Free: period и mitigation_timeout — 10 с')
    if set(rl.get('characteristics') or []) != {'ip.src', 'cf.colo.id'}:
        out.append('счёт по ip.src и cf.colo.id')
    if not 0 < int(rl.get('requests_per_period') or 0) <= MAX_PER_10S:
        out.append(f'порог больше {MAX_PER_10S} за 10 с')
    if 'workers.dev' in rule.get('expression', ''):
        out.append('workers.dev закрыт, в правиле ему не место')
    if rule.get('action') != 'block' or rule.get('enabled') is not True:
        out.append('action block и enabled')
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--apply', action='store_true', help='записать правило в Cloudflare')
    a = ap.parse_args()
    token, zone = os.environ.get('CLOUDFLARE_API_TOKEN'), os.environ.get('CF_ZONE_ID')
    rule = proposed()
    print('Предлагаемое правило:\n' + json.dumps(rule, ensure_ascii=False, indent=1))
    bad = problems(rule)
    if bad:
        print('Правило вне рамок: ' + '; '.join(bad))
        return 2
    if not token or not zone:
        print('Нет CLOUDFLARE_API_TOKEN или CF_ZONE_ID — показано только предлагаемое правило.')
        return 0 if not a.apply else 2
    cur = call('GET', f'/zones/{zone}/rulesets/phases/http_ratelimit/entrypoint', token)
    rules = (cur.get('result') or {}).get('rules') or []
    print(f'Сейчас правил в фазе http_ratelimit: {len(rules)}')
    for r in rules:
        print(json.dumps({k: r.get(k) for k in ('id', 'description', 'expression', 'action', 'ratelimit', 'enabled')}, ensure_ascii=False, indent=1))
    if not a.apply:
        print('Ничего не изменено (добавьте --apply).')
        return 0
    if len(rules) == 1:
        res = call('PATCH', f"/zones/{zone}/rulesets/{cur['result']['id']}/rules/{rules[0]['id']}", token, rule)
    elif not rules:
        res = call('PUT', f'/zones/{zone}/rulesets/phases/http_ratelimit/entrypoint', token, {'rules': [rule]})
    else:
        print('В фазе больше одного правила — замените вручную в панели.'); return 2
    ok = res.get('success') is True
    print('Готово.' if ok else 'Ошибка: ' + json.dumps(res.get('errors') or res, ensure_ascii=False))
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
