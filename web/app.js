import { showCards } from './gallery.js';
import { openSharing } from './sharing.js';
import { SET_ART } from './set-art.js';
import { evaluateLot, isBoosterCandidate, purchasePrice } from './purchases.js';
import { drawBoosterComparison, refreshBoosterResults, addBoosterSet, loadBoosterCompare } from './booster-compare.js';
import {
  S, idb, getMeta, setMeta, loadAll, addCards, removeOne, setBinder, search, setCards_, parseLine, resolveItem,
  localItem, mergeReview, validBox, setLabel, dexList, money, pad4, pct, esc, setWish, toggleWish, setWishSpec, wishNeed, wishMatches,
  foldName, whiteBinder, whiteBinderKey, whiteBinderOccupant, inTransit, copiesInTransit, comingFor,
} from './core.js';
import { sync, settings, stageSharedSettings, setHistory, shrink, recognize, DEFAULT_MODEL,
  driveSession, startDrive, attachDrive, connectAfterSignIn, signOutDrive, disconnectDrive } from './net.js';
import { initGuide, openGuide, decorateCard } from './guide.js';
import { binderPages, drawBinders, binderSelectHtml, assignBinder, locate, locateLabel, liveBinders, binderForDex, chooseBinders, dexWithExtras } from './binders.js';
import { quadFromBox } from './detect.js';
import { localScan, warmup } from './recog.js';
import { openCamera } from './camera.js';
import { mountFriendScan, scanFriendCollection } from './offline-share.js';
import { sendTraining, cardsLabels, TRAINING_KEY, trainingOn } from './training.js';
import { initTelemetry, track } from './telemetry.js';
initTelemetry('app');
import { openFeedback } from './feedback.js';
import { t, tFromRu, lang, useLang, detectLang, langReviewed, LANGS, LANG_NAMES, LANG_KEY, fmtMoney, fmtNum, fmtDate, fmtSourceMoney,
  setDisplayCurrency, displayCurrencyCode, displayCurrencyRate } from './i18n.js';
import { thematicDex, illustratorKey } from './thematic-dex.js';
import { THEMES, readTheme, applyTheme } from './theme.js';
import { initBack } from './back.js';
import { CSV_COLUMNS, exportRows, toCsv, csvFileName, downloadCsv } from './export.js';
import { priceBasis, verifyLinks, snapshotTime, STALE_DAYS } from './price-basis.js';
import { variantRange, rangeTotals } from './price-range.js';
import { speciesValues, ownedValues, sortSpecies, DEX_SORTS } from './species-value.js';
import { cardSeries, collectionSeries, drawHistory } from './price-history.js';
import { checkMove, moveNow } from './move.js';
import { additionSessions } from './additions.js';
import { isImportGroup, isUndoGroup } from './import.js';
import { initImport, openImport } from './import-ui.js';
import { finishesOf, finishLabel, finishPrice, masterSlots, ownedSlots, masterProgress } from './finishes.js';

const $ = s => document.querySelector(s);
const GENS = ['', 'Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Paldea'];
const VARIANT_IDS = ['normal', 'holo', 'reverse', 'promo'];
const UI = { tab: 'home', scanMode: 'photo', q: '', dexF: { mode: 'all', gen: 0, q: '', sort: 'number' }, setsF: { q: '', started: false },
  activityFilter: 'actions', activityLimit: 50, activityOpen: new Set(), addedSession: 0, openSet: null, review: null, bulkText: '', wishSort: 'price',
  wishView: 'wish', incConfirm: '',
  entryFrom: 'lot' }; // 'lot' | 'parcel' — where the cards of a checked list come from; kept until the app restarts
const purchase = { open: false, mode: 'packs', lotText: '', lotPrice: '', lotItems: null };
const dexView = { section: 'pokemon', filters: new Map(), entry: null };

// ---------- Prices ----------

// Catalog marker of an excluded Cardmarket price (src/Code.js writes it in Russian).
const CM_AMBIGUOUS = 'неоднозначный'; // cyrillic-ok: catalog data marker

// For cards without a Cardmarket price — TCGplayer converted at the ECB rate from the catalog snapshot; without a rate — a rough estimate.
let USD_EUR = 0.92;

/** Price of one card in euros: Cardmarket trend (for reverse — the reverse trend), otherwise avg30, otherwise TCGplayer × rate. */
function priceOf(card, variant = 'normal') {
  if (!card) return { eur: 0, src: '' };
  // A special finish (reverse.pokeball …) has its own catalog price; no price means an unpriced card, not the regular version's price.
  if (String(variant).includes('.')) return finishPrice(card, variant, USD_EUR);
  if (variant === 'reverse' && Number(card.cm_rev_trend)) return { eur: Number(card.cm_rev_trend), src: 'CM rev' };
  if (Number(card.cm_trend)) return { eur: Number(card.cm_trend), src: 'CM' };
  if (Number(card.cm_avg30)) return { eur: Number(card.cm_avg30), src: 'CM avg30' };
  const usd = variant === 'reverse' && Number(card.tcg_rev_market) ? Number(card.tcg_rev_market) : Number(card.tcg_market);
  if (usd) return { eur: usd * USD_EUR, src: 'TCG≈' };
  return { eur: 0, src: '' };
}

// "No prices": market prices and everything computed from them are hidden (the noPrices shared setting).
// The user's own amounts (purchase price, wishlist "up to") stay: they are the user's records, not the market.
const priceView = { hidden: false, currency: 'EUR' };
const CURRENCIES = ['EUR', 'USD', 'GBP', 'PLN'];

/** Display currency and the dollar rate from the shared settings and the catalog snapshot (meta fx). */
async function applyPriceSettings() {
  const [st, fx] = await Promise.all([settings(), getMeta('fx', null)]);
  priceView.hidden = !!st.noPrices;
  priceView.currency = CURRENCIES.includes(st.currency) ? st.currency : 'EUR';
  // Theme from the shared settings (chosen on another device); old records without a theme do not touch the choice on this one.
  if (THEMES.includes(st.theme) && st.theme !== readTheme()) applyTheme(st.theme);
  const rates = fx?.rates || {};
  setDisplayCurrency(priceView.currency, priceView.currency === 'EUR' ? 1 : rates[priceView.currency]);
  USD_EUR = Number(rates.USD) > 0 ? 1 / Number(rates.USD) : 0.92;
}

/** Theme for the shared settings: the one already stored there, otherwise the one chosen on the device; "Auto" without a choice is not written,
 *  so that a price setting edit on this device does not override the theme chosen on another. */
const sharedTheme = saved => {
  const theme = THEMES.includes(saved.theme) ? saved.theme : readTheme();
  return theme === 'auto' && !THEMES.includes(saved.theme) ? {} : { theme };
};
/** Shared price display and theme settings: the Gemini key and model are kept as they were. */
async function saveDisplayPrefs(patch) {
  const saved = await settings();
  await stageSharedSettings({ geminiKey: saved.geminiKey, model: saved.model, noPrices: priceView.hidden,
    currency: priceView.currency, ...sharedTheme(saved), ...patch });
  await applyPriceSettings();
}
const showPrices = () => !priceView.hidden;
/** Price for sorts and totals the user sees: with "no prices" the function is not passed. */
const shownPrice = fn => showPrices() ? fn : undefined;

function collectionValue() {
  let total = 0, priced = 0, unpriced = 0;
  S.cards.forEach(r => {
    if (!(r.qty > 0)) return;
    const p = priceOf(S.byId.get(r.card_id), r.variant);
    if (p.eur) { total += p.eur * r.qty; priced += r.qty; } else unpriced += r.qty;
  });
  return { total, priced, unpriced };
}

// "Expensive" is a round amount in the display currency (10 zł is not an expensive card).
const OVER = { EUR: 10, USD: 10, GBP: 10, PLN: 50 };
const overEur = () => OVER[displayCurrencyCode()] / displayCurrencyRate();
let speciesCache = {};
/** Species values (species-value.js), recomputed only after the catalog, the rate or the display currency change. */
function speciesStats() {
  const threshold = overEur();
  if (speciesCache.catalog !== S.catalog || speciesCache.usdEur !== USD_EUR || speciesCache.threshold !== threshold) {
    speciesCache = { catalog: S.catalog, usdEur: USD_EUR, threshold, values: speciesValues(S.catalog, { usdEur: USD_EUR, threshold }) };
  }
  return speciesCache.values;
}
/** The user's copies per species, by the same rule as the collection value. */
const mySpecies = () => ownedValues(S.cards, row => priceOf(S.byId.get(row.card_id), row.variant).eur);

/** Range of one printing (variant) in euros: see price-range.js; the dollar rate from the catalog snapshot. */
const rangeOf = (card, variant = 'normal') => variantRange(card, variant === '*' ? 'normal' : variant, USD_EUR);

/** "Listings from €X · Trend €Y": named numbers, never a bare range; one value — one labeled number. */
function rangeFull(r) {
  if (r.kind === 'none') return t('price.none');
  const high = r.market === 'tcg' ? t('range.market', { price: '≈ ' + fmtMoney(r.high) })
    : r.high ? t('range.' + r.highKind, { price: fmtMoney(r.high) }) : '';
  return [r.low ? t('range.listings', { price: fmtMoney(r.low) }) : '', high].filter(Boolean).join(' · ');
}

/** The compact form for tiles: "€0.05–€0.61" only when low ≤ trend; otherwise two short named numbers or one. */
function rangeShort(r) {
  if (r.kind === 'none') return t('price.none');
  if (r.kind === 'range') return `${fmtMoney(r.low)}–${fmtMoney(r.high)}`;
  if (r.kind === 'pair') return t('range.fromShort', { price: fmtMoney(r.low) }) + ' · ' + t('range.trendShort', { price: fmtMoney(r.high) });
  return r.high ? (r.market === 'tcg' ? '≈ ' : '') + fmtMoney(r.high) : t('range.fromShort', { price: fmtMoney(r.low) });
}

/** The card dialog panel for one printing: market and variant, the named numbers, source and snapshot date. */
function rangePanelHtml(c, variant) {
  const r = rangeOf(c, variant);
  const day = time => fmtDate(time, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const snapshot = snapshotTime(c);
  const market = r.market === 'tcg' ? 'TCGplayer' : r.market === 'cm' ? 'Cardmarket' : '';
  const basis = [c.price_source ? `${t('price.source')}: ${esc(c.price_source)}` : '', snapshot ? t('price.snapshot', { date: esc(day(snapshot)) }) : '']
    .filter(Boolean).join(' · ');
  const notes = [
    r.kind === 'pair' ? t('range.inverted') : '',
    r.market === 'cm' && !r.low && variant === 'reverse' ? t('range.noLow') : '',
    r.market === 'tcg' ? t('range.marketUsd', { price: fmtSourceMoney(r.usd, 'USD') }) : '',
  ].filter(Boolean);
  return `<div class="range-head muted small">${[market, esc(finishLabel(variant === '*' ? 'normal' : variant))].filter(Boolean).join(' · ')}</div>
    <div class="range-main">${esc(rangeFull(r))}</div>
    ${r.highKind === 'trend' && r.avg30 ? `<div class="muted small">${esc(t('range.avg30', { price: fmtMoney(r.avg30) }))}</div>` : ''}
    ${notes.map(n => `<div class="muted small">${esc(n)}</div>`).join('')}
    ${basis ? `<div class="muted small range-basis">${basis}</div>` : ''}`;
}

/** Collection totals by listings low and by trend over the same copies, with coverage. */
function rangeTotalsHtml() {
  const v = rangeTotals(S.cards.filter(r => r.qty > 0).map(r => ({ qty: r.qty, card: S.byId.get(r.card_id), variant: r.variant })), USD_EUR);
  if (!v.copies || v.copies === v.none) return '';
  const coverage = [
    t('range.coverage', { n: v.both, m: v.copies }),
    v.highOnly ? t('range.highOnly', { n: v.highOnly, price: fmtMoney(v.highOnlySum) }) : '',
    v.lowOnly ? t('range.lowOnly', { n: v.lowOnly }) : '',
    v.none ? t('range.noPrice', { n: v.none }) : '',
  ].filter(Boolean).join('; ');
  return `<div class="range-total" title="${esc(t('range.totalsNote'))}">
    ${v.both ? `<div class="range-main">${esc(t('range.totals', { low: fmtMoney(v.low), high: fmtMoney(v.high) }))}</div>` : ''}
    <div class="muted small">${esc(coverage)}</div></div>`;
}

// ---------- Shared pieces ----------

function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(el._h); el._h = setTimeout(() => el.classList.remove('show'), 2400);
}

/** Variant label: lowercase for lists and the log, capitalized for the choice in the card dialog. */
const variantName = v => finishLabel(v, true);

let dialogRevision = 0;
function openDlg(html, card = false) { dialogRevision++; $('#dlg').dataset.card = String(card); $('#dlgBody').innerHTML = html; if (!$('#dlg').open) $('#dlg').showModal(); }
function closeDlg() { $('#dlg').close(); }
window.closeDlg = closeDlg;
$('#dlg').addEventListener('click', e => { if (e.target.id === 'dlg' && $('#dlg').dataset.card !== 'true') closeDlg(); });


/** The "owned" marker on a card image: a check and, from two copies, the count (the text itself is in the tile label). */
const ownBadge = q => q ? `<span class="own-badge" aria-hidden="true">✓${q > 1 ? `<b>${q}</b>` : ''}</span>` : '';
/** The owned / missing line under a card: "✓ Owned · 2" in the owned color, otherwise a muted "Missing". */
const ownLine = q => q ? `<span class="s own-line">✓ ${t('filter.owned')} · ${q}</span>` : `<span class="s">${t('dex.missing')}</span>`;

function tile(c, i) {
  const q = S.owned.get(c.id) || 0;
  const r = rangeOf(c);
  const price = !showPrices() ? '' : rangeShort(r);
  const label = [c.name, setLabel(c), q ? t('view.copiesCount', { n: q }) : t('dex.missing'), showPrices() ? rangeFull(r) : ''];
  return `<button type="button" class="tile ${q ? 'owned' : 'missing'}" data-i="${i}" aria-label="${esc(label.filter(Boolean).join(', '))}">
    <img loading="lazy" src="${esc(c.image)}" alt="">${ownBadge(q)}
    <span class="t">${esc(c.name)}</span>
    <span class="s">${esc(setLabel(c))}</span>
    ${ownLine(q)}
    ${price ? `<span class="tile-price">${price}</span>` : ''}</button>`;
}
/** A master set slot tile: a card in a specific finish. */
function finishTile(x, i) {
  const { c, key, owned } = x;
  const r = rangeOf(c, key);
  const price = !showPrices() ? '' : rangeShort(r);
  const label = key === '*' ? '' : finishLabel(key);
  const state = owned ? t('filter.owned') : t('dex.missing');
  return `<button type="button" class="tile ${owned ? 'owned' : 'missing'}" data-slot="${i}" aria-label="${esc([c.name, setLabel(c), label, state, showPrices() ? rangeFull(r) : ''].filter(Boolean).join(', '))}">
    <img loading="lazy" src="${esc(c.image)}" alt="">${ownBadge(owned ? 1 : 0)}
    <span class="t">${esc(c.name)}</span>
    <span class="s">${esc(setLabel(c))}</span>
    ${label ? `<span class="s finish-label">${esc(label)}</span>` : ''}
    ${price ? `<span class="tile-price">${price}</span>` : ''}</button>`;
}

function bindTiles(root, list) {
  root.querySelectorAll('.tile').forEach(el => el.onclick = () => cardDlg(list[Number(el.dataset.i)]));
}

function setRow(s, progress = { main: 0, extra: 0 }) {
  const n = progress.main;
  const cover = SET_ART[s.id];
  return `<button type="button" class="setrow" data-set="${esc(s.id)}"><span class="set-art"><span class="set-art-code">${esc(s.code || s.id)}</span>${cover ? `<img class="set-cover" src="${esc(cover)}" loading="lazy" alt="" onload="this.parentElement.classList.add('loaded')" onerror="this.remove()">` : ''}</span><span><span class="nm">${esc(s.name)}</span>
    <span class="meta">${esc(s.series)}, ${esc(s.code || s.id)}, ${esc(s.release)}${progress.extra ? ' · ' + t('set.extraOwned', { n: progress.extra }) : ''}</span>
    <span class="bar" style="margin-top:6px"><i style="width:${pct(n, s.printed)}%"></i></span></span>
    <span class="pct">${n}/${s.printed}<br><span class="muted">${pct(n, s.printed)}%</span></span></button>`;
}
/** "Latest release: <set>, date" by the most recent set among the group's cards; the set is a link. */
function latestRelease(cards) {
  let best = null;
  for (const c of cards) {
    const set = S.setMap.get(c.set_id);
    if (set?.release && (!best || set.release > best.release)) best = set;
  }
  if (!best) return '';
  const date = fmtDate(best.release.replace(/\//g, '-') + 'T00:00:00', { day: 'numeric', month: 'long', year: 'numeric' });
  return `<p class="muted small latest-release">${t('dex.latest')} <a href="#sets" data-latest-set="${esc(best.id)}">${esc(best.name)}</a> (${esc(best.code || best.id)}), ${esc(date)}</p>`;
}
function bindLatest(root) {
  root.querySelectorAll('[data-latest-set]').forEach(a => a.onclick = e => { e.preventDefault(); openSet(a.dataset.latestSet); });
}
function bindSetRows() { document.querySelectorAll('.setrow').forEach(r => r.onclick = () => openSet(r.dataset.set)); }

function ownedBySet() {
  const m = new Map();
  for (const id of S.owned.keys()) {
    const c = S.byId.get(id);
    const set = c && S.setMap.get(c.set_id);
    if (!set) continue;
    const progress = m.get(set.id) || { main: 0, extra: 0 };
    if (isMainCard(c, set)) progress.main++;
    else progress.extra++;
    m.set(set.id, progress);
  }
  return m;
}

/** Choice chips: [[value, label key], …]. */
const chipsHtml = (items, current, attr) => items.map(([k, key]) =>
  `<button class="chip ${current === k ? 'on' : ''}" data-${attr}="${k}">${esc(t(key))}</button>`).join('');

// ---------- Interface language ----------

/** Static index.html labels: data-i18n — text, data-i18n-title / data-i18n-aria — attributes. */
function applyStatic() {
  document.documentElement.lang = lang();
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
}

/** Changing the language: save to meta and re-render the interface from in-memory data, without a reload. */
async function changeLang(next) {
  if (!LANGS.includes(next) || next === lang()) return;
  if (await useLang(next) !== next) { toast(t('settings.langNotLoaded')); return; }
  try { await setMeta(LANG_KEY, next); } catch (error) { toast(t('settings.langNotSaved', { msg: error.message || error })); }
  applyStatic();
  window.dispatchEvent(new Event('lang-changed'));
  header();
  render();
}

// ---------- Navigation ----------

document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  if (b.dataset.tab === 'scan' && UI.tab !== 'scan') UI.scanMode = 'photo';
  go(b.dataset.tab);
});
$('#gear').onclick = () => settingsDlg();
// Handle Escape before the browser can issue a non-cancelable close request.
function settingsBack(e) {
  const back = $('#sBack:not([hidden])');
  if (back) { e.preventDefault(); back.click(); }
}
$('#dlg').addEventListener('cancel', settingsBack);
$('#dlg').addEventListener('keydown', e => { if (e.key === 'Escape') settingsBack(e); });
$('#storageLog').onclick = () => go('activity');
$('#syncBtn').onclick = () => runSync(true);

