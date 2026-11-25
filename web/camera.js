// Свой экран камеры: видоискатель сразу, рядом кнопка «Галерея». Системная камера Android
// (input capture) галерею не даёт — её миниатюра открывает просмотр без выбора.
// Кадр живёт только в памяти: отдаётся в тот же <input type="file">, что и выбор из галереи,
// поэтому обработчики фото не меняются. Нет камеры или доступа — остаётся кнопка галереи.
import { t } from './i18n.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function deliver(input, blob) {
  const dt = new DataTransfer();
  dt.items.add(new File([blob], 'camera.jpg', { type: blob.type || 'image/jpeg' }));
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function grab(video, track) {
  // ImageCapture.takePhoto — полное разрешение сенсора (Chrome Android); иначе кадр видео.
  if (typeof ImageCapture === 'function' && track) {
    try { return await new ImageCapture(track).takePhoto(); } catch (err) { /* кадр видео ниже */ }
  }
  const c = document.createElement('canvas');
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  return new Promise((ok, fail) => c.toBlob(b => b ? ok(b) : fail(new Error('frame')), 'image/jpeg', 0.92));
}

// input — элемент или функция, его возвращающая (экран может перерисоваться, пока открыта камера).
export function openCamera(input) {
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
    </div>`;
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
  // Галерея: закрываем камеру и в том же нажатии открываем системный выбор фото.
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
    })
    .catch(fail);
}
