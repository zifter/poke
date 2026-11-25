// 3D-биндер на three.js (web/vendor, офлайн): раскрытый биндер, страницы 3×3 с чёрной подложкой,
// перелистывание вокруг корешка, нажатие на карман открывает карту. Страница рисуется в canvas → текстура.
// Камера: перетаскивание вверх-вниз — наклон, щипок/колесо — приближение, два пальца/правая кнопка — сдвиг,
// быстрый горизонтальный взмах — перелистывание, двойное касание или ⟲ — исходный вид.
// Вращения вокруг биндера нет, один палец не сдвигает (решения владельца 2026-11-25): yaw всегда 0.

import * as THREE from './vendor/three.module.min.js';
import { t } from './i18n.js';

const PAGE_W = 2.3, PAGE_H = 3.05;           // пропорции 9-карманной страницы (≈ 230 × 305 мм)
const TEX_W = 1024, TEX_H = Math.round(TEX_W * PAGE_H / PAGE_W);
const POCKETS = 9;
const images = new Map();                    // url → Promise<HTMLImageElement|null>

function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (!images.has(url)) images.set(url, new Promise(ok => {
    const img = new Image();
    img.crossOrigin = 'anonymous';           // CORS обязателен: иначе canvas «испорчен» и в WebGL не попадёт
    img.decoding = 'async';
    img.onload = () => ok(img);
    // Повтор с меткой в адресе: другой URL минует запись HTTP-кэша без CORS (если SW ещё не активен).
    img.onerror = () => { if (img.src !== url) return ok(null); img.src = url + (url.includes('?') ? '&' : '?') + 'cors=1'; };
    img.src = url;
  }));
  return images.get(url);
}