function go(tab) {
  if (tab === 'gallery' && S.catalog.length) tab = 'home';
  if (tab === 'home') UI.homeQuery = '';
  UI.addedSession = 0; UI.incConfirm = '';
  UI.tab = tab;
  const primary = ['binders', 'dex', 'scan', 'wish'].includes(tab) ? tab : 'home';
  document.querySelectorAll('nav button').forEach(b => {
    b.classList.toggle('on', b.dataset.tab === primary);
    if (b.dataset.tab === primary) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  render(); window.scrollTo(0, 0);
}

/** System "Back": dialog → purchase → set → themed Pokédex card → "Collection" tab → exit. */
const subScreen = () => UI.tab === 'sets' ? (purchase.open ? '#purchaseBack' : UI.openSet ? '#back' : '')
  : UI.tab === 'dex' && dexView.entry ? '#dexBack'
  : UI.tab === 'added' && UI.addedSession ? '#addedBack' : '';
initBack({
  depth: () => subScreen() || UI.tab !== 'home',
  back: () => {
    const btn = subScreen() && $(subScreen());
    if (btn) btn.click(); else go('home');
  },
});

// Accept bookmarked screen names once, then let the existing Back handler manage depth.
function followRoute() {
  const url = new URL(location.href);
  const name = url.searchParams.get('tab') || url.hash.slice(1);
  const pokemon = /^(?:pokemon|dex)-(\d+)$/.exec(name);  // #pokemon-N kept for old links
  const routes = new Map([['collection','home'], ['home','home'], ['gallery','home'], ['scan','scan'],
    ['binders','binders'], ['wishlist','wish'], ['wish','wish'], ['sets','sets'], ['pokedex','dex'], ['dex','dex'],
    ['activity','activity'], ['log','activity'], ['added','added']]);
  const tab = routes.get(name.toLowerCase());
  if (!tab && !pokemon) return;
  if (url.searchParams.has('tab')) url.searchParams.delete('tab');
  else url.hash = '';
  history.replaceState(history.state, '', url);
  if (pokemon) openPokemon(pokemon[1]); else go(tab);
}

function rBinders() {
  drawBinders($('#view'), { onCard: (card, dex) => card ? cardDlg(card) : dex && openPokemon(dex) });
}

function render() {
  $('#view').dataset.screen = UI.tab;
  if (!S.catalog.length && !['scan','activity','gallery','added'].includes(UI.tab)) return renderEmpty();
  ({ home: rHome, binders: rBinders, gallery: rGallery, scan: rScan, dex: rDex, sets: rSets, wish: rWish, activity: rActivity, added: rAdded })[UI.tab]();
}
const galleryState = {}, offlineGalleryState = {};
function galleryButton(label = 'view.gallery') {
  return `<button type="button" class="gallery-entry" id="allCards">${t(label)} <span aria-hidden="true">→</span></button>`;
}

function rGallery() {
  $('#view').innerHTML = `<button type="button" class="gallery-back">← ${t('home.title')}</button>
    <div class="gallery-title"><h2>${t('view.gallery')}</h2>${shareButton()}</div><div id="ownGallery"></div>`;
  $('.gallery-back').onclick = () => go('home');
  bindShareButton();
  const cards = ownedGalleryCards();
  showCards($('#ownGallery'), cards, { state: offlineGalleryState, price: shownPrice(row => priceOf(S.byId.get(row.card_id), row.variant).eur), prices: showPrices() });
}

function ownedGalleryCards() {
  return S.cards.filter(row => row.qty > 0).map(row => {
    const catalog = S.byId.get(row.card_id);
    return { ...row, image: row.image || catalog?.image, name: row.name || catalog?.name,
      number: row.number || catalog?.number, set_name: row.set_name || catalog?.set_name || row.set_id };
  });
}

function shareButton() {
  return `<button class="btn" type="button" id="homeShare" aria-label="${esc(t('share.title'))}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="m8 11 8-5M8 13l8 5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="5" r="2.5"/><circle cx="18" cy="19" r="2.5"/></svg>${t('home.share')}</button>`;
}

function bindShareButton() {
  if (!$('#homeShare')) return;
  const price = shownPrice(row => priceOf(S.byId.get(row.card_id), row.variant).eur);
  $('#homeShare').onclick = () => openSharing(openDlg, copy, ownedGalleryCards(), price);
}

function renderEmpty() {
  $('#view').innerHTML = `<div class="card-box"><b>${t('empty.title')}</b>
    <div class="muted" style="margin:6px 0 12px">${t('empty.text')}</div>
    <div class="row"><button class="btn primary" id="firstSync">${t('empty.download')}</button>
      ${UI.tab === 'home' ? (S.cards.some(row => row.qty > 0) ? galleryButton() : '') + shareButton() : ''}</div></div>`;
  if (UI.tab === 'home') {
    bindShareButton();
    if ($('#allCards')) $('#allCards').onclick = () => go('gallery');
  }
  if (UI.tab === 'binders' && liveBinders().length) {
    const root = document.createElement('div');
    $('#view').append(root);
    drawBinders(root, { onCard: card => { if (card) cardDlg(card); } });
  }
  $('#firstSync').onclick = () => runSync(true);
}

const unsent = () => S.cards.filter(c => c.dirty).length + S.wishlist.filter(w => w.dirty).length + S.binders.filter(b => b.dirty).length
  + S.incoming.filter(r => r.dirty).length;

async function header() {
  const [token, drive] = await Promise.all([getMeta('token', ''), getMeta('driveProfile')]);
  UI.cloud = !!(token || drive);
  const dirty = unsent();
  const flags = [];
  if (!navigator.onLine) flags.push(t('hdr.offline'));
  // Keep the storage status compact when there are unsent edits.
  if (!drive && !token) flags.push(t('hdr.local'));
  if (drive && !dirty && navigator.onLine) flags.push(t('hdr.drive'));
  if ((token || drive) && dirty) flags.push(t(navigator.onLine ? 'sync.savedPending' : 'sync.savedWaiting', { n: dirty }));
  $('#storageLog .status').classList.toggle('pending', !navigator.onLine || (UI.cloud && dirty > 0));
  const status = $('#syncState');
  status.title = flags.join(', ');
  status.setAttribute('aria-label', status.title);
  status.textContent = UI.cloud && dirty
    ? `${dirty} · ${t(navigator.onLine ? 'log.pending' : 'hdr.offline')}`
    : status.title;
}

// ---------- Collection ----------

function searchForm() {
  return `<form id="homeSearch" class="row catalog-search"><input type="search" id="homeQuery" aria-label="${esc(t('home.searchLabel'))}" placeholder="${esc(t('home.searchPlaceholder'))}" value="${esc(UI.homeQuery || '')}"><button class="btn primary">${t('common.find')}</button></form>`;
}

function bindHome() {
  $('#homeFeedback').onclick = () => openFeedback(openDlg, closeDlg);
  bindShareButton();
  bindWelcome();
  $('#bindersTile').onclick = () => go('binders');
  $('#setsTile').onclick = () => go('sets');
  if ($('#addedTile')) $('#addedTile').onclick = () => go('added');
  $('#guideBtn').onclick = () => openGuide();
  bindLookup($('#homeQuery'), $('#homeSearch'), { home: true });
}

function collectionTiles(started = 0) {
  const binders = liveBinders();
  let filled = 0, places = 0;
  for (const binder of binders) {
    const stats = binderPages(binder);
    filled += stats.filled;
    places += binder.kind === 'free' ? stats.capacity : stats.places;
  }
  const tile = (tab, label, note, progress) => `<button id="${tab}Tile" data-tab="${tab}">
    <b>${label}<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></b>
    <span class="muted">${note}</span>
    <span class="bar"><i style="width:${Math.min(100, progress)}%"></i></span>
  </button>`;
  return `<div class="collection-tiles">
    ${tile('sets', t('nav.sets'), `${t('sets.started')} · ${started} / ${S.sets.length}`, pct(started, S.sets.length))}
    ${tile('binders', `${t('binder.title')} · ${binders.length}`, places ? t('binder.filled', { filled, n: places }) : t('binder.new'), pct(filled, places))}
    ${addedTile()}
  </div>`;
}

/** The latest addition session on the home page: the answer to "how many new cards did I just add" without a tap. */
function addedTile() {
  const [last] = additionSessions(S.activity, S.cards).sessions;
  return !last ? '' : `<button id="addedTile"><b>${t('added.last')}<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></b>
    <span><strong>+${t('home.cards', { n: last.copies })}</strong> · ${addedSplit(last)}</span>
    <span class="muted">${esc(sessionTime(last))}</span></button>`;
}

function collectionRow(row) {
  const c = S.byId.get(row.card_id);
  const button = document.createElement('button');
  button.className = 'li';
  button.type = 'button';
  const image = row.image || c?.image;
  const label = c ? setLabel(c) : [row.set_name, row.number].filter(Boolean).join(' ');
  button.innerHTML = `${image ? `<img loading="lazy" src="${esc(image)}" alt="">` : '<span></span>'}
    <span><b>${esc(row.name)}</b><span class="muted small">${esc(label)} · ${esc(variantName(row.variant))}${row.in_binder ? ' · ' + t('common.binderShort') : ''}</span></span>
    <span class="num">${row.qty}×${showPrices() ? `<br>${esc(rangeShort(rangeOf(c, row.variant)))}` : ''}</span>`;
  button.onclick = () => c ? cardDlg(c) : toast(t('card.notInCatalog', { name: row.name }));
  return button;
}

function rHome() {
  const feedback = `<div class="feedback-row"><button class="btn" id="guideBtn" title="${esc(t('guide.btnTitle'))}">${t('guide.title')}</button><button class="btn" type="button" id="homeFeedback">${t('feedback.button')}</button></div>`;
  if (!S.cards.some(row => row.qty > 0)) {
    $('#view').innerHTML = `${welcomeHtml(true)}<div id="sres" aria-live="polite"></div>
      ${collectionTiles()}${shareButton()}${feedback}`;
    bindHome();
    return;
  }
  const v = collectionValue();
  const totalCards = S.cards.reduce((a, r) => a + (r.qty > 0 ? r.qty : 0), 0);
  const sp = ownedBySet();
  const started = S.sets.filter(s => sp.get(s.id)).sort((a, b) => sp.get(b.id).main / (b.printed || 1) - sp.get(a.id).main / (a.printed || 1));

  $('#view').innerHTML = `${welcomeHtml(false)}
    <section class="collection-summary">
      <div><h2>${t('home.title')}</h2>
        <div class="collection-count">${t('view.copiesCount', { n: totalCards })}</div></div>
      ${UI.cloud ? shareButton() : ''}
      ${showPrices() ? `<details class="collection-count"><summary>
        ${v.priced ? `<strong>≈ ${fmtMoney(v.total)}</strong>` : ''}
        ${v.unpriced ? t('range.noPrice', { n: v.unpriced }) : ''}
      </summary>
        <div class="muted small">${t('home.valueNote')}</div>${rangeTotalsHtml()}
      </details>` : ''}
    </section>
    ${showPrices() ? `<section class="card-box price-history" id="valueHistory" aria-labelledby="valueTitle" hidden>
      <h4 id="valueTitle">${t('history.value')}</h4><div class="history-box"></div></section>` : ''}
    ${collectionTiles(started.length)}
    ${searchForm()}
    <div id="sres" aria-live="polite"></div>
    <div class="collection-list" id="ownGallery"></div>
    ${started.length ? `<h2>${t('home.started')}</h2><div class="card-box">${started.slice(0, 8).map(s => setRow(s, sp.get(s.id))).join('')}</div>` : ''}

    ${feedback}`;
  const cards = ownedGalleryCards().sort((a,b) => Number(b.added_at || 0) - Number(a.added_at || 0));
  showCards($('#ownGallery'), cards, { state: galleryState, renderRow: collectionRow, prices: showPrices(),
    price: shownPrice(row => {
      const range = rangeOf(S.byId.get(row.card_id), row.variant);
      return range.high || range.low;
    }) });
  // Guest QR transfer stays reachable even with a long list of cards.
  if (!UI.cloud) $('#ownGallery .gallery-head').insertAdjacentHTML('beforeend', shareButton());
  bindHome();
  bindSetRows();
  if (showPrices()) drawValueHistory();
}

function copy(text, msg) {
  navigator.clipboard.writeText(text).then(() => toast(msg), () =>
    openDlg(`<h3>${t('copy.title')}</h3><textarea style="height:50vh">${esc(text)}</textarea>
      <div class="row end"><button class="btn" onclick="closeDlg()">${t('common.close')}</button></div>`));
}

/** "Copied N cards, ≈ total"; without the total when it is 0 or prices are hidden. */
const copiedMessage = (n, cost) => cost > 0 && showPrices() ? t('common.copiedCards', { n, cost: fmtMoney(cost) }) : t('common.copiedCount', { n });

// ---------- Scan: photo, code+number, list, friend QR ----------

async function rScan() {
  const chips = `<h2 class="page-title">${t('scan.title')}</h2><div class="chips" style="margin-top:0">${chipsHtml([['photo', 'scan.modePhoto'], ['lookup', 'scan.modeLookup'], ['bulk', 'scan.modeBulk'], ['friend', 'scan.modeFriend']], UI.scanMode, 'mode')}</div>`;
  if (UI.scanMode === 'photo') await rPhoto(chips);
  else if (UI.scanMode === 'bulk') rBulk(chips);
  else if (UI.scanMode === 'friend') rFriend(chips);
  else rLookup(chips);
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { UI.scanMode = b.dataset.mode; UI.review = null; rScan(); });
}

// A friend's collection by animated QR (web/offline-share.js): offline, for guests too; it never touches my collection.
function rFriend(chips) {
  $('#view').innerHTML = chips + `<section id="friendScan"></section>`;
  mountFriendScan($('#friendScan'), { openDlg, reopen: closeDlg }).catch(() => {});
}
// Back from a friend's preview (or the dialog closed): the saved list may have changed.
$('#dlg').addEventListener('close', () => { if (UI.tab === 'scan' && UI.scanMode === 'friend' && $('#friendScan')) rScan(); });

function rLookup(chips) {
  $('#view').innerHTML = chips + `
    <form id="sf" class="row"><input type="search" id="sq" aria-label="${esc(t('home.searchLabel'))}" placeholder="${esc(t('home.searchPlaceholder'))}" value="${esc(UI.q)}"
      autocomplete="off" autocapitalize="characters" enterkeyhint="search"><button class="btn primary">${t('common.find')}</button></form>
    <div class="muted small" style="margin:6px 0 10px">${t('lookup.hint')}</div>
    <div id="sres" aria-live="polite"></div>`;
  bindLookup($('#sq'), $('#sf'));
}

function bindLookup(input, form, { home = false } = {}) {
  const pageSize = 300;
  let shown = pageSize;
  const run = () => {
    const query = input.value;
    if (home) {
      UI.homeQuery = query;
      const gallery = $('#ownGallery');
      if (gallery) gallery.hidden = !!query.trim();
    } else UI.q = query;
    const all = search(query, Infinity);
    // The "All / Owned / Missing" filter — only with more than one result; the choice is remembered until restart.
    const have = all.filter(c => S.owned.get(c.id)).length, own = UI.scanOwn || 'all';
    const res = all.length < 2 || own === 'all' ? all : all.filter(c => !!S.owned.get(c.id) === (own === 'have'));
    const visible = res.slice(0, shown);
    const more = visible.length < res.length ? `<button type="button" class="btn" id="lookupMore">${t('lookup.more', { k: visible.length, n: res.length })}</button>` : '';
    const filter = all.length < 2 ? '' : `<div class="chips own-filter" role="group" aria-label="${t('lookup.ownAria')}">${
      [['all', 'lookup.ownAll', all.length], ['have', 'lookup.ownHave', have], ['miss', 'lookup.ownMiss', all.length - have]]
        .map(([k, key, n]) => `<button type="button" class="chip ${own === k ? 'on' : ''}" aria-pressed="${own === k}" data-own="${k}">${t(key)} ${n}</button>`).join('')}</div>`;
    const dex = Number(/^\s*#?(\d{1,4})\s*$/.exec(query)?.[1]);
    const latest = dex ? speciesHtml(dex) + latestRelease(all) : '';
    $('#sres').innerHTML = !query.trim() ? '' : all.length
      ? latest + filter + (res.length ? `<div class="grid">${visible.map(tile).join('')}</div>${more}`
        : `<div class="empty">${t(own === 'have' ? 'lookup.noneHave' : 'lookup.noneMiss')}</div>`)
      : `<div class="empty">${t('lookup.none')}</div>`;
    bindTiles($('#sres'), visible);
    bindLatest($('#sres'));
    if ($('#speciesTop')) $('#speciesTop').onclick = () => cardDlg(speciesStats().get(dex).top.card);
    if (more) $('#lookupMore').onclick = () => {
      const next = visible.length;
      shown += pageSize;
      run();
      $('#sres .tile[data-i="' + next + '"]').focus();
    };
    $('#sres').querySelectorAll('[data-own]').forEach(b => b.onclick = () => { UI.scanOwn = b.dataset.own; shown = pageSize; run(); $('#sres [data-own="' + UI.scanOwn + '"]').focus(); });
    // The dialog opens only on a tap on a result, never on input or sync.
  };
  input.oninput = () => { shown = pageSize; run(); };
  form.onsubmit = e => { e.preventDefault(); run(); };
  if (input.value) run(); else if (!home) input.focus();
}

async function rPhoto(chips) {
  const { geminiKey } = await settings();
  if (UI.tab !== 'scan' || UI.scanMode !== 'photo') return;
  const online = navigator.onLine;
  // Local parsing always works; Gemini — only with network and a key. The photo lives only in memory.
  const note = !online ? t('photo.noteOffline') : !geminiKey ? t('photo.noteNoKey') : t('photo.note');
  $('#view').innerHTML = chips + `
    <button type="button" class="btn primary big-btn" id="camBtn">${t('photo.shoot')}</button>
    <input type="file" id="cam" accept="image/*" hidden>
    <div class="muted small" style="margin:8px 0 12px">${note}</div>
    <div id="review"></div>`;
  warmup(); // warm-up: the image index is needed right after the shot
  // The card camera also notices a friend's collection QR and offers its receiver instead.
  $('#camBtn').onclick = () => openCamera($('#cam'), { onFriendQr: async () => {
    UI.scanMode = 'friend'; UI.review = null;
    await rScan();
    scanFriendCollection(openDlg, closeDlg);
  } });
  $('#cam').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    if (UI.review?.photo) { UI.review.photo = null; UI.review = null; }
    const camera = e.target, review = $('#review');
    camera.disabled = true;
    review.innerHTML = `<div class="spinner" role="status">${t('photo.searching')}</div>`;
    let photo;
    try { photo = await shrink(file); }
    catch (err) { if (review.isConnected) review.innerHTML = `<div class="notice">${esc(err.message)} ${t('photo.notSaved')}</div>`; return; }
    finally { camera.disabled = false; camera.value = ''; }
    const { geminiKey: key } = await settings();
    // The photo is kept in memory until "Add checked" (training set) or until "Hide"/a new shot.
    const scan = { items: [], hidden: [], status: null, pending: false, photo };
    UI.review = scan;
    // The Gemini request goes out at the same time as local parsing.
    const remote = navigator.onLine && key ? recognize(photo, m => { scan.remoteStatus = m; showReviewStatus(scan); }) : null;
    scan.pending = !!remote;
    remote?.catch(() => {});
    const t0 = performance.now();
    let src = null, local = { k: 'photo.localNone' };
    try {
      // Detector and index matching (web/recog.js): on the main thread or in a Web Worker (the worker flag).
      src = await localScan(photo);
      const found = src.found;
      const items = found.map((f, n) => localItem(f.visual, f.box2d, n, f.kind));
      // Completed grid cells without a match are most likely empty pockets: not shown. A card back is shown as a back.
      scan.items = items.filter(it => it.card || it.back);
      scan.hidden = items.filter((it, n) => !it.card && !it.back && !found[n].inferred);
      scan.localMs = Math.round(performance.now() - t0);
      local = { k: 'photo.localDone', p: { n: scan.items.length, s: (performance.now() - t0) / 1000 } };
    } catch (err) {
      local = { k: 'photo.localFailed', p: { err: err?.message ? ` (${err.message})` : '' } };
    }
    if (UI.review !== scan) { src?.release(); return; }
    scan.local = local;
    scan.status = remote ? { k: 'photo.geminiRefining' } : !navigator.onLine ? { k: 'photo.offlineOnly' } : !key ? { k: 'photo.noKeyOnly' } : null;
    drawReview();
    if (!remote) { src?.release(); return; }
    let rows;
    try { rows = await remote; }
    catch (err) {
      src?.release();
      if (UI.review === scan) { scan.pending = false; scan.status = { k: 'photo.geminiError', p: { msg: err.message } }; drawReview(); }
      return;
    }
    if (UI.review !== scan) { src?.release(); return; }
    // Matching Gemini frames against catalog images: the same pixels as local parsing (memory only).
    const vis = new Map(await Promise.all(rows.map(async r => {
      if (!src || !validBox(r.box_2d)) return [r, null];
      const quad = quadFromBox(r.box_2d.map(Number), src.w, src.h);
      return [r, quad[1][0] - quad[0][0] > 20 && quad[2][1] - quad[1][1] > 20 ? await src.visualOf(quad).catch(() => null) : null];
    })));
    src?.release();
    if (UI.review !== scan) return;
    const visualOf = r => vis.get(r) ?? null;
    scan.geminiRows = rows;
    scan.items = mergeReview(scan.items, scan.hidden, rows, visualOf);
    scan.hidden = [];
    scan.pending = false;
    scan.status = { k: rows.length ? 'photo.geminiChecked' : 'photo.geminiNone' };
    src = null; photo = null;
    drawReview();
  };
  if (UI.review) drawReview();
}

function dismissReview(r) {
  r.photo = null;
  if (UI.review === r) { UI.review = null; drawReview(); }
}

/** Parse status line without re-rendering the list: does not reset an open choice in the rows. */
function showReviewStatus(r) {
  const el = $('#rvStatus');
  if (el && UI.review === r) el.textContent = reviewStatus(r);
}
/** Statuses are stored as keys, so after a language change the line is re-rendered in the new one. */
const statusText = s => !s ? '' : s.k === 'photo.localDone'
  ? t(s.k, { n: s.p.n, s: fmtNum(s.p.s, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }) : t(s.k, s.p);
const reviewStatus = r => [statusText(r.local), r.pending && r.remoteStatus ? `Gemini: ${r.remoteStatus}` : statusText(r.status)]
  .filter(Boolean).join(' · ');

function rBulk(chips) {
  $('#view').innerHTML = chips + `
    <div class="muted small" style="margin-bottom:8px">${t('bulk.hint', { examples: '<code>PBL 12</code>, <code>MEW 25 reverse x2</code>' })}</div>
    <textarea id="bulkText" placeholder="PBL 12&#10;PBL 45 reverse&#10;MEW 25 x2">${esc(UI.bulkText)}</textarea>
    <div class="row end" style="margin-top:8px"><button class="btn primary" id="bulkGo">${t('bulk.match')}</button></div>
    <div id="review"></div>`;
  $('#bulkText').oninput = e => { UI.bulkText = e.target.value; };
  $('#bulkGo').onclick = () => {
    const lines = UI.bulkText.split(/[\n;]+/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) return toast(t('bulk.empty'));
    UI.review = { items: lines.map(l => resolveItem(parseLine(l))) };
    drawReview();
  };
  if (UI.review) drawReview();
}

const isComing = it => !!it.card && comingFor(it.card).same.length > 0;

/** What is already on the way for a card: this very card and, separately, other cards of the same species. */
function comingHtml(c) {
  const { same, species } = comingFor(c);
  const line = (r, named) => {
    const card = S.byId.get(r.card_id), n = inTransit(r);
    return `<div class="muted small">${[named && (card ? `${card.name}, ${setLabel(card)}` : `${r.name} ${r.number}`), `${n} × ${variantName(r.variant)}`,
      r.order_id, r.eta && t('inc.eta', { date: etaText(r.eta) })].filter(Boolean).map(esc).join(' · ')}</div>`;
  };
  const block = (rows, key, cls, named) => !rows.length ? '' : `<div class="coming-list ${cls}"><b>${t(key, { n: copiesInTransit(rows) })}</b>
    ${rows.map(r => line(r, named)).join('')}</div>`;
  return block(same, 'card.coming', 'coming-same', false) + block(species, 'card.comingSpecies', 'coming-species', true);
}

function drawReview() {
  const r = UI.review, box = $('#review');
  if (!box) return;
  if (!r) { box.innerHTML = ''; return; }
  const ok = r.items.filter(it => it.card).length, status = reviewStatus(r);
  const statusLine = status || r.pending ? `<div class="muted small" id="rvStatus" role="status">${esc(status)}</div>` : '';
  if (!r.items.length) {
    box.innerHTML = statusLine + (r.pending ? `<div class="spinner">${t('review.waitGemini')}</div>`
      : `<div class="notice">${t('review.none')}</div><div class="row end"><button class="btn" id="rvClear">${t('review.hide')}</button></div>`);
    if ($('#rvClear')) $('#rvClear').onclick = () => dismissReview(r);
    return;
  }
  box.innerHTML = `<div class="card-box"><div class="muted" style="margin-bottom:4px">${t('review.found', { ok, n: r.items.length })}</div>${statusLine}` +
    r.items.map((it, i) => {
      if (!it.card) return `<div class="rv ${it.back ? 'back' : 'err'}"><div><b>${esc(it.line)}</b> — ${esc(it.error || t('review.notFound'))}</div></div>`;
      const all = [it.card].concat(it.alts || []);
      const have = S.owned.get(it.card.id) || 0;
      if (it.checked === undefined) it.checked = !it.needsCheck;
      const p = priceOf(it.card, it.variant);
      return `<div class="rv ${it.wrong ? 'wrong' : ''}${have ? ' owned' : ''}" data-i="${i}">
        <input type="checkbox" class="rvChk" ${it.checked ? 'checked' : ''}>
        ${it.card.image ? `<button type="button" class="rv-thumb" data-review-card aria-label="${esc(t('review.openCard', { name: it.card.name }))}"><img src="${esc(it.card.image)}" alt="">${ownBadge(have)}</button>` : '<span></span>'}
        <div><button type="button" class="rv-name" data-review-card>${esc(it.card.name)}</button>
          <span class="muted">${esc(setLabel(it.card))}${p.eur ? ', ' + money(p.eur) : ''}</span>
          ${have ? `<span class="own-pill">✓ ${t('filter.owned')} · ${have}</span>` : ''}
          ${comingHtml(it.card)}
          ${it.wrong ? `<div class="warn small">${t('review.wrongNote')}</div>` : ''}
          ${it.lowConf ? `<div class="warn small">${t('review.lowConf')}</div>` : ''}
          ${it.warn ? `<div class="warn small">${esc(it.warn)}</div>` : ''}
          ${it.match?.includes('photo') && !it.warn ? `<div class="muted small">${t('review.photoMatch')}</div>` : ''}
          <div class="ctl">
            ${all.length > 1 ? `<select class="rvAlt" aria-label="${esc(t('review.pickCard'))}">${all.map((c, k) => `<option value="${k}">${esc(c.name)}, ${esc(setLabel(c))}</option>`).join('')}</select>` : ''}
            <select class="rvVar" aria-label="${esc(t('card.variant'))}">${VARIANT_IDS.map(v => `<option value="${v}" ${it.variant === v ? 'selected' : ''}>${esc(variantName(v))}</option>`).join('')}</select>
            <input class="rvQty" type="number" min="1" value="${it.qty || 1}" style="width:56px" aria-label="${esc(t('review.qty'))}">
            <button type="button" class="btn rvWrong" aria-pressed="${!!it.wrong}">${it.wrong ? t('review.wrongUndo') : t('review.wrong')}</button>
          </div></div></div>`;
    }).join('') + (r.items.some(isComing) ? `<fieldset class="entry-from" id="entryFrom"><legend>${t('review.fromAsk')}</legend>
      <div class="chips">${[['lot', 'card.fromLot'], ['parcel', 'card.fromParcel']].map(([k, key]) =>
        `<label class="chip ${UI.entryFrom === k ? 'on' : ''}"><input type="radio" name="entryFrom" value="${k}" ${UI.entryFrom === k ? 'checked' : ''}>${t(key)}</label>`).join('')}</div>
      <div class="muted small">${t('review.fromHint')}</div></fieldset>` : '') +
    `<div class="row" style="justify-content:space-between;margin-top:10px"><button class="btn" id="rvClear">${t('review.hide')}</button>
      <button class="btn primary" id="rvAdd">${t('review.addChecked')}</button></div></div>`;
  box.querySelectorAll('.rv[data-i]').forEach(row => {
    const it = r.items[Number(row.dataset.i)];
    row.querySelectorAll('[data-review-card]').forEach(button => {
      button.onclick = () => cardDlg(it.card, { variant: it.variant || 'normal' });
    });
    // edited: manual edits survive a Gemini answer that arrives later (keepEdits in core.js).
    const edit = key => { (it.edited ||= {})[key] = true; };
    row.querySelector('.rvChk').onchange = e => {
      it.checked = e.target.checked; edit('checked');
      if (it.checked && it.wrong) { it.wrong = false; edit('wrong'); drawReview(); }
    };
    // "Wrong card": a label for the training set; the row is not added.
    row.querySelector('.rvWrong').onclick = () => {
      it.wrong = !it.wrong; edit('wrong');
      if (it.wrong) { it.checked = false; edit('checked'); }
      drawReview();
    };
    row.querySelector('.rvVar').onchange = e => { it.variant = e.target.value; edit('variant'); };
    row.querySelector('.rvQty').onchange = e => { it.qty = Math.max(1, Number(e.target.value) || 1); edit('qty'); };
    const alt = row.querySelector('.rvAlt');
    if (alt) alt.onchange = e => {
      const all = [it.card].concat(it.alts || []), k = Number(e.target.value);
      it.card = all[k]; it.alts = all.filter((_, j) => j !== k); edit('card');
      if (it.wrong) { it.wrong = false; edit('wrong'); }
      drawReview();
    };
  });
  $('#rvClear').onclick = () => dismissReview(r);
  document.querySelectorAll('[name=entryFrom]').forEach(input => input.onchange = () => {
    UI.entryFrom = input.value;
    document.querySelectorAll('[name=entryFrom]').forEach(el => el.parentElement.classList.toggle('on', el.checked));
  });
  $('#rvAdd').onclick = async () => {
    // Only a choice the user could see closes a parcel: orders synced after the list was drawn stay open.
    const receive = !!$('#entryFrom') && UI.entryFrom === 'parcel';
    const pick = r.items.filter(it => it.card && it.checked)
      .map(it => ({ card: it.card, variant: it.variant || 'normal', qty: it.qty || 1, condition: 'NM', binder: 'auto', receive }));
    if (!pick.length) return toast(t('review.nothingChecked'));
    // One "Where to put it?" sheet for the whole batch; cancelling keeps the review as it was.
    const placed = await chooseBinders(pick);
    if (!placed || UI.review !== r) return;
    const { unwished, wishReduced, received } = await addCards(placed);
    track('scan_done');
    if (r.photo) sendTraining(r.photo, { ...cardsLabels(r), outcome: 'added' });
    r.photo = null;
    toast(t('review.added', { n: pick.length }) + (received ? t('review.received', { n: received }) : '') + (unwished ? t('review.unwished', { n: unwished }) : '') + (wishReduced ? t('review.wishReduced', { n: wishReduced }) : ''));
    UI.review = null; UI.bulkText = '';
    rScan();
  };
}

// ---------- Card dialog ----------

function variantOption(value) {
  return `<label><input type="radio" name="cardVariant" value="${esc(value)}" ${value === 'normal' ? 'checked' : ''}><span>${esc(finishLabel(value))}</span></label>`;
}

function cardDlg(c, selection = null) {
  const set = S.setMap.get(c.set_id) || {};
  const mine = S.cards.filter(r => r.card_id === c.id && r.qty > 0);
  const way = comingFor(c).same;
  // Opened from an order: "Received" closes exactly that row. Otherwise a card on the way asks where this copy is from.
  const orderRow = way.find(r => r.uid === selection?.incomingUid);
  const dexNames = dexList(c.dex).map(d => {
    const e = S.dex[d - 1], label = `#${pad4(d)}${e ? ' ' + e[1] : ''}`;
    return `<a href="#dex-${d}" data-pokemon="${d}">${esc(label)}</a>`;
  }).join(', ');
  const binderNow = dexList(c.dex).map(d => S.binderDex.get(d)).find(b => b && b.card_id !== c.id);
  const isDexCard = dexList(c.dex).length > 0;
  const white = whiteBinderKey(c) ? whiteBinder() : null;
  const binderTarget = white || dexList(c.dex).map(binderForDex).find(Boolean);
  // With binders, "I have it" asks where to put the card (the binder sheet); the checkbox stays for a living dex without binders.
  const offerBinder = !liveBinders().length && (isDexCard || (white && !whiteBinderOccupant(c)));
  // Marketplace values are in their own currency, not converted to the display currency.
  const usd = v => Number(v) ? fmtSourceMoney(Number(v), 'USD') : '—';
  const eur = v => Number(v) ? fmtSourceMoney(Number(v)) : '—';
  const big = c.image ? c.image.replace(/\.png$/, '_hires.png').replace(/\/small$/, '/large') : '';
  // Special finishes from the catalog (Poké Ball, Master Ball, stamps …): their own choice and price.
  const special = finishesOf(c).filter(f => f.price);
  openDlg(`
    <div class="card-heading">
      ${c.image ? `<img class="cardimg" src="${esc(big)}" alt="">` : ''}
      <div><h3>${esc(c.name)}</h3>
      <div class="muted"><a href="#sets" id="cardSet">${esc(set.name || c.set_name || setLabel(c))}</a>${set.name || c.set_name ? ' · ' + esc(setLabel(c)) : ''}</div>
      ${S.owned.get(c.id) ? `<div class="own-pill">✓ ${t('filter.owned')} · ${S.owned.get(c.id)}</div>` : `<div class="own-pill none">${t('dex.missing')}</div>`}
      ${showPrices() ? '<strong id="selectedPrice" aria-live="polite"></strong>' : ''}
    </div></div>
    <fieldset class="variant-picker"><legend>${t('card.variant')}</legend>
      ${VARIANT_IDS.map(variantOption).join('')}
      ${special.length ? `<details id="specialVariants"><summary>${t('card.finishes')}</summary>
        <div class="finish-options">${special.map(f => variantOption(f.key)).join('')}</div></details>` : ''}
    </fieldset>
    ${offerBinder ? `<label class="row small" style="margin-bottom:12px"><input type="checkbox" id="fBinder" ${!binderNow && !mine.some(m => m.in_binder || m.binder_id) ? 'checked' : ''}>
      ${esc(binderTarget ? t('card.toNamedBinder', { name: binderTarget.name }) : t('card.toBinder'))}${binderNow ? ` <span class="muted">${esc(t('card.binderNow', { name: binderNow.name, set: binderNow.set_name }))}</span>` : ''}</label>` : ''}
    ${comingHtml(c)}
    ${way.length && !orderRow ? `<div class="entry-ask" role="group" aria-labelledby="entryAsk"><div class="small" id="entryAsk">${t('card.fromAsk')}</div>
      <div class="row"><button class="btn primary" id="bAdd">${t('card.fromLot')}</button><button class="btn" id="bParcel">${t('card.fromParcel')}</button></div></div>`
      : `<button class="btn primary" id="bAdd">${t(orderRow ? 'card.receive' : 'card.haveIt')}</button>`}
    ${wishSpecHtml(c, special)}
    <div class="row card-actions"><button class="btn" id="bWish" aria-pressed="${S.wished.has(c.id)}">${S.wished.has(c.id) ? t('card.inWishlist') : t('card.toWishlist')}</button>
      <button class="btn" onclick="closeDlg()">${t('common.close')}</button>
    </div>
    ${mine.length ? `<div class="owned-list">${mine.map(m => `<div>
      <span>${m.qty} × ${esc(variantName(m.variant))}${m.in_binder || m.binder_id ? `, <b>${esc(locateLabel(locate(m)) || t('card.inBinderLower'))}</b>` : ''}${showPrices() ? `<span class="owned-range muted small">${esc(rangeFull(rangeOf(c, m.variant)))}</span>` : ''}</span>
      <span class="row">${liveBinders().length ? binderSelectHtml(m) : m.in_binder || !isDexCard ? '' : `<button class="btn" data-bind="${esc(m.uid)}">${t('card.toBinder')}</button>`}
      <button class="btn" data-rm="${esc(m.uid)}">−1</button></span></div>`).join('')}</div>` : ''}
    ${showPrices() ? `<section class="price-history" aria-labelledby="histTitle"><h4 id="histTitle">${t('card.history')}</h4>
      <div id="histBox"><div class="muted small">${t('common.loadingShort')}</div></div></section>` : ''}
    <details id="cardReference"><summary>${t('card.reference')}</summary>
    ${set.series || c.series ? `<div class="muted small">${esc(set.series || c.series)}</div>` : ''}
    <div class="muted small">${[c.rarity && `<span class="card-rarity">${esc(c.rarity)}</span>`, dexNames,
      c.illustrator && `${t('card.illustrator')} <a href="#dex" id="cardIllustrator">${esc(c.illustrator)}</a>`].filter(Boolean).join(' · ')}</div>
    ${showPrices() ? `<section class="price-range" id="priceRange" aria-live="polite"></section>
    <table class="prices card-prices">
      <thead><tr><th></th><th scope="col">${t('card.price')}</th><th scope="col">${t('card.reverse')}</th></tr></thead>
      <tbody><tr><th scope="row">Cardmarket</th><td>${eur(c.cm_trend)}</td><td>${eur(c.cm_rev_trend)}</td></tr>
      <tr><th scope="row">TCGplayer</th><td>${usd(c.tcg_market)}</td><td>${usd(c.tcg_rev_market)}</td></tr></tbody>
    </table>
    ${special.length ? `<table class="prices card-prices finish-prices"><caption>${t('card.finishes')}</caption>
      <thead><tr><th></th><th scope="col">Cardmarket</th><th scope="col">TCGplayer</th></tr></thead>
      <tbody>${special.map(f => `<tr><th scope="row">${esc(finishLabel(f.key))}</th><td>${eur(f.price.cm_trend || f.price.cm_avg30)}</td><td>${usd(f.price.tcg_market)}</td></tr>`).join('')}</tbody>
    </table>` : ''}
    ${String(c.prices_at).includes(CM_AMBIGUOUS) ? `<div class="muted small">${t('card.cmExcluded')}${priceOf(c).eur ? ' ' + t('card.tcgEstimate', { price: money(priceOf(c).eur) }) : ''}</div>` : ''}
    ${priceBasisHtml(c, set)}
` : ''}
    </details>`, true);
  const cardImage = $('#dlgBody .cardimg');
  if (cardImage && big !== c.image) cardImage.onerror = () => { cardImage.onerror = null; cardImage.src = c.image; };
  decorateCard($('#dlgBody'), c);
  $('#dlg').dataset.incomingUid = orderRow?.uid || '';
  // Whether the variant was chosen (by the user, a list row or an order) rather than preselected.
  $('#dlg').dataset.variantPicked = selection?.variant && selection.picked !== false ? '1' : '';
  document.querySelectorAll('[name=cardVariant]').forEach(r => r.addEventListener('change', () => { $('#dlg').dataset.variantPicked = '1'; }));
  // A wish for a specific variant: that variant is preselected, so "+1" adds the copy the wish counts.
  const wishedVariant = S.wished.get(c.id)?.variant;
  if (!selection?.variant && wishedVariant && document.querySelector(`[name=cardVariant][value="${CSS.escape(wishedVariant)}"]`)) {
    document.querySelectorAll('[name=cardVariant]').forEach(r => { r.checked = r.value === wishedVariant; });
  }
  if (selection?.variant) {
    document.querySelectorAll('[name=cardVariant]').forEach(r => { r.checked = r.value === selection.variant; });
  }
  if ($('#fBinder') && selection?.binder !== undefined) $('#fBinder').checked = selection.binder;
  // A preselected special finish must remain visible, including with prices hidden.
  const finishes = $('#specialVariants');
  if (finishes) {
    const revealSelection = () => {
      const current = finishes.querySelector('input:checked');
      if (current) finishes.open = true;
      finishes.querySelector('summary').textContent = current ? finishLabel(current.value) : t('card.finishes');
    };
    $('#dlgBody .variant-picker').addEventListener('change', revealSelection);
    revealSelection();
  }
  // The range panel follows the chosen printing: the variant the user views or is about to add.
  const drawRange = () => {
    if (!$('#priceRange')) return;
    const variant = document.querySelector('[name=cardVariant]:checked')?.value || 'normal';
    $('#selectedPrice').textContent = rangeFull(rangeOf(c, variant));
    $('#priceRange').innerHTML = rangePanelHtml(c, variant);
  };
  document.querySelectorAll('[name=cardVariant]').forEach(r => r.addEventListener('change', drawRange));
  drawRange();
  $('#cardSet').onclick = e => { e.preventDefault(); closeDlg(); openSet(c.set_id); };
  if ($('#cardIllustrator')) $('#cardIllustrator').onclick = e => { e.preventDefault(); closeDlg(); openIllustrator(c.illustrator); };
  document.querySelectorAll('[data-pokemon]').forEach(a => a.onclick = e => {
    e.preventDefault(); closeDlg(); openPokemon(a.dataset.pokemon);
  });
  const add = async source => {
    const revision = dialogRevision;
    // From the parcel without a chosen variant: the copy is the ordered variant of the oldest row, not the default one.
    const variant = source.receive && !$('#dlg').dataset.variantPicked ? way[0].variant || 'normal' : document.querySelector('[name=cardVariant]:checked').value;
    const items = await chooseBinders([{ card: c, variant, binder: $('#fBinder')?.checked, ...source }], { title: `${c.name} · ${setLabel(c)}` });
    if (!items || dialogRevision !== revision || !$('#dlg').open) return;
    const place = items[0].target ? liveBinders().find(b => b.uid === items[0].target) || (items[0].target === 'dex' ? dexList(c.dex).map(binderForDex).find(Boolean) : null) : null;
    updateCardDlg(c, () => addCards(items), result => (result?.received ? t('card.received', { name: c.name }) : t(place ? 'card.addedTo' : 'card.added', { name: c.name, binder: place?.name }))
      + (result?.unwished ? t('card.addedUnwished') : result?.wishReduced && S.wished.has(c.id) ? t('card.wishLeft', { n: wishNeed(S.wished.get(c.id)) }) : ''));
  };
  $('#bAdd').onclick = () => add(orderRow ? { incomingUid: orderRow.uid } : {});
  if ($('#bParcel')) $('#bParcel').onclick = () => add({ receive: true });
  const saveSpec = () => updateCardDlg(c, () => setWishSpec(c, { variant: $('#wishVariant').value, qty: $('#wishQty').value }), t('wish.updated'));
  if ($('#wishVariant')) { $('#wishVariant').onchange = saveSpec; $('#wishQty').onchange = saveSpec; }
  $('#bWish').onclick = () => updateCardDlg(c, () => toggleWish(c), S.wished.has(c.id) ? t('card.unwished') : t('card.wished'));
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => updateCardDlg(c, () => removeOne(b.dataset.rm), '−1'));
  document.querySelectorAll('[data-bind]').forEach(b => b.onclick = () => updateCardDlg(c, () => setBinder(b.dataset.bind), t('card.inBinder')));
  document.querySelectorAll('[data-binder-row]').forEach(s => s.onchange = () => updateCardDlg(c, () => assignBinder(s.dataset.binderRow, s.value),
    s.value ? t('card.inBinderNamed', { name: s.selectedOptions[0].textContent.trim() }) : t('card.outOfBinder')));
  if ($('#histBox')) cardHistory(c);
}

/** The price line of the chosen printing: the saved file right away, then a refreshed one. */
async function cardHistory(c) {
  const box = $('#histBox'), revision = dialogRevision;
  let file = await setHistory(c.set_id, false);
  const draw = () => {
    if (dialogRevision !== revision || !box.isConnected) return;
    const variant = document.querySelector('[name=cardVariant]:checked')?.value || 'normal';
    if (variant.includes('.')) { box.innerHTML = `<div class="muted small">${t('history.finish')}</div>`; return; }
    if (!file.data && file.offline) { box.innerHTML = `<div class="muted small">${t('history.unavailable')}</div>`; return; }
    drawHistory(box, cardSeries(file.data, c.id, variant, USD_EUR), file.offline ? t('history.cached') : '');
  };
  document.querySelectorAll('[name=cardVariant]').forEach(r => r.addEventListener('change', draw));
  if (file.data) draw();
  if (file.due) file = await setHistory(c.set_id);
  draw();
}

let valueRun = null;
const valueFiles = new Map();

/** Collection value over three months on the home page: saved files first; the missing ones are fetched one by one in the background. */
async function drawValueHistory() {
  const show = () => {
    const box = $('#valueHistory');
    if (!box || !showPrices()) return;
    const rows = S.cards.filter(r => r.qty > 0).map(r => ({ ...r, set_id: S.byId.get(r.card_id)?.set_id || r.set_id }));
    const { points, missing } = collectionSeries(rows, valueFiles, USD_EUR);
    box.hidden = points.length < 2;
    if (!box.hidden) drawHistory(box.querySelector('.history-box'), points,
      t('history.valueNote') + (missing ? ' ' + t('history.valueMissing', { n: missing }) : ''));
  };
  show();
  // Only one pass at a time: the home page is rendered often. The pause keeps a big collection within the API rate limits.
  valueRun ||= (async () => {
    const sets = [...new Set(S.cards.filter(r => r.qty > 0).map(r => S.byId.get(r.card_id)?.set_id || r.set_id).filter(Boolean))];
    const due = [];
    for (const id of sets) {
      const file = await setHistory(id, false);
      valueFiles.set(id, file.data);
      if (file.due) due.push(id);
    }
    show();
    for (const id of navigator.onLine ? due : []) {
      const file = await setHistory(id);
      if (file.offline) break;
      valueFiles.set(id, file.data);
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (due.length) show();
  })().catch(() => {}).finally(() => { valueRun = null; });
}

/** What an active wish asks for: the variant ('' — any) and how many copies; offline, saved on change. */
function wishSpecHtml(c, special) {
  const w = S.wished.get(c.id);
  if (!w) return '';
  const values = ['', 'normal', 'holo', 'reverse', ...special.map(f => f.key)];
  if (w.variant && !values.includes(w.variant)) values.push(w.variant);
  return `<fieldset class="wish-spec"><legend>${t('wish.want')}</legend>
    <div class="row"><select id="wishVariant" aria-label="${esc(t('wish.variantLabel'))}">${values.map(v =>
      `<option value="${esc(v)}" ${v === (w.variant || '') ? 'selected' : ''}>${esc(v ? finishLabel(v) : t('wish.anyOption'))}</option>`).join('')}</select>
    <label class="wish-qty">${t('wish.qtyLabel')} <input type="number" id="wishQty" min="1" max="99" step="1" inputmode="numeric" value="${wishNeed(w)}"></label></div>
    <div class="muted small">${t('wish.specHint')}</div></fieldset>`;
}

/** The "What the price is based on" block: source, snapshot date, marketplace values, marks and "check" links. */
function priceBasisHtml(c, set) {
  const b = priceBasis(c);
  const eur = v => v ? fmtSourceMoney(v) : '—', usd = v => v ? fmtSourceMoney(v, 'USD') : '—';
  const estimate = priceOf(c).eur, converted = displayCurrencyCode() !== 'EUR' && estimate ? ' · ' + t('price.converted', { price: fmtMoney(estimate) }) : '';
  const day = time => fmtDate(time, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const tags = [b.littleData && ['little', 'price.littleData', 'price.littleDataHint'], b.stale && ['stale', 'price.stale', 'price.staleHint']]
    .filter(Boolean).map(([kind, key, hint]) => `<span class="price-tag price-tag-${kind}" title="${esc(t(hint, { days: STALE_DAYS }))}">${t(key)}</span>`).join('');
  const source = b.source ? esc(b.source) : t('card.noData');
  // The catalog note about an excluded Cardmarket price is in Russian; its meaning is already shown by the card.cmExcluded line.
  const marketDates = String(c.prices_at || '').replace(/CM: неоднозначный[^/]*/, '').replace(/^[\s/]+|[\s/]+$/g, ''); // cyrillic-ok: catalog marker
  return `<details class="price-basis" ${b.littleData || b.stale ? 'open' : ''}><summary>${t('price.basis')}${tags ? ' ' + tags : ''}</summary>
    <dl>
      <dt>${t('price.source')}</dt><dd>${source}${b.snapshot ? ' · ' + t('price.snapshot', { date: esc(day(b.snapshot)) }) : ''}</dd>
      <dt>Cardmarket</dt><dd>${t('price.cmValues', { low: eur(b.cm.low), avg: eur(b.cm.avg30), trend: eur(b.cm.trend) })}</dd>
      <dt>TCGplayer</dt><dd>${t('price.tcgValues', { market: usd(b.tcg.market) })}</dd>
      <dt>${t('price.used')}</dt><dd>${b.used ? t('price.used.' + b.used) + converted : t('price.none')}</dd>
    </dl>
    ${b.littleData ? `<p class="muted small">${t('price.littleDataHint')}</p>` : ''}
    ${b.stale ? `<p class="muted small">${t('price.staleHint', { days: STALE_DAYS })}</p>` : ''}
    ${marketDates ? `<p class="muted small">${t('price.marketDates', { dates: esc(marketDates) })}</p>` : ''}
    <p class="muted small">${t('price.reference')}</p></details>
    <div class="small price-links">${t('price.verify')}
      ${verifyLinks(c, set).map(([name, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${name}${name === 'eBay' ? ' ' + t('price.sold') : ''}</a>`).join(' · ')}</div>`;
}

async function updateCardDlg(c, mutate, message) {
  const revision = dialogRevision, scroll = $('#dlg').scrollTop;
  const selection = { incomingUid: $('#dlg').dataset.incomingUid, variant: document.querySelector('[name=cardVariant]:checked').value,
    picked: !!$('#dlg').dataset.variantPicked, binder: $('#fBinder')?.checked };
  const buttons = [...document.querySelectorAll('#bAdd, #bParcel, #bWish, #wishVariant, #wishQty, [data-rm], [data-bind], [data-binder-row]')];
  buttons.forEach(b => { b.disabled = true; });
  try {
    const result = await mutate(); render(); toast(typeof message === 'function' ? message(result) : message);
    // Do not reopen a dialog the user closed after an async write.
    if ($('#dlg').open && dialogRevision === revision) {
      cardDlg(c, selection); $('#dlg').scrollTop = scroll;
    }
  } catch (error) { toast(t('common.saveFailed', { msg: error.message || error })); }
  finally { buttons.forEach(b => { b.disabled = false; }); }
}

// ---------- Pokédex ----------

function openPokemon(number) { UI.scanMode = 'lookup'; UI.q = String(number); go('scan'); }

/** All cards of an illustrator with progress — the "Illustrators" section of the Pokédex. */
function openIllustrator(name) {
  dexView.section = 'illustrators';
  dexView.entry = illustratorKey(name);
  if (UI.tab === 'dex') rDex(); else go('dex');
  window.scrollTo(0, 0);
}

const DEX_SECTIONS = [
  ['pokemon', 'dex.pokemon'], ['trainers', 'dex.trainers'], ['stadiums', 'dex.stadiums'],
  ['items', 'dex.items'], ['energies', 'dex.energies'], ['illustrators', 'dex.illustrators'],
];
const DEX_SUBTYPES = {
  items: [['item', 'dex.item'], ['tool', 'dex.tool']],
  energies: [['basicEnergy', 'dex.basicEnergy'], ['specialEnergy', 'dex.specialEnergy']],
};

function rDex() {
  const section = dexView.section;
  const sections = `<div class="chips dex-sections" role="group" aria-label="${esc(t('dex.sections'))}">${chipsHtml(DEX_SECTIONS, section, 'dex-section')}</div>`;
  if (section === 'pokemon') drawPokemonDex(sections);
  else drawThematicDex(sections);
  document.querySelectorAll('[data-dex-section]').forEach(button => {
    const selected = button.dataset.dexSection === section;
    button.setAttribute('aria-pressed', selected);
    button.onclick = () => {
      dexView.section = button.dataset.dexSection;
      dexView.entry = null;
      rDex();
      document.querySelector('[data-dex-section="' + dexView.section + '"]').focus();
    };
  });
}

/** The value of a species above its cards: the median, the place among species, the dearest card, the expensive ones, the user's copies. */
function speciesHtml(dex) {
  const v = showPrices() && speciesStats().get(dex);
  if (!v) return '';
  const mine = mySpecies().get(dex), entry = S.dex.find(d => d[0] === dex), card = v.top.card;
  const myValue = !mine ? t('dex.missing') : [mine.eur ? fmtMoney(mine.eur) : '', t('view.copiesCount', { n: mine.copies }),
    mine.unpriced ? t('range.noPrice', { n: mine.unpriced }) : ''].filter(Boolean).join(' · ');
  return `<section class="card-box species-value" aria-label="${esc(t('species.typical'))}">
    <div class="muted small">#${pad4(dex)}${entry ? ' ' + esc(entry[1]) : ''} · ${t('species.typical')}</div>
    <div class="species-main"><strong class="big">${fmtMoney(v.median)}</strong> <span>${t('species.rank', { n: v.rank, total: speciesStats().size })}</span></div>
    <div class="muted small">${t('species.hint')}</div>
    <dl><div><dt>${t('species.top')}</dt><dd><button type="button" class="species-top" id="speciesTop">${esc(card.name)} · ${esc(setLabel(card))}</button> <b>${fmtMoney(v.top.eur)}</b></dd></div>
      <div><dt>${t('species.over', { price: fmtMoney(overEur()) })}</dt><dd><b>${t('species.of', { n: v.over, total: v.priced })}</b></dd></div>
      <div><dt>${t('species.mine')}</dt><dd><b>${myValue}</b></dd></div></dl>
    <div class="muted small">${[v.priced < v.total ? t('species.priced', { n: v.priced, total: v.total }) : '',
      v.old ? t('species.old', { n: v.old, days: STALE_DAYS }) : ''].filter(Boolean).join(' · ')}</div>
  </section>`;
}

const DEX_SORT_LABELS = { number: 'set.sortNumber', high: 'dex.sortHigh', low: 'dex.sortLow', top: 'dex.sortTop', mine: 'dex.sortMine' };

function drawPokemonDex(sections) {
  const own = S.dex.filter(d => S.dexQty.get(d[0])).length;
  let gens = '';
  for (let g = 1; g <= 9; g++) {
    const list = S.dex.filter(d => d[2] === g), have = list.filter(d => S.dexQty.get(d[0])).length;
    gens += `<div class="stat-row"><span>Gen ${g}</span><div class="bar"><i style="width:${pct(have, list.length)}%"></i></div>
      <span class="n">${have}/${list.length}</span></div>`;
  }
  const f = UI.dexF;
  $('#view').innerHTML = sections + `
    <details class="dex-summary"><summary>${t('home.gen')} <span>${t('home.dexOf', { own, n: S.dex.length })}</span></summary>
      <div class="bar" style="margin:8px 0"><i style="width:${pct(own, S.dex.length)}%"></i></div>
      ${gens}
      <div class="row" style="margin-top:10px"><select id="mGen" aria-label="${esc(t('home.gen'))}"><option value="0">${t('home.allGens')}</option>
        ${GENS.slice(1).map((n, i) => `<option value="${i + 1}">Gen ${i + 1}, ${n}</option>`).join('')}</select>
        <button class="btn" id="mCopy">${t('home.copyMissing')}</button></div>
    </details>
    <div class="row"><input type="search" id="dq" placeholder="${esc(t('dex.placeholder'))}" aria-label="${esc(t('dex.placeholder'))}" value="${esc(f.q)}" style="flex:1">
      <select id="dg" aria-label="${esc(t('home.gen'))}"><option value="0">${t('filter.all')}</option>${GENS.slice(1).map((n, i) => `<option value="${i + 1}" ${f.gen === i + 1 ? 'selected' : ''}>Gen ${i + 1}</option>`).join('')}</select></div>
    <div class="chips">${chipsHtml([['all', 'filter.all'], ['miss', 'filter.missing'], ['own', 'filter.owned'], ['nobinder', 'filter.noBinder']], f.mode, 'm')}</div>
    ${showPrices() ? `<div class="row dex-sort"><select id="dexSort" aria-label="${esc(t('dex.sortLabel'))}">${DEX_SORTS.map(k =>
      `<option value="${k}" ${f.sort === k ? 'selected' : ''}>${t(DEX_SORT_LABELS[k])}</option>`).join('')}</select></div>` : ''}
    <div id="dlist"></div>`;
  $('#mCopy').onclick = () => {
    const g = Number($('#mGen').value);
    const miss = S.dex.filter(d => !S.dexQty.get(d[0]) && (!g || d[2] === g)).map(d => `#${pad4(d[0])} ${d[1]}`);
    copy(miss.join('\n'), t('home.copiedSpecies', { n: miss.length }));
  };
  $('#dq').oninput = e => { f.q = e.target.value; drawDex(); };
  $('#dg').onchange = e => { f.gen = Number(e.target.value); drawDex(); };
  if ($('#dexSort')) $('#dexSort').onchange = e => { f.sort = e.target.value; drawDex(); };
  document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { f.mode = b.dataset.m; rDex(); });
  drawDex();
}

