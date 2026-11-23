// Раздел «Основы»: что такое холо, реверс, промо и рарности английских карт.
// Текст встроен в модуль (работает офлайн), картинки — через общий кэш картинок service worker.
// Открывается отдельным полноэкранным <dialog> поверх текущего экрана; окно карты и просмотр
// картинки открываются поверх него и возвращают обратно в «Основы».

import { S, esc } from './core.js';
import { openViewer, hiresOf } from './viewer.js';

// ---------- Данные ----------

/** Пример: card_id из pokemontcg.io (совпадает с каталогом) и короткая подпись. */
const ex = (id, name, note = '') => ({ id, name, note });

const VARIANTS = [
  {
    id: 'holo', title: 'Холо', en: 'holofoil',
    text: 'Блестит только иллюстрация: окно с покемоном переливается радугой, рамка и текст матовые.',
    how: 'Наклони карту под светом: переливается картинка внутри рамки, всё остальное — нет. До 2023 года холо была отдельной редкостью (Rare Holo); в Scarlet & Violet все карты со звездой ★ печатаются холо.',
    pick: 'В окне карты — вариант «Холо».',
    ex: [ex('base1-4', 'Charizard, Base Set', 'классическая холо 1999 года: блестит окно с Чаризардом')],
  },
  {
    id: 'reverse', title: 'Реверс', en: 'reverse holo',
    text: 'Наоборот: блестит всё, кроме иллюстрации — рамка, фон, поле с текстом. Сама картинка матовая.',
    how: 'Реверс бывает у карт ● ◆ ★, в бустере обычно 1–2 реверса. У ex и более редких реверса нет. В сете 151 на реверсах узор из покеболов или мастерболов. Цена реверса — в окне карты, колонка «Реверс».',
    pick: 'В окне карты — вариант «Реверс».',
    ex: [ex('sv3pt5-25', 'Pikachu, 151', 'в базе одна картинка для обычной и реверс-версии: на настоящем реверсе блестит рамка и поле вокруг Пикачу, а сам он — нет')],
  },
  {
    id: 'promo', title: 'Промо', en: 'promo',
    text: 'Карты не из бустеров обычного сета: из коллекционных коробок, наборов, журналов, препрелизов и турниров.',
    how: 'Вместо символа сета — знак PROMO с чёрной звездой и свой номер: SWSH015 у Sword & Shield, 001 со знаком SVP у Scarlet & Violet (на Cardmarket эти сеты — PR-SW и PR-SV). Ещё бывают обычные карты сета со штампом на иллюстрации: «Prerelease», «Staff», логотип турнира или магазина — номер у них как у карты сета.',
    pick: 'Карта промосета ищется по коду: SVP 27, SWSH015, PR-SV 27. Обычную карту со штампом отметь вариантом «Промо».',
    ex: [ex('svp-27', 'Pikachu, SVP 027', 'промо Scarlet & Violet'), ex('swshp-SWSH015', 'Cinderace V, SWSH015', 'промо Sword & Shield')],
  },
];

