// The Worker invocation alert: every hour (the hourly Cron) the total of requests over 24 h and over the last hour from the GraphQL Analytics API.
// Above the daily threshold (60k — the signal for Workers Paid, PUBLIC_LAUNCH_PLAN.md) or the hourly one (10k — at this
// rate the free 100k run out in 10 h) → an email via Cloudflare Email Routing (the send_email binding,
// free) to the owner's verified address and a line in Workers Logs. The email repeats at most once per ALERT_GAP
// (the time of the last email is in the private ROUTES bucket, alerts/usage.json).
// Native Cloudflare usage notifications (Usage Based Billing) are available only from the Pro plan, hence this.
// Setup — Worker secrets: CF_ACCOUNT_ID, CF_ANALYTICS_TOKEN (Account Analytics: Read), ALERT_EMAIL_FROM
// (an address on a domain with Email Routing), ALERT_EMAIL_TO (a verified destination address). Without them the check is off.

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

/** Worker requests and errors over the 24 h before now and requests over the last hour; null if the API is unavailable or answered with an error. */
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

/** An RFC 5322 email (no npm dependencies): the subject and text are ASCII-safe, UTF-8 in base64. */
export function alertMessage({ from, to, usage, limit, hourLimit = HOUR_LIMIT, now }) {
  const subject = `poke: ${usage.requests} Worker requests in 24 h (limit ${limit})`;
  const text = [
    `Worker invocations in the 24 h before ${new Date(now).toISOString()}: ${usage.requests} (threshold ${limit}), errors: ${usage.errors}.`,
    `In the last hour: ${usage.hour ?? 0} (threshold ${hourLimit}).`,
    'The free tier is 100k per day; after that the Worker answers with error 1027 until the end of the UTC day.',
    'The signal for Workers Paid: more than 60k per day for a week in a row (PUBLIC_LAUNCH_PLAN.md).',
    'Analytics: Cloudflare dashboard → Workers & Pages → pokedex → Metrics.',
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
 * Cron (every hour): check the invocations over a day and an hour and send an email when exceeded (at most once per ALERT_GAP).
 * makeMessage — the EmailMessage constructor (in Workers — from 'cloudflare:email'; in tests — a stub).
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
