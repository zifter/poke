// The labeling studio API (/api/labels/*, web/studio.html, tools/labels.py): recognition test photos and their labels in the
// private R2 bucket LABELS (poke-labels). Owner only: the Google account signed in on this browser (the Drive session cookie,
// worker/google-auth.js) whose id or verified email is listed in the LABELS_OWNERS secret, or the CLI with Authorization: Bearer LABELS_TOKEN
// (a secret, at least 32 characters). Anyone else gets 401 for every path, nothing is listed publicly. No LABELS binding — 404.
//
// Bucket layout:
//   photos/<id>          the photo, metadata stripped (EXIF/XMP/IPTC/comments, MPF side images; only the orientation stays);
//                        <id> — the first 20 hex digits of the SHA-256 of the stripped bytes (a re-upload is the same photo)
//   thumbs/<id>          a small JPEG preview for the queue, made by the client
//   labels/<id>.json     the current label (schema below); customMetadata — a summary for the queue (status, issues, counts)
//   history/<id>/<rev>-<ms>.json  every saved version, never overwritten or deleted
//
// Label (v1), compatible with tools/recog_bench binders.json (cards = pockets of kind card) and the hand labels.json format
// { file: { sideways, note, pockets: [{ kind, id, box, glare, jp }] } }:
//   { v: 1, id, file, w, h, status: new|prelabeled|reviewed, sideways, note,
//     pockets: [{ kind: card|back|placeholder|empty|unreadable|partial, id (card only), box: [ymin, xmin, ymax, xmax] 0..1000,
//                 glare, angle, sleeve, jp (booleans), src: auto|human|import, certain: false (an imported guess),
//                 name / match (what the card is when there is no catalog id yet), note (the owner's hint, ≤ 1000 characters),
//                 auto: { top: [[card_id, d] ×≤5], det: the detector found this frame, iou } }],
//     rotate: 0|90|180|270 (the owner's view turn, clockwise; boxes stay in the photo's own coordinates),
//     auto: { at, app, ms, frames, turn (the sideways pass's clockwise turn, 0 when upright) }, source, rev, saved_at }
//   note (photo) and pocket notes are the owner's hints for recognition work: tools/labels.py pull exports them, recog_bench shows them.
// Unknown fields are kept as they are (a newer studio may add them).

import { json, signedInAccount } from './google-auth.js';
import { readLimited, sameSecret } from './edge.js';

export const KINDS = ['card', 'back', 'placeholder', 'empty', 'unreadable', 'partial'];
export const FLAGS = ['glare', 'angle', 'sleeve', 'jp'];
export const STATUSES = ['new', 'prelabeled', 'reviewed'];
export const SOURCES = ['auto', 'human', 'import'];
export const UNSURE = 60;           // an automatic top-1 farther than this is worth a look first (the bench README: "above ~60")
const PHOTO_MAX = 25 * 1024 * 1024;
const THUMB_MAX = 300 * 1024;
const LABEL_MAX = 512 * 1024;
const POCKETS_MAX = 80;
const NOTE_MAX = 1000;              // a pocket note; the photo note is up to 2000
const ROTATIONS = [0, 90, 180, 270];
const ID = /^[0-9a-f]{20}$/;
const CARD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
const VERSION = /^\d{6}-\d{13}$/;
const encoder = new TextEncoder();

// ---------- Metadata stripping (the same rules as tools/labels.py strip_metadata; tools/test_labels.py checks both) ----------

const u16 = (b, i, le) => le ? b[i] | b[i + 1] << 8 : b[i] << 8 | b[i + 1];
const u32 = (b, i, le) => le ? (b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24) >>> 0 : (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0;
const startsWith = (b, at, text) => [...text].every((ch, i) => b[at + i] === ch.charCodeAt(0));

/** The EXIF orientation (1..8) from an APP1 payload, 0 if none. */
export function exifOrientation(seg) {
  if (!startsWith(seg, 0, 'Exif\0\0')) return 0;
  const t = 6, le = seg[t] === 0x49;
  if (seg.length < t + 8 || !(le || seg[t] === 0x4d)) return 0;
  const ifd = t + u32(seg, t + 4, le);
  if (ifd + 2 > seg.length) return 0;
  const n = u16(seg, ifd, le);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + 12 * k;
    if (e + 12 > seg.length) return 0;
    if (u16(seg, e, le) === 0x0112) { const v = u16(seg, e + 8, le); return v >= 1 && v <= 8 ? v : 0; }
  }
  return 0;
}

