// The "Import from CSV" screen: choose a file → preview → add → undo. Everything runs on the device and works offline;
// the logic is in web/import.js. Text from the file goes into the page only through esc().
import { S, changeCards, esc, getMeta, search, setLabel } from './core.js';
import { t, fmtDate } from './i18n.js';
import { finishLabel } from './finishes.js';
import { APP_NAMES, FIELDS, FORMATS, MAX_BYTES, catalogIndex, decodeText, detectFormat, fingerprint, finishKeys, groupPicks, guessMapping,
  importGroup, importHistory, importedRows, matchRows, parseCsv, planImport, planTotals, readRows, undoGroup, undoneRows } from './import.js';

const $ = selector => document.querySelector(selector);
const PAGE = 30;
let app = null, run = null;
/** { openDlg, closeDlg, toast, currencies, onChange } from the app. */
export function initImport(options) { app = options; }

const frame = body => app.openDlg(`<div class="settings import"><div class="settings-bar"><h3>${t('import.title')}</h3>
  <button id="impClose" aria-label="${esc(t('common.close'))}" autofocus>×</button></div>${body}</div>`);
function screen(body) {
  frame(body);
  $('#impClose').onclick = app.closeDlg;
  $('#dlg').scrollTop = 0;
}

// ---------- Choosing a file ----------

export function openImport() {
  run = null;
  const last = importHistory(S.activity).find(item => !item.undone && undoneRows(item.group, S.activity, S.cards).length);
  screen(`<div class="settings-detail">
      <p>${t('import.hint')}</p>
      <p class="muted small">${esc(t('import.apps', { apps: APP_NAMES.join(', ') }))} ${t('import.other')}</p>
      <input type="file" id="impFile" accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values,application/vnd.ms-excel" hidden>
      <button class="btn primary" id="impPick" ${S.catalog.length ? '' : 'disabled'}>${t('import.choose')}</button>
      <div id="impError" class="notice" role="alert" ${S.catalog.length ? 'hidden' : ''}>${t('import.noCatalog')}</div>
    </div>
    ${last ? `<div class="settings-detail"><p>${esc(lastText(last))}</p>
      <button class="btn" id="impUndo">${t('import.undo')}</button></div>` : ''}`);
  $('#impPick').onclick = () => $('#impFile').click();
  $('#impFile').onchange = e => { const [file] = e.target.files; e.target.value = ''; if (file) readFile(file); };
  if (last) $('#impUndo').onclick = e => undo(last.group, e.target);
}

const appName = id => FORMATS.find(format => format.id === id)?.name || 'CSV';
const lastText = item => `${t('import.last', { app: appName(item.format), date: fmtDate(item.at, { day: 'numeric', month: 'short', year: 'numeric' }) })} +${t('home.cards', { n: item.copies })}`;

const ERRORS = { zip: 'import.err.zip', binary: 'import.err.binary', rows: 'import.err.size', size: 'import.err.size', empty: 'import.err.empty',
  wishlist: 'import.err.wishlist', incoming: 'import.err.incoming' };

async function readFile(file) {
  const error = $('#impError'), button = $('#impPick');
  error.hidden = true; button.disabled = true; button.textContent = t('import.reading');
  try {
    if (file.size > MAX_BYTES) throw Error('size');
    const table = parseCsv(decodeText(new Uint8Array(await file.arrayBuffer())));
    if (table.length < 2) throw Error('empty');
    const { format, columns } = detectFormat(table[0].cells);
    run = { file: file.name, table, format, columns, mode: 'missing', currency: '', index: catalogIndex(), fx: await getMeta('fx', null) };
    if (format) preview(readRows(table, { format, columns }));
    else mapping();
  } catch (e) {
    if (!error.isConnected) return;
    error.textContent = t(ERRORS[e.message] || 'import.err.binary'); error.hidden = false;
    button.disabled = false; button.textContent = t('import.choose');
  }
}

// ---------- An unknown layout: the user says which column is which ----------

