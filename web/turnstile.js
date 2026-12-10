// Cloudflare Turnstile для запросов на обмен (бесплатно, без cookie-баннера). Ключ сайта приходит из /api/config;
// пока владелец не настроил Turnstile (нет ключа), виджета нет и сервер проверку не требует.
let config;
let script;

function loadScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  script ??= new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    tag.async = true;
    tag.onload = () => resolve(window.turnstile);
    tag.onerror = () => { script = null; reject(Error('turnstile')); };
    document.head.append(tag);
  });
  return script;
}

// Рисует виджет в container; возвращает { token(), reset() } или null, если проверка не нужна.
export async function turnstileWidget(container) {
  config ??= fetch('./api/config', { credentials: 'omit' }).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  const { turnstile: sitekey } = await config;
  if (!sitekey) return null;
  let token = '';
  const api = await loadScript();
  const id = api.render(container, {
    sitekey, appearance: 'interaction-only', language: document.documentElement.lang || 'auto',
    callback: value => { token = value; }, 'expired-callback': () => { token = ''; }, 'error-callback': () => { token = ''; },
  });
  return { token: () => token, reset: () => { token = ''; api.reset(id); } };
}
