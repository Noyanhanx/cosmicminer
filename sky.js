// Arka plan: WebGL yıldızlar + oyunun 3B modellerinden render edilmiş gemiler (ships/*.webp; 15 Aralık 2026:
// eski kutu gemiler "çok kötü görünüyor" dendiği için kaldırıldı). Gemiler DOM görüntüsü olarak süzülür, motor ışığı CSS.
// Dış kütüphane yok, düz WebGL. Hareket azaltma tercihinde tek kare çizilir; sekme gizliyken durur.
(function () {
  var canvas = document.getElementById("sky");
  var gl = canvas.getContext("webgl", { antialias: true, alpha: false });
  if (!gl) return;
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var BG = [0.027, 0.031, 0.051];

  // ---------- küçük matris yardımcıları (sütun öncelikli) ----------
  function mul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      var s = 0;
      for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }
  function persp(fov, asp, n, f) {
    var t = 1 / Math.tan(fov / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
    return o;
  }
  function trs(x, y, z, yaw, pitch, roll, s) {
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    // R = Ry * Rx * Rz
    var m = new Float32Array(16);
    m[0] = (cy * cr + sy * sp * sr) * s; m[1] = (cp * sr) * s; m[2] = (-sy * cr + cy * sp * sr) * s;
    m[4] = (-cy * sr + sy * sp * cr) * s; m[5] = (cp * cr) * s; m[6] = (sy * sr + cy * sp * cr) * s;
    m[8] = (sy * cp) * s; m[9] = (-sp) * s; m[10] = (cy * cp) * s;
    m[12] = x; m[13] = y; m[14] = z; m[15] = 1;
    return m;
  }
  function xform(m, p) {
    return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
  }

  // ---------- gölgelendiriciler ----------
  function prog(vs, fs) {
    function sh(t, src) { var s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    return p;
  }
  var pts = prog(
    "attribute vec3 p;attribute vec4 c;attribute float s;uniform mat4 VP;uniform float px;varying vec4 vc;" +
    "void main(){vec4 q=VP*vec4(p,1.);gl_Position=q;gl_PointSize=max(1.,s*px/q.w);vc=c;}",
    "precision mediump float;varying vec4 vc;void main(){vec2 u=gl_PointCoord*2.-1.;float r=dot(u,u);if(r>1.)discard;" +
    "float a=exp(-r*4.);gl_FragColor=vec4(vc.rgb*a*vc.a,1.);}"
  );

  // ---------- yıldızlar ----------
  var STAR_N = 900, starData = [];
  var rnd = (function (s) { return function () { s = (s * 16807) % 2147483647; return s / 2147483647; }; })(20261214);
  for (var i = 0; i < STAR_N; i++) {
    var th = rnd() * Math.PI * 2, ph = Math.acos(2 * rnd() - 1), R = 400;
    var x = Math.sin(ph) * Math.cos(th) * R, y = Math.sin(ph) * Math.sin(th) * R, z = -Math.abs(Math.cos(ph) * R) - 40;
    var b = 0.25 + Math.pow(rnd(), 3) * 0.9, warm = rnd();
    var col = warm < 0.15 ? [1, 0.8, 0.6] : warm > 0.85 ? [0.7, 0.8, 1] : [0.95, 0.95, 0.95];
    starData.push(x, y, z, col[0], col[1], col[2], b, 1.4 + rnd() * 1.6);
  }
  var starBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, starBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(starData), gl.STATIC_DRAW);

  var W = 0, H = 0, dpr = 1, mx = 0, my = 0, cmx = 0, cmy = 0;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", function (e) { mx = e.clientX / W - 0.5; my = e.clientY / H - 0.5; });
  resize();

  var last = performance.now(), running = true;
  document.addEventListener("visibilitychange", function () {
    running = !document.hidden;
    if (running && !reduce) { last = performance.now(); requestAnimationFrame(frame); }
  });

  function frame(now) {
    if (!running) return;
    var dt = Math.min((now - last) / 1000, 0.05); last = now;
    draw(dt, now / 1000);
    if (!reduce) requestAnimationFrame(frame);
  }

  function draw(dt, time) {
    var asp = W / H, narrow = asp < 0.9;
    cmx += (mx - cmx) * 0.03; cmy += (my - cmy) * 0.03;
    var P = persp(narrow ? 1.05 : 0.8, asp, 0.5, 900);
    // kamera: fare ile çok hafif bakış kayması
    var V = trs(0, 0, 0, -cmx * 0.08, -cmy * 0.05, 0, 1);
    var VT = new Float32Array(16);                  // V'nin tersi (dönme matrisi: devrik)
    for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) VT[c * 4 + r] = V[r * 4 + c];
    VT[15] = 1;
    var VP = mul(P, VT);

    gl.clearColor(BG[0], BG[1], BG[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // yıldızlar
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(pts);
    gl.uniformMatrix4fv(gl.getUniformLocation(pts, "VP"), false, VP);
    gl.uniform1f(gl.getUniformLocation(pts, "px"), H * dpr * 0.5);
    bindPts(starBuf);
    gl.drawArrays(gl.POINTS, 0, STAR_N);

  }

  function attr(p, name, size, stride, off) {
    var loc = gl.getAttribLocation(p, name);
    if (loc < 0) return;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
  }
  function bindPts(buf) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    attr(pts, "p", 3, 32, 0); attr(pts, "c", 4, 32, 12); attr(pts, "s", 1, 32, 28);
  }

  if (reduce) draw(0, 8); else requestAnimationFrame(frame);
})();