// sym: символ редкости и его цвет на карте (black — чёрный, silver — серебристый, gold — золотой).
const MODERN = [
  { id: 'r-common', title: 'Common', ru: 'обычная', sym: '●', tone: 'black', values: ['Common'],
    text: 'Чёрный кружок. Самые частые карты, их больше всего в бустере. Не блестят (кроме реверс-версии).',
    ex: [ex('sv3pt5-1', 'Bulbasaur, 151')] },
  { id: 'r-uncommon', title: 'Uncommon', ru: 'необычная', sym: '◆', tone: 'black', values: ['Uncommon'],
    text: 'Чёрный ромб. Встречаются реже обычных, обычно 3 в бустере. Тоже без блеска, кроме реверса.',
    ex: [ex('sv3pt5-2', 'Ivysaur, 151')] },
  { id: 'r-rare', title: 'Rare', ru: 'редкая', sym: '★', tone: 'black', values: ['Rare'],
    text: 'Чёрная звезда. В каждом бустере минимум одна карта ★ или ещё реже. В Scarlet & Violet такие карты холо; в старых сетах Rare без блеска.',
    ex: [ex('sv3pt5-26', 'Raichu, 151')] },
  { id: 'r-holo-rare', title: 'Holo Rare', ru: 'редкая холо', sym: '★', tone: 'black', values: ['Rare Holo'],
    text: 'Чёрная звезда и блестящая иллюстрация. Так в каталоге называются холо-редкие сетов до 2023 года.',
    ex: [ex('swsh1-14', 'Rillaboom, Sword & Shield')] },
  { id: 'r-double', title: 'Double Rare', ru: 'двойная редкая', sym: '★★', tone: 'black', values: ['Double Rare'],
    text: 'Две чёрные звезды. Покемоны ex: «ex» в имени, много HP, при нокауте соперник берёт 2 приза. Рамка обычная, как у остальных карт.',
    ex: [ex('sv3pt5-6', 'Charizard ex, 151'), ex('sv8-57', 'Pikachu ex, Surging Sparks')] },
  { id: 'r-ultra', title: 'Ultra Rare', ru: 'ультраредкая', sym: '★★', tone: 'silver', values: ['Ultra Rare'],
    text: 'Две серебристые звезды. Full art: ex или тренер на всю карту, без окна иллюстрации, поверхность рельефная. Номер больше размера сета.',
    ex: [ex('sv8-219', 'Pikachu ex, 219/191')] },
  { id: 'r-ir', title: 'Illustration Rare', ru: 'иллюстрированная', sym: '★', tone: 'gold', values: ['Illustration Rare'],
    text: 'Одна золотая звезда. Обычный покемон (не ex) с художественной картинкой на всю карту, без рамки вокруг иллюстрации. Номер больше размера сета.',
    ex: [ex('sv3pt5-173', 'Pikachu, 173/165')] },
  { id: 'r-sir', title: 'Special Illustration Rare', ru: 'особая иллюстрированная, SIR', sym: '★★', tone: 'gold', values: ['Special Illustration Rare'],
    text: 'Две золотые звезды. Как Illustration Rare, но для ex и тренеров: сюжетная картинка на всю карту. Обычно самые дорогие карты сета.',
    ex: [ex('sv8-238', 'Pikachu ex, 238/191')] },
  { id: 'r-hyper', title: 'Hyper Rare', ru: 'гипер, «золотая»', sym: '★★★', tone: 'gold', values: ['Hyper Rare'],
    text: 'Три золотые звезды. Вся карта золотая, с рельефом. Последние номера сета.',
    ex: [ex('sv8-247', 'Pikachu ex, 247/191')] },
  { id: 'r-ace', title: 'ACE SPEC', ru: 'эйс спек', sym: 'ACE', tone: 'black', values: ['ACE SPEC Rare', 'Rare ACE'],
    text: 'Карта-тренер с крупной плашкой ACE SPEC. В колоде можно держать только одну такую карту. Есть в Scarlet & Violet с 2024 года (Temporal Forces) и в Black & White (в каталоге — Rare ACE).',
    ex: [ex('sv5-153', 'Master Ball, Temporal Forces')] },
  { id: 'r-shiny', title: 'Shiny Rare', ru: 'шайни', sym: '★', tone: 'gold', values: ['Shiny Rare', 'Shiny Ultra Rare', 'Rare Shiny', 'Rare Shiny GX'],
    text: 'Покемон в редкой «шайни»-окраске (другого цвета, чем обычно) на блестящем фоне. Номер больше размера сета. Shiny Ultra Rare — то же для ex. Сеты: Paldean Fates, Shining Fates, Hidden Fates.',
    ex: [ex('sv4pt5-131', 'Pikachu, Paldean Fates')] },
];

