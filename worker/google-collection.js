import { DriveError, json, refreshAccess, revokeAccess, seal, unseal } from './google-auth.js';
import { shareImage } from './edge.js';

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/';
const MARKER = 'pokedex-collection-v1';
const MIME = 'application/vnd.google-apps.spreadsheet';
const COLLECTION = {
  cards: ['Cards', 'card_id name set_id set_name series number rarity dex qty variant condition in_binder price_eur note image added_at uid updated_at synced_at binder_id binder_slot'],
  wishlist: ['Wishlist', 'card_id name set_id set_name number rarity priority max_price note image added_at deleted uid updated_at synced_at variant qty'],
  binders: ['Binders', 'binder_id name color kind dex_from dex_to gen_new_page set_id pages sort deleted uid updated_at synced_at'],
  incoming: ['Incoming', 'card_id name set_id set_name number rarity variant qty received order_id shop price_eur eta note image added_at deleted uid updated_at synced_at'],
  activity: ['Activity', 'id group_id occurred_at received_at device_id category action details'],
};
const BOOLEAN = new Set(['deleted', 'in_binder', 'gen_new_page']);
const NUMERIC = new Set(['qty', 'received', 'price_eur', 'added_at', 'updated_at', 'synced_at', 'binder_slot',
  'priority', 'max_price', 'dex_from', 'dex_to', 'pages', 'sort', 'occurred_at', 'received_at']);
// Columns appended after a sheet already existed: an older header without them is extended in place, never reordered.
const APPENDED = { wishlist: ['variant', 'qty'] };
const tables = Object.entries(COLLECTION).map(([store, [title, fields]]) =>
  ({ store, title, columns: fields.split(' '), key: store === 'activity' ? 'id' : 'uid', appended: APPENDED[store] || [] }));

/** Whether the header row needs the appended columns: false — up to date; true — an older prefix; otherwise sheet-layout. */
export function headerNeedsColumns(table, header = []) {
  const { columns, appended = [] } = table;
  const first = columns.findIndex((name, i) => header[i] !== name);
  if (first === -1) return false;
  const missing = columns.slice(first);
  if (missing.every(name => appended.includes(name)) && header.slice(first).every(value => value === '' || value == null)) return true;
  throw sheetError('sheet-layout');
}
const safeId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id);
const sheetError = code => new DriveError(code, 409);

async function google(url, access, body) {
  const headers = { authorization: 'Bearer ' + access };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const result = await fetch(url, {
    headers, method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000),
  });
  if (result.status === 401) throw new DriveError('reconnect', 401);
  if (result.status === 403 || result.status === 404) throw sheetError('sheet-access');
  // 400 usually means a sheet was deleted or renamed by hand: the remembered sheetIds are stale.
  if (result.status === 400) throw sheetError('sheet-changed');
  if (!result.ok) throw new DriveError('google-unavailable');
  return result.json();
}

function googleRequests(updates, sheetId) {
  const requests = [];
  const append = [];
  for (const { index, values } of updates) {
    if (index === null) append.push(values);
    else requests.push({ updateCells: {
      start: { sheetId, rowIndex: index, columnIndex: 0 },
      rows: [values], fields: 'userEnteredValue',
    } });
  }
  if (append.length) requests.push({ appendCells: { sheetId, rows: append, fields: 'userEnteredValue' } });
  return requests;
}

const asCell = value => {
  if (typeof value === 'boolean') return { userEnteredValue: { boolValue: value } };
  if (typeof value === 'number') return { userEnteredValue: { numberValue: value } };
  return value === '' || value == null ? {} : { userEnteredValue: { stringValue: String(value) } };
};
const rowData = values => ({ values: values.map(asCell) });

function decodeRow(columns, values) {
  return Object.fromEntries(columns.map((column, i) => {
    const value = values[i] ?? '';
    if (BOOLEAN.has(column)) return [column, value === true || String(value).toUpperCase() === 'TRUE'];
    if (NUMERIC.has(column)) return [column, value === '' ? '' : Number(value) || 0];
    if (column === 'details') {
      try { return [column, JSON.parse(value) || {}]; } catch { return [column, {}]; }
    }
    return [column, String(value)];
  }));
}

