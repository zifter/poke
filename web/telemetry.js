// Отчёт об ошибках и события продукта — без персональных данных и содержимого коллекции.
// Всё копится в памяти и уходит ОДНИМ запросом (sendBeacon) при уходе со страницы: на бесплатном тарифе Cloudflare
// каждый вызов Worker на счету (100 тыс. в сутки). Ошибок — до 5 разных за сессию, событий — до 20.
// Посещаемость считает Cloudflare Web Analytics (без cookie), если задан токен WEB_ANALYTICS_TOKEN.

export const WEB_ANALYTICS_TOKEN = 'e121129c5f9e4c7da12072beb38e2367';   // токен сайта из панели Cloudflare → Web Analytics (не секрет)
export const EVENT_NAMES = ['app_open', 'install', 'first_card', 'scan_done', 'drive_connected', 'share_created',
  'share_view', 'trade_sent', 'invite_click'];
const MAX_ERRORS = 5, MAX_EVENTS = 20;
const state = { page: 'app', version: '', errors: [], events: [], seen: new Set(), started: false };
const quiet = () => navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';

const clean = text => String(text || '').replace(/https?:\/\/[^\s)'"]+/g, url => {
  try { const u = new URL(url); return u.origin + '/' + u.pathname.split('/').pop(); } catch { return 'url'; }
}).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, 'email').slice(0, 300);

export function track(name, props = {}) {
  if (!EVENT_NAMES.includes(name) || quiet() || state.events.length >= MAX_EVENTS) return;
  const p = {};
  for (const [key, value] of Object.entries(props).slice(0, 4)) if (Number.isFinite(value)) p[key.slice(0, 24)] = value;
  state.events.push({ n: name, p });
}

export function reportError(message, source = '', line = 0) {
  const m = clean(message), s = clean(source).split('/').pop().slice(0, 80);
  const key = m + '|' + s + '|' + line;
  if (!m || state.seen.has(key) || state.errors.length >= MAX_ERRORS) return;
  state.seen.add(key);
  state.errors.push({ m, s, l: Number(line) || 0 });
}

export function flush() {
  if (!state.errors.length && !state.events.length) return false;
  const body = JSON.stringify({ page: state.page, v: state.version, lang: document.documentElement.lang || '',
    errors: state.errors.splice(0), events: state.events.splice(0) });
  try {
    return navigator.sendBeacon('./api/event', new Blob([body], { type: 'text/plain' }));
  } catch { return false; }
}

export function initTelemetry(page) {
  if (state.started) return;
  state.started = true;
  state.page = page;
  caches?.keys?.().then(keys => { state.version = (keys.find(k => k.startsWith('shell-')) || '').slice(6, 22); }).catch(() => {});
  addEventListener('error', e => reportError(e.message, e.filename, e.lineno));
  addEventListener('unhandledrejection', e => reportError('unhandled: ' + (e.reason?.message || e.reason), e.reason?.stack?.split('\n')[1] || '', 0));
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  addEventListener('pagehide', flush);
  const ref = new URL(location.href).searchParams.get('ref');
  track('app_open', ref ? { ref: 1 } : {});
  if (WEB_ANALYTICS_TOKEN && !quiet()) {
    const tag = document.createElement('script');
    tag.defer = true;
    tag.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    tag.dataset.cfBeacon = JSON.stringify({ token: WEB_ANALYTICS_TOKEN });
    document.head.append(tag);
  }
}
