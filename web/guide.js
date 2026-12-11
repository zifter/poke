// The "Basics" section: what holo, reverse, promo and the rarities of English cards are.
// The text is in the web/i18n.js dictionaries (g.* keys), built into the shell (works offline);
// images go through the shared service worker image cache.
// It opens as a separate full-screen <dialog> over the current screen; the card dialog and the image viewer
// open over it and return back to "Basics".

import { S, esc } from './core.js';
import { openViewer, hiresOf } from './viewer.js';
import { t, lang } from './i18n.js';

// ---------- Data ----------

/** An example: a card_id from pokemontcg.io (matches the catalog), the card name (catalog data) and whether there is a g.note.<id> note. */
const ex = (id, name, note = false) => ({ id, name, note });

// Entry texts: g.<id>.title (for variants), g.<id>.text, g.<id>.how, g.<id>.pick, g.<id>.sub — a caption for the name.
const VARIANTS = [
  { id: 'holo', en: 'holofoil', ex: [ex('base1-4', 'Charizard, Base Set', true)] },
  { id: 'reverse', en: 'reverse holo', ex: [ex('sv3pt5-25', 'Pikachu, 151', true)] },
  { id: 'promo', en: 'promo', ex: [ex('svp-27', 'Pikachu, SVP 027', true), ex('swshp-SWSH015', 'Cinderace V, SWSH015', true)] },
];

// title — the English rarity name, as in the catalog; sym: the rarity symbol and its color on the card
// (black, silver, gold).
const MODERN = [
  { id: 'r-common', title: 'Common', sym: '●', tone: 'black', values: ['Common'], ex: [ex('sv3pt5-1', 'Bulbasaur, 151')] },
  { id: 'r-uncommon', title: 'Uncommon', sym: '◆', tone: 'black', values: ['Uncommon'], ex: [ex('sv3pt5-2', 'Ivysaur, 151')] },
  { id: 'r-rare', title: 'Rare', sym: '★', tone: 'black', values: ['Rare'], ex: [ex('sv3pt5-26', 'Raichu, 151')] },
  { id: 'r-holo-rare', title: 'Holo Rare', sym: '★', tone: 'black', values: ['Rare Holo'], ex: [ex('swsh1-14', 'Rillaboom, Sword & Shield')] },
  { id: 'r-double', title: 'Double Rare', sym: '★★', tone: 'black', values: ['Double Rare'],
    ex: [ex('sv3pt5-6', 'Charizard ex, 151'), ex('sv8-57', 'Pikachu ex, Surging Sparks')] },
  { id: 'r-ultra', title: 'Ultra Rare', sym: '★★', tone: 'silver', values: ['Ultra Rare'], ex: [ex('sv8-219', 'Pikachu ex, 219/191')] },
  { id: 'r-ir', title: 'Illustration Rare', sym: '★', tone: 'gold', values: ['Illustration Rare'], ex: [ex('sv3pt5-173', 'Pikachu, 173/165')] },
  { id: 'r-sir', title: 'Special Illustration Rare', sym: '★★', tone: 'gold', values: ['Special Illustration Rare'], ex: [ex('sv8-238', 'Pikachu ex, 238/191')] },
  { id: 'r-hyper', title: 'Hyper Rare', sym: '★★★', tone: 'gold', values: ['Hyper Rare'], ex: [ex('sv8-247', 'Pikachu ex, 247/191')] },
  { id: 'r-ace', title: 'ACE SPEC', sym: 'ACE', tone: 'black', values: ['ACE SPEC Rare', 'Rare ACE'], ex: [ex('sv5-153', 'Master Ball, Temporal Forces')] },
  { id: 'r-shiny', title: 'Shiny Rare', sym: '★', tone: 'gold', values: ['Shiny Rare', 'Shiny Ultra Rare', 'Rare Shiny', 'Rare Shiny GX'],
    ex: [ex('sv4pt5-131', 'Pikachu, Paldean Fates')] },
];

const LEGACY = [
  { id: 'r-v', title: 'Rare Holo V', values: ['Rare Holo V', 'Holo Rare V'], ex: [ex('swsh4-43', 'Pikachu V, Vivid Voltage')] },
  { id: 'r-vmax', title: 'Rare Holo VMAX / VSTAR', values: ['Rare Holo VMAX', 'Holo Rare VMAX', 'Rare Holo VSTAR', 'Holo Rare VSTAR'],
    ex: [ex('swsh4-44', 'Pikachu VMAX, Vivid Voltage')] },
  { id: 'r-rare-ultra', title: 'Ultra Rare', values: ['Rare Ultra'], ex: [ex('swsh4-170', 'Pikachu V, 170/185')] },
  { id: 'r-rainbow', title: 'Rainbow Rare', values: ['Rare Rainbow'], ex: [ex('swsh4-188', 'Pikachu VMAX, 188/185')] },
  { id: 'r-secret', title: 'Secret Rare', values: ['Rare Secret'], ex: [ex('swsh1-211', 'Zacian V, 211/202')] },
  { id: 'r-amazing', title: 'Amazing Rare', values: ['Amazing Rare'], ex: [ex('swsh4-9', 'Celebi, Vivid Voltage')] },
];