/** A minimal APP1 segment with only the orientation tag (big-endian TIFF, one IFD entry). */
function orientationSegment(o) {
  const body = [...encoder.encode('Exif\0\0'), 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0];
  const len = body.length + 2;
  return Uint8Array.from([0xff, 0xe1, len >> 8, len & 255, ...body]);
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** A JPEG without metadata: APP0 (JFIF), APP2 ICC_PROFILE and APP14 (Adobe) stay, EXIF orientation is rewritten alone,
 *  other APPn and comments go, nothing after the first EOI (MPF side images). null — not a well-formed JPEG. */
export function stripJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts = [b.subarray(0, 2)];
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    while (b[i] === 0xff && b[i + 1] === 0xff) i++;
    const m = b[i + 1];
    if (m === 0xd9) { parts.push(b.subarray(i, i + 2)); return concat(parts); }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { parts.push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) return null;
    const end = i + 2 + u16(b, i + 2, false);
    if (end > b.length || end < i + 4) return null;
    const seg = b.subarray(i, end), payload = b.subarray(i + 4, end);
    if (m === 0xe1) {
      const o = exifOrientation(payload);
      if (o > 1) parts.push(orientationSegment(o));
    } else if (m === 0xe0 || m === 0xee || (m === 0xe2 && startsWith(payload, 0, 'ICC_PROFILE\0'))) parts.push(seg);
    else if (!(m >= 0xe0 && m <= 0xef) && m !== 0xfe) parts.push(seg);
    i = end;
    if (m === 0xda) {
      // Entropy-coded data up to the next marker that is not a stuffed 0xFF00 or a restart marker.
      let j = i;
      while (j + 1 < b.length && !(b[j] === 0xff && b[j + 1] !== 0 && !(b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7))) j++;
      if (j + 1 >= b.length) return null;
      parts.push(b.subarray(i, j));
      i = j;
    }
  }
  return null;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs']);

/** A PNG with only the image chunks (no eXIf, text or time chunks), nothing after IEND. null — not a well-formed PNG. */
export function stripPng(b) {
  if (b.length < 8 || PNG_SIG.some((v, k) => b[k] !== v)) return null;
  const parts = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = u32(b, i, false), end = i + 12 + len;
    if (end > b.length) return null;
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (PNG_KEEP.has(type)) parts.push(b.subarray(i, end));
    if (type === 'IEND') return concat(parts);
    i = end;
  }
  return null;
}

/** { bytes, type } without metadata, or null for anything but a JPEG or a PNG. */
export function stripMetadata(bytes) {
  const jpeg = stripJpeg(bytes);
  if (jpeg) return { bytes: jpeg, type: 'image/jpeg' };
  const png = stripPng(bytes);
  return png ? { bytes: png, type: 'image/png' } : null;
}

// ---------- Label schema ----------

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';

function cleanBox(box) {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const b = box.map(v => Math.round(Number(v)));
  if (b.some(v => !Number.isFinite(v))) return null;
  const c = b.map(v => Math.max(0, Math.min(1000, v)));
  return c[2] > c[0] && c[3] > c[1] ? c : null;
}

function cleanAuto(a) {
  if (!isObj(a)) return undefined;
  const top = (Array.isArray(a.top) ? a.top : []).slice(0, 5)
    .filter(t => Array.isArray(t) && typeof t[0] === 'string' && CARD_ID.test(t[0]) && Number.isFinite(Number(t[1])))
    .map(t => [t[0], Math.max(0, Math.min(999, Math.round(Number(t[1]))))]);
  const out = { ...a, top };
  if ('det' in a) out.det = a.det === true;
  if ('iou' in a) out.iou = Number.isFinite(Number(a.iou)) ? Math.round(Number(a.iou) * 1000) / 1000 : 0;
  return out;
}

