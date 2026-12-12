// First-launch intro on phones: a glossy 3D ball built from the app's logo drops in and bounces, the button on its seam pulses
// and lights up, the halves split open with a burst of light and sparkles, and the camera flies into the light, which
// dissolves into the app that has been booting underneath the whole time (~2.3 s, tap anywhere to skip).
//
// A classic (non-module) script at the very top of <body> in index.html: it only reads a flag and, on the first launch, puts
// a fixed overlay into the DOM before the rest of the page is painted, so the app never flashes before the ball. It never
// waits for or touches app.js. Renderers:
// - WebGL (intro-gl.js, a hand-written ray-traced shader, ~10 KB): in a worker on an OffscreenCanvas (off the main thread,
//   so the app's boot cannot drop its frames), otherwise on the main thread. Only on capable devices (4+ cores, 3+ GB);
//   when WebGL is missing, the first frame is late (> 0.9 s) or the median frame time of the first frames is too long,
//   it falls back to:
// - CSS 3D (below): preserve-3d layered halves with a hinge, specular highlight, sparkles; transform and opacity keyframes
//   only, so the compositor runs it.
// - prefers-reduced-motion: the still ball and a short fade (~0.5 s).
//
// When it plays (introMode):
// - the page is not controlled by a service worker yet (no earlier visit of the app on this device; app.js registers the SW),
//   and the localStorage flag is not set; storage that throws (private mode, blocked) means "never play" — it could not remember;
// - a touch phone: coarse pointer and a narrow viewport (no desktop, no tablet in landscape);
// - not a deep link: the app after a Drive sign-in (?drive=), after moving from the old address (?moved=) or with a hash;
//   these are existing users, so the flag is set without playing;
// - ?intro forces it (for the owner's preview and the recordings), still honouring reduced motion:
//   ?intro=drop (or gl) forces the WebGL version, ?intro=css the CSS 3D version.
(function (root) {
  'use strict';
  var KEY = 'introSeen';
  var CSS_MS = 2300, REDUCED_MS = 520, READY_MS = 900, GL_FADE_MS = 450;

  /** 'full' | 'reduced' | null. env: { storage, matchMedia(query) → bool, search, hash, controlled }. Sets the flag when it plays. */
  function introMode(env) {
    var params;
    try { params = new URLSearchParams(env.search || ''); } catch (e) { return null; }
    var forced = params.has('intro');
    var storage = env.storage;
    try {
      if (!storage) return null;
      if (!forced) {
        if (storage.getItem(KEY)) return null;
        // An existing user coming back through a deep link: remember, do not play.
        if (env.controlled || params.has('drive') || params.has('moved')) { storage.setItem(KEY, '1'); return null; }
        if (env.hash && env.hash !== '#') return null;
        if (!env.matchMedia('(pointer: coarse)') || !env.matchMedia('(max-width: 820px)')) return null;
      }
      // Set before playing: a reload in the middle of the animation does not replay it.
      storage.setItem(KEY, '1');
    } catch (e) { return null; }
    return env.matchMedia('(prefers-reduced-motion: reduce)') ? 'reduced' : 'full';
  }

  /** The renderer: { renderer: 'gl' | 'css' }. env: { search, cores, memory, saveData }. ?intro=gl|drop / ?intro=css force one. */
  function introPlan(env) {
    var pick = '';
    try { pick = new URLSearchParams(env.search || '').get('intro') || ''; } catch (e) { /* no params */ }
    if (pick === 'css') return { renderer: 'css' };
    if (pick === 'gl' || pick === 'drop') return { renderer: 'gl' };
    var capable = (env.cores || 0) >= 4 && (env.memory === undefined || env.memory >= 3) && !env.saveData;
    return { renderer: capable ? 'gl' : 'css' };
  }

  // ---------- CSS 3D ----------
  // One timeline (CSS_MS = 2.3 s, % of it): drop and bounces 0–37 %, button pulses 41–59 %, the lid opens 59–72 % with the
  // burst and sparkles, the camera flies into the light 76–100 %, the overlay fades 85–100 %.
  var EO = 'cubic-bezier(0.23,1,0.32,1)', IO = 'cubic-bezier(0.77,0,0.175,1)';
  var IN_QUAD = 'cubic-bezier(0.55,0.085,0.68,0.53)', OUT_QUAD = 'cubic-bezier(0.25,0.46,0.45,0.94)';
  var BACK = 'cubic-bezier(0.34,1.56,0.64,1)';
  var anim = function (name, ms) { return 'animation:' + name + ' ' + ms + 'ms linear both'; };
  var CSS = [
    '.intro{position:fixed;inset:0;z-index:2147483000;background:var(--bg);overflow:hidden;',
    'touch-action:none;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;contain:strict}',
    '.intro canvas{position:absolute;inset:0;width:100%;height:100%;display:block}',
    '.intro-css{display:grid;place-items:center;perspective:900px;' + anim('intro-out', CSS_MS) + '}',
    '.i3-flash{position:absolute;inset:0;background:radial-gradient(circle,var(--intro-spark) 35%,var(--intro-glow) 130%);opacity:0;' + anim('i3-flash', CSS_MS) + '}',
    '.i3{--S:min(40vw,156px);position:relative;width:var(--S);height:var(--S);transform-style:preserve-3d;' + anim('i3-fly', CSS_MS) + '}',
    '.i3-shadow{position:absolute;left:12%;right:12%;top:88%;height:22%;border-radius:50%;',
    'background:radial-gradient(closest-side,var(--intro-shadow),transparent);' + anim('i3-shadow', CSS_MS) + '}',
    '.i3-ball{position:absolute;inset:0;transform-origin:50% 100%;transform-style:preserve-3d;' + anim('i3-drop', CSS_MS) + '}',
    '.i3-body{position:absolute;inset:0;transform-style:preserve-3d;transform-origin:50% 60%;' + anim('i3-body', CSS_MS) + '}',
    '.i3-glow{position:absolute;inset:-70%;border-radius:50%;opacity:0;transform:translateZ(-2px) scale(.2);',
    'background:radial-gradient(closest-side,var(--intro-spark),var(--intro-glow) 22%,transparent);background:radial-gradient(closest-side,var(--intro-spark),var(--intro-glow) 20%,color-mix(in srgb,var(--intro-glow) 45%,transparent) 42%,color-mix(in srgb,var(--intro-glow) 14%,transparent) 66%,transparent);' + anim('i3-glow', CSS_MS) + '}',
    '.i3-cap{position:absolute;left:5%;top:5%;width:90%;height:90%;border-radius:50%;opacity:0;transform:rotateX(90deg);',
    'background:radial-gradient(closest-side,var(--intro-spark),var(--intro-glow) 45%,var(--intro-white-shade) 86%,var(--intro-white) 90%);' + anim('i3-cap', CSS_MS) + '}',
    '.i3-half{position:absolute;left:0;width:100%;height:50%;transform-style:preserve-3d}',
    // The lid hinges at the back of the ball (half the size behind the seam), so it swings up and shows its glowing inside.
    '.i3-top{top:0;transform-origin:50% 100% calc(var(--S) / -2);' + anim('i3-lid', CSS_MS) + '}',
    '.i3-bottom{top:50%;border-radius:0 0 999px 999px;',
    'background:radial-gradient(circle at 40% -10%,var(--intro-white) 45%,var(--intro-white-shade) 105%);' + anim('i3-bottom', CSS_MS) + '}',
    '.i3-face{position:absolute;inset:0;border-radius:999px 999px 0 0;backface-visibility:hidden;-webkit-backface-visibility:hidden}',
    '.i3-front{' + anim('i3-front', CSS_MS) + ';background:radial-gradient(circle at 34% 40%,var(--intro-shine) 0,transparent 15%),',
    'radial-gradient(circle at 42% 95%,var(--accent) 50%,var(--intro-red-shade) 102%)}',
    '.i3-lidcap{position:absolute;left:5%;top:10%;width:90%;height:180%;border-radius:50%;opacity:0;transform:rotateX(90deg);',
    'background:radial-gradient(closest-side,var(--intro-spark),var(--intro-glow) 40%,var(--intro-red-shade) 84%,var(--accent) 88%);' + anim('i3-cap', CSS_MS) + '}',
    '.i3-front::after,.i3-bottom::before{content:"";position:absolute;left:0;right:0;height:14%;background:var(--intro-band)}',
    '.i3-front::after{bottom:0}.i3-bottom::before{top:0}',
    '.i3-btn{position:absolute;left:35%;top:0;width:30%;aspect-ratio:1;border-radius:50%;transform:translateY(-50%) translateZ(1px);',
    'background:radial-gradient(closest-side,var(--intro-white) 58%,var(--intro-band) 62%);' + anim('i3-btn', CSS_MS) + '}',
    '.i3-btn::after{content:"";position:absolute;inset:-40%;border-radius:50%;opacity:0;',
    'background:radial-gradient(closest-side,var(--intro-spark) 20%,var(--intro-glow) 40%,transparent);' + anim('i3-pulse', CSS_MS) + '}',
    '.i3-sparks i{position:absolute;left:50%;top:45%;width:9%;aspect-ratio:1;border-radius:50%;opacity:0;',
    'background:radial-gradient(closest-side,var(--intro-spark) 25%,var(--intro-glow) 50%,transparent);' + anim('i3-spark', CSS_MS) + '}',
    '@keyframes intro-out{0%,85%{opacity:1;animation-timing-function:' + EO + '}100%{opacity:0}}',
    '@keyframes i3-flash{0%,74%{opacity:0;animation-timing-function:' + IO + '}90%,100%{opacity:1}}',
    '@keyframes i3-fly{0%,76%{transform:scale(1);animation-timing-function:' + IO + '}100%{transform:scale(9)}}',
    '@keyframes i3-drop{0%{transform:translateY(-330%) rotate(-28deg);animation-timing-function:' + IN_QUAD + '}',
    '18.3%{transform:translateY(0) rotate(0) scale(1,1);animation-timing-function:' + EO + '}',
    '19.6%{transform:translateY(0) scale(1.08,.9);animation-timing-function:' + OUT_QUAD + '}',
    '25.2%{transform:translateY(-43%) scale(1,1);animation-timing-function:' + IN_QUAD + '}',
    '32.2%{transform:translateY(0) scale(1,1);animation-timing-function:' + EO + '}',
    '33%{transform:translateY(0) scale(1.04,.95);animation-timing-function:' + OUT_QUAD + '}',
    '34.8%{transform:translateY(-6%) scale(1,1);animation-timing-function:' + IN_QUAD + '}37.4%,100%{transform:translateY(0) scale(1,1)}}',
    '@keyframes i3-shadow{0%{opacity:.1;transform:scale(.35);animation-timing-function:' + IN_QUAD + '}',
    '18.3%{opacity:1;transform:scale(1);animation-timing-function:' + OUT_QUAD + '}25.2%{opacity:.6;transform:scale(.8);animation-timing-function:' + IN_QUAD + '}',
    '32.2%,100%{opacity:1;transform:scale(1)}}',
    '@keyframes i3-body{0%,52%{transform:rotateX(-16deg) scale(1,1);animation-timing-function:' + IO + '}',
    '57%{transform:rotateX(-16deg) scale(1.04,.95);animation-timing-function:' + EO + '}60%,100%{transform:rotateX(-16deg) scale(1,1)}}',
    '@keyframes i3-lid{0%,59%{transform:rotateX(0);animation-timing-function:' + BACK + '}72%,100%{transform:rotateX(80deg)}}',
    '@keyframes i3-bottom{0%,59%{transform:translateY(0);animation-timing-function:' + EO + '}70%,100%{transform:translateY(6%)}}',
    '@keyframes i3-front{0%,62%{opacity:1;animation-timing-function:' + EO + '}67%,100%{opacity:0}}',
    '@keyframes i3-cap{0%,59%{opacity:0;animation-timing-function:' + EO + '}64%,100%{opacity:1}}',
    '@keyframes i3-glow{0%,59.5%{opacity:0;transform:translateZ(-2px) scale(.2);animation-timing-function:' + EO + '}',
    '67%{opacity:1;transform:translateZ(-2px) scale(1.15)}100%{opacity:1;transform:translateZ(-2px) scale(1.8)}}',
    '@keyframes i3-btn{0%,61%{opacity:1;animation-timing-function:' + EO + '}66%,100%{opacity:0}}',
    '@keyframes i3-pulse{0%,41%{opacity:0;transform:scale(.6);animation-timing-function:' + EO + '}',
    '46%{opacity:.9;transform:scale(1)}51%{opacity:.25;transform:scale(.8)}56%,61%{opacity:1;transform:scale(1.15)}66%,100%{opacity:0}}',
    '@keyframes i3-spark{0%,60.5%{opacity:0;transform:translate(-50%,-50%) scale(.3);animation-timing-function:' + EO + '}',
    '64%{opacity:1}100%{opacity:0;transform:translate(var(--x),var(--y)) scale(var(--s))}}',
    // Reduced motion: no movement — the still ball and a short fade (the GL path is not used).
    '@media (prefers-reduced-motion:reduce){.intro-css{animation:intro-fade ' + REDUCED_MS + 'ms linear both}',
    '.intro-css *,.intro-css *::before,.intro-css *::after{animation:none!important}.i3-body{transform:rotateX(-16deg)}',
    '@keyframes intro-fade{0%,45%{opacity:1;animation-timing-function:' + EO + '}100%{opacity:0}}}',
  ].join('');

  // Sparkle directions (percent of the ball size) and sizes: fixed, so every run looks the same.
  function sparks() {
    var out = '', n = 16;
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2 + (i % 3) * 0.35, r = 180 + (i * 53) % 170;
      out += '<i style="--x:' + Math.round(Math.cos(a) * r - 50) + '%;--y:' + Math.round(Math.sin(a) * r * 0.8 - 90 - (i % 4) * 25) +
        '%;--s:' + (0.6 + (i % 5) * 0.25).toFixed(2) + ';animation-delay:' + ((i % 4) * 25) + 'ms"></i>';
    }
    return out;
  }
  var CSS_BALL = '<div class="i3-flash"></div><div class="i3"><div class="i3-shadow"></div><div class="i3-ball"><div class="i3-body">' +
    '<div class="i3-glow"></div><div class="i3-cap"></div>' +
    '<div class="i3-half i3-bottom"><i class="i3-btn"></i></div>' +
    '<div class="i3-half i3-top"><div class="i3-lidcap"></div><div class="i3-face i3-front"></div></div>' +
    '<div class="i3-sparks">' + sparks() + '</div></div></div></div>';

  function token(doc, name) { return getComputedStyle(doc.documentElement).getPropertyValue(name).trim(); }

  function play(doc, mode, plan) {
    var style = doc.createElement('style');
    style.textContent = CSS;
    var box = doc.createElement('div');
    box.className = 'intro';
    box.setAttribute('aria-hidden', 'true');
    doc.head.appendChild(style);
    doc.body.insertBefore(box, doc.body.firstChild);
    var done = false, stopGl = null, cssTimer = 0;
    var finish = function () {
      if (done) return;
      done = true;
      if (stopGl) stopGl();
      clearTimeout(cssTimer);
      box.remove(); style.remove();
    };
    var fadeOut = function (ms) {
      if (done || box.dataset.fading) return;
      box.dataset.fading = '1';
      var from = getComputedStyle(box).opacity;
      box.style.animation = 'none';
      if (box.animate) box.animate([{ opacity: from }, { opacity: 0 }], { duration: ms, easing: EO, fill: 'forwards' }).onfinish = finish;
      else finish();
    };
    var cssVersion = function () {
      if (done) return;
      if (stopGl) { stopGl(); stopGl = null; }
      box.innerHTML = CSS_BALL;
      box.classList.add('intro-css');
      box.dataset.renderer = 'css';
      box.addEventListener('animationend', function (e) { if (e.target === box) finish(); });
      // A fallback: animations do not run in a background tab.
      cssTimer = setTimeout(finish, (mode === 'reduced' ? REDUCED_MS : CSS_MS) + 300);
    };
    // Tap anywhere: a quick fade from the current opacity; the tap itself does not reach the app.
    box.addEventListener('pointerdown', function (e) { e.preventDefault(); fadeOut(180); });
    if (mode === 'reduced' || plan.renderer !== 'gl') return cssVersion();
    startGl(doc, box, plan, {
      ready: function () { box.dataset.renderer = 'gl'; },
      fallback: function (why) { root.PokeIntro.fallback = why; cssVersion(); },
      fade: function () { fadeOut(GL_FADE_MS); },
      done: function (stats) { root.PokeIntro.stats = stats; },
    }, function (stop) { stopGl = stop; });
    // The safety net: whatever happens, the app is uncovered.
    setTimeout(finish, 4500);
  }

  /** WebGL in a worker on an OffscreenCanvas (or on the main thread); falls back to CSS when it cannot keep up. */
  function startGl(doc, box, plan, on, setStop) {
    var canvas = doc.createElement('canvas');
    box.appendChild(canvas);
    var dpr = Math.min(root.devicePixelRatio || 1, 1.75);
    var bg = token(doc, '--bg');
    var opts = {
      type: 'start', width: Math.round(root.innerWidth * dpr), height: Math.round(root.innerHeight * dpr),
      colors: { bg: bg, red: token(doc, '--accent'), white: token(doc, '--intro-white'), band: token(doc, '--intro-band'), glow: token(doc, '--intro-glow') },
      dark: /^#?[0-3]/.test(bg.replace('#', '')),
    };
    var ready = false, settled = false;
    var handle = function (m) {
      if (settled) return;
      if (m.type === 'ready') { ready = true; on.ready(); }
      else if (m.type === 'nogl' || m.type === 'slow') { settled = true; canvas.remove(); on.fallback(m.type); }
      else if (m.type === 'fade') on.fade();
      else if (m.type === 'done') { settled = true; on.done(m.stats); }
    };
    setTimeout(function () { if (!ready && !settled) { settled = true; canvas.remove(); on.fallback('late'); } }, READY_MS);
    var worker = null;
    if (root.Worker && canvas.transferControlToOffscreen) {
      try {
        var off = canvas.transferControlToOffscreen();
        worker = new Worker('intro-gl.js');
        worker.onmessage = function (e) { handle(e.data || {}); };
        worker.onerror = function () { handle({ type: 'nogl' }); };
        opts.canvas = off;
        worker.postMessage(opts, [off]);
        setStop(function () { settled = true; worker.terminate(); });
        return;
      } catch (e) { worker = null; canvas.remove(); canvas = doc.createElement('canvas'); box.appendChild(canvas); }
    }
    // The main thread: the same renderer, loaded as a plain script.
    canvas.width = opts.width; canvas.height = opts.height;
    var stop = null, script = doc.createElement('script');
    script.src = 'intro-gl.js';
    script.onload = function () {
      if (settled || !root.PokeIntroGL) return;
      stop = root.PokeIntroGL.run(canvas, opts, handle, root.requestAnimationFrame.bind(root));
    };
    script.onerror = function () { handle({ type: 'nogl' }); };
    doc.head.appendChild(script);
    setStop(function () { settled = true; if (stop) stop(); script.remove(); });
  }

  root.PokeIntro = { introMode: introMode, introPlan: introPlan, KEY: KEY };
  if (typeof document === 'undefined' || !document.body) return;
  var storage = null;
  try { storage = root.localStorage; } catch (e) { /* blocked storage: never play */ }
  var mode = introMode({
    storage: storage,
    matchMedia: function (q) { return !!(root.matchMedia && root.matchMedia(q).matches); },
    search: location.search, hash: location.hash,
    controlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
  });
  if (mode) {
    var conn = navigator.connection;
    play(document, mode, introPlan({ search: location.search, cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory,
      saveData: !!(conn && conn.saveData) }));
  }
})(typeof window !== 'undefined' ? window : globalThis);