function encodeRow(columns, row, timestamp) {
  return rowData(columns.map(column => {
    const value = row[column];
    if (column === 'synced_at' || column === 'received_at') return timestamp;
    if (column === 'details') return JSON.stringify(value || {});
    if (BOOLEAN.has(column)) return value === true;
    if (NUMERIC.has(column)) return value === '' || value == null ? '' : Number(value);
    return value == null ? '' : String(value);
  }));
}

function validateChanges(changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new DriveError('bad-request', 400);
  let count = 0;
  for (const { store, columns, key } of tables) {
    const batch = changes[store] ?? [];
    if (!Array.isArray(batch)) throw new DriveError('bad-request', 400);
    count += batch.length;
    const seen = new Set();
    for (const row of batch) {
      if (!row || typeof row[key] !== 'string' || row[key].length > 256 || !row[key] || seen.has(row[key]) ||
          (store !== 'activity' && !Number.isSafeInteger(row.updated_at))) throw new DriveError('bad-row', 400);
      seen.add(row[key]);
      for (const column of columns) {
        const value = row[column];
        if (value == null || value === '') continue;
        if (column === 'details') {
          if (typeof value !== 'object' || JSON.stringify(value).length > 48_000) throw new DriveError('bad-row', 400);
        } else if (NUMERIC.has(column)) {
          if (!Number.isFinite(Number(value))) throw new DriveError('bad-row', 400);
        } else if (typeof value === 'object' || String(value).length > 48_000) throw new DriveError('bad-row', 400);
      }
    }
  }
  if (count > 300) throw new DriveError('too-large', 413);
}

export function mergeTable(table, sheet, changes, timestamp) {
  const { columns, key, store } = table;
  const values = sheet.values || [];
  const header = headerNeedsColumns(table, values[0]);
  const existing = new Map(), updates = [];
  if (header) updates.push({ index: 0, values: rowData(columns) });
  values.slice(1).forEach((value, i) => {
    const row = decodeRow(columns, value);
    if (!row[key]) return;
    if (existing.has(row[key])) throw sheetError('sheet-layout');
    existing.set(row[key], { row, index: i + 1 });
  });
  for (const row of changes) {
    const previous = existing.get(row[key]);
    if (previous && (store === 'activity' || Number(previous.row.updated_at) >= row.updated_at)) continue;
    const encoded = encodeRow(columns, { ...previous?.row, ...row }, timestamp);
    updates.push({ index: previous?.index ?? null, values: encoded });
    existing.set(row[key], { row: decodeRow(columns, encoded.values.map(cell =>
      Object.values(cell.userEnteredValue || {})[0])), index: previous?.index ?? null });
  }
  return { rows: [...existing.values()].map(entry => entry.row), updates };
}

async function provisionFile(storage, access, expectedFile) {
  const saved = await storage.get('file');
  if (saved) {
    if (expectedFile && saved !== expectedFile) throw sheetError('sheet-access');
    return saved;
  }
  const query = new URLSearchParams({
    q: `trashed = false and 'me' in owners and mimeType = '${MIME}' and appProperties has { key='pokedex' and value='${MARKER}' }`,
    fields: 'files(id),nextPageToken,incompleteSearch', spaces: 'drive', pageSize: '2',
  });
  const found = await google(DRIVE + '?' + query, access);
  const files = found.files || [];
  if (found.incompleteSearch || found.nextPageToken || files.length > 1) throw sheetError('sheet-ambiguous');
  let id = files[0]?.id;
  if (expectedFile && id !== expectedFile) throw sheetError('sheet-access');
  if (!id) {
    if (Date.now() - (await storage.get('creating') || 0) < 300_000) throw new DriveError('sheet-pending', 503);
    await storage.put('creating', Date.now());
    const file = await google(DRIVE + '?fields=id', access, {
      name: 'Pokémon Collection', mimeType: MIME, appProperties: { pokedex: MARKER },
    });
    id = file.id;
  }
  if (!safeId(id)) throw new DriveError('google-unavailable');
  await storage.put('file', id);
  return id;
}