const LEGACY = [
  { id: 'r-v', title: 'Rare Holo V', ru: 'покемон V', values: ['Rare Holo V', 'Holo Rare V'],
    text: 'Sword & Shield (2020–2023): большая буква V после имени, холо-иллюстрация, при нокауте соперник берёт 2 приза.',
    ex: [ex('swsh4-43', 'Pikachu V, Vivid Voltage')] },
  { id: 'r-vmax', title: 'Rare Holo VMAX / VSTAR', ru: 'VMAX и VSTAR', values: ['Rare Holo VMAX', 'Holo Rare VMAX', 'Rare Holo VSTAR', 'Holo Rare VSTAR'],
    text: 'VMAX — гигантская форма покемона, картинка вылезает за рамку, очень много HP, 3 приза. VSTAR — с плашкой VSTAR (2022–2023).',
    ex: [ex('swsh4-44', 'Pikachu VMAX, Vivid Voltage')] },
  { id: 'r-rare-ultra', title: 'Ultra Rare (старые сеты)', ru: 'full art', values: ['Rare Ultra'],
    text: 'Full art версия V, GX, EX или тренера: картинка на всю карту, рельефная поверхность, номер обычно больше размера сета.',
    ex: [ex('swsh4-170', 'Pikachu V, 170/185')] },
  { id: 'r-rainbow', title: 'Rainbow Rare', ru: 'радужная', values: ['Rare Rainbow'],
    text: 'Вся карта в пастельной радуге и переливается. Sun & Moon и Sword & Shield (2017–2022), обычно GX, VMAX и тренеры.',
    ex: [ex('swsh4-188', 'Pikachu VMAX, 188/185')] },
  { id: 'r-secret', title: 'Secret Rare', ru: 'секретная', values: ['Rare Secret'],
    text: 'Номер больше размера сета («сверх списка»). В Sword & Shield это в основном золотые карты с рельефом: предметы, тренеры, V.',
    ex: [ex('swsh1-211', 'Zacian V, 211/202')] },
  { id: 'r-amazing', title: 'Amazing Rare', ru: 'удивительная', values: ['Amazing Rare'],
    text: 'Sword & Shield (2020–2021): покемон на радужном «брызжущем» фоне выходит за рамку иллюстрации.',
    ex: [ex('swsh4-9', 'Celebi, Vivid Voltage')] },
];

/** Остальные значения поля rarity каталога (pokemontcg.io /v2/rarities) — коротко, без примеров. */
const OTHER = [
  [['Rare Holo ex', 'Rare Holo EX', 'Rare Holo GX'], 'холо-покемоны ex старых сетов EX (2003–2007), EX (2012–2016) и GX (2017–2019).'],
  [['Rare BREAK'], 'горизонтальная золотистая карта BREAK-эволюции (XY, 2015–2016).'],
  [['Rare Prism Star'], 'знак призмы после имени, в колоде одна такая карта (Sun & Moon).'],
  [['Radiant Rare'], '«сияющий» покемон в другой окраске, в колоде один (Sword & Shield, 2022–2023).'],
  [['Trainer Gallery Rare Holo'], 'подсерия Trainer Gallery с номерами TG01… (Sword & Shield, 2022–2023).'],
  [['Rare Holo LV.X', 'Rare Prime', 'LEGEND'], 'эпоха Diamond & Pearl и HeartGold SoulSilver (2007–2011).'],
  [['Rare Holo Star', 'Rare Shining'], 'старые сеты Neo и EX: звезда после имени или «сияющие» покемоны.'],
  [['Classic Collection'], 'перепечатки классических карт в Celebrations (2021).'],
  [['Black White Rare', 'Mega Hyper Rare', 'MEGA_ATTACK_RARE'], 'новейшие обозначения Black Bolt / White Flare и серии Mega Evolution (2025–2026).'],
  [['Pikachu Rare', 'Futuristic Rare'], 'единичные обозначения отдельных наборов.'],
];

