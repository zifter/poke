// Our own camera screen: the viewfinder right away, a "Gallery" button next to it. The Android system camera
// (input capture) does not offer the gallery — its thumbnail opens a viewer without picking.
// The frame lives only in memory: it is passed into the same <input type="file"> as a gallery pick,
// so the photo handlers do not change. No camera or no access — the gallery button remains.
import { t } from './i18n.js';
import { FRAME_PREFIX } from './qr-transfer.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function deliver(input, blob) {
  const dt = new DataTransfer();
  dt.items.add(new File([blob], 'camera.jpg', { type: blob.type || 'image/jpeg' }));
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function grab(video, track) {
  // ImageCapture.takePhoto — the full sensor resolution (Chrome Android); otherwise a video frame.
  if (typeof ImageCapture === 'function' && track) {
    try { return await new ImageCapture(track).takePhoto(); } catch (err) { /* video frame below */ }
  }
  const c = document.createElement('canvas');
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  return new Promise((ok, fail) => c.toBlob(b => b ? ok(b) : fail(new Error('frame')), 'image/jpeg', 0.92));
}

// Match the exact links emitted by sharing.js, including legacy shared.js fragments.
// Only the validated fragment travels to the local viewer, never a scanned origin or path.
export function collectionRoute(text) {
  const match = /^https:\/\/(?:poke|cards)\.zifter\.dev\/shared(?:\.html)?#((?:s\.)?[\w-]{22}|[ds]\/[\w-]{1,200}\/[a-f0-9-]{36})$/.exec(text);
  return match ? './shared.html#' + match[1] : null;
}

function linkOffer(dlg, close) {
  const button = dlg.querySelector('.camera-offer');
  let destination;
  button.onclick = () => {
    if (!destination) return;
    if (!navigator.onLine) { button.textContent = t('camera.linkOffline'); return; }
    close();
    location.assign(destination);
  };
  return route => {
    destination = route;
    button.hidden = !route;
    if (!route) return;
    const label = t(navigator.onLine ? 'camera.openCollection' : 'camera.linkOffline');
    if (button.textContent !== label) button.textContent = label;
  };
}

// input — an element or a function returning it (the screen may re-render while the camera is open).
// The card viewfinder can offer a link or switch to the animated collection receiver.
export function openCamera(input, { onFriendQr = null } = {}) {
  const target = () => typeof input === 'function' ? input() : input;
  if (!target() || target().disabled) return;
  const dlg = document.createElement('dialog');
  dlg.className = 'camera';
  dlg.setAttribute('aria-label', t('camera.aria'));
  dlg.innerHTML = `
    <video playsinline muted autoplay></video>
    <p class="camera-msg" role="status" hidden></p>
    <button type="button" class="camera-close" aria-label="${esc(t('camera.close'))}">✕</button>
    <div class="camera-bar">
      <button type="button" class="camera-gallery">${esc(t('camera.gallery'))}</button>
      <button type="button" class="camera-shoot" aria-label="${esc(t('camera.shoot'))}" disabled></button>
      <span></span>
    </div>
    <button type="button" class="camera-offer" hidden>${esc(t('camera.friendQr'))}</button>`;
  document.body.append(dlg);
  const video = dlg.querySelector('video'), shoot = dlg.querySelector('.camera-shoot'), msg = dlg.querySelector('.camera-msg');
  let stream = null, closed = false;
  const stop = () => { stream?.getTracks().forEach(tr => tr.stop()); stream = null; };
  const close = () => { if (closed) return; closed = true; stop(); document.removeEventListener('visibilitychange', onHide); if (dlg.open) dlg.close(); dlg.remove(); };
  const onHide = () => { if (document.hidden) close(); };
  const fail = () => { msg.textContent = t('camera.noAccess'); msg.hidden = false; shoot.hidden = true; };
  document.addEventListener('visibilitychange', onHide);
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dlg.querySelector('.camera-close').onclick = close;
  // Gallery: close the camera and open the system photo picker in the same tap.
  dlg.querySelector('.camera-gallery').onclick = () => { close(); target()?.click(); };
  shoot.onclick = async () => {
    shoot.disabled = true;
    try { const blob = await grab(video, stream?.getVideoTracks()[0]); close(); const el = target(); if (el && !el.disabled) deliver(el, blob); }
    catch (err) { shoot.disabled = false; }
  };
  dlg.showModal();
  if (!navigator.mediaDevices?.getUserMedia) return fail();
  navigator.mediaDevices.getUserMedia({ audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } } })
    .then(s => {
      if (closed) { s.getTracks().forEach(tr => tr.stop()); return; }
      stream = s; video.srcObject = s;
      video.onloadedmetadata = () => { video.play().catch(() => {}); shoot.disabled = false; };
      if (onFriendQr) watchFriendQr();
    })
    .catch(fail);
  async function watchFriendQr() {
    const offer = dlg.querySelector('.camera-offer');
    const showLink = linkOffer(dlg, close);
    let detect;
    try { detect = await createQrDetector(); } catch { return; }
    // Slow on purpose: this is a hint, not the scanner; the card photo stays the main job of this screen.
    while (!closed) {
      try {
        if (video.readyState >= 2) {
          for (const text of await detect(video)) {
            const route = collectionRoute(text);
            if (route) { showLink(route); break; }
            if (text.startsWith(FRAME_PREFIX)) {
              offer.textContent = t('camera.friendQr');
              offer.onclick = () => { close(); onFriendQr(); };
              offer.hidden = false;
              return;
            }
          }
        }
      } catch { /* a bad frame: the next one */ }
      await new Promise(resolve => setTimeout(resolve, 700));
    }
  }
}