/** A label from the client → the stored form; throws Error('bad-label') when it cannot be stored. */
export function cleanLabel(input, id) {
  if (!isObj(input) || (input.id !== undefined && input.id !== id)) throw Error('bad-label');
  if (!Array.isArray(input.pockets ?? []) || (input.pockets?.length || 0) > POCKETS_MAX) throw Error('bad-label');
  const out = { ...input, v: 1, id, file: text(input.file, 200), status: STATUSES.includes(input.status) ? input.status : 'new',
    sideways: input.sideways === true, note: text(input.note, 2000) };
  for (const k of ['w', 'h']) {
    const v = Math.round(Number(input[k]));
    if (Number.isFinite(v) && v > 0 && v <= 20000) out[k] = v; else delete out[k];
  }
  out.pockets = (input.pockets || []).map(p => {
    if (!isObj(p) || !KINDS.includes(p.kind)) throw Error('bad-label');
    const box = cleanBox(p.box);
    if (!box) throw Error('bad-label');
    const q = { ...p, kind: p.kind, box };
    if (p.kind === 'card' && typeof p.id === 'string' && CARD_ID.test(p.id)) q.id = p.id; else delete q.id;
    for (const f of FLAGS) { if (p[f] === true) q[f] = true; else delete q[f]; }
    q.src = SOURCES.includes(p.src) ? p.src : 'human';
    const auto = cleanAuto(p.auto);
    if (auto) q.auto = auto; else delete q.auto;
    if ('note' in p) q.note = text(p.note, NOTE_MAX);
    return q;
  });
  if (input.auto !== undefined && !isObj(input.auto)) delete out.auto;
  if (ROTATIONS.includes(input.rotate)) out.rotate = input.rotate; else delete out.rotate;
  return out;
}

/** Issues for the queue filter, from the label alone. */
export function issuesOf(label) {
  const out = new Set();
  const pockets = label.pockets || [];
  if (!pockets.length && label.status !== 'new') out.add('noframes');
  if (String(label.note || '').trim() || pockets.some(p => String(p.note || '').trim())) out.add('note');
  for (const p of pockets) {
    if (p.kind !== 'card') out.add(p.kind);
    // An imported guess (the hand labels' certain: false) waits for the owner; editing the pocket in the studio clears it.
    if (p.certain === false) out.add('uncertain');
    if (p.kind === 'card' && !p.id) out.add('noid');
    for (const f of ['glare', 'angle', 'sleeve']) if (p[f]) out.add(f);
    const top = p.auto?.top?.[0];
    if (top && top[1] > UNSURE) out.add('unsure');
    if (p.kind === 'card' && (p.auto ? p.auto.det === false : p.src === 'human')) out.add('missed');
    // After review: the phone's answer differs from the truth (a recognition error) — the most useful pages for the bench.
    if (label.status === 'reviewed' && top && (p.kind !== 'card' || (p.id && p.id !== top[0])) && p.auto?.det !== false) out.add('wrong');
  }
  return [...out].sort();
}

function summary(label) {
  const cards = (label.pockets || []).filter(p => p.kind === 'card').length;
  return { status: label.status, issues: issuesOf(label).join(','), pockets: String((label.pockets || []).length),
    cards: String(cards), file: label.file.slice(0, 200), rev: String(label.rev || 0), saved: label.saved_at || '',
    auto: label.auto ? '1' : '' };
}

// ---------- Storage ----------

const labelKey = id => `labels/${id}.json`;

async function writeLabel(env, id, label, etag) {
  const body = JSON.stringify(label);
  const options = { httpMetadata: { contentType: 'application/json' }, customMetadata: summary(label) };
  if (etag) options.onlyIf = { etagMatches: etag };
  const saved = await env.LABELS.put(labelKey(id), body, options);
  if (!saved) return null;
  // History is written after the current label: a lost race above never leaves a version that was not current.
  await env.LABELS.put(`history/${id}/${String(label.rev).padStart(6, '0')}-${Date.parse(label.saved_at)}.json`, body,
    { httpMetadata: { contentType: 'application/json' } });
  return saved;
}

