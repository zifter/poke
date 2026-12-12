import { readLimited } from './edge.js';
// Google Drive OAuth. Secrets and refresh tokens are available only to the Worker.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FLOW = '__Host-pokedex-flow';
const SESSION = '__Host-pokedex-drive';
const FLOW_AGE = 600;
const SESSION_AGE = 90 * 86400;
const SYNC_MAX = 2_000_000;   // sync and share request body, bytes
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class DriveError extends Error {
  constructor(code, status = 502) {
    super(code);
    this.status = status;
  }
}

export const json = (body, status = 200) => Response.json(body, {
  status, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
});
const base64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const bytes = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const random = () => base64(crypto.getRandomValues(new Uint8Array(32)));
const now = () => Math.floor(Date.now() / 1000);
const cryptoKey = env => crypto.subtle.importKey('raw', bytes(env.DRIVE_ENCRYPTION_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function seal(env, purpose, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) },
    await cryptoKey(env), encoder.encode(JSON.stringify(value)));
  return base64(iv) + '.' + base64(new Uint8Array(data));
}

export async function unseal(env, purpose, value) {
  try {
    const [iv, payload] = value.split('.');
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData: encoder.encode(purpose) },
      await cryptoKey(env), bytes(payload));
    return JSON.parse(decoder.decode(data));
  } catch {
    return null;
  }
}

