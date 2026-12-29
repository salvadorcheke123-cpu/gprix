// Water on paint. Drops are simulated on the CPU and drawn as normal-map sprites on a 2D canvas;
// WebGL thresholds that canvas (so close drops merge) and refracts the hood photo through it.
(() => {
  const VERT = 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
  const FRAG = `precision highp float;
    varying vec2 v;uniform sampler2D foto,agua,sarro;uniform vec2 tam,escala;uniform float corte,px,marcas;
    vec3 pintura(vec2 u){
      vec3 c=texture2D(foto,(u-.5)*escala+.5).rgb;
      float opaco=1.-smoothstep(corte-.0015,corte+.0015,u.x);
      float g=dot(c,vec3(.3,.59,.11));
      return mix(c,mix(c,vec3(g),.2)*.84+.035,opaco);
    }
    void main(){
      vec2 u=v;vec4 w=texture2D(agua,u);
      float a=smoothstep(.40,.54,w.a);
      vec2 n=(w.rg-.5)*2.;float alto=w.b;
      vec3 base=pintura(u);
      float m=texture2D(sarro,u).a*marcas;
      base=mix(base,vec3(.86,.84,.82),m*.55);
      float s=smoothstep(.40,.56,texture2D(agua,u+vec2(-1.5,4.)*px/tam).a);
      base*=1.-.42*s*(1.-a);
      float d=clamp(dot(n,n),0.,1.);
      vec2 q=u-n*px/tam*mix(5.,34.,alto);
      vec3 c=pintura(clamp(q,.002,.998));
      vec3 N=normalize(vec3(n,sqrt(max(1.-d,.05))));
      float brillo=pow(max(dot(N,normalize(vec3(-.42,.62,.72))),0.),mix(26.,70.,alto));
      float contra=pow(max(dot(N,normalize(vec3(.4,-.72,.45))),0.),5.);
      float orilla=smoothstep(.35,1.,d);
      c*=1.-orilla*mix(.22,.5,alto);
      c+=c*contra*mix(.25,1.1,alto)+vec3(contra*.10*alto);
      c+=vec3(brillo*mix(.28,1.,alto));
      c=mix(c,c*.86+.05,1.-alto);
      gl_FragColor=vec4(mix(base,c,a),1.);
    }`;

  const alAzar = (a, b) => a + Math.random() * (b - a);
  const lienzo = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, w), height: Math.max(1, h) });

  // A drop sprite: red and green hold the surface slope, blue the height, alpha the merge field.
  function sprite(plano) {
    const T = 96, c = lienzo(T, T), x = c.getContext('2d'), d = x.createImageData(T, T);
    for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) {
      const u = (i + .5) / T * 2 - 1, w = (j + .5) / T * 2 - 1, r = Math.hypot(u, w), k = (j * T + i) * 4;
      const borde = r / .72, pend = plano ? Math.pow(Math.min(borde, 1), 6) * .8 : Math.min(borde, 1) * .96;
      const ux = r ? u / r : 0, uy = r ? w / r : 0;
      d.data[k] = (ux * pend * .5 + .5) * 255; d.data[k + 1] = (-uy * pend * .5 + .5) * 255; d.data[k + 2] = plano ? 20 : 255;
      d.data[k + 3] = Math.max(0, Math.min(1, (1 - r) / .56)) * 255;
    }
    x.putImageData(d, 0, 0); return c;
  }

  const pedir = src => new Promise((si, no) => { const i = new Image(); i.onload = () => si(i); i.onerror = no; i.src = src; });
  async function cargar(src) {
    for (const ms of [400, 1200, 3000]) { try { return await pedir(src); } catch { await new Promise(r => setTimeout(r, ms)); } }
    return pedir(src);
  }

  window.crearAgua = (canvas, op) => {
    const chico = matchMedia('(max-width:760px),(pointer:coarse)').matches, tope = chico ? 220 : 500;
    const gotas = [], redonda = sprite(false), plana = sprite(true);
    let gl, prog, ufs, tex = {}, foto, W = 1, H = 1, esc = 1, calidad = 1, corte = .5, marcas = 1, secando = false;
    let campo = lienzo(1, 1), cx = campo.getContext('2d'), sarro = lienzo(1, 1), sx = sarro.getContext('2d'), sarroNuevo = true;
    let cuadro = 0, antes = 0, lento = 0, parado = false, muerto = false, listo = false;

    function preparar() {
      gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'high-performance' });
      if (!gl) return false;
      const armar = (tipo, src) => { const s = gl.createShader(tipo); gl.shaderSource(s, src); gl.compileShader(s); return s; };
      prog = gl.createProgram();
      gl.attachShader(prog, armar(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, armar(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'p');
      gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0);
      ufs = Object.fromEntries(['foto', 'agua', 'sarro', 'tam', 'escala', 'corte', 'px', 'marcas'].map(n => [n, gl.getUniformLocation(prog, n)]));
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      ['foto', 'agua', 'sarro'].forEach((n, i) => {
        tex[n] = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex[n]);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.uniform1i(ufs[n], i);
      });
      gl.activeTexture(gl.TEXTURE0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, foto);
      sarroNuevo = true; return true;
    }

    function medir() {
      const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
      esc = Math.min(devicePixelRatio || 1, chico ? 1.5 : 2, 1900 / w) * calidad;
      const nw = Math.round(w * esc), nh = Math.round(h * esc);
      if (nw === canvas.width && nh === canvas.height && listo) return;
      const viejo = sarro, fx = w / W, fy = h / H;
      if (listo) gotas.forEach(g => { g.x *= fx; g.y *= fy; });
      W = w; H = h; canvas.width = nw; canvas.height = nh;
      campo = lienzo(nw, nh); cx = campo.getContext('2d');
      sarro = lienzo(nw, nh); sx = sarro.getContext('2d'); if (viejo.width > 1) sx.drawImage(viejo, 0, 0, nw, nh); sarroNuevo = true;
      pedirCuadro();
    }

    function nueva(x, y, r, bien, extra) {
      if (gotas.length >= tope) { const i = gotas.findIndex(g => !g.cae); gotas.splice(i < 0 ? 0 : i, 1); }
      const g = { x, y, r, bien, vy: 0, vx: 0, t: 0, a: 1, cae: false, sale: alAzar(.35, 2.2), rastro: 0, vida: bien ? alAzar(4, 7) : alAzar(7, 11), ancho: bien ? 1 : alAzar(1, 1.5), giro: alAzar(0, 3), ...extra };
      gotas.push(g); return g;
    }

    function echar(nx, ny, dx = 0, dy = 0, fuerza = 1) {
      if (!listo || muerto) return;
      secando = false; marcas = 1;
      const x = nx * W, y = ny * H, bien = nx > corte, s = Math.min(1.25, Math.max(.8, W / 900));
      if (bien) {
        const n = Math.round((chico ? alAzar(3, 6) : alAzar(6, 10)) * fuerza);
        for (let i = 0; i < n; i++) {
          const ang = alAzar(0, 6.28), dist = Math.sqrt(Math.random()) * 44 * s, r = (Math.random() < .22 ? alAzar(7, 11) : alAzar(2.4, 6)) * s;
          const px = x + Math.cos(ang) * dist; if (px / W < corte + .004) continue;
          nueva(px, y + Math.sin(ang) * dist, r, true, { vx: dx * 40 });
        }
      } else {
        const n = Math.round(alAzar(1, 3) * fuerza);
        for (let i = 0; i < n; i++) {
          const px = x + alAzar(-34, 34) * s; if (px / W > corte - .012) continue;
          nueva(px, y + alAzar(-24, 24) * s, alAzar(11, 27) * s, false, { cae: Math.random() < .2 });
        }
      }
      pedirCuadro();
    }

    function manchar(g) {
      const x = g.x * esc, y = g.y * esc, r = g.r * esc * .62;
      sx.save(); sx.translate(x, y); sx.rotate(g.giro); sx.scale(g.ancho, 1);
      sx.strokeStyle = 'rgba(255,255,255,.34)'; sx.lineWidth = Math.max(1, esc * 1.1); sx.beginPath(); sx.arc(0, 0, r, 0, 6.3); sx.stroke();
      sx.fillStyle = 'rgba(255,255,255,.07)'; sx.fill(); sx.restore(); sarroNuevo = true;
    }

    function mover(dt) {
      for (let i = gotas.length - 1; i >= 0; i--) {
        const g = gotas[i]; if (!g) continue; g.t += dt;
        if (!g.bien) {
          if (g.t < .5) g.r *= 1 + dt * .35;
          if (g.cae) g.y += 7 * dt;
          if (g.t > g.vida * .55 || secando) g.a -= dt / (secando ? .5 : g.vida * .45);
          if (g.a <= .42) { if (!secando) manchar(g); gotas.splice(i, 1); }
          continue;
        }
        g.vx *= 1 - Math.min(1, dt * 6); g.x += g.vx * dt;
        if (!g.cae && (g.r > 9.5 || (g.t > g.sale && g.r > 3.1))) g.cae = true;
        if (g.cae) {
          g.vy = Math.min(g.vy + (170 + g.r * 46) * dt, 90 + g.r * 42);
          g.y += g.vy * dt; g.x += Math.sin(g.y * .035 + g.giro) * dt * 9;
          g.rastro += g.vy * dt;
          if (g.r > 5 && g.rastro > g.r * alAzar(2.6, 5)) { g.rastro = 0; const r = g.r * alAzar(.16, .3); g.r -= r * .12; nueva(g.x + alAzar(-1.4, 1.4), g.y - g.r * 1.3, r, true, { rastro: 0, vida: alAzar(.7, 1.8), sale: 9 }); }
          for (let j = gotas.length - 1; j >= 0; j--) {
            const o = gotas[j]; if (o === g || !o.bien || o.r > g.r) continue;
            const ex = o.x - g.x, ey = o.y - g.y, m = (g.r + o.r) * .74;
            if (ey > -g.r * .6 && ex * ex + ey * ey < m * m) { g.r = Math.min(15, Math.cbrt(g.r ** 3 + o.r ** 3)); g.x += ex * .25; gotas.splice(j, 1); if (j < i) i--; }
          }
        } else if (g.t > g.vida || g.r < 3.1 && g.t > 1.6) g.a -= dt * .8;
        if (secando) g.a -= dt * 2.4;
        if (g.y - g.r > H + 8 || g.a <= .42) { const k = gotas.indexOf(g); if (k >= 0) gotas.splice(k, 1); }
      }
      if (secando) { marcas = Math.max(0, marcas - dt * 2); if (!marcas && !gotas.length) { sx.clearRect(0, 0, sarro.width, sarro.height); sarroNuevo = true; secando = false; marcas = 1; } }
    }

    function pintar() {
      if (gl.isContextLost()) return;
      cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, campo.width, campo.height);
      for (const capa of [false, true]) for (const g of gotas) {
        if (g.bien !== capa) continue;
        const r = g.r * esc * 1.42, largo = g.bien ? 1 + Math.min(.55, g.vy / 1500) : 1;
        cx.globalAlpha = Math.min(1, g.a); cx.drawImage(g.bien ? redonda : plana, g.x * esc - r * g.ancho, g.y * esc - r * largo, r * 2 * g.ancho, r * 2 * largo);
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, campo);
      if (sarroNuevo) { gl.activeTexture(gl.TEXTURE2); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sarro); sarroNuevo = false; }
      const f = foto.naturalWidth / foto.naturalHeight, c = W / H;
      gl.uniform2f(ufs.tam, canvas.width, canvas.height); gl.uniform2f(ufs.escala, c > f ? 1 : c / f, c > f ? f / c : 1);
      gl.uniform1f(ufs.corte, corte); gl.uniform1f(ufs.px, esc); gl.uniform1f(ufs.marcas, marcas);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function paso(ahora) {
      cuadro = 0; if (parado || muerto) return;
      const ms = antes ? ahora - antes : 16; antes = ahora;
      if (!op.reducido) mover(Math.min(.034, ms / 1000));
      pintar();
      lento = lento * .94 + Math.min(ms, 60) * .06;
      if (lento > 21 && calidad > .6) { calidad -= .15; lento = 12; medir(); }
      if ((gotas.length || secando) && !op.reducido) pedirCuadro(); else antes = 0;
    }
    const pedirCuadro = () => { if (!cuadro && !parado && !muerto && listo) cuadro = requestAnimationFrame(paso); };

    function escenaFija() {
      gotas.length = 0;
      for (let i = 0; i < 26; i++) nueva(alAzar(.04, corte - .06) * W, alAzar(.12, .9) * H, alAzar(12, 28), false, { t: 1 });
      for (let i = 0; i < 90; i++) nueva(alAzar(corte + .03, .97) * W, alAzar(.08, .94) * H, alAzar(2.5, 8.5), true);
      pedirCuadro();
    }

    const vigilar = 'ResizeObserver' in window ? new ResizeObserver(medir) : null;
    const pestana = () => { antes = 0; if (document.hidden) { cancelAnimationFrame(cuadro); cuadro = 0; } else pedirCuadro(); };
    document.addEventListener('visibilitychange', pestana);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); listo = false; });
    canvas.addEventListener('webglcontextrestored', () => { if (preparar()) { listo = true; pedirCuadro(); } });

    cargar(canvas.clientWidth * (devicePixelRatio || 1) > 1000 ? op.imagen : op.imagenChica).then(img => {
      if (muerto) return; foto = img;
      if (!preparar()) throw new Error('sin webgl');
      medir(); listo = true; vigilar?.observe(canvas); if (op.reducido) escenaFija(); else pedirCuadro(); op.alListo?.();
    }).catch(() => op.alFallar?.());

    return {
      echar: (...a) => op.reducido ? escenaFija() : echar(...a),
      limpiar() { if (op.reducido) gotas.length = 0; else secando = true; pedirCuadro(); },
      dividir(v) { corte = Math.max(.1, Math.min(.9, v)); pedirCuadro(); },
      pausar() { parado = true; cancelAnimationFrame(cuadro); cuadro = 0; },
      seguir() { parado = false; antes = 0; pedirCuadro(); },
      destruir() { muerto = true; cancelAnimationFrame(cuadro); vigilar?.disconnect(); document.removeEventListener('visibilitychange', pestana); },
      estado: () => ({ gotas: gotas.length, calidad, ms: Math.round(lento) })
    };
  };
})();