const hex = buf => [...new Uint8Array(buf)].map(v => v.toString(16).padStart(2, '0')).join('');

async function putPhoto(request, env, url) {
  const raw = await readLimited(request, PHOTO_MAX);
  if (!raw) return json({ error: 'too-large' }, 413);
  const clean = stripMetadata(raw);
  if (!clean) return json({ error: 'type' }, 415);
  const id = hex(await crypto.subtle.digest('SHA-256', clean.bytes)).slice(0, 20);
  const name = text(url.searchParams.get('name') || '', 200).replace(/[\\/]/g, '_') || id;
  const existed = !!(await env.LABELS.head(`photos/${id}`));
  if (!existed) {
    await env.LABELS.put(`photos/${id}`, clean.bytes, { httpMetadata: { contentType: clean.type }, customMetadata: { name } });
  }
  let label = null;
  if (!(await env.LABELS.head(labelKey(id)))) {
    label = { v: 1, id, file: name, status: 'new', sideways: false, note: '', pockets: [], rev: 1, saved_at: new Date().toISOString() };
    await writeLabel(env, id, label);
  }
  return json({ ok: true, id, existed, bytes: clean.bytes.length, stripped: raw.length - clean.bytes.length });
}

async function putThumb(request, env, id) {
  if (!(await env.LABELS.head(`photos/${id}`))) return json({ error: 'missing' }, 404);
  const raw = await readLimited(request, THUMB_MAX);
  if (!raw) return json({ error: 'too-large' }, 413);
  const clean = stripJpeg(raw);
  if (!clean) return json({ error: 'type' }, 415);
  await env.LABELS.put(`thumbs/${id}`, clean, { httpMetadata: { contentType: 'image/jpeg' } });
  return json({ ok: true });
}

async function getObject(env, key, type) {
  const obj = await env.LABELS.get(key);
  if (!obj) return json({ error: 'missing' }, 404);
  return new Response(obj.body, { headers: {
    'content-type': obj.httpMetadata?.contentType || type, 'cache-control': 'private, max-age=31536000, immutable',
    'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer' } });
}

async function getLabel(env, id) {
  const obj = await env.LABELS.get(labelKey(id));
  if (!obj) return json({ error: 'missing' }, 404);
  return json({ ok: true, etag: obj.etag, label: await obj.json() });
}

async function putLabel(request, env, id) {
  const etag = request.headers.get('if-match') || '';
  if (!etag) return json({ error: 'if-match' }, 428);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'bad-request' }, 400);
  const raw = await readLimited(request, LABEL_MAX);
  if (!raw) return json({ error: 'too-large' }, 413);
  const current = await env.LABELS.get(labelKey(id));
  if (!current) return json({ error: 'missing' }, 404);
  const before = await current.json();
  if (current.etag !== etag) return json({ error: 'conflict', etag: current.etag, label: before }, 409);
  let label;
  try { label = cleanLabel(JSON.parse(new TextDecoder().decode(raw)), id); } catch { return json({ error: 'bad-label' }, 400); }
  label.rev = (Number(before.rev) || 0) + 1;
  label.saved_at = new Date().toISOString();
  if (label.status === 'reviewed' && before.status !== 'reviewed') label.reviewed_at = label.saved_at;
  const saved = await writeLabel(env, id, label, etag);
  if (!saved) {
    const now = await env.LABELS.get(labelKey(id));
    return json({ error: 'conflict', etag: now?.etag, label: now ? await now.json() : null }, 409);
  }
  return json({ ok: true, etag: saved.etag, label, issues: issuesOf(label) });
}

