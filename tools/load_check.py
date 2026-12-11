"""A production load check within the Cloudflare free tier (stage 1 of the launch plan, item 7).

Read only: the catalog, price ranks, viewing one short /shared link, images from img.poke.zifter.dev,
/api/health. Trade requests go without a Turnstile token and with an empty list: the server rejects them before the Durable Object,
nothing is written to the collection or Google Sheets. Budget: ~2–3k Worker invocations per run (out of 100k per day).

  python3 tools/load_check.py --share <a 22-character code> [--site https://poke.zifter.dev] [--json out.json]
  python3 tools/load_check.py --only health,catalog        — individual scenarios

The link code is neither printed nor saved. This script does not see Worker CPU time: take it from Workers
analytics (GraphQL workersInvocationsAdaptive; the run's time window is printed at the end).
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse, http.client, json, os, ssl, sys, time, urllib.error, urllib.parse, urllib.request

os.environ.setdefault('SSL_CERT_FILE', '/etc/ssl/cert.pem')
CTX = ssl.create_default_context(cafile=os.environ['SSL_CERT_FILE'])
UA = {'user-agent': 'pokedex-load-check/1'}
ROOT = Path(__file__).resolve().parents[1]


def call(url, method='GET', headers=None, body=None, read=True):
    """→ (status, ms to the last byte, bytes, headers)."""
    req = urllib.request.Request(url, method=method, data=body, headers={**UA, **(headers or {})})
    t = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=60, context=CTX) as r:
            data = r.read() if read else b''
            return r.status, (time.perf_counter() - t) * 1000, len(data), dict(r.headers)
    except urllib.error.HTTPError as e:
        data = e.read()
        return e.code, (time.perf_counter() - t) * 1000, len(data), dict(e.headers)
    except Exception as e:  # noqa: BLE001 — network, timeout
        return 'ERR ' + type(e).__name__, (time.perf_counter() - t) * 1000, 0, {}


def burst(jobs, concurrency, rps=None):
    """In parallel, at most rps requests per second (the WAF rule: cloudflare/waf-rate-limit.json)."""
    start = time.perf_counter()

    def one(item):
        i, job = item
        if rps:
            delay = start + i / rps - time.perf_counter()
            if delay > 0:
                time.sleep(delay)
        return call(*job)
    with ThreadPoolExecutor(concurrency) as pool:
        out = list(pool.map(one, enumerate(jobs)))
    return out, time.perf_counter() - start


def pause():
    time.sleep(11)   # the WAF rule window is 10 s


def pct(values, p):
    values = sorted(values)
    return values[min(len(values) - 1, round(p / 100 * (len(values) - 1)))] if values else None


def summary(name, results, seconds, header=None):
    ok = [r for r in results if isinstance(r[0], int) and r[0] < 400]
    lat = [r[1] for r in ok]
    codes = {}
    for r in results:
        codes[str(r[0])] = codes.get(str(r[0]), 0) + 1
    tags = {}
    if header:
        for r in results:
            v = r[3].get(header) or r[3].get(header.title()) or '-'
            tags[v] = tags.get(v, 0) + 1
    row = {'name': name, 'n': len(results), 'rps': round(len(results) / seconds, 1), 'codes': codes,
           'p50': round(pct(lat, 50) or 0), 'p95': round(pct(lat, 95) or 0), 'max': round(max(lat) if lat else 0),
           'mb': round(sum(r[2] for r in results) / 1e6, 1)}
    if tags:
        row[header] = tags
    print(f"{name:<34} n={row['n']:<4} {row['rps']:>6}/s  p50={row['p50']:>5} ms  p95={row['p95']:>5} ms  "
          f"max={row['max']:>5}  {row['mb']:>6} MB  {codes}" + (f'  {header}: {tags}' if tags else ''))
    return row


def image_keys(site, limit):
    """Mirror keys (the source URL without the scheme) — evenly across the catalog, like different users."""
    with urllib.request.urlopen(urllib.request.Request(site + '/api/catalog', headers=UA), timeout=60, context=CTX) as r:
        data = json.load(r)
    col = data['catalogCols'].index('image')
    urls = [row[col] for row in data['catalog'] if row[col]]
    step = max(1, len(urls) // limit)
    return [u.split('://', 1)[1] for u in urls[::step][:limit]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--site', default='https://poke.zifter.dev')
    ap.add_argument('--cdn', default='https://img.poke.zifter.dev')
    ap.add_argument('--share', default='')
    ap.add_argument('--only', default='')
    ap.add_argument('--json', default='')
    a = ap.parse_args()
    only = set(filter(None, a.only.split(',')))
    run = lambda name: not only or name in only  # noqa: E731
    site, rows, started = a.site.rstrip('/'), [], time.time()
    print(f'start {time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(started))}, site {site}')

    if run('static'):
        r, s = burst([(site + '/',)] * 50 + [(site + '/app.js',)] * 50, 10)
        rows.append(summary('static / and app.js (no Worker)', r, s))

    if run('health'):
        r, s = burst([(site + '/api/health',)] * 80, 4, 8)
        rows.append(summary('/api/health (R2 head)', r, s))
        pause()

    if run('catalog'):
        r, s = burst([(site + '/api/catalog',)] * 12, 4, 8)
        rows.append(summary('/api/catalog full (6 MB)', r, s, 'x-catalog'))
        etag = next((x[3].get('etag') or x[3].get('ETag') for x in r if x[3].get('etag') or x[3].get('ETag')), None)
        if etag:
            r, s = burst([(site + '/api/catalog', 'GET', {'if-none-match': etag})] * 300, 8, 8)
            rows.append(summary('/api/catalog 304 by ETag', r, s))
        else:
            print('  the catalog has no ETag — cannot check 304 (a source response without an etag)')
        pause()
        r, s = burst([(site + '/api/price-ranks',)] * 100, 8, 8)
        rows.append(summary('/api/price-ranks', r, s, 'x-catalog'))
        pause()

    if run('shared') and a.share:
        hdr = {'x-share-code': a.share}
        r, s = burst([(site + '/api/shared/resolve', 'POST', hdr)] * 50, 3, 2)   # below the 60/min per IP limit
        rows.append(summary('/shared with a real link', r, s, 'x-shared-cache'))
        # Right away 30 more: the Worker view limit is 60 per minute per IP, the extra ones must get 429.
        r, s = burst([(site + '/api/shared/resolve', 'POST', hdr)] * 30, 5, 8)
        rows.append(summary('/shared over 60/min → 429', r, s))
        pause()

    if run('images'):
        keys = image_keys(site, 300)
        cold, s = burst([(f'{a.cdn}/{k}', 'GET', {'origin': site}) for k in keys], 20)
        rows.append(summary('CDN images, 300 different (1st time)', cold, s, 'cf-cache-status'))
        warm, s = burst([(f'{a.cdn}/{k}', 'GET', {'origin': site}) for k in keys], 20)
        rows.append(summary('CDN images, the same (repeat)', warm, s, 'cf-cache-status'))

    if run('limits'):
        # The Worker link view limit: 60 per minute per IP. The previous scenario already used ~50.
        # A trade without a Turnstile token: 403 captcha. An empty list does not reach the Durable Object.
        # The Worker limit of 5 per minute (Rate Limiting binding) is counted on a separate data center machine: across new
        # connections it almost never fires, within one keep-alive connection — from the 5th request (429).
        trade = json.dumps({'name': 'load-check', 'items': []}).encode()
        hdr = {**UA, 'x-share-code': a.share or 'A' * 22, 'content-type': 'text/plain'}
        r, s = burst([(site + '/api/shared/resolve/trade', 'POST', hdr, trade)] * 8, 2, 4)
        rows.append(summary('trade without Turnstile, new connections', r, s))
        conn, codes, t = http.client.HTTPSConnection(urllib.parse.urlsplit(site).netloc, context=CTX, timeout=30), [], time.perf_counter()
        for _ in range(10):
            conn.request('POST', '/api/shared/resolve/trade', body=trade, headers=hdr)
            resp = conn.getresponse(); resp.read(); codes.append(resp.status)
        conn.close()
        print(f"{'trade, one keep-alive connection':<34} codes: {codes}")
        rows.append({'name': 'trade, one connection', 'codes': codes, 'seconds': round(time.perf_counter() - t, 1)})
        pause()
        # The WAF rule (cloudflare/waf-rate-limit.json): 50 /api/* and /img/* requests per 10 s per IP, except the catalog
        # and rank snapshots → a 10 s block that does not reach the Worker. The path is a bad link: the Worker answers 404 right away.
        r, s = burst([(site + '/api/shared/load-check',)] * 100, 32)
        rows.append(summary('WAF: 100 /api/shared/… in ~1 s', r, s))

    ended = time.time()
    print(f'end {time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ended))}, {ended - started:.0f} s')
    if a.json:
        Path(a.json).write_text(json.dumps({'site': site, 'started': started, 'ended': ended, 'rows': rows}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    sys.exit(main())
