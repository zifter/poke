"""Алерт на вызовы Worker (worker/usage-alert.js) на заглушках fetch и send_email, без сети и Cloudflare (Node).

Проверяет: проверка каждый час и только при настройке; запрос GraphQL (окна 24 ч и 1 ч, имя Worker, токен);
сумма по строкам; ниже порогов письма нет, выше — одно письмо на ALERT_EMAIL_TO, повтор не чаще ALERT_GAP; порог из
USAGE_ALERT_REQUESTS; ошибка API, ошибки GraphQL и отказ отправки не роняют Cron; заголовки письма без переводов строк;
Cron Worker вызывает проверку.
"""
import pathlib, shutil, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
tests = r'''
import assert from 'node:assert/strict';
const dir = process.argv[2];
const { checkUsage, alertMessage, USAGE_LIMIT, HOUR_LIMIT, ALERT_GAP } = await import(dir + '/usage-alert.js');
const logs = []; console.log = s => logs.push(s);
const at = hour => Date.UTC(2026, 11, 10, hour, 17);
const NOW = at(6);
let day = [{ sum: { requests: 40000, errors: 3 } }, { sum: { requests: 25000, errors: 1 } }], hour = [{ sum: { requests: 900, errors: 0 } }];
let queries = [], apiStatus = 200, gqlErrors;
globalThis.fetch = async (url, o) => {
  assert.equal(url, 'https://api.cloudflare.com/client/v4/graphql');
  queries.push({ auth: o.headers.authorization, body: JSON.parse(o.body) });
  if (apiStatus !== 200) return new Response('no', { status: apiStatus });
  return Response.json(gqlErrors ? { errors: gqlErrors } : { data: { viewer: { accounts: [{ day, hour }] } } });
};
const sent = [];
class FakeMessage { constructor(from, to, raw) { Object.assign(this, { from, to, raw }); } }
const state = new Map();
const ROUTES = { get: async k => state.has(k) ? { json: async () => JSON.parse(state.get(k)) } : null, put: async (k, v) => { state.set(k, v); } };
const env = { ALERT_EMAIL: { send: async m => { sent.push(m); } }, ROUTES };
const forget = () => state.clear();

assert.deepEqual(await checkUsage(env, NOW, FakeMessage), { skipped: 'config' });
assert.equal(queries.length, 0);
Object.assign(env, { CF_ACCOUNT_ID: 'acc', CF_ANALYTICS_TOKEN: 'tok', ALERT_EMAIL_FROM: 'alerts@poke.test', ALERT_EMAIL_TO: 'owner@mail.test' });

let r = await checkUsage(env, NOW, FakeMessage);
assert.deepEqual(r, { usage: { requests: 65000, errors: 4, hour: 900 }, sent: true });
const q = queries[0];
assert.equal(q.auth, 'Bearer tok');
assert.equal(q.body.variables.account, 'acc'); assert.equal(q.body.variables.script, 'pokedex');
assert.equal(Date.parse(q.body.variables.to) - Date.parse(q.body.variables.from), 864e5);
assert.equal(Date.parse(q.body.variables.to) - Date.parse(q.body.variables.hour), 36e5);
assert.equal(Date.parse(q.body.variables.to), NOW);
assert.match(q.body.query, /workersInvocationsAdaptive/);
assert.equal(sent.length, 1);
assert.equal(sent[0].from, 'alerts@poke.test'); assert.equal(sent[0].to, 'owner@mail.test');
assert.match(sent[0].raw, /^From: alerts@poke\.test\r\nTo: owner@mail\.test\r\nSubject: poke: 65000 Worker requests in 24 h \(limit 60000\)\r\n/);
const body = sent[0].raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
const text = new TextDecoder().decode(Uint8Array.from(atob(body), c => c.charCodeAt(0)));
assert.match(text, /Вызовов Worker за 24 ч .*: 65000 \(порог 60000\), ошибок: 4\./);
assert.match(text, /За последний час: 900/);
assert.ok(logs.some(l => l.includes('over-limit')));
// Каждый час, но письмо не чаще раза в ALERT_GAP.
r = await checkUsage(env, NOW + 36e5, FakeMessage);
assert.equal(r.sent, false); assert.equal(r.skipped, 'recent'); assert.equal(sent.length, 1);
assert.equal((await checkUsage(env, NOW + ALERT_GAP, FakeMessage)).sent, true, 'после паузы — снова');
forget();

day = [{ sum: { requests: USAGE_LIMIT, errors: 0 } }];
assert.deepEqual(await checkUsage(env, NOW, FakeMessage), { usage: { requests: USAGE_LIMIT, errors: 0, hour: 900 }, sent: false });
env.USAGE_ALERT_REQUESTS = '50000';
assert.equal((await checkUsage(env, NOW, FakeMessage)).sent, true, 'порог из переменной');
delete env.USAGE_ALERT_REQUESTS; forget();
// Всплеск за час при небольшой сумме за сутки.
day = [{ sum: { requests: 20000, errors: 0 } }]; hour = [{ sum: { requests: HOUR_LIMIT + 1, errors: 0 } }];
assert.equal((await checkUsage(env, NOW, FakeMessage)).sent, true, 'часовой порог');
forget();
assert.equal(sent.length, 4);

day = [{ sum: { requests: 70000, errors: 0 } }];
apiStatus = 500; assert.deepEqual(await checkUsage(env, NOW, FakeMessage), { error: 'analytics' }); apiStatus = 200;
gqlErrors = [{ message: 'not authorized' }]; assert.deepEqual(await checkUsage(env, NOW, FakeMessage), { error: 'analytics' }); gqlErrors = null;
env.ALERT_EMAIL.send = async () => { throw new Error('destination not verified'); };
assert.equal((await checkUsage(env, NOW, FakeMessage)).error, 'email');
assert.equal(state.size, 0, 'неотправленное письмо не помечается');
const binding = env.ALERT_EMAIL; delete env.ALERT_EMAIL;
assert.equal((await checkUsage(env, NOW, FakeMessage)).error, 'email-config');
env.ALERT_EMAIL = binding;
assert.ok(logs.some(l => l.includes('email-failed')));

const raw = alertMessage({ from: 'a@x.test\r\nBcc: evil@x.test', to: 'b@x.test', usage: { requests: 1, errors: 0, hour: 0 }, limit: 2, now: NOW });
assert.ok(!/\r\nBcc:/.test(raw), 'перевод строки в адресе не добавляет заголовок');

// Cron Worker: проверка каждый час вместе со снимком каталога, её ошибка не мешает.
const { default: worker } = await import(dir + '/index.js');
queries = []; env.ALERT_EMAIL.send = async m => { sent.push(m); };
const IMG = { head: async () => null, list: async () => ({ objects: [] }), get: async () => null, put: async () => {}, delete: async () => {} };
for (const h of [6, 7, 13]) {
  const waits = [];
  await worker.scheduled({ scheduledTime: at(h) }, { ...env, IMG }, { waitUntil: p => waits.push(p) });
  await Promise.all(waits);
}
assert.equal(queries.length, 3, 'Cron запрашивает аналитику каждый час');
process.stdout.write('PASS: алерт на вызовы Worker — каждый час, GraphQL за 24 ч и за час, пороги 60 тыс./сутки и 10 тыс./час, письмо не чаще раза в 6 ч, ошибки не роняют Cron\n');
'''
with tempfile.TemporaryDirectory() as tmp:
    for f in (ROOT / 'worker').glob('*.js'):
        shutil.copy(f, pathlib.Path(tmp) / f.name)
    (pathlib.Path(tmp) / 'package.json').write_text('{"type": "module"}')
    t = pathlib.Path(tmp) / 'test.mjs'
    t.write_text(tests)
    subprocess.run(['node', str(t), tmp], check=True)