async function list(env, url) {
  const listed = await env.LABELS.list({ prefix: 'labels/', cursor: url.searchParams.get('cursor') || undefined,
    limit: 1000, include: ['customMetadata'] });
  const items = listed.objects.map(o => {
    const m = o.customMetadata || {};
    return { id: o.key.slice(7, -5), file: m.file || '', status: m.status || 'new', issues: m.issues ? m.issues.split(',') : [],
      pockets: Number(m.pockets) || 0, cards: Number(m.cards) || 0, rev: Number(m.rev) || 0, saved: m.saved || '', auto: m.auto === '1' };
  });
  return json({ ok: true, items, cursor: listed.truncated ? listed.cursor : null });
}

async function history(env, id) {
  const listed = await env.LABELS.list({ prefix: `history/${id}/`, limit: 1000 });
  return json({ ok: true, versions: listed.objects.map(o => ({ version: o.key.split('/').pop().slice(0, -5), size: o.size })).reverse() });
}

// ---------- Access ----------

// LABELS_OWNERS: Google account ids (the OpenID "sub", digits) and/or email addresses, comma or space separated.
// An email matches the account's email from the sign-in, which worker/google-auth.js accepts only when Google marks it
// verified (email_verified: true); compared case-insensitively.
function owners(env) {
  const all = String(env.LABELS_OWNERS || '').split(/[\s,]+/).filter(Boolean);
  return { ids: all.filter(v => /^\d{1,40}$/.test(v)), emails: all.filter(v => /^[^@\s]+@[^@\s]+$/.test(v)).map(v => v.toLowerCase()) };
}

/** Who is calling: { via: 'token' } for the CLI, { via: 'google', email } for the owner's browser, otherwise null. */
export async function labelsOwner(request, env) {
  const auth = request.headers.get('authorization') || '';
  if (auth) {
    const token = String(env.LABELS_TOKEN || '');
    return auth.startsWith('Bearer ') && token.length >= 32 && await sameSecret(auth.slice(7), token) ? { via: 'token' } : null;
  }
  const { ids, emails } = owners(env);
  if (!ids.length && !emails.length) return null;
  // With ids only, another account is refused before any Durable Object call; an email entry needs the account's
  // email, which only its Durable Object knows.
  const account = await signedInAccount(request, env, sub => ids.includes(sub) || emails.length > 0);
  if (!account) return null;
  const ok = ids.includes(account.sub) || (!!account.email && emails.includes(String(account.email).toLowerCase()));
  return ok ? { via: 'google', email: account.email } : null;
}

export async function labelsRoute(request, env, url) {
  if (!env.LABELS) return json({ error: 'missing' }, 404);
  const who = await labelsOwner(request, env);
  if (!who) return json({ error: 'signin' }, 401);
  const write = request.method === 'PUT';
  if (!write && request.method !== 'GET') return json({ error: 'method' }, 405);
  // A browser write must come from this site (the session cookie is SameSite=Lax; this closes the rest).
  if (write && who.via === 'google' && request.headers.get('origin') !== url.origin) return json({ error: 'origin' }, 403);
  const parts = url.pathname.slice('/api/labels/'.length).split('/');
  const [what, id, version] = parts;
  if (id !== undefined && !ID.test(id)) return json({ error: 'missing' }, 404);
  if (what === 'me' && parts.length === 1 && !write) return json({ ok: true, via: who.via, email: who.email || '' });
  if (what === 'list' && parts.length === 1 && !write) return list(env, url);
  if (what === 'photo' && parts.length === 1 && write) return putPhoto(request, env, url);
  if (parts.length === 2 && what === 'photo' && !write) return getObject(env, `photos/${id}`, 'image/jpeg');
  if (parts.length === 2 && what === 'thumb') return write ? putThumb(request, env, id) : getObject(env, `thumbs/${id}`, 'image/jpeg');
  if (parts.length === 2 && what === 'label') return write ? putLabel(request, env, id) : getLabel(env, id);
  if (parts.length === 2 && what === 'history' && !write) return history(env, id);
  if (parts.length === 3 && what === 'history' && !write && VERSION.test(version)) {
    const obj = await env.LABELS.get(`history/${id}/${version}.json`);
    return obj ? json({ ok: true, label: await obj.json() }) : json({ error: 'missing' }, 404);
  }
  return json({ error: 'unknown' }, 404);
}