/** Other values of the catalog rarity field (pokemontcg.io /v2/rarities) — briefly, without examples; text — g.other.<n>. */
const OTHER = [
  ['Rare Holo ex', 'Rare Holo EX', 'Rare Holo GX'],
  ['Rare BREAK'],
  ['Rare Prism Star'],
  ['Radiant Rare'],
  ['Trainer Gallery Rare Holo'],
  ['Rare Holo LV.X', 'Rare Prime', 'LEGEND'],
  ['Rare Holo Star', 'Rare Shining'],
  ['Classic Collection'],
  ['Black White Rare', 'Mega Hyper Rare', 'MEGA_ATTACK_RARE'],
  ['Pikachu Rare', 'Futuristic Rare'],
];

const ALL_RARITIES = [...MODERN, ...LEGACY];

/** Dictionary keys the section uses (for tools/test_i18n.py). */
export function guideKeys() {
  const keys = [];
  VARIANTS.forEach(v => keys.push(`g.${v.id}.title`, `g.${v.id}.text`, `g.${v.id}.how`, `g.${v.id}.pick`));
  ALL_RARITIES.forEach(e => keys.push(`g.${e.id}.sub`, `g.${e.id}.text`));
  [...VARIANTS, ...ALL_RARITIES].forEach(e => e.ex.forEach(x => { if (x.note) keys.push(`g.note.${x.id}`); }));
  OTHER.forEach((_, i) => keys.push(`g.other.${i}`));
  return keys;
}

/** The "Basics" entry anchor for a catalog rarity value. */
export function guideAnchorFor(rarity) {
  const r = String(rarity || '').trim();
  if (!r) return 'rarity';
  if (r === 'Promo') return 'promo';
  const hit = ALL_RARITIES.find(e => e.values.includes(r));
  if (hit) return hit.id;
  return OTHER.some(values => values.includes(r)) ? 'r-other' : 'rarity';
}

// ---------- Rendering ----------

const imgOf = id => {
  const c = S.byId && S.byId.get(id);
  if (c && c.image) return c.image;
  const i = id.indexOf('-');
  return `https://images.pokemontcg.io/${id.slice(0, i)}/${id.slice(i + 1)}.png`;
};

function exHtml(e) {
  return `<figure class="guide-fig"><button type="button" class="guide-ex" data-ex="${esc(e.id)}" aria-label="${esc(t('guide.example', { name: e.name }))}">
      <img src="${esc(imgOf(e.id))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"></button>
    <figcaption><b>${esc(e.name)}</b>${e.note ? `<span>${esc(t('g.note.' + e.id))}</span>` : ''}</figcaption></figure>`;
}

function rarityHtml(e, withSym) {
  const title = e.id === 'r-rare-ultra' ? t('g.r-rare-ultra.title') : e.title;
  return `<article class="guide-item" id="g-${e.id}">
    <h4>${withSym ? `<span class="guide-sym ${e.tone}" aria-hidden="true">${esc(e.sym)}</span>` : ''}${esc(title)} <small>${esc(t(`g.${e.id}.sub`))}</small></h4>
    <p>${esc(t(`g.${e.id}.text`))}</p>
    <div class="guide-meta">${t('guide.inCatalog')} ${e.values.map(v => `<code>${esc(v)}</code>`).join(' ')}</div>
    <div class="guide-exs">${e.ex.map(exHtml).join('')}</div></article>`;
}

function html() {
  return `<div class="guide-head"><h2>${t('guide.title')}</h2>
      <button type="button" class="icon-btn guide-close" aria-label="${esc(t('common.close'))}">✕</button></div>
    <div class="guide-body">
      <section id="g-variants"><h3>${t('guide.variants')}</h3>
        <p class="guide-lead">${t('guide.variantsLead')}</p>
        ${VARIANTS.map(v => `<article class="guide-item" id="g-${v.id}"><h4>${esc(t(`g.${v.id}.title`))} <small>${esc(v.en)}</small></h4>
          <p>${esc(t(`g.${v.id}.text`))}</p><p class="guide-how">${esc(t(`g.${v.id}.how`))}</p><div class="guide-meta">${esc(t(`g.${v.id}.pick`))}</div>
          <div class="guide-exs">${v.ex.map(exHtml).join('')}</div></article>`).join('')}
      </section>
      <section id="g-rarity"><h3>${t('guide.rarity')}</h3>
        <p class="guide-lead">${t('guide.rarityLead')}</p>
        ${MODERN.map(e => rarityHtml(e, true)).join('')}
      </section>
      <section id="g-legacy"><h3>${t('guide.legacy')}</h3>
        <p class="guide-lead">${t('guide.legacyLead')}</p>
        ${LEGACY.map(e => rarityHtml(e, false)).join('')}
        <article class="guide-item" id="g-r-other"><h4>${t('guide.other')}</h4>
          <ul class="guide-other">${OTHER.map((values, i) => `<li>${values.map(v => `<code>${esc(v)}</code>`).join(' ')} — ${esc(t('g.other.' + i))}</li>`).join('')}</ul>
          <div class="guide-meta">${t('guide.otherPromo')}</div></article>
      </section>
    </div>
    <div class="guide-toc" role="navigation" aria-label="${esc(t('guide.toc'))}">
      <a href="#g-variants" data-to="variants">${t('guide.tocVariants')}</a>
      <a href="#g-rarity" data-to="rarity">${t('guide.rarity')}</a>
      <a href="#g-legacy" data-to="legacy">${t('guide.legacy')}</a></div>`;
}

