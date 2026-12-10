// Алерт на вызовы Worker: раз в сутки (из часового Cron) сумма запросов за 24 ч из GraphQL Analytics API;
// больше порога (60 тыс. — сигнал к Workers Paid, PUBLIC_LAUNCH_PLAN.md) → письмо через Cloudflare Email Routing
// (привязка send_email, бесплатно) на проверенный адрес владельца и строка в Workers Logs.
// Нативные уведомления Cloudflare о расходе (Usage Based Billing) доступны только с тарифа Pro, поэтому так.
// Настройка — секреты Worker: CF_ACCOUNT_ID, CF_ANALYTICS_TOKEN (Account Analytics: Read), ALERT_EMAIL_FROM
// (адрес на домене с Email Routing), ALERT_EMAIL_TO (проверенный адрес назначения). Без них проверка выключена.

export const USAGE_LIMIT = 60000;
export const USAGE_HOUR = 6;             // час UTC, в который Cron делает проверку
const GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql';
const QUERY = `query($account: String!, $script: String!, $from: Time!, $to: Time!) {
  viewer { accounts(filter: {accountTag: $account}) {
    workersInvocationsAdaptive(limit: 1000, filter: {scriptName: $script, datetime_geq: $from, datetime_lt: $to}) {
      sum { requests errors }
    }
  } }
}`;

/** Запросы и ошибки Worker за 24 ч до now; null, если API недоступен или ответил ошибкой. */
export async function workerUsage(env, now) {
  const to = new Date(now), from = new Date(now - 864e5);
  const res = await fetch(GRAPHQL, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { account: env.CF_ACCOUNT_ID, script: env.USAGE_SCRIPT || 'pokedex', from: from.toISOString(), to: to.toISOString() } }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (data.errors?.length) return null;
  const rows = data.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!Array.isArray(rows)) return null;
  return rows.reduce((acc, row) => ({ requests: acc.requests + (row.sum?.requests || 0), errors: acc.errors + (row.sum?.errors || 0) }), { requests: 0, errors: 0 });
}

const header = value => String(value).replace(/[\r\n]/g, ' ');

/** Письмо в формате RFC 5322 (без npm-зависимостей): тема и текст — ASCII-безопасно, UTF-8 в base64. */
export function alertMessage({ from, to, usage, limit, now }) {
  const subject = `poke: ${usage.requests} Worker requests in 24 h (limit ${limit})`;
  const text = [
    `Вызовов Worker за 24 ч до ${new Date(now).toISOString()}: ${usage.requests} (порог ${limit}), ошибок: ${usage.errors}.`,
    'Бесплатный тариф — 100 тыс. в сутки; после этого Worker отвечает ошибкой 1027 до конца суток UTC.',
    'Сигнал к Workers Paid: больше 60 тыс. в сутки неделю подряд (PUBLIC_LAUNCH_PLAN.md).',
    'Аналитика: панель Cloudflare → Workers & Pages → pokedex → Metrics.',
  ].join('\r\n');
  const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  return [
    `From: ${header(from)}`, `To: ${header(to)}`, `Subject: ${header(subject)}`,
    `Date: ${new Date(now).toUTCString()}`, `Message-ID: <usage-${now}@${header(from).split('@')[1] || 'localhost'}>`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    b64(text).replace(/.{76}/g, '$&\r\n'),
  ].join('\r\n');
}

/**
 * Cron: в час USAGE_HOUR UTC проверить вызовы за сутки и при превышении отправить письмо.
 * makeMessage — конструктор EmailMessage (в Workers — из 'cloudflare:email'; в тестах — заглушка).
 */
export async function checkUsage(env, now, makeMessage) {
  if (new Date(now).getUTCHours() !== USAGE_HOUR) return { skipped: 'hour' };
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN) return { skipped: 'config' };
  const limit = Number(env.USAGE_ALERT_REQUESTS) || USAGE_LIMIT;
  let usage;
  try { usage = await workerUsage(env, now); } catch { usage = null; }
  if (!usage) { console.log(JSON.stringify({ usage_alert: 'analytics-unavailable' })); return { error: 'analytics' }; }
  if (usage.requests <= limit) return { usage, sent: false };
  console.log(JSON.stringify({ usage_alert: 'over-limit', requests: usage.requests, limit }));
  if (!env.ALERT_EMAIL?.send || !env.ALERT_EMAIL_FROM || !env.ALERT_EMAIL_TO) return { usage, sent: false, error: 'email-config' };
  try {
    if (!makeMessage) ({ EmailMessage: makeMessage } = await import('cloudflare:email'));
    const raw = alertMessage({ from: env.ALERT_EMAIL_FROM, to: env.ALERT_EMAIL_TO, usage, limit, now });
    await env.ALERT_EMAIL.send(new makeMessage(env.ALERT_EMAIL_FROM, env.ALERT_EMAIL_TO, raw));
    return { usage, sent: true };
  } catch (err) {
    console.log(JSON.stringify({ usage_alert: 'email-failed', message: String(err?.message || err) }));
    return { usage, sent: false, error: 'email' };
  }
}
