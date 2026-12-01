// ================================================================
// comfort-vignette — VR ONLY. While the visitor moves artificially with the
// sticks, the outer part of the view darkens to a soft tunnel; it opens
// again when they stop. Fewer moving edges in the periphery means less
// motion sickness for people new to VR. On #camera.
//
// WHEN: left-stick walking, and right-stick turning in SMOOTH mode only.
//   Walking  walk-feel's own count of metres walked (js/walk-feel.js,
//            `total`): in VR it is stick locomotion only, with teleports,
//            tour fades, sitting down / standing up, real walking and
//            entering / leaving VR already left out. Its rate is the speed;
//            full strength at walkSpeed (2 m/s, smooth-locomotion's speed).
//   Turning  stick-turn's own record of how far SMOOTH turning rotated the
//            rig (`smoothDeg`, js/components.js); snap turns never count.
//            Full strength at stick-turn's smoothSpeed.
//   Both at once: the larger. The ring eases in over fadeIn and out over
//   fadeOut; the clear centre narrows from the edge of view to `inner` as it
//   comes in, so it closes like a tunnel rather than popping.
//
// HOW IT IS DRAWN: an inside-out sphere (5 m) round the head, a child of
// #camera, black, unlit, fog off, depth test and depth write off. Its
// shader darkens each pixel by the ANGLE between that pixel's direction
// FROM THE EYE BEING DRAWN (three's per-eye `cameraPosition`) and that
// eye's forward axis (set in onBeforeRender, which three calls once per eye
// with that eye's camera). So the clear opening is centred on the forward
// gaze in each eye separately, however asymmetric the eyes' projections
// are, and wherever the sphere's centre happens to be. (An NDC quad with a
// radial mask would centre the hole on each eye's IMAGE instead, which is
// off to one side in each eye.)
//
// THE EDGE: a smootherstep S-curve over `softness`, dithered by about one
// 8-bit step of fine per-pixel noise, so the soft edge neither bands nor
// shimmers.
//
// LAYERING: renderOrder 900, in the transparent pass: over the scene, under
// FocusStage's dim and content (1000+), the tour's VR prompt (10001+), the
// fade (10000) and the teleport glitch (9999). The film and the lottery
// screen are compositor layers in the headset and show through it: known,
// accepted.
//
// COST: nothing at all outside vr-mode (the mesh is not even built until the
// first enter-vr, and the tick takes itself off the scene's list). In VR,
// fully open: the mesh is invisible and the tick only reads the two signals.
//
// TUNABLES (setAttribute on #camera, live):
//   enabled   true   (and see window.ComfortVignette below)
//   strength  0.85   how dark the ring gets at full movement (0..1)
//   inner     32     degrees: half-angle of the clear centre at full movement
//   softness  14     degrees: the soft edge from clear to full dark
//   fadeIn    150    ms
//   fadeOut   300    ms
//   walkSpeed 2      m/s of stick walking that counts as full movement
//
// window.ComfortVignette = { isEnabled(), setEnabled(on), toggle() }: the
// visitor's own on/off, remembered on the device (localStorage, guarded:
// no storage = on), read on load. Off while moving opens the view smoothly.
// ================================================================
(function () {
  const KEY = "zone-a:comfort-vignette";
  let on = true;
  try {
    if (localStorage.getItem(KEY) === "off") on = false;
  } catch (e) {}

  window.ComfortVignette = {
    isEnabled: function () {
      return on;
    },
    setEnabled: function (v) {
      on = !!v;
      try {
        localStorage.setItem(KEY, on ? "on" : "off");
      } catch (e) {}
      return on;
    },
    toggle: function () {
      return this.setEnabled(!on);
    },
  };
})();