function mapping() {
  const header = run.table[0].cells, sample = run.table[1].cells, guess = run.mapping || guessMapping(header);
  screen(`<form class="settings-detail import-map" id="impMap"><h4>${t('import.map.title')}</h4>
    <p class="muted small import-file">${esc(run.file)}</p><p class="muted small">${t('import.map.hint')}</p>
    ${Object.keys(FIELDS).map(field => `<label>${t('import.f.' + field)}<select name="${field}"><option value="-1">${t('import.map.none')}</option>
      ${header.map((cell, i) => `<option value="${i}" ${guess[field] === i ? 'selected' : ''}>${esc(`${cell.trim() || i + 1}${sample[i]?.trim() ? ' — ' + sample[i].trim().slice(0, 40) : ''}`)}</option>`).join('')}</select></label>`).join('')}
    <div class="notice" id="impNeed" role="alert" hidden>${t('import.map.need')}</div>
    <button class="btn primary">${t('import.map.go')}</button></form>`);
  $('#impMap').onsubmit = e => {
    e.preventDefault();
    const at = Object.fromEntries([...new FormData(e.target)].map(([field, i]) => [field, Number(i)]));
    if ((at.name < 0 && at.number < 0) || (at.set < 0 && at.code < 0)) { $('#impNeed').hidden = false; return; }
    run.format = null; run.mapping = at;
    preview(readRows(run.table, { mapping: at }));
  };
}

// ---------- Preview ----------

function preview(rows) {
  run.items = matchRows(rows, run.index);
  run.shown = {};
  const costs = run.format?.id !== 'poke' && rows.some(row => row.cost);
  const rate = code => code === 'EUR' ? 1 : Number(run.fx?.rates?.[code]) || 0;
  run.rate = () => run.format?.id === 'poke' ? 1 : run.currency && rate(run.currency) ? 1 / rate(run.currency) : 0;
  screen(`<div class="settings-detail"><p class="muted small import-file">${esc(run.file)} · ${esc(run.format?.name || 'CSV')}</p>
      <div id="impTotals" aria-live="polite"></div>
      <div id="impRepeat" class="notice" hidden></div>
      <fieldset class="import-mode" id="impMode" hidden><legend>${t('import.mode.title')}</legend>
        ${['missing', 'all'].map(mode => `<label><input type="radio" name="impMode" value="${mode}" ${run.mode === mode ? 'checked' : ''}>
          <span>${t('import.mode.' + mode)}<small>${t(`import.mode.${mode}Hint`)}</small></span></label>`).join('')}</fieldset>
      ${costs ? `<label>${t('import.prices')}<select id="impCurrency"><option value="">${t('import.pricesSkip')}</option>
        ${app.currencies.filter(rate).map(code => `<option>${code}</option>`).join('')}</select></label>` : ''}
      <p class="muted small">${t('import.keep')}</p>
      <button class="btn" id="impRemap">${t('import.map.self')}</button></div>
    <div id="impCheck"></div><div id="impList"></div>
    <div class="import-go"><button class="btn primary" id="impAdd"></button></div>`);
  document.querySelectorAll('[name=impMode]').forEach(input => input.onchange = () => { run.mode = input.value; totals(); });
  if (costs) $('#impCurrency').onchange = e => { run.currency = e.target.value; };
  $('#impRemap').onclick = mapping;
  $('#impAdd').onclick = add;
  $('#impCheck').onclick = checkClick;
  $('#impCheck').onchange = checkChange;
  $('#impCheck').oninput = findCard;
  $('#impList').onclick = e => { if (e.target.closest('[data-more]')) { run.shown.list = (run.shown.list || PAGE) + PAGE * 3; list(); } };
  checks(); totals();
}

