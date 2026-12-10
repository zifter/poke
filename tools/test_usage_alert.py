"""Алерт на вызовы Worker (worker/usage-alert.js) на заглушках fetch и send_email, без сети и Cloudflare (Node).

Проверяет: проверка только в час USAGE_HOUR и при настройке; запрос GraphQL (окно 24 ч, имя Worker, токен);
сумма по строкам; ниже порога письма нет, выше — одно письмо на ALERT_EMAIL_TO с числом вызовов; порог из
USAGE_ALERT_REQUESTS; ошибка API, ошибки GraphQL и отказ отправки не роняют Cron; заголовки письма без переводов строк;
Cron Worker вызывает проверку.
"""
import pathlib, shutil, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
const dir = process.argv[2];
const { checkUsage, alertMessage, USAGE_HOUR, USAGE_LIMIT } = await import(dir + '/usage-alert.js');
const logs = []; console.log = s => logs.push(s);
const at = hour => Date.UTC(2026, 11, 10, hour, 17);
const NOW = at(USAGE_HOUR);
let rows = [{ sum: { requests: 40000, errors: 3 } }, { sum: { requests: 25000, errors: 1 } }], queries = [], apiStatus = 200, gqlErrors;
globalThis.fetch = async (url, o) => {
  assert.equal(url, 'https://api.cloudflare.com/client/v4/graphql');
  queries.push({ auth: o.headers.authorization, body: JSON.parse(o.body) });
  if (apiStatus !== 200) return new Response('no', { status: apiStatus });
  return Response.json(gqlErrors ? { errors: gqlErrors } : { data: { viewer: { accounts: [{ workersInvocationsAdaptive: rows }] } } });
};
const sent = [];
class FakeMessage { constructor(from, to, raw) { Object.assign(this, { from, to, raw }); } }
const env = { ALERT_EMAIL: { send: async m => { sent.push(m); } } };

assert.deepEqual(await checkUsage(env, at(USAGE_HOUR + 1), FakeMessage), { skipped: 'hour' });
assert.deepEqual(await checkUsage(env, NOW, FakeMessage), { skipped: 'config' });
assert.equal(queries.length, 0);
Object.assign(env, { CF_ACCOUNT_ID: 'acc', CF_ANALYTICS_TOKEN: 'tok', ALERT_EMAIL_FROM: 'alerts@poke.test', ALERT_EMAIL_TO: 'owner@mail.test' });

let r = await checkUsage(env, NOW, FakeMessage);
assert.deepEqual(r, { usage: { requests: 65000, errors: 4 }, sent: true });
const q = queries[0];
assert.equal(q.auth, 'Bearer tok');
assert.equal(q.body.variables.account, 'acc'); assert.equal(q.body.variables.script, 'pokedex');
assert.equal(Date.parse(q.body.variables.to) - Date.parse(q.body.variables.from), 864e5);
assert.equal(Date.parse(q.body.variables.to), NOW);
assert.match(q.body.query, /workersInvocationsAdaptive/);
assert.equal(sent.length, 1);
assert.equal(sent[0].from, 'alerts@poke.test'); assert.equal(sent[0].to, 'owner@mail.test');
assert.match(sent[0].raw, /^From: alerts@poke\.test\r\nTo: owner@mail\.test\r\nSubject: poke: 65000 Worker requests in 24 h \(limit 60000\)\r\n/);
const body = sent[0].raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
const text = new TextDecoder().decode(Uint8Array.from(atob(body), c => c.charCodeAt(0)));
assert.match(text, /Вызовов Worker за 24 ч .*: 65000 \(порог 60000\), ошибок: 4\./);
assert.ok(logs.some(l => l.includes('over-limit')));

rows = [{ sum: { requests: USAGE_LIMIT, errors: 0 } }];
assert.deepEqual(await checkUsage(env, NOW, FakeMessage), { usage: { requests: USAGE_LIMIT, errors: 0 }, sent: false });
env.USAGE_ALERT_REQUESTS = '50000';
assert.equal((await checkUsage(env, NOW, FakeMessage)).sent, true, 'порог из переменной');
delete env.USAGE_ALERT_REQUESTS;
assert.equal(sent.length, 2);

rows = [{ sum: { requests: 70000, errors: 0 } }];
apiStatus = 500; assert.deepEqual(await checkUsage(env, NOW, FakeMessage), { error: 'analytics' }); apiStatus = 200;
gqlErrors = [{ message: 'not authorized' }]; assert.deepEqual(await checkUsage(env, NOW, FakeMessage), { error: 'analytics' }); gqlErrors = null;
env.ALERT_EMAIL.send = async () => { throw new Error('destination not verified'); };
assert.equal((await checkUsage(env, NOW, FakeMessage)).error, 'email');
const binding = env.ALERT_EMAIL; delete env.ALERT_EMAIL;
assert.equal((await checkUsage(env, NOW, FakeMessage)).error, 'email-config');
env.ALERT_EMAIL = binding;
assert.ok(logs.some(l => l.includes('email-failed')));

const raw = alertMessage({ from: 'a@x.test\r\nBcc: evil@x.test', to: 'b@x.test', usage: { requests: 1, errors: 0 }, limit: 2, now: NOW });
assert.ok(!/\r\nBcc:/.test(raw), 'перевод строки в адресе не добавляет заголовок');

// Cron Worker: проверка идёт вместе со снимком каталога, её ошибка не мешает.
const { default: worker } = await import(dir + '/index.js');
queries = []; env.ALERT_EMAIL.send = async m => { sent.push(m); };
const IMG = { head: async () => null, list: async () => ({ objects: [] }), get: async () => null, put: async () => {} };
const waits = [];
await worker.scheduled({ scheduledTime: NOW }, { ...env, IMG }, { waitUntil: p => waits.push(p) });
await Promise.all(waits);
assert.equal(queries.length, 1, 'Cron в час проверки запрашивает аналитику');
queries = []; waits.length = 0;
await worker.scheduled({ scheduledTime: at(USAGE_HOUR + 2) }, { ...env, IMG }, { waitUntil: p => waits.push(p) });
await Promise.all(waits);
assert.equal(queries.length, 0, 'в другие часы — нет');
process.stdout.write('PASS: алерт на вызовы Worker — раз в сутки, GraphQL за 24 ч, порог 60 тыс. (или USAGE_ALERT_REQUESTS), письмо через send_email, ошибки не роняют Cron\n');
'''
with tempfile.TemporaryDirectory() as tmp:
    for f in (ROOT / 'worker').glob('*.js'):
        shutil.copy(f, pathlib.Path(tmp) / f.name)
    (pathlib.Path(tmp) / 'package.json').write_text('{"type": "module"}')
    t = pathlib.Path(tmp) / 'test.mjs'
    t.write_text(tests)
    subprocess.run(['node', str(t), tmp], check=True)