const cookie = (key, value, maxAge) => `${key}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (request, key) => (request.headers.get('cookie') || '').split(';')
  .map(part => part.trim()).find(part => part.startsWith(key + '='))?.slice(key.length + 1) || '';
function allowedRedirect(env, origin) {
  const uri = origin + '/api/drive/callback';
  const allowed = [env.GOOGLE_REDIRECT_URI, env.GOOGLE_ADDITIONAL_REDIRECT_URI, ...String(env.GOOGLE_REDIRECT_URIS || '').split(/[\s,]+/)];
  return uri.startsWith('https://') && allowed.includes(uri) &&
    env.DRIVE_ACCOUNTS && env.DRIVE_ENCRYPTION_KEY && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? uri : null;
}

async function tokenRequest(env, params) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) {
    if (data.error === 'invalid_grant') throw new DriveError('reconnect', 401);
    throw new DriveError('google-unavailable');
  }
  return data;
}

export const refreshAccess = (env, refreshToken) =>
  tokenRequest(env, { grant_type: 'refresh_token', refresh_token: refreshToken });

export async function revokeAccess(refreshToken) {
  await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST', body: new URLSearchParams({ token: refreshToken }), signal: AbortSignal.timeout(10000),
  });
}

async function start(env, redirectUri) {
  const state = random(), verifier = random();
  const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code',
    scope: 'openid email ' + SCOPE, access_type: 'offline', prompt: 'select_account consent',
    state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  const res = json({ url: url.href });
  res.headers.append('set-cookie', cookie(FLOW, await seal(env, FLOW, { state, verifier, redirectUri, expires: now() + FLOW_AGE }), FLOW_AGE));
  return res;
}

function account(env, sub) {
  return env.DRIVE_ACCOUNTS.get(env.DRIVE_ACCOUNTS.idFromName(sub));
}

const accountRequest = (env, sub, action, data) => account(env, sub).fetch('https://account.internal/' + action, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
});

async function callback(request, env, url, redirectUri) {
  const headers = new Headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  headers.append('set-cookie', cookie(FLOW, '', 0));
  let result = 'failed';
  try {
    const flow = await unseal(env, FLOW, readCookie(request, FLOW));
    if (!flow || flow.expires <= now() || url.searchParams.get('state') !== flow.state ||
        (flow.redirectUri || env.GOOGLE_REDIRECT_URI) !== redirectUri) throw new DriveError('invalid-flow');
    const code = url.searchParams.get('code');
    if (!code) throw new DriveError('cancelled');
    const tokens = await tokenRequest(env, {
      code, grant_type: 'authorization_code', redirect_uri: redirectUri, code_verifier: flow.verifier,
    });
    if (!tokens.scope?.split(' ').includes(SCOPE)) throw new DriveError('missing-scope');
    const user = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: 'Bearer ' + tokens.access_token }, signal: AbortSignal.timeout(15000),
    });
    if (!user.ok) throw new DriveError('google-unavailable');
    const { sub, email, email_verified } = await user.json();
    if (typeof sub !== 'string' || !/^\d{1,40}$/.test(sub) ||
        typeof email !== 'string' || email.length > 254 || email_verified !== true) throw new DriveError('invalid-account');
    const sessionId = random(), expires = now() + SESSION_AGE;
    const response = await accountRequest(env, sub, 'login', { sessionId, expires, email, refreshToken: tokens.refresh_token });
    if (!response.ok) throw new DriveError('reconnect');
    headers.append('set-cookie', cookie(SESSION, await seal(env, SESSION, { sub, sessionId, expires }), SESSION_AGE));
    result = 'ready';
  } catch {
    // The provider may return secrets in an error. The redirect contains only the result.
  }
  headers.set('location', '/?drive=' + result);
  return new Response(null, { status: 303, headers });
}

// The Google account signed in on this browser (the Drive session cookie) whose session is still live in the account's DO,
// or null. allowed(sub) is checked before the DO call, so other accounts never cost a Durable Object request.
export async function signedInAccount(request, env, allowed = () => true) {
  if (!env.DRIVE_ENCRYPTION_KEY || !env.DRIVE_ACCOUNTS) return null;
  const session = await unseal(env, SESSION, readCookie(request, SESSION));
  if (!session || session.expires <= now() || typeof session.sub !== 'string' || !allowed(session.sub)) return null;
  try {
    const reply = await accountRequest(env, session.sub, 'session', { sessionId: session.sessionId, sub: session.sub });
    if (!reply.ok) return null;
    const data = await reply.json();
    return data?.account === session.sub ? { sub: session.sub, email: data.email || '' } : null;
  } catch {
    return null;
  }
}

export async function driveRoute(request, env, url) {
  const path = url.pathname;
  const redirectUri = allowedRedirect(env, url.origin);
  if (path === '/api/drive/session' && request.method === 'GET' && !redirectUri) {
    return json({ enabled: false });
  }
  if (!redirectUri) return json({ error: 'disabled' }, 503);
  if (path === '/api/drive/callback' && request.method === 'GET') return callback(request, env, url, redirectUri);
  const readSession = path === '/api/drive/session' && request.method === 'GET';
  if (!readSession && (request.method !== 'POST' || request.headers.get('origin') !== url.origin)) {
    return json({ error: 'origin' }, 403);
  }
  if (path === '/api/drive/start') return start(env, redirectUri);
  const endSession = path === '/api/drive/logout' || path === '/api/drive/disconnect';
  if (!readSession && path !== '/api/drive/sync' && path !== '/api/drive/shares' && !endSession) return json({ error: 'unknown' }, 404);
  const session = await unseal(env, SESSION, readCookie(request, SESSION));
  if (endSession) {
    if (path === '/api/drive/disconnect' && (!session || session.expires <= now())) {
      return json({ error: 'reconnect' }, 401);
    }
    if (session && session.expires > now()) {
      const loggedOut = await accountRequest(env, session.sub, path.endsWith('logout') ? 'logout' : 'disconnect',
        { sessionId: session.sessionId });
      if (!loggedOut.ok) return loggedOut;
    }
    const response = json({ ok: true });
    response.headers.append('set-cookie', cookie(SESSION, '', 0));
    return response;
  }
  if (!session || session.expires <= now()) {
    return readSession ? json({ enabled: true }) : json({ error: 'reconnect' }, 401);
  }
  if (readSession) return accountRequest(env, session.sub, 'session', { sessionId: session.sessionId, sub: session.sub });
  // Check the binding before reading personal data or calling the spreadsheet.
  if (request.headers.get('x-pokedex-account') !== session.sub) return json({ error: 'wrong-account' }, 409);
  if (!request.body || !request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'bad-request' }, 400);
  const text = await readLimited(request, SYNC_MAX);
  if (!text) return json({ error: 'too-large' }, 413);
  let changes;
  try { changes = JSON.parse(decoder.decode(text)); }
  catch { return json({ error: 'bad-request' }, 400); }
  return accountRequest(env, session.sub, path.endsWith('/shares') ? 'shares' : 'sync', {
    sessionId: session.sessionId, changes, expectedFile: request.headers.get('x-pokedex-file'),
  });
}
