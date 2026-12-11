// Cloudflare Turnstile for trade requests (free, no cookie banner). The site key comes from /api/config;
// until the owner sets up Turnstile (no key), there is no widget and the server does not require the check.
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

// Draws the widget into container; returns { token(), reset() } or null if no check is needed.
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