function drawDex() {
  const f = UI.dexF, q = f.q.trim().toLowerCase();
  const extras = dexWithExtras(), inBinder = n => S.binderDex.get(n) || extras.has(n);
  // With prices hidden there is no value on the tiles and no order by it.
  const values = showPrices() ? speciesStats() : null, sort = values ? f.sort : 'number';
  const mine = sort === 'mine' ? mySpecies() : new Map();
  const tileValue = n => {
    const eur = sort === 'mine' ? mine.get(n)?.eur : sort === 'top' ? values.get(n)?.top.eur : values.get(n)?.median;
    return `<span class="dx-value">${eur ? fmtMoney(eur) : sort === 'mine' ? '—' : t('price.none')}</span>`;
  };
  const list = sortSpecies(S.dex.filter(d => {
    const own = S.dexQty.get(d[0]);
    if (f.gen && d[2] !== f.gen) return false;
    if (f.mode === 'miss' && own) return false;
    if (f.mode === 'own' && !own) return false;
    if (f.mode === 'nobinder' && (!own || inBinder(d[0]))) return false;
    return !q || d[1].toLowerCase().includes(q) || String(d[0]) === q.replace(/^#?0*/, '');
  }), sort, values, mine);
  $('#dlist').innerHTML = `<div class="muted" style="margin-bottom:8px">${t('dex.count', { n: list.length })}${values ? ' · ' + t(sort === 'mine' ? 'dex.showsMine' : sort === 'top' ? 'dex.showsTop' : 'dex.showsMedian') : ''}</div>
    <div class="dexgrid">${list.map(d => `<div class="dx ${S.dexQty.get(d[0]) ? 'own' : ''}" data-n="${d[0]}">
      <b>#${pad4(d[0])}${S.dexQty.get(d[0]) ? ', ' + S.dexQty.get(d[0]) : ''}${inBinder(d[0]) ? ', ' + t('common.binderShort') : ''}</b>${esc(d[1])}${values ? tileValue(d[0]) : ''}</div>`).join('')}</div>`;
  document.querySelectorAll('.dx').forEach(el => el.onclick = () => openPokemon(el.dataset.n));
}

function drawThematicDex(sections) {
  const section = dexView.section;
  if (!dexView.filters.has(section)) dexView.filters.set(section, { q: '', mode: 'all', kind: 'all' });
  const f = dexView.filters.get(section);
  const groups = thematicDex(S.catalog, section);
  const entry = groups.find(group => group.key === dexView.entry);
  if (entry) {
    const order = cards => cards.slice().sort((a, b) =>
      (S.setMap.get(b.set_id)?.release || '').localeCompare(S.setMap.get(a.set_id)?.release || '') ||
      a.set_id.localeCompare(b.set_id) || String(a.number).localeCompare(String(b.number), 'en', { numeric: true }));
    const cards = order(entry.cards), team = order(entry.team);
    $('#view').innerHTML = sections + `<button class="btn" id="dexBack">← ${t(DEX_SECTIONS.find(([key]) => key === section)[1])}</button>
      <h2 class="page-title dex-entry-title">${esc(entry.name)}</h2>
      ${latestRelease(entry.cards)}
      ${entry.uncatalogedCharacter ? `<p class="muted">${t('dex.unknownCharacter')}</p>` : ''}
      <div class="grid" id="dexEditions">${cards.map(tile).join('')}</div>
      ${team.length ? `<h2>${t('dex.team')}</h2><div class="grid" id="dexTeam">${team.map(tile).join('')}</div>` : ''}`;
    $('#dexBack').onclick = () => {
      dexView.entry = null;
      rDex();
      const previous = [...document.querySelectorAll('[data-dex-entry]')].find(button => button.dataset.dexEntry === entry.key);
      previous?.focus();
    };
    bindLatest($('#view'));
    bindTiles($('#dexEditions'), cards);
    if (team.length) bindTiles($('#dexTeam'), team);
    return;
  }

  const subtypeFilters = DEX_SUBTYPES[section];
  $('#view').innerHTML = sections +
    `<input type="search" id="themedDexQuery" class="dex-search" aria-label="${esc(t(section === 'illustrators' ? 'dex.searchIllustrator' : 'dex.search'))}" placeholder="${esc(t(section === 'illustrators' ? 'dex.searchIllustrator' : 'dex.search'))}" value="${esc(f.q)}">
    ${subtypeFilters ? `<div class="chips" role="group" aria-label="${esc(t('dex.subtype'))}">${chipsHtml([['all', 'filter.all'], ...subtypeFilters], f.kind, 'dex-kind')}</div>` : ''}
    <div class="chips" role="group" aria-label="${esc(t('dex.availability'))}">${chipsHtml([['all', 'filter.all'], ['own', 'filter.owned'], ['miss', 'dex.missing']], f.mode, 'dex-mode')}</div>
    <p id="dexIncomplete" class="muted small" hidden>${t(section === 'illustrators' ? 'dex.illustratorsPending' : 'dex.incomplete')}</p><div id="themedDexList"></div>`;
  let lastCatalog, entries = groups;
  const draw = () => {
    if (lastCatalog !== S.catalog) {
      if (lastCatalog) entries = thematicDex(S.catalog, section);
      lastCatalog = S.catalog;
      const type = section === 'energies' ? 'energy' : 'trainer';
      $('#dexIncomplete').hidden = section === 'illustrators' ? lastCatalog.some(card => card.illustrator)
        : !lastCatalog.some(card => foldName(card.supertype) === type && !card.dex_kind);
    }
    const q = foldName(f.q);
    const byKind = entries.filter(group => f.kind === 'all' || group.kind === f.kind).map(group => ({
      ...group, have: group.cards.filter(card => S.owned.get(card.id)).length,
    }));
    const positions = byKind.filter(group => !group.uncatalogedCharacter);
    const have = positions.filter(group => group.have).length;
    const list = byKind.filter(group => (f.mode === 'all' ||
      (f.mode === 'own' ? group.have : !group.have && !group.uncatalogedCharacter)) &&
      (!q || foldName(group.name).includes(q) || group.cards.some(card => foldName(card.name).includes(q))));
    $('#themedDexList').innerHTML = `
      <p class="muted small">${t('dex.progress', { have, total: positions.length })}</p>
      ${list.length ? `<div class="dexgrid thematic-dex-grid">${list.map(group =>
        `<button class="dx${group.have ? ' own' : ''}" data-dex-entry="${esc(group.key)}"><b>${esc(group.name)}</b>
          <span>${group.uncatalogedCharacter ? esc(t('dex.unattributed')) : `${group.have}/${group.cards.length} ${t(section === 'illustrators' ? 'dex.cardsShort' : 'dex.editions')}`}</span>
        </button>`).join('')}</div>` : `<div class="empty">${t('dex.noMatches')}</div>`}`;
    document.querySelectorAll('[data-dex-entry]').forEach(button => button.onclick = () => {
      dexView.entry = button.dataset.dexEntry;
      rDex();
      window.scrollTo(0, 0);
      $('#dexBack').focus();
    });
  };
  $('#themedDexQuery').oninput = event => { f.q = event.target.value; draw(); };
  for (const filter of ['kind', 'mode']) {
    document.querySelectorAll('[data-dex-' + filter + ']').forEach(button => {
      const value = button.getAttribute('data-dex-' + filter);
      button.setAttribute('aria-pressed', f[filter] === value);
      button.onclick = () => {
        f[filter] = value;
        rDex();
        document.querySelector('[data-dex-' + filter + '="' + value + '"]').focus();
      };
    });
  }
  draw();
}

// ---------- Sets ----------

function rSets() {
  if (purchase.open && !showPrices()) purchase.open = false;
  if (purchase.open) return rPurchases();
  if (UI.openSet) return drawSet();
  const f = UI.setsF;
  $('#view').innerHTML = `<div class="row section-heading"><h2 class="page-title">${t('sets.title')}</h2>${showPrices() ? `<button class="btn" id="purchaseOpen">${t('purchase.title')}</button>` : ''}</div>
    <p class="page-intro">${t('sets.count', { n: S.sets.length })}</p><input type="search" id="tq" placeholder="${esc(t('sets.placeholder'))}" aria-label="${esc(t('sets.placeholder'))}" value="${esc(f.q)}" style="width:100%">
    <div class="chips"><button class="chip ${f.started ? '' : 'on'}" data-st="0">${t('filter.all')}</button>
      <button class="chip ${f.started ? 'on' : ''}" data-st="1">${t('sets.started')}</button></div><div id="tlist"></div>`;
  $('#tq').oninput = e => { f.q = e.target.value; drawSets(); };
  if ($('#purchaseOpen')) $('#purchaseOpen').onclick = () => openPurchases();
  document.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { f.started = b.dataset.st === '1'; rSets(); });
  drawSets();
}

