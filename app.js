(() => {
  "use strict";

  const ASSETS = window.REWAMP_ASSETS;
  if (!ASSETS) {
    console.error("Missing window.REWAMP_ASSETS");
    return;
  }

  const THEMES = ["day", "dusk", "night"];
  const THEME_LABELS = { day: "Day", dusk: "Dusk", night: "Night" };
  const BAR_COLORS = [
    [41 / 255, 60 / 255, 72 / 255], // Day:   #293c48
    [37 / 255, 23 / 255, 63 / 255], // Dusk:  #25173f
    [4 / 255, 8 / 255, 31 / 255],   // Night: #04081f
  ];

  const cardEl = document.getElementById("footer-card");
  const canvas = document.getElementById("scene-canvas");
  const toggleBtn = document.getElementById("theme-toggle");
  const pillLabel = document.getElementById("pill-label");

  // Prevent navigation on placeholder footer links while preserving hover UX
  document.querySelectorAll(".footer-link").forEach((a) => {
    a.addEventListener("click", (e) => e.preventDefault());
  });

  // --- WebGL2 Setup ---
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  if (!gl) {
    console.error("WebGL2 is not supported");
    return;
  }

  const VERT_SRC = `#version 300 es
    in vec2 aPos;
    out vec2 vUv;
    void main() {
      vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  const FRAG_SRC = `#version 300 es
    precision highp float;

    in vec2 vUv;
    out vec4 outColor;

    uniform sampler2D uBaseTex;
    uniform sampler2D uMaskTex;
    uniform sampler2D uLutDusk;
    uniform sampler2D uLutNight;
    uniform sampler2D uPaletteTex;
    uniform sampler2D uWordmarkTex;
    uniform sampler2D uSpriteTex;

    uniform float uTime;
    uniform vec2 uMouse;
    uniform float uLensAlpha;
    uniform float uAspect;       // cardW / cardH (~2.0337)

    uniform int uFromTheme;      // 0=day, 1=dusk, 2=night
    uniform int uToTheme;
    uniform float uTrans;        // 0..1 eased progress (1.0 when settled)
    uniform float uTransRaw;     // raw 0..1 for wavefront glow envelope
    uniform vec2 uOrigin;        // pill center in [0..1] uv

    float bayer4(vec2 cell) {
      int x = int(mod(cell.x, 4.0));
      int y = int(mod(cell.y, 4.0));
      int idx = y * 4 + x;
      const float m[16] = float[16](
         0.0,  8.0,  2.0, 10.0,
        12.0,  4.0, 14.0,  6.0,
         3.0, 11.0,  1.0,  9.0,
        15.0,  7.0, 13.0,  5.0
      );
      return m[idx] / 16.0 - 0.5;
    }

    vec3 sampleLUT(sampler2D lut, vec3 c) {
      vec3 sc = clamp(c, 0.0, 1.0) * 15.0;
      float b0 = floor(sc.b);
      float b1 = min(b0 + 1.0, 15.0);
      float fb = sc.b - b0;
      float u0 = (b0 * 16.0 + sc.r + 0.5) / 256.0;
      float u1 = (b1 * 16.0 + sc.r + 0.5) / 256.0;
      float v = (sc.g + 0.5) / 16.0;
      return mix(texture(lut, vec2(u0, v)).rgb, texture(lut, vec2(u1, v)).rgb, fb);
    }

    vec3 gradeTheme(vec3 dayRgb, int theme) {
      if (theme == 0) return dayRgb;
      if (theme == 1) return sampleLUT(uLutDusk, dayRgb);
      return sampleLUT(uLutNight, dayRgb);
    }

    vec3 barColorFor(int theme) {
      if (theme == 0) return vec3(41.0, 60.0, 72.0) / 255.0;
      if (theme == 1) return vec3(37.0, 23.0, 63.0) / 255.0;
      return vec3(4.0, 8.0, 31.0) / 255.0;
    }

    vec3 quantizePalette(vec3 col, int theme) {
      float rowV = (float(theme) + 0.5) / 3.0;
      vec3 bestCol = col;
      float bestDist = 1e9;
      for (int i = 0; i < 40; i++) {
        vec3 p = texture(uPaletteTex, vec2((float(i) + 0.5) / 40.0, rowV)).rgb;
        vec3 d = col - p;
        float dist = dot(d, d);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = p;
        }
      }
      return bestCol;
    }

    vec3 evalScene(vec2 uv, out float outBotFade, out float outWmAlpha, out float outTopFade, out float outWaveGlow, out int outTheme) {
      vec3 mask = texture(uMaskTex, uv).rgb;
      float fgMask = mask.r;
      float pondMask = mask.g;
      float meadowMask = mask.b;

      // Subtle ambient wind & pond water ripple UV offset
      vec2 sampleUv = uv;
      if (meadowMask > 0.02) {
        float breeze = sin(uv.x * 38.0 + uTime * 1.45 + uv.y * 12.0) * 0.00055 * meadowMask;
        sampleUv.x += breeze;
      }
      if (pondMask > 0.02) {
        float ripple = sin(uv.y * 220.0 + uTime * 3.1 + uv.x * 45.0) * 0.0011 * pondMask;
        sampleUv.x += ripple;
      }

      vec3 dayBase = texture(uBaseTex, clamp(sampleUv, 0.0, 1.0)).rgb;

      // Pond shimmer glints (subtle horizontal water highlights)
      if (pondMask > 0.05) {
        float glint = pow(max(0.0, sin(uv.x * 95.0 - uTime * 2.2) * cos(uv.y * 170.0 + uTime * 1.6)), 6.0);
        dayBase += vec3(0.10, 0.12, 0.14) * glint * pondMask;
      }

      // Compute radial transition wave from pill center
      vec2 diffOrigin = (uv - uOrigin) * vec2(uAspect, 1.0);
      float distOrigin = length(diffOrigin);
      float maxR = length(vec2(uOrigin.x * uAspect, uOrigin.y)) + 0.18;
      float waveR = uTrans * maxR;

      float waveEdge = 0.085;
      float inTo = 1.0 - smoothstep(waveR - waveEdge * 0.45, waveR + waveEdge * 0.45, distOrigin);
      if (uFromTheme == uToTheme || uTransRaw >= 0.999) {
        inTo = 1.0;
      }

      outTheme = (inTo > 0.5) ? uToTheme : uFromTheme;

      vec3 colFrom = gradeTheme(dayBase, uFromTheme);
      vec3 colTo = gradeTheme(dayBase, uToTheme);
      vec3 scene = mix(colFrom, colTo, inTo);

      // Luminous radial wavefront glow probability (sparkling Bayer dot wave)
      outWaveGlow = 0.0;
      if (uFromTheme != uToTheme && uTransRaw > 0.001 && uTransRaw < 0.999) {
        float band = exp(-pow((distOrigin - waveR) / 0.062, 2.0));
        float env = sin(clamp(uTransRaw, 0.0, 1.0) * 3.14159265);
        outWaveGlow = clamp(band * (0.68 + 0.28 * env), 0.0, 0.95);
      }

      // Live wordmark alpha behind foreground mountains/trees (fgMask)
      outWmAlpha = 0.0;
      if (uv.y < 0.38) {
        vec4 wm = texture(uWordmarkTex, vec2(uv.x, uv.y / 0.38));
        float behind = 1.0 - fgMask;
        outWmAlpha = wm.a * behind;
      }

      // Composite live butterflies + Night fireflies & radial glow
      vec4 spr = texture(uSpriteTex, uv);
      scene = mix(scene, spr.rgb, spr.a);

      // Top sky white Bayer dissolve probability (paired with un-blended base sky)
      outTopFade = (1.0 - smoothstep(0.005, 0.142, uv.y)) * 0.34;

      // Bottom solid footer bar fade (y = 0.890 -> 0.908 on 885h card -> y=788..804)
      float botFade = clamp((uv.y - 0.890) / 0.018, 0.0, 1.0);
      vec3 barCol = mix(barColorFor(uFromTheme), barColorFor(uToTheme), inTo);
      scene = mix(scene, barCol, botFade);
      outBotFade = botFade;

      return scene;
    }

    void main() {
      // Adaptive multi-resolution cursor focus lens
      vec2 dVec = (vUv - uMouse) * vec2(uAspect, 1.0);
      float distCursor = length(dVec);

      float rInner = 0.068;
      float rMid   = 0.145;
      float rOuter = 0.238;

      vec2 coarseGrid = vec2(407.0, 200.0);
      vec2 midGrid    = vec2(814.0, 400.0);
      vec2 fineGrid   = vec2(1221.0, 600.0);

      float lensActive = uLensAlpha;
      float tierMixSmooth = lensActive * (1.0 - smoothstep(rInner * 0.65, rMid * 0.85, distCursor));

      vec2 gridRes = coarseGrid;
      vec2 wmGridRes = coarseGrid;
      float ditherSpread = 0.21;
      if (lensActive > 0.01 && distCursor < rOuter) {
        if (distCursor < rInner) {
          gridRes = fineGrid * 2.0;
          wmGridRes = fineGrid;
          ditherSpread = 0.0;
        } else if (distCursor < rMid) {
          gridRes = fineGrid;
          wmGridRes = fineGrid;
          ditherSpread = mix(0.0, 0.07, (distCursor - rInner) / (rMid - rInner));
        } else {
          gridRes = midGrid;
          wmGridRes = midGrid;
          ditherSpread = mix(0.07, 0.21, (distCursor - rMid) / (rOuter - rMid));
        }
        ditherSpread = mix(0.21, ditherSpread, lensActive);
      }

      vec2 cellCoord = floor(vUv * gridRes);
      vec2 snappedUv = (cellCoord + 0.5) / gridRes;
      vec2 activeUv = mix(snappedUv, vUv, tierMixSmooth);

      vec2 wmCellCoord = floor(vUv * wmGridRes);
      float wmBayer = (bayer4(wmCellCoord) + 0.5) * 0.98 + 0.02;

      float botFade;
      float wmAlpha;
      float topFade;
      float waveGlow;
      int activeTheme;
      vec3 sceneCol = evalScene(activeUv, botFade, wmAlpha, topFade, waveGlow, activeTheme);

      // Apply 4x4 Bayer ordered dithering + palette quantization to landscape
      float effectiveDither = ditherSpread * (1.0 - botFade) * (1.0 - tierMixSmooth);
      vec3 finalCol = sceneCol;

      if (effectiveDither > 0.002 && botFade < 0.99) {
        float b = bayer4(cellCoord);       // [-0.5, 0.4375]
        vec3 dithered = clamp(sceneCol + b * effectiveDither, 0.0, 1.0);
        vec3 quant = quantizePalette(dithered, activeTheme);
        float quantWeight = clamp(effectiveDither / 0.08, 0.0, 1.0);
        finalCol = mix(sceneCol, quant, quantWeight);
      }

      // Always preserve multi-resolution Bayer pixel dithering on wordmark, top sky fade, and shockwave
      if (botFade < 0.99) {
        float wmSampleAlpha = wmAlpha;
        if (vUv.y < 0.38) {
          vec2 wmUv = (wmCellCoord + 0.5) / wmGridRes;
          if (wmUv.y < 0.38) {
            float wmFg = texture(uMaskTex, wmUv).r;
            wmSampleAlpha = texture(uWordmarkTex, vec2(wmUv.x, wmUv.y / 0.38)).a * (1.0 - wmFg);
          }
        }
        float wmSolidAlpha = smoothstep(0.0, 0.86, wmSampleAlpha);
        float wmMask = step(wmBayer, wmSolidAlpha);
        finalCol = mix(finalCol, vec3(1.0), wmMask * (1.0 - botFade));

        float topMask = step(wmBayer, topFade);
        finalCol = mix(finalCol, vec3(1.0), topMask * (1.0 - botFade));

        if (waveGlow > 0.01) {
          float waveMask = step(wmBayer, waveGlow);
          finalCol = mix(finalCol, vec3(1.0, 0.96, 0.88), waveMask * (1.0 - botFade));
        }
      }

      outColor = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
    }
  `;

  function compileShader(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || "Shader compile error");
    }
    return sh;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, compileShader(gl.VERTEX_SHADER, VERT_SRC));
  gl.attachShader(prog, compileShader(gl.FRAGMENT_SHADER, FRAG_SRC));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || "Program link error");
  }
  gl.useProgram(prog);

  // Fullscreen quad
  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const U = {};
  [
    "uBaseTex", "uMaskTex", "uLutDusk", "uLutNight", "uPaletteTex",
    "uWordmarkTex", "uSpriteTex",
    "uTime", "uMouse", "uLensAlpha", "uAspect",
    "uFromTheme", "uToTheme", "uTrans", "uTransRaw", "uOrigin",
  ].forEach((name) => {
    U[name] = gl.getUniformLocation(prog, name);
  });

  function loadImg(url) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = reject;
      im.src = url;
    });
  }

  function createTexture(unit, source, filterMode) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filterMode);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filterMode);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return tex;
  }

  // --- Offscreen Dynamic Layers ---
  // 1) Wordmark Canvas (covers top 38% of card: 1810 x 336 vector glyphs)
  const WM_W = (ASSETS.wordmarkCanvas && ASSETS.wordmarkCanvas.w) || 1810;
  const WM_H = (ASSETS.wordmarkCanvas && ASSETS.wordmarkCanvas.h) || 336;
  const wmCanvas = document.createElement("canvas");
  wmCanvas.width = WM_W;
  wmCanvas.height = WM_H;
  const wmCtx = wmCanvas.getContext("2d");

  // Reusable isolated per-glyph buffer (prevents cross-letter bleed & isolates vertical fade)
  const GLYPH_BUF_W = 400;
  const glyphCanvas = document.createElement("canvas");
  glyphCanvas.width = GLYPH_BUF_W;
  glyphCanvas.height = WM_H;
  const glyphCtx = glyphCanvas.getContext("2d");

  // 2) Butterfly & Firefly Canvas (905 x 445)
  const SP_W = 905;
  const SP_H = 445;
  const spCanvas = document.createElement("canvas");
  spCanvas.width = SP_W;
  spCanvas.height = SP_H;
  const spCtx = spCanvas.getContext("2d");

  // --- Interaction & Simulation State ---
  const state = {
    themeIdx: 0,
    fromTheme: 0,
    toTheme: 0,
    transStart: -1,
    transDuration: 920,
    transManual: null, // for debug verification
    origin: [0.955, 0.955],

    pointerInside: false,
    rawMouse: [0.5, 0.5],
    smoothMouse: [0.5, 0.5],
    lensAlpha: 0.0,
    ambientFreeze: false,
    frozenTime: 0.0,

    // Per-letter vector glyph & spring states
    letters: ASSETS.wordmarkGlyphs.map((g) => ({
      ch: g.ch,
      x0: g.x0,
      x1: g.x1,
      x0Norm: g.x0Norm,
      x1Norm: g.x1Norm,
      cxNorm: g.cxNorm,
      cyNorm: g.cyNorm,
      drawX: Math.max(0, Math.floor(g.x0 - 24)),
      path: new Path2D(g.d),
      lift: 0.0,
      vel: 0.0,
    })),

    // Butterflies & Night fireflies
    butterflies: [],
  };

  // Seed 8 organic butterflies matching video placements & palettes
  const BUTTERFLY_COLORS = [
    { outer: "#e89448", inner: "#f5b873", glow: "rgba(255, 214, 122, 0.65)" }, // amber
    { outer: "#faf0cc", inner: "#fff9e6", glow: "rgba(255, 232, 165, 0.60)" }, // cream
    { outer: "#e58ca4", inner: "#f6b7c8", glow: "rgba(255, 152, 178, 0.65)" }, // rose
    { outer: "#f2f5ff", inner: "#ffffff", glow: "rgba(210, 226, 255, 0.58)" }, // pearl
  ];

  const INITIAL_ANCHORS = [
    [0.585, 0.445, 0.85, 0], // near mid valley
    [0.640, 0.515, 0.95, 1], // cream near mountain
    [0.858, 0.555, 0.78, 0], // right slope
    [0.056, 0.425, 0.88, 0], // left pine (firefly spot in Night!)
    [0.865, 0.605, 0.92, 2], // right bush (firefly spot in Night!)
    [0.845, 0.745, 0.82, 1], // pond right (firefly spot in Night!)
    [0.505, 0.695, 0.75, 2], // center meadow
    [0.925, 0.920, 0.80, 1], // bottom-right near pill (Night firefly!)
  ];

  for (let i = 0; i < INITIAL_ANCHORS.length; i++) {
    const [ax, ay, scale, cIdx] = INITIAL_ANCHORS[i];
    state.butterflies.push({
      ax,
      ay,
      x: ax,
      y: ay,
      vx: 0,
      vy: 0,
      scale,
      palette: BUTTERFLY_COLORS[cIdx % BUTTERFLY_COLORS.length],
      phase: i * 1.37,
      flapFreq: 8.5 + (i % 4) * 1.4,
      wanderFreq: 0.42 + (i % 3) * 0.18,
      orbitAngle: i * (Math.PI * 2 / INITIAL_ANCHORS.length),
      flockWeight: i < 5 ? 1.0 : 0.45,
    });
  }

  function updateOriginFromButton() {
    const cr = cardEl.getBoundingClientRect();
    const br = toggleBtn.getBoundingClientRect();
    if (cr.width > 0 && cr.height > 0) {
      state.origin = [
        (br.left + br.width * 0.5 - cr.left) / cr.width,
        (br.top + br.height * 0.5 - cr.top) / cr.height,
      ];
    }
  }

  function syncCardThemeAttr(themeName) {
    cardEl.setAttribute("data-theme", themeName);
    pillLabel.textContent = THEME_LABELS[themeName];
  }

  function triggerThemeCycle() {
    updateOriginFromButton();
    const nextIdx = (state.themeIdx + 1) % THEMES.length;
    state.fromTheme = state.themeIdx;
    state.toTheme = nextIdx;
    state.themeIdx = nextIdx;
    state.transManual = null;
    state.transStart = performance.now();
    syncCardThemeAttr(THEMES[nextIdx]);
  }

  toggleBtn.addEventListener("click", triggerThemeCycle);

  cardEl.addEventListener("pointerenter", (e) => {
    const r = cardEl.getBoundingClientRect();
    state.pointerInside = true;
    state.rawMouse = [
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ];
  });

  cardEl.addEventListener("pointermove", (e) => {
    const r = cardEl.getBoundingClientRect();
    state.pointerInside = true;
    state.rawMouse = [
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ];
  });

  cardEl.addEventListener("pointerleave", () => {
    state.pointerInside = false;
  });

  let wordmarkTex = null;
  let spriteTex = null;

  function computeWordmarkVertProx(pointerInside, mouseY) {
    if (!pointerInside) return 0.0;
    return Math.max(0.0, Math.min(1.0, 1.0 - Math.max(0.0, mouseY - 0.42) / 0.38));
  }

  function computeLetterHoverTarget(letter, mx, vertProx) {
    if (vertProx <= 0.0) return 0.0;
    const dxOut = Math.max(0.0, letter.x0Norm - mx, mx - letter.x1Norm);
    return Math.exp(-(dxOut * dxOut) / (2 * 0.022 * 0.022)) * vertProx;
  }

  function computeWaveParams(fromTheme, toTheme, transEased, transRaw, origin) {
    const waveActive = fromTheme !== toTheme && transRaw > 0.001 && transRaw < 0.999;
    if (!waveActive) return null;
    const aspect = ASSETS.cardW / ASSETS.cardH;
    const maxR = Math.hypot(origin[0] * aspect, origin[1]) + 0.18;
    return {
      aspect,
      originX: origin[0],
      originY: origin[1],
      waveR: transEased * maxR,
      waveEnv: Math.min(1.0, Math.sin(transRaw * Math.PI) * 2.2),
    };
  }

  function computeLetterWaveTarget(letter, waveParams) {
    if (!waveParams) return 0.0;
    const distL = Math.hypot(
      (letter.cxNorm - waveParams.originX) * waveParams.aspect,
      letter.cyNorm - waveParams.originY
    );
    const waveDiff = distL - waveParams.waveR;
    const sigma = waveDiff > 0 ? 0.085 : 0.140;
    return Math.exp(-(waveDiff * waveDiff) / (2 * sigma * sigma)) * 0.98 * waveParams.waveEnv;
  }

  function renderWordmarkLayer(dt, transEased, transRaw) {
    const vertProx = computeWordmarkVertProx(state.pointerInside, state.smoothMouse[1]);
    const mx = state.smoothMouse[0];
    const waveParams = computeWaveParams(state.fromTheme, state.toTheme, transEased, transRaw, state.origin);

    for (const letter of state.letters) {
      const hoverTarget = computeLetterHoverTarget(letter, mx, vertProx);
      const waveTarget = computeLetterWaveTarget(letter, waveParams);
      const targetLift = Math.max(hoverTarget, waveTarget);

      // Slightly underdamped spring for responsive hover & wave ripple settle
      const stiffness = 215.0;
      const damping = 19.0;
      const force = (targetLift - letter.lift) * stiffness - letter.vel * damping;
      letter.vel += force * dt;
      letter.lift = Math.max(-0.12, Math.min(1.25, letter.lift + letter.vel * dt));
    }

    wmCtx.clearRect(0, 0, WM_W, WM_H);

    // Draw each complete vector glyph in isolation with its own vertical fade mask
    const maxLiftPx = 24.5;
    for (const letter of state.letters) {
      glyphCtx.clearRect(0, 0, GLYPH_BUF_W, WM_H);
      glyphCtx.globalCompositeOperation = "source-over";
      glyphCtx.save();
      glyphCtx.translate(-letter.drawX, -letter.lift * maxLiftPx);
      glyphCtx.fillStyle = "#ffffff";
      glyphCtx.fill(letter.path, "evenodd");
      glyphCtx.restore();

      const effLift = Math.max(0.0, letter.lift);
      const gradTop = 159 - effLift * 14;
      const gradBot = 258 + effLift * 6;
      const grad = glyphCtx.createLinearGradient(0, gradTop, 0, gradBot);
      grad.addColorStop(0.0, "rgba(255,255,255,1)");
      grad.addColorStop(0.45, `rgba(255,255,255,${Math.min(1, 0.48 + effLift * 0.22).toFixed(3)})`);
      grad.addColorStop(1.0, `rgba(255,255,255,${Math.min(1, 0.03 + effLift * 0.14).toFixed(3)})`);
      glyphCtx.globalCompositeOperation = "destination-in";
      glyphCtx.fillStyle = grad;
      glyphCtx.fillRect(0, 0, GLYPH_BUF_W, WM_H);

      wmCtx.drawImage(glyphCanvas, letter.drawX, 0);
    }

    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, wordmarkTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wmCanvas);
  }

  function renderSpritesLayer(t, dt, nightMix) {
    spCtx.clearRect(0, 0, SP_W, SP_H);

    // If ambient is frozen (clean baseline verification), keep sprites hidden unless hovered
    if (state.ambientFreeze && nightMix < 0.1) {
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, spriteTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, spCanvas);
      return;
    }

    const pointerInLandscape = state.pointerInside && state.smoothMouse[1] < 0.86;

    for (let i = 0; i < state.butterflies.length; i++) {
      const b = state.butterflies[i];
      if (!state.ambientFreeze) {
        // Organic figure-8 wandering around anchor, plus gentle flocking toward active cursor!
        const wx = b.ax + Math.sin(t * b.wanderFreq + b.phase) * 0.032 + Math.cos(t * 0.71 + b.phase) * 0.014;
        const wy = b.ay + Math.sin(t * b.wanderFreq * 1.35 + b.phase * 1.4) * 0.028;

        let targetX = wx;
        let targetY = wy;
        if (pointerInLandscape) {
          const distP = Math.hypot((state.smoothMouse[0] - b.x) * 2.0, state.smoothMouse[1] - b.y);
          const pull = Math.exp(-(distP * distP) / 0.28) * b.flockWeight;
          const orbR = 0.028 + (i % 3) * 0.015;
          const ang = t * 1.6 + b.orbitAngle;
          const fx = state.smoothMouse[0] + Math.cos(ang) * orbR * 0.65;
          const fy = state.smoothMouse[1] + Math.sin(ang) * orbR - 0.015;
          targetX = wx * (1 - pull) + fx * pull;
          targetY = wy * (1 - pull) + fy * pull;
        }

        const ax = (targetX - b.x) * 4.5 - b.vx * 2.4;
        const ay = (targetY - b.y) * 4.5 - b.vy * 2.4;
        b.vx += ax * dt;
        b.vy += ay * dt;
        b.x = Math.max(0.03, Math.min(0.97, b.x + b.vx * dt));
        b.y = Math.max(0.18, Math.min(0.95, b.y + b.vy * dt));
      }

      const px = b.x * SP_W;
      const py = b.y * SP_H;
      const flap = 0.35 + 0.65 * Math.abs(Math.sin(t * b.flapFreq + b.phase));
      const tilt = Math.atan2(b.vy, b.vx + 0.0001) * 0.35 - 0.22;

      // In Night mode, draw radial glowing firefly halo BEFORE dither pass!
      if (nightMix > 0.02) {
        const pulse = 0.72 + 0.28 * Math.sin(t * 2.8 + b.phase * 2.1);
        const rad = 26 * b.scale * pulse;
        const g = spCtx.createRadialGradient(px, py, 0, px, py, rad);
        g.addColorStop(0.0, `rgba(255, 240, 195, ${(0.88 * nightMix * pulse).toFixed(3)})`);
        g.addColorStop(0.28, b.palette.glow.replace(/[\d.]+\)$/, `${(0.55 * nightMix * pulse).toFixed(3)})`));
        g.addColorStop(1.0, "rgba(255, 200, 120, 0)");
        spCtx.fillStyle = g;
        spCtx.beginPath();
        spCtx.arc(px, py, rad, 0, Math.PI * 2);
        spCtx.fill();
      }

      // Draw butterfly wings & dark body (muted slightly in Night when not frozen)
      if (!state.ambientFreeze) {
        const s = 9.5 * b.scale;
        spCtx.save();
        spCtx.translate(px, py);
        spCtx.rotate(tilt);
        spCtx.globalAlpha = 1.0 - nightMix * 0.25;

        // Wings
        spCtx.fillStyle = b.palette.outer;
        // Left upper + lower wing
        spCtx.beginPath();
        spCtx.ellipse(-s * 0.55 * flap, -s * 0.25, s * 0.62 * flap, s * 0.45, -0.35, 0, Math.PI * 2);
        spCtx.ellipse(-s * 0.42 * flap, s * 0.32, s * 0.46 * flap, s * 0.36, 0.3, 0, Math.PI * 2);
        spCtx.fill();

        // Right upper + lower wing
        spCtx.beginPath();
        spCtx.ellipse(s * 0.55 * flap, -s * 0.25, s * 0.62 * flap, s * 0.45, 0.35, 0, Math.PI * 2);
        spCtx.ellipse(s * 0.42 * flap, s * 0.32, s * 0.46 * flap, s * 0.36, -0.3, 0, Math.PI * 2);
        spCtx.fill();

        // Inner wing highlight
        spCtx.fillStyle = b.palette.inner;
        spCtx.beginPath();
        spCtx.ellipse(-s * 0.48 * flap, -s * 0.22, s * 0.34 * flap, s * 0.24, -0.35, 0, Math.PI * 2);
        spCtx.ellipse(s * 0.48 * flap, -s * 0.22, s * 0.34 * flap, s * 0.24, 0.35, 0, Math.PI * 2);
        spCtx.fill();

        // Dark central thorax
        spCtx.fillStyle = nightMix > 0.5 ? "#fff3c4" : "#22252d";
        spCtx.beginPath();
        spCtx.ellipse(0, 0, s * 0.13, s * 0.56, 0, 0, Math.PI * 2);
        spCtx.fill();

        spCtx.restore();
      }
    }

    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, spriteTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, spCanvas);
  }

  function resizeCanvas() {
    const r = cardEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(r.width * dpr));
    const h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    updateOriginFromButton();
  }

  let lastTs = performance.now();
  let ready = false;

  function renderFrame(now) {
    if (!ready) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    // Smooth pointer & lens fade
    const followRate = 1.0 - Math.exp(-16.0 * dt);
    state.smoothMouse[0] += (state.rawMouse[0] - state.smoothMouse[0]) * followRate;
    state.smoothMouse[1] += (state.rawMouse[1] - state.smoothMouse[1]) * followRate;

    const targetLens = state.pointerInside ? 1.0 : 0.0;
    const lensRate = 1.0 - Math.exp(-10.0 * dt);
    state.lensAlpha += (targetLens - state.lensAlpha) * lensRate;

    // Radial transition progress
    let transRaw = 1.0;
    let transEased = 1.0;
    if (state.transManual !== null) {
      transRaw = state.transManual;
      transEased = 1.0 - Math.pow(1.0 - transRaw, 2.2);
    } else if (state.transStart >= 0) {
      transRaw = Math.min(1.0, (now - state.transStart) / state.transDuration);
      transEased = 1.0 - Math.pow(1.0 - transRaw, 2.2);
      if (transRaw >= 1.0) {
        state.fromTheme = state.toTheme;
        state.transStart = -1;
      }
    }

    const t = state.ambientFreeze ? state.frozenTime : now / 1000.0;
    const nightFrom = state.fromTheme === 2 ? 1.0 : 0.0;
    const nightTo = state.toTheme === 2 ? 1.0 : 0.0;
    const nightMix = nightFrom * (1.0 - transEased) + nightTo * transEased;

    renderWordmarkLayer(dt, transEased, transRaw);
    renderSpritesLayer(t, dt, nightMix);

    gl.useProgram(prog);
    gl.uniform1f(U.uTime, t);
    gl.uniform2f(U.uMouse, state.smoothMouse[0], state.smoothMouse[1]);
    gl.uniform1f(U.uLensAlpha, state.lensAlpha);
    gl.uniform1f(U.uAspect, ASSETS.cardW / ASSETS.cardH);
    gl.uniform1i(U.uFromTheme, state.fromTheme);
    gl.uniform1i(U.uToTheme, state.toTheme);
    gl.uniform1f(U.uTrans, transEased);
    gl.uniform1f(U.uTransRaw, transRaw);
    gl.uniform2f(U.uOrigin, state.origin[0], state.origin[1]);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function loop(now) {
    renderFrame(now);
    requestAnimationFrame(loop);
  }

  // Deterministic verification API (used only in verification scripts; zero UI)
  window.__rewampDebug = {
    setTheme(name) {
      const idx = THEMES.indexOf(name);
      if (idx < 0) return;
      state.themeIdx = idx;
      state.fromTheme = idx;
      state.toTheme = idx;
      state.transStart = -1;
      state.transManual = null;
      syncCardThemeAttr(name);
      renderFrame(performance.now());
    },
    setTransition(fromName, toName, rawProgress) {
      const fIdx = THEMES.indexOf(fromName);
      const tIdx = THEMES.indexOf(toName);
      if (fIdx < 0 || tIdx < 0) return;
      updateOriginFromButton();
      state.fromTheme = fIdx;
      state.toTheme = tIdx;
      state.themeIdx = tIdx;
      state.transStart = -1;
      state.transManual = Math.max(0, Math.min(1, rawProgress));
      const transEased = 1.0 - Math.pow(1.0 - state.transManual, 2.2);
      const waveParams = computeWaveParams(fIdx, tIdx, transEased, state.transManual, state.origin);
      const vertProx = computeWordmarkVertProx(state.pointerInside, state.smoothMouse[1]);
      for (const letter of state.letters) {
        const hoverTarget = computeLetterHoverTarget(letter, state.smoothMouse[0], vertProx);
        const waveTarget = computeLetterWaveTarget(letter, waveParams);
        letter.lift = Math.max(hoverTarget, waveTarget);
        letter.vel = 0;
      }
      syncCardThemeAttr(toName);
      renderFrame(performance.now());
    },
    setCursor(nx, ny, alpha = 1.0) {
      state.pointerInside = alpha > 0.01;
      state.rawMouse = [nx, ny];
      state.smoothMouse = [nx, ny];
      state.lensAlpha = alpha;
      // Snap letter springs to equilibrium for instant deterministic capture
      const vertProx = computeWordmarkVertProx(state.pointerInside, ny);
      for (const letter of state.letters) {
        letter.lift = computeLetterHoverTarget(letter, nx, vertProx);
        letter.vel = 0;
      }
      renderFrame(performance.now());
    },
    setAmbientFreeze(freeze, tSec = 0) {
      state.ambientFreeze = !!freeze;
      state.frozenTime = tSec;
      renderFrame(performance.now());
    },
    getState() {
      return {
        ready,
        theme: THEMES[state.themeIdx],
        canvasW: canvas.width,
        canvasH: canvas.height,
        origin: state.origin,
      };
    },
  };

  async function init() {
    const [baseIm, maskIm, lutDuskIm, lutNightIm, palIm] = await Promise.all([
      loadImg(ASSETS.baseUrl),
      loadImg(ASSETS.maskUrl),
      loadImg(ASSETS.lutDuskUrl),
      loadImg(ASSETS.lutNightUrl),
      loadImg(ASSETS.paletteTexUrl),
    ]);

    createTexture(0, baseIm, gl.LINEAR);
    createTexture(1, maskIm, gl.LINEAR);
    createTexture(2, lutDuskIm, gl.LINEAR);
    createTexture(3, lutNightIm, gl.LINEAR);
    createTexture(4, palIm, gl.NEAREST);
    wordmarkTex = createTexture(5, wmCanvas, gl.LINEAR);
    spriteTex = createTexture(6, spCanvas, gl.LINEAR);

    gl.uniform1i(U.uBaseTex, 0);
    gl.uniform1i(U.uMaskTex, 1);
    gl.uniform1i(U.uLutDusk, 2);
    gl.uniform1i(U.uLutNight, 3);
    gl.uniform1i(U.uPaletteTex, 4);
    gl.uniform1i(U.uWordmarkTex, 5);
    gl.uniform1i(U.uSpriteTex, 6);

    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    ready = true;
    renderFrame(performance.now());
    requestAnimationFrame(loop);
  }

  init().catch((err) => console.error("RewampFooter init failed:", err));
})();
