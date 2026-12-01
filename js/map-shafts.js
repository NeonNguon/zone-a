// ================================================================
// map-shafts — wide, faint beams of light slanting down onto the map room's
// floor, as if through high cathedral windows, and the light they shed.
//
// Each shaft is an open cone (narrow up at the "window", wide at the floor).
// What keeps them from looking like plastic cones is all in the shader:
//   - SOFT SIDES: a beam is strongest where you look straight through it and
//     fades to nothing at its silhouette (the facing ratio of the surface).
//   - NO ENDS: it fades out towards the window at the top and just above the
//     floor, so it neither starts nor stops anywhere visible.
//   - SLOW SHIMMER: faint bands drift down through it, like dust in light.
// A soft pool of the same light on the floor where each lands.
//
// THE LIGHT LIFTS, IT NEVER BLOWS OUT. While the shafts are on, the map is
// dimmed (`roomDim`: its tiles' colour scaled down — the floor is unlit, so
// this is the room's "ambient"). A pool MULTIPLIES the floor back up
// (blend: dst x (1 + lift)), so the map's lines keep their contrast in the
// light, and at `pool` 1 its centre lifts the map exactly back to its
// undimmed brightness and no further. The beams are SCREEN-blended
// (src + dst x (1 - src)): they glow against the dark but can never push the
// floor past white, and brighten it less the brighter it already is.
//
// THE SPHERES AND THE AIR CATCH IT. Nothing here is a real light (five
// spotlights and lit materials would cost the Quest dearly). Instead, every
// frame, each sphere is tested against every beam — inside the cone at its
// own height, softly towards the edge — and its colour set to the room's dim
// plus the light it catches: dim in the shadows, full and a touch warm in a
// beam. The motes (js/map-motes.js) do the same test in their shader, from
// the beams published here as window.MapLight (world space).
//
// THEY MOVE. Each beam wanders slowly over the map on its own path (`wander`
// metres each way, ~`wanderPeriod` s a cycle) and sways: its lean (`tilt` ±
// `tiltSway`) and the direction it leans (`azimuth` + its own offset within
// `azimuthSpread`, ± `azimuthSway`) drift on their own slow rhythms (~
// `swayPeriod` s), all out of step. Kept `margin` metres inside the board.
// Their starting scatter is repeatable (`seed`). Sits on #zone-b-map-board,
// the map's own frame, and lays out again whenever the board rebuilds.
//
// THE GATE is the map room's visibility (as map-room-audio and map-motes):
// fade in on arrival, out on leaving, nothing drawn outside. Switched off or
// removed, the map and the spheres are back at full brightness.
//
// TUNABLES (index.html, on #zone-b-map-board), all live:
//   enabled    false = no shafts, no dimming (the off switch)
//   count      how many (up to 8)       seed     another scatter
//   intensity  the beams in the air     color    the light's colour
//   pool       how far a pool lifts the dimmed map back up: 1 = exactly to
//              its undimmed brightness (never brighter), 0 = no pools
//   roomDim    the map's brightness while the shafts are on (1 = none)
//   sphereLight  how much a lit sphere brightens (0 = spheres ignore beams)
//   tilt / tiltSway        degrees from vertical, and its swing
//   azimuth / azimuthSpread / azimuthSway   lean direction, per-beam spread, swing
//   swayPeriod  seconds, roughly, per swing
//   wander / wanderPeriod  metres each way / seconds per drift cycle
//   height     metres up to the window  topRadius / bottomRadius  metres
//   shimmer    0 still .. 1 strong      margin   metres inside the board
//   fade       seconds to fade in / out
// ================================================================
AFRAME.registerComponent("map-shafts", {
  schema: {
    enabled: { type: "boolean", default: true },
    count: { type: "int", default: 5 },
    seed: { type: "int", default: 7 },
    intensity: { type: "number", default: 0.12 },
    color: { type: "color", default: "#fff3d6" },
    pool: { type: "number", default: 0.9 },
    roomDim: { type: "number", default: 0.55 },
    sphereLight: { type: "number", default: 1.0 },
    tilt: { type: "number", default: 18 },
    tiltSway: { type: "number", default: 10 },
    azimuth: { type: "number", default: 35 },
    azimuthSpread: { type: "number", default: 20 },
    azimuthSway: { type: "number", default: 25 },
    swayPeriod: { type: "number", default: 60 },
    wander: { type: "number", default: 4 },
    wanderPeriod: { type: "number", default: 80 },
    height: { type: "number", default: 14 },
    topRadius: { type: "number", default: 0.8 },
    bottomRadius: { type: "number", default: 2.6 },
    shimmer: { type: "number", default: 0.3 },
    margin: { type: "number", default: 2 },
    fade: { type: "number", default: 2.0 },
  },

  MAX: 8, // beams the motes' shader can test against

  init: function () {
    this.group = null;
    this.beams = [];
    this.fadeNow = 0;
    this.dimNow = undefined;
    this.time = { value: 0 };
    this.fadeU = { value: 0 };
    this._up = new THREE.Vector3(0, 1, 0);
    this._v = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this.onBuilt = () => this.layout();
    this.el.addEventListener("zonebmapbuilt", this.onBuilt);
  },

  update: function () {
    this.layout();
  },

  // A small seeded random, so the same seed gives the same scatter.
  rng: function (seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return function () {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return ((s >>> 0) % 100000) / 100000;
    };
  },

  layout: function () {
    this.dispose();
    const board = this.el.components["map-board"];
    if (!board || !board.width || !board.depth) return; // zonebmapbuilt will call again
    const d = this.data;
    const W = board.width;
    const D = board.depth;
    const cz = -(board.data.gapBehindWall + D / 2);
    const y0 = board.data.yLift;

    this.color = new THREE.Color(d.color);
    const common = {
      uTime: this.time,
      uFade: this.fadeU,
      uColor: { value: this.color },
      uIntensity: { value: d.intensity },
      uShimmer: { value: d.shimmer },
    };

    // ONE geometry and ONE material for every beam; another pair for the pools.
    const geo = new THREE.CylinderGeometry(d.topRadius, d.bottomRadius, d.height, 32, 24, true);
    geo.translate(0, d.height / 2, 0); // base at the origin, up to the window
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, common, { uHeight: { value: d.height } }),
      vertexShader: `
        uniform float uHeight;
        varying float vY;
        varying float vFacing;
        varying float vAngle;
        void main() {
          vY = position.y / uHeight; // 0 at the floor .. 1 at the window
          vAngle = atan(position.z, position.x);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * normal);
          vFacing = abs(dot(n, normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uTime, uFade, uIntensity, uShimmer;
        uniform vec3 uColor;
        varying float vY;
        varying float vFacing;
        varying float vAngle;
        void main() {
          float sides = pow(vFacing, 2.0);
          float ends = smoothstep(0.0, 0.12, vY) * (1.0 - smoothstep(0.55, 1.0, vY));
          float bands = 0.5 + 0.5 * sin(vY * 9.0 + uTime * 0.35 + vAngle * 2.0)
                      * sin(vY * 4.0 - uTime * 0.2 + vAngle);
          float shimmer = 1.0 - uShimmer * bands;
          float a = uIntensity * uFade * sides * ends * shimmer;
          if (a < 0.002) discard;
          gl_FragColor = vec4(uColor * a, 1.0); // screen-blended: see header
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      // SCREEN: src + dst x (1 - src) — never past white.
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcColorFactor,
    });

    const poolGeo = new THREE.CircleGeometry(1, 48);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.ShaderMaterial({
      // The lift that brings roomDim back to 1, scaled by `pool`.
      uniforms: Object.assign({}, common, {
        uLift: { value: d.pool * (1 / Math.max(0.05, d.roomDim) - 1) },
      }),
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = position.xz; // the unit circle
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uFade, uLift;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          float r = length(vUv);
          float a = 1.0 - smoothstep(0.0, 1.0, r);
          a = a * a * uLift * uFade;
          if (a < 0.002) discard;
          // Multiplied onto the floor: dst x (1 + colour x a). The colour is
          // normalised to its brightest channel so white light lifts by
          // exactly a and a warm one tints without lifting further.
          vec3 c = uColor / max(uColor.r, max(uColor.g, uColor.b));
          gl_FragColor = vec4(c * a, 1.0);
        }
      `,
      transparent: true,
      depthWrite: false,
      // MULTIPLY-UP: src x dst + dst = dst x (1 + src).
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.OneFactor,
    });

    this.group = new THREE.Group();
    this.group.visible = false;
    const rand = this.rng(d.seed);
    const mx = Math.max(0, W / 2 - d.margin);
    const mz = Math.max(0, D / 2 - d.margin);
    this.bounds = { x0: -mx, x1: mx, z0: cz - mz, z1: cz + mz };
    this.beams = [];
    const n = Math.min(this.MAX, Math.max(0, d.count));
    for (let i = 0; i < n; i++) {
      // Its own start, and its own out-of-step rates and phases.
      const b = {
        x: (rand() * 2 - 1) * mx,
        z: cz + (rand() * 2 - 1) * mz,
        fx: 0.7 + rand() * 0.6, fz: 0.7 + rand() * 0.6,
        px: rand() * Math.PI * 2, pz: rand() * Math.PI * 2,
        ft: 0.7 + rand() * 0.6, pt: rand() * Math.PI * 2,
        fa: 0.7 + rand() * 0.6, pa: rand() * Math.PI * 2,
        azOff: (rand() * 2 - 1) * d.azimuthSpread,
        axis: new THREE.Vector3(0, 1, 0), // current, in the board's frame
      };
      b.beam = new THREE.Mesh(geo, mat);
      b.beam.position.set(b.x, y0, b.z);
      b.beam.renderOrder = 3;
      b.beam.frustumCulled = false;
      this.group.add(b.beam);
      if (d.pool > 0) {
        b.pool = new THREE.Mesh(poolGeo, poolMat);
        b.pool.position.set(b.x, y0 + 0.015, b.z); // above the map, under the cues
        b.pool.renderOrder = 1;
        this.group.add(b.pool);
      }
      this.beams.push(b);
    }
    this.geos = [geo, poolGeo];
    this.mats = [mat, poolMat];
    this.el.setObject3D("shafts", this.group);
    this.move(0);
  },

  // Each beam's place, lean and pool at `secs`.
  move: function (secs) {
    const d = this.data;
    const B = this.bounds;
    const ww = (2 * Math.PI) / Math.max(1, d.wanderPeriod);
    const ws = (2 * Math.PI) / Math.max(1, d.swayPeriod);
    const R = d.bottomRadius * 1.3;
    this.beams.forEach((b) => {
      const x = Math.min(B.x1, Math.max(B.x0, b.x + d.wander * Math.sin(secs * ww * b.fx + b.px)));
      const z = Math.min(B.z1, Math.max(B.z0, b.z + d.wander * Math.sin(secs * ww * b.fz + b.pz)));
      const tilt = THREE.MathUtils.degToRad(d.tilt + d.tiltSway * Math.sin(secs * ws * b.ft + b.pt));
      const az = THREE.MathUtils.degToRad(d.azimuth + b.azOff + d.azimuthSway * Math.sin(secs * ws * b.fa + b.pa));
      b.axis.set(Math.sin(tilt) * Math.sin(az), Math.cos(tilt), -Math.sin(tilt) * Math.cos(az));
      b.beam.position.x = x;
      b.beam.position.z = z;
      b.beam.quaternion.setFromUnitVectors(this._up, b.axis);
      if (b.pool) {
        b.pool.position.x = x;
        b.pool.position.z = z;
        // The floor patch of a leaning beam: an ellipse, long along the lean.
        b.pool.scale.set(R, 1, R / Math.max(0.3, Math.cos(tilt)));
        b.pool.rotation.y = -az;
      }
    });
  },

  // Inside the cone at P (board frame), softly towards its edge: 0..1 summed.
  lightAt: function (P) {
    const d = this.data;
    let L = 0;
    for (let i = 0; i < this.beams.length; i++) {
      const b = this.beams[i];
      const dx = P.x - b.beam.position.x;
      const dy = P.y - b.beam.position.y;
      const dz = P.z - b.beam.position.z;
      const s = dx * b.axis.x + dy * b.axis.y + dz * b.axis.z;
      if (s < 0 || s > d.height) continue;
      const r = d.bottomRadius + (d.topRadius - d.bottomRadius) * (s / d.height);
      const px = dx - s * b.axis.x;
      const py = dy - s * b.axis.y;
      const pz = dz - s * b.axis.z;
      const perp = Math.sqrt(px * px + py * py + pz * pz);
      L += 1 - THREE.MathUtils.smoothstep(perp, 0.35 * r, r);
    }
    return Math.min(1, L);
  },

  // Visible only if the entity AND every ancestor is.
  inRoom: function () {
    for (let o = this.el.object3D; o; o = o.parent) if (!o.visible) return false;
    return true;
  },

  tick: function (t, dt) {
    if (!this.group) return;
    const d = this.data;
    const want = d.enabled && this.inRoom() ? 1 : 0;
    const step = (dt || 16) / 1000 / Math.max(0.05, d.fade);
    this.fadeNow = want ? Math.min(1, this.fadeNow + step) : Math.max(0, this.fadeNow - step);
    this.group.visible = this.fadeNow > 0;
    const amb = 1 - (1 - d.roomDim) * this.fadeNow;
    this.setDim(amb);
    if (!this.group.visible) {
      this.lightSpheres(1, 0);
      this.publish(0);
      return;
    }
    this.fadeU.value = this.fadeNow;
    const secs = (t / 1000) % 3600;
    this.time.value = secs;
    this.move(secs);
    this.lightSpheres(amb, this.fadeNow);
    this.publish(this.fadeNow);
  },

  // THE SPHERES: the room's dim plus the light each catches, a touch warm.
  lightSpheres: function (amb, fade) {
    const board = this.el.components["map-board"];
    const g = board && board.sphereGroup;
    if (!g || !board.placements) return;
    const n = board.placements.length;
    const k = this.data.sphereLight;
    for (let i = 0; i < n; i++) {
      const m = g.children[i];
      const base = m && m.userData.base;
      if (!base) continue;
      const L = fade > 0 && k > 0 ? this.lightAt(m.position) * fade : 0;
      const c = m.material.color.copy(base).multiplyScalar(amb + (1.2 - amb) * L * k);
      if (L > 0 && this.color) {
        c.r += this.color.r * 0.12 * L * k;
        c.g += this.color.g * 0.12 * L * k;
        c.b += this.color.b * 0.12 * L * k;
      }
    }
  },

  // THE BEAMS FOR THE MOTES, in world space: window.MapLight.
  publish: function (fade) {
    const M = window.MapLight || (window.MapLight = {
      count: 0,
      base: Array.from({ length: this.MAX }, () => new THREE.Vector3()),
      axis: Array.from({ length: this.MAX }, () => new THREE.Vector3(0, 1, 0)),
      r0: 0, r1: 0, h: 1, fade: 0, color: new THREE.Color(),
    });
    M.fade = fade;
    M.count = fade > 0 ? this.beams.length : 0;
    if (!M.count) return;
    const d = this.data;
    M.r0 = d.bottomRadius;
    M.r1 = d.topRadius;
    M.h = d.height;
    M.color.copy(this.color);
    this.el.object3D.getWorldQuaternion(this._q);
    this.beams.forEach((b, i) => {
      b.beam.getWorldPosition(M.base[i]);
      M.axis[i].copy(b.axis).applyQuaternion(this._q);
    });
  },

  // The map's tiles' colour (the flat shader multiplies the texture by it):
  // the room's "ambient". Set only when it changes.
  setDim: function (v) {
    if (this.dimNow === v) return;
    const board = this.el.components["map-board"];
    if (!board || !board.planeEls) return;
    let all = true;
    board.planeEls.forEach((pl) => {
      const mesh = pl.getObject3D("mesh");
      if (mesh && mesh.material && mesh.material.color) mesh.material.color.setScalar(v);
      else all = false;
    });
    if (all) this.dimNow = v; // a tile not ready yet: try again next frame
  },

  dispose: function () {
    this.setDim(1);
    this.dimNow = undefined;
    this.lightSpheres(1, 0);
    this.publish(0);
    if (!this.group) return;
    this.el.removeObject3D("shafts");
    (this.geos || []).forEach((g) => g.dispose());
    (this.mats || []).forEach((m) => m.dispose());
    this.group = null;
    this.beams = [];
  },

  remove: function () {
    this.el.removeEventListener("zonebmapbuilt", this.onBuilt);
    this.dispose();
  },
});