/** Everything that depends on the choices: numbers, the button, the list of cards to add. */
function totals() {
  const picks = run.items.flatMap(item => item.card ? [item] : item.pick ? [{ row: item.row, ...item.pick }] : []);
  run.groups = groupPicks(picks);
  run.plan = planImport(run.groups, S.cards, run.mode);
  const sum = planTotals(run.plan, S.cards), left = run.items.filter(item => !item.card && !item.pick).length;
  const stat = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  $('#impTotals').innerHTML = `<div class="added-summary"><div class="added-total">+${t('home.cards', { n: sum.copies })}</div>
    <dl>${stat(t('import.fresh'), sum.fresh)}${stat(t('added.extra'), sum.extra)}${stat(t('import.have'), sum.have)}${stat(t('import.check'), left)}</dl></div>`;
  $('#impMode').hidden = !sum.overlap;
  const same = importHistory(S.activity).find(item => !item.undone && item.hash === fingerprint(run.groups));
  $('#impRepeat').hidden = !same;
  if (same) $('#impRepeat').textContent = t('import.repeat', { date: fmtDate(same.at, { day: 'numeric', month: 'short', year: 'numeric' }) });
  $('#impAdd').textContent = sum.copies ? t('import.add', { n: sum.copies }) : t('import.nothing');
  $('#impAdd').disabled = !sum.copies;
  list();
}

function list() {
  const cards = run.plan.filter(g => g.add), shown = run.shown.list || PAGE;
  $('#impList').innerHTML = !cards.length ? '' : `<div class="settings-detail"><h4>${t('import.willAdd')}</h4><div>${cards.slice(0, shown).map(g =>
    `<div class="import-list"><span><b>${esc(g.card.name)}</b> <span class="muted small">${esc(`${setLabel(g.card)} · ${finishLabel(g.variant, true)} · ${g.condition}`)}</span></span>
      <span class="num">${g.add}×</span></div>`).join('')}</div>
    ${cards.length > shown ? `<button class="btn" data-more>${t('log.more')}</button>` : ''}</div>`;
}

// ---------- Rows the user has to look at ----------

const REASONS = ['finish', 'nofinish', 'print', 'graded', 'list', 'several', 'name', 'number', 'nonumber', 'set', 'language', 'sealed', 'game', 'wanted', 'zero', 'qty'];
const optionLabel = o => `${o.card.name} · ${setLabel(o.card)} · ${finishLabel(o.variant, true)}`;

function rowHtml(item, i) {
  const { label, qty, line } = item.row;
  const what = [label.set, label.number, label.finish, label.grade && !/^ungraded$/i.test(label.grade) ? label.grade : '', Number.isFinite(qty) && qty !== 1 ? qty + '×' : '',
    t('import.line', { n: line })].filter(Boolean).join(' · ');
  const value = item.pick ? item.options.indexOf(item.pick) : -1;
  return `<div class="import-row ${item.pick ? 'on' : ''}" data-row="${i}"><div><b>${esc(label.name || '—')}</b> <span class="muted small">${esc(what)}</span></div>
    ${item.final ? '' : `<select aria-label="${esc(t('import.card', { name: label.name || line }))}"><option value="-1">${t('import.skip')}</option>
      ${item.options.map((o, n) => `<option value="${n}" ${n === value ? 'selected' : ''}>${esc(optionLabel(o))}</option>`).join('')}
      <option value="find">${t('import.find')}</option></select>`}</div>`;
}

function checks() {
  const groups = new Map(REASONS.map(reason => [reason, []]));
  run.items.forEach((item, i) => { if (!item.card) groups.get(item.reason).push(i); });
  const some = [...groups].filter(([, rows]) => rows.length);
  $('#impCheck').innerHTML = !some.length ? '' : `<h4>${t('import.checkTitle')}</h4><p class="muted small" style="margin:4px 0 10px">${t('import.checkHint')}</p>${some.map(([reason, rows]) => {
    const shown = run.shown[reason] || PAGE, easy = rows.filter(i => run.items[i].suggest), all = easy.length && easy.every(i => run.items[i].pick);
    return `<section class="settings-detail" data-reason="${reason}"><h4>${t('import.why.' + reason)} · ${rows.length}</h4>
      ${easy.length ? `<button class="btn" data-all="${reason}">${all ? t('import.skipAll') : t('import.acceptAll', { n: easy.length })}</button>` : ''}
      <div>${rows.slice(0, shown).map(i => rowHtml(run.items[i], i)).join('')}</div>
      ${rows.length > shown ? `<button class="btn" data-more="${reason}">${t('log.more')}</button>` : ''}</section>`;
  }).join('')}`;
}

