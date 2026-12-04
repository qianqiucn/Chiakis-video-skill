/* card3d.js — Display-space 2D cutout cards inside Three.js r187 Route A 3D sets.
 *
 * Shared plain <script> (NOT an ES module) usable by BOTH ESM three_boot.mjs (window.THREE3.THREE)
 * and Chiaki's-video-skill (classic global window.THREE). Attaches to window.T3.three.card3d.
 *
 * Page equivalent of Blender asset_lib.py (emissive_card + contact_shadow) for the Route A chain
 * (16x Halton linear HDR accumulation + AgX tone mapping + PMREM HDRI + PCF shadows + GTAO +
 *  UnrealBloom + OutputPass):
 *   1. Color fidelity: cards are rendered in display sRGB space on the exact same Halton subframes
 *      (matching camera AA jitter, DOF, and motion blur) and composited AFTER OutputPass, so AgX
 *      and UnrealBloom never shift her colors (max_diff <= 2 on unoccluded pixels, Bloom ON or OFF).
 *   2. Occlusion: each subframe tests card fragments against the exact scene depth buffer at that
 *      subframe's camera pose/projection. Passing the subframe's linear HDR `sceneRT` (e.g.
 *      composer.readBuffer) enables exact foreground/background holdout separation so occlusion
 *      edges have zero jaggedness and zero background bleed halo.
 *   3. Contact shadow: alpha-shaped soft footprint decal (ported from asset_lib.py contact_shadow)
 *      and/or ShadowMaterial receiver added directly into `scene` so shadows tone-map with the set.
 *      Card bottom sinks `sink` meters (default 0.03 m = 3 cm) below `surfaceY` so edges never float.
 *   4. Optional room-color multiply tint (`tint`, `tintStrength`, `brightness`): OFF by default
 *      (`tintStrength = 0`, `brightness = 1`), preserving exact original display sRGB pixels.
 *   5. Determinism: pure function of camera/subframe inputs; accumulation RTs explicitly cleared
 *      at subframe 0 every frame (render-order independent); zero Math.random/Date.now/Clock;
 *      URL loads held via T3.hold().
 *
 * Plug-in API (3 calls inside any Route A renderer loop):
 *   // 1) Create manager & add card(s): width/height are in stage units (scaled internally by T3.RS; omit to read renderer drawing buffer):
 *   const cards = T3.three.card3d.create({ renderer, width: 1920, height: 1080 });
 *   const her = cards.addCard({
 *     image,                      // HTMLImageElement / Canvas / THREE.Texture (or imageUrl with T3.hold())
 *     width: 0.90,                // world width in meters (or height: 1.65; aspect preserved automatically)
 *     position: [0, 0, 0],        // [x, y, z] contact point (anchor='bottom') or center (anchor='center')
 *     rotation: [0, 0, 0],        // [rx, ry, rz] Euler XYZ radians (default upright facing +Z)
 *     surfaceY: 0,                // contact surface Y (default position[1])
 *     sink: 0.03,                 // meters below surfaceY (default 0.03 = 3 cm)
 *     trimAlpha: true,            // auto-crop transparent margins around cutout (default true)
 *     tint: 0xffffff,             // optional multiply tint color
 *     tintStrength: 0.0,          // 0 = OFF (exact source colors, default); 0..1 blends multiply tint
 *     brightness: 1.0,            // display-space brightness scale (default 1.0)
 *     contactShadow: { scene, mode: 'decal', band: 0.035, reach: 0.22, strength: 0.78 },
 *   });
 *
 *   // 2) Inside the N-subframe Halton loop (after composer.render(), before restoring camera jitter):
 *   cards.accumulateSubframe(scene, camera, s, subframes, { sceneRT: composer.readBuffer });
 *
 *   // 3) After OutputPass (AgX + sRGB display output of the 3D scene):
 *   cards.composite(); // or cards.composite({ sceneDisplayRT, targetRT })
 *
 *   // Cleanup:
 *   cards.dispose();
 */
