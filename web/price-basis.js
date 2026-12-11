// «На чём основана цена»: источник и дата снимка, значения Cardmarket и TCGplayer, метки «мало данных» и
// «старый снимок», ссылки «проверить» на поиск площадок. Только данные каталога на устройстве и ссылки, без запросов.

/** Снимок старше этого — «старый»: цены собираются раз в 30 дней, плюс запас на очередь сбора. */
export const STALE_DAYS = 45;
const DAY = 864e5;
const num = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;

/** Самая свежая дата из строки prices_at («2026/12/09 / 2026/12/10», «CM 2026-12-10T… / TCG …»), мс UTC или 0. */
export function snapshotTime(card) {
  const dates = [...String(card?.prices_at || '').matchAll(/(\d{4})[-/](\d{2})[-/](\d{2})/g)]
    .map(m => Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).filter(Number.isFinite);
  if (dates.length) return Math.max(...dates);
  return num(card?.updated_at) && num(card?.cm_trend) + num(card?.cm_avg30) + num(card?.tcg_market) ? num(card.updated_at) : 0;
}

/**
 * Разбор цены карты. used — какое значение берёт оценка приложения (как priceOf):
 * 'cm_trend' | 'cm_avg30' | 'tcg_market' | ''.
 * littleData: оценка держится на одном значении (нет второго источника для сверки) или trend и avg30 Cardmarket
 * расходятся больше чем вдвое — рынок тонкий или цена скачет.
 */
export function priceBasis(card, now = Date.now()) {
  const cm = { low: num(card?.cm_low), avg30: num(card?.cm_avg30), trend: num(card?.cm_trend), reverse: num(card?.cm_rev_trend) };
  const tcg = { market: num(card?.tcg_market), reverse: num(card?.tcg_rev_market) };
  const used = cm.trend ? 'cm_trend' : cm.avg30 ? 'cm_avg30' : tcg.market ? 'tcg_market' : '';
  const values = [cm.trend, cm.avg30, tcg.market].filter(Boolean).length;
  const spread = cm.trend && cm.avg30 ? Math.max(cm.trend, cm.avg30) / Math.min(cm.trend, cm.avg30) : 1;
  const snapshot = snapshotTime(card);
  return {
    source: String(card?.price_source || ''), snapshot, cm, tcg, used,
    littleData: !!used && (values < 2 || spread > 2),
    stale: !!used && (!snapshot || now - snapshot > STALE_DAYS * DAY),
    excluded: String(card?.prices_at || '').includes('неоднозначный'),
  };
}

/** Поисковая строка для площадок: имя, номер/напечатано, сет. */
export function searchQuery(card, set = {}) {
  const number = String(card?.number || '').trim();
  const printed = set.printed && /^\d+$/.test(number) && !/promo/i.test(set.name || '') ? number + '/' + set.printed : number;
  return [card?.name, printed, set.name || card?.set_name].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** Ссылки «проверить»: поиск Cardmarket, TCGplayer и проданные лоты eBay. Без парсинга, только переход. */
export function verifyLinks(card, set = {}) {
  const q = encodeURIComponent(searchQuery(card, set));
  const name = encodeURIComponent(String(card?.name || ''));
  return [
    ['Cardmarket', `https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=${name}`],
    ['TCGplayer', `https://www.tcgplayer.com/search/pokemon/product?q=${q}`],
    ['eBay', `https://www.ebay.com/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1`],
  ];
}