async function sheetIds(url, access) {
  const metadata = await google(url + '?fields=sheets(properties(sheetId,title))', access);
  const original = metadata.sheets.map(tab => tab.properties);
  const ids = new Map(original.map(tab => [tab.title, tab.sheetId]));
  const requests = [];
  for (const { title, columns } of tables) {
    if (ids.has(title)) continue;
    let sheetId;
    do { sheetId = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff; } while ([...ids.values()].includes(sheetId));
    const properties = { sheetId, title, gridProperties: { frozenRowCount: 1 } };
    if (original.length === 1 && original[0].title === 'Sheet1' && requests.length === 0) {
      properties.sheetId = original[0].sheetId;
      requests.push({ updateSheetProperties: { properties, fields: 'title,gridProperties.frozenRowCount' } });
    } else {
      requests.push({ addSheet: { properties } });
    }
    ids.set(title, properties.sheetId);
    requests.push({ updateCells: {
      start: { sheetId: properties.sheetId, rowIndex: 0, columnIndex: 0 },
      rows: [{ values: columns.map(column => ({ ...asCell(column), userEnteredFormat: { textFormat: { bold: true } } })) }],
      fields: 'userEnteredValue,userEnteredFormat.textFormat.bold',
    } });
  }
  if (requests.length) await google(url + ':batchUpdate', access, { requests });
  return ids;
}

// The Sheets API quota is shared per project (300 reads per minute), so the sheets' sheetIds are remembered in the DO: a regular
// sync is one read (batchGet) and, with edits, one write. A 400 error (a sheet deleted or renamed)
// resets what is remembered and retries the sync once with fresh metadata.
// The client may ask for the log (Activity) in parts: activitySince — the received_at time after which rows are needed;
// rows sent in this request are always returned (confirmation). An old client does not send the field and gets everything.
export const ACTIVITY_OVERLAP = 10 * 60 * 1000;
async function syncCollection(storage, access, changes, expectedFile, retried = false) {
  validateChanges(changes);
  const id = await provisionFile(storage, access, expectedFile);
  const url = SHEETS + id;
  const remembered = await storage.get('sheetIds');
  let ids = remembered?.file === id ? new Map(remembered.ids) : null;
  const fresh = !ids;
  if (!ids) {
    ids = await sheetIds(url, access);
    await storage.put('sheetIds', { file: id, ids: [...ids] });
  }
  try {
    const ranges = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
    tables.forEach(({ title }) => ranges.append('ranges', `'${title}'`));
    const result = await google(url + '/values:batchGet?' + ranges, access);
    const requests = [], snapshot = {};
    const timestamp = Date.now();
    tables.forEach((table, i) => {
      if (ids.get(table.title) === undefined) throw sheetError('sheet-changed');
      const merged = mergeTable(table, result.valueRanges[i], changes[table.store] || [], timestamp);
      requests.push(...googleRequests(merged.updates, ids.get(table.title)));
      snapshot[table.store] = merged.rows;
    });
    if (requests.length) await google(url + ':batchUpdate', access, { requests });
    const reply = { rows: snapshot, spreadsheetId: id };
    const since = changes.activitySince;
    if (Number.isSafeInteger(since) && since > 0) {
      const sent = new Set((changes.activity || []).map(row => row.id));
      snapshot.activity = snapshot.activity.filter(row => Number(row.received_at) > since - ACTIVITY_OVERLAP || sent.has(row.id));
      reply.activityPartial = true;
    }
    return reply;
  } catch (error) {
    if (error.message !== 'sheet-changed' || retried) throw error;
    await storage.delete('sheetIds');
    if (fresh) throw error;
    return syncCollection(storage, access, changes, expectedFile, true);
  }
}


