// The 3D first-launch intro (see intro.js): a glossy ball built from the app's logo, ray-traced analytically in one fragment
// shader (two solid hemispheres, a band, the button on the seam), plus a point-sprite pass for the sparkles. No libraries, no assets.
//
// Runs in a dedicated worker on an OffscreenCanvas, so the app booting on the main thread cannot drop its frames; where
// OffscreenCanvas WebGL is missing, intro.js loads this file as a plain script and runs the same renderer on the main thread.
// Messages to the page: ready (first frame drawn), slow (median frame time of the first frames is too long), nogl, fade (start
// dissolving the overlay), done { stats }. The timeline (seconds): entry 0–0.95, button pulse 0.95–1.35, opening 1.35–1.75,
// the camera flies into the light 1.75–2.3, the page fades the overlay from 1.95.
(function (root) {
  'use strict';
  var FADE_AT = 1.95, END = 2.35, CAM_Z = 31.5, FOCAL = 3.0, SPARKS = 56;
  // Frames 3–12 (the first ones include shader compilation; fewer within 0.4 s on a very slow device): a median above this
  // means the device cannot hold the animation.
  var SLOW_MS = 24;

  var VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  var FS = [
    'precision highp float;',
    'uniform vec2 uRes;uniform vec3 uCam;uniform float uF;uniform mat3 uV,uVi;',
    'uniform vec3 uC;uniform mat3 uR;uniform mat3 uRi;uniform vec3 uS;',
    'uniform float uOpen,uBotY,uPulse,uBurst,uFly,uTime;uniform vec3 uLp;',
    'uniform vec3 uBg,uRed,uWhite,uBand,uGlow;uniform float uDark;',
    'vec2 sph(vec3 o,vec3 d){float a=dot(d,d),b=dot(o,d),c=dot(o,o)-1.;float h=b*b-a*c;if(h<0.)return vec2(1e9,-1e9);h=sqrt(h);return vec2((-b-h)/a,(-b+h)/a);}',
    // A solid hemisphere (s=+1 the top, -1 the bottom): the entry point and whether it is the shell (0) or the flat cap (1).
    'float hemi(vec3 o,vec3 d,float s,out float k){vec2 t=sph(o,d);if(t.x>t.y)return 1e9;float lo=-1e9,hi=1e9,dy=d.y*s,oy=o.y*s;',
    'if(abs(dy)<1e-6){if(oy<0.)return 1e9;}else{float tp=-oy/dy;if(dy>0.)lo=tp;else hi=tp;}',
    'float en=max(t.x,lo),ex=min(t.y,hi);if(en>ex||ex<0.)return 1e9;k=t.x>=lo?0.:1.;',
    // Hollow: through the opening (inside the rim) the ray goes on to the inner surface of the shell.
    'if(k>.5){vec3 q=o+d*en;if(length(q.xz)<.9){float a=dot(d,d),b=dot(o,d),c=dot(o,o)-.81;float hh=b*b-a*c;if(hh>0.){k=2.;return (-b+sqrt(hh))/a;}}}return en;}',
    'vec3 lin(vec3 c){return c*c;}',
    // The logo's surface: red top, white bottom, the dark band and the button (dark ring, white centre that lights up).
    'vec3 albedo(vec3 p,float s,out float em){em=0.;float w=.012;',
    'vec3 base=s>0.?uRed:uWhite;',
    'float band=1.-smoothstep(.075-w,.075+w,abs(p.y));',
    'float d=length(p.xy);float front=step(0.,p.z);',
    'float ring=front*(1.-smoothstep(.34-w,.34+w,d));',
    'float btn=front*(1.-smoothstep(.215-w,.215+w,d));',
    'float inner=front*(1.-smoothstep(.15-w,.15+w,d));',
    'vec3 c=mix(base,uBand,max(band,ring));c=mix(c,uWhite,btn);',
    'em=btn*(.35+.65*inner)*uPulse;return c;}',
    'void main(){',
    'vec2 uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
    'vec3 ro=uCam,rd=uVi*normalize(vec3(uv,-uF));',
    'vec3 bg=lin(uBg);',
    // Into the ball frame (rotation, squash), then each half: the bottom shifted, the top rotated about its hinge at the back.
    'vec3 lo=(uRi*(ro-uC))/uS,ld=(uRi*rd)/uS;',
    'float kb=0.,kt=0.;vec3 bo=lo-vec3(0.,uBotY,0.);float tb=hemi(bo,ld,-1.,kb);',
    'float ca=cos(uOpen),sa=sin(uOpen);mat3 rxi=mat3(1.,0.,0.,0.,ca,sa,0.,-sa,ca);mat3 rx=mat3(1.,0.,0.,0.,ca,-sa,0.,sa,ca);',
    'vec3 h=vec3(0.,0.,-1.);vec3 to=rxi*(lo-h)+h,td=rxi*ld;float tt=hemi(to,td,1.,kt);',
    'vec3 col=bg;float th=min(tb,tt);',
    // The floor shadow (an invisible floor at y=-1 under the ball).
    'if(rd.y<0.){float tf=(-1.-ro.y)/rd.y;vec3 q=ro+rd*tf;float hgt=max(uC.y,0.);',
    'float sh=exp(-dot(q.xz-uC.xz,q.xz-uC.xz)/(.55+.5*hgt))*(.55-.2*uDark)/(1.+.7*hgt)*(1.-uFly);col*=1.-sh;}',
    'if(th<1e8){',
    'float s=tt<tb?1.:-1.;float k=s>0.?kt:kb;vec3 p=s>0.?to+td*tt:bo+ld*tb;',
    'vec3 nl=k<.5?p:k<1.5?vec3(0.,-s,0.):-p/.9;if(s>0.)nl=rx*nl;',
    'vec3 n=normalize(uR*(nl/uS));vec3 pw=ro+rd*th;vec3 v=-rd;',
    'float em=0.;vec3 a;',
    'if(k<.5){a=lin(albedo(p,s,em));}else if(k<1.5){a=lin(s>0.?uRed:uWhite);}else{a=lin(mix(uBand,uGlow,.35));em=.15+.9*uBurst*(1.-abs(p.y)/.9);}',
    'vec3 L1=normalize(vec3(-.55,.75,.6)),L2=normalize(vec3(.7,-.25,.45));',
    'float dif=max(dot(n,L1),0.)*.85+max(dot(n,L2),0.)*.25+mix(.16,.34,n.y*.5+.5);',
    'vec3 hv=normalize(L1+v);float sp=pow(max(dot(n,hv),0.),110.)*1.4+pow(max(dot(n,hv),0.),14.)*.10;',
    'float fr=pow(1.-max(dot(n,v),0.),4.);vec3 rf=reflect(rd,n);',
    'vec3 env=mix(bg*.6,vec3(1.),smoothstep(-.1,.9,rf.y));',
    'vec3 lg=uLp-pw;float ld2=dot(lg,lg);float inl=uBurst*max(dot(n,normalize(lg)),0.)*2.2/(1.+ld2*3.);',
    'col=a*dif+vec3(sp)+env*fr*.55+lin(uGlow)*(em*2.+inl);',
    '}',
    // The light from inside: a core and a halo with soft rays; occluded by the shell in front of it.
    'vec3 vv=uLp-ro;float tc=dot(vv,rd);float dd=length(vv-rd*tc);',
    'vec3 lv=uV*(uLp-ro);vec2 spt=lv.xy*uF/max(-lv.z,.05);float ang=atan(uv.y-spt.y,uv.x-spt.x);',
    'float rays=.55+.45*pow(.5+.5*sin(ang*9.+uTime*1.3)*sin(ang*5.-uTime*.7),2.);',
    'float occ=th<tc?.25:1.;',
    'float g=uBurst*(1.+6.*uFly)*(.045/(dd*dd+.012)*occ+.55*exp(-dd*1.1)*rays)*mix(.5,1.,uDark);',
    'col+=lin(uGlow)*g;',
    'col=mix(col,lin(uGlow)*.55+.5,smoothstep(.45,.95,uFly));',
    'col=col/(1.+.12*max(col-1.,0.));',
    'gl_FragColor=vec4(sqrt(clamp(col,0.,1.)),1.);}',
  ].join('\n');

  // Sparkles: born at the burst, thrown up and out, slowed by drag, pulled down a little, twinkling.
  var PVS = [
    'attribute vec4 seed;uniform mat3 uV;uniform vec3 uCam;uniform float uF,uPt,uH,uAsp;uniform vec3 uLp;varying float vA;varying vec2 vS;',
    'void main(){float pt=max(uPt,0.);vec3 dir=normalize(seed.xyz*2.-1.+vec3(0.,.75,.35));float sp=2.+3.2*seed.w;',
    'vec3 pos=uLp+dir*sp*(1.-exp(-2.6*pt))+vec3(0.,-.9*pt*pt,0.);',
    'float life=clamp(1.-pt/(.75+.55*seed.w),0.,1.)*step(0.,uPt);',
    'vec3 r=uV*(pos-uCam);float z=max(-r.z,.05);vec2 s=r.xy*uF/z;',
    'gl_Position=vec4(s.x*2./uAsp,s.y*2.,0.,1.);',
    'gl_PointSize=(.07+.09*seed.y)*uF/z*uH*life;',
    'vA=life*(.65+.35*sin(pt*38.+seed.x*20.));vS=seed.zw;}',
  ].join('\n');
  var PFS = [
    'precision mediump float;uniform vec3 uGlow;uniform float uDark;varying float vA;varying vec2 vS;',
    'void main(){vec2 q=gl_PointCoord*2.-1.;float r=length(q);',
    'float core=exp(-r*r*9.);float cross=exp(-abs(q.x)*14.)*exp(-abs(q.y)*2.6)+exp(-abs(q.y)*14.)*exp(-abs(q.x)*2.6);',
    'float a=clamp((core+.6*cross)*vA,0.,1.);vec3 c=uDark>.5?mix(uGlow,vec3(1.),.45+.4*vS.x):mix(vec3(.85,.55,.12),uGlow,.25*vS.x);',
    'gl_FragColor=vec4(c*a,uDark>.5?0.:a);}',
  ].join('\n');

  // ---------- The timeline: everything as uniforms for one moment t (seconds) ----------
  var clamp01 = function (x) { return x < 0 ? 0 : x > 1 ? 1 : x; };
  var easeOut3 = function (x) { return 1 - Math.pow(1 - x, 3); };
  var easeInOut3 = function (x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  var easeOutBack = function (x) { var c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

  // A dropped ball: falls from y0, bounces with restitution e; returns { y, squash } (squash right after each impact).
  function bounce(t, y0, tFall, e) {
    var g = 2 * y0 / (tFall * tFall);
    if (t < tFall) return { y: y0 - 0.5 * g * t * t, squash: 0 };
    var v = g * tFall, v0 = v, tt = t - tFall;
    for (var i = 0; i < 6; i++) {
      v *= e;
      var d = 2 * v / g, amp = 0.2 * (v / e) / v0;
      if (tt < d) return { y: v * tt - 0.5 * g * tt * tt, squash: amp * Math.exp(-tt / 0.045) };
      tt -= d;
    }
    return { y: 0, squash: 0 };
  }

  function rotY(a) { var c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c]; }
  function rotX(a) { var c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, s, 0, -s, c]; }
  // Column-major 3×3 product a·b.
  function mul(a, b) {
    var o = [];
    for (var c = 0; c < 3; c++) for (var r = 0; r < 3; r++) o[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2];
    return o;
  }
  function transpose(m) { return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]; }
  function apply(m, v) { return [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]]; }

  var TILT = 0.12; // the ball leans to the camera a little
  var PITCH = 0.2; // the camera looks down at the floor: the shadow and the opening read as 3D

  /** The scene at time t: the ball falls from above the screen, bounces (squash on impact) while turning once to face the
   * camera, the button pulses, the halves open with the burst, the camera flies into the light. */
  function scene(t) {
    var b = bounce(t, 6.2, 0.44, 0.36), y = b.y, sq = b.squash;
    var spin = -2 * Math.PI * easeOut3(clamp01(t / 0.95));
    // Anticipation before the opening: a short squash, then the halves part.
    var ant = Math.sin(Math.PI * clamp01((t - 1.2) / 0.18)) * (t < 1.38 ? 1 : 0) * 0.05;
    sq += ant;
    var S = [1 + sq * 0.5, 1 - sq, 1 + sq * 0.5];
    y -= 1 - S[1]; // squash keeps the contact with the floor
    var R = mul(rotX(TILT), rotY(spin));
    var C = [0, y, 0];
    var pulseP = clamp01((t - 0.95) / 0.4);
    var pulse = t < 0.95 ? 0 : t < 1.35 ? 0.5 * (1 - Math.cos(4 * Math.PI * pulseP)) * (0.45 + 0.55 * pulseP) : 1;
    var op = clamp01((t - 1.35) / 0.4);
    var open = 1.3 * (op > 0 ? easeOutBack(op) : 0);
    var botY = -0.1 * easeOut3(op);
    var burst = clamp01((t - 1.37) / 0.16);
    burst = burst * burst * (3 - 2 * burst) * (1 - 0.15 * clamp01((t - 1.55) / 0.2));
    var fly = easeInOut3(clamp01((t - 1.75) / 0.55));
    var lp = apply(R, [0, 0.12, 0]);
    var Lp = [C[0] + lp[0] * S[0], C[1] + lp[1] * S[1], C[2] + lp[2] * S[2]];
    var cam0 = [0, CAM_Z * Math.tan(PITCH), CAM_Z], cam1 = [Lp[0], Lp[1] + 0.35 * Math.sin(PITCH), Lp[2] + 0.35 * Math.cos(PITCH)];
    var cam = [0, 1, 2].map(function (i) { return cam0[i] + (cam1[i] - cam0[i]) * fly; });
    return { C: C, R: R, Ri: transpose(R), S: S, open: open, botY: botY, pulse: pulse, burst: burst, fly: fly, Lp: Lp, cam: cam,
      sparks: t - 1.4 };
  }

  // World → view: the camera pitched down by PITCH (view = Rx(PITCH)·world, so the forward axis tilts to the floor).
  var VIEW = rotX(PITCH), VIEWI = transpose(VIEW);

  // ---------- WebGL ----------
  function hexRgb(hex, fallback) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return fallback;
    var n = parseInt(m[1], 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  }

  function compile(gl, vs, fs) {
    var prog = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (pair) {
      var sh = gl.createShader(pair[0]);
      gl.shaderSource(sh, pair[1]);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(prog, sh);
    });
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    var u = {};
    var n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var name = gl.getActiveUniform(prog, i).name; u[name] = gl.getUniformLocation(prog, name); }
    return { prog: prog, u: u };
  }

  /** A renderer on a canvas (HTMLCanvasElement or OffscreenCanvas); null without WebGL. draw(t) renders the moment t. */
  function createRenderer(canvas, opts) {
    var gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: !!opts.preserve, powerPreference: 'high-performance' });
    if (!gl) return null;
    var c = opts.colors || {};
    var colors = {
      uBg: hexRgb(c.bg, [0.949, 0.957, 0.961]), uRed: hexRgb(c.red, [0.718, 0.141, 0.157]),
      uWhite: hexRgb(c.white, [0.957, 0.953, 0.937]), uBand: hexRgb(c.band, [0.133, 0.153, 0.169]),
      uGlow: hexRgb(c.glow, [1, 0.902, 0.639]),
    };
    var ball = compile(gl, VS, FS), dots = compile(gl, PVS, PFS);
    var quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var seeds = new Float32Array(SPARKS * 4), s = 7;
    for (var i = 0; i < seeds.length; i++) { s = (s * 16807) % 2147483647; seeds[i] = s / 2147483647; }
    var seedBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, seedBuf);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    var aP = gl.getAttribLocation(ball.prog, 'p'), aSeed = gl.getAttribLocation(dots.prog, 'seed');

    function draw(t) {
      var w = canvas.width, h = canvas.height, st = scene(t);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.BLEND);
      gl.useProgram(ball.prog);
      var u = ball.u;
      gl.uniform2f(u.uRes, w, h); gl.uniform3fv(u.uCam, st.cam); gl.uniformMatrix3fv(u.uV, false, VIEW); gl.uniformMatrix3fv(u.uVi, false, VIEWI); gl.uniform1f(u.uF, FOCAL);
      gl.uniform3fv(u.uC, st.C); gl.uniformMatrix3fv(u.uR, false, st.R); gl.uniformMatrix3fv(u.uRi, false, st.Ri);
      gl.uniform3fv(u.uS, st.S); gl.uniform1f(u.uOpen, st.open); gl.uniform1f(u.uBotY, st.botY);
      gl.uniform1f(u.uPulse, st.pulse); gl.uniform1f(u.uBurst, st.burst); gl.uniform1f(u.uFly, st.fly);
      gl.uniform1f(u.uTime, t); gl.uniform3fv(u.uLp, st.Lp); gl.uniform1f(u.uDark, opts.dark ? 1 : 0);
      for (var k in colors) if (u[k]) gl.uniform3fv(u[k], colors[k]);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(aP);
      gl.vertexAttribPointer(aP, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disableVertexAttribArray(aP);
      if (st.sparks > 0 && st.sparks < 1.6) {
        gl.useProgram(dots.prog);
        var d = dots.u;
        gl.uniform3fv(d.uCam, st.cam); gl.uniformMatrix3fv(d.uV, false, VIEW); gl.uniform1f(d.uF, FOCAL); gl.uniform1f(d.uPt, st.sparks); gl.uniform1f(d.uH, h);
        gl.uniform1f(d.uAsp, w / h); gl.uniform3fv(d.uLp, st.Lp); gl.uniform3fv(d.uGlow, colors.uGlow);
        gl.uniform1f(d.uDark, opts.dark ? 1 : 0);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, seedBuf);
        gl.enableVertexAttribArray(aSeed);
        gl.vertexAttribPointer(aSeed, 4, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.POINTS, 0, SPARKS);
        gl.disableVertexAttribArray(aSeed);
      }
    }
    return { draw: draw, gl: gl };
  }

  /** The animation loop: post(msg) talks to the page; returns stop(). */
  function run(canvas, opts, post, raf) {
    var r;
    try { r = createRenderer(canvas, opts); } catch (e) { r = null; }
    if (!r) { post({ type: 'nogl' }); return function () {}; }
    var t0 = 0, last = 0, frames = [], stopped = false, faded = false, checked = false;
    function frame(now) {
      if (stopped) return;
      if (!t0) { t0 = now; last = now; }
      else { frames.push(now - last); last = now; }
      var t = (now - t0) / 1000;
      r.draw(Math.min(t, END));
      if (frames.length === 0) post({ type: 'ready' });
      // After 12 frames, or after 0.4 s on a device so slow that 12 frames would take most of the animation.
      if (!checked && (frames.length >= 12 || (t >= 0.4 && frames.length >= 2))) {
        checked = true;
        var sample = (frames.length > 4 ? frames.slice(2, 12) : frames.slice(1)).sort(function (a, b) { return a - b; });
        var median = sample[sample.length >> 1];
        if (median > SLOW_MS) { stopped = true; post({ type: 'slow', median: median }); return; }
      }
      if (!faded && t >= FADE_AT) { faded = true; post({ type: 'fade' }); }
      if (t >= END) {
        stopped = true;
        var sorted = frames.slice().sort(function (a, b) { return a - b; });
        post({ type: 'done', stats: { frames: frames.length, median: sorted[sorted.length >> 1] || 0,
          p95: sorted[Math.floor(sorted.length * 0.95)] || 0, max: sorted[sorted.length - 1] || 0 } });
        return;
      }
      raf(frame);
    }
    raf(frame);
    return function () { stopped = true; };
  }

  var api = { run: run, createRenderer: createRenderer, scene: scene, FADE_AT: FADE_AT, END: END };
  if (typeof root.document === 'undefined' && typeof root.postMessage === 'function') {
    // Worker: one run per worker.
    var stop = null;
    root.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === 'start' && !stop) {
        m.canvas.width = m.width; m.canvas.height = m.height;
        var raf = root.requestAnimationFrame ? root.requestAnimationFrame.bind(root) : function (f) { return setTimeout(function () { f(performance.now()); }, 16); };
        stop = run(m.canvas, m, function (msg) { root.postMessage(msg); }, raf);
      } else if (m.type === 'stop' && stop) stop();
    };
  } else {
    root.PokeIntroGL = api;
  }
})(typeof self !== 'undefined' ? self : globalThis);