function checkClick(e) {
  const { all, more } = e.target.closest('button')?.dataset || {};
  if (more) { run.shown[more] = (run.shown[more] || PAGE) + PAGE * 3; checks(); }
  if (all) {
    const easy = run.items.filter(item => item.reason === all && item.suggest), off = easy.every(item => item.pick);
    // A choice made by hand stays.
    easy.forEach(item => { item.pick = off ? null : item.pick || item.options[0]; });
    checks(); totals();
    $(`[data-all="${all}"]`)?.focus();
  }
}

const itemOf = el => { const row = el.closest('[data-row]'); return { row, i: Number(row.dataset.row), item: run.items[row.dataset.row] }; };

function checkChange(e) {
  if (e.target.tagName !== 'SELECT') return;
  const { row, i, item } = itemOf(e.target);
  if (e.target.value === 'find') {
    item.pick = null;
    row.classList.remove('on');
    row.querySelector('input')?.remove();
    e.target.insertAdjacentHTML('beforebegin', `<input type="search" maxlength="80" placeholder="${esc(t('import.findHint'))}" aria-label="${esc(t('import.findHint'))}">`);
    row.querySelector('input').focus();
  } else {
    item.pick = item.options[e.target.value] || null;
    row.outerHTML = rowHtml(item, i);
    $(`[data-row="${i}"] select`).focus();
  }
  totals();
}

/** "Another card…": the ordinary offline search; every finish of a found card is its own option. */
function findCard(e) {
  if (e.target.tagName !== 'INPUT') return;
  const { row, item } = itemOf(e.target);
  const found = search(e.target.value, 20);
  item.suggest = false; // search results are the user's choice, "Add as suggested" must not take the first one
  item.options = found.slice(0, 20).flatMap(card => finishKeys(card).map(variant => ({ card, variant })));
  row.querySelector('select').innerHTML = `<option value="-1">${t(found.length ? 'import.pickFound' : 'import.skip')}</option>
    ${item.options.map((o, n) => `<option value="${n}">${esc(optionLabel(o))}</option>`).join('')}<option value="find">${t('import.find')}</option>`;
}

// ---------- Writing and undo ----------

async function add() {
  const button = $('#impAdd');
  button.disabled = true;
  const { groups, mode, format } = run, rate = run.rate(), before = S.activity.length;
  const group = importGroup(format?.id || 'other', fingerprint(groups), crypto.randomUUID());
  try {
    // The plan is computed again from the rows in the database: another tab may have changed them since the preview.
    await changeCards((cards, binders) => importedRows(groups, mode, cards, binders, rate), { action: 'batch', group });
  } catch (error) { button.disabled = false; return app.toast(error.message || String(error)); }
  run = null;
  app.onChange();
  const copies = S.activity.length > before ? importHistory(S.activity).find(item => item.group === group)?.copies || 0 : 0;
  screen(`<div class="settings-detail"><h4>${t('import.done')}</h4><div class="added-total">+${t('home.cards', { n: copies })}</div>
    <p class="muted small">${t('import.doneHint')}</p>
    <button class="btn primary" id="impOk">${t('common.close')}</button>
    ${copies ? `<button class="btn" id="impUndo">${t('import.undo')}</button>` : ''}</div>`);
  $('#impOk').onclick = app.closeDlg;
  if (copies) $('#impUndo').onclick = e => undo(group, e.target);
}

async function undo(group, button) {
  button.disabled = true;
  try {
    await changeCards(cards => undoneRows(group, S.activity, cards), { action: 'edit', group: undoGroup(group) });
    app.onChange();
    app.toast(t('import.undone'));
    openImport();
  } catch (error) { button.disabled = false; app.toast(error.message || String(error)); }
}