const ALL_RARITIES = [...MODERN, ...LEGACY];

/** Якорь пункта «Основ» для значения rarity из каталога. */
export function guideAnchorFor(rarity) {
  const r = String(rarity || '').trim();
  if (!r) return 'rarity';
  if (r === 'Promo') return 'promo';
  const hit = ALL_RARITIES.find(e => e.values.includes(r));
  if (hit) return hit.id;
  return OTHER.some(([values]) => values.includes(r)) ? 'r-other' : 'rarity';
}

// ---------- Рендер ----------

const imgOf = id => {
  const c = S.byId && S.byId.get(id);
  if (c && c.image) return c.image;
  const i = id.indexOf('-');
  return `https://images.pokemontcg.io/${id.slice(0, i)}/${id.slice(i + 1)}.png`;
};

function exHtml(e) {
  return `<figure class="guide-fig"><button type="button" class="guide-ex" data-ex="${esc(e.id)}" aria-label="Пример: ${esc(e.name)}">
      <img src="${esc(imgOf(e.id))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"></button>
    <figcaption><b>${esc(e.name)}</b>${e.note ? `<span>${esc(e.note)}</span>` : ''}</figcaption></figure>`;
}

function rarityHtml(e, withSym) {
  return `<article class="guide-item" id="g-${e.id}">
    <h4>${withSym ? `<span class="guide-sym ${e.tone}" aria-hidden="true">${esc(e.sym)}</span>` : ''}${esc(e.title)} <small>${esc(e.ru)}</small></h4>
    <p>${esc(e.text)}</p>
    <div class="guide-meta">В каталоге: ${e.values.map(v => `<code>${esc(v)}</code>`).join(' ')}</div>
    <div class="guide-exs">${e.ex.map(exHtml).join('')}</div></article>`;
}

function html() {
  return `<div class="guide-head"><h2>Основы</h2>
      <button type="button" class="icon-btn guide-close" aria-label="Закрыть">✕</button></div>
    <div class="guide-body">
      <section id="g-variants"><h3>Варианты одной карты</h3>
        <p class="guide-lead">Одна и та же карта бывает в нескольких исполнениях — в окне карты это выбор «Вариант». Наклони карту под светом и посмотри, что блестит: ничего — «Обычная», картинка — «Холо», всё кроме картинки — «Реверс». Нажми на пример, чтобы открыть карту или увеличить её.</p>
        ${VARIANTS.map(v => `<article class="guide-item" id="g-${v.id}"><h4>${esc(v.title)} <small>${esc(v.en)}</small></h4>
          <p>${esc(v.text)}</p><p class="guide-how">${esc(v.how)}</p><div class="guide-meta">${esc(v.pick)}</div>
          <div class="guide-exs">${v.ex.map(exHtml).join('')}</div></article>`).join('')}
      </section>
      <section id="g-rarity"><h3>Рарности</h3>
        <p class="guide-lead">Символ редкости напечатан внизу карты рядом с номером. Если номер больше размера сета (например 199/165) — это карта сверх основного списка: так обычно у Illustration Rare и всего, что реже. Ниже — обозначения Scarlet & Violet (с 2023 года) и как они записаны в каталоге.</p>
        ${MODERN.map(e => rarityHtml(e, true)).join('')}
      </section>
      <section id="g-legacy"><h3>Старые сеты</h3>
        <p class="guide-lead">Sword & Shield, Sun & Moon и раньше: символы ● ◆ ★ те же, а особые карты узнаются по типу и оформлению.</p>
        ${LEGACY.map(e => rarityHtml(e, false)).join('')}
        <article class="guide-item" id="g-r-other"><h4>Остальные обозначения</h4>
          <ul class="guide-other">${OTHER.map(([values, text]) => `<li>${values.map(v => `<code>${esc(v)}</code>`).join(' ')} — ${esc(text)}</li>`).join('')}</ul>
          <div class="guide-meta"><code>Promo</code> — см. «Промо» выше.</div></article>
      </section>
    </div>
    <div class="guide-toc" role="navigation" aria-label="Пункты раздела">
      <a href="#g-variants" data-to="variants">Холо, реверс, промо</a>
      <a href="#g-rarity" data-to="rarity">Рарности</a>
      <a href="#g-legacy" data-to="legacy">Старые сеты</a></div>`;
}

