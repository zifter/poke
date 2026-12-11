// Алерт на вызовы Worker: каждый час (часовой Cron) сумма запросов за 24 ч и за последний час из GraphQL Analytics API.
// Больше суточного порога (60 тыс. — сигнал к Workers Paid, PUBLIC_LAUNCH_PLAN.md) или часового (10 тыс. — с такой
// скоростью бесплатные 100 тыс. кончаются за 10 ч) → письмо через Cloudflare Email Routing (привязка send_email,
// бесплатно) на проверенный адрес владельца и строка в Workers Logs. Повтор письма — не чаще раза в ALERT_GAP
// (время последнего письма — в закрытом бакете ROUTES, alerts/usage.json).
// Нативные уведомления Cloudflare о расходе (Usage Based Billing) доступны только с тарифа Pro, поэтому так.
// Настройка — секреты Worker: CF_ACCOUNT_ID, CF_ANALYTICS_TOKEN (Account Analytics: Read), ALERT_EMAIL_FROM
// (адрес на домене с Email Routing), ALERT_EMAIL_TO (проверенный адрес назначения). Без них проверка выключена.

export const USAGE_LIMIT = 60000;
export const HOUR_LIMIT = 10000;
export const ALERT_GAP = 6 * 3600e3;
const STATE_KEY = 'alerts/usage.json';
const GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql';
const QUERY = `query($account: String!, $script: String!, $from: Time!, $hour: Time!, $to: Time!) {
  viewer { accounts(filter: {accountTag: $account}) {
    day: workersInvocationsAdaptive(limit: 1000, filter: {scriptName: $script, datetime_geq: $from, datetime_lt: $to}) {
      sum { requests errors }
    }
    hour: workersInvocationsAdaptive(limit: 1000, filter: {scriptName: $script, datetime_geq: $hour, datetime_lt: $to}) {
      sum { requests errors }
    }
  } }
}`;

const total = rows => rows.reduce((acc, row) => ({ requests: acc.requests + (row.sum?.requests || 0), errors: acc.errors + (row.sum?.errors || 0) }), { requests: 0, errors: 0 });

/** Запросы и ошибки Worker за 24 ч до now и запросы за последний час; null, если API недоступен или ответил ошибкой. */
export async function workerUsage(env, now) {
  const iso = t => new Date(t).toISOString();
  const res = await fetch(GRAPHQL, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { account: env.CF_ACCOUNT_ID, script: env.USAGE_SCRIPT || 'pokedex',
      from: iso(now - 864e5), hour: iso(now - 36e5), to: iso(now) } }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (data.errors?.length) return null;
  const account = data.data?.viewer?.accounts?.[0];
  if (!Array.isArray(account?.day)) return null;
  return { ...total(account.day), hour: total(Array.isArray(account.hour) ? account.hour : []).requests };
}

const header = value => String(value).replace(/[\r\n]/g, ' ');

/** Письмо в формате RFC 5322 (без npm-зависимостей): тема и текст — ASCII-безопасно, UTF-8 в base64. */
export function alertMessage({ from, to, usage, limit, hourLimit = HOUR_LIMIT, now }) {
  const subject = `poke: ${usage.requests} Worker requests in 24 h (limit ${limit})`;
  const text = [
    `Вызовов Worker за 24 ч до ${new Date(now).toISOString()}: ${usage.requests} (порог ${limit}), ошибок: ${usage.errors}.`,
    `За последний час: ${usage.hour ?? 0} (порог ${hourLimit}).`,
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

async function lastSent(env) {
  try { return Number((await (await env.ROUTES?.get(STATE_KEY))?.json())?.sentAt) || 0; } catch { return 0; }
}

/**
 * Cron (каждый час): проверить вызовы за сутки и за час и при превышении отправить письмо (не чаще раза в ALERT_GAP).
 * makeMessage — конструктор EmailMessage (в Workers — из 'cloudflare:email'; в тестах — заглушка).
 */
export async function checkUsage(env, now, makeMessage) {
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN) return { skipped: 'config' };
  const limit = Number(env.USAGE_ALERT_REQUESTS) || USAGE_LIMIT;
  const hourLimit = Number(env.USAGE_ALERT_HOURLY) || HOUR_LIMIT;
  let usage;
  try { usage = await workerUsage(env, now); } catch { usage = null; }
  if (!usage) { console.log(JSON.stringify({ usage_alert: 'analytics-unavailable' })); return { error: 'analytics' }; }
  if (usage.requests <= limit && usage.hour <= hourLimit) return { usage, sent: false };
  console.log(JSON.stringify({ usage_alert: 'over-limit', requests: usage.requests, hour: usage.hour, limit, hourLimit }));
  if (now - await lastSent(env) < ALERT_GAP) return { usage, sent: false, skipped: 'recent' };
  if (!env.ALERT_EMAIL?.send || !env.ALERT_EMAIL_FROM || !env.ALERT_EMAIL_TO) return { usage, sent: false, error: 'email-config' };
  try {
    if (!makeMessage) ({ EmailMessage: makeMessage } = await import('cloudflare:email'));
    const raw = alertMessage({ from: env.ALERT_EMAIL_FROM, to: env.ALERT_EMAIL_TO, usage, limit, hourLimit, now });
    await env.ALERT_EMAIL.send(new makeMessage(env.ALERT_EMAIL_FROM, env.ALERT_EMAIL_TO, raw));
    await env.ROUTES?.put(STATE_KEY, JSON.stringify({ sentAt: now })).catch(() => {});
    return { usage, sent: true };
  } catch (err) {
    console.log(JSON.stringify({ usage_alert: 'email-failed', message: String(err?.message || err) }));
    return { usage, sent: false, error: 'email' };
  }
}
