// Общие настройки: в сеть уходит только документ AES-GCM.
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const enc = new TextEncoder(), dec = new TextDecoder();
const context = enc.encode('pokemon-collection/settings/v1');
const b64 = bytes => btoa(String.fromCharCode(...bytes));
const bytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
async function keyFor(token, salt) {
  const material = await crypto.subtle.importKey('raw', enc.encode(token), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: context }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(value, token) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context },
    await keyFor(token, salt), enc.encode(JSON.stringify(value)));
  return { v: 1, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) };
}
export async function unseal(envelope, token) {
  try {
    if (envelope.v !== 1) throw Error();
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(envelope.iv), additionalData: context },
      await keyFor(token, bytes(envelope.salt)), bytes(envelope.data));
    const value = JSON.parse(dec.decode(plain));
    if (typeof value.geminiKey !== 'string' || typeof value.model !== 'string') throw Error();
    return value;
  } catch { throw new Error('Не удалось расшифровать настройки. Проверь токен; для нового токена сохрани ключ Gemini заново.'); }
}

// Зависимости передаются явно, чтобы проверить два независимых устройства без браузерной базы.
export function sharedSettings({ get, set, compare, api }) {
  const read = () => get('sharedSettings', null);
  const credentials = async () => ({ token: await get('token', ''), url: await get('syncUrl', '') });
  const scope = async connection => {
    const c = connection || await credentials();
    return b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(c.url + '\n' + c.token))));
  };
  async function values() {
    const record = await read();
    return record?.value || { geminiKey: await get('geminiKey', ''), model: await get('geminiModel', DEFAULT_MODEL) };
  }
  async function stage(value) {
    const previous = await read();
    await set('sharedSettings', { value, dirty: true, id: crypto.randomUUID(),
      updatedAt: Math.max(Date.now(), (previous?.updatedAt || 0) + 1), scope: await scope() });
  }
  async function sync() {
    const connection = await credentials();
    const { token } = connection;
    const request = (action, body) => api(action, body, connection);
    const currentScope = await scope(connection);
    let local = await read();
    const initialId = local?.id;
    let remote = (await request('settings')).settings;
    // Перенос старых установок: сначала читаем сервер, чтобы пустое устройство ничего не стёрло.
    if (!local && !remote) {
      const value = await values();
      if (value.geminiKey) {
        const migrated = { value, dirty: true, id: crypto.randomUUID(), updatedAt: Date.now(), scope: currentScope };
        if (!await compare('sharedSettings', initialId, migrated)) return;
        local = migrated;
      }
    }
    if (local?.dirty && local.scope === currentScope) {
      const envelope = await seal(local.value, token);
      remote = (await request('saveSettings', { settings: { envelope, id: local.id, updatedAt: local.updatedAt } })).settings;
    }
    if (!remote) return;
    const value = await unseal(remote.envelope, token);
    // Новая правка во время запроса остаётся pending до следующей синхронизации.
    if (await scope() !== currentScope) return;
    if (!await compare('sharedSettings', local?.id, { value, id: remote.id, updatedAt: remote.updatedAt, dirty: false, scope: currentScope })) return;
    await set('geminiKey', value.geminiKey);
    await set('geminiModel', value.model);
  }
  return { values, stage, sync };
}