// ---------- Dialog ----------

let dlg = null, openCard = null, builtLang = '';

/** Wire up the app's card dialog: openCard(card) shows a card from the catalog. */
export function initGuide({ onCard }) { openCard = onCard; }

function build() {
  dlg = document.createElement('dialog');
  dlg.id = 'guide';
  dlg.className = 'guide';
  document.body.append(dlg);
  dlg.addEventListener('click', e => {
    if (e.target.closest('.guide-close')) { dlg.close(); return; }
    const to = e.target.closest('[data-to]');
    if (to) { e.preventDefault(); scrollToAnchor(to.dataset.to); return; }
    const b = e.target.closest('[data-ex]');
    if (b) showExample(b.dataset.ex, b.querySelector('img'));
  });
  // Going from the card dialog to a set or a Pokémon leaves the screen — "Basics" closes together with the dialog.
  document.getElementById('dlg')?.addEventListener('click', e => {
    if (dlg.open && e.target.closest('#cardSet, [data-pokemon]')) dlg.close();
  }, true);
}

function showExample(id, img) {
  const card = S.byId && S.byId.get(id);
  if (card && openCard) {
    // The card dialog must lie over "Basics": if it is open under them, reopen it.
    const cardDlg = document.getElementById('dlg');
    if (cardDlg && cardDlg.open) cardDlg.close();
    openCard(card);
    return;
  }
  const small = imgOf(id);
  const name = [...VARIANTS, ...ALL_RARITIES].flatMap(e => e.ex).find(e => e.id === id)?.name || '';
  openViewer(hiresOf(small), { fallback: (img && img.currentSrc) || small, caption: name });
}

function scrollToAnchor(anchor) {
  const el = dlg.querySelector(`#g-${CSS.escape(anchor || '')}`);
  if (!el) { dlg.scrollTop = 0; return; }
  const head = dlg.querySelector('.guide-head');
  dlg.scrollTop += el.getBoundingClientRect().top - (head ? head.getBoundingClientRect().bottom : 0) - 8;
}

/**
 * Open "Basics", optionally at an entry (holo, reverse, promo, rarity, r-ir…).
 * It opens over everything, including the card dialog; closing returns to it.
 */
export function openGuide(anchor = '') {
  if (!dlg) build();
  // The text is rebuilt after an interface language change.
  if (!dlg.innerHTML || builtLang !== lang()) {
    dlg.innerHTML = html();
    dlg.setAttribute('aria-label', t('guide.title'));
    builtLang = lang();
  }
  // "Basics" already open under the card dialog are raised to the top.
  if (dlg.open) dlg.close();
  dlg.showModal();
  dlg.scrollTop = 0;
  if (anchor) requestAnimationFrame(() => scrollToAnchor(anchor));
  dlg.querySelector('.guide-close').focus({ preventScroll: true });
}

/**
 * Extend the rendered card dialog: tapping the image — full screen,
 * "?" next to the rarity and the variant choice — the "Basics" entry.
 */
export function decorateCard(root, card) {
  if (!root || !card) return;
  const img = root.querySelector('img.cardimg');
  if (img) {
    img.setAttribute('role', 'button');
    img.setAttribute('tabindex', '0');
    img.setAttribute('aria-label', t('guide.fullscreen'));
    const show = () => openViewer(hiresOf(card.image), { fallback: card.image, caption: card.name });
    img.onclick = show;
    img.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); } };
  }
  const q = (anchor, label) => `<a href="#guide" class="guide-q" data-guide="${esc(anchor)}" aria-label="${esc(label)}" title="${esc(label)}">?</a>`;
  const rarity = root.querySelector('.card-rarity');
  if (rarity && card.rarity && !rarity.nextElementSibling?.matches('.guide-q')) {
    rarity.insertAdjacentHTML('afterend', q(guideAnchorFor(card.rarity), t('guide.whatIs', { rarity: card.rarity })));
  }
  const legend = root.querySelector('.variant-picker legend');
  if (legend && !legend.querySelector('.guide-q')) legend.insertAdjacentHTML('beforeend', ' ' + q('variants', t('guide.variantsDiff')));
  root.querySelectorAll('.guide-q').forEach(a => a.onclick = e => { e.preventDefault(); openGuide(a.dataset.guide); });
}