// The trade wishlist: the same rules as validateTrade_ in src/Code.js.
// Limits count only unprocessed requests (new): processed and deleted requests do not fill the inbox,
// and one link cannot take the whole inbox (TRADE_PER_LINK).
const TRADE_HOURLY = 20, TRADE_MAX = 1000, TRADE_PER_LINK = 50;
// Per-account size: at most SHARE_MAX links and SHARE_IDS_MAX cards per link; handled trade requests are kept
// TRADE_DONE_DAYS days, at most TRADE_ROWS rows in total (the oldest handled ones are dropped beyond that).
export const SHARE_MAX = 50, SHARE_IDS_MAX = 5000, TRADE_DONE_DAYS = 90, TRADE_ROWS = 2000;
const tradeKey = c => c.card_id ? c.card_id + '|' + c.variant : [c.name, c.set_name, c.number, c.variant].join('|');
export function validateTrade(trade, cards) {
  if (!trade || typeof trade !== 'object' || Array.isArray(trade)) return { error: 'bad-request' };
  const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const from_name = text(trade.from_name, 80), contact = text(trade.contact, 200), comment = text(trade.comment, 1000);
  const items = trade.items;
  if (!from_name || !Array.isArray(items) || !items.length || items.length > 100) return { error: 'bad-request' };
  const available = new Map();
  for (const card of cards) {
    const key = tradeKey(card), seen = available.get(key);
    available.set(key, { card: seen?.card.image ? seen.card : card, qty: (seen?.qty || 0) + Number(card.qty) });
  }
  const chosen = new Map();
  for (const item of items) {
    const qty = Number(item?.qty);
    if (!item || typeof item !== 'object' || !Number.isInteger(qty) || qty < 1 || qty > 99) return { error: 'bad-request' };
    const key = tradeKey({ card_id: text(item.card_id, 256), name: text(item.name, 256), set_name: text(item.set_name, 256),
      number: text(String(item.number ?? ''), 64), variant: text(item.variant, 64) });
    const match = available.get(key);
    if (!match || (chosen.get(key)?.qty || 0) + qty > match.qty) return { error: 'changed' };
    const { card_id, name, set_name, number, variant, image } = match.card;
    chosen.set(key, { card_id, name, set_name, number: String(number), variant, image, qty: (chosen.get(key)?.qty || 0) + qty });
  }
  return { from_name, contact, comment, items: [...chosen.values()] };
}
// A selection snapshot for link views: at most one Sheets read per link per SHARE_TTL
// (the Sheets API quota is shared per project). Reset by a sync with card edits, revoking and disconnecting.
export const SHARE_TTL = 5 * 60 * 1000;
const SHARE_CACHE_TABLE = 'CREATE TABLE IF NOT EXISTS share_cache (id TEXT PRIMARY KEY, at INTEGER, cards TEXT)';
// The short link code: the first 128 bits of SHA-256(account/id) in base64url. The code route is share-routes/<code> in the private
// bucket ROUTES (pokedex-private). Routes used to live in the IMG image bucket, which will become public
// (the image domain): Cron moves them (index.js → migrateRoutes), and reads look there too until the move is done.
export const routeStore = env => env.ROUTES || env.IMG;
// Revoke marker for a direct link /api/shared/<account>/<id>: the Worker checks it before serving from the edge cache.
export const revokedKey = (account, id) => 'share-revoked/' + account + '/' + id;
async function markRevoked(env, account, ids) {
  const store = env.ROUTES;
  if (!store || !ids.length) return;
  await Promise.all(ids.map(id => store.put(revokedKey(account, id), String(Date.now())).catch(() => {})));
}
async function dropRoutes(env, keys) {
  if (!keys.length) return;
  await routeStore(env)?.delete?.(keys).catch(() => {});
  if (env.ROUTES && env.IMG) await env.IMG.delete?.(keys).catch(() => {});
}
export async function shareCode(accountId, id) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(accountId + '/' + id)));
  return btoa(String.fromCharCode(...digest.slice(0, 16))).replaceAll('+','-').replaceAll('/','_').slice(0,22);
}
// Optional link expiry (days); null = never, as for every link made before expiry existed.
export const SHARE_EXPIRY_DAYS = [7, 30, 90];
// The shares table: id, name, selection, then (added later, idempotently) expires (ms) and days (the chosen lifetime,
// reused by reissue). Old rows get NULL for both: they never expire.
function sharesTable(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, name TEXT, selection TEXT)');
  const columns = new Set(sql.exec('PRAGMA table_info(shares)').toArray().map(column => column.name));
  if (!columns.has('expires')) sql.exec('ALTER TABLE shares ADD COLUMN expires INTEGER');
  if (!columns.has('days')) sql.exec('ALTER TABLE shares ADD COLUMN days INTEGER');
}
export const shareExpired = (share, now = Date.now()) => Boolean(share?.expires) && now >= share.expires;
const TRADES_TABLE = 'CREATE TABLE IF NOT EXISTS trades (id TEXT PRIMARY KEY, share_id TEXT, share_name TEXT, created_at INTEGER, status TEXT, from_name TEXT, contact TEXT, comment TEXT, items TEXT)';

