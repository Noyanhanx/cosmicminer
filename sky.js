// Arka plan: kodla kurulan özgün 3B uzay gemileri (oyundaki gemilerden bağımsız), yıldızlar ve motor ışıkları.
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

  // ---------- mesh kurucu ----------
  function Mesh() { this.v = []; this.glows = []; }
  Mesh.prototype.tri = function (a, b, c, col) {
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    [a, b, c].forEach(function (p) { this.v.push(p[0], p[1], p[2], nx, ny, nz, col[0], col[1], col[2]); }, this);
  };
  Mesh.prototype.quad = function (a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); };
  // 8 köşeli kutu: arka yüz (z0) ve ön yüz (z1) ayrı genişlikte olabilir (sivrilen gövdeler)
  Mesh.prototype.hull = function (cx, cy, z0, z1, w0, h0, w1, h1, col, oy1) {
    oy1 = oy1 || 0;
    var b = [[cx - w0, cy - h0, z0], [cx + w0, cy - h0, z0], [cx + w0, cy + h0, z0], [cx - w0, cy + h0, z0]];
    var f = [[cx - w1, cy - h1 + oy1, z1], [cx + w1, cy - h1 + oy1, z1], [cx + w1, cy + h1 + oy1, z1], [cx - w1, cy + h1 + oy1, z1]];
    this.quad(f[0], f[1], f[2], f[3], col);               // ön
    this.quad(b[1], b[0], b[3], b[2], col);               // arka
    this.quad(b[3], f[3], f[2], b[2], col);               // üst
    this.quad(b[0], b[1], f[1], f[0], col);               // alt
    this.quad(b[0], f[0], f[3], b[3], col);               // sol
    this.quad(b[1], b[2], f[2], f[1], col);               // sağ
  };
  Mesh.prototype.box = function (cx, cy, cz, sx, sy, sz, col) { this.hull(cx, cy, cz - sz, cz + sz, sx, sy, sx, sy, col); };
  // Z ekseni boyunca silindir / koni
  Mesh.prototype.cyl = function (cx, cy, z0, z1, r0, r1, col, n) {
    n = n || 12;
    for (var i = 0; i < n; i++) {
      var a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
      var p0 = [cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0, z0], p1 = [cx + Math.cos(a1) * r0, cy + Math.sin(a1) * r0, z0];
      var q0 = [cx + Math.cos(a0) * r1, cy + Math.sin(a0) * r1, z1], q1 = [cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1, z1];
      this.quad(p0, p1, q1, q0, col);
      this.tri([cx, cy, z1], q0, q1, col);
      this.tri([cx, cy, z0], p1, p0, col);
    }
  };
  // halka (X-Y düzleminde, Z'de kalınlık)
  Mesh.prototype.ring = function (cz, r0, r1, depth, col, n) {
    n = n || 28;
    for (var i = 0; i < n; i++) {
      var a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
      var c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      var zf = cz + depth, zb = cz - depth;
      this.quad([c0 * r1, s0 * r1, zb], [c1 * r1, s1 * r1, zb], [c1 * r1, s1 * r1, zf], [c0 * r1, s0 * r1, zf], col);
      this.quad([c1 * r0, s1 * r0, zb], [c0 * r0, s0 * r0, zb], [c0 * r0, s0 * r0, zf], [c1 * r0, s1 * r0, zf], col);
      this.quad([c0 * r0, s0 * r0, zf], [c0 * r1, s0 * r1, zf], [c1 * r1, s1 * r1, zf], [c1 * r0, s1 * r0, zf], col);
      this.quad([c1 * r0, s1 * r0, zb], [c1 * r1, s1 * r1, zb], [c0 * r1, s0 * r1, zb], [c0 * r0, s0 * r0, zb], col);
    }
  };
  Mesh.prototype.glow = function (x, y, z, size, col) { this.glows.push([x, y, z, size, col]); };

  var HULL = [0.46, 0.47, 0.5], DARK = [0.2, 0.21, 0.24], PALE = [0.72, 0.7, 0.66], RUST = [0.52, 0.3, 0.17];
  var ORE = [0.95, 0.62, 0.22], TEAL = [0.25, 0.62, 0.66], ENG = [0.55, 0.8, 1.0], ENG_W = [1.0, 0.62, 0.3];

  // Gemi 1: yük taşıyıcı (omurga, konteynerler, önde kabin, üç motor)
  function hauler() {
    var m = new Mesh();
    m.box(0, 0, 0, 0.6, 0.6, 9, DARK);                       // omurga
    var cols = [PALE, RUST, HULL, PALE, [0.36, 0.42, 0.34], RUST];
    for (var i = 0; i < 6; i++) {                            // konteyner sıraları
      var z = -6.5 + i * 2.5;
      m.box(-1.5, 0.2, z, 0.9, 1.1, 1.1, cols[i]);
      m.box(1.5, 0.2, z, 0.9, 1.1, 1.1, cols[(i + 3) % 6]);
      m.box(0, 1.6, z, 0.9, 0.5, 1.1, cols[(i + 1) % 6]);
    }
    m.hull(0, 0.4, 8.6, 12.4, 1.8, 1.4, 1.1, 0.8, HULL, -0.2);  // kabin
    m.box(0, 0.9, 11.4, 0.9, 0.18, 0.7, [0.08, 0.1, 0.13]);  // cam
    m.box(0, 2.0, 9.4, 0.08, 0.8, 0.08, PALE);               // anten
    m.hull(0, 0, -11.5, -9, 2.4, 1.6, 2.0, 1.3, HULL);        // motor bloğu
    [-1.3, 0, 1.3].forEach(function (x) {
      m.cyl(x, 0, -13.2, -11.4, 0.75, 0.55, DARK, 10);
      m.glow(x, 0, -13.6, 2.4, ENG);
    });
    m.glow(1.9, 1.3, 11, 0.5, [1, 0.3, 0.25]);               // seyir ışıkları
    m.glow(-1.9, 1.3, 11, 0.5, [0.3, 1, 0.45]);
    return m;
  }

  // Gemi 2: önleyici (yassı ok gövde, iki yan motor kapsülü)
  function interceptor() {
    var m = new Mesh();
    m.hull(0, 0, -3, 5.5, 1.3, 0.45, 0.15, 0.12, HULL);        // gövde
    m.hull(0, 0.4, -1.5, 2.5, 0.55, 0.35, 0.3, 0.12, [0.08, 0.1, 0.13], -0.05); // kokpit
    m.hull(0, -0.1, -3, 1.5, 4.2, 0.12, 1.2, 0.08, DARK);      // kanat
    m.box(0, -0.05, 0.2, 2.6, 0.13, 0.15, ORE);               // kanat şeridi
    [-3.6, 3.6].forEach(function (x) {
      m.cyl(x, -0.1, -3.4, 1.0, 0.5, 0.4, HULL, 10);
      m.cyl(x, -0.1, -3.9, -3.4, 0.42, 0.5, DARK, 10);
      m.glow(x, -0.1, -4.2, 1.6, ENG_W);
    });
    m.glow(0, 0, -3.3, 1.1, ENG_W);
    return m;
  }

  // Gemi 3: halkalı araştırma gemisi (uzun gövde, dönmeyen yaşam halkası, güneş kanatları)
  function ringship() {
    var m = new Mesh();
    m.cyl(0, 0, -7, 7, 0.9, 0.9, PALE, 14);
    m.cyl(0, 0, 7, 9.5, 0.9, 0.2, HULL, 14);                  // burun
    m.cyl(0, 0, -9, -7, 1.3, 0.9, DARK, 14);
    m.ring(0, 4.2, 5.0, 0.6, HULL, 32);
    for (var i = 0; i < 4; i++) {                             // halka kolları
      var a = i * Math.PI / 2 + Math.PI / 4;
      var c = Math.cos(a), s = Math.sin(a);
      m.quad([c * 0.8 - s * 0.15, s * 0.8 + c * 0.15, 0.2], [c * 4.2 - s * 0.15, s * 4.2 + c * 0.15, 0.2],
             [c * 4.2 + s * 0.15, s * 4.2 - c * 0.15, 0.2], [c * 0.8 + s * 0.15, s * 0.8 - c * 0.15, 0.2], DARK);
    }
    m.box(0, 0, -4.2, 6.5, 0.06, 1.2, [0.1, 0.16, 0.28]);      // güneş paneli
    m.box(0, 0, -4.2, 0.08, 6.5, 1.2, [0.1, 0.16, 0.28]);
    m.box(0, 0, 3.5, 1.2, 1.2, 0.8, TEAL);
    m.glow(0, 0, -9.6, 3.0, ENG);
    for (var j = 0; j < 8; j++) {                             // halka pencereleri
      var b = j / 8 * Math.PI * 2;
      m.glow(Math.cos(b) * 4.6, Math.sin(b) * 4.6, 0.62, 0.35, [1.0, 0.82, 0.55]);
    }
    return m;
  }

  // ---------- gölgelendiriciler ----------
  function prog(vs, fs) {
    function sh(t, src) { var s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    return p;
  }
  var solid = prog(
    "attribute vec3 p;attribute vec3 n;attribute vec3 c;uniform mat4 M;uniform mat4 VP;varying vec3 vn;varying vec3 vc;varying vec3 wp;varying float d;" +
    "void main(){vec4 w=M*vec4(p,1.);wp=p;vn=normalize(mat3(M)*n);vc=c;vec4 q=VP*w;d=q.w;gl_Position=q;}",
    "precision mediump float;varying vec3 vn;varying vec3 vc;varying vec3 wp;varying float d;uniform vec3 bg;uniform float fogNear;uniform float fogFar;" +
    "float h(vec3 q){return fract(sin(dot(floor(q*1.3),vec3(12.9898,78.233,37.719)))*43758.5453);}" +
    "void main(){vec3 N=normalize(vn);vec3 key=normalize(vec3(0.55,0.62,0.56));vec3 rim=normalize(vec3(-0.7,-0.2,-0.6));" +
    "float k=max(dot(N,key),0.);float r=pow(max(dot(N,rim),0.),2.);" +
    "vec3 col=vc*(0.6+0.4*h(wp));" +                                   // plaka plaka ton farkı
    "vec3 lit=col*(0.16+k*vec3(1.35,1.2,1.02))+r*vec3(0.16,0.26,0.4);" +
    "float f=clamp((d-fogNear)/(fogFar-fogNear),0.,1.);gl_FragColor=vec4(mix(lit,bg,f*0.85),1.);}"
  );
  var pts = prog(
    "attribute vec3 p;attribute vec4 c;attribute float s;uniform mat4 VP;uniform float px;varying vec4 vc;" +
    "void main(){vec4 q=VP*vec4(p,1.);gl_Position=q;gl_PointSize=max(1.,s*px/q.w);vc=c;}",
    "precision mediump float;varying vec4 vc;void main(){vec2 u=gl_PointCoord*2.-1.;float r=dot(u,u);if(r>1.)discard;" +
    "float a=exp(-r*4.);gl_FragColor=vec4(vc.rgb*a*vc.a,1.);}"
  );

  function upload(mesh) {
    var b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.v), gl.STATIC_DRAW);
    return { buf: b, count: mesh.v.length / 9, glows: mesh.glows };
  }
  var models = [upload(hauler()), upload(interceptor()), upload(ringship())];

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
  var glowBuf = gl.createBuffer();

  // ---------- uçuşlar: her gemi yavaşça ekranı çaprazlama geçer, çıkınca karşıdan yeniden girer ----------
  var flights = [
    { m: 0, z: -80, y: 16, speed: 2.2, dir: -1, len: 140, t: 0.62, s: 1.6 },
    { m: 1, z: -40, y: -13, speed: 6.5, dir: 1, len: 90, t: 0.2, s: 1.2 },
    { m: 2, z: -120, y: 24, speed: 1.3, dir: 1, len: 170, t: 0.78, s: 2.1 },
    { m: 1, z: -52, y: 20, speed: 5.0, dir: -1, len: 110, t: 0.45, s: 1.0 },
    { m: 0, z: -190, y: -26, speed: 1.5, dir: 1, len: 260, t: 0.3, s: 1.6 }
  ];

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

    // gemiler
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(solid);
    gl.uniformMatrix4fv(gl.getUniformLocation(solid, "VP"), false, VP);
    gl.uniform3fv(gl.getUniformLocation(solid, "bg"), BG);
    gl.uniform1f(gl.getUniformLocation(solid, "fogNear"), 60);
    gl.uniform1f(gl.getUniformLocation(solid, "fogFar"), 320);
    var glowData = [];
    var span = narrow ? 0.55 : 1.0;
    flights.forEach(function (f, idx) {
      f.t += dt * f.speed / f.len;
      if (f.t > 1) f.t -= 1;
      var half = Math.abs(f.z) * Math.tan(0.4) * asp * 1.25 + 14;
      var x = (f.t * 2 - 1) * half * f.dir;
      var y = f.y * span + Math.sin(time * 0.3 + idx) * 0.8;
      var yaw = f.dir > 0 ? Math.PI / 2 - 0.35 : -Math.PI / 2 + 0.35;
      var M = trs(x, y, f.z, yaw, 0.08 + Math.sin(time * 0.2 + idx) * 0.04, Math.sin(time * 0.35 + idx * 2) * 0.12 * f.dir, f.s);
      var mdl = models[f.m];
      gl.uniformMatrix4fv(gl.getUniformLocation(solid, "M"), false, M);
      gl.bindBuffer(gl.ARRAY_BUFFER, mdl.buf);
      attr(solid, "p", 3, 36, 0); attr(solid, "n", 3, 36, 12); attr(solid, "c", 3, 36, 24);
      gl.drawArrays(gl.TRIANGLES, 0, mdl.count);
      mdl.glows.forEach(function (g) {
        var w = xform(M, [g[0], g[1], g[2]]);
        var flick = 0.85 + 0.15 * Math.sin(time * 23 + idx * 3 + g[0]);
        glowData.push(w[0], w[1], w[2], g[4][0], g[4][1], g[4][2], flick, g[3] * f.s * 2.2);
      });
    });

    // motor ışıkları (gemilerin önünde/arkasında doğru kalsın diye derinlik testiyle, yazmadan)
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.depthMask(false);
    gl.useProgram(pts);
    gl.uniformMatrix4fv(gl.getUniformLocation(pts, "VP"), false, VP);
    gl.uniform1f(gl.getUniformLocation(pts, "px"), H * dpr * 0.5);
    gl.bindBuffer(gl.ARRAY_BUFFER, glowBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(glowData), gl.DYNAMIC_DRAW);
    bindPts(glowBuf);
    gl.drawArrays(gl.POINTS, 0, glowData.length / 8);
    gl.depthMask(true);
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
