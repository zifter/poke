/**
 * Системная кнопка «Назад» (Android, жест, Alt+←) работает как кнопки «←» и «Закрыть» приложения.
 *
 * Пока есть куда возвращаться (открыт диалог, вложенный экран или не первая вкладка), в истории лежит
 * ровно одна запись-заглушка. «Назад» снимает её (popstate) → выполняем шаг назад приложения → если ещё
 * есть куда, кладём заглушку снова. Когда возвращаться некуда, заглушки нет и «Назад» уходит из приложения.
 * Шаг назад, сделанный кнопкой на экране, снимает лишнюю заглушку сам (history.back с пропуском popstate).
 * Адрес страницы не меняется, поэтому перезагрузка и установленная PWA ведут себя как раньше.
 */

const KEY = 'pokedexBack';

/** Диалоги в порядке открытия: верхний — последний (DOM-порядок не совпадает со слоем показа). */
const stack = [];

/** Закрыть верхний диалог так же, как Escape: сначала cancel (камера останавливает поток), затем close. */
export function closeTopDialog() {
  const dlg = topDialog();
  if (!dlg) return false;
  const ev = new Event('cancel', { cancelable: true });
  if (dlg.dispatchEvent(ev) && dlg.open) dlg.close();
  return true;
}

export function topDialog() {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].isConnected && stack[i].open) return stack[i];
  return null;
}

/**
 * depth() — есть ли куда возвращаться внутри приложения, кроме диалогов.
 * back() — один шаг назад по экранам (диалоги закрываются здесь же, раньше экранов).
 */
export function initBack({ depth, back, root = document.body }) {
  let guard = history.state?.[KEY] === true; // заглушка осталась после перезагрузки
  let skip = 0;                               // сколько popstate вызвали мы сами
  let queued = false;

  const deep = () => !!topDialog() || !!depth();
  const sync = () => {
    queued = false;
    if (deep() && !guard) { history.pushState({ [KEY]: true }, ''); guard = true; }
    else if (!deep() && guard) { guard = false; skip++; history.back(); }
  };
  const later = () => { if (!queued) { queued = true; queueMicrotask(sync); } };

  addEventListener('popstate', () => {
    if (skip) { skip--; return; }
    guard = false;
    if (!closeTopDialog() && depth()) back();
    later();
  });

  new MutationObserver(records => {
    for (const r of records) {
      const el = r.target;
      if (r.type === 'attributes' && el.tagName === 'DIALOG') {
        const i = stack.indexOf(el);
        if (i >= 0) stack.splice(i, 1);
        if (el.open) stack.push(el);
      }
    }
    later();
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });

  later();
  return { sync };
}