AFRAME.registerComponent("comfort-vignette", {
  schema: {
    enabled: { type: "boolean", default: true },
    strength: { type: "number", default: 0.85 },
    inner: { type: "number", default: 32 },
    softness: { type: "number", default: 14 },
    fadeIn: { type: "number", default: 150 },
    fadeOut: { type: "number", default: 300 },
    walkSpeed: { type: "number", default: 2 },
  },

  // The clear centre's half-angle when the ring has only just begun to
  // close: past the edge of the headset's view, so it slides in from there.
  OPEN_EDGE: 62,

  init: function () {
    this.mesh = null;
    this.amount = 0; // 0 open .. 1 full movement, eased
    this.lastTotal = null;
    this.walkFeel = null;
    this.turner = null;
    this.ticking = true; // A-Frame registers the tick at play()

    this.onEnterVR = () => {
      this.lastTotal = null; // a new baseline, not a step
      this.consumeTurn();
      if (!this.ticking) {
        this.el.sceneEl.addBehavior(this);
        this.ticking = true;
      }
    };
    this.onExitVR = () => this.close();
    this.el.sceneEl.addEventListener("enter-vr", this.onEnterVR);
    this.el.sceneEl.addEventListener("exit-vr", this.onExitVR);
  },

  remove: function () {
    this.el.sceneEl.removeEventListener("enter-vr", this.onEnterVR);
    this.el.sceneEl.removeEventListener("exit-vr", this.onExitVR);
    this.close();
    if (this.mesh) {
      this.el.removeObject3D("comfortVignette");
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
      this.mesh = null;
    }
  },

  // Straight back to open and off the tick list (leaving VR).
  close: function () {
    this.amount = 0;
    this.lastTotal = null;
    if (this.mesh) this.mesh.visible = false;
    this.el.sceneEl.removeBehavior(this);
    this.ticking = false;
  },

  build: function () {
    const uniforms = {
      uAlpha: { value: 0 },
      uInner: { value: this.data.inner },
      uSoft: { value: this.data.softness },
      uForward: { value: new THREE.Vector3(0, 0, -1) },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: uniforms,
      vertexShader: [
        "varying vec3 vWorld;",
        "void main() {",
        "  vec4 w = modelMatrix * vec4(position, 1.0);",
        "  vWorld = w.xyz;",
        "  gl_Position = projectionMatrix * viewMatrix * w;",
        "}",
      ].join("\n"),
      fragmentShader: [
        "uniform float uAlpha;",
        "uniform float uInner;",
        "uniform float uSoft;",
        "uniform vec3 uForward;",
        "varying vec3 vWorld;",
        "void main() {",
        // From THIS eye (three sets cameraPosition per eye) to the pixel.
        "  vec3 dir = normalize(vWorld - cameraPosition);",
        "  float ang = degrees(acos(clamp(dot(dir, uForward), -1.0, 1.0)));",
        // A gentle S-curve (smootherstep): no hard knee at either end of the
        // edge for the headset's reprojection to make shimmer.
        "  float t = clamp((ang - uInner) / uSoft, 0.0, 1.0);",
        "  float a = uAlpha * t * t * t * (t * (t * 6.0 - 15.0) + 10.0);",
        // DITHER: a gradient this smooth shows as stepped bands in 8 bits,
        // and the bands seem to crawl as the scene moves behind them. About
        // one step of fine per-pixel noise (interleaved gradient noise)
        // breaks them up; it never brightens the clear centre (a > 0 only).
        "  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));",
        "  a = clamp(a + (n - 0.5) * (1.5 / 255.0) * step(0.0005, a), 0.0, 1.0);",
        "  gl_FragColor = vec4(0.0, 0.0, 0.0, a);",
        "}",
      ].join("\n"),
      transparent: true,
      depthTest: false,
      depthWrite: false,
      fog: false,
      side: THREE.BackSide,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(5, 48, 24), material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 900;
    mesh.visible = false;
    // Per eye: that eye's forward axis, just before it is drawn.
    const fwd = uniforms.uForward.value;
    mesh.onBeforeRender = function (renderer, scene, camera) {
      const m = camera.matrixWorld.elements;
      fwd.set(-m[8], -m[9], -m[10]).normalize();
    };
    this.mesh = mesh;
    this.el.setObject3D("comfortVignette", mesh);
  },

  // stick-turn's smooth-turn degrees since last frame, consumed.
  consumeTurn: function () {
    if (!this.turner) {
      const el = document.querySelector("[stick-turn]");
      this.turner = (el && el.components["stick-turn"]) || null;
    }
    const t = this.turner;
    if (!t) return 0;
    const deg = t.smoothDeg || 0;
    t.smoothDeg = 0;
    return deg;
  },

  tick: function (time, dt) {
    const scene = this.el.sceneEl;
    if (!scene.is("vr-mode")) {
      // Outside VR nothing runs: off the tick list until enter-vr.
      this.close();
      return;
    }
    dt = Math.min(Math.max(dt || 16, 1), 100);

    // ---- the movement ----
    if (!this.walkFeel) {
      const rig = document.getElementById("rig");
      this.walkFeel = (rig && rig.components["walk-feel"]) || null;
    }
    const total = this.walkFeel ? this.walkFeel.total : 0;
    const walked = this.lastTotal === null ? 0 : Math.max(0, total - this.lastTotal);
    this.lastTotal = total;
    const speed = walked / (dt / 1000);
    const turnRate = this.consumeTurn() / (dt / 1000);
    const turnFull = (this.turner && this.turner.data.smoothSpeed) || 90;
    const d = this.data;
    const enabled = d.enabled && window.ComfortVignette.isEnabled();
    const target = enabled
      ? Math.min(1, Math.max(speed / Math.max(0.1, d.walkSpeed), turnRate / Math.max(1, turnFull)))
      : 0;

    // ---- ease ----
    if (target > this.amount) {
      this.amount = Math.min(target, this.amount + dt / Math.max(1, d.fadeIn));
    } else if (target < this.amount) {
      this.amount = Math.max(target, this.amount - dt / Math.max(1, d.fadeOut));
    }
    if (this.amount <= 0) {
      if (this.mesh) this.mesh.visible = false; // open: no draw at all
      return;
    }

    // ---- draw ----
    if (!this.mesh) this.build();
    const u = this.mesh.material.uniforms;
    const k = this.amount * this.amount * (3 - 2 * this.amount); // smooth
    // The clear centre closes from past the edge of view to `inner`.
    u.uInner.value = d.inner + (this.OPEN_EDGE - d.inner) * (1 - k);
    u.uSoft.value = Math.max(0.1, d.softness);
    u.uAlpha.value = Math.min(1, Math.max(0, d.strength)) * k;
    this.mesh.visible = true;
  },
});
