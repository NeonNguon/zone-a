// ================================================================
// map-motes — a faint sparkle in the map room's air: a few hundred tiny,
// soft points of light drifting slowly up and sideways, each twinkling on
// its own slow rhythm, like dust in a cathedral's light.
//
// ONE DRAW CALL, NO PER-MOTE CPU WORK. A single THREE.Points with a small
// ShaderMaterial; the drift, the twinkle and the wrapping all happen in the
// vertex shader from a time uniform. The CPU sets a few uniforms a frame.
//
// THE AIR TRAVELS WITH YOU. The motes fill a box `radius` metres out on every
// side of the camera (and `height` metres up from the floor) and wrap inside
// it, so wherever you walk on the map the air around you is full — without
// scattering thousands over the whole floor. They fade out towards the box's
// sides, the floor and the top, so nothing pops in or out as they wrap.
//
// NORMAL BLENDING, NOT ADDITIVE: the map floor is near-white (#f6f6f6), where
// additive white would vanish. A pale gold, alpha-blended, reads faintly over
// the floor and glows against the dark above.
//
// THE GATE is the map room's visibility (the same as map-room-audio): the
// motes fade in on arrival and out on leaving, and are not drawn at all
// outside the room. Sits on #zone-b-map.
//
// TUNABLES (index.html, on #zone-b-map), all live:
//   enabled  false = no motes at all (the off switch)
//   count    how many (rebuilds)        size     mote diameter, metres
//   opacity  how strong at most         color    their colour (one colour)
//   colors   "spheres" = each mote one of the map spheres' colours
//            (map-board's PALETTE); or a comma list of colours; "" = `color`
//   pastel   0 = the colours as they are .. 1 = white (softens a palette)
//   speed    upward drift, metres/s     twinkle  0 steady .. 1 fades fully
//   radius   metres around you          height   metres of air above the floor
//   fade     seconds to fade in / out
//   catchLight  how much brighter a mote gets inside a light shaft (0 = off;
//            the shafts are published by js/map-shafts.js as window.MapLight)
// ================================================================
AFRAME.registerComponent("map-motes", {
  schema: {
    enabled: { type: "boolean", default: true },
    count: { type: "int", default: 600 },
    size: { type: "number", default: 0.02 },
    opacity: { type: "number", default: 0.55 },
    color: { type: "color", default: "#ffe2a8" },
    colors: { type: "string", default: "" },
    pastel: { type: "number", default: 0.3 },
    speed: { type: "number", default: 0.05 },
    twinkle: { type: "number", default: 0.7 },
    radius: { type: "number", default: 10 },
    height: { type: "number", default: 6 },
    fade: { type: "number", default: 2.0 },
    catchLight: { type: "number", default: 2.0 },
  },

  init: function () {
    this.points = null;
    this.fadeNow = 0; // 0..1, eased towards 1 in the room, 0 outside
    this._cam = new THREE.Vector3();
    this._size = new THREE.Vector2();
  },

  update: function (oldData) {
    const rebuilt = !this.points || this.data.count !== oldData.count;
    if (rebuilt) this.build();
    const u = this.points.material.uniforms;
    const d = this.data;
    u.uSize.value = d.size;
    u.uOpacity.value = d.opacity;
    u.uColor.value.set(d.color);
    u.uSpeed.value = d.speed;
    u.uTwinkle.value = d.twinkle;
    u.uBox.value.set(d.radius * 2, d.height, d.radius * 2);
    if (rebuilt || d.color !== oldData.color || d.colors !== oldData.colors || d.pastel !== oldData.pastel) {
      this.fillColors();
    }
  },

  // The palette the motes draw from: the spheres' own colours, a list, or
  // the one `color`.
  palette: function () {
    const d = this.data;
    let list = [];
    if (d.colors === "spheres") {
      const C = AFRAME.components["map-board"];
      list = (C && C.Component && C.Component.prototype.PALETTE) || [];
    } else if (d.colors) {
      list = d.colors.split(",").map((c) => c.trim()).filter(Boolean);
    }
    if (!list.length) list = [d.color];
    const white = new THREE.Color(1, 1, 1);
    return list.map((c) => new THREE.Color(c).lerp(white, Math.min(1, Math.max(0, d.pastel))));
  },

  // One colour per mote, at random from the palette; fixed until retuned.
  fillColors: function () {
    if (!this.points) return;
    const attr = this.points.geometry.getAttribute("aColor");
    const pal = this.palette();
    for (let i = 0; i < attr.count; i++) {
      const c = pal[Math.floor(Math.random() * pal.length)];
      attr.setXYZ(i, c.r, c.g, c.b);
    }
    attr.needsUpdate = true;
  },

  build: function () {
    this.dispose();
    const n = Math.max(0, this.data.count);
    const pos = new Float32Array(n * 3);
    const phase = new Float32Array(n);
    const scale = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Seeds spread over a 1000 m cube: the shader wraps them into the box.
      pos[i * 3] = Math.random() * 1000;
      pos[i * 3 + 1] = Math.random() * 1000;
      pos[i * 3 + 2] = Math.random() * 1000;
      phase[i] = Math.random() * Math.PI * 2;
      scale[i] = 0.6 + Math.random() * 0.8;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    geo.setAttribute("aScale", new THREE.BufferAttribute(scale, 1));
    geo.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(n * 3), 3));

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uFloor: { value: 0 },
        uBox: { value: new THREE.Vector3(20, 6, 20) },
        uSize: { value: 0.02 },
        uScale: { value: 700 },
        uOpacity: { value: 0.55 },
        uColor: { value: new THREE.Color("#ffe2a8") },
        uSpeed: { value: 0.05 },
        uTwinkle: { value: 0.7 },
        uFade: { value: 0 },
        // The light shafts (window.MapLight), world space; up to 8.
        uBeamCount: { value: 0 },
        uBeamBase: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
        uBeamAxis: { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, 1, 0)) },
        uR0: { value: 1 },
        uR1: { value: 1 },
        uBH: { value: 1 },
        uBeamFade: { value: 0 },
        uCatch: { value: 2 },
        uBeamColor: { value: new THREE.Color(1, 1, 1) },
      },
      vertexShader: `
        attribute float aPhase;
        attribute float aScale;
        attribute vec3 aColor;
        varying vec3 vColor;
        uniform float uTime, uFloor, uSize, uScale, uOpacity, uSpeed, uTwinkle, uFade;
        uniform vec3 uCam, uBox;
        uniform float uBeamCount, uR0, uR1, uBH, uBeamFade, uCatch;
        uniform vec3 uBeamBase[8];
        uniform vec3 uBeamAxis[8];
        uniform vec3 uBeamColor;
        varying float vAlpha;
        void main() {
          float t = uTime;
          vec3 p = position;
          // Drift: up at its own pace, and a slow sideways wander.
          p.y += t * uSpeed * aScale;
          p.x += sin(t * 0.13 + aPhase * 3.1) * 0.6;
          p.z += cos(t * 0.11 + aPhase * 2.3) * 0.6;
          // Wrap into the box round the camera (x, z) and above the floor (y).
          vec3 r = p - vec3(uCam.x, 0.0, uCam.z);
          r.x = mod(r.x + uBox.x * 0.5, uBox.x) - uBox.x * 0.5;
          r.z = mod(r.z + uBox.z * 0.5, uBox.z) - uBox.z * 0.5;
          r.y = mod(r.y, uBox.y);
          vec3 w = vec3(uCam.x + r.x, uFloor + r.y, uCam.z + r.z);
          vec4 mv = viewMatrix * vec4(w, 1.0);
          gl_Position = projectionMatrix * mv;
          // Twinkle: a slow fade on its own rhythm; never a blink.
          float tw = 1.0 - uTwinkle * 0.5 * (1.0 + sin(t * (0.5 + 0.6 * aScale) + aPhase));
          // Fade towards the box's sides, the floor and the top: no popping.
          float e = max(abs(r.x), abs(r.z)) / (uBox.x * 0.5);
          float edge = (1.0 - smoothstep(0.65, 1.0, e))
                     * smoothstep(0.0, 0.8, r.y)
                     * (1.0 - smoothstep(uBox.y - 1.5, uBox.y, r.y));
          vAlpha = uOpacity * uFade * tw * edge;
          vColor = aColor;
          // CATCHING THE LIGHT: inside a shaft (its cone at this height,
          // softly towards the edge) a mote brightens and warms.
          float light = 0.0;
          for (int i = 0; i < 8; i++) {
            if (float(i) >= uBeamCount) break;
            vec3 dd = w - uBeamBase[i];
            float s = dot(dd, uBeamAxis[i]);
            if (s < 0.0 || s > uBH) continue;
            float rad = mix(uR0, uR1, s / uBH);
            float perp = length(dd - s * uBeamAxis[i]);
            light += 1.0 - smoothstep(0.35 * rad, rad, perp);
          }
          light = min(1.0, light) * uBeamFade;
          vAlpha *= 1.0 + uCatch * light;
          vColor = mix(aColor, uBeamColor, 0.5 * light);
          gl_PointSize = clamp(uSize * aScale * uScale / max(0.1, -mv.z), 1.0, 32.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          // A soft round glow: bright core, no hard edge.
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = 1.0 - smoothstep(0.0, 1.0, d);
          a *= a;
          if (a * vAlpha < 0.003) discard;
          gl_FragColor = vec4(vColor, min(1.0, a * vAlpha));
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false; // the shader moves them; bounds are meaningless
    this.points.renderOrder = 2;
    this.points.visible = false;
    // World space (the scene root): the wrap is around the camera's world spot.
    this.el.sceneEl.object3D.add(this.points);
  },

  // Visible only if the root AND every ancestor is.
  inRoom: function () {
    for (let o = this.el.object3D; o; o = o.parent) if (!o.visible) return false;
    return true;
  },

  tick: function (t, dt) {
    if (!this.points) return;
    const d = this.data;
    const want = d.enabled && this.inRoom() ? 1 : 0;
    const step = (dt || 16) / 1000 / Math.max(0.05, d.fade);
    this.fadeNow = want ? Math.min(1, this.fadeNow + step) : Math.max(0, this.fadeNow - step);
    this.points.visible = this.fadeNow > 0;
    if (!this.points.visible) return;

    const u = this.points.material.uniforms;
    u.uFade.value = this.fadeNow;
    // The shafts, as js/map-shafts.js published them this frame.
    const M = window.MapLight;
    if (M && M.count > 0 && this.data.catchLight > 0) {
      u.uBeamCount.value = M.count;
      for (let i = 0; i < M.count; i++) {
        u.uBeamBase.value[i].copy(M.base[i]);
        u.uBeamAxis.value[i].copy(M.axis[i]);
      }
      u.uR0.value = M.r0;
      u.uR1.value = M.r1;
      u.uBH.value = M.h;
      u.uBeamFade.value = M.fade;
      u.uBeamColor.value.copy(M.color);
      u.uCatch.value = this.data.catchLight;
    } else {
      u.uBeamCount.value = 0;
    }
    u.uTime.value = (t / 1000) % 3600; // an hour's wrap keeps sin() precise
    const scene = this.el.sceneEl;
    const cam = scene.camera;
    if (cam) cam.getWorldPosition(u.uCam.value);
    // The floor: the map room's own height in the world.
    u.uFloor.value = this.el.object3D.getWorldPosition(this._cam).y;
    // Pixels per metre at 1 m: from the projection in the browser; a fixed
    // Quest-like figure in VR, where each eye has its own camera.
    const r = scene.renderer;
    if (r && r.xr && r.xr.isPresenting) {
      u.uScale.value = 760;
    } else if (r && cam && cam.fov) {
      r.getDrawingBufferSize(this._size);
      u.uScale.value = (this._size.y * 0.5) / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    }
  },

  dispose: function () {
    if (!this.points) return;
    if (this.points.parent) this.points.parent.remove(this.points);
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.points = null;
  },

  remove: function () {
    this.dispose();
  },
});
