// "Recently added" statistics: addition sessions computed from the activity log and Cards.added_at.
// Nothing new is stored: the log already keeps the time and the quantity before and after every change, on every
// device and offline. An import from a file is not a purchase: its copies count as owned before and form no session.
// A pure module without the DOM and storage; tests in Node import it.

import { isImportGroup, isUndoGroup } from './import.js';

/** A longer pause between collection changes starts a new session. */
export const SESSION_GAP_MS = 4 * 60 * 60 * 1000;

const count = value => Math.max(0, Number(value) || 0);

/**
 * Quantity changes in time order: [{ at, uid, card, from, to, file }], file — made by a file import or its undo. at = 0 — copies without a known date ("earlier").
 * The log is the source. Copies older than the log (its first entry for the row already has a quantity, or there
 * are no entries at all) are dated by the row's added_at.
 */
function quantityChanges(activity, cards) {
  const rows = new Map(cards.map(row => [row.uid, row]));
  const last = new Map(), changes = [];
  const older = (uid, card, qty, before = Infinity) => {
    const added = Number(rows.get(uid)?.added_at) || 0;
    if (qty) changes.push({ at: added > 0 && added < before ? added : 0, uid, card, from: 0, to: qty });
  };
  // Only the user's own edits: a "sync" entry repeats changes already logged by the device that made them.
  const events = activity.filter(event => event.category === 'collection' && Array.isArray(event.details?.changes))
    .sort((a, b) => a.occurred_at - b.occurred_at);
  for (const event of events) {
    const at = Number(event.occurred_at) || 0, file = isImportGroup(event.group_id) || isUndoGroup(event.group_id);
    for (const change of event.details.changes) {
      if (!change.after) continue;
      const to = count(change.after.qty);
      // An edit in the spreadsheet without a "before" has an unknown previous quantity: it is not an addition.
      const from = change.before ? count(change.before.qty)
        : event.action === 'sheet' ? last.get(change.uid) ?? to : 0;
      const card = { card_id: change.card_id, name: change.name, set_id: change.set_id, number: change.number,
        variant: change.after.variant || 'normal' };
      if (!last.has(change.uid)) older(change.uid, card, from, at);
      last.set(change.uid, to);
      if (from !== to) changes.push({ at, uid: change.uid, card, from, to, file });
    }
  }
  for (const row of cards) {
    if (!last.has(row.uid)) older(row.uid, { card_id: row.card_id, name: row.name, set_id: row.set_id,
      number: String(row.number), variant: row.variant || 'normal' }, count(row.qty));
  }
  return changes.sort((a, b) => a.at - b.at);
}

/** What a session added: for each card — by how many copies it grew, so a mis-tap or a variant fix is not an addition. */
function summarize(session) {
  const items = [];
  for (const { before, uids } of session.cards.values()) {
    let grown = [...uids.values()].reduce((sum, item) => sum + item.delta, 0);
    let fresh = before === 0;
    for (const { uid, card, delta } of uids.values()) {
      const qty = Math.min(delta, grown);
      if (qty <= 0) continue;
      items.push({ uid, ...card, qty, fresh: fresh ? 1 : 0, extra: qty - (fresh ? 1 : 0) });
      grown -= qty;
      fresh = false;
    }
  }
  const sum = key => items.reduce((total, item) => total + item[key], 0);
  return { start: session.start, end: session.end, copies: sum('qty'), fresh: sum('fresh'), extra: sum('extra'), items };
}

/**
 * { sessions, undated, imported }: sessions newest first — { start, end, copies, fresh, extra, items }; undated — copies without a date,
 * imported — copies that came from files.
 * fresh — cards (card_id) with no copies in the collection right before the session, extra — all other added copies;
 * items — [{ uid, card_id, name, set_id, number, variant, qty, fresh, extra }], qty = fresh + extra.
 */
export function additionSessions(activity, cards, gap = SESSION_GAP_MS) {
  const sessions = [], quantities = new Map(), owned = new Map();
  let undated = 0, imported = 0, current = null;
  const setQuantity = (uid, id, qty) => {
    owned.set(id, (owned.get(id) || 0) + qty - (quantities.get(uid) || 0));
    quantities.set(uid, qty);
  };
  for (const { at, uid, card, from, to, file } of quantityChanges(activity, cards)) {
    const id = card.card_id;
    setQuantity(uid, id, from);
    if (file) imported += to - from;
    else if (!at) undated += to - from;
    else {
      if (!current || at - current.end > gap) sessions.push(current = { start: at, end: at, cards: new Map() });
      current.end = at;
      if (!current.cards.has(id)) current.cards.set(id, { before: owned.get(id), uids: new Map() });
      const { uids } = current.cards.get(id);
      uids.set(uid, { uid, card, delta: (uids.get(uid)?.delta || 0) + to - from });
    }
    setQuantity(uid, id, to);
  }
  return { sessions: sessions.map(summarize).filter(session => session.copies > 0).reverse(), undated, imported: Math.max(0, imported) };
}