function pocketRect(i) {
  const mx = TEX_W * 0.045, my = TEX_H * 0.035, gap = TEX_W * 0.025;
  const w = (TEX_W - 2 * mx - 2 * gap) / 3, h = (TEX_H - 2 * my - 2 * gap) / 3;
  const col = i % 3, row = Math.floor(i / 3);
  return { x: mx + col * (w + gap), y: my + row * (h + gap), w, h };
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

/** Рисует страницу (или изнанку обложки) в canvas; картинки дорисовываются по мере загрузки. */
function paintPage(canvas, page, color, onReady) {
  const g = canvas.getContext('2d');
  const draw = () => {
    g.fillStyle = page ? '#141416' : color;
    g.fillRect(0, 0, TEX_W, TEX_H);
    if (!page) {
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(TEX_W * 0.06, TEX_H * 0.04, TEX_W * 0.88, TEX_H * 0.92);
      return;
    }
    page.forEach((s, i) => {
      const r = pocketRect(i);
      g.fillStyle = '#0b0b0c'; roundRect(g, r.x, r.y, r.w, r.h, 10); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 2; g.stroke();
      if (!s) return;
      const url = s.type === 'card' ? (s.card?.image || s.row?.image) : s.type === 'want' ? s.card?.image : '';
      const img = url && imagesReady.get(url);
      if (img) {
        g.save();
        if (s.type === 'want') { g.globalAlpha = 0.28; g.filter = 'grayscale(1)'; }
        roundRect(g, r.x + 4, r.y + 4, r.w - 8, r.h - 8, 8); g.clip();
        g.drawImage(img, r.x + 4, r.y + 4, r.w - 8, r.h - 8);
        g.restore();
      }
      if (s.type === 'dex' || (s.type === 'want' && !img) || (s.type === 'card' && !img)) {
        g.fillStyle = s.type === 'card' ? '#d8d8d8' : 'rgba(255,255,255,0.55)';
        g.textAlign = 'center';
        g.font = `600 ${Math.round(r.w * 0.16)}px -apple-system, Segoe UI, Roboto, sans-serif`;
        const top = s.type === 'dex' ? `#${String(s.dex).padStart(4, '0')}` : (s.card?.number ? t('binder.cardNo', { number: s.card.number }) : '');
        g.fillText(top, r.x + r.w / 2, r.y + r.h * 0.45);
        g.font = `${Math.round(r.w * 0.1)}px -apple-system, Segoe UI, Roboto, sans-serif`;
        const name = s.type === 'dex' ? s.name : (s.card?.name || s.row?.name || '');
        g.fillText(name.length > 16 ? name.slice(0, 15) + '…' : name, r.x + r.w / 2, r.y + r.h * 0.6);
      }
      if (s.type === 'want') {
        g.fillStyle = 'rgba(255,255,255,0.75)'; g.textAlign = 'center';
        g.font = `600 ${Math.round(r.w * 0.09)}px -apple-system, Segoe UI, Roboto, sans-serif`;
        g.fillText(t('binder.missing'), r.x + r.w / 2, r.y + r.h - 14);
      }
    });
    // Блик плёнки кармана.
    const sheen = g.createLinearGradient(0, 0, TEX_W, TEX_H);
    sheen.addColorStop(0, 'rgba(255,255,255,0.07)'); sheen.addColorStop(0.5, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(255,255,255,0.04)');
    g.fillStyle = sheen; g.fillRect(0, 0, TEX_W, TEX_H);
  };
  draw();
  if (page) {
    const urls = [...new Set(page.map(s => s && (s.type === 'card' ? (s.card?.image || s.row?.image) : s.type === 'want' ? s.card?.image : '')).filter(Boolean))];
    urls.forEach(u => loadImage(u).then(img => { if (img && !imagesReady.has(u)) { imagesReady.set(u, img); draw(); onReady(); } }));
  }
}
const imagesReady = new Map();

export async function createBinderViewer(stage, { binder, pages, onPick }) {
  const probe = document.createElement('canvas');
  if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) throw Error('нет WebGL');
  stage.classList.remove('flat');
  stage.innerHTML = '';
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  scene.add(new THREE.AmbientLight(0xffffff, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-2, 6, 4); scene.add(sun);

  const color = new THREE.Color(binder.color || '#b72428');
  // Обложка: две доски и корешок; биндер лежит в плоскости XZ, корешок вдоль Z.
  const boardMat = new THREE.MeshStandardMaterial({ color, roughness: 0.75 });
  const board = (x) => { const m = new THREE.Mesh(new THREE.BoxGeometry(PAGE_W + 0.12, 0.05, PAGE_H + 0.14), boardMat); m.position.set(x, -0.04, 0); scene.add(m); return m; };
  board(-(PAGE_W / 2 + 0.08)); board(PAGE_W / 2 + 0.08);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, PAGE_H + 0.14), boardMat); spine.position.set(0, -0.045, 0); scene.add(spine);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xc9c9cf, metalness: 0.8, roughness: 0.3 });
  for (const z of [-PAGE_H * 0.32, 0, PAGE_H * 0.32]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 8, 24, Math.PI), ringMat);
    ring.rotation.y = Math.PI / 2; ring.position.set(0, 0, z); scene.add(ring);
  }

  const makeTex = () => {
    const c = document.createElement('canvas'); c.width = TEX_W; c.height = TEX_H;
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return { c, t };
  };
  const pageGeo = new THREE.PlaneGeometry(PAGE_W, PAGE_H);
  const flat = (x) => {
    const tex = makeTex();
    const mesh = new THREE.Mesh(pageGeo, new THREE.MeshStandardMaterial({ map: tex.t, roughness: 0.55 }));
    mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, 0, 0); scene.add(mesh);
    return { mesh, ...tex };
  };
  const left = flat(-(PAGE_W / 2 + 0.1)), right = flat(PAGE_W / 2 + 0.1);
  // Перелистываемая страница: поворот вокруг корешка, лицо и изнанка — отдельные текстуры.
  const flipPivot = new THREE.Group(); scene.add(flipPivot);
  const front = makeTex(), back = makeTex();
  const flipGeo = new THREE.PlaneGeometry(PAGE_W, PAGE_H); flipGeo.translate(PAGE_W / 2 + 0.1, 0, 0);
  const flipFront = new THREE.Mesh(flipGeo, new THREE.MeshStandardMaterial({ map: front.t, roughness: 0.55, side: THREE.FrontSide }));
  const flipBack = new THREE.Mesh(flipGeo.clone(), new THREE.MeshStandardMaterial({ map: back.t, roughness: 0.55, side: THREE.BackSide }));
  // Изнанка видна зеркально — отражаем UV по X.
  const uv = flipBack.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  flipFront.rotation.x = flipBack.rotation.x = -Math.PI / 2;
  flipPivot.add(flipFront, flipBack); flipPivot.position.y = 0.004; flipPivot.visible = false;

  const pageOf = (spread, side) => side === 'left' ? (spread === 0 ? null : pages[spread * 2 - 1] ?? null) : (pages[spread * 2] ?? null);
  const paint = (target, page) => { paintPage(target.c, page, binder.color || '#b72428', () => { target.t.needsUpdate = true; }); target.t.needsUpdate = true; };
  let spread = -1, anim = null, raf = 0;

  // Вид: азимут и наклон камеры вокруг точки на столе, приближение, сдвиг точки.
  const HOME = { yaw: 0, pitch: Math.atan2(0.26, 0.97), zoom: 1, tx: 0, tz: 0.08 };
  const LIM = { zoom: [0.7, 5], pitch: [0.04, 1.35], tx: PAGE_W * 1.2, tz: PAGE_H * 0.6 };
  const view = { ...HOME };
  let baseDist = 10;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function place() {
    view.zoom = clamp(view.zoom, ...LIM.zoom);
    view.pitch = clamp(view.pitch, ...LIM.pitch);
    view.tx = clamp(view.tx, -LIM.tx, LIM.tx); view.tz = clamp(view.tz, -LIM.tz, LIM.tz);
    const r = baseDist / view.zoom, sp = Math.sin(view.pitch);
    camera.position.set(view.tx + r * sp * Math.sin(view.yaw), r * Math.cos(view.pitch), view.tz + r * sp * Math.cos(view.yaw));
    camera.lookAt(view.tx, 0, view.tz);
    resetBtn.hidden = Math.abs(view.yaw) < 0.01 && Math.abs(view.pitch - HOME.pitch) < 0.01 && Math.abs(view.zoom - 1) < 0.01
      && Math.abs(view.tx) < 0.01 && Math.abs(view.tz - HOME.tz) < 0.01;
  }
  function resize() {
    const w = stage.clientWidth || 320, h = stage.clientHeight || 400;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Разворот целиком в кадре: по ширине на телефоне, по высоте на широком экране.
    const span = Math.max((PAGE_W * 2 + 0.6) / camera.aspect, PAGE_H + 0.5);
    baseDist = span / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * Math.hypot(0.97, 0.26);
    camera.updateProjectionMatrix();
    place();
  }
  const resetBtn = document.createElement('button');
  resetBtn.className = 'icon-btn binder-reset'; resetBtn.type = 'button'; resetBtn.textContent = '⟲';
  resetBtn.title = resetBtn.ariaLabel = t('binder.resetView'); resetBtn.hidden = true;
  resetBtn.onclick = () => { Object.assign(view, HOME); place(); };
  stage.append(resetBtn);
  const ro = new ResizeObserver(resize); ro.observe(stage); resize();

  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (anim) {
      const k = Math.min(1, (t - anim.start) / 520), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      flipPivot.rotation.z = anim.dir > 0 ? e * Math.PI : Math.PI - e * Math.PI;
      flipPivot.position.y = 0.004 + Math.sin(e * Math.PI) * 0.25;
      if (k >= 1) { anim.done(); anim = null; flipPivot.visible = false; }
    }
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  function show(next) {
    if (next === spread) return;
    if (spread < 0 || anim || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      spread = next; paint(left, pageOf(next, 'left')); paint(right, pageOf(next, 'right')); return;
    }
    const dir = next > spread ? 1 : -1, from = spread;
    if (dir > 0) {   // правая страница уходит налево: лицо — старая правая, изнанка — новая левая
      paint(front, pageOf(from, 'right')); paint(back, pageOf(next, 'left')); paint(right, pageOf(next, 'right'));
    } else {         // левая уходит направо: изнанка — старая левая, лицо — новая правая
      paint(back, pageOf(from, 'left')); paint(front, pageOf(next, 'right')); paint(left, pageOf(next, 'left'));
    }
    flipPivot.rotation.z = dir > 0 ? 0 : Math.PI; flipPivot.visible = true;
    spread = next;
    anim = { dir, start: performance.now(), done: () => { paint(left, pageOf(next, 'left')); paint(right, pageOf(next, 'right')); } };
  }

  // Жесты: см. шапку файла. Касание без движения — карман.
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  const el = renderer.domElement;
  el.style.touchAction = 'none';            // щипок и сдвиг — наши, страница не масштабируется
  const pts = new Map();
  let g = null, lastTap = 0;
  const two = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  function pan(dx, dy) {
    const k = 2 * (baseDist / view.zoom) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / (el.clientHeight || 400);
    const c = Math.cos(view.yaw), sn = Math.sin(view.yaw);
    view.tx += (-c * dx - sn * dy) * k;
    view.tz += (sn * dx - c * dy) * k;
  }
  function pick(e) {
    const r = el.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects([left.mesh, right.mesh])[0];
    if (!hit || anim) return false;
    const side = hit.object === left.mesh ? 'left' : 'right', page = pageOf(spread, side);
    if (!page) return false;
    const x = hit.uv.x * TEX_W, y = (1 - hit.uv.y) * TEX_H;
    const i = [...Array(POCKETS).keys()].find(k => { const p = pocketRect(k); return x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h; });
    if (i === undefined || !page[i]) return false;
    onPick(page[i]); return true;
  }
  el.addEventListener('pointerdown', e => {
    try { el.setPointerCapture(e.pointerId); } catch {}
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) g = { x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: false, multi: false,
      panMode: e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey, saved: { ...view } };
    else if (g) { g.multi = true; g.moved = true; g.two = two(); }
  });
  el.addEventListener('pointermove', e => {
    const prev = pts.get(e.pointerId);
    if (!prev || !g) return;
    const cur = { x: e.clientX, y: e.clientY };
    pts.set(e.pointerId, cur);
    if (pts.size >= 2) {
      const t = two();
      view.zoom *= t.d / g.two.d;
      pan(t.x - g.two.x, t.y - g.two.y);
      g.two = t; place(); return;
    }
    if (!g.moved && Math.hypot(cur.x - g.x0, cur.y - g.y0) < 7) return;
    g.moved = true;
    const dx = cur.x - prev.x, dy = cur.y - prev.y;
    if (g.panMode) pan(dx, dy);
    else view.pitch -= dy * 0.006;   // только наклон, без вращения
    place();
  });
  const end = e => {
    if (!pts.delete(e.pointerId) || !g) return;
    if (pts.size === 1) { g.two = null; const [p] = pts.values(); g.panMode = true; g.x0 = p.x; g.y0 = p.y; return; } // остался палец — двигает
    if (pts.size) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0, dt = performance.now() - g.t0, gs = g; g = null;
    if (e.type === 'pointercancel' || gs.multi) return;
    if (!gs.panMode && dt < 320 && Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
      Object.assign(view, gs.saved); place();   // взмах листает, а не крутит
      stage.closest('dialog')?.querySelector(dx < 0 ? '#bvNext' : '#bvPrev')?.click(); return;
    }
    if (gs.moved) return;
    if (pick(e)) return;
    const now = performance.now();
    if (now - lastTap < 350) { Object.assign(view, HOME); place(); lastTap = 0; } else lastTap = now;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('wheel', e => {
    e.preventDefault();
    if (e.ctrlKey) view.zoom *= Math.exp(-e.deltaY * 0.01);          // щипок на тачпаде
    else if (e.shiftKey) pan(-e.deltaX || -e.deltaY, 0);
    else view.zoom *= Math.exp(-e.deltaY * 0.0015);
    place();
  }, { passive: false });
  return {
    show,
    get view() { return { ...view }; },   // для тестов и отладки: копия, менять нельзя
    dispose() {
      cancelAnimationFrame(raf); ro.disconnect();
      scene.traverse(o => { o.geometry?.dispose(); const m = o.material; if (m) { m.map?.dispose(); m.dispose(); } });
      renderer.dispose(); renderer.domElement.remove(); resetBtn.remove();
    },
  };
}