function drawSets() {
  const f = UI.setsF, q = f.q.trim().toLowerCase(), sp = ownedBySet();
  const list = S.sets.filter(s => (!f.started || sp.get(s.id)) &&
    (!q || [s.name, s.series, s.code, s.id].join(' ').toLowerCase().includes(q)));
  let html = '', series = null;
  list.forEach(s => {
    if (s.series !== series) { series = s.series; html += `<h2>${esc(series)}</h2>`; }
    html += setRow(s, sp.get(s.id));
  });
  $('#tlist').innerHTML = html || `<div class="empty">${t('sets.none')}</div>`;
  bindSetRows();
}

function openSet(id) {
  purchase.open = false;
  UI.openSet = { id, mode: 'all', sort: 'number', view: 'cards' };
  if (UI.tab !== 'sets') go('sets'); else drawSet();
}

function isMainCard(card, set) {
  // Standalone promo sets and galleries can consist entirely of prefixed numbers.
  const number = String(card.number);
  const numbered = /^\d+$/.test(number) ? number :
    (/promo/i.test(set.name) || set.total === set.printed) && number.match(/^[a-z]+(\d+)$/i)?.[1];
  return !!numbered && Number(numbered) <= set.printed;
}

function drawSet() {
  const o = UI.openSet, s = S.setMap.get(o.id) || { name: o.id, printed: 0, total: 0 };
  const all = setCards_(o.id);
  const main = all.filter(c => isMainCard(c, s));
  const have = all.filter(c => S.owned.get(c.id)), haveMain = main.filter(c => S.owned.get(c.id));
  const need = c => !S.owned.get(c.id);
  const list = all.filter(c => o.mode === 'all' || (o.mode === 'miss' ? need(c) : S.owned.get(c.id)));
  if (o.sort === 'price' && !showPrices()) o.sort = 'number';
  if (o.sort === 'price') list.sort((a,b) => priceOf(b).eur-priceOf(a).eur || String(a.number).localeCompare(String(b.number),undefined,{numeric:true}));
  const missing = main.filter(need);
  const prices = missing.map(c => priceOf(c).eur).filter(price => price > 0);
  const cost = fmtMoney(prices.reduce((sum, price) => sum + price, 0));
  let estimate = t('set.noMissing');
  if (missing.length && !prices.length) estimate = t('set.noPrices');
  else if (prices.length === missing.length && missing.length) estimate = t('set.estimate', { cost });
  else if (prices.length) estimate = t('set.partialEstimate', { cost, priced: prices.length, total: missing.length });
  const setValue = all.reduce((a, c) => a + priceOf(c).eur, 0);
  const rel = String(s.release || '').match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  const relDate = rel ? fmtDate(new Date(+rel[1], +rel[2] - 1, +rel[3]), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  // Without a single price the total is not shown: "€0.00" would read as a price.
  const infoLine = setValue > 0 && showPrices()
    ? (relDate ? t('set.info', { date: relDate, value: fmtMoney(setValue) }) : t('set.infoValue', { value: fmtMoney(setValue) }))
    : relDate ? t('set.infoDate', { date: relDate }) : '';
  const chip = (k, key) => `<button class="chip ${o.mode === k ? 'on' : ''}" data-sm="${k}">${t(key)}</button>`;
  // Master set: all cards of the set × finishes of the base and master tiers (finishes.js); without finish data — as before.
  const ids = new Set(all.map(c => c.id)), variants = new Map();
  S.cards.forEach(r => { if (r.qty > 0 && ids.has(r.card_id)) variants.set(r.card_id, [...(variants.get(r.card_id) || []), r.variant || 'normal']); });
  const master = masterProgress(all, variants);
  const masterOn = master.known > 0;
  if (!masterOn) o.view = 'cards';
  // The "missing / owned" filter in the master set works by slots: an owned card may still lack its Poké Ball.
  const slots = o.view !== 'master' ? [] : all.flatMap(c => [...ownedSlots(c, variants.get(c.id) || [])]
    .map(([key, owned]) => ({ c, key, owned })))
    .filter(x => o.mode === 'all' || (o.mode === 'miss' ? !x.owned : x.owned));
  if (o.view === 'master' && o.sort === 'price') slots.sort((a, b) => priceOf(b.c, b.key).eur - priceOf(a.c, a.key).eur);
  const viewChip = (k, key) => `<button class="chip ${o.view === k ? 'on' : ''}" data-sv="${k}" aria-pressed="${o.view === k}">${t(key)}</button>`;
  $('#view').innerHTML = `<div class="row" style="margin-bottom:8px"><button class="btn" id="back">← ${t('sets.title')}</button><b style="flex:1">${esc(s.name)}</b></div>
    <div class="card-box set-summary"><div class="row" style="justify-content:space-between">
      <div class="big">${haveMain.length}<span class="muted"> / ${s.printed}</span></div>
      <div class="row"><button class="btn" id="copyMiss">${t('set.missing')}</button>
        ${isBoosterCandidate(s) && showPrices() ? `<button class="btn" id="purchaseOpen">${t('set.rateBooster')}</button>` : ''}</div></div>
      ${infoLine ? `<div class="muted small" style="margin-top:8px">${infoLine}</div>` : ''}
      <div class="muted small" style="margin-top:4px">${t('set.withSecrets', { have: have.length, total: s.total })}${showPrices() ? ' · ' + estimate : ''}</div>
      <div class="bar" style="margin-top:8px"><i style="width:${pct(haveMain.length, s.printed)}%"></i></div>
      ${masterOn ? `<div class="muted small master-line" style="margin-top:8px">${t('set.master', { have: master.have, total: master.total })}${master.known < all.length ? ' · ' + t('set.masterPartial', { n: master.known, total: all.length }) : ''}</div>
      <div class="bar master-bar" style="margin-top:4px"><i style="width:${pct(master.have, master.total)}%"></i></div>` : ''}</div>
    ${masterOn ? `<div class="chips set-view" role="group" aria-label="${esc(t('set.viewLabel'))}">${viewChip('cards', 'set.viewCards')}${viewChip('master', 'set.viewMaster')}</div>` : ''}
    <div class="set-controls"><div class="chips">${chip('all', 'filter.all')}${chip('miss', 'filter.missing')}${chip('own', 'filter.owned')}</div>
      <select id="setSort" aria-label="${t('set.sortLabel')}"><option value="number" ${o.sort !== 'price' ? 'selected' : ''}>${t('set.sortNumber')}</option>${showPrices() ? `<option value="price" ${o.sort === 'price' ? 'selected' : ''}>${t('set.sortPrice')}</option>` : ''}</select></div>
    <div class="grid" id="sgrid">${o.view === 'master' ? slots.map(finishTile).join('') : list.map(tile).join('')}</div>`;
  $('#back').onclick = () => { UI.openSet = null; rSets(); };
  document.querySelectorAll('[data-sv]').forEach(b => b.onclick = () => { o.view = b.dataset.sv; drawSet(); $('[data-sv="' + o.view + '"]')?.focus(); });
  const purchaseButton = $('#purchaseOpen');
  if (purchaseButton) purchaseButton.onclick = () => openPurchases(o.id);
  document.querySelectorAll('[data-sm]').forEach(b => b.onclick = () => { o.mode = b.dataset.sm; drawSet(); });
  $('#setSort').onchange = e => { o.sort=e.target.value; drawSet(); };
  if (o.view === 'master') $('#sgrid').querySelectorAll('[data-slot]').forEach(el => el.onclick = () => {
    const x = slots[Number(el.dataset.slot)];
    cardDlg(x.c, x.key === '*' ? null : { variant: x.key });
  });
  else bindTiles($('#sgrid'), list);
  $('#copyMiss').onclick = () => {
    copy(missing.map(c => `${s.code || s.id} ${c.number} ${c.name}${showPrices() && priceOf(c).eur ? ' — ' + money(priceOf(c).eur) : ''}`).join('\n'),
      t('set.copiedMissing', { n: missing.length }) + (showPrices() ? ' · ' + estimate : ''));
  };
}

// ---------- Wishlist ----------

// The "On the way" tab exists only while the user has orders: rows come from the spreadsheet or older versions.
const hasOrders = () => S.incoming.some(r => !r.deleted);
const wishTabs = () => {
  const n = copiesInTransit(S.incoming);
  return !hasOrders() ? '' : `<div class="chips" style="margin-top:0">${[['wish', t('nav.wish')], ['incoming', t('inc.tab') + (n ? ' · ' + n : '')]].map(([k, label]) =>
    `<button class="chip ${UI.wishView === k ? 'on' : ''}" aria-pressed="${UI.wishView === k}" data-wview="${k}">${label}</button>`).join('')}</div>`;
};
const bindWishTabs = () => document.querySelectorAll('[data-wview]').forEach(b => b.onclick = () => { UI.wishView = b.dataset.wview; UI.incConfirm = ''; rWish(); });

function rWish() {
  if (UI.wishView === 'incoming' && hasOrders()) return rIncoming();
  const rows = S.wishlist.filter(w => !w.deleted).map(w => {
    const c = S.byId.get(w.card_id), need = wishNeed(w);
    // A variant wish counts only copies of that variant; an old "any variant, 1" wish keeps its meaning.
    const owned = w.variant ? S.cards.filter(r => r.card_id === w.card_id && r.qty > 0 && wishMatches(w, r.variant)).reduce((a, r) => a + r.qty, 0)
      : S.owned.get(w.card_id) || 0;
    // "Already owned" only for a plain wish (any variant, one copy); a specific wish is open until matching copies are added.
    const have = !w.variant && need === 1 ? owned : 0;
    return { w, c, p: priceOf(c, w.variant || 'normal'), need, owned, have, left: need };
  });
  const setOrder = new Map(S.sets.map((s, i) => [s.id, i]));
  const byNumber = (a, b) => String(a.w.number).localeCompare(String(b.w.number), undefined, { numeric: true });
  if (UI.wishSort === 'price' && !showPrices()) UI.wishSort = 'set';
  if (UI.wishSort === 'price') rows.sort((a, b) => b.p.eur - a.p.eur || byNumber(a, b));
  else if (UI.wishSort === 'set') rows.sort((a, b) => (setOrder.get(a.w.set_id) ?? 1e9) - (setOrder.get(b.w.set_id) ?? 1e9) || byNumber(a, b));
  else rows.sort((a, b) => Number(b.w.added_at) - Number(a.w.added_at));
  const need = rows.filter(r => !r.have && r.left > 0);
  const total = need.reduce((a, r) => a + r.p.eur * r.left, 0), unpriced = need.filter(r => !r.p.eur).length;
  const copies = need.reduce((a, r) => a + r.left, 0);
  const label = r => r.c ? setLabel(r.c) : `${r.w.set_name || r.w.set_id} ${r.w.number}`;
  const spec = r => r.w.variant || r.need > 1 ? t('wish.need', { n: r.need, variant: r.w.variant ? variantName(r.w.variant) : t('wish.any') }) : '';
  $('#view').innerHTML = `<h2 class="page-title">${t('nav.wish')}</h2>${wishTabs()}
    <div class="card-box wish-summary"><div><div class="big">${showPrices() ? fmtMoney(total) : copies}</div>
      <div class="muted small">${t('wish.toBuy', { n: copies })}${unpriced && showPrices() ? t('common.unpriced', { n: unpriced }) : ''}${rows.length - need.length ? t('wish.alreadyHave', { n: rows.length - need.length }) : ''}</div></div>
      ${need.length ? `<button class="btn" id="wishCopy">${t('common.copy')}</button>` : ''}</div>
    <div class="chips">${chipsHtml([...(showPrices() ? [['price', 'sort.value']] : []), ['set', 'sort.set'], ['new', 'sort.new']], UI.wishSort, 'wsort')}</div>
    <div class="card-box list">${rows.length ? rows.map((r, i) => `
      <div class="li wish-li" data-w="${i}"><img loading="lazy" src="${esc(r.w.image || (r.c && r.c.image))}" alt="">
        <div><b>${esc(r.w.name)}</b><div class="muted">${esc(label(r))}${Number(r.w.max_price) ? esc(t('wish.upTo', { price: money(r.w.max_price) })) : ''}${r.w.note ? `, ${esc(r.w.note)}` : ''}</div>
          ${spec(r) ? `<div class="wish-spec-line">${esc(spec(r))}${!r.have && r.owned ? esc(t('wish.ownedVariant', { n: r.owned })) : ''}</div>` : ''}
          ${r.have ? `<div class="wish-have">${t('wish.have')}${r.have > 1 ? ' ' + r.have : ''}</div>` : ''}</div>
        <div class="num">${!showPrices() ? '' : r.p.eur ? (r.p.src === 'TCG≈' ? '≈ ' : '') + money(r.p.eur) : '—'}</div>
        <button class="icon-btn wish-rm" data-wrm="${i}" aria-label="${esc(t('wish.removeNamed', { name: r.w.name }))}" title="${esc(t('wish.remove'))}">×</button></div>`).join('')
      : `<div class="empty">${t('wish.empty')}</div>`}</div>`;
  bindWishTabs();
  document.querySelectorAll('[data-wsort]').forEach(b => b.onclick = () => { UI.wishSort = b.dataset.wsort; rWish(); });
  document.querySelectorAll('.wish-li').forEach(el => el.onclick = e => {
    if (e.target.closest('[data-wrm]')) return;
    const r = rows[Number(el.dataset.w)];
    if (r.c) cardDlg(r.c); else toast(t('card.notInCatalog', { name: r.w.name }));
  });
  document.querySelectorAll('[data-wrm]').forEach(b => b.onclick = async () => {
    const r = rows[Number(b.dataset.wrm)];
    b.disabled = true;
    try { await setWish(r.c || { id: r.w.card_id }, false); toast(t('wish.removed', { name: r.w.name })); }
    catch (error) { toast(t('common.saveFailed', { msg: error.message || error })); }
    if (UI.tab === 'wish') rWish();
  });
  if ($('#wishCopy')) $('#wishCopy').onclick = () => copy(need.map(r => `${r.left > 1 ? r.left + '× ' : ''}${label(r)} ${r.w.name}${r.w.variant ? ' (' + variantName(r.w.variant) + ')' : ''}${showPrices() && r.p.eur ? ' — ' + money(r.p.eur) : ''}`).join('\n'),
    copiedMessage(copies, total));
}

// ---------- In transit ----------

/** A "YYYY-MM-DD" date — short, per language (Dec 28); anything else as is. */
const etaText = v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v + 'T12:00:00', { day: 'numeric', month: 'short' }) : v;

