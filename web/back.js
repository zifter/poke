/**
 * The system "Back" button (Android, gesture, Alt+←) works like the app's "←" and "Close" buttons.
 *
 * While there is somewhere to go back to (a dialog is open, a nested screen, or not the first tab), the history holds
 * exactly one placeholder entry. "Back" removes it (popstate) → we take the app's step back → if there is
 * still somewhere to go, we push the placeholder again. When there is nowhere to go back, there is no placeholder and "Back" leaves the app.
 * A step back taken with an on-screen button removes the extra placeholder itself (history.back, skipping the popstate).
 * The page URL does not change, so a reload and an installed PWA behave as before.
 */

const KEY = 'pokedexBack';

/** Dialogs in opening order: the top one is the last (the DOM order does not match the display layer). */
const stack = [];

/** Close the top dialog the same way as Escape: cancel first (the camera stops its stream), then close. */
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
 * depth() — whether there is somewhere to go back to inside the app, apart from dialogs.
 * back() — one step back through screens (dialogs are closed here too, before screens).
 */
export function initBack({ depth, back, root = document.body }) {
  let guard = history.state?.[KEY] === true; // a placeholder left over after a reload
  let skip = 0;                               // how many popstates we triggered ourselves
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