// ---------- QR scanning (the offline collection transfer, web/offline-share.js) ----------
// BarcodeDetector where the browser has it (Chrome Android), otherwise jsQR (web/vendor/jsQR.js, Apache-2.0; Safari iOS).
// Frames are read from the live video in memory only; nothing is stored.

/** A detector: async (video | canvas) → [text, …]. forceJsQr — the fallback path even where BarcodeDetector exists (tests). */
export async function createQrDetector({ forceJsQr = false } = {}) {
  if (!forceJsQr && typeof BarcodeDetector === 'function') {
    try {
      if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        return async source => (await detector.detect(source)).map(code => code.rawValue);
      }
    } catch { /* jsQR below */ }
  }
  await import('./vendor/jsQR.js');
  const decode = self.jsQR;
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async source => {
    const w = source.videoWidth || source.width, h = source.videoHeight || source.height;
    if (!w || !h) return [];
    // jsQR on at most ~800 px: enough for a code that fills a third of the frame, fast enough on a phone.
    const scale = Math.min(1, 800 / Math.max(w, h));
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const code = decode(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
    return code ? [code.data] : [];
  };
}

/**
 * The camera screen in scanning mode: onText(text) for animated frames; it returns true to close the scanner.
 * Returns { close, say(text) } — say() shows progress at the bottom of the screen.
 */
export function openQrScanner({ onText, hint = '', onClose = () => {} }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'camera camera-scan';
  dlg.setAttribute('aria-label', t('camera.aria'));
  dlg.innerHTML = `
    <video playsinline muted autoplay></video>
    <div class="scan-frame" aria-hidden="true"></div>
    <button type="button" class="camera-offer" hidden></button>
    <p class="camera-msg" role="alert" hidden></p>
    <button type="button" class="camera-close" aria-label="${esc(t('camera.close'))}">✕</button>
    <p class="scan-status" role="status">${esc(hint)}</p>`;
  document.body.append(dlg);
  const video = dlg.querySelector('video'), msg = dlg.querySelector('.camera-msg'), status = dlg.querySelector('.scan-status');
  let stream = null, closed = false, timer = 0;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    stream?.getTracks().forEach(tr => tr.stop());
    document.removeEventListener('visibilitychange', onHide);
    if (dlg.open) dlg.close();
    dlg.remove();
    onClose();
  };
  const onHide = () => { if (document.hidden) close(); };
  document.addEventListener('visibilitychange', onHide);
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dlg.querySelector('.camera-close').onclick = close;
  dlg.showModal();
  const fail = () => { msg.textContent = t('camera.noAccess'); msg.hidden = false; };
  if (!navigator.mediaDevices?.getUserMedia) { fail(); return { close, say: () => {} }; }
  const showLink = linkOffer(dlg, close);
  const detectorReady = createQrDetector();
  navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })
    .then(async s => {
      if (closed) { s.getTracks().forEach(tr => tr.stop()); return; }
      stream = s; video.srcObject = s;
      await video.play().catch(() => {});
      const detect = await detectorReady;
      const tick = async () => {
        if (closed) return;
        try {
          if (video.readyState >= 2) {
            for (const text of await detect(video)) {
              if (closed) return;
              const route = collectionRoute(text);
              if (route) { showLink(route); break; }
              if (text.startsWith(FRAME_PREFIX)) {
                showLink(null);
                if (onText(text) === true) return close();
              }
            }
          }
        } catch { /* a bad frame: the next one */ }
        if (!closed) timer = setTimeout(tick, 60);
      };
      tick();
    })
    .catch(fail);
  return { close, say: text => { status.textContent = text; } };
}
