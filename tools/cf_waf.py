"""The zone WAF Rate limiting rule from cloudflare/waf-rate-limit.json: show the current and proposed rule, apply with --apply.

Needs environment variables (they never get into the repository): CLOUDFLARE_API_TOKEN — a token with Zone → Zone WAF → Edit
for the site zone, CF_ZONE_ID — the zone ID (Cloudflare dashboard → domain → Overview). Without --apply nothing changes.
The free tier allows one rule; if the phase already has exactly one, it is replaced in place (the same id).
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


# Rule bounds (tools/test_waf_rule.py): Free — a 10 s window and block, counting by IP; the threshold no looser than 50 per 10 s;
# service hosts only. The *.workers.dev address is closed in wrangler.jsonc — the zone rule does not apply to it.
MAX_PER_10S = 50


def problems(rule):
    out = []
    rl = rule.get('ratelimit') or {}
    if rl.get('period') != 10 or rl.get('mitigation_timeout') != 10:
        out.append('Free: period and mitigation_timeout must be 10 s')
    if set(rl.get('characteristics') or []) != {'ip.src', 'cf.colo.id'}:
        out.append('count by ip.src and cf.colo.id')
    if not 0 < int(rl.get('requests_per_period') or 0) <= MAX_PER_10S:
        out.append(f'threshold above {MAX_PER_10S} per 10 s')
    if 'workers.dev' in rule.get('expression', ''):
        out.append('workers.dev is closed and does not belong in the rule')
    if rule.get('action') != 'block' or rule.get('enabled') is not True:
        out.append('action block and enabled')
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--apply', action='store_true', help='write the rule to Cloudflare')
    a = ap.parse_args()
    token, zone = os.environ.get('CLOUDFLARE_API_TOKEN'), os.environ.get('CF_ZONE_ID')
    rule = proposed()
    print('Proposed rule:\n' + json.dumps(rule, ensure_ascii=False, indent=1))
    bad = problems(rule)
    if bad:
        print('Rule out of bounds: ' + '; '.join(bad))
        return 2
    if not token or not zone:
        print('No CLOUDFLARE_API_TOKEN or CF_ZONE_ID — showing only the proposed rule.')
        return 0 if not a.apply else 2
    cur = call('GET', f'/zones/{zone}/rulesets/phases/http_ratelimit/entrypoint', token)
    rules = (cur.get('result') or {}).get('rules') or []
    print(f'Rules in the http_ratelimit phase now: {len(rules)}')
    for r in rules:
        print(json.dumps({k: r.get(k) for k in ('id', 'description', 'expression', 'action', 'ratelimit', 'enabled')}, ensure_ascii=False, indent=1))
    if not a.apply:
        print('Nothing changed (add --apply).')
        return 0
    if len(rules) == 1:
        res = call('PATCH', f"/zones/{zone}/rulesets/{cur['result']['id']}/rules/{rules[0]['id']}", token, rule)
    elif not rules:
        res = call('PUT', f'/zones/{zone}/rulesets/phases/http_ratelimit/entrypoint', token, {'rules': [rule]})
    else:
        print('The phase has more than one rule — replace it manually in the dashboard.'); return 2
    ok = res.get('success') is True
    print('Done.' if ok else 'Error: ' + json.dumps(res.get('errors') or res, ensure_ascii=False))
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