// ---------- Диалог ----------

let dlg = null, openCard = null;

/** Подключить окно карты приложения: openCard(card) показывает карту из каталога. */
export function initGuide({ onCard }) { openCard = onCard; }

function build() {
  dlg = document.createElement('dialog');
  dlg.id = 'guide';
  dlg.className = 'guide';
  dlg.setAttribute('aria-label', 'Основы');
  document.body.append(dlg);
  dlg.addEventListener('click', e => {
    if (e.target.closest('.guide-close')) { dlg.close(); return; }
    const to = e.target.closest('[data-to]');
    if (to) { e.preventDefault(); scrollToAnchor(to.dataset.to); return; }
    const b = e.target.closest('[data-ex]');
    if (b) showExample(b.dataset.ex, b.querySelector('img'));
  });
  // Переход из окна карты к сету или покемону уводит с экрана — «Основы» закрываются вместе с окном.
  document.getElementById('dlg')?.addEventListener('click', e => {
    if (dlg.open && e.target.closest('#cardSet, [data-pokemon]')) dlg.close();
  }, true);
}

function showExample(id, img) {
  const card = S.byId && S.byId.get(id);
  if (card && openCard) {
    // Окно карты должно лечь поверх «Основ»: если оно открыто под ними, переоткрываем.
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
 * Открыть «Основы», по желанию — на пункте (holo, reverse, promo, rarity, r-ir…).
 * Открывается поверх всего, в том числе поверх окна карты; закрытие возвращает к нему.
 */
export function openGuide(anchor = '') {
  if (!dlg) build();
  if (!dlg.innerHTML) dlg.innerHTML = html();
  // Уже открытые «Основы» под окном карты поднимаем наверх.
  if (dlg.open) dlg.close();
  dlg.showModal();
  dlg.scrollTop = 0;
  if (anchor) requestAnimationFrame(() => scrollToAnchor(anchor));
  dlg.querySelector('.guide-close').focus({ preventScroll: true });
}

/**
 * Дополнить отрисованное окно карты: нажатие на картинку — полный экран,
 * «?» у редкости и выбора варианта — пункт «Основ».
 */
export function decorateCard(root, card) {
  if (!root || !card) return;
  const img = root.querySelector('img.cardimg');
  if (img) {
    img.setAttribute('role', 'button');
    img.setAttribute('tabindex', '0');
    img.setAttribute('aria-label', 'Открыть картинку во весь экран');
    const show = () => openViewer(hiresOf(card.image), { fallback: card.image, caption: card.name });
    img.onclick = show;
    img.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); } };
  }
  const q = (anchor, label) => `<a href="#guide" class="guide-q" data-guide="${esc(anchor)}" aria-label="${esc(label)}" title="${esc(label)}">?</a>`;
  const rarity = root.querySelector('.card-rarity');
  if (rarity && card.rarity && !rarity.nextElementSibling?.matches('.guide-q')) {
    rarity.insertAdjacentHTML('afterend', q(guideAnchorFor(card.rarity), `Что значит ${card.rarity}`));
  }
  const legend = root.querySelector('.variant-picker legend');
  if (legend && !legend.querySelector('.guide-q')) legend.insertAdjacentHTML('beforeend', ' ' + q('variants', 'Чем отличаются варианты'));
  root.querySelectorAll('.guide-q').forEach(a => a.onclick = e => { e.preventDefault(); openGuide(a.dataset.guide); });
}