/** Orders with cards in transit; received orders go last. */
function incomingOrders() {
  const orders = new Map();
  S.incoming.filter(r => !r.deleted).forEach(r => {
    const o = orders.get(r.order_id) || { id: r.order_id, shop: '', eta: '', rows: [], left: 0, qty: 0, cost: 0, added: 0 };
    const c = S.byId.get(r.card_id), left = inTransit(r);
    o.rows.push({ r, c, left });
    o.left += left; o.qty += Number(r.qty) || 0;
    o.cost += (r.price_eur !== '' && r.price_eur != null ? Number(r.price_eur) : showPrices() ? priceOf(c, r.variant).eur : 0) * left;
    o.shop ||= r.shop; o.eta = [o.eta, r.eta].filter(Boolean).sort().pop() || '';
    o.added = Math.max(o.added, Number(r.added_at) || 0);
    orders.set(r.order_id, o);
  });
  return [...orders.values()].sort((a, b) => (!b.left - !a.left) || b.added - a.added);
}

function rIncoming() {
  const orders = incomingOrders(), open = orders.filter(o => o.left), done = orders.filter(o => !o.left);
  const left = open.reduce((a, o) => a + o.left, 0), cost = open.reduce((a, o) => a + o.cost, 0);
  const label = x => x.c ? setLabel(x.c) : `${x.r.set_name || x.r.set_id} ${x.r.number}`;
  const orderHtml = (o, k) => {
    const rows = o.view;
    return `<div class="card-box inc-order"><div class="row inc-head"><div style="flex:1"><b>${esc(o.id)}</b>
        <div class="muted small">${[o.shop, o.left ? t('inc.left', { left: o.left, qty: o.qty }) : t('inc.got', { n: o.qty }), o.eta && o.left ? t('inc.eta', { date: etaText(o.eta) }) : '', o.cost ? fmtMoney(o.cost) : ''].filter(Boolean).map(esc).join(' · ')}</div></div>
      ${o.left ? `<button class="btn" data-icopy="${k}">${t('common.copy')}</button>
        <button class="btn primary" data-iall="${k}">${UI.incConfirm === o.id ? t('inc.confirmTap', { n: o.left }) : t('inc.receiveAll')}</button>` : ''}</div>
      <div class="list">${rows.map((x, i) => `<div class="li inc-li" data-io="${k}" data-ii="${i}"><img loading="lazy" src="${esc(x.r.image || (x.c && x.c.image))}" alt="">
        <div><b>${esc(x.r.name)}</b><div class="muted">${esc(label(x))}${x.r.variant !== 'normal' ? ', ' + esc(variantName(x.r.variant)) : ''}${x.left > 1 ? ' × ' + x.left : ''}</div>
          ${S.owned.get(x.r.card_id) ? `<div class="wish-have">${t('wish.have')}</div>` : ''}</div>
        <div class="num">${x.r.price_eur !== '' && x.r.price_eur != null ? money(x.r.price_eur) : showPrices() ? money(priceOf(x.c, x.r.variant).eur) || '—' : ''}</div></div>`).join('')}</div></div>`;
  };
  const shown = open.concat(done);
  // An open order shows only what is still on the way; a received one shows everything. Order: set, number.
  shown.forEach(o => { o.view = o.rows.filter(x => x.left || !o.left).sort((a, b) => String(a.r.set_id).localeCompare(String(b.r.set_id)) ||
    String(a.r.number).localeCompare(String(b.r.number), undefined, { numeric: true })); });
  $('#view').innerHTML = `<h2 class="page-title">${t('nav.wish')}</h2>${wishTabs()}
    <div class="card-box wish-summary"><div><div class="big">${t('inc.summary', { n: left })}</div>
      <div class="muted small">${[t('inc.orders', { n: open.length }), cost ? fmtMoney(cost) : ''].filter(Boolean).join(' · ')}</div></div></div>
    ${shown.map(orderHtml).join('')}`;
  bindWishTabs();
  const rowAt = (k, i) => shown[Number(k)].view[Number(i)];
  document.querySelectorAll('.inc-li').forEach(el => el.onclick = () => {
    const x = rowAt(el.dataset.io, el.dataset.ii);
    if (x.c) cardDlg(x.c, { variant: x.r.variant, incomingUid: x.left ? x.r.uid : null }); else toast(t('card.notInCatalog', { name: x.r.name }));
  });
  document.querySelectorAll('[data-icopy]').forEach(b => b.onclick = () => {
    const o = shown[Number(b.dataset.icopy)], rows = o.rows.filter(x => x.left);
    copy(rows.map(x => `${label(x)} ${x.r.name}${x.left > 1 ? ' x' + x.left : ''}`).join('\n'), copiedMessage(o.left, o.cost));
  });
  // "Received all" takes two taps: adds all remaining cards of the order to the collection, filling empty binder slots.
  document.querySelectorAll('[data-iall]').forEach(b => b.onclick = async () => {
    const o = shown[Number(b.dataset.iall)];
    if (UI.incConfirm !== o.id) { UI.incConfirm = o.id; return rIncoming(); }
    UI.incConfirm = ''; b.disabled = true;
    const items = o.rows.filter(x => x.left && x.c).map(x => ({ card: x.c, variant: x.r.variant, qty: x.left, incomingUid: x.r.uid, condition: 'NM', binder: 'auto' }));
    try { const { received } = await addCards(items); toast(t('inc.receivedAll', { n: received })); }
    catch (error) { toast(t('common.saveFailed', { msg: error.message || error })); }
    if (UI.tab === 'wish') rWish();
  });
}

