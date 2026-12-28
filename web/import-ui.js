// The "Import from CSV" screens: choose a file → see the total → add. Everything runs on the device and works offline;
// the logic is in web/import.js. Text from the file goes into the page only through esc().
import { S, changeCards, esc, search, setLabel } from './core.js';
import { t } from './i18n.js';
import { finishLabel } from './finishes.js';
import { APP_NAMES, FIELDS, MAX_BYTES, catalogIndex, decodeText, detectFormat, finishKeys, groupPicks, guessMapping, importGroup,
  importedRows, lastImport, matchRows, parseCsv, planImport, planTotals, readRows, undoGroup, undoneRows } from './import.js';

const $ = selector => document.querySelector(selector);
const PAGE = 50;
let app = null, run = null;
/** { openDlg, closeDlg, toast, onChange } from the app. */
export function initImport(options) { app = options; }

/** back — the previous screen: its button has the id that Escape and system Back already understand. */
function screen(body, { title = t('import.title'), back = null } = {}) {
  app.openDlg(`<div class="settings import"><div class="settings-bar">${back ? `<button id="sBack" aria-label="${esc(t('binder.prev'))}">‹</button>` : ''}
    <h3>${esc(title)}</h3><button id="impClose" aria-label="${esc(t('common.close'))}">×</button></div>${body}</div>`);
  $('#impClose').onclick = app.closeDlg;
  if (back) $('#sBack').onclick = back;
  $(back ? '#sBack' : '#impClose').focus();
  $('#dlg').scrollTop = 0;
}

// ---------- Choosing a file ----------

export function openImport() {
  run = null;
  const last = lastImport(S.activity, S.cards);
  screen(`<div class="settings-detail">
      <p>${esc(t('import.apps', { apps: APP_NAMES.join(', ') }))}</p>
      <input type="file" id="impFile" accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values,application/vnd.ms-excel" hidden>
      <button class="btn primary" id="impPick" ${S.catalog.length ? '' : 'disabled'}>${t('import.choose')}</button>
      <div id="impError" class="notice" role="alert" ${S.catalog.length ? 'hidden' : ''}>${t('import.noCatalog')}</div>
      ${last ? `<button class="btn" id="impUndo">${t('import.undoLast')}</button>` : ''}
    </div>`);
  $('#impPick').onclick = () => $('#impFile').click();
  $('#impFile').onchange = e => { const [file] = e.target.files; e.target.value = ''; if (file) readFile(file); };
  if (last) $('#impUndo').onclick = e => undo(last, e.target);
}

const ERRORS = { zip: 'import.err.zip', binary: 'import.err.binary', rows: 'import.err.size', size: 'import.err.size', empty: 'import.err.empty',
  wishlist: 'import.err.wishlist', incoming: 'import.err.incoming' };

async function readFile(file) {
  const error = $('#impError'), button = $('#impPick');
  error.hidden = true; button.disabled = true; button.textContent = t('import.reading');
  try {
    if (file.size > MAX_BYTES) throw Error('size');
    const table = parseCsv(decodeText(new Uint8Array(await file.arrayBuffer())));
    if (!button.isConnected) return;
    if (table.length < 2) throw Error('empty');
    const { format, columns } = detectFormat(table[0].cells);
    if (format) match(format.name, readRows(table, { format, columns }));
    else mapping(table);
  } catch (e) {
    if (!error.isConnected) return;
    error.textContent = t(ERRORS[e.message] || 'import.err.binary'); error.hidden = false;
    button.disabled = false; button.textContent = t('import.choose');
  }
}

// ---------- An unknown layout: the user says which column is which ----------

function mapping(table) {
  const header = table[0].cells, sample = table[1].cells, guess = guessMapping(header);
  screen(`<form class="settings-detail import-map" id="impMap">
    ${Object.keys(FIELDS).map(field => `<label>${t('import.f.' + field)}<select name="${field}"><option value="-1">${t('import.map.none')}</option>
      ${header.map((cell, i) => `<option value="${i}" ${guess[field] === i ? 'selected' : ''}>${esc(`${cell.trim() || i + 1}${sample[i]?.trim() ? ' — ' + sample[i].trim().slice(0, 40) : ''}`)}</option>`).join('')}</select></label>`).join('')}
    <div class="notice" id="impNeed" role="alert" hidden>${t('import.map.need')}</div>
    <button class="btn primary">${t('import.map.go')}</button></form>`, { title: t('import.map.title'), back: openImport });
  $('#impMap').onsubmit = e => {
    e.preventDefault();
    const chosen = Object.fromEntries([...new FormData(e.target)].map(([field, i]) => [field, Number(i)]));
    const at = { ...guess, ...chosen };
    if ((at.name < 0 && at.number < 0) || (at.set < 0 && at.code < 0)) { $('#impNeed').hidden = false; return; }
    match('CSV', readRows(table, { mapping: at }));
  };
}

// ---------- The total ----------

function match(name, rows) {
  run = { name, items: matchRows(rows, catalogIndex()), shown: PAGE };
  preview();
}

// Other games and sealed products are only counted: there is nothing to decide about them.
const isOther = item => item.reason === 'game' || item.reason === 'sealed';
const cardText = o => `${o.card.name} · ${setLabel(o.card)} · ${finishLabel(o.variant, true)}`;