// ---------- filo: oyundaki gemilerin render görüntüleri, çaprazlama süzülür ----------
(function () {
  var layer = document.getElementById("fleet");
  if (!layer) return;
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // görüntüdeki burun yönü sol üst; motorlar sağ altta. eng: motor ağzı (görüntü pikseli), col: alev rengi
  var SHIPS = [
    { src: "ships/orion.webp", w: 509, h: 287, eng: [[438, 250, 1], [343, 250, .6], [453, 208, .6]], col: "110,255,160" },
    { src: "ships/vega.webp", w: 593, h: 337, eng: [[385, 211, 1], [331, 233, .55]], col: "120,200,255" },
    { src: "ships/altair.webp", w: 574, h: 361, eng: [[296, 254, .9], [457, 204, .9]], col: "255,190,90" },
    { src: "ships/rigel.webp", w: 512, h: 286, eng: [[177, 228, .9], [401, 132, .9]], col: "170,255,120" }
  ];
  var ANG = 38.7 * Math.PI / 180;              // uçuş ekseni (yataydan)
  // ship, genişlik (px, masaüstü), hız (px/sn), ayna (sağa uçar), uzaklık (0 yakın .. 1 uzak), başlangıç
  var FLIGHTS = [
    { s: 0, w: 330, v: 26, m: false, d: 0.1, t: 0.55 },
    { s: 1, w: 210, v: 17, m: true, d: 0.45, t: 0.15 },
    { s: 2, w: 150, v: 11, m: false, d: 0.75, t: 0.8 },
    { s: 3, w: 250, v: 20, m: true, d: 0.3, t: 0.4 },
    { s: 1, w: 110, v: 7, m: false, d: 0.95, t: 0.3 }
  ];
  var W = 0, H = 0, k = 1, seed = 20261215;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  function size() { W = window.innerWidth; H = window.innerHeight; k = W < 720 ? 0.6 : W < 1100 ? 0.8 : 1; }
  window.addEventListener("resize", size); size();

  FLIGHTS.sort(function (a, b) { return b.d - a.d; });   // uzaklar önce (arkada)
  FLIGHTS.forEach(function (f) {
    var sh = SHIPS[f.s];
    var el = document.createElement("div");
    el.className = "ship";
    var img = new Image(); img.src = sh.src; img.alt = ""; img.decoding = "async";
    el.appendChild(img);
    f.plumes = sh.eng.map(function (e) {
      var p = document.createElement("i");
      p.style.left = (e[0] / sh.w * 100) + "%";
      p.style.top = (e[1] / sh.h * 100) + "%";
      p.style.setProperty("--c", sh.col);
      p.style.setProperty("--k", e[2]);
      el.appendChild(p);
      return p;
    });
    el.style.opacity = (1 - f.d * 0.55).toFixed(2);
    el.style.filter = "brightness(" + (1 - f.d * 0.45).toFixed(2) + ")";
    f.el = el; f.sh = sh;
    f.cx = 0.45 + rnd() * 0.5; f.cy = 0.15 + rnd() * 0.7;
    layer.appendChild(el);
  });

  function place(f, time) {
    var w = f.w * k, h = w * f.sh.h / f.sh.w;
    var dx = (f.m ? 1 : -1) * Math.cos(ANG), dy = -Math.sin(ANG);
    var L = W + H + w * 2;
    var x = f.cx * W + dx * (f.t - 0.5) * L - w / 2;
    var y = f.cy * H + dy * (f.t - 0.5) * L - h / 2;
    var bob = Math.sin(time * 0.6 + f.s * 2) * 4 * (1 - f.d);
    var rot = Math.sin(time * 0.4 + f.s) * 1.2;
    f.el.style.width = w + "px";
    f.el.style.transform = "translate3d(" + x.toFixed(1) + "px," + (y + bob).toFixed(1) + "px,0) rotate(" + rot.toFixed(2) + "deg)" + (f.m ? " scaleX(-1)" : "");
    var fl = 0.82 + 0.18 * Math.sin(time * 19 + f.s * 5);
    f.plumes.forEach(function (p) { p.style.opacity = fl.toFixed(2); });
  }

  var last = performance.now(), running = true;
  function frame(now) {
    if (!running) return;
    var dt = Math.min((now - last) / 1000, 0.05); last = now;
    FLIGHTS.forEach(function (f) {
      var L = W + H + f.w * k * 2;
      f.t += dt * f.v * k / L;
      if (f.t > 1) { f.t = 0; f.cx = 0.45 + rnd() * 0.5; f.cy = 0.15 + rnd() * 0.7; }
      place(f, now / 1000);
    });
    requestAnimationFrame(frame);
  }
  document.addEventListener("visibilitychange", function () {
    running = !document.hidden;
    if (running && !reduce) { last = performance.now(); requestAnimationFrame(frame); }
  });
  if (reduce) FLIGHTS.forEach(function (f) { place(f, 0); });
  else requestAnimationFrame(frame);
})();