// ---------- Purchase evaluation ----------

async function openPurchases(setId) {
  await loadBoosterCompare();
  if (setId) { purchase.mode = 'packs'; addBoosterSet(setId); }
  purchase.open = true;
  rPurchases();
  window.scrollTo(0, 0);
}

function rPurchases() {
  $('#view').innerHTML = `<div class="row section-heading">
    <h2 class="page-title">${t('purchase.title')}</h2><button class="btn" id="purchaseBack">← ${UI.openSet ? t('purchase.backToSet') : t('sets.title')}</button></div>
    <div class="chips" aria-label="${esc(t('purchase.kind'))}">
      ${[['packs', 'purchase.packs'], ['lot', 'purchase.lot']].map(([id, key]) =>
        `<button class="chip ${purchase.mode === id ? 'on' : ''}" aria-pressed="${purchase.mode === id}" data-purchase-mode="${id}">${t(key)}</button>`).join('')}
    </div><div id="purchasePanel"></div>`;
  $('#purchaseBack').onclick = () => { purchase.open = false; rSets(); };
  document.querySelectorAll('[data-purchase-mode]').forEach(button => {
    button.onclick = () => { purchase.mode = button.dataset.purchaseMode; rPurchases(); };
  });
  if (purchase.mode === 'packs') drawBoosterComparison($('#purchasePanel'), { priceOf, usdEur: USD_EUR,
    renderCards: (el, list) => { el.innerHTML = `<div class="grid">${list.map(tile).join('')}</div>`; bindTiles(el, list); } }); else drawLotForm();
}

function speciesNames(ids) {
  const names = new Map(S.dex.map(([id, name]) => [Number(id), name]));
  return [...ids].sort((a, b) => a - b).map(id => names.get(id) || '#' + id).join(', ');
}

function drawLotForm() {
  $('#purchasePanel').innerHTML = `<form id="lotForm" class="card-box purchase-lot">
    <label>${t('lot.list')} <textarea id="lotText" rows="6" placeholder="MEW 025&#10;PBL 12&#10;PBL 45 x2" required>${esc(purchase.lotText)}</textarea></label>
    <div class="row"><label>${t('lot.price')} <input id="lotPrice" inputmode="decimal" value="${esc(purchase.lotPrice)}"></label>
      <button class="btn primary">${t('lot.evaluate')}</button></div>
  </form><div id="lotResult" aria-live="polite"></div>`;
  $('#lotText').oninput = e => {
    purchase.lotText = e.target.value;
    purchase.lotItems = null;
    $('#lotResult').textContent = '';
  };
  $('#lotPrice').oninput = e => { purchase.lotPrice = e.target.value; refreshLotResult(); };
  $('#lotForm').onsubmit = e => {
    e.preventDefault();
    purchase.lotItems = purchase.lotText.split(/[\n;]+/).map(line => line.trim()).filter(Boolean);
    refreshLotResult();
  };
  refreshLotResult();
}