export class DriveAccount {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.accountId = ctx.id.toString();
    this.credentialPurpose = 'refresh:' + ctx.id.toString();
    this.env = env;
    this.pending = Promise.resolve();
  }

  fetch(request) {
    const result = this.pending.then(() => this.handle(request)).catch(error => {
      return error instanceof DriveError ? json({ error: error.message }, error.status) : json({ error: 'unavailable' }, 502);
    });
    this.pending = result.then(() => {});
    return result;
  }

  // Revoking: the row, its snapshot, the short-code route and a revoke marker for the edge cache.
  async dropShare(id) {
    const sql = this.storage.sql;
    sql.exec('DELETE FROM shares WHERE id = ?', id);
    sql.exec(SHARE_CACHE_TABLE);
    sql.exec('DELETE FROM share_cache WHERE id = ?', id);
    // The short code route is no longer needed: without it the code gives 404 right away, without reaching the DO.
    await dropRoutes(this.env, ['share-routes/' + await shareCode(this.accountId, id)]);
    await markRevoked(this.env, this.accountId, [id]);
  }

  async manageShares(data) {
    const sql = this.storage.sql;
    sharesTable(sql);
    // expiry and reissue tell the PWA this backend supports them (an older one ignores them, so the PWA hides the controls).
    if (data?.op === 'list') return json({ accountId: this.accountId, shortLinks: true, expiry: true, reissue: true,
      links: sql.exec('SELECT id, name, expires, days FROM shares ORDER BY rowid DESC').toArray() });
    if (data?.op === 'short' && typeof data.id === 'string') {
      const [share] = sql.exec('SELECT id FROM shares WHERE id = ?', data.id).toArray();
      if (!share) return json({ error: 'missing' }, 404);
      const code = await shareCode(this.accountId, share.id);
      // The private R2 prefix holds only the route. The original link is always checked on read.
      await routeStore(this.env).put('share-routes/' + code, JSON.stringify({ account: this.accountId, id: share.id }));
      return json({ code });
    }
    if (['trades', 'tradeStatus', 'tradeDelete'].includes(data?.op)) {
      sql.exec(TRADES_TABLE);
      if (data.op === 'trades') return json({ trades: sql.exec('SELECT * FROM trades ORDER BY created_at DESC').toArray()
        .map(({ items, ...row }) => ({ ...row, items: JSON.parse(items) })) });
      if (typeof data.id !== 'string') return json({ error: 'bad-request' }, 400);
      if (data.op === 'tradeDelete') sql.exec('DELETE FROM trades WHERE id = ?', data.id);
      else if (['new', 'done'].includes(data.status)) sql.exec('UPDATE trades SET status = ? WHERE id = ?', data.status, data.id);
      else return json({ error: 'bad-request' }, 400);
      return json({ ok: true });
    }
    if (data?.op === 'revoke' && typeof data.id === 'string') {
      await this.dropShare(data.id);
      return json({ ok: true });
    }
    // Reissue: a new link with the same name, cards and lifetime (counted from now), and the old one revoked, in one step.
    // The new row is written first, so a failure never leaves the owner with neither link.
    if (data?.op === 'reissue' && typeof data.id === 'string') {
      const [old] = sql.exec('SELECT id, name, selection, days FROM shares WHERE id = ?', data.id).toArray();
      if (!old) return json({ error: 'missing' }, 404);
      const id = crypto.randomUUID();
      sql.exec('INSERT INTO shares (id, name, selection, expires, days) VALUES (?, ?, ?, ?, ?)',
        id, old.name, old.selection, old.days ? Date.now() + old.days * 864e5 : null, old.days || null);
      await this.dropShare(old.id);
      return json({ id, accountId: this.accountId });
    }
    if (data?.op !== 'create' || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 100 ||
        (data.ids !== null && (!Array.isArray(data.ids) || !data.ids.length ||
          data.ids.some(id => typeof id !== 'string' || !id || id.length > 256))) ||
        (data.expiresDays != null && !SHARE_EXPIRY_DAYS.includes(data.expiresDays))) return json({ error: 'bad-request' }, 400);
    if (data.ids?.length > SHARE_IDS_MAX || sql.exec('SELECT COUNT(*) AS n FROM shares').toArray()[0].n >= SHARE_MAX)
      return json({ error: 'share-limit' }, 409);
    const id = crypto.randomUUID();
    const days = data.expiresDays || null;
    sql.exec('INSERT INTO shares (id, name, selection, expires, days) VALUES (?, ?, ?, ?, ?)',
      id, data.name.trim(), JSON.stringify(data.ids), days ? Date.now() + days * 864e5 : null, days);
    return json({ id, accountId: this.accountId });
  }

  submitTrade(share, cards, input) {
    const trade = validateTrade(input, cards);
    if (trade.error) return json({ error: trade.error }, trade.error === 'changed' ? 409 : 400);
    const sql = this.storage.sql, now = Date.now();
    sql.exec(TRADES_TABLE);
    sql.exec("DELETE FROM trades WHERE status = 'done' AND created_at < ?", now - TRADE_DONE_DAYS * 864e5);
    const extra = sql.exec('SELECT COUNT(*) AS n FROM trades').toArray()[0].n - TRADE_ROWS + 1;
    if (extra > 0) sql.exec("DELETE FROM trades WHERE id IN (SELECT id FROM trades WHERE status = 'done' ORDER BY created_at LIMIT ?)", extra);
    const count = (where, ...args) => sql.exec('SELECT COUNT(*) AS n FROM trades WHERE ' + where, ...args).toArray()[0].n;
    if (count("status = 'new'") >= TRADE_MAX || count("status = 'new' AND share_id = ?", share.id) >= TRADE_PER_LINK ||
        count('share_id = ? AND created_at > ?', share.id, now - 3600e3) >= TRADE_HOURLY) return json({ error: 'rate' }, 429);
    const id = crypto.randomUUID();
    sql.exec('INSERT INTO trades VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, share.id, share.name, now, 'new',
      trade.from_name, trade.contact, trade.comment, JSON.stringify(trade.items));
    return json({ ok: true, id });
  }

  shareReply(action, share, rows, data) {
    // Only catalog image URLs leave the account: the sheet cell is free text the owner may have edited by hand.
    const cards = rows.map(card => ({ ...card, image: shareImage(card.image) }));
    if (action === '/submit-trade') return this.submitTrade(share, cards, data.trade);
    const response = json({ ok: true, name: share.name, cards });
    // The Worker's edge cache stops serving the copy at this moment (worker/index.js, edgeCached).
    if (share.expires) response.headers.set('x-share-expires', String(share.expires));
    return response;
  }

  async handle(request) {
    const action = new URL(request.url).pathname;
    const data = await request.json();
    const now = Math.floor(Date.now() / 1000);
    const profile = await this.storage.get('profile');
    const sessions = Object.fromEntries(Object.entries(profile?.sessions || {}).filter(([, expiry]) => expiry > now));
    if (action === '/login') {
      const credential = data.refreshToken ? await seal(this.env, this.credentialPurpose, data.refreshToken) : profile?.credential;
      if (!credential) return json({ error: 'reconnect' }, 401);
      sessions[data.sessionId] = data.expires;
      await this.storage.put('profile', { credential, email: data.email, sessions });
      this.access = null;
      return json({ ok: true });
    }
    if (action === '/logout') {
      if (sessions[data.sessionId]) {
        delete sessions[data.sessionId];
        await this.storage.put('profile', { ...profile, sessions });
      }
      return json({ ok: true });
    }
    let share;
    if (action === '/read-share' || action === '/submit-trade') {
      if (!profile || !this.storage.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='shares'").toArray().length)
        return json({ error: 'missing' }, 404);
      sharesTable(this.storage.sql);
      [share] = this.storage.sql.exec('SELECT id, name, selection, expires FROM shares WHERE id = ?', data.id).toArray();
      // An expired link answers like a revoked one; the row stays so the owner sees it as expired and can reissue it.
      if (!share || shareExpired(share)) return json({ error: 'missing' }, 404);
    } else if (!sessions[data.sessionId]) return action === '/session' ? json({ enabled: true }) : json({ error: 'reconnect' }, 401);
    if (action === '/disconnect') {
      const token = await unseal(this.env, this.credentialPurpose, profile.credential);
      if (token) await revokeAccess(token).catch(() => {});
      const sql = this.storage.sql;
      const hasShares = sql?.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='shares'").toArray().length;
      const routes = hasShares ? sql.exec('SELECT id FROM shares').toArray() : [];
      const codes = await Promise.all(routes.map(({ id }) => shareCode(this.accountId, id)));
      await dropRoutes(this.env, codes.map(code => 'share-routes/' + code));
      await markRevoked(this.env, this.accountId, routes.map(({ id }) => id));
      sql?.exec('DROP TABLE IF EXISTS shares');
      sql?.exec('DROP TABLE IF EXISTS trades');
      sql?.exec('DROP TABLE IF EXISTS share_cache');
      await this.storage.delete(['profile', 'file', 'creating', 'sheetIds']);
      this.access = null;
      return json({ ok: true });
    }
    if (action === '/session') return json({
      enabled: true, account: data.sub, email: profile.email, spreadsheetId: await this.storage.get('file') || null,
    });
    if (action === '/shares') {
      const file = await this.storage.get('file');
      if (!file || file !== data.expectedFile) return json({ error: 'sheet-access' }, 409);
      return this.manageShares(data.changes);
    }
    if (!share && action !== '/sync') return json({ error: 'unknown' }, 404);
    if (share) {
      this.storage.sql.exec(SHARE_CACHE_TABLE);
      const [hit] = this.storage.sql.exec('SELECT at, cards FROM share_cache WHERE id = ?', share.id).toArray();
      if (hit && Date.now() - hit.at < SHARE_TTL) return this.shareReply(action, share, JSON.parse(hit.cards), data);
    }
    if (!this.access || this.access.expires <= now) {
      const refreshToken = await unseal(this.env, this.credentialPurpose, profile.credential);
      if (!refreshToken) throw new DriveError('reconnect', 401);
      const tokens = await refreshAccess(this.env, refreshToken).catch(async error => {
        if (error.status === 401) {
          await this.storage.delete('profile');
          this.access = null;
        }
        throw error;
      });
      this.access = { token: tokens.access_token, expires: now + Math.max(0, Number(tokens.expires_in) - 60) };
      if (tokens.refresh_token) {
        await this.storage.put('profile', { ...profile, credential: await seal(this.env, this.credentialPurpose, tokens.refresh_token) });
      }
    }
    if (share) {
      const file = await this.storage.get('file');
      if (!file) return json({ error: 'missing' }, 404);
      const sheet = await google(SHEETS + file + '/values/Cards?valueRenderOption=UNFORMATTED_VALUE', this.access.token);
      const ids = JSON.parse(share.selection);
      const selected = ids && new Set(ids);
      const cards = mergeTable(tables[0], sheet, [], 0).rows
        .filter(row => row.qty > 0 && (!selected || selected.has(row.uid)))
        .map(({ card_id, name, set_name, number, variant, qty, image }) => ({ card_id, name, set_name, number, variant, qty, image: shareImage(image) }));
      this.storage.sql.exec('INSERT OR REPLACE INTO share_cache VALUES (?, ?, ?)', share.id, Date.now(), JSON.stringify(cards));
      return this.shareReply(action, share, cards, data);
    }
    try {
      const synced = await syncCollection(this.storage, this.access.token, data.changes, data.expectedFile);
      // A card edit changes the contents of links — the next view rereads the spreadsheet.
      if (data.changes?.cards?.length && this.storage.sql) {
        this.storage.sql.exec(SHARE_CACHE_TABLE);
        this.storage.sql.exec('DELETE FROM share_cache');
      }
      return json(synced);
    }
    catch (error) {
      if (error.status === 401) this.access = null;
      throw error;
    }
  }
}