function preview() {
  run.groups = groupPicks(run.items.flatMap(item => item.card ? [item] : item.pick ? [{ row: item.row, ...item.pick }] : []));
  const sum = planTotals(planImport(run.groups, S.cards), S.cards);
  const picked = run.items.filter(item => item.pick), out = run.items.filter(item => !item.card && !item.pick);
  const others = out.filter(isOther).length;
  // Rows the user can still find a card for come first.
  const rows = [...out.filter(item => !item.final), ...out.filter(item => item.final && !isOther(item))];
  const line = [['import.fresh', sum.fresh], ['import.extra', sum.extra], ['import.out', out.length]].filter(x => x[1]).map(([key, n]) => t(key, { n })).join(', ');
  const total = sum.copies ? '+' + t('home.cards', { n: sum.copies }) : t(sum.have ? 'import.same' : 'import.nothing');
  const button = (item, text, on = '') => `<button type="button" class="import-row ${on}" data-row="${run.items.indexOf(item)}">${text}<span aria-hidden="true">›</span></button>`;
  const what = item => `<b>${esc(item.row.label.name || item.row.label.number || '—')}</b> <span class="muted small">${t('import.why.' + item.reason)}</span>`;
  screen(`<div class="settings-detail"><p class="muted">${esc(run.name)}</p>
      <div class="added-total">${total}</div>${line ? `<p id="impLine">${line}</p>` : ''}</div>
    ${sum.copies ? `<div class="import-go"><button class="btn primary" id="impAdd">${t('import.add', { n: sum.copies })}</button></div>` : ''}
    ${picked.length ? `<div class="settings-detail import-rows">${picked.map(item => button(item, `<span>✓ ${esc(cardText(item.pick))}</span>`, 'on')).join('')}</div>` : ''}
    ${out.length ? `<h4>${t('import.outTitle')}</h4><div class="settings-detail import-rows" id="impOut">
      ${rows.slice(0, run.shown).map(item => item.final ? `<div class="import-row"><span>${what(item)}</span></div>` : button(item, `<span>${what(item)}</span>`)).join('')}
      ${rows.length > run.shown ? `<button class="btn" id="impMore">${t('log.more')}</button>` : ''}
      ${others ? `<div class="import-row muted">${t('import.others', { n: others })}</div>` : ''}</div>` : ''}`);
  if (sum.copies) $('#impAdd').onclick = add;
  if ($('#impMore')) $('#impMore').onclick = () => { run.shown += PAGE * 4; again(); };
  document.querySelectorAll('.import [data-row]').forEach(el => el.onclick = () => { run.top = $('#dlg').scrollTop; choose(run.items[el.dataset.row]); });
}

/** Back to the total at the place the user left. */
function again(top = $('#dlg').scrollTop) { preview(); $('#dlg').scrollTop = top; }

// ---------- Choosing a card for a row ----------

function choose(item) {
  const { label } = item.row, back = () => again(run.top);
  screen(`<div class="settings-detail"><p class="muted">${esc([label.set, label.number, label.finish, label.grade].filter(Boolean).join(' · '))}</p>
      ${item.pick ? `<button class="btn" id="impSkip">${t('import.skip')}</button>` : ''}
      <input type="search" id="impFind" maxlength="80" autocomplete="off" placeholder="${esc(t('import.findHint'))}" aria-label="${esc(t('import.findHint'))}">
      <div class="import-rows" id="impFound"></div></div>`, { title: label.name || label.number || t('import.title'), back });
  const show = options => {
    $('#impFound').innerHTML = options.map((o, i) => `<button type="button" class="import-row" data-option="${i}"><span>${esc(cardText(o))}</span></button>`).join('');
    $('#impFound').onclick = e => {
      const el = e.target.closest('[data-option]');
      if (el) { item.pick = options[el.dataset.option]; back(); }
    };
  };
  show(item.options);
  // The ordinary offline search; every finish of a found card is its own option.
  $('#impFind').oninput = e => show(!e.target.value.trim() ? item.options
    : search(e.target.value, 20).slice(0, 20).flatMap(card => finishKeys(card).map(variant => ({ card, variant }))));
  if (item.pick) $('#impSkip').onclick = () => { item.pick = null; back(); };
}

// ---------- Writing and undo ----------

async function add() {
  const button = $('#impAdd'), { groups } = run, group = importGroup(crypto.randomUUID());
  button.disabled = true;
  try {
    // The plan is computed again from the rows in the database: another tab may have changed them since the preview.
    await changeCards((cards, binders) => importedRows(groups, cards, binders), { action: 'batch', group });
  } catch (error) { button.disabled = false; return app.toast(error.message || String(error)); }
  run = null;
  app.onChange();
  const changes = S.activity.filter(event => event.group_id === group).flatMap(event => event.details.changes);
  const copies = changes.reduce((n, c) => n + c.after.qty - (c.before?.qty || 0), 0);
  screen(`<div class="settings-detail"><div class="added-total" role="status">${copies ? t('import.done', { n: copies }) : t('import.same')}</div>
    ${copies ? `<button class="btn" id="impUndo">${t('import.undo')}</button>` : ''}</div>`);
  if (copies) $('#impUndo').onclick = e => undo(group, e.target);
}

async function undo(group, button) {
  button.disabled = true;
  try {
    await changeCards(cards => undoneRows(group, S.activity, cards), { action: 'edit', group: undoGroup(group) });
    app.onChange();
    app.closeDlg();
    app.toast(t('import.undone'));
  } catch (error) { button.disabled = false; app.toast(error.message || String(error)); }
}