function refreshLotResult() {
  if (!purchase.lotItems?.length) return;
  const price = purchasePrice(purchase.lotPrice);
  const items = purchase.lotItems.map(line => resolveItem(parseLine(line), { strictSet: true }));
  const lot = evaluateLot(items, S.dexQty, price);
  $('#lotResult').innerHTML = `<section class="card-box">
    <strong>${t('lot.newSpecies', { n: lot.species.size })}</strong>
    <p class="small muted">${t('lot.confirmed', { ok: lot.matched.length, n: items.length })}</p>
    ${lot.perSpecies !== null ? `<p>${esc(t('lot.perSpecies', { price: fmtMoney(lot.perSpecies) }))}</p>` : ''}
    ${purchase.lotPrice.trim() && price === null ? `<p class="warn small">${t('lot.badPrice')}</p>` : ''}
    ${lot.species.size ? `<p>${esc(speciesNames(lot.species))}</p>` : ''}
    ${lot.unresolved.length ? `<h3>${t('lot.unresolved')}</h3><ul>${lot.unresolved.map(item =>
      `<li>${esc(item.line)} · ${esc(item.reason)}</li>`).join('')}</ul>` : ''}
  </section>`;
}

// ---------- Recently added ----------

const addedSplit = session => t('added.split', { fresh: session.fresh, extra: session.extra });

/** "24 Dec 2026, 18:05 – 19:20"; the end only when it differs, with the date when the session passed midnight. */
function sessionTime({ start, end }) {
  const time = { hour: '2-digit', minute: '2-digit' }, full = { day: 'numeric', month: 'short', year: 'numeric', ...time };
  const from = fmtDate(start, full), to = fmtDate(end, full);
  if (from === to) return from;
  return `${from} – ${new Date(start).toDateString() === new Date(end).toDateString() ? fmtDate(end, time) : to}`;
}

/** Value of the added copies at today's prices, by the same price as the collection value. */
function sessionValue(session) {
  let total = 0, unpriced = 0;
  session.items.forEach(item => {
    const { eur } = priceOf(S.byId.get(item.card_id), item.variant);
    if (eur) total += eur * item.qty; else unpriced += item.qty;
  });
  return { total, unpriced };
}

function sessionSummary(session, title) {
  const value = showPrices() ? sessionValue(session) : { total: 0, unpriced: 0 };
  const stat = (label, text) => `<div><dt>${label}</dt><dd>${text}</dd></div>`;
  return `<section class="card-box added-summary"><h3>${title}</h3>
    <div class="muted small">${esc(sessionTime(session))}</div>
    <div class="added-total">+${t('home.cards', { n: session.copies })}</div>
    <dl>${stat(t('added.new'), session.fresh)}${stat(t('added.extra'), session.extra)}
      ${value.total ? stat(t('added.value'), '≈ ' + esc(fmtMoney(value.total))) : ''}</dl>
    ${value.unpriced ? `<div class="muted small">${t('range.noPrice', { n: value.unpriced })}</div>` : ''}</section>`;
}

/** A small card picture for the overview: all cards of the latest session fit on the screen above the history. */
function addedThumb(item) {
  const c = S.byId.get(item.card_id), button = document.createElement('button');
  const code = c ? setLabel(c) : `${item.set_id} ${item.number}`;
  button.type = 'button';
  button.setAttribute('aria-label', `${item.name}, ${code}, ${variantName(item.variant)}, ${item.qty}×`);
  button.innerHTML = `${item.image ? `<img loading="lazy" src="${esc(item.image)}" alt="">` : `<span class="small">${esc(code)}</span>`}
    ${item.qty > 1 ? `<b aria-hidden="true">×${item.qty}</b>` : ''}`;
  button.onclick = () => c ? cardDlg(c) : toast(t('card.notInCatalog', { name: item.name }));
  return button;
}

/** The session's cards in two groups, new ones and extra copies; the quantities add up to the summary numbers. */
function drawSessionCards(root, session, compact) {
  const rows = new Map(S.cards.map(row => [row.uid, row]));
  for (const [key, label] of [['fresh', 'added.new'], ['extra', 'added.extra']]) {
    const items = session.items.filter(item => item[key]);
    if (!items.length) continue;
    const title = document.createElement('h3'), list = document.createElement('div');
    title.textContent = `${t(label)} · ${session[key]}`;
    list.className = compact ? 'added-thumbs' : 'card-box list';
    list.dataset.added = key;
    list.append(...items.map(item => {
      const row = rows.get(item.uid);
      const card = { ...item, qty: item[key], image: row?.image || S.byId.get(item.card_id)?.image, set_name: row?.set_name || item.set_id };
      return compact ? addedThumb(card) : collectionRow(card);
    }));
    root.append(title, list);
  }
}

function rAdded() {
  const { sessions, undated, imported } = additionSessions(S.activity, S.cards);
  // The opened session is found by a moment inside it: a sync may extend it on either side.
  const opened = UI.addedSession && sessions.find(s => s.start <= UI.addedSession && UI.addedSession <= s.end);
  if (!opened) UI.addedSession = 0;
  const session = opened || sessions[0];
  const heading = `<button type="button" class="gallery-back" id="addedBack">← ${t(opened ? 'added.title' : 'home.title')}</button>
    ${opened ? '' : `<h2 class="page-title">${t('added.title')}</h2>`}`;
  $('#view').innerHTML = !session ? `${heading}<div class="empty">${t('added.empty')}</div>` : `${heading}
    ${sessionSummary(session, t(session === sessions[0] ? 'added.last' : 'added.session'))}
    <div id="addedCards"></div>
    ${opened ? '' : `<h3>${t('added.history')}</h3>
      <div class="card-box added-history">${sessions.map(s => {
        const value = showPrices() ? sessionValue(s).total : 0;
        return `<button type="button" data-session="${s.start}"><span><b>${esc(sessionTime(s))}</b>
          <span class="muted small">${addedSplit(s)}</span></span>
          <span class="num">+${s.copies}${value ? `<br><span class="muted small">≈ ${esc(fmtMoney(value))}</span>` : ''}</span></button>`;
      }).join('')}</div>
      <p class="muted small">${t('added.rule')}${undated ? ' ' + t('added.undated', { n: undated }) : ''}${imported ? ' ' + t('added.imported', { n: imported }) : ''}</p>`}`;
  $('#addedBack').onclick = () => { if (!UI.addedSession) return go('home'); UI.addedSession = 0; rAdded(); window.scrollTo(0, 0); };
  if (!session) return;
  document.querySelectorAll('[data-session]').forEach(b => b.onclick = () => {
    UI.addedSession = Number(b.dataset.session); rAdded(); window.scrollTo(0, 0);
  });
  drawSessionCards($('#addedCards'), session, !opened);
}
window.addEventListener('activity-changed', () => { if (UI.tab === 'added') rAdded(); });

// ---------- Log ----------
const yesNo = v => v ? t('common.yes') : t('common.no');
function activityChangeHtml(change, event) {
  const before=change.before, after=change.after, lines=[];
  if(!before && event.action==='sheet') lines.push(t('log.sheetUnknown'));
  if(after) {
    if(!before || before.qty!==after.qty) lines.push(t('log.qty', { from: before?before.qty:event.action==='sheet'?'?':0, to: after.qty }));
    if(before && before.variant!==after.variant) lines.push(t('log.variantChange', { from: variantName(before.variant), to: variantName(after.variant) }));
    else lines.push(t('log.variant', { v: variantName(after.variant) }));
    if(before && before.condition!==after.condition)lines.push(t('log.condition', { from: before.condition, to: after.condition }));
    if((before?.in_binder||false)!==after.in_binder)lines.push(t('log.binder', { from: !before && event.action==='sheet'?'?':yesNo(before?.in_binder), to: yesNo(after.in_binder) }));
  }
  const label=`${change.name || change.card_id} · ${S.setMap.get(change.set_id)?.code || change.set_id} ${change.number}`;
  return `<div class="activity-change">${S.byId.has(change.card_id)?`<a href="#card" data-log-card="${esc(change.card_id)}">${esc(label)}</a>`:esc(label)}
    <div class="muted small">${lines.map(esc).join('<br>')}</div></div>`;
}
const LOG_TITLES = ['add', 'remove', 'batch', 'binder', 'edit', 'sheet', 'complete', 'error', 'job'];
const LOG_JOBS = ['catalog', 'promos', 'prices', 'fallback', 'market', 'priceIds', 'history'];
function rActivity() {
  const groups=new Map();
  S.activity.forEach(event=>{
    const key=event.device_id+':'+event.group_id;
    if(!groups.has(key))groups.set(key,{...event,changes:[],pending:false});
    const g=groups.get(key);g.changes.push(...(event.details.changes||[]));g.pending ||= !!event.dirty;
  });
  const filter=UI.activityFilter;
  const events=[...groups.values()].filter(e=>filter==='all' ||
    (filter==='actions' && ['collection','binder'].includes(e.category)) ||
    (filter==='binder' && e.changes.some(c=>!!c.before?.in_binder!==!!c.after?.in_binder)) || e.category===filter)
    .sort((a,b)=>b.occurred_at-a.occurred_at || b.id.localeCompare(a.id));
  const title=(action,group)=>isUndoGroup(group)?t('log.title.importUndo'):isImportGroup(group)?t('log.title.import'):LOG_TITLES.includes(action)?t('log.title.'+action):t('log.title.other');
  const job=name=>LOG_JOBS.includes(name)?t('log.job.'+name):(name||t('log.job.base'));
  $('#view').innerHTML=`<h2>${t('nav.activity')}</h2><p class="muted small">${t('log.since')} ${navigator.onLine?'':t('log.offline')}</p>
    <label class="activity-filter">${t('log.show')}<select id="activityFilter">${[['actions','log.f.actions'],['binder','log.f.binder'],['sync','log.f.sync'],['updates','log.f.updates'],['all','log.f.all']].map(([v,key])=>`<option value="${v}" ${filter===v?'selected':''}>${t(key)}</option>`).join('')}</select></label>
    <div class="activity-list">${events.slice(0,UI.activityLimit).map(e=>{
      const date=fmtDate(e.occurred_at,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
      const device=e.device_id===S.deviceId?t('log.dev.this'):e.device_id==='server'?t('log.dev.server'):e.device_id==='sheet'?t('log.dev.sheet'):t('log.dev.other')+' · '+e.device_id.slice(-6);
      const changes=e.changes.map(c=>activityChangeHtml(c,e)).join('');
      const d=e.details;
      const info=e.category==='sync'?(e.action==='error'?esc(tFromRu(d.reason)):`${d.initial?t('log.initial'):''}${t('log.syncCounts',{sent:d.sent||0,received:d.received||0})}${d.conflicts?t('log.conflicts',{n:d.conflicts}):''}`):e.category==='updates'?`${esc(job(d.job))}${t('log.jobDone')}${d.updated?t('log.updated',{n:d.updated}):''}.`:'';
      return `<article class="activity-entry"><div class="muted small">${esc(date)} · ${esc(device)}${e.pending && UI.cloud?` · <span class="activity-pending">${t('log.pending')}</span>`:''}</div>
        <h3>${esc(title(e.action,e.group_id))}</h3>${info?`<p class="small">${info}</p>`:''}
        ${e.changes.length>1?`<details data-log-group="${esc(e.group_id)}" ${UI.activityOpen.has(e.group_id)?'open':''}><summary>${t('log.changes',{n:e.changes.length})}</summary>${changes}</details>`:changes}</article>`;
    }).join('')||`<div class="empty">${t('log.empty')}</div>`}</div>
    ${events.length>UI.activityLimit?`<button class="btn" id="moreActivity">${t('log.more')}</button>`:''}`;
  $('#activityFilter').onchange=e=>{UI.activityFilter=e.target.value;UI.activityLimit=50;rActivity();};
  if($('#moreActivity'))$('#moreActivity').onclick=()=>{UI.activityLimit+=50;rActivity();};
  document.querySelectorAll('[data-log-card]').forEach(a=>a.onclick=e=>{e.preventDefault();cardDlg(S.byId.get(a.dataset.logCard));});
  document.querySelectorAll('[data-log-group]').forEach(d=>d.ontoggle=()=>{if(d.open)UI.activityOpen.add(d.dataset.logGroup);else UI.activityOpen.delete(d.dataset.logGroup);});
}
window.addEventListener('activity-changed',()=>{if(UI.tab==='activity')rActivity();});
window.addEventListener('fx-changed', () => { applyPriceSettings().catch(() => {}); });

// ---------- Settings and sync ----------

const SETTINGS_ICONS = {
  drive: 'M6 17a5 5 0 0 1 0-10 7 7 0 0 1 13 3 4 4 0 0 1-1 8H6',
  language: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  theme: 'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12',
  prices: 'M3 3h9l10 10-9 9L3 12zM8 8h1',
  recognition: 'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M7 12h10',
  export: 'M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5',
  import: 'M12 15V3m-5 5 5-5 5 5M3 16v5h18v-5',
  feedback: 'M3 4h18v13H9l-6 4z',
  about: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M12 11v6m0-10v.5',
  sync: 'M3 7h18v14H3zM6 3h12M9 12h6',
  log: 'M3 12a9 9 0 1 1 2.6 6.4M3 5v7h7m2-5v5l4 2',
};