(function (root) {
  'use strict';

  function getTHREE() {
    const T = (root.THREE && root.THREE.WebGLRenderer)
      ? root.THREE
      : (root.THREE3 && root.THREE3.THREE);
    if (!T) {
      throw new Error('card3d: Three.js not found (expected window.THREE or window.THREE3.THREE)');
    }
    return T;
  }

  function toVec3(THREE, v, fallback) {
    if (!v) return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
    if (v.isVector3) return v.clone();
    if (Array.isArray(v)) return new THREE.Vector3(Number(v[0] || 0), Number(v[1] || 0), Number(v[2] || 0));
    return new THREE.Vector3(Number(v.x || 0), Number(v.y || 0), Number(v.z || 0));
  }

  function toColor(THREE, c, fallbackHex) {
    if (c == null) return new THREE.Color(fallbackHex);
    if (c.isColor) return c.clone();
    if (Array.isArray(c)) return new THREE.Color(Number(c[0]), Number(c[1]), Number(c[2]));
    return new THREE.Color(c);
  }

  function trimImageAlpha(img, threshold) {
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const tmp = document.createElement('canvas');
    tmp.width = srcW;
    tmp.height = srcH;
    const ctx = tmp.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, srcW, srcH);
    ctx.drawImage(img, 0, 0, srcW, srcH);
    const id = ctx.getImageData(0, 0, srcW, srcH);
    const data = id.data;
    const thr = threshold == null ? 4 : threshold;

    let minX = srcW, minY = srcH, maxX = -1, maxY = -1;
    for (let y = 0; y < srcH; y++) {
      const row = y * srcW * 4;
      for (let x = 0; x < srcW; x++) {
        if (data[row + x * 4 + 3] > thr) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) {
      return {
        canvas: tmp,
        rgba: data,
        width: srcW,
        height: srcH,
        bounds: { x: 0, y: 0, w: srcW, h: srcH, srcW, srcH },
      };
    }
    // 1-px transparent padding on top/sides only; keep exact bottom row at feet so sink is accurate
    const padL = Math.max(0, minX - 1);
    const padR = Math.min(srcW - 1, maxX + 1);
    const padT = Math.max(0, minY - 1);
    const padB = maxY;
    const w = padR - padL + 1;
    const h = padB - padT + 1;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const octx = out.getContext('2d', { willReadFrequently: true });
    octx.clearRect(0, 0, w, h);
    octx.drawImage(tmp, padL, padT, w, h, 0, 0, w, h);
    const oid = octx.getImageData(0, 0, w, h);
    return {
      canvas: out,
      rgba: oid.data,
      width: w,
      height: h,
      bounds: { x: padL, y: padT, w, h, srcW, srcH },
    };
  }

  function extractRgba(img) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return {
      canvas: cv,
      rgba: ctx.getImageData(0, 0, w, h).data,
      width: w,
      height: h,
      bounds: { x: 0, y: 0, w, h, srcW: w, srcH: h },
    };
  }

  // Port of Blender asset_lib.py contact_shadow(): alpha-shaped soft footprint texture
  function buildContactShadowTexture(THREE, rgba, iw, ih, cardH, opts) {
    const sink = Number(opts.sink != null ? opts.sink : 0.03);
    const band = Number(opts.band != null ? opts.band : 0.035);
    const strength = Number(opts.strength != null ? opts.strength : 0.78);
    const color = toColor(THREE, opts.color, 0x050308);

    // Canvas row 0 is TOP, row ih-1 is BOTTOM (opposite of Blender's bottom-up image array)
    const sinkPx = Math.max(0, Math.round((sink / Math.max(cardH, 1e-4)) * ih));
    const bandPx = Math.max(2, Math.round((band / Math.max(cardH, 1e-4)) * ih));
    const rowBot = Math.max(0, ih - 1 - sinkPx);
    const rowTop = Math.max(0, rowBot - bandPx + 1);

    const cov = new Float32Array(iw);
    for (let x = 0; x < iw; x++) {
      let mx = 0.0;
      for (let y = rowTop; y <= rowBot; y++) {
        const a = rgba[(y * iw + x) * 4 + 3] / 255.0;
        if (a > mx) mx = a;
      }
      cov[x] = mx;
    }

    // Horizontal box smooth (matches asset_lib.py k = max(3, iw // 60))
    const k = Math.max(3, Math.floor(iw / 60));
    const smooth = new Float32Array(iw);
    const win = 2 * k + 1;
    for (let x = 0; x < iw; x++) {
      let sum = 0.0;
      for (let d = -k; d <= k; d++) {
        const idx = Math.min(iw - 1, Math.max(0, x + d));
        sum += cov[idx];
      }
      smooth[x] = sum / win;
    }

    const SW = 256, SH = 96;
    const cv = document.createElement('canvas');
    cv.width = SW;
    cv.height = SH;
    const ctx = cv.getContext('2d');
    const out = ctx.createImageData(SW, SH);
    const px = out.data;
    const rByte = Math.round(color.r * 255);
    const gByte = Math.round(color.g * 255);
    const bByte = Math.round(color.b * 255);

    // Footprint contact line sits at ~22% from back edge (softly extends slightly behind heels & farther forward)
    const contactRow = Math.round(SH * 0.22);
    for (let sy = 0; sy < SH; sy++) {
      const dist = sy >= contactRow
        ? (sy - contactRow) / Math.max(SH - 1 - contactRow, 1)
        : ((contactRow - sy) / Math.max(contactRow, 1)) * 1.45;
      const falloff = strength * Math.exp(-dist / 0.14) + 0.30 * Math.exp(-dist / 0.48);
      for (let sx = 0; sx < SW; sx++) {
        const srcX = Math.min(iw - 1, Math.round((sx / (SW - 1)) * (iw - 1)));
        const dens = Math.min(0.92, Math.max(0.0, smooth[srcX] * falloff));
        const o = (sy * SW + sx) * 4;
        px[o] = rByte;
        px[o + 1] = gByte;
        px[o + 2] = bByte;
        px[o + 3] = Math.round(dens * 255);
      }
    }
    ctx.putImageData(out, 0, 0);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  const QUAD_VERT = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  const CARD_VERT = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const CARD_FRAG = `
    uniform sampler2D uMap;
    uniform sampler2D uSceneDepth;
    uniform vec2 uResolution;
    uniform float uDepthBias;
    uniform vec3 uTint;
    uniform float uTintStrength;
    uniform float uBrightness;
    varying vec2 vUv;
    void main() {
      vec2 screenUv = gl_FragCoord.xy / uResolution;
      float sceneZ = texture2D(uSceneDepth, screenUv).r;
      if (gl_FragCoord.z > sceneZ + uDepthBias) discard;
      vec4 texel = texture2D(uMap, vUv);
      if (texel.a <= 0.0005) discard;
      vec3 mul = mix(vec3(1.0), uTint, uTintStrength) * uBrightness;
      vec3 col = clamp(texel.rgb * mul, 0.0, 1.0);
      gl_FragColor = vec4(col * texel.a, texel.a);
    }
  `;

  const ACCUM_ADD_FRAG = `
    uniform sampler2D uPrev;
    uniform sampler2D uCurr;
    varying vec2 vUv;
    void main() {
      gl_FragColor = texture2D(uPrev, vUv) + texture2D(uCurr, vUv);
    }
  `;

  const FG_ACCUM_FRAG = `
    uniform sampler2D uPrev;
    uniform sampler2D uSceneHDR;
    uniform sampler2D uCardSample;
    varying vec2 vUv;
    void main() {
      vec4 prev = texture2D(uPrev, vUv);
      float w = clamp(1.0 - texture2D(uCardSample, vUv).a, 0.0, 1.0);
      vec3 hdr = texture2D(uSceneHDR, vUv).rgb;
      gl_FragColor = prev + vec4(hdr * w, w);
    }
  `;

  // Exact Three.js r187 OutputShader-compatible composite shader for edge holdout + display-space card
  const COMPOSITE_HOLD_VERT = `
    precision highp float;
    attribute vec3 position;
    attribute vec2 uv;
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  const COMPOSITE_HOLD_FRAG = `
    precision highp float;
    uniform sampler2D uCardAccum;
    uniform sampler2D uFgAccum;
    uniform sampler2D uSceneDisplay;
    uniform float uHasSceneDisplay;
    uniform float uInvCount;
    varying vec2 vUv;

    #include <tonemapping_pars_fragment>
    #include <colorspace_pars_fragment>

    vec3 applyToneAndTransfer(vec3 lin) {
      vec3 c = lin;
      #ifdef LINEAR_TONE_MAPPING
        c = LinearToneMapping(c);
      #elif defined(REINHARD_TONE_MAPPING)
        c = ReinhardToneMapping(c);
      #elif defined(CINEON_TONE_MAPPING)
        c = CineonToneMapping(c);
      #elif defined(ACES_FILMIC_TONE_MAPPING)
        c = ACESFilmicToneMapping(c);
      #elif defined(AGX_TONE_MAPPING)
        c = AgXToneMapping(c);
      #elif defined(NEUTRAL_TONE_MAPPING)
        c = NeutralToneMapping(c);
      #elif defined(CUSTOM_TONE_MAPPING)
        c = CustomToneMapping(c);
      #endif
      vec4 v = vec4(c, 1.0);
      #ifdef SRGB_TRANSFER
        v = sRGBTransferOETF(v);
      #endif
      return clamp(v.rgb, 0.0, 1.0);
    }

    void main() {
      vec4 ca = texture2D(uCardAccum, vUv) * uInvCount;
      float alpha = clamp(ca.a, 0.0, 1.0);
      if (alpha <= 0.0005) {
        if (uHasSceneDisplay > 0.5) {
          gl_FragColor = texture2D(uSceneDisplay, vUv);
          return;
        }
        discard;
      }
      if (alpha >= 0.9995) {
        gl_FragColor = vec4(clamp(ca.rgb / alpha, 0.0, 1.0), 1.0);
        return;
      }
      vec4 fg = texture2D(uFgAccum, vUv);
      vec3 bgDisp;
      if (fg.a > 1e-5) {
        bgDisp = applyToneAndTransfer(fg.rgb / fg.a);
      } else if (uHasSceneDisplay > 0.5) {
        bgDisp = texture2D(uSceneDisplay, vUv).rgb;
      } else {
        bgDisp = vec3(0.0);
      }
      vec3 outRgb = clamp(ca.rgb + bgDisp * (1.0 - alpha), 0.0, 1.0);
      gl_FragColor = vec4(outRgb, 1.0);
    }
  `;

  // Lightweight composite fallback when caller did NOT pass sceneRT (standard premultiplied alpha over display buffer)
  const COMPOSITE_SIMPLE_FRAG = `
    uniform sampler2D uCardAccum;
    uniform sampler2D uSceneDisplay;
    uniform float uHasSceneDisplay;
    uniform float uInvCount;
    varying vec2 vUv;
    void main() {
      vec4 ca = texture2D(uCardAccum, vUv) * uInvCount;
      float alpha = clamp(ca.a, 0.0, 1.0);
      if (uHasSceneDisplay > 0.5) {
        vec3 sc = texture2D(uSceneDisplay, vUv).rgb;
        gl_FragColor = vec4(clamp(ca.rgb + sc * (1.0 - alpha), 0.0, 1.0), 1.0);
      } else {
        if (alpha <= 0.0005) discard;
        gl_FragColor = vec4(clamp(ca.rgb, 0.0, 1.0), alpha);
      }
    }
  `;

  function create(opts) {
    const THREE = getTHREE();
    const o = opts || {};
    const renderer = o.renderer;
    if (!renderer) throw new Error('card3d.create: renderer is required');
    const rs = (root.T3 && root.T3.RS) || 1;
    let dbW = 0, dbH = 0;
    if (typeof renderer.getDrawingBufferSize === 'function') {
      const db = new THREE.Vector2();
      renderer.getDrawingBufferSize(db);
      dbW = db.x;
      dbH = db.y;
    }
    const W = o.width
      ? Math.max(1, Math.round(Number(o.width) * rs))
      : Math.max(1, Math.round(Number(dbW || (renderer.domElement && renderer.domElement.width) || Math.round(1920 * rs))));
    const H = o.height
      ? Math.max(1, Math.round(Number(o.height) * rs))
      : Math.max(1, Math.round(Number(dbH || (renderer.domElement && renderer.domElement.height) || Math.round(1080 * rs))));
    const depthBias = Number(o.depthBias != null ? o.depthBias : 0.00002);

    const disposables = [];
    const cards = [];
    const cardScene = new THREE.Scene();

    // Depth RT for exact subframe scene depth occlusion
    const depthTexture = new THREE.DepthTexture(W, H);
    depthTexture.type = THREE.UnsignedIntType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    const depthRT = new THREE.WebGLRenderTarget(W, H, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture,
    });
    disposables.push(depthTexture, depthRT);

    const hfOpts = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    const cardSampleRT = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    let cardAccRead = new THREE.WebGLRenderTarget(W, H, hfOpts);
    let cardAccWrite = new THREE.WebGLRenderTarget(W, H, hfOpts);
    let fgAccRead = new THREE.WebGLRenderTarget(W, H, hfOpts);
    let fgAccWrite = new THREE.WebGLRenderTarget(W, H, hfOpts);
    disposables.push(cardSampleRT, cardAccRead, cardAccWrite, fgAccRead, fgAccWrite);

    const quadGeo = new THREE.BufferGeometry();
    quadGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      -1, -1, 0,  1, -1, 0,  1, 1, 0,
      -1, -1, 0,  1,  1, 0, -1, 1, 0,
    ]), 3));
    quadGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
      0, 0,  1, 0,  1, 1,
      0, 0,  1, 1,  0, 1,
    ]), 2));
    disposables.push(quadGeo);
    const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const cardAccMat = new THREE.ShaderMaterial({
      uniforms: { uPrev: { value: null }, uCurr: { value: cardSampleRT.texture } },
      vertexShader: QUAD_VERT,
      fragmentShader: ACCUM_ADD_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    const cardAccScene = new THREE.Scene();
    cardAccScene.add(new THREE.Mesh(quadGeo, cardAccMat));
    disposables.push(cardAccMat);

    const fgAccMat = new THREE.ShaderMaterial({
      uniforms: {
        uPrev: { value: null },
        uSceneHDR: { value: null },
        uCardSample: { value: cardSampleRT.texture },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: FG_ACCUM_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    const fgAccScene = new THREE.Scene();
    fgAccScene.add(new THREE.Mesh(quadGeo, fgAccMat));
    disposables.push(fgAccMat);

    const compHoldMat = new THREE.RawShaderMaterial({
      uniforms: {
        uCardAccum: { value: null },
        uFgAccum: { value: null },
        uSceneDisplay: { value: null },
        uHasSceneDisplay: { value: 0.0 },
        uInvCount: { value: 1.0 },
        toneMappingExposure: { value: 1.0 },
      },
      vertexShader: COMPOSITE_HOLD_VERT,
      fragmentShader: COMPOSITE_HOLD_FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: false,
    });
    const compHoldScene = new THREE.Scene();
    compHoldScene.add(new THREE.Mesh(quadGeo, compHoldMat));
    disposables.push(compHoldMat);

    const compSimpleMat = new THREE.ShaderMaterial({
      uniforms: {
        uCardAccum: { value: null },
        uSceneDisplay: { value: null },
        uHasSceneDisplay: { value: 0.0 },
        uInvCount: { value: 1.0 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: COMPOSITE_SIMPLE_FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    const compSimpleScene = new THREE.Scene();
    compSimpleScene.add(new THREE.Mesh(quadGeo, compSimpleMat));
    disposables.push(compSimpleMat);

    let lastSubframes = 1;
    let usedHoldout = false;
    let lastToneKey = '';
    const savedClearCol = new THREE.Color();

    function syncCompToneDefines() {
      const tm = renderer.toneMapping;
      const cs = renderer.outputColorSpace;
      const key = `${tm}|${cs}`;
      if (key === lastToneKey) return;
      lastToneKey = key;
      const defs = {};
      if (cs === THREE.SRGBColorSpace || (THREE.ColorManagement && THREE.ColorManagement.getTransfer && THREE.ColorManagement.getTransfer(cs) === THREE.SRGBTransfer)) {
        defs.SRGB_TRANSFER = '';
      }
      if (tm === THREE.LinearToneMapping) defs.LINEAR_TONE_MAPPING = '';
      else if (tm === THREE.ReinhardToneMapping) defs.REINHARD_TONE_MAPPING = '';
      else if (tm === THREE.CineonToneMapping) defs.CINEON_TONE_MAPPING = '';
      else if (tm === THREE.ACESFilmicToneMapping) defs.ACES_FILMIC_TONE_MAPPING = '';
      else if (tm === THREE.AgXToneMapping) defs.AGX_TONE_MAPPING = '';
      else if (tm === THREE.NeutralToneMapping) defs.NEUTRAL_TONE_MAPPING = '';
      else if (tm === THREE.CustomToneMapping) defs.CUSTOM_TONE_MAPPING = '';
      compHoldMat.defines = defs;
      compHoldMat.needsUpdate = true;
    }

    function buildCardFromImage(img, cfg) {
      const trim = cfg.trimAlpha !== false;
      const info = trim ? trimImageAlpha(img, cfg.alphaThreshold) : extractRgba(img);
      const aspect = info.height / Math.max(info.width, 1);

      let cardW, cardH;
      if (cfg.width != null && cfg.height != null) {
        cardW = Number(cfg.width);
        cardH = Number(cfg.height);
      } else if (cfg.height != null) {
        cardH = Number(cfg.height);
        cardW = cardH / aspect;
      } else {
        cardW = Number(cfg.width != null ? cfg.width : 0.9);
        cardH = cardW * aspect;
      }

      const tex = new THREE.CanvasTexture(info.canvas);
      tex.flipY = true;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.NoColorSpace; // raw display sRGB bytes, zero GPU round-trip
      tex.needsUpdate = true;
      disposables.push(tex);

      const geo = new THREE.PlaneGeometry(cardW, cardH);
      disposables.push(geo);

      const tintCol = toColor(THREE, cfg.tint, 0xffffff);
      const tintStrength = Number(cfg.tintStrength != null ? cfg.tintStrength : 0.0);
      const brightness = Number(cfg.brightness != null ? cfg.brightness : 1.0);

      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: tex },
          uSceneDepth: { value: depthTexture },
          uResolution: { value: new THREE.Vector2(W, H) },
          uDepthBias: { value: cfg.depthBias != null ? Number(cfg.depthBias) : depthBias },
          uTint: { value: new THREE.Vector3(tintCol.r, tintCol.g, tintCol.b) },
          uTintStrength: { value: tintStrength },
          uBrightness: { value: brightness },
        },
        vertexShader: CARD_VERT,
        fragmentShader: CARD_FRAG,
        side: THREE.DoubleSide,
        transparent: true,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthTest: true,
        depthWrite: false,
      });
      disposables.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = cfg.name || `card3d_${cards.length}`;
      mesh.frustumCulled = false;

      const pos = toVec3(THREE, cfg.position, [0, 0, 0]);
      const rot = toVec3(THREE, cfg.rotation, [0, 0, 0]);
      const sink = Number(cfg.sink != null ? cfg.sink : 0.03);
      const anchor = cfg.anchor || 'bottom';
      const surfaceY = Number(cfg.surfaceY != null ? cfg.surfaceY : pos.y);

      mesh.rotation.set(rot.x, rot.y, rot.z);
      if (anchor === 'center') {
        mesh.position.copy(pos);
      } else {
        mesh.position.set(pos.x, (surfaceY - sink) + cardH * 0.5, pos.z);
      }
      mesh.updateMatrixWorld(true);
      cardScene.add(mesh);

      // Build optional contact shadow mesh(es) in the 3D scene (tone-mapped with the room)
      const shadowMeshes = [];
      const csOpt = cfg.contactShadow;
      if (csOpt) {
        const cs = (typeof csOpt === 'object') ? csOpt : {};
        const mode = cs.mode || 'decal';
        const targetScene = cs.scene || cfg.scene || null;
        const reach = Number(cs.reach != null ? cs.reach : Math.max(0.18, cardW * 0.28));

        if (mode === 'decal' || mode === 'both') {
          const sTex = buildContactShadowTexture(THREE, info.rgba, info.width, info.height, cardH, {
            sink,
            band: cs.band,
            strength: cs.strength,
            color: cs.color,
          });
          disposables.push(sTex);
          const sGeo = new THREE.PlaneGeometry(cardW, reach);
          sGeo.rotateX(-Math.PI / 2);
          disposables.push(sGeo);
          const sMat = new THREE.MeshLambertMaterial({
            map: sTex,
            transparent: true,
            opacity: 1.0,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
          });
          disposables.push(sMat);
          const sMesh = new THREE.Mesh(sGeo, sMat);
          sMesh.name = mesh.name + '_contact_shadow';
          const fwd = new THREE.Vector3(0, 0, 1).applyEuler(mesh.rotation);
          fwd.y = 0;
          if (fwd.lengthSq() > 1e-6) fwd.normalize();
          else fwd.set(0, 0, 1);
          sMesh.position.set(
            pos.x + fwd.x * (reach * 0.28),
            surfaceY + (cs.lift != null ? Number(cs.lift) : 0.0015),
            pos.z + fwd.z * (reach * 0.28)
          );
          sMesh.rotation.y = Math.atan2(fwd.x, fwd.z);
          sMesh.receiveShadow = false;
          sMesh.castShadow = false;
          sMesh.userData.__card3dSkip = true;
          shadowMeshes.push(sMesh);
          if (targetScene) targetScene.add(sMesh);
        }

        if (mode === 'shadowMaterial' || mode === 'both') {
          const recvGeo = new THREE.PlaneGeometry(cardW * 2.4, Math.max(reach * 4.0, cardH * 1.4));
          recvGeo.rotateX(-Math.PI / 2);
          disposables.push(recvGeo);
          const recvMat = new THREE.ShadowMaterial({
            opacity: Number(cs.shadowOpacity != null ? cs.shadowOpacity : 0.45),
            depthWrite: false,
          });
          disposables.push(recvMat);
          const recvMesh = new THREE.Mesh(recvGeo, recvMat);
          recvMesh.position.set(pos.x, surfaceY + 0.002, pos.z);
          recvMesh.receiveShadow = true;
          recvMesh.userData.__card3dSkip = true;
          shadowMeshes.push(recvMesh);
          if (targetScene) targetScene.add(recvMesh);

          const castMat = new THREE.MeshBasicMaterial({
            map: tex,
            alphaTest: 0.5,
            side: THREE.DoubleSide,
            colorWrite: false,
            depthWrite: false,
          });
          disposables.push(castMat);
          const castMesh = new THREE.Mesh(geo, castMat);
          castMesh.position.copy(mesh.position);
          castMesh.rotation.copy(mesh.rotation);
          castMesh.castShadow = true;
          castMesh.userData.__card3dSkip = true;
          shadowMeshes.push(castMesh);
          if (targetScene) targetScene.add(castMesh);
        }
      }

      const handle = {
        mesh,
        material: mat,
        texture: tex,
        width: cardW,
        height: cardH,
        sink,
        surfaceY,
        trimmedBounds: info.bounds,
        shadowMeshes,
        attachShadows(targetScene) {
          for (const sm of shadowMeshes) {
            if (sm.parent !== targetScene) targetScene.add(sm);
          }
          return handle;
        },
        setTint(colorVal, strengthVal) {
          if (colorVal != null) {
            const c = toColor(THREE, colorVal, 0xffffff);
            mat.uniforms.uTint.value.set(c.r, c.g, c.b);
          }
          if (strengthVal != null) mat.uniforms.uTintStrength.value = Number(strengthVal);
          return handle;
        },
        setBrightness(v) {
          mat.uniforms.uBrightness.value = Number(v);
          return handle;
        },
      };
      cards.push(handle);
      return handle;
    }

    function addCard(cfg) {
      if (cfg.image) {
        return buildCardFromImage(cfg.image, cfg);
      }
      if (cfg.imageUrl) {
        const release = (root.T3 && typeof root.T3.hold === 'function') ? root.T3.hold('card3d') : null;
        const placeholder = { ready: null, handle: null };
        placeholder.ready = new Promise((resolve, reject) => {
          const im = new Image();
          im.crossOrigin = 'anonymous';
          im.onload = () => {
            try {
              placeholder.handle = buildCardFromImage(im, cfg);
              resolve(placeholder.handle);
            } catch (e) {
              reject(e);
            } finally {
              if (typeof release === 'function') release();
            }
          };
          im.onerror = () => {
            if (typeof release === 'function') release();
            reject(new Error('card3d: failed to load ' + cfg.imageUrl));
          };
          im.src = cfg.imageUrl;
        });
        return placeholder;
      }
      throw new Error('card3d.addCard: image or imageUrl required');
    }

    function accumulateSubframe(scene, camera, subframeIndex, totalSubframes, subOpts) {
      const so = subOpts || {};
      const N = Math.max(1, parseInt(totalSubframes == null ? 1 : totalSubframes, 10));
      const s = parseInt(subframeIndex == null ? 0 : subframeIndex, 10);
      lastSubframes = N;

      // Save renderer & scene state
      const prevTarget = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      const prevShadows = renderer.shadowMap.enabled;
      const prevTone = renderer.toneMapping;
      const prevBg = scene.background;
      renderer.getClearColor(savedClearCol);
      const prevClearAlpha = renderer.getClearAlpha();

      renderer.autoClear = false;
      renderer.shadowMap.enabled = false;
      renderer.toneMapping = THREE.NoToneMapping;

      // Clear BOTH ping-pong buffers explicitly on subframe 0 -> strict render-order independence
      if (s === 0) {
        usedHoldout = false;
        renderer.setClearColor(0x000000, 0.0);
        renderer.setRenderTarget(cardAccRead);
        renderer.clear(true, false, false);
        renderer.setRenderTarget(cardAccWrite);
        renderer.clear(true, false, false);
        renderer.setRenderTarget(fgAccRead);
        renderer.clear(true, false, false);
        renderer.setRenderTarget(fgAccWrite);
        renderer.clear(true, false, false);
      }

      // 1) Capture exact opaque scene depth for the current jittered/DOF/motion-blurred camera
      const hidden = [];
      scene.traverse((obj) => {
        if (obj.visible && obj.userData && obj.userData.__card3dSkip) {
          obj.visible = false;
          hidden.push(obj);
        }
      });
      scene.background = null;
      renderer.setRenderTarget(depthRT);
      renderer.setClearColor(0x000000, 0.0);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
      scene.background = prevBg;
      for (const obj of hidden) obj.visible = true;

      // 2) Render card(s) in pure display sRGB space, depth-tested against depthRT
      renderer.setRenderTarget(cardSampleRT);
      renderer.setClearColor(0x000000, 0.0);
      renderer.clear(true, true, false);
      renderer.render(cardScene, camera);

      // 3) Accumulate premultiplied display-space card sample
      cardAccMat.uniforms.uPrev.value = cardAccRead.texture;
      cardAccMat.uniforms.uCurr.value = cardSampleRT.texture;
      renderer.setRenderTarget(cardAccWrite);
      renderer.render(cardAccScene, quadCam);
      const swC = cardAccRead; cardAccRead = cardAccWrite; cardAccWrite = swC;

      // 4) Optional exact foreground/background holdout accumulation using caller's linear HDR subframe RT
      const sceneRT = so.sceneRT || null;
      if (sceneRT) {
        usedHoldout = true;
        fgAccMat.uniforms.uPrev.value = fgAccRead.texture;
        fgAccMat.uniforms.uSceneHDR.value = sceneRT.texture || sceneRT;
        fgAccMat.uniforms.uCardSample.value = cardSampleRT.texture;
        renderer.setRenderTarget(fgAccWrite);
        renderer.render(fgAccScene, quadCam);
        const swF = fgAccRead; fgAccRead = fgAccWrite; fgAccWrite = swF;
      }

      // Restore caller renderer state verbatim
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(savedClearCol, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.enabled = prevShadows;
      renderer.toneMapping = prevTone;
    }

    function composite(compOpts) {
      const co = compOpts || {};
      const targetRT = co.targetRT !== undefined ? co.targetRT : null;
      const sceneDisplay = co.sceneDisplayRT
        ? (co.sceneDisplayRT.texture || co.sceneDisplayRT)
        : null;

      const prevTarget = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(targetRT);

      const invCount = 1.0 / Math.max(1, lastSubframes);
      if (usedHoldout) {
        syncCompToneDefines();
        compHoldMat.uniforms.uCardAccum.value = cardAccRead.texture;
        compHoldMat.uniforms.uFgAccum.value = fgAccRead.texture;
        compHoldMat.uniforms.uSceneDisplay.value = sceneDisplay;
        compHoldMat.uniforms.uHasSceneDisplay.value = sceneDisplay ? 1.0 : 0.0;
        compHoldMat.uniforms.uInvCount.value = invCount;
        compHoldMat.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
        renderer.render(compHoldScene, quadCam);
      } else {
        compSimpleMat.uniforms.uCardAccum.value = cardAccRead.texture;
        compSimpleMat.uniforms.uSceneDisplay.value = sceneDisplay;
        compSimpleMat.uniforms.uHasSceneDisplay.value = sceneDisplay ? 1.0 : 0.0;
        compSimpleMat.uniforms.uInvCount.value = invCount;
        compSimpleMat.transparent = !sceneDisplay;
        compSimpleMat.blending = sceneDisplay ? THREE.NoBlending : THREE.CustomBlending;
        renderer.render(compSimpleScene, quadCam);
      }

      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
    }

    function dispose() {
      for (const c of cards) {
        for (const sm of c.shadowMeshes) {
          if (sm.parent) sm.parent.remove(sm);
        }
      }
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
      cards.length = 0;
    }

    return {
      addCard,
      accumulateSubframe,
      composite,
      dispose,
      cards,
      cardScene,
      depthRT,
      cardAccumRT: () => cardAccRead,
    };
  }

  const T3 = (root.T3 = root.T3 || {});
  T3.three = T3.three || {};
  T3.three.card3d = {
    create,
  };
})(typeof window !== 'undefined' ? window : globalThis);
