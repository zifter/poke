"""Нагрузочная проверка прода в пределах бесплатного тарифа Cloudflare (этап 1 плана запуска, п. 7).

Только чтение: каталог, ранги цен, просмотр одной короткой ссылки /shared, картинки с img.poke.zifter.dev,
/api/health. Запросы на обмен — без токена Turnstile и с пустым списком: сервер отклоняет их до Durable Object,
в коллекцию и Google Sheets ничего не пишется. Бюджет: ~2–3 тыс. вызовов Worker за прогон (из 100 тыс. в сутки).

  python3 tools/load_check.py --share <код из 22 символов> [--site https://poke.zifter.dev] [--json out.json]
  python3 tools/load_check.py --only health,catalog        — отдельные сценарии

Код ссылки не печатается и не сохраняется. CPU-время Worker этот скрипт не видит: его берут из аналитики
Workers (GraphQL workersInvocationsAdaptive, окно времени прогона печатается в конце).
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse, http.client, json, os, ssl, sys, time, urllib.error, urllib.parse, urllib.request

os.environ.setdefault('SSL_CERT_FILE', '/etc/ssl/cert.pem')
CTX = ssl.create_default_context(cafile=os.environ['SSL_CERT_FILE'])
UA = {'user-agent': 'pokedex-load-check/1'}
ROOT = Path(__file__).resolve().parents[1]


def call(url, method='GET', headers=None, body=None, read=True):
    """→ (статус, мс до последнего байта, байт, заголовки)."""
    req = urllib.request.Request(url, method=method, data=body, headers={**UA, **(headers or {})})
    t = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=60, context=CTX) as r:
            data = r.read() if read else b''
            return r.status, (time.perf_counter() - t) * 1000, len(data), dict(r.headers)
    except urllib.error.HTTPError as e:
        data = e.read()
        return e.code, (time.perf_counter() - t) * 1000, len(data), dict(e.headers)
    except Exception as e:  # noqa: BLE001 — сеть, тайм-аут
        return 'ERR ' + type(e).__name__, (time.perf_counter() - t) * 1000, 0, {}


def burst(jobs, concurrency, rps=None):
    """Параллельно, не быстрее rps запросов в секунду (правило WAF: cloudflare/waf-rate-limit.json)."""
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
    time.sleep(11)   # окно правила WAF — 10 с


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
    print(f"{name:<34} n={row['n']:<4} {row['rps']:>6}/с  p50={row['p50']:>5} мс  p95={row['p95']:>5} мс  "
          f"max={row['max']:>5}  {row['mb']:>6} МБ  {codes}" + (f'  {header}: {tags}' if tags else ''))
    return row


def image_keys(site, limit):
    """Ключи зеркала (адрес у источника без схемы) — равномерно по каталогу, как у разных пользователей."""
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
    print(f'начало {time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(started))}, сайт {site}')

    if run('static'):
        r, s = burst([(site + '/',)] * 50 + [(site + '/app.js',)] * 50, 10)
        rows.append(summary('статика / и app.js (без Worker)', r, s))

    if run('health'):
        r, s = burst([(site + '/api/health',)] * 80, 4, 8)
        rows.append(summary('/api/health (R2 head)', r, s))
        pause()

    if run('catalog'):
        r, s = burst([(site + '/api/catalog',)] * 12, 4, 8)
        rows.append(summary('/api/catalog полный (6 МБ)', r, s, 'x-catalog'))
        etag = next((x[3].get('etag') or x[3].get('ETag') for x in r if x[3].get('etag') or x[3].get('ETag')), None)
        if etag:
            r, s = burst([(site + '/api/catalog', 'GET', {'if-none-match': etag})] * 300, 8, 8)
            rows.append(summary('/api/catalog 304 по ETag', r, s))
        else:
            print('  нет ETag у каталога — 304 не проверить (ответ из источника без etag)')
        pause()
        r, s = burst([(site + '/api/price-ranks',)] * 100, 8, 8)
        rows.append(summary('/api/price-ranks', r, s, 'x-catalog'))
        pause()

    if run('shared') and a.share:
        hdr = {'x-share-code': a.share}
        r, s = burst([(site + '/api/shared/resolve', 'POST', hdr)] * 50, 3, 2)   # ниже лимита 60/мин с IP
        rows.append(summary('/shared по реальной ссылке', r, s, 'x-shared-cache'))
        # Сразу же ещё 30: лимит Worker на просмотр — 60 в минуту с IP, лишние должны получить 429.
        r, s = burst([(site + '/api/shared/resolve', 'POST', hdr)] * 30, 5, 8)
        rows.append(summary('/shared сверх 60/мин → 429', r, s))
        pause()

    if run('images'):
        keys = image_keys(site, 300)
        cold, s = burst([(f'{a.cdn}/{k}', 'GET', {'origin': site}) for k in keys], 20)
        rows.append(summary('картинки CDN, 300 разных (1-й раз)', cold, s, 'cf-cache-status'))
        warm, s = burst([(f'{a.cdn}/{k}', 'GET', {'origin': site}) for k in keys], 20)
        rows.append(summary('картинки CDN, те же (повтор)', warm, s, 'cf-cache-status'))

    if run('limits'):
        # Лимит Worker на просмотр ссылки: 60 в минуту с IP. Предыдущий сценарий уже израсходовал ~50.
        # Обмен без токена Turnstile: 403 captcha. Пустой список — до Durable Object не доходит.
        # Лимит Worker 5 в минуту (Rate Limiting binding) считается на отдельной машине дата-центра: по новым
        # соединениям он почти не срабатывает, по одному keep-alive-соединению — с 5-го запроса (429).
        trade = json.dumps({'name': 'load-check', 'items': []}).encode()
        hdr = {**UA, 'x-share-code': a.share or 'A' * 22, 'content-type': 'text/plain'}
        r, s = burst([(site + '/api/shared/resolve/trade', 'POST', hdr, trade)] * 8, 2, 4)
        rows.append(summary('обмен без Turnstile, новые соединения', r, s))
        conn, codes, t = http.client.HTTPSConnection(urllib.parse.urlsplit(site).netloc, context=CTX, timeout=30), [], time.perf_counter()
        for _ in range(10):
            conn.request('POST', '/api/shared/resolve/trade', body=trade, headers=hdr)
            resp = conn.getresponse(); resp.read(); codes.append(resp.status)
        conn.close()
        print(f"{'обмен, одно keep-alive-соединение':<34} коды: {codes}")
        rows.append({'name': 'обмен, одно соединение', 'codes': codes, 'seconds': round(time.perf_counter() - t, 1)})
        pause()
        # Правило WAF (cloudflare/waf-rate-limit.json): 200 запросов /api/* за 10 с с IP, кроме кэшируемого чтения
        # (каталог, ранги, конфиг, health) → блок на 10 с, до Worker не доходит. Путь — неверная ссылка: Worker сразу 404.
        r, s = burst([(site + '/api/shared/load-check',)] * 300, 32)
        rows.append(summary('WAF: 300 /api/shared/… за ~2 с', r, s))

    ended = time.time()
    print(f'конец {time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ended))}, {ended - started:.0f} с')
    if a.json:
        Path(a.json).write_text(json.dumps({'site': site, 'started': started, 'ended': ended, 'rows': rows}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    sys.exit(main())