const THEME_LABELS = { auto: 'settings.themeAuto', light: 'settings.themeLight', dark: 'settings.themeDark' };
async function settingsDlg(draft = null, focusDrive = false) {
  const [st, session, jobs, sharedState, train, fx] = await Promise.all([
    settings(), driveSession(), getMeta('jobs', null), getMeta('sharedSettings', null), trainingOn(), getMeta('fx', null),
  ]);
  const lastSync = await getMeta(st.drive ? 'driveLastSync' : 'lastSync', 0);
  const val = (field, saved) => draft ? draft[field] : saved;
  const wrongAccount = st.drive && session?.account && st.drive.account !== session.account;
  const connected = st.drive && session?.account === st.drive.account;
  const file = st.drive?.spreadsheetId || (connected ? session.spreadsheetId : null);
  const attach = !st.drive && session?.account;
  const cloud = st.drive || st.token;
  const titles = { drive: 'hdr.drive', language: 'settings.lang', theme: 'settings.theme', prices: 'settings.prices',
    recognition: 'settings.recognize', sync: 'sync.now', export: 'export.title', import: 'import.title', about: 'settings.about', feedback: 'feedback.button', log: 'nav.activity' };
  const last = cloud ? t('settings.lastSync', { when: lastSync ? fmtDate(lastSync) : t('settings.never') }) : t('hdr.local');
  const priceSummary = () => priceView.hidden ? t('settings.hidden') : priceView.currency;
  // feedback, log and import act directly instead of opening a settings panel.
  const actionIds = { feedback: 'sFeedback', log: 'sLog', import: 'sImport' };
  const hints = { drive: last, log: t('settings.logHint') };
  const row = (name, value = '') => `<button class="settings-row" ${actionIds[name] ? `id="${actionIds[name]}"` : `data-setting="${name}"`}>
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="${SETTINGS_ICONS[name]}"/></svg>
    <span>${name === 'drive' && session?.email ? esc(session.email) : t(titles[name])}${hints[name] ? `<small>${hints[name]}</small>` : ''}</span>
    ${value ? `<small>${value}</small>` : ''}<span aria-hidden="true">›</span></button>`;
  openDlg(`<div class="settings">
    <div class="settings-bar">
      <button id="sBack" aria-label="${esc(t('binder.prev'))}" hidden>‹</button>
      <h3 id="sTitle">${t('settings.title')}</h3>
      <button id="sClose" aria-label="${esc(t('common.close'))}" autofocus>×</button>
    </div>
    <div data-panel="home">
      <div class="settings-list">${row('drive')}</div>
      <h4>${t('settings.preferences')}</h4>
      <div class="settings-list">
        ${row('language', LANG_NAMES[lang()])}
        ${row('theme', t(THEME_LABELS[readTheme()]))}
        ${row('prices', priceSummary())}
        ${row('recognition', st.geminiKey ? 'Gemini' : t('hdr.local'))}
      </div>
      <h4>${t('nav.home')}</h4>
      <div class="settings-list">${row('sync')}${row('log')}${row('import')}${row('export')}</div>
      <h4>${t('settings.support')}</h4>
      <div class="settings-list">${row('feedback')}${row('about')}</div>
      ${st.drive ? '' : `<button class="settings-row settings-danger" id="sReset">${t('settings.reset')}</button>`}
    </div>
    <div data-panel="sync" class="settings-detail" hidden>
      <button class="btn primary" id="sSync">${t('sync.now')}</button>
      <div class="muted small">
        ${cloud ? last : t('settings.local')}<br>
        ${t(cloud ? 'settings.counts' : 'settings.localCounts', { catalog: S.catalog.length, rows: S.cards.length, unsent: unsent() })}<br>
        ${jobs ? `<br>${t('settings.jobs', { catalog: esc(jobs.catalog && jobs.catalog.last || '—'), prices: esc((jobs.market || jobs.prices)?.last || '—') })}${(jobs.market || jobs.prices)?.pending ? t('settings.pricesRunning') : ''}` : ''}
        ${jobs?.fallback ? `<br>TCGdex: ${jobs.fallback.pending ? t('settings.fallbackRunning', { n: esc(jobs.fallback.pending) }) : t('settings.fallbackDone')}${Object.keys(jobs.fallback.failed || {}).length ? t('settings.fallbackFailed', { n: Object.keys(jobs.fallback.failed).length }) : ''}` : ''}
      </div>
    </div>
    <div data-panel="drive" class="settings-detail" hidden>
      ${!st.drive && !session?.account ? `<div class="muted small">${t('settings.intro')}</div>` : ''}
      ${session?.email ? `<div>${esc(session.email)}</div>` : ''}
      ${wrongAccount ? `<div class="notice">${t('drive.wrongAccount')}</div>` : ''}
      ${file ? `<a href="https://docs.google.com/spreadsheets/d/${encodeURIComponent(file)}/edit" target="_blank" rel="noopener">${t('drive.openSheet')}</a>` : ''}
      ${attach ? `<div class="muted small">${t(st.token ? 'drive.migrateHint' : 'drive.attachHint')}</div>
        <button class="btn primary" id="driveAttach">${t(st.token ? 'drive.migrate' : 'drive.attach')}</button>` :
        connected ? '' : session?.enabled ? `<button class="btn primary" id="driveStart">${t(st.drive ? 'drive.signInAgain' : 'drive.signIn')}</button>` :
        `<div class="muted small">${t(navigator.onLine ? 'drive.unavailable' : 'drive.offline')}</div>`}
      ${connected || attach ? `<button class="btn" id="driveLogout">${t('drive.logout')}</button>` : ''}
      ${connected ? `<button class="btn settings-danger" id="driveDisconnect">${t('drive.disconnect')}</button>` : ''}
    </div>
    <div data-panel="about" class="settings-detail" hidden>
      <a href="./about" target="_blank" rel="noopener">${t('settings.about')}</a>
      <a href="./privacy.html" target="_blank" rel="noopener">${t('drive.privacy')}</a>
      <a href="./${lang()}/rights/" target="_blank" rel="noopener">${t('rights.link')}</a>
      <a href="${CROSS_PROMO}settings" target="_blank" rel="noopener">${t('crossPromo.youOnACard')}</a>
    </div>
    <div data-panel="language" class="settings-list" hidden>
      ${LANGS.map(l => `<button class="settings-row ${l === lang() ? 'on' : ''}" aria-pressed="${l === lang()}" data-lang="${l}" lang="${l}">${LANG_NAMES[l]}</button>`).join('')}
      ${langReviewed() ? '' : `<p class="muted small">${t('settings.langBeta')}</p>`}
    </div>
    <div data-panel="theme" class="settings-list" hidden>
      ${THEMES.map(k => `<button class="settings-row" aria-pressed="${k === readTheme()}" data-theme-pick="${k}">${t(THEME_LABELS[k])}</button>`).join('')}
    </div>
    <div data-panel="prices" class="settings-detail" hidden>
      <label class="row small"><input type="checkbox" id="sNoPrices" ${priceView.hidden ? 'checked' : ''}> ${t('settings.noPrices')}</label>
      <div class="muted small">${t('settings.noPricesHint')}</div>
      <label>${t('settings.currency')}<select id="sCurrency">${CURRENCIES.map(code => `<option value="${code}" ${code === priceView.currency ? 'selected' : ''}>${code}</option>`).join('')}</select></label>
      <div class="muted small" id="sCurrencyNote">${currencyNote(fx)}</div>
    </div>
    <div data-panel="export" class="settings-detail" hidden>
      <div class="muted small">${t('export.hint')}</div>
      ${exportKinds().map(kind => `<button class="btn" data-export="${kind}">${t('export.' + kind)}</button>`).join('')}
    </div>
    <div data-panel="recognition" class="settings-detail" hidden>
      <div class="muted small">${sharedState?.dirty ? t('settings.sharedDirty') : sharedState ? t('settings.sharedSynced') : t('settings.sharedLater')}</div>
      <label>${t('settings.key')}<input type="password" autocomplete="off" id="sKey" value="${esc(val('geminiKey', st.geminiKey))}" placeholder="aistudio.google.com → Get API key"></label>
      <label>${t('settings.model')}<input id="sModel" value="${esc(val('model', st.model))}"></label>
      <button class="btn primary" id="sSave">${t('settings.save')}</button>
      <label class="row small"><input type="checkbox" id="sTrain" ${train ? 'checked' : ''}> ${t('settings.training')}</label>
      <div class="muted small">${t('settings.trainingHint')}</div>
    </div>
  </div>`);
  const showPanel = (name, focus = null) => {
    for (const panel of document.querySelectorAll('.settings [data-panel]')) panel.hidden = panel.dataset.panel !== name;
    $('#sTitle').textContent = t(name === 'home' ? 'settings.title' : titles[name]);
    $('#sBack').hidden = name === 'home';
    $('#sBack').onclick = () => showPanel('home', $(`[data-setting="${name}"]`));
    $('#dlg').scrollTop = 0;
    (focus || $(name === 'home' ? '#sClose' : '#sBack')).focus();
  };
  document.querySelectorAll('[data-setting]').forEach(b => b.onclick = () => showPanel(b.dataset.setting));
  showPanel(focusDrive ? 'drive' : 'home');
  $('#sClose').onclick = closeDlg;
  $('#sSync').onclick = () => { closeDlg(); runSync(true); };
  document.querySelectorAll('[data-export]').forEach(b => b.onclick = () => exportCsv(b.dataset.export));
  // Saved immediately, like the language: does not depend on the "Save" button.
  $('#sFeedback').onclick = () => openFeedback(openDlg, closeDlg);
  $('#sImport').onclick = openImport;
  $('#sLog').onclick = () => { closeDlg(); go('activity'); };
  $('#sTrain').onchange = async e => {
    const checkbox = e.target;
    checkbox.disabled = true;
    try { await setMeta(TRAINING_KEY, checkbox.checked); }
    catch (error) { checkbox.checked = !checkbox.checked; toast(error.message || String(error)); }
    finally { checkbox.disabled = false; }
  };
  const priceLabel = $('[data-setting=prices] small');
  // "No prices" — immediately, like the language; goes to the shared settings together with the saved key and model.
  $('#sNoPrices').onchange = async e => {
    try { await saveDisplayPrefs({ noPrices: e.target.checked }); priceLabel.textContent = priceSummary(); render(); }
    catch (error) { e.target.checked = priceView.hidden; toast(error.message || String(error)); }
  };
  $('#sCurrency').onchange = async e => {
    try { await saveDisplayPrefs({ currency: e.target.value }); priceLabel.textContent = priceSummary(); $('#sCurrencyNote').innerHTML = currencyNote(fx); render(); }
    catch (error) { e.target.value = priceView.currency; toast(error.message || String(error)); }
  };
  const bindDriveAction = (selector, action) => {
    const button = $(selector);
    if (!button) return;
    button.onclick = async () => {
      button.disabled = true;
      try { await action(); }
      catch (error) { toast(error.message); }
      finally { button.disabled = false; }
    };
  };
  bindDriveAction('#driveStart', startDrive);
  bindDriveAction('#driveAttach', async () => {
    await attachDrive(session.account);
    closeDlg();
    await runSync(true);
  });
  bindDriveAction('#driveLogout', async () => {
    if (!confirm(t('settings.logoutConfirm'))) return;
    await signOutDrive();
    await settingsDlg();
  });
  bindDriveAction('#driveDisconnect', async () => {
    if (!confirm(t('drive.disconnectConfirm'))) return;
    await disconnectDrive();
    await settingsDlg();
  });
  // Theme — immediately and without a reload; goes to the shared settings, like "No prices".
  document.querySelectorAll('[data-theme-pick]').forEach(b => b.onclick = async () => {
    const theme = applyTheme(b.dataset.themePick);
    $('[data-setting=theme] small').textContent = t(THEME_LABELS[theme]);
    document.querySelectorAll('[data-theme-pick]').forEach(x => {
      x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b));
    });
    try { await saveDisplayPrefs({ theme }); } catch (error) { toast(error.message || String(error)); }
  });
  document.querySelectorAll('[data-lang]').forEach(b => b.onclick = async () => {
    const keep = { geminiKey: $('#sKey').value, model: $('#sModel').value };
    await changeLang(b.dataset.lang);
    if ($('#dlg').open) settingsDlg(keep);
  });
  $('#sSave').onclick = async () => {
    const saveButton = $('#sSave'); saveButton.disabled = true;
    try {
      const geminiKey = $('#sKey').value.trim(), model = $('#sModel').value.trim() || DEFAULT_MODEL;
      if (geminiKey !== st.geminiKey || model !== st.model) {
        await stageSharedSettings({ geminiKey, model, noPrices: priceView.hidden, currency: priceView.currency, ...sharedTheme(await settings()) });
      }
      closeDlg(); runSync(true);
    } catch (error) { toast(error.message); }
    finally { saveButton.disabled = false; }
  };
  if ($('#sReset')) $('#sReset').onclick = async () => {
    const dirty = unsent();
    if (dirty) return toast(st.token ? t('settings.resetBlocked', { n: dirty }) : t('settings.localResetBlocked'));
    if (!confirm(t('settings.resetConfirm'))) return;
    for (const s of ['catalog', 'cards', 'wishlist', 'incoming']) await idb.clear(s);
    for (const k of ['since', 'catalogSince', 'guestCatalogAt', 'sets', 'dex', 'lastSync']) await idb.del('meta', k);
    await loadAll(); closeDlg(); render(); toast(t('settings.resetDone'));
  };
}

// ---------- CSV export ----------

// The "In transit" CSV is offered while some row is still on the way.
const EXPORT_SOURCES = { collection: () => S.cards, wishlist: () => S.wishlist, incoming: () => S.incoming };
const exportKinds = () => ['collection', 'wishlist'].concat(S.incoming.some(inTransit) ? ['incoming'] : []);

/** A CSV file built only from data on the device: works in guest mode and offline. */
function exportCsv(kind) {
  const rows = exportRows(kind, EXPORT_SOURCES[kind](), { sets: S.setMap, byId: S.byId, price: shownPrice((card, variant) => priceOf(card, variant).eur) });
  if (!rows.length) return toast(t('export.empty'));
  try {
    downloadCsv(csvFileName(kind), toCsv(CSV_COLUMNS[kind], rows));
    toast(t('export.done', { n: rows.length }));
  } catch (error) { toast(t('export.failed', { msg: error.message || error })); }
}

/** The caption under the currency choice: the rate date and source, or "no rate yet". */
function currencyNote(fx) {
  const code = priceView.currency;
  if (code === 'EUR') return '';
  const rate = fx?.rates?.[code], source = fx?.source?.[code];
  if (!(rate > 0)) return esc(t('settings.currencyNoRate'));
  const date = fx.dates?.[source] || '';
  return esc(t('settings.currencyRate', { date, rate: fmtSourceMoney(rate, code),
    source: source === 'ECB' ? t('settings.currencySource.' + source) : source || '—' }));
}

async function runSync(manual, afterEdit = false) {
  const [token, drive] = await Promise.all([getMeta('token', ''), getMeta('driveProfile')]);
  const cloud = token || drive;
  if (!cloud && afterEdit) return;
  if (!navigator.onLine) { if (manual) toast(t('sync.offlineLater')); return; }
  $('#syncBtn').classList.add('spin');
  $('#syncBtn').setAttribute('aria-busy', 'true');
  try {
    await sync(afterEdit, manual);
    if (manual) toast(t(cloud ? 'sync.done' : 'sync.catalogDone'));
  } catch (e) {
    if (cloud && unsent() && (!navigator.onLine || e instanceof TypeError)) {
      toast(t('sync.savedWaiting', { n: unsent() }));
    } else if (cloud || manual) toast(t('sync.failed', { msg: e.message }));
  } finally {
    $('#syncBtn').classList.remove('spin');
    $('#syncBtn').setAttribute('aria-busy', 'false');
    // The shared settings (legacy token) and rates may have arrived with the sync.
    await applyPriceSettings().catch(() => {});
    await header(); refreshAfterSync();
  }
}

function refreshAfterSync() {
  if (UI.tab === 'sets' && purchase.open) {
    if (purchase.mode === 'packs') refreshBoosterResults(); else refreshLotResult();
    return;
  }
  const active = document.activeElement;
  if (active?.id === 'themedDexQuery') {
    active.dispatchEvent(new Event('input'));
    return;
  }
  if ($('#view').contains(active) && active.matches('input, textarea, select')) return;
  render();
}

window.addEventListener('sync-status', e => { $('#syncState').textContent = $('#syncState').title = e.detail || ''; if (!e.detail) header(); });
window.addEventListener('online', () => { runSync(false); if (UI.tab === 'scan') refreshAfterSync(); });
window.addEventListener('offline', () => { header(); if (UI.tab === 'scan') refreshAfterSync(); });
let pushTimer = null;
window.addEventListener('collection-changed', () => {
  header();
  clearTimeout(pushTimer);
  if (unsent()) {
    pushTimer = setTimeout(() => { if (navigator.onLine) runSync(false, true); }, 4000);
  }
});

// ---------- Start ----------

initGuide({ onCard: c => cardDlg(c) });
initImport({ openDlg, closeDlg, toast, currencies: CURRENCIES, onChange: () => render() });

window.addEventListener('db-blocked', () => {
  $('#view').innerHTML = `<div class="notice">${t('app.dbBlocked')}</div>`;
});
async function start() {
  // The old address cards.zifter.dev: without data on the device — straight to the new address; with data — the move banner (move.js).
  const moving = await checkMove(idb).catch(() => null);
  if (moving === true) return;
  try {
    // The language — before the first render: the saved choice, otherwise the language from the landing link (?lang=de), otherwise the
    // browser language (detectLang). An installation used before language detection (has a catalog or a sign-in)
    // stays Russian, as before: an update does not change the language without asking. The detected language is saved.
    try {
      const saved = await getMeta(LANG_KEY, null), fromLink = new URL(location.href).searchParams.get('lang');
      let next = saved;
      if (!LANGS.includes(next)) {
        const used = !saved && (await getMeta('sets', null) || await getMeta('token', null) || await getMeta('driveProfile', null));
        next = LANGS.includes(fromLink) ? fromLink : used ? 'ru' : detectLang();
        setMeta(LANG_KEY, next).catch(() => {});
      }
      await useLang(next);
    } catch { await useLang(detectLang()); }
    applyStatic();
    await loadAll();
    await applyPriceSettings();
    UI.ready = true;
    // The "first card" funnel event: the collection was empty and became non-empty.
    let hadCards = S.cards.some(card => card.qty > 0);
    window.addEventListener('collection-changed', () => {
      const has = S.cards.some(card => card.qty > 0);
      if (!hadCards && has) track('first_card');
      hadCards = has;
    });
  } catch (error) {
    $('#view').innerHTML = `<div class="notice">${esc(error.message || t('app.dbFailed'))}</div><button class="btn" id="dbRetry">${t('common.retry')}</button>`;
    $('#dbRetry').onclick = () => { $('#view').innerHTML = `<div class="spinner">${t('app.loading')}</div>`; start(); };
    return;
  }
  await header(); go('home');
  followRoute();
  window.addEventListener('hashchange', followRoute);
  const url = new URL(location.href);
  if (moving) moveBanner(moving);
  const moved = url.searchParams.get('moved');
  if (moved !== null) {
    url.searchParams.delete('moved');
    history.replaceState(history.state, '', url);
    toast(t(moved === 'drive' ? 'move.doneDrive' : 'move.done'));
  }
  if (url.searchParams.has('install') || url.searchParams.has('lang')) {
    UI.installHint = url.searchParams.has('install');
    url.searchParams.delete('install'); url.searchParams.delete('lang');
    history.replaceState(history.state, '', url);
    if (UI.installHint && UI.tab === 'home') render();
  }
  const driveReturn = url.searchParams.get('drive');
  if (driveReturn === 'ready') track('drive_connected');
  if (driveReturn === 'ready' || driveReturn === 'failed') {
    url.searchParams.delete('drive');
    history.replaceState(history.state, '', url);
    if (driveReturn === 'ready' && await connectAfterSignIn().catch(() => false)) {
      header();
      await runSync(true);
      return;
    }
    settingsDlg(null, true);
    if (driveReturn === 'failed') toast(t('drive.unavailable'));
  }
  runSync(false);
}
/** The banner for moving the collection from the old address to the new one (guest data is tied to the origin). */
function moveBanner(state) {
  const box = document.createElement('section');
  box.className = 'notice move-banner'; box.setAttribute('role', 'region'); box.setAttribute('aria-labelledby', 'moveTitle');
  const drive = state.mode === 'drive';
  box.innerHTML = `<b id="moveTitle">${esc(t('move.title'))}</b><div>${esc(t(drive ? 'move.textDrive' : 'move.text'))}</div>
    <div class="row"><button type="button" class="btn primary" id="moveGo">${esc(t(drive ? 'move.goDrive' : 'move.go'))}</button></div>
    <div class="small" id="moveState" role="status"></div>`;
  $('#view').before(box);
  const go = box.querySelector('#moveGo'), status = box.querySelector('#moveState');
  go.onclick = async () => {
    go.disabled = true; status.textContent = t('move.working');
    try { location.replace(await moveNow(idb, { sync: () => sync(false, true), setMeta })); }
    catch (error) { status.textContent = t(error.message === 'dirty' ? 'move.dirty' : 'move.failed'); go.disabled = false; }
  };
}
// Install on Android/Chrome: the event is kept, the button is in the empty collection welcome screen.
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (UI.ready && UI.tab === 'home') render(); }); // not before the "no prices" setting is read
window.addEventListener('appinstalled', () => { installPrompt = null; track('install'); if (UI.tab === 'home') render(); });
const standaloneApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// The author's other project (youonacard.com): one unobtrusive line in settings; utm_content is the link placement.
// A plain link, nothing is loaded from that site; the SW does not touch it (a foreign domain, navigation in a new tab).
const CROSS_PROMO = 'https://youonacard.com/trading-card-of-me/?utm_source=poke.zifter.dev&amp;utm_medium=referral&amp;utm_campaign=cross_promo&amp;utm_content=';
const iosDevice = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** The welcome screen while the collection has no cards (and an install hint when coming from the "About" page). */
function welcomeHtml(empty) {
  const install = standaloneApp() ? '' : installPrompt
    ? `<button type="button" class="btn" id="wInstall">${t('welcome.install')}</button>`
    : iosDevice() && (empty || UI.installHint) ? `<div class="muted small" style="margin-top:10px">${t('welcome.iosInstall')}</div>` : '';
  // In a non-empty collection — only when coming from the "About" page (?install=1).
  if (!empty) return install && UI.installHint ? `<div class="card-box">${install}</div>` : '';
  return `<section class="card-box welcome"><b>${t('welcome.title')}</b>
    <div class="muted" style="margin:6px 0 12px">${t('welcome.text')}</div>
    ${searchForm()}
    <div class="row">
      <button type="button" class="btn" id="wPhoto">${t('welcome.photo')}</button>
      <button type="button" class="btn" id="wImport">${t('import.fromApp')}</button>
      ${install.startsWith('<button') ? install : ''}</div>
    ${install.startsWith('<button') ? '' : install}
    ${UI.cloud ? '' : `<p class="muted small">${t('welcome.saved')}</p>`}</section>`;
}
function bindWelcome() {
  const photo = $('#wPhoto'), inst = $('#wInstall');
  if ($('#wImport')) $('#wImport').onclick = openImport;
  if (photo) photo.onclick = () => { UI.scanMode = 'photo'; go('scan'); };
  if (inst) inst.onclick = async () => {
    const p = installPrompt; if (!p) return;
    p.prompt(); await p.userChoice.catch(() => null); installPrompt = null; render();
  };
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
start();
